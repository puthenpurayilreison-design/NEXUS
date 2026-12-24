//! PDF Studio › Password: a PDF only who knows the password opens (AES-256, the strongest a PDF has), and a copy without it
//! for who knows it. The password is never kept or written anywhere.

use crate::error::{NexusError, NexusResult};
use crate::pdf_studio::{PdfStudioManager, open_pdf, pages_said};
use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::{Document, EncryptionState, EncryptionVersion, Object, Permissions, StringFormat};
use rand::Rng;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use zeroize::Zeroizing;

fn invalid(m: &str) -> NexusError {
    NexusError::Validation(m.into())
}

#[derive(Deserialize, Default)]
pub struct Lock {
    pub source_path: String,
    /// Asked for when it is opened; empty when everybody may read it.
    #[serde(default)]
    pub open: String,
    /// Takes the limits away; empty: nobody can.
    #[serde(default)]
    pub owner: String,
    pub print: bool,
    pub copy: bool,
    pub change: bool,
}

pub fn lock(req: &Lock, dst: &Path) -> NexusResult<usize> {
    let limits = !(req.print && req.copy && req.change);
    if req.open.is_empty() && !limits {
        return Err(invalid("Write a password, or choose what others may not do with it."));
    }
    for p in [&req.open, &req.owner] {
        if p.len() > 127 {
            return Err(invalid("A PDF takes a password of up to 127 letters."));
        }
        if stringprep(p).is_err() {
            return Err(invalid("This password has signs that other programs may not accept. Use letters, numbers and common signs."));
        }
    }
    let mut doc = open_pdf(Path::new(&req.source_path))?;
    let pages = doc.get_pages().len();
    let mut key = Zeroizing::new([0u8; 32]);
    rand::rng().fill_bytes(&mut key[..]);
    // Without a word of its own for the owner the limits would fall with the password everybody knows.
    let owner = Zeroizing::new(if !req.owner.is_empty() {
        req.owner.clone()
    } else if limits {
        let mut r = [0u8; 24];
        rand::rng().fill_bytes(&mut r);
        hex::encode(r)
    } else {
        req.open.clone()
    });
    let mut may = Permissions::COPYABLE_FOR_ACCESSIBILITY;
    if req.print {
        may |= Permissions::PRINTABLE | Permissions::PRINTABLE_IN_HIGH_QUALITY;
    }
    if req.copy {
        may |= Permissions::COPYABLE;
    }
    if req.change {
        may |= Permissions::MODIFIABLE | Permissions::ANNOTABLE | Permissions::FILLABLE | Permissions::ASSEMBLABLE;
    }
    if doc.trailer.get(b"ID").is_err() {
        let mut id = [0u8; 16];
        rand::rng().fill_bytes(&mut id);
        let id = Object::String(id.to_vec(), StringFormat::Hexadecimal);
        doc.trailer.set("ID", Object::Array(vec![id.clone(), id]));
    }
    // AES-256 came with PDF 2.0 (and 1.7 with an extension).
    if doc.version.as_str() < "1.7" {
        doc.version = "1.7".into();
    }
    doc.prune_objects();
    let aes: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), aes)]),
        file_encryption_key: &key[..],
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: &owner,
        user_password: &req.open,
        permissions: may,
    })
    .map_err(|e| NexusError::Conversion(e.to_string()))?;
    doc.encrypt(&state).map_err(|e| NexusError::Conversion(e.to_string()))?;
    doc.save(dst)?;
    // It has to open with the password, and without it stay closed.
    let back = Document::load_with_password(dst, &req.open).map_err(|e| NexusError::Conversion(format!("The new file cannot be opened again: {e}")))?;
    if back.get_pages().len() != pages {
        return Err(NexusError::Conversion("Pages are missing in the new file. Nothing was kept.".into()));
    }
    if !req.open.is_empty() && Document::load(dst).is_ok_and(|d| !d.is_encrypted()) {
        return Err(NexusError::Conversion("The password did not take hold. Nothing was kept.".into()));
    }
    Ok(pages)
}
/// What the standard makes of a password; here only to know that every program can write it.
fn stringprep(p: &str) -> Result<(), ()> {
    if p.chars().any(|c| c.is_control() || matches!(c, '\u{E000}'..='\u{F8FF}' | '\u{FFF9}'..='\u{FFFF}' | '\u{200B}'..='\u{200F}')) { Err(()) } else { Ok(()) }
}

/// A copy without the password.
pub fn unlock(src: &Path, password: &str, dst: &Path) -> NexusResult<usize> {
    if !src.is_file() {
        return Err(invalid("The PDF is no longer there. Open it again."));
    }
    let mut doc = Document::load_with_password(src, password).map_err(|e| match e {
        lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_) => NexusError::Auth("This is not the password of this PDF.".into()),
        _ => NexusError::Conversion("This PDF is damaged, or it is not a PDF.".into()),
    })?;
    if doc.is_encrypted() {
        return Err(NexusError::Auth("This is not the password of this PDF.".into()));
    }
    let pages = doc.get_pages().len();
    if pages == 0 {
        return Err(NexusError::Conversion("This PDF has no pages: it is empty or damaged.".into()));
    }
    doc.encryption_state = None;
    doc.save(dst)?;
    if Document::load(dst).map_err(|e| NexusError::Conversion(e.to_string()))?.get_pages().len() != pages {
        return Err(NexusError::Conversion("Pages are missing in the new file. Nothing was kept.".into()));
    }
    Ok(pages)
}

impl PdfStudioManager {
    /// `pdf_fields`, `pdf_write`, `pdf_lock`, `pdf_unlock`, `pdf_open_locked`: what was put on the pages, and passwords.
    pub async fn desk(&self, cmd: &str, args: Value) -> NexusResult<Value> {
        let (me, cmd) = (self.clone(), cmd.to_string());
        tokio::task::spawn_blocking(move || me.desk_now(&cmd, args)).await.map_err(|e| NexusError::Internal(e.to_string()))?
    }
    fn desk_now(&self, cmd: &str, args: Value) -> NexusResult<Value> {
        let src = PathBuf::from(args["source_path"].as_str().unwrap_or(""));
        let name = args["display_name"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or("Document").to_string();
        let word = |w: &str| w.chars().filter(|c| c.is_alphabetic() || *c == ' ').take(24).collect::<String>().trim().to_string();
        // A half-made file is worse than none.
        let made = |dir: &str, after: &str, tool: &str, f: &dyn Fn(&Path) -> NexusResult<(usize, String, Option<String>)>| -> NexusResult<Value> {
            let stem = format!("{} {after}", Self::clean_stem(&name));
            let to = crate::free_path(&self.studio_dir(dir)?, stem.trim(), "pdf");
            let (pages, summary, note) = f(&to).inspect_err(|_| {
                let _ = std::fs::remove_file(&to);
            })?;
            let (a, b) = (std::fs::metadata(&src).map_or(0, |m| m.len()), std::fs::metadata(&to)?.len());
            let file = to.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            self.record_history(tool, &file, &to.to_string_lossy(), a, b, pages, &summary);
            Ok(json!({ "filename": file, "output_path": to, "page_count": pages, "input_bytes": a, "output_bytes": b, "summary": summary, "note": note }))
        };
        match cmd {
            "pdf_fields" => {
                let doc = open_pdf(&src)?;
                Ok(json!({ "fields": crate::pdf_write::fields(&doc), "sealed": crate::pdf_write::sealed(&doc) }))
            }
            "pdf_write" => {
                let req: crate::pdf_write::Request = serde_json::from_value(args.clone()).map_err(|_| invalid("What is on the pages could not be read."))?;
                let after = Some(word(&req.word)).filter(|w| !w.is_empty()).unwrap_or_else(|| "written".into());
                made("Written", &after, "write", &|to| {
                    let d = crate::pdf_write::write(&req, to)?;
                    let mut said = vec![];
                    if d.touched > 0 {
                        said.push(format!("Written on {}", pages_said(d.touched)));
                    }
                    if d.filled > 0 {
                        said.push(format!("{} of the form filled in", if d.filled == 1 { "one box".into() } else { format!("{} boxes", d.filled) }));
                    }
                    Ok((d.pages, said.join(", "), d.note))
                })
            }
            "pdf_lock" => {
                let req: Lock = serde_json::from_value(args.clone()).map_err(|_| invalid("Say what others may do with it."))?;
                made("Locked", "locked", "lock", &|to| Ok((lock(&req, to)?, if req.open.is_empty() { "Limits, no password to open it" } else { "Opens with a password" }.into(), None)))
            }
            "pdf_unlock" => {
                let password = Zeroizing::new(args["password"].as_str().unwrap_or("").to_string());
                made("Unlocked", "without password", "unlock", &|to| Ok((unlock(&src, &password, to)?, "Opens without a password".into(), None)))
            }
            // Only to work on it here: beside the file that was handed over, gone with it.
            "pdf_open_locked" => {
                let password = Zeroizing::new(args["password"].as_str().unwrap_or("").to_string());
                let to = src.with_file_name(format!("{}.pdf", uuid::Uuid::new_v4()));
                unlock(&src, &password, &to)?;
                Ok(json!({ "staged_path": to }))
            }
            // Signatures kept for the next time: only in the database of this computer.
            "pdf_signs" | "pdf_sign_keep" | "pdf_sign_drop" => self.signs(cmd, &args),
            _ => Err(NexusError::Validation(format!("Unknown command: {cmd}"))),
        }
    }

    fn signs(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        self.db().with_conn(|c| {
            c.execute_batch("CREATE TABLE IF NOT EXISTS pdf_signs(id TEXT PRIMARY KEY, data_json TEXT NOT NULL, made_at TEXT NOT NULL)")?;
            match cmd {
                "pdf_sign_keep" => {
                    let data = args["data"].to_string();
                    if !args["data"].is_object() || data.len() > 3 << 20 {
                        return Err(invalid("This signature is too large to be kept."));
                    }
                    // The same one twice helps nobody; six are enough to choose from.
                    c.execute("DELETE FROM pdf_signs WHERE data_json=?1", [&data])?;
                    c.execute("INSERT INTO pdf_signs(id, data_json, made_at) VALUES (?1, ?2, ?3)", [&uuid::Uuid::new_v4().to_string(), &data, &chrono::Utc::now().to_rfc3339()])?;
                    c.execute("DELETE FROM pdf_signs WHERE id NOT IN (SELECT id FROM pdf_signs ORDER BY made_at DESC LIMIT 6)", [])?;
                }
                "pdf_sign_drop" => {
                    c.execute("DELETE FROM pdf_signs WHERE id=?1", [args["id"].as_str().unwrap_or("")])?;
                }
                _ => {}
            }
            let mut q = c.prepare("SELECT id, data_json FROM pdf_signs ORDER BY made_at DESC")?;
            let list = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(list.into_iter().filter_map(|(id, d)| Some(json!({ "id": id, "data": serde_json::from_str::<Value>(&d).ok()? }))).collect()))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(at: &Path) {
        crate::pages::save("Prova", "# Titolo\n\nParole segrete del documento.\n\n".repeat(60).as_str(), "pdf", at).unwrap();
    }

    #[test]
    fn locked_and_opened_again() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, c) = (d.path().join("a.pdf"), d.path().join("b.pdf"), d.path().join("c.pdf"));
        sample(&a);
        let all = Lock { source_path: a.to_string_lossy().into(), open: "Città 12! é".into(), print: true, copy: true, change: true, ..Default::default() };
        let n = lock(&all, &b).unwrap();
        assert!(n >= 2);
        // Closed for who does not know it, also for the other tools.
        assert!(matches!(open_pdf(&b), Err(NexusError::Auth(_))), "{:?}", open_pdf(&b).err());
        assert!(!std::fs::read(&b).unwrap().windows(6).any(|w| w == b"Titolo"));
        assert!(matches!(unlock(&b, "Citta 12! e", &c), Err(NexusError::Auth(_))) && matches!(unlock(&b, "", &c), Err(NexusError::Auth(_))));
        assert_eq!(unlock(&b, "Città 12! é", &c).unwrap(), n);
        let doc = open_pdf(&c).unwrap();
        assert!(doc.extract_text(&[1]).unwrap().contains("Parole segrete"));
        // Only limits: it opens, and says what may not be done.
        let e = d.path().join("e.pdf");
        lock(&Lock { open: String::new(), print: false, copy: false, change: false, owner: "capo".into(), ..all_of(&a) }, &e).unwrap();
        let doc = Document::load(&e).unwrap();
        assert!(doc.was_encrypted() && !doc.encryption_state.as_ref().unwrap().permissions().contains(Permissions::PRINTABLE));
        assert!(lock(&all_of(&a), &d.path().join("f.pdf")).is_err(), "nothing was asked for");
        assert!(lock(&Lock { open: "x".repeat(200), ..all_of(&a) }, &d.path().join("f.pdf")).is_err());
        if let Ok(to) = std::env::var("NEXUS_PAGES_OUT") {
            std::fs::copy(&b, Path::new(&to).join("locked.pdf")).unwrap();
            std::fs::copy(&e, Path::new(&to).join("limits.pdf")).unwrap();
        }
    }
    fn all_of(a: &Path) -> Lock {
        Lock { source_path: a.to_string_lossy().into(), print: true, copy: true, change: true, ..Default::default() }
    }
}
