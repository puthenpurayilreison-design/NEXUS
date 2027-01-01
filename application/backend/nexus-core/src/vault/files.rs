//! Private Vault › FILES: pictures, files and whole folders, each with a title, a name and a description.
//!
//! The same key and the same cipher as the entries. What a thing is called and what is in it lies sealed in the database; the
//! bytes lie beside it in `VaultFiles`, in pieces that are sealed one by one, so a film does not have to fit in the memory. A
//! piece opens only in its own place, and the last one says that it is the last: one that is missing, moved or cut off is
//! noticed. What comes in comes from the page piece by piece and is never written down readable; the only way out in clear is
//! `export_kept`, asked for by hand.

use super::{NexusError, NexusResult, VaultManager, Zeroizing};
use chrono::Utc;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

const MOST_THINGS: i64 = 2000;
const MOST_FILES: usize = 5000;
pub const MOST_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// What the page sends at once.
pub const PIECE: usize = 4 * 1024 * 1024;
/// Shown in the window: above this it would fill the memory.
const MOST_SHOWN: u64 = 60 * 1024 * 1024;
/// Goes into a copy of the vault, which is made in the memory. The whole copy of NEXUS (Settings › Copies) takes all of them.
const MOST_COPY: u64 = 300 * 1024 * 1024;
const MAGIC: &[u8; 8] = b"NXKEPT1\n";
const SMALL_SIDE: u32 = 520;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}
fn gone() -> NexusError {
    NexusError::NotFound("This is not in the vault any more.".into())
}
fn damaged() -> NexusError {
    NexusError::Crypto("This file is damaged and cannot be opened.".into())
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct About {
    pub title: String,
    /// Whose it is, or what it is called: the user's own word.
    pub name: String,
    pub note: String,
    pub favorite: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Item {
    pub id: String,
    /// With its way in the folder it came from: "Holidays/day 1/sea.jpg".
    pub path: String,
    pub bytes: u64,
    /// It can be shown as a picture.
    pub picture: bool,
}

/// What is sealed for each thing.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Thing {
    pub id: String,
    pub about: About,
    pub items: Vec<Item>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct KeptCopy {
    thing: Thing,
    /// In the order of `thing.items`.
    items_b64: Vec<String>,
}

/// Read by `db.rs` together with the other tables.
pub const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS vault_things (
        id TEXT PRIMARY KEY, sealed BLOB NOT NULL, nonce BLOB NOT NULL
    );";

fn seal_name(id: &str) -> String {
    format!("nexus-vault-thing-v1:{id}")
}
fn piece_name(thing: &str, item: &str, n: u64, last: bool) -> String {
    format!("nexus-vault-thing-piece-v1:{thing}:{item}:{n}:{}", if last { "last" } else { "more" })
}
/// An id is a file name here: nothing else may be one.
fn an_id(id: &str) -> NexusResult<&str> {
    Uuid::parse_str(id).map(|_| id).map_err(|_| gone())
}

/// "a/b/c.txt" with names every system can have, and no way out of the folder.
fn way(raw: &str) -> String {
    let parts: Vec<String> = raw
        .split(['/', '\\'])
        .filter(|p| !p.is_empty() && *p != "." && *p != "..")
        .filter_map(|p| crate::names::safe(p, 150))
        .collect();
    if parts.is_empty() { "file".into() } else { parts.join("/") }
}

fn checked(mut a: About) -> NexusResult<About> {
    let cut = |s: &str, n: usize| s.trim().chars().take(n).collect::<String>();
    a.title = cut(&a.title, 120);
    a.name = cut(&a.name, 120);
    a.note = cut(&a.note, 8000);
    if a.title.is_empty() {
        return Err(invalid("Give it a title."));
    }
    Ok(a)
}

fn small(bytes: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let (img, _) = crate::pictures::from_memory(bytes, 16_000).ok()?;
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(img.thumbnail(SMALL_SIDE, SMALL_SIDE).to_rgb8()).write_to(&mut out, image::ImageFormat::Jpeg).ok()?;
    Some(Zeroizing::new(out.into_inner()))
}
/// What a window can show as it is.
fn shown_as(head: &[u8]) -> Option<&'static str> {
    Some(match head {
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => return None,
    })
}

/// Reads the sealed pieces of one file, one after the other.
struct Pieces<'a> {
    dek: &'a [u8; 32],
    from: BufReader<File>,
    thing: &'a str,
    item: &'a str,
    n: u64,
    ended: bool,
}
impl<'a> Pieces<'a> {
    fn open(dek: &'a [u8; 32], path: &Path, thing: &'a str, item: &'a str) -> NexusResult<Self> {
        let mut from = BufReader::new(File::open(path).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { damaged() } else { e.into() })?);
        let mut magic = [0u8; 8];
        from.read_exact(&mut magic).map_err(|_| damaged())?;
        if &magic != MAGIC {
            return Err(damaged());
        }
        Ok(Self { dek, from, thing, item, n: 0, ended: false })
    }
    fn next(&mut self) -> NexusResult<Option<Zeroizing<Vec<u8>>>> {
        if self.ended {
            return Ok(None);
        }
        let mut head = [0u8; 29];
        self.from.read_exact(&mut head).map_err(|_| damaged())?;
        let size = u32::from_le_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let last = head[4] == 1;
        if size > PIECE + 64 {
            return Err(damaged());
        }
        let mut sealed = vec![0u8; size];
        self.from.read_exact(&mut sealed).map_err(|_| damaged())?;
        let plain = VaultManager::decrypt_aead(self.dek, &sealed, &head[5..29], piece_name(self.thing, self.item, self.n, last).as_bytes()).map_err(|_| damaged())?;
        self.n += 1;
        self.ended = last;
        Ok(Some(plain))
    }
}
fn write_piece(dek: &[u8; 32], to: &mut impl Write, thing: &str, item: &str, n: u64, last: bool, plain: &[u8]) -> NexusResult<()> {
    let (sealed, nonce) = VaultManager::encrypt_aead(dek, plain, piece_name(thing, item, n, last).as_bytes())?;
    to.write_all(&(sealed.len() as u32).to_le_bytes())?;
    to.write_all(&[u8::from(last)])?;
    to.write_all(&nonce)?;
    to.write_all(&sealed)?;
    Ok(())
}

/// A file on its way in.
pub(super) struct Coming {
    thing: String,
    item: String,
    path: String,
    size: u64,
    had: u64,
    n: u64,
    to: BufWriter<File>,
}

impl VaultManager {
    fn kept_dir(&self) -> PathBuf {
        self.db.folder().join("VaultFiles")
    }
    fn kept_at(&self, item: &str, end: &str) -> PathBuf {
        self.kept_dir().join(format!("{item}.{end}"))
    }
    fn open_thing(dek: &[u8; 32], id: &str, sealed: &[u8], nonce: &[u8]) -> NexusResult<Thing> {
        let plain = Self::decrypt_aead(dek, sealed, nonce, seal_name(id).as_bytes()).map_err(|_| damaged())?;
        let mut t: Thing = serde_json::from_slice(&plain).map_err(|_| damaged())?;
        t.id = id.to_owned();
        Ok(t)
    }
    fn read_thing(dek: &[u8; 32], c: &Connection, id: &str) -> NexusResult<Thing> {
        let (sealed, nonce): (Vec<u8>, Vec<u8>) = c
            .query_row("SELECT sealed, nonce FROM vault_things WHERE id = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?
            .ok_or_else(gone)?;
        Self::open_thing(dek, id, &sealed, &nonce)
    }
    fn write_thing(dek: &[u8; 32], c: &Connection, t: &Thing) -> NexusResult<()> {
        let plain = Zeroizing::new(serde_json::to_vec(t)?);
        let (sealed, nonce) = Self::encrypt_aead(dek, &plain, seal_name(&t.id).as_bytes())?;
        c.execute(
            "INSERT INTO vault_things(id, sealed, nonce) VALUES(?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET sealed = excluded.sealed, nonce = excluded.nonce",
            params![t.id, sealed, &nonce[..]],
        )?;
        Ok(())
    }
    fn change_thing(&self, id: &str, f: impl FnOnce(&mut Thing) -> NexusResult<()>) -> NexusResult<Thing> {
        self.with_active_dek(|dek| {
            self.db.with_conn_mut(|c| {
                let t = c.transaction()?;
                let mut x = Self::read_thing(dek, &t, id)?;
                f(&mut x)?;
                x.updated_at = Utc::now().to_rfc3339();
                Self::write_thing(dek, &t, &x)?;
                t.commit()?;
                Ok(x)
            })
        })
    }

    /// Everything that opens, the newest first, and how many things do not.
    pub fn list_kept(&self) -> NexusResult<(Vec<Thing>, usize)> {
        let out = self.with_active_dek(|dek| {
            let rows: Vec<(String, Vec<u8>, Vec<u8>)> = self.db.with_conn(|c| {
                let mut s = c.prepare("SELECT id, sealed, nonce FROM vault_things")?;
                let r = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?;
                Ok(r)
            })?;
            let all = rows.len();
            let mut out: Vec<Thing> = rows.iter().filter_map(|(id, s, n)| Self::open_thing(dek, id, s, n).ok()).collect();
            out.sort_by(|a, b| b.about.favorite.cmp(&a.about.favorite).then_with(|| b.created_at.cmp(&a.created_at)));
            let lost = all - out.len();
            Ok((out, lost))
        })?;
        self.sweep_kept();
        Ok(out)
    }
    /// Halves that were never finished: the window was closed in the middle.
    fn sweep_kept(&self) {
        for e in std::fs::read_dir(self.kept_dir()).into_iter().flatten().flatten() {
            let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > Duration::from_secs(3600));
            if old && e.path().extension().is_some_and(|x| x == "part") {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }

    /// A new thing, or other words for one that is there. What is in it stays.
    pub fn save_kept(&self, id: Option<&str>, about: About) -> NexusResult<Thing> {
        let about = checked(about)?;
        if let Some(id) = id.filter(|i| !i.is_empty()) {
            return self.change_thing(id, |t| {
                t.about = about;
                Ok(())
            });
        }
        self.with_active_dek(|dek| {
            let now = Utc::now().to_rfc3339();
            let t = Thing { id: Uuid::new_v4().to_string(), about, created_at: now.clone(), updated_at: now, ..Thing::default() };
            self.db.with_conn(|c| {
                if c.query_row("SELECT COUNT(*) FROM vault_things", [], |r| r.get::<_, i64>(0))? >= MOST_THINGS {
                    return Err(invalid("There are already two thousand things here. Delete one first."));
                }
                Self::write_thing(dek, c, &t)
            })?;
            Ok(t)
        })
    }

    /// A file begins to come in. Gives the name its pieces are sent under.
    pub fn kept_begin(&self, id: &str, path: &str, size: u64) -> NexusResult<String> {
        let t = self.with_active_dek(|dek| self.db.with_conn(|c| Self::read_thing(dek, c, id)))?;
        if size > MOST_BYTES {
            return Err(invalid("One file can have 4 GB here."));
        }
        if t.items.len() >= MOST_FILES {
            return Err(invalid("One thing can hold 5,000 files. Pack the folder into a ZIP first."));
        }
        let dir = self.kept_dir();
        std::fs::create_dir_all(&dir)?;
        crate::disk::room_for(&dir, size)?;
        let item = Uuid::new_v4().to_string();
        let mut to = BufWriter::new(File::create(self.kept_at(&item, "part"))?);
        to.write_all(MAGIC)?;
        let mut coming = self.coming.lock().unwrap_or_else(|e| e.into_inner());
        // One that was given up by a window that is not there any more.
        if coming.len() > 16 {
            coming.remove(0);
        }
        coming.push(Coming { thing: id.into(), item: item.clone(), path: way(path), size, had: 0, n: 0, to });
        Ok(item)
    }

    /// The next piece, in order. With the last one the file is in the vault: gives back the thing it belongs to.
    pub fn kept_piece(&self, item: &str, bytes: &[u8], last: bool) -> NexusResult<Option<Thing>> {
        let mut all = self.coming.lock().unwrap_or_else(|e| e.into_inner());
        let at = all.iter().position(|c| c.item == item).ok_or_else(|| invalid("This file was stopped. Add it again."))?;
        let mut c = all.remove(at);
        let out = (|| {
            if bytes.len() > PIECE || c.had + bytes.len() as u64 > c.size || (last && c.had + bytes.len() as u64 != c.size) {
                return Err(invalid("This file changed while it was read. Add it again."));
            }
            self.with_active_dek(|dek| write_piece(dek, &mut c.to, &c.thing, &c.item, c.n, last, bytes))?;
            c.had += bytes.len() as u64;
            c.n += 1;
            if last {
                c.to.flush()?;
                c.to.get_ref().sync_all()?;
            }
            Ok(())
        })();
        if let Err(e) = out {
            drop(c);
            let _ = std::fs::remove_file(self.kept_at(item, "part"));
            return Err(e);
        }
        if !last {
            all.push(c);
            return Ok(None);
        }
        drop(all);
        let (thing, path, size) = (c.thing.clone(), c.path.clone(), c.size);
        drop(c);
        self.kept_finish(&thing, item, path, size).inspect_err(|_| {
            for end in ["part", "nxkept", "small"] {
                let _ = std::fs::remove_file(self.kept_at(item, end));
            }
        }).map(Some)
    }
    fn kept_finish(&self, thing: &str, item: &str, path: String, size: u64) -> NexusResult<Thing> {
        std::fs::rename(self.kept_at(item, "part"), self.kept_at(item, "nxkept"))?;
        let mut picture = false;
        if size <= MOST_SHOWN && size > 0 {
            self.with_active_dek(|dek| {
                let mut p = Pieces::open(dek, &self.kept_at(item, "nxkept"), thing, item)?;
                let mut all = p.next()?.unwrap_or_default();
                if shown_as(&all).is_none() {
                    return Ok(());
                }
                while let Some(more) = p.next()? {
                    all.extend_from_slice(&more);
                }
                if let Some(s) = small(&all) {
                    let mut to = BufWriter::new(File::create(self.kept_at(item, "small"))?);
                    to.write_all(MAGIC)?;
                    write_piece(dek, &mut to, thing, &format!("{item}:small"), 0, true, &s)?;
                    to.flush()?;
                    picture = true;
                }
                Ok(())
            })?;
        }
        self.change_thing(thing, |t| {
            t.items.push(Item { id: item.into(), path, bytes: size, picture });
            Ok(())
        })
    }
    /// The page changed its mind in the middle.
    pub fn kept_stop(&self, item: &str) -> NexusResult<()> {
        self.coming.lock().unwrap_or_else(|e| e.into_inner()).retain(|c| c.item != item);
        let _ = std::fs::remove_file(self.kept_at(an_id(item)?, "part"));
        Ok(())
    }

    fn kept_item(&self, id: &str, item: &str) -> NexusResult<Item> {
        self.with_active_dek(|dek| self.db.with_conn(|c| Self::read_thing(dek, c, id)))?.items.into_iter().find(|i| i.id == item).ok_or_else(gone)
    }
    fn kept_out(&self, id: &str, item: &Item, mut each: impl FnMut(&[u8]) -> NexusResult<()>) -> NexusResult<()> {
        let key = self.with_active_dek(|dek| Ok(Zeroizing::new(*dek)))?;
        let (mut p, mut had) = (Pieces::open(&key, &self.kept_at(an_id(&item.id)?, "nxkept"), id, &item.id)?, 0);
        while let Some(piece) = p.next()? {
            had += piece.len() as u64;
            each(&piece)?;
        }
        if had == item.bytes { Ok(()) } else { Err(damaged()) }
    }

    /// One picture, opened in memory: its kind and its bytes.
    pub fn kept_picture(&self, id: &str, item: &str, small: bool) -> NexusResult<(&'static str, Zeroizing<Vec<u8>>)> {
        let it = self.kept_item(id, item)?;
        if !it.picture {
            return Err(invalid("This is not a picture NEXUS can show."));
        }
        if small {
            let name = format!("{item}:small");
            return self.with_active_dek(|dek| Ok(("image/jpeg", Pieces::open(dek, &self.kept_at(&it.id, "small"), id, &name)?.next()?.ok_or_else(damaged)?)));
        }
        let mut all = Zeroizing::new(Vec::with_capacity(it.bytes as usize));
        self.kept_out(id, &it, |p| {
            all.extend_from_slice(p);
            Ok(())
        })?;
        Ok((shown_as(&all).ok_or_else(damaged)?, all))
    }

    /// Takes one file out of a thing, or all of it with what is in it.
    pub fn delete_kept(&self, id: &str, item: Option<&str>) -> NexusResult<Option<Thing>> {
        let (gone, left): (Vec<String>, _) = match item {
            Some(i) => {
                let t = self.change_thing(id, |t| {
                    let before = t.items.len();
                    t.items.retain(|x| x.id != i);
                    if t.items.len() == before { Err(gone()) } else { Ok(()) }
                })?;
                (vec![i.into()], Some(t))
            }
            None => self.with_active_dek(|dek| {
                self.db.with_conn(|c| {
                    // One that is damaged can still be thrown away; its files have no names then and stay as noise.
                    let items = match Self::read_thing(dek, c, id) {
                        Ok(t) => t.items.into_iter().map(|i| i.id).collect(),
                        Err(NexusError::NotFound(m)) => return Err(NexusError::NotFound(m)),
                        Err(_) => vec![],
                    };
                    c.execute("DELETE FROM vault_things WHERE id = ?1", params![id])?;
                    Ok((items, None))
                })
            })?,
        };
        for i in gone {
            for end in ["nxkept", "small"] {
                let _ = std::fs::remove_file(self.kept_at(an_id(&i)?, end));
            }
        }
        Ok(left)
    }

    /// Writes files in clear where the user asked. The vault does not protect those.
    pub fn export_kept(&self, id: &str, item: Option<&str>, dir: &Path) -> NexusResult<PathBuf> {
        let t = self.with_active_dek(|dek| self.db.with_conn(|c| Self::read_thing(dek, c, id)))?;
        let wanted: Vec<&Item> = t.items.iter().filter(|i| item.is_none_or(|w| i.id == w)).collect();
        if wanted.is_empty() {
            return Err(invalid("There is no file in it."));
        }
        std::fs::create_dir_all(dir)?;
        crate::disk::room_for(dir, wanted.iter().map(|i| i.bytes).sum())?;
        let alone = wanted.len() == 1;
        // Several go into a folder of their own; a folder keeps its shape.
        let root = if alone { dir.to_path_buf() } else { crate::names::free(dir, &crate::names::safe(&t.about.title, 60).unwrap_or_else(|| "From the vault".into())) };
        let (mut first, mut made) = (None, Vec::new());
        let done = (|| {
            for i in &wanted {
                let rel = if alone { i.path.rsplit('/').next().unwrap_or("file").to_owned() } else { way(&i.path) };
                let aim = root.join(&rel);
                let folder = aim.parent().unwrap_or(&root).to_path_buf();
                std::fs::create_dir_all(&folder)?;
                let to = crate::names::free(&folder, &aim.file_name().unwrap_or_default().to_string_lossy());
                let mut f = BufWriter::new(std::fs::OpenOptions::new().write(true).create_new(true).open(&to)?);
                made.push(to.clone());
                self.kept_out(id, i, |p| Ok(f.write_all(p)?))?;
                f.flush()?;
                first.get_or_insert(to);
            }
            Ok(())
        })();
        if let Err(e) = done {
            // Half of a private file left in the open helps nobody.
            for f in made {
                let _ = std::fs::remove_file(f);
            }
            return Err(e);
        }
        self.logger.info("vault", "Files of the vault were exported at the user's request.");
        Ok(if alone { first.unwrap_or(root) } else { root })
    }

    /// For a copy of the vault: what fits, and how many things do not.
    pub(super) fn copy_kept(&self) -> NexusResult<(Vec<KeptCopy>, usize, usize)> {
        use base64::Engine;
        let (all, mut lost) = self.list_kept()?;
        let (mut out, mut room, mut large) = (Vec::new(), MOST_COPY, 0);
        for mut thing in all {
            let size: u64 = thing.items.iter().map(|i| i.bytes).sum();
            if size > room {
                large += 1;
                continue;
            }
            room -= size;
            let (mut items, mut items_b64) = (vec![], vec![]);
            for i in std::mem::take(&mut thing.items) {
                let mut bytes = Zeroizing::new(Vec::with_capacity(i.bytes as usize));
                match self.kept_out(&thing.id, &i, |p| { bytes.extend_from_slice(p); Ok(()) }) {
                    Ok(()) => {
                        items_b64.push(super::B64.encode(&*bytes));
                        items.push(i);
                    }
                    Err(NexusError::VaultLocked) => return Err(NexusError::VaultLocked),
                    Err(_) => lost += 1,
                }
            }
            thing.items = items;
            out.push(KeptCopy { thing, items_b64 });
        }
        Ok((out, lost, large))
    }
    /// Brings things back. One that was changed after the copy stays as it is.
    pub(super) fn restore_kept(&self, copies: Vec<KeptCopy>) -> NexusResult<(usize, usize)> {
        use base64::Engine;
        let mine: std::collections::HashMap<String, String> = self.list_kept()?.0.into_iter().map(|t| (t.id, t.updated_at)).collect();
        let (mut back, mut same) = (0, 0);
        for c in copies {
            let id = c.thing.id.clone();
            if Uuid::parse_str(&id).is_err() || mine.get(&id).is_some_and(|at| *at >= c.thing.updated_at) {
                same += 1;
                continue;
            }
            let about = checked(c.thing.about.clone())?;
            let before: Vec<String> = if mine.contains_key(&id) { self.with_active_dek(|dek| self.db.with_conn(|x| Self::read_thing(dek, x, &id)))?.items.into_iter().map(|i| i.id).collect() } else { vec![] };
            self.with_active_dek(|dek| {
                let t = Thing { about, items: vec![], id: id.clone(), created_at: c.thing.created_at.clone(), updated_at: String::new() };
                self.db.with_conn(|x| Self::write_thing(dek, x, &t))
            })?;
            for (i, b64) in c.thing.items.iter().zip(&c.items_b64).take(MOST_FILES) {
                let bytes = Zeroizing::new(super::B64.decode(b64).map_err(|_| NexusError::Crypto("A file in the copy is damaged.".into()))?);
                let item = self.kept_begin(&id, &i.path, bytes.len() as u64)?;
                let n = bytes.len().div_ceil(PIECE).max(1);
                for k in 0..n {
                    self.kept_piece(&item, &bytes[k * PIECE..bytes.len().min((k + 1) * PIECE)], k + 1 == n)?;
                }
            }
            for i in before {
                for end in ["nxkept", "small"] {
                    let _ = std::fs::remove_file(self.kept_at(an_id(&i)?, end));
                }
            }
            back += 1;
        }
        Ok((back, same))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use crate::logging::StructuredLogger;
    use tempfile::TempDir;

    const PW: &str = "Correct-Horse-9";
    fn vault(dir: &Path) -> VaultManager {
        let v = VaultManager::new_for_test(Database::open(&dir.join("v.db")).unwrap(), StructuredLogger::new(), 15);
        v.initialize(PW).unwrap();
        v
    }
    fn about(title: &str) -> About {
        About { title: title.into(), name: "Reison".into(), note: "one\ntwo".into(), favorite: false }
    }
    fn put(v: &VaultManager, id: &str, path: &str, bytes: &[u8]) -> Thing {
        let item = v.kept_begin(id, path, bytes.len() as u64).unwrap();
        let n = bytes.len().div_ceil(PIECE).max(1);
        let mut out = None;
        for k in 0..n {
            out = v.kept_piece(&item, &bytes[k * PIECE..bytes.len().min((k + 1) * PIECE)], k + 1 == n).unwrap();
        }
        out.unwrap()
    }
    fn picture() -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(900, 600).write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }
    fn on_disk(dir: &Path) -> Vec<u8> {
        let mut all = vec![];
        for d in [dir.to_path_buf(), dir.join("VaultFiles")] {
            for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
                all.extend(std::fs::read(e.path()).unwrap_or_default());
            }
        }
        all
    }

    #[test]
    fn a_folder_goes_in_and_comes_out_the_same_and_nothing_can_be_read_meanwhile() {
        let dir = TempDir::new().unwrap();
        let v = vault(dir.path());
        let t = v.save_kept(None, about("Holidays")).unwrap();
        // Longer than two pieces, so that the seams are there.
        let large: Vec<u8> = (0..PIECE * 2 + 77).map(|i| (i % 251) as u8).collect();
        put(&v, &t.id, "Holidays/day 1/film.bin", &large);
        put(&v, &t.id, "Holidays/SECRETWORD.txt", b"PLAINTEXTMARK");
        put(&v, &t.id, "Holidays/../../empty", b"");
        let t = put(&v, &t.id, "Holidays/sea.png", &picture());
        assert_eq!(t.items.iter().map(|i| i.path.as_str()).collect::<Vec<_>>(), ["Holidays/day 1/film.bin", "Holidays/SECRETWORD.txt", "Holidays/empty", "Holidays/sea.png"]);
        assert_eq!(t.items.iter().map(|i| i.picture).collect::<Vec<_>>(), [false, false, false, true]);
        let raw = on_disk(dir.path());
        for word in [&b"SECRETWORD"[..], b"PLAINTEXTMARK", b"Holidays", b"Reison"] {
            assert!(!raw.windows(word.len()).any(|w| w == word), "{} lies on the disk", String::from_utf8_lossy(word));
        }
        let (kind, full) = v.kept_picture(&t.id, &t.items[3].id, false).unwrap();
        assert_eq!((kind, full.as_slice()), ("image/png", picture().as_slice()));
        assert!(v.kept_picture(&t.id, &t.items[3].id, true).unwrap().1.len() < 20_000);
        assert!(v.kept_picture(&t.id, &t.items[1].id, false).is_err());

        let out = dir.path().join("out");
        let root = v.export_kept(&t.id, None, &out).unwrap();
        assert_eq!(std::fs::read(root.join("Holidays/day 1/film.bin")).unwrap(), large);
        assert_eq!(std::fs::read(root.join("Holidays/SECRETWORD.txt")).unwrap(), b"PLAINTEXTMARK");
        // Never over what is there.
        let again = v.export_kept(&t.id, Some(&t.items[1].id), &out).unwrap();
        let more = v.export_kept(&t.id, Some(&t.items[1].id), &out).unwrap();
        assert!(again != more && again.is_file() && more.is_file());

        v.lock().unwrap();
        assert!(matches!(v.list_kept(), Err(NexusError::VaultLocked)));
        assert!(matches!(v.export_kept(&t.id, None, &out), Err(NexusError::VaultLocked)));
        v.unlock(PW).unwrap();
        let t = v.save_kept(Some(&t.id), About { title: " New ".into(), ..about("x") }).unwrap();
        assert_eq!((t.about.title.as_str(), t.items.len()), ("New", 4));
        v.delete_kept(&t.id, Some(&t.items[0].id)).unwrap();
        assert_eq!(v.list_kept().unwrap().0[0].items.len(), 3);
        v.delete_kept(&t.id, None).unwrap();
        assert!(v.list_kept().unwrap().0.is_empty());
        assert_eq!(std::fs::read_dir(dir.path().join("VaultFiles")).unwrap().count(), 0, "nothing stays behind");
    }

    #[test]
    fn what_was_cut_moved_or_stopped_is_noticed() {
        let dir = TempDir::new().unwrap();
        let v = vault(dir.path());
        let t = v.save_kept(None, about("a")).unwrap();
        let large = vec![7u8; PIECE + 10];
        let t = put(&v, &t.id, "a.bin", &large);
        let t = put(&v, &t.id, "b.bin", &large);
        let (a, b) = (v.kept_at(&t.items[0].id, "nxkept"), v.kept_at(&t.items[1].id, "nxkept"));
        let whole = std::fs::read(&a).unwrap();
        std::fs::write(&a, &whole[..8 + 29 + PIECE + 16]).unwrap();
        let out = dir.path().join("out");
        assert!(matches!(v.export_kept(&t.id, Some(&t.items[0].id), &out), Err(NexusError::Crypto(_))), "the end is missing");
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), 0, "and no half stays");
        std::fs::write(&a, std::fs::read(&b).unwrap()).unwrap();
        assert!(v.export_kept(&t.id, Some(&t.items[0].id), &out).is_err(), "another file in its place");

        let item = v.kept_begin(&t.id, "c", 10).unwrap();
        assert!(v.kept_piece(&item, b"12345", true).is_err(), "shorter than it said");
        assert!(v.kept_piece(&item, b"12345", false).is_err(), "and it does not go on");
        let item = v.kept_begin(&t.id, "c", 10).unwrap();
        v.kept_piece(&item, b"12345", false).unwrap();
        v.kept_stop(&item).unwrap();
        assert!(!v.kept_at(&item, "part").exists());
        let item = v.kept_begin(&t.id, "c", 10).unwrap();
        v.lock().unwrap();
        assert!(v.kept_piece(&item, b"1234567890", true).is_err());
        v.unlock(PW).unwrap();
        assert_eq!(v.list_kept().unwrap().0[0].items.len(), 2);
        assert!(v.kept_begin(&t.id, "c", MOST_BYTES + 1).is_err());
        assert!(v.kept_stop("../../v").is_err());
        assert!(v.save_kept(None, About::default()).is_err());
    }

    #[test]
    fn a_copy_of_the_vault_brings_them_to_another_computer() {
        let (one, two) = (TempDir::new().unwrap(), TempDir::new().unwrap());
        let v = vault(one.path());
        let t = v.save_kept(None, about("Pictures")).unwrap();
        put(&v, &t.id, "P/sea.png", &picture());
        let file = one.path().join("copy.nxvault");
        v.export_encrypted_backup("Another-Pass-77", &file).unwrap();
        let w = vault(two.path());
        assert_eq!(w.restore_encrypted_backup("Another-Pass-77", &file).unwrap(), (1, 0));
        let l = w.list_kept().unwrap().0;
        assert_eq!((l[0].about.title.as_str(), l[0].items[0].path.as_str()), ("Pictures", "P/sea.png"));
        assert_eq!(*w.kept_picture(&l[0].id, &l[0].items[0].id, false).unwrap().1, picture());
        assert_eq!(w.restore_encrypted_backup("Another-Pass-77", &file).unwrap(), (0, 1), "the second time it is there already");
    }
}
