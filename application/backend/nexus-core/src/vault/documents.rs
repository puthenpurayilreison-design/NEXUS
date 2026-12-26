//! Private Vault › DOCUMENTS: identity cards, passports and the like, with their pictures.
//!
//! The same key and the same cipher as the entries. Everything that says something about a
//! person is inside the sealed part: the name of the document, its kind and whose it is, not
//! only the pictures. In the database there is an id and noise. Pictures arrive in memory and
//! leave in memory; the only way to the disk in clear is `export_document`, asked for by hand.

use super::{NexusError, NexusResult, VaultManager, Zeroizing};
use chrono::{NaiveDate, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const MOST_DOCUMENTS: i64 = 1000;
const MOST_PAGES: usize = 40;
const MOST_BYTES: usize = 30 * 1024 * 1024;
const MOST_COPY: usize = 750 * 1024 * 1024;
const MOST_SIDE: u32 = 16_000;
const SMALL_SIDE: u32 = 520;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}
fn gone() -> NexusError {
    NexusError::NotFound("This document is not there any more.".into())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Facts {
    pub name: String,
    pub category: String,
    /// Whose it is, as the user calls that person.
    pub holder: String,
    pub first_name: String,
    pub last_name: String,
    pub born: Option<String>,
    pub number: String,
    pub issuer: String,
    pub issued: Option<String>,
    pub expires: Option<String>,
    pub note: String,
    pub fields: Vec<(String, String)>,
    pub favorite: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Page {
    pub id: String,
    /// "front", "back" or nothing.
    pub side: String,
    pub mime: String,
    pub bytes: usize,
    pub width: u32,
    pub height: u32,
}

/// What is sealed for each document.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Document {
    pub id: String,
    pub facts: Facts,
    pub pages: Vec<Page>,
    /// The countdown the user made from it, if any.
    pub count_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// A document in a copy of the vault. The copy as a whole is sealed.
#[derive(Debug, Serialize, Deserialize)]
pub struct DocumentCopy {
    document: Document,
    /// In the order of `document.pages`.
    pages_b64: Vec<String>,
}

/// Read by `db.rs` together with the other tables.
pub const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS vault_documents (
        id TEXT PRIMARY KEY, sealed BLOB NOT NULL, nonce BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vault_document_pages (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES vault_documents(id) ON DELETE CASCADE,
        sealed BLOB NOT NULL, nonce BLOB NOT NULL,
        small_sealed BLOB NOT NULL, small_nonce BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS vault_document_pages_of ON vault_document_pages(document_id);";

fn seal_name(id: &str) -> String {
    format!("nexus-vault-document-v1:{id}")
}
/// A sealed picture opens only in its own place: page, document and size are part of the seal.
fn page_name(doc: &str, page: &str, small: bool) -> String {
    format!(
        "nexus-vault-document-page-v1:{doc}:{page}:{}",
        if small { "small" } else { "full" }
    )
}

fn day(s: Option<String>, what: &str) -> NexusResult<Option<String>> {
    match s.map(|x| x.trim().to_owned()).filter(|x| !x.is_empty()) {
        None => Ok(None),
        Some(d) => NaiveDate::parse_from_str(&d, "%Y-%m-%d")
            .map(|_| Some(d))
            .map_err(|_| invalid(format!("The {what} is not a date that exists."))),
    }
}

fn checked(mut f: Facts) -> NexusResult<Facts> {
    let cut = |s: &str, n: usize| s.trim().chars().take(n).collect::<String>();
    f.name = cut(&f.name, 120);
    if f.name.is_empty() {
        return Err(invalid("Give the document a name."));
    }
    f.category = cut(&f.category, 60);
    if f.category.is_empty() {
        f.category = "Other documents".into();
    }
    for s in [
        &mut f.holder,
        &mut f.first_name,
        &mut f.last_name,
        &mut f.number,
        &mut f.issuer,
    ] {
        *s = cut(s, 120);
    }
    f.note = cut(&f.note, 8000);
    f.born = day(f.born, "date of birth")?;
    f.issued = day(f.issued, "date of issue")?;
    f.expires = day(f.expires, "expiry date")?;
    if let (Some(a), Some(b)) = (&f.issued, &f.expires) {
        if b < a {
            return Err(invalid("The document expires before it was issued."));
        }
    }
    f.fields = f
        .fields
        .into_iter()
        .map(|(k, v)| (cut(&k, 60), cut(&v, 500)))
        .filter(|(k, v)| !k.is_empty() || !v.is_empty())
        .take(30)
        .collect();
    Ok(f)
}

/// A picture ready to be sealed: as it came (or without loss where a window cannot show the
/// kind), and a small one for the lists.
struct Ready {
    page: Page,
    full: Zeroizing<Vec<u8>>,
    small: Zeroizing<Vec<u8>>,
}

fn prepare(bytes: Zeroizing<Vec<u8>>, side: &str) -> NexusResult<Ready> {
    use image::ImageFormat as F;
    if bytes.len() > MOST_BYTES {
        return Err(invalid("This picture is larger than 30 MB."));
    }
    let (img, format) = crate::pictures::from_memory(&bytes, MOST_SIDE)?;
    let write = |i: &image::DynamicImage, f: F| -> NexusResult<Zeroizing<Vec<u8>>> {
        let mut out = std::io::Cursor::new(Vec::new());
        i.write_to(&mut out, f)
            .map_err(|_| invalid("This picture could not be read whole."))?;
        Ok(Zeroizing::new(out.into_inner()))
    };
    let small = write(
        &image::DynamicImage::ImageRgb8(img.thumbnail(SMALL_SIDE, SMALL_SIDE).to_rgb8()),
        F::Jpeg,
    )?;
    let (mime, full) = match format {
        F::Jpeg => ("image/jpeg", bytes),
        F::Png => ("image/png", bytes),
        F::WebP => ("image/webp", bytes),
        F::Gif => ("image/gif", bytes),
        _ => ("image/png", write(&img, F::Png)?),
    };
    Ok(Ready {
        page: Page {
            id: Uuid::new_v4().to_string(),
            side: if ["front", "back"].contains(&side) {
                side.to_owned()
            } else {
                String::new()
            },
            mime: mime.into(),
            bytes: full.len(),
            width: img.width(),
            height: img.height(),
        },
        full,
        small,
    })
}

impl VaultManager {
    fn open_document(
        dek: &[u8; 32],
        id: &str,
        sealed: &[u8],
        nonce: &[u8],
    ) -> NexusResult<Document> {
        let plain =
            Self::decrypt_aead(dek, sealed, nonce, seal_name(id).as_bytes()).map_err(|_| {
                NexusError::Crypto("This document is damaged and cannot be opened.".into())
            })?;
        let mut d: Document = serde_json::from_slice(&plain).map_err(|_| {
            NexusError::Crypto("This document is damaged and cannot be opened.".into())
        })?;
        d.id = id.to_owned();
        Ok(d)
    }

    fn read_document(dek: &[u8; 32], c: &Connection, id: &str) -> NexusResult<Document> {
        let (sealed, nonce): (Vec<u8>, Vec<u8>) = c
            .query_row(
                "SELECT sealed, nonce FROM vault_documents WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(gone)?;
        Self::open_document(dek, id, &sealed, &nonce)
    }

    fn write_document(dek: &[u8; 32], c: &Connection, d: &Document) -> NexusResult<()> {
        let plain = Zeroizing::new(serde_json::to_vec(d)?);
        let (sealed, nonce) = Self::encrypt_aead(dek, &plain, seal_name(&d.id).as_bytes())?;
        c.execute(
            "INSERT INTO vault_documents(id, sealed, nonce) VALUES(?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET sealed = excluded.sealed, nonce = excluded.nonce",
            params![d.id, sealed, &nonce[..]],
        )?;
        Ok(())
    }

    fn write_page(dek: &[u8; 32], c: &Connection, doc: &str, r: &Ready) -> NexusResult<()> {
        let (full, n) =
            Self::encrypt_aead(dek, &r.full, page_name(doc, &r.page.id, false).as_bytes())?;
        let (small, sn) =
            Self::encrypt_aead(dek, &r.small, page_name(doc, &r.page.id, true).as_bytes())?;
        c.execute(
            "INSERT INTO vault_document_pages(id, document_id, sealed, nonce, small_sealed, small_nonce) VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            params![r.page.id, doc, full, &n[..], small, &sn[..]],
        )?;
        Ok(())
    }

    /// Reads a document, lets `f` change it, and writes it: all of it or nothing.
    fn change_document<T>(
        &self,
        id: &str,
        f: impl FnOnce(&[u8; 32], &Connection, &mut Document) -> NexusResult<T>,
    ) -> NexusResult<(Document, T)> {
        self.with_active_dek(|dek| {
            self.db.with_conn_mut(|c| {
                let t = c.transaction()?;
                let mut d = Self::read_document(dek, &t, id)?;
                let out = f(dek, &t, &mut d)?;
                d.updated_at = Utc::now().to_rfc3339();
                Self::write_document(dek, &t, &d)?;
                t.commit()?;
                Ok((d, out))
            })
        })
    }

    /// Every document that opens, and how many do not.
    pub fn list_documents(&self) -> NexusResult<(Vec<Document>, usize)> {
        self.with_active_dek(|dek| {
            let rows: Vec<(String, Vec<u8>, Vec<u8>)> = self.db.with_conn(|c| {
                let mut s = c.prepare("SELECT id, sealed, nonce FROM vault_documents")?;
                let r = s
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                    .collect::<Result<_, _>>()?;
                Ok(r)
            })?;
            let all = rows.len();
            let mut out: Vec<Document> = rows
                .iter()
                .filter_map(|(id, s, n)| Self::open_document(dek, id, s, n).ok())
                .collect();
            out.sort_by(|a, b| {
                b.facts.favorite.cmp(&a.facts.favorite).then_with(|| {
                    a.facts
                        .name
                        .to_lowercase()
                        .cmp(&b.facts.name.to_lowercase())
                })
            });
            let lost = all - out.len();
            Ok((out, lost))
        })
    }

    /// A new document, or new facts for one that is there. Pages and countdown stay as they are.
    pub fn save_document(&self, id: Option<&str>, facts: Facts) -> NexusResult<Document> {
        let facts = checked(facts)?;
        if let Some(id) = id.filter(|i| !i.is_empty()) {
            return self
                .change_document(id, |_, _, d| {
                    d.facts = facts;
                    Ok(())
                })
                .map(|(d, ())| d);
        }
        self.with_active_dek(|dek| {
            let now = Utc::now().to_rfc3339();
            let d = Document {
                id: Uuid::new_v4().to_string(),
                facts,
                created_at: now.clone(),
                updated_at: now,
                ..Document::default()
            };
            self.db.with_conn(|c| {
                if c.query_row("SELECT COUNT(*) FROM vault_documents", [], |r| {
                    r.get::<_, i64>(0)
                })? >= MOST_DOCUMENTS
                {
                    return Err(invalid(
                        "There are already a thousand documents. Delete one first.",
                    ));
                }
                Self::write_document(dek, c, &d)
            })?;
            Ok(d)
        })
    }

    /// Adds a picture at the end, or puts it in the place of another one.
    pub fn add_document_page(
        &self,
        id: &str,
        bytes: Zeroizing<Vec<u8>>,
        side: &str,
        instead_of: Option<&str>,
    ) -> NexusResult<Document> {
        // Locked: say so before the work, not after.
        self.with_active_dek(|_| Ok(()))?;
        let mut ready = prepare(bytes, side)?;
        self.change_document(id, |dek, c, d| {
            match instead_of {
                Some(old) => {
                    let at = d.pages.iter().position(|p| p.id == old).ok_or_else(|| {
                        NexusError::NotFound("This page is not there any more.".into())
                    })?;
                    c.execute(
                        "DELETE FROM vault_document_pages WHERE id = ?1 AND document_id = ?2",
                        params![old, id],
                    )?;
                    if ready.page.side.is_empty() {
                        ready.page.side.clone_from(&d.pages[at].side);
                    }
                    d.pages[at] = ready.page.clone();
                }
                None if d.pages.len() >= MOST_PAGES => {
                    return Err(invalid(format!("A document can have {MOST_PAGES} pages.")));
                }
                None => d.pages.push(ready.page.clone()),
            }
            Self::write_page(dek, c, id, &ready)
        })
        .map(|(d, ())| d)
    }

    /// The order of the pages and what each one is. A page left out of the list is removed.
    pub fn arrange_document_pages(
        &self,
        id: &str,
        order: &[(String, String)],
    ) -> NexusResult<Document> {
        self.change_document(id, |_, c, d| {
            let mut next = Vec::with_capacity(order.len());
            for (page, side) in order {
                let at = d.pages.iter().position(|p| p.id == *page).ok_or_else(|| {
                    NexusError::NotFound("This page is not there any more.".into())
                })?;
                let mut p = d.pages.remove(at);
                p.side = if ["front", "back"].contains(&side.as_str()) {
                    side.clone()
                } else {
                    String::new()
                };
                next.push(p);
            }
            for p in &d.pages {
                c.execute(
                    "DELETE FROM vault_document_pages WHERE id = ?1 AND document_id = ?2",
                    params![p.id, id],
                )?;
            }
            d.pages = next;
            Ok(())
        })
        .map(|(d, ())| d)
    }

    /// One picture, opened in memory: its kind and its bytes.
    pub fn document_page(
        &self,
        id: &str,
        page: &str,
        small: bool,
    ) -> NexusResult<(String, Zeroizing<Vec<u8>>)> {
        self.with_active_dek(|dek| {
            self.db.with_conn(|c| {
                let what = if small { "small_sealed, small_nonce" } else { "sealed, nonce" };
                let (sealed, nonce): (Vec<u8>, Vec<u8>) = c
                    .query_row(&format!("SELECT {what} FROM vault_document_pages WHERE id = ?1 AND document_id = ?2"), params![page, id], |r| Ok((r.get(0)?, r.get(1)?)))
                    .optional()?
                    .ok_or_else(|| NexusError::NotFound("This page is not there any more.".into()))?;
                let plain = Self::decrypt_aead(dek, &sealed, &nonce, page_name(id, page, small).as_bytes()).map_err(|_| NexusError::Crypto("This page is damaged and cannot be opened.".into()))?;
                let mime = if small { "image/jpeg".to_owned() } else { Self::read_document(dek, c, id)?.pages.into_iter().find(|p| p.id == page).map(|p| p.mime).ok_or_else(gone)? };
                Ok((mime, plain))
            })
        })
    }

    /// Gives back the countdown that was tied to it, for the caller to deal with.
    pub fn delete_document(&self, id: &str) -> NexusResult<Option<String>> {
        self.with_active_dek(|dek| {
            self.db.with_conn_mut(|c| {
                let t = c.transaction()?;
                // One that is damaged can still be thrown away.
                let count = Self::read_document(dek, &t, id)
                    .map(|d| d.count_id)
                    .or_else(|e| {
                        if matches!(e, NexusError::NotFound(_)) {
                            Err(e)
                        } else {
                            Ok(None)
                        }
                    })?;
                t.execute(
                    "DELETE FROM vault_document_pages WHERE document_id = ?1",
                    params![id],
                )?;
                t.execute("DELETE FROM vault_documents WHERE id = ?1", params![id])?;
                t.commit()?;
                Ok(count)
            })
        })
        .inspect(|_| self.db.settle())
    }

    pub fn tie_document(&self, id: &str, count_id: Option<String>) -> NexusResult<Document> {
        self.change_document(id, |_, _, d| {
            d.count_id = count_id;
            Ok(())
        })
        .map(|(d, ())| d)
    }

    /// Writes the pictures in clear where the user asked. The vault does not protect those files.
    pub fn export_document(
        &self,
        id: &str,
        page: Option<&str>,
        dir: &Path,
    ) -> NexusResult<Vec<PathBuf>> {
        let d =
            self.with_active_dek(|dek| self.db.with_conn(|c| Self::read_document(dek, c, id)))?;
        let wanted: Vec<(usize, &Page)> = d
            .pages
            .iter()
            .enumerate()
            .filter(|(_, p)| page.is_none_or(|w| p.id == w))
            .collect();
        if wanted.is_empty() {
            return Err(invalid("There is no picture to export."));
        }
        std::fs::create_dir_all(dir)?;
        let stem: String = d
            .facts
            .name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || " -_".contains(c) {
                    c
                } else {
                    ' '
                }
            })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let stem = if stem.is_empty() {
            "Document".to_owned()
        } else {
            stem.chars().take(60).collect()
        };
        let mut out: Vec<PathBuf> = Vec::new();
        for (i, p) in wanted {
            let (mime, bytes) = self.document_page(id, &p.id, false)?;
            let ext = match mime.as_str() {
                "image/jpeg" => "jpg",
                "image/webp" => "webp",
                "image/gif" => "gif",
                _ => "png",
            };
            let part = if p.side.is_empty() {
                format!("{}", i + 1)
            } else {
                p.side.clone()
            };
            // Never over a file that is already there.
            let mut n = 1;
            let path = loop {
                let more = if n == 1 {
                    String::new()
                } else {
                    format!(" ({n})")
                };
                let to = dir.join(format!("{stem} {part}{more}.{ext}"));
                match std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&to)
                {
                    Ok(mut f) => {
                        std::io::Write::write_all(&mut f, &bytes)?;
                        break to;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n < 1000 => n += 1,
                    Err(e) => return Err(e.into()),
                }
            };
            out.push(path);
        }
        self.logger.info(
            "vault",
            "Pictures of a document were exported at the user's request.",
        );
        Ok(out)
    }

    /// Also gives how much is damaged and is not in it.
    pub(super) fn copy_documents(&self) -> NexusResult<(Vec<DocumentCopy>, usize)> {
        use base64::Engine;
        let (all, mut lost) = self.list_documents()?;
        // A copy that is too large to be read back would be worse than none.
        if all
            .iter()
            .flat_map(|d| &d.pages)
            .map(|p| p.bytes)
            .sum::<usize>()
            > MOST_COPY
        {
            return Err(invalid(
                "The pictures of the documents are more than 750 MB: too much for one copy. Export some documents and delete them, then try again.",
            ));
        }
        let mut out = Vec::with_capacity(all.len());
        for mut document in all {
            // One page that is damaged used to keep the whole vault from being copied.
            let (mut pages, mut pages_b64) = (vec![], vec![]);
            for p in std::mem::take(&mut document.pages) {
                match self.document_page(&document.id, &p.id, false) {
                    Ok((_, bytes)) => {
                        pages_b64.push(super::B64.encode(&*bytes));
                        pages.push(p);
                    }
                    Err(NexusError::VaultLocked) => return Err(NexusError::VaultLocked),
                    Err(_) => lost += 1,
                }
            }
            document.pages = pages;
            out.push(DocumentCopy { document, pages_b64 });
        }
        Ok((out, lost))
    }

    /// Brings documents back. One that was changed after the copy stays as it is.
    pub(super) fn restore_documents(
        &self,
        copies: Vec<DocumentCopy>,
    ) -> NexusResult<(usize, usize)> {
        use base64::Engine;
        let mine: std::collections::HashMap<String, String> = self
            .list_documents()?
            .0
            .into_iter()
            .map(|d| (d.id, d.updated_at))
            .collect();
        let (mut back, mut kept) = (0, 0);
        for c in copies {
            let mut d = c.document;
            if Uuid::parse_str(&d.id).is_err()
                || mine.get(&d.id).is_some_and(|at| *at >= d.updated_at)
            {
                kept += 1;
                continue;
            }
            d.facts = checked(d.facts)?;
            let mut ready = Vec::new();
            for (p, b64) in d.pages.iter().zip(&c.pages_b64).take(MOST_PAGES) {
                let bytes = super::B64
                    .decode(b64)
                    .map_err(|_| NexusError::Crypto("A page in the copy is damaged.".into()))?;
                ready.push(prepare(Zeroizing::new(bytes), &p.side)?);
            }
            d.pages = ready.iter().map(|r| r.page.clone()).collect();
            // A countdown of another computer means nothing here.
            d.count_id = None;
            self.with_active_dek(|dek| {
                self.db.with_conn_mut(|c| {
                    let t = c.transaction()?;
                    t.execute(
                        "DELETE FROM vault_document_pages WHERE document_id = ?1",
                        params![d.id],
                    )?;
                    Self::write_document(dek, &t, &d)?;
                    for r in &ready {
                        Self::write_page(dek, &t, &d.id, r)?;
                    }
                    t.commit()?;
                    Ok(())
                })
            })?;
            back += 1;
        }
        Ok((back, kept))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use crate::logging::StructuredLogger;
    use tempfile::TempDir;

    const PW: &str = "Correct-Horse-9";

    fn vault(d: &TempDir, name: &str) -> VaultManager {
        let v = VaultManager::new_for_test(
            Database::open(&d.path().join(name)).unwrap(),
            StructuredLogger::new(),
            15,
        );
        v.initialize(PW).unwrap();
        v
    }
    fn picture(w: u32, h: u32, f: image::ImageFormat) -> Zeroizing<Vec<u8>> {
        let mut o = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(w, h, |x, y| {
            image::Rgb([x as u8, y as u8, 120])
        }))
        .write_to(&mut o, f)
        .unwrap();
        Zeroizing::new(o.into_inner())
    }
    fn facts() -> Facts {
        Facts {
            name: "Passaporto di prova".into(),
            category: "Passport".into(),
            holder: "Zenobia".into(),
            last_name: "Quarantotti".into(),
            number: "YA7654321".into(),
            expires: Some("2030-08-20".into()),
            fields: vec![
                ("Autorità".into(), "Questura-Inventata".into()),
                (String::new(), " ".into()),
            ],
            ..Facts::default()
        }
    }

    #[test]
    fn a_document_with_pages_lives_changes_and_goes() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "a.db");
        let d = v.save_document(None, facts()).unwrap();
        assert_eq!(d.facts.fields.len(), 1);
        let front = picture(900, 600, image::ImageFormat::Jpeg);
        v.add_document_page(&d.id, front.clone(), "front", None)
            .unwrap();
        v.add_document_page(
            &d.id,
            picture(600, 900, image::ImageFormat::Bmp),
            "back",
            None,
        )
        .unwrap();
        let d = v
            .add_document_page(&d.id, picture(50, 50, image::ImageFormat::Png), "", None)
            .unwrap();
        assert_eq!(
            d.pages.iter().map(|p| p.side.as_str()).collect::<Vec<_>>(),
            ["front", "back", ""]
        );
        // The picture comes back exactly as it went in; a BMP as a PNG.
        assert_eq!(
            *v.document_page(&d.id, &d.pages[0].id, false).unwrap().1,
            *front
        );
        assert_eq!(
            v.document_page(&d.id, &d.pages[1].id, false).unwrap().0,
            "image/png"
        );
        let small = v.document_page(&d.id, &d.pages[0].id, true).unwrap().1;
        assert!(image::load_from_memory(&small).unwrap().width() <= SMALL_SIDE);
        // Other order, one page less.
        let order = [
            (d.pages[2].id.clone(), String::new()),
            (d.pages[0].id.clone(), "front".to_owned()),
        ];
        let e = v.arrange_document_pages(&d.id, &order).unwrap();
        assert_eq!(e.pages.len(), 2);
        assert!(v.document_page(&d.id, &d.pages[1].id, false).is_err());
        // Another picture in the same place keeps its side.
        let e = v
            .add_document_page(
                &d.id,
                picture(70, 40, image::ImageFormat::WebP),
                "",
                Some(&e.pages[1].id),
            )
            .unwrap();
        assert_eq!(
            (e.pages.len(), e.pages[1].side.as_str(), e.pages[1].width),
            (2, "front", 70)
        );
        // New facts leave the pages alone.
        let e = v
            .save_document(
                Some(&d.id),
                Facts {
                    name: "Altro nome".into(),
                    ..facts()
                },
            )
            .unwrap();
        assert_eq!((e.pages.len(), e.facts.name.as_str()), (2, "Altro nome"));
        v.delete_document(&d.id).unwrap();
        assert!(v.list_documents().unwrap().0.is_empty());
        let left: i64 =
            v.db.with_conn(|c| {
                Ok(
                    c.query_row("SELECT COUNT(*) FROM vault_document_pages", [], |r| {
                        r.get(0)
                    })?,
                )
            })
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn locked_means_locked_for_facts_and_pictures() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "l.db");
        let d = v.save_document(None, facts()).unwrap();
        let d = v
            .add_document_page(
                &d.id,
                picture(80, 60, image::ImageFormat::Png),
                "front",
                None,
            )
            .unwrap();
        v.lock().unwrap();
        let shut = |e: NexusError| matches!(e, NexusError::VaultLocked);
        assert!(shut(v.list_documents().unwrap_err()));
        assert!(shut(
            v.document_page(&d.id, &d.pages[0].id, true).unwrap_err()
        ));
        assert!(shut(v.save_document(None, facts()).unwrap_err()));
        assert!(shut(
            v.add_document_page(&d.id, picture(9, 9, image::ImageFormat::Png), "", None)
                .unwrap_err()
        ));
        assert!(shut(v.delete_document(&d.id).unwrap_err()));
        assert!(shut(
            v.export_document(&d.id, None, dir.path()).unwrap_err()
        ));
        v.unlock(PW).unwrap();
        assert_eq!(v.list_documents().unwrap().0.len(), 1);
    }

    /// Looks for what was written, byte by byte, in every file of the database.
    #[test]
    fn nothing_readable_reaches_the_disk() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "s.db");
        let d = v
            .save_document(
                None,
                Facts {
                    note: "nota-riservatissima".into(),
                    born: Some("1987-03-14".into()),
                    issuer: "Comune-Segreto".into(),
                    ..facts()
                },
            )
            .unwrap();
        let pic = picture(400, 300, image::ImageFormat::Jpeg);
        let d = v
            .add_document_page(&d.id, pic.clone(), "front", None)
            .unwrap();
        v.tie_document(&d.id, Some("a-countdown-id".into()))
            .unwrap();
        let mut seen = 0;
        for when in ["with the journal", "after folding it in"] {
            for f in std::fs::read_dir(dir.path()).unwrap().flatten() {
                let bytes = std::fs::read(f.path()).unwrap();
                seen += bytes.len();
                let has = |w: &[u8]| bytes.windows(w.len()).any(|x| x == w);
                for word in [
                    "Passaporto",
                    "Passport",
                    "Zenobia",
                    "Quarantotti",
                    "YA7654321",
                    "2030-08-20",
                    "1987-03-14",
                    "Questura",
                    "riservatissima",
                    "Comune-Segreto",
                    "image/jpeg",
                    "a-countdown-id",
                ] {
                    assert!(
                        !has(word.as_bytes()),
                        "{word} can be read in {:?}, {when}",
                        f.file_name()
                    );
                }
                assert!(
                    !has(&pic[200..260]),
                    "the picture can be read in {:?}, {when}",
                    f.file_name()
                );
                assert!(
                    !has(b"JFIF"),
                    "a small picture can be read in {:?}, {when}",
                    f.file_name()
                );
            }
            v.db.with_conn(|c| Ok(c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?))
                .unwrap();
        }
        assert!(seen > 40_000, "there was something to look at");
        assert_eq!(
            std::fs::read_dir(dir.path())
                .unwrap()
                .flatten()
                .filter(|f| !f.file_name().to_string_lossy().starts_with("s.db"))
                .count(),
            0,
            "no file beside the database"
        );
    }

    #[test]
    fn a_picture_moved_to_another_place_does_not_open() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "m.db");
        let a = v.save_document(None, facts()).unwrap();
        let a = v
            .add_document_page(&a.id, picture(30, 30, image::ImageFormat::Png), "", None)
            .unwrap();
        let a = v
            .add_document_page(&a.id, picture(40, 40, image::ImageFormat::Png), "", None)
            .unwrap();
        v.db.with_conn(|c| Ok(c.execute("UPDATE vault_document_pages SET (sealed, nonce) = (SELECT sealed, nonce FROM vault_document_pages WHERE id = ?2) WHERE id = ?1", params![a.pages[0].id, a.pages[1].id])?)).unwrap();
        assert!(v.document_page(&a.id, &a.pages[0].id, false).is_err());
        // One that is damaged does not hide the others, and can be thrown away.
        let b = v.save_document(None, facts()).unwrap();
        v.db.with_conn(|c| {
            Ok(c.execute(
                "UPDATE vault_documents SET sealed = X'00112233' WHERE id = ?1",
                params![a.id],
            )?)
        })
        .unwrap();
        let (l, lost) = v.list_documents().unwrap();
        assert_eq!((l.len(), l[0].id.as_str(), lost), (1, b.id.as_str(), 1));
        v.delete_document(&a.id).unwrap();
    }

    #[test]
    fn bad_files_and_bad_facts_are_refused_and_change_nothing() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "b.db");
        let d = v.save_document(None, facts()).unwrap();
        let mut broken = picture(200, 200, image::ImageFormat::Png);
        broken.truncate(300);
        for bad in [
            Zeroizing::new(b"%PDF-1.7".to_vec()),
            Zeroizing::new(Vec::new()),
            broken,
            Zeroizing::new(vec![0; MOST_BYTES + 1]),
        ] {
            assert!(v.add_document_page(&d.id, bad, "", None).is_err());
        }
        assert!(
            v.add_document_page("nobody", picture(9, 9, image::ImageFormat::Png), "", None)
                .is_err()
        );
        assert!(
            v.arrange_document_pages(&d.id, &[("nobody".into(), String::new())])
                .is_err()
        );
        assert!(v.list_documents().unwrap().0[0].pages.is_empty());
        for f in [
            Facts {
                name: " ".into(),
                ..facts()
            },
            Facts {
                expires: Some("2030-02-30".into()),
                ..facts()
            },
            Facts {
                issued: Some("2031-01-01".into()),
                ..facts()
            },
        ] {
            assert!(v.save_document(None, f).is_err());
        }
        // Only the name is asked for.
        assert!(
            v.save_document(
                None,
                Facts {
                    name: "Solo il nome".into(),
                    ..Facts::default()
                }
            )
            .is_ok()
        );
    }

    #[test]
    fn export_writes_only_where_asked_and_never_over_a_file() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "e.db");
        let d = v
            .save_document(
                None,
                Facts {
                    name: "../../Carta: d'identità".into(),
                    ..facts()
                },
            )
            .unwrap();
        assert!(v.export_document(&d.id, None, dir.path()).is_err());
        let pic = picture(60, 40, image::ImageFormat::Jpeg);
        let d = v
            .add_document_page(&d.id, pic.clone(), "front", None)
            .unwrap();
        let out = dir.path().join("out");
        let a = v.export_document(&d.id, None, &out).unwrap();
        let b = v
            .export_document(&d.id, Some(&d.pages[0].id), &out)
            .unwrap();
        assert_eq!(a[0], out.join("Carta d identità front.jpg"));
        assert_eq!(b[0], out.join("Carta d identità front (2).jpg"));
        assert_eq!(std::fs::read(&a[0]).unwrap(), *pic);
    }

    #[test]
    fn documents_travel_in_the_copy_and_survive_a_new_password() {
        let dir = TempDir::new().unwrap();
        let v = vault(&dir, "c.db");
        let d = v.save_document(None, facts()).unwrap();
        let pic = picture(120, 80, image::ImageFormat::Jpeg);
        v.add_document_page(&d.id, pic.clone(), "front", None)
            .unwrap();
        v.change_master_password(PW, "Another-Horse-10").unwrap();
        assert_eq!(v.list_documents().unwrap().0.len(), 1);
        let file = dir.path().join("copy.nxvault");
        v.export_encrypted_backup("Copy-Password-1", &file).unwrap();
        let raw = std::fs::read(&file).unwrap();
        assert!(!raw.windows(7).any(|w| w == b"Zenobia"));
        let w = vault(&dir, "d.db");
        assert_eq!(
            w.restore_encrypted_backup("Copy-Password-1", &file)
                .unwrap(),
            (1, 0)
        );
        let (l, _) = w.list_documents().unwrap();
        assert_eq!(l[0].facts, d.facts);
        assert_eq!(
            *w.document_page(&l[0].id, &l[0].pages[0].id, false)
                .unwrap()
                .1,
            *pic
        );
        assert_eq!(
            w.restore_encrypted_backup("Copy-Password-1", &file)
                .unwrap(),
            (0, 1),
            "the second time nothing is new"
        );
    }
}
