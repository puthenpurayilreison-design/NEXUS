//! A whole copy of NEXUS in one locked file: countdowns, the vault, chats, lists, pictures, settings and the keys of your
//! services. With the file and its password another computer becomes this one.
//!
//! The file is a `.nxsafe` like those of NEXUS Security (`security.rs`), so it can also be opened there. Inside, a tar:
//! `about.json`, `nexus.db` (written by SQLite itself while everything goes on), the folders with pictures, and `keys`, sealed
//! once more: who unlocks the file to look around does not write the keys on the disk. After it is written the file is opened
//! again and read to its end; only then it counts as made.
//!
//! A copy is put back at the next start, before anything is open. What was there is moved aside, never deleted, and can be put
//! back in the same way. If the computer goes off in the middle, the next start goes on from where it was.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::security::{About, MAX, Opener, Sealer, tar_head};
use crate::settings::{AppSettings, SettingsManager};
use crate::tempmail::keyring::CredentialVault;
use chrono::{DateTime, Local, NaiveDateTime, TimeZone, Utc};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use zeroize::Zeroizing;

/// How often a copy is made by itself, in days.
pub const EVERY: &[(&str, i64)] = &[("never", 0), ("day", 1), ("week", 7), ("month", 30)];
const DB: &str = "nexus.db";
const FOLDERS: &[&str] = &["Counts", "Home", "AI-Attachments", "TempMailAttachments", "Covers", "VaultFiles"];
const FILES: &[&str] = &["phones.json"];
const ABOUT: &str = "about.json";
const KEYS: &str = "keys";
/// The keys again, closed with the key of this computer, until they are in their place.
const KEYS_HERE: &str = "keys.here";
/// A copy that is ready to be put back.
const NEW: &str = "Restore.new";
const PLAN: &str = "plan.json";
const GO: &str = "go";
const BEFORE: &str = "Before ";
const PASSWORD: &str = "copies:password";
const LAST: &str = "copies_last";
const STAMP: &str = "%Y-%m-%d %H.%M";
/// What the page keeps by itself (which picture, which sort order), told by the page.
const PAGE: &str = "page_memory";
const PAGE_BACK: &str = "page_memory_back";

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

/// What a copy says about itself.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Card {
    /// The version of this form.
    pub nexus_copy: u32,
    pub version: String,
    pub made: String,
    pub computer: String,
    /// Where things were: on another computer they are somewhere else.
    pub data: String,
    pub home: String,
    /// How many of each thing, by the name of its table.
    pub holds: serde_json::Map<String, Value>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Now {
    /// making | opening
    pub doing: Option<&'static str>,
    pub share: f64,
    pub done: Option<Value>,
    pub wrong: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct Plan {
    /// The names that come from the copy, at the top of the folder.
    names: Vec<String>,
    made: String,
    computer: String,
    /// Where what was there has been put; set when it begins.
    #[serde(default)]
    aside: Option<String>,
}

#[derive(Clone)]
pub struct Copies {
    settings: Arc<SettingsManager>,
    db: Database,
    keyring: CredentialVault,
    logger: StructuredLogger,
    data_dir: PathBuf,
    now: Arc<Mutex<Now>>,
    stop: Arc<AtomicBool>,
    cost: crate::security::Cost,
}

pub fn computer() -> String {
    let raw = std::env::var("COMPUTERNAME").or_else(|_| std::fs::read_to_string("/etc/hostname")).unwrap_or_default();
    crate::names::safe(raw.trim(), 40).unwrap_or_else(|| "This computer".into())
}

/// "NEXUS copy REISON-PC 2026-12-24 15.31 auto.nxsafe": whose it is, when, and whether NEXUS made it by itself.
fn read_name(file: &str) -> Option<(String, DateTime<Local>, bool)> {
    let s = file.strip_suffix(".nxsafe")?.strip_prefix("NEXUS copy ")?;
    // "(2)" when two were made in the same minute.
    let s = s.rsplit_once(" (").filter(|(_, n)| n.ends_with(')')).map_or(s, |(a, _)| a);
    let (s, auto) = s.strip_suffix(" auto").map_or((s, false), |a| (a, true));
    let at = s.len().checked_sub(16).filter(|n| s.is_char_boundary(*n))?;
    let when = NaiveDateTime::parse_from_str(&s[at..], STAMP).ok()?;
    Some((s[..at].trim_end().to_string(), Local.from_local_datetime(&when).earliest()?, auto))
}

/// Files under `dir`, with their way from it. Links lead elsewhere and stay out.
fn files_under(dir: &Path) -> Vec<(PathBuf, String, u64)> {
    let (mut out, mut todo) = (Vec::new(), vec![dir.to_path_buf()]);
    while let Some(d) = todo.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let Ok(t) = e.file_type() else { continue };
            let p = e.path();
            if t.is_dir() {
                todo.push(p);
            } else if t.is_file() {
                let Ok(rel) = p.strip_prefix(dir) else { continue };
                let rel = rel.to_string_lossy().replace('\\', "/");
                out.push((p, rel, e.metadata().map(|m| m.len()).unwrap_or(0)));
            }
        }
    }
    out.sort();
    out
}

fn holds(conn: &Connection) -> serde_json::Map<String, Value> {
    const WHAT: &[(&str, &str)] = &[
        ("counts", "counts"), ("vault", "vault_items"), ("documents", "vault_documents"), ("chats", "ai_conversations"), ("study", "study_sets"), ("downloads", "downloads"), ("media", "media_history"),
        ("mailboxes", "tempmail_mailboxes"), ("channels", "live_channels"), ("codes", "qr_history"), ("transfers", "transfers"),
    ];
    WHAT.iter()
        .filter_map(|(name, table)| {
            let n: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).ok()?;
            (n > 0).then(|| (name.to_string(), json!(n)))
        })
        .collect()
}

fn is_sound(conn: &Connection) -> bool {
    conn.query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0)).is_ok_and(|s| s == "ok")
}

fn setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value_json FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional().ok().flatten()
}
fn set_setting(conn: &Connection, key: &str, value: &str) -> NexusResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        [key, value, &Utc::now().to_rfc3339()],
    )?;
    Ok(())
}

/// "1.0.0.73" is older than "1.0.0.100".
fn numbers(version: &str) -> Vec<u32> {
    version.split('.').map(|p| p.trim().parse().unwrap_or(0)).collect()
}

impl Copies {
    pub fn new(db: Database, settings: Arc<SettingsManager>, keyring: CredentialVault, logger: StructuredLogger, data_dir: &Path) -> Self {
        // A copy that was opened and never put back holds everything in the clear for this computer.
        let left = data_dir.join(NEW);
        if left.exists() && !left.join(GO).exists() {
            let _ = std::fs::remove_dir_all(&left);
        }
        let cost = if cfg!(test) { crate::security::Cost { memory_kib: 64, passes: 1, lanes: 1 } } else { MAX };
        Self { settings, db, keyring, logger, data_dir: data_dir.to_path_buf(), now: Arc::default(), stop: Arc::default(), cost }
    }
    fn now(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn is_busy(&self) -> bool {
        self.now().doing.is_some()
    }

    fn dir(&self) -> NexusResult<PathBuf> {
        Ok(PathBuf::from(self.settings.get()?.backup_dir))
    }

    /// The copies in the folder, the newest first.
    fn list(&self) -> Vec<Value> {
        let me = computer();
        let mut all: Vec<_> = self
            .dir()
            .ok()
            .and_then(|d| std::fs::read_dir(d).ok())
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let (whose, at, auto) = read_name(&name)?;
                let size = e.metadata().ok()?.len();
                Some((at, json!({ "path": e.path().to_string_lossy(), "name": name, "size": size, "at": at.to_rfc3339(), "computer": whose, "here": whose == me, "auto": auto })))
            })
            .collect();
        all.sort_by_key(|x| std::cmp::Reverse(x.0));
        all.into_iter().map(|x| x.1).collect()
    }

    /// When the last copy of this computer was made, also when its disk is not connected.
    fn last(&self) -> Option<DateTime<Utc>> {
        let said: Option<String> = self.db.with_conn(|c| Ok(setting(c, LAST))).ok().flatten();
        said.and_then(|s| DateTime::parse_from_rfc3339(s.trim_matches('"')).ok()).map(|d| d.with_timezone(&Utc))
    }

    pub fn state(&self) -> NexusResult<Value> {
        let s = self.settings.get()?;
        let dir = PathBuf::from(&s.backup_dir);
        let days = EVERY.iter().find(|e| e.0 == s.copy_every).map_or(0, |e| e.1);
        let last = self.last();
        let mut before: Vec<Value> = std::fs::read_dir(&self.data_dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let at = NaiveDateTime::parse_from_str(name.strip_prefix(BEFORE)?.get(..19)?, "%Y-%m-%d %H.%M.%S").ok()?;
                Some(json!({ "name": name, "at": Local.from_local_datetime(&at).earliest()?.to_rfc3339(), "size": files_under(&e.path()).iter().map(|f| f.2).sum::<u64>() }))
            })
            .collect();
        before.sort_by_key(|b| std::cmp::Reverse(b["name"].as_str().unwrap_or("").to_string()));
        Ok(json!({
            "dir": s.backup_dir, "there": dir.is_dir(), "same_disk": crate::disk::same(&dir, &self.data_dir),
            "every": s.copy_every, "keep": s.copy_keep, "password": self.keyring.has_secret(PASSWORD),
            "list": self.list(), "last": last.map(|l| l.to_rfc3339()),
            "late": days > 0 && last.is_some_and(|l| Utc::now() - l > chrono::Duration::days(days * 2 + 1)),
            "now": self.now().clone(), "before": before, "computer": computer(),
        }))
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    /// Begins one piece of work on a thread of its own.
    fn work(&self, doing: &'static str, f: impl FnOnce(&Self) -> NexusResult<Value> + Send + 'static) -> NexusResult<()> {
        {
            let mut n = self.now();
            if n.doing.is_some() {
                return Err(invalid("A copy is being worked on already."));
            }
            *n = Now { doing: Some(doing), ..Now::default() };
        }
        self.stop.store(false, Ordering::Relaxed);
        let me = self.clone();
        std::thread::spawn(move || {
            let answer = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&me))).unwrap_or_else(|_| Err(NexusError::Internal("Something went wrong inside NEXUS. Nothing was changed.".into())));
            let mut n = me.now();
            *n = match answer {
                Ok(done) => Now { done: Some(done), share: 1.0, ..Now::default() },
                Err(e) => Now { wrong: Some(e.said()), ..Now::default() },
            };
        });
        Ok(())
    }
    fn tick(&self, share: f64) -> NexusResult<()> {
        if self.stop.load(Ordering::Relaxed) {
            return Err(NexusError::Cancelled);
        }
        self.now().share = share.clamp(0.0, 0.999);
        Ok(())
    }

    fn good(password: &str) -> NexusResult<()> {
        if password.chars().count() < 8 {
            return Err(invalid("Use a password of at least 8 characters."));
        }
        Ok(())
    }

    /// Makes a copy now. Without a password the one kept for the copies that are made by themselves is used.
    pub fn make(&self, password: Option<Zeroizing<String>>, auto: bool) -> NexusResult<()> {
        let password = match password {
            Some(p) => p,
            None => self.keyring.get_secret(PASSWORD)?.ok_or_else(|| invalid("Choose a password for the copy."))?,
        };
        Self::good(&password)?;
        self.work("making", move |me| me.write(&password, auto))
    }

    fn write(&self, password: &str, auto: bool) -> NexusResult<Value> {
        let dir = self.dir()?;
        std::fs::create_dir_all(&dir).map_err(|_| invalid(format!("The folder for the copies cannot be reached: {}. Is its disk connected?", dir.display())))?;
        let staging = self.data_dir.join("Staging");
        std::fs::create_dir_all(&staging)?;
        // SQLite writes a whole and tidy copy while everybody goes on working.
        let copy = tempfile::Builder::new().prefix("copy-").suffix(".db").tempfile_in(&staging)?.into_temp_path();
        std::fs::remove_file(&copy)?;
        let conn = Connection::open(self.data_dir.join(DB))?;
        conn.busy_timeout(Duration::from_secs(10))?;
        conn.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
        drop(conn);
        let card = {
            let conn = Connection::open_with_flags(&copy, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            if !is_sound(&conn) {
                return Err(NexusError::Database("database disk image is malformed".into()));
            }
            Card {
                nexus_copy: 1,
                version: crate::VERSION.into(),
                made: Local::now().to_rfc3339(),
                computer: computer(),
                data: self.data_dir.to_string_lossy().into_owned(),
                home: dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_default(),
                holds: holds(&conn),
            }
        };
        self.tick(0.03)?;

        let mut all: Vec<(PathBuf, String, u64)> = vec![(copy.to_path_buf(), DB.into(), std::fs::metadata(&copy)?.len())];
        for f in FOLDERS {
            all.extend(files_under(&self.data_dir.join(f)).into_iter().map(|(p, rel, n)| (p, format!("{f}/{rel}"), n)));
        }
        for f in FILES {
            let p = self.data_dir.join(f);
            if let Ok(m) = std::fs::metadata(&p) {
                all.push((p, f.to_string(), m.len()));
            }
        }
        let size: u64 = all.iter().map(|f| f.2).sum();
        crate::disk::room_for(&dir, size + size / 50 + (4 << 20))?;

        let stem = format!("NEXUS copy {} {}{}", card.computer, Local::now().format(STAMP), if auto { " auto" } else { "" });
        let to = crate::free_path(&dir, &stem, crate::security::EXT);
        let part = to.with_extension("nxsafe-part");
        let made = self.seal(&all, &card, password, size, &part).and_then(|count| self.prove(&part, password, size, count));
        if let Err(e) = made {
            let _ = std::fs::remove_file(&part);
            return Err(e);
        }
        std::fs::rename(&part, &to)?;
        self.db.with_conn(|c| set_setting(c, LAST, &format!("\"{}\"", Utc::now().to_rfc3339())))?;
        self.logger.info("copies", &format!("A copy of NEXUS was made and read again: {} files", all.len()));
        if auto {
            self.thin_out();
        }
        Ok(json!({ "path": to.to_string_lossy(), "name": to.file_name().map(|n| n.to_string_lossy()), "size": std::fs::metadata(&to)?.len(), "files": all.len(), "holds": card.holds }))
    }

    /// Writes the locked file. Returns how many entries it has.
    fn seal(&self, all: &[(PathBuf, String, u64)], card: &Card, password: &str, size: u64, part: &Path) -> NexusResult<usize> {
        let about = About { name: format!("NEXUS copy {}", Local::now().format("%Y-%m-%d")), kind: "folder".into(), size, files: all.len() };
        let mut to = Sealer::new(BufWriter::new(File::create(part)?), &about, password, None, self.cost)?;
        let small = |to: &mut Sealer<BufWriter<File>>, name: &str, b: &[u8]| -> NexusResult<()> {
            let mut h = tar::Header::new_gnu();
            h.set_mode(0o600);
            h.set_mtime(Utc::now().timestamp().max(0) as u64);
            to.write_all(&tar_head(h, name, b.len() as u64)?)?;
            to.write_all(b)?;
            to.write_all(&[0u8; 512][..(512 - b.len() % 512) % 512])?;
            Ok(())
        };
        small(&mut to, ABOUT, &serde_json::to_vec_pretty(card)?)?;
        let shut = crate::security::close_small(&to.key_for(KEYS), &self.keyring.all()?)?;
        small(&mut to, KEYS, &shut)?;
        let (mut buf, mut done, mut count) = (Zeroizing::new(vec![0u8; 256 * 1024]), 0u64, 2);
        for (path, name, _) in all {
            let mut f = match File::open(path) {
                Ok(f) => f,
                // A picture that was deleted a moment ago is not in the copy, nor in NEXUS.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound && name != DB => continue,
                Err(e) => return Err(e.into()),
            };
            let m = f.metadata()?;
            let mut h = tar::Header::new_gnu();
            h.set_metadata_in_mode(&m, tar::HeaderMode::Complete);
            to.write_all(&tar_head(h, name, m.len())?)?;
            let mut left = m.len();
            while left > 0 {
                let most = buf.len().min(usize::try_from(left).unwrap_or(usize::MAX));
                let n = f.read(&mut buf[..most])?;
                if n == 0 {
                    return Err(invalid(format!("{name} changed while it was read. Try again.")));
                }
                to.write_all(&buf[..n])?;
                left -= n as u64;
                done += n as u64;
                self.tick(0.05 + 0.55 * done as f64 / size.max(1) as f64)?;
            }
            to.write_all(&[0u8; 512][..(512 - (m.len() % 512) as usize) % 512])?;
            count += 1;
        }
        to.write_all(&[0u8; 1024])?;
        to.finish()?.get_ref().sync_all()?;
        Ok(count)
    }

    /// Opens what was just written and reads it to the end. A copy that nobody can open is not a copy.
    fn prove(&self, part: &Path, password: &str, size: u64, count: usize) -> NexusResult<()> {
        let mut from = Opener::new(BufReader::new(File::open(part)?), password, None)?;
        let (mut seen, mut done, mut buf) = (0usize, 0u64, vec![0u8; 256 * 1024]);
        let read = (|| -> NexusResult<()> {
            let mut a = tar::Archive::new(&mut from);
            for e in a.entries()? {
                let mut e = e?;
                seen += 1;
                loop {
                    let n = e.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    done += n as u64;
                    self.tick(0.6 + 0.4 * done as f64 / size.max(1) as f64)?;
                }
            }
            Ok(())
        })();
        let rest = std::io::copy(&mut from, &mut std::io::sink());
        if let Some(why) = from.fault.take() {
            return Err(why);
        }
        read?;
        rest?;
        if seen != count {
            return Err(invalid("The copy was read again and is not complete. Try again."));
        }
        Ok(())
    }

    /// Of those that were made by themselves on this computer only the newest stay; the others go to the recycle bin.
    fn thin_out(&self) {
        let keep = self.settings.get().map(|s| s.copy_keep).unwrap_or(5).max(1);
        let old: Vec<PathBuf> = self.list().iter().filter(|c| c["auto"] == true && c["here"] == true).skip(keep).filter_map(|c| c["path"].as_str().map(PathBuf::from)).collect();
        for p in old {
            if let Err(e) = crate::cleaner::recycle_file(&p, &self.data_dir, &self.logger) {
                self.logger.warn("copies", &format!("An old copy stays: {}", e.said()));
            }
        }
    }

    /// `every`: never | day | week | month. The password is asked for once and kept where the system keeps passwords.
    pub fn every(&self, every: &str, keep: usize, password: Option<Zeroizing<String>>) -> NexusResult<()> {
        if every != "never" {
            if let Some(p) = &password {
                Self::good(p)?;
                self.keyring.put_secret(PASSWORD, p)?;
            } else if !self.keyring.has_secret(PASSWORD) {
                return Err(invalid("Choose a password for the copies first."));
            }
        }
        self.settings.change(&json!({ "copy_every": every, "copy_keep": keep }))?;
        if every == "never" {
            let _ = self.keyring.delete_secret(PASSWORD);
        }
        Ok(())
    }

    /// Looked at now and then: whether it is time. A disk that is not connected is no reason to shout; it is said once, when
    /// the last copy has become old.
    pub fn when_due(&self) -> NexusResult<bool> {
        let s = self.settings.get()?;
        let days = EVERY.iter().find(|e| e.0 == s.copy_every).map_or(0, |e| e.1);
        if days == 0 || self.is_busy() || self.now().wrong.is_some() && self.last().is_some_and(|l| Utc::now() - l < chrono::Duration::days(days) + chrono::Duration::hours(1)) {
            return Ok(false);
        }
        // An hour less than a day: who opens NEXUS every evening has one every evening.
        let due = self.last().is_none_or(|l| Utc::now() - l > chrono::Duration::days(days) - chrono::Duration::hours(1));
        let dir = PathBuf::from(&s.backup_dir);
        let there = dir.is_dir() || std::fs::create_dir_all(&dir).is_ok();
        if !due || !there {
            return Ok(false);
        }
        self.make(None, true)?;
        Ok(true)
    }

    pub fn delete(&self, path: &str) -> NexusResult<()> {
        let real = std::fs::canonicalize(path).map_err(|_| NexusError::NotFound("This copy is not there any more.".into()))?;
        let ours = std::fs::canonicalize(self.dir()?).ok();
        if ours.as_deref() != real.parent() || !real.file_name().is_some_and(|n| read_name(&n.to_string_lossy()).is_some()) {
            return Err(invalid("This is not a copy of NEXUS."));
        }
        crate::cleaner::recycle_file(Path::new(path), &self.data_dir, &self.logger)
    }

    /// A copy from their folder, or a file the page has just brought in: nothing else of the computer is read.
    fn may_open(&self, path: &str) -> NexusResult<PathBuf> {
        let real = std::fs::canonicalize(path).map_err(|_| NexusError::NotFound("This file is not there any more.".into()))?;
        let ours = [self.dir()?, self.data_dir.join("Staging")].iter().filter_map(|d| std::fs::canonicalize(d).ok()).any(|d| real.parent() == Some(d.as_path()));
        if ours && real.is_file() { Ok(real) } else { Err(invalid("Bring this file in with “Open another file”.")) }
    }

    /* ------------------------------------------------------------ putting it back */

    /// Opens a copy beside what is there and checks it. Nothing is changed before `put_back`.
    pub fn open(&self, from: PathBuf, password: Zeroizing<String>) -> NexusResult<()> {
        self.work("opening", move |me| {
            let new = me.data_dir.join(NEW);
            let _ = std::fs::remove_dir_all(&new);
            let r = me.unpack(&from, &password, &new);
            if r.is_err() {
                let _ = std::fs::remove_dir_all(&new);
            }
            r
        })
    }

    fn unpack(&self, from: &Path, password: &str, new: &Path) -> NexusResult<Value> {
        let whole = std::fs::metadata(from).map_err(|_| NexusError::NotFound("This file is not there any more.".into()))?.len();
        let mut open = Opener::new(BufReader::new(File::open(from)?), password, None).map_err(|e| match e {
            NexusError::InvalidCredentials => invalid("The password is wrong."),
            e => e,
        })?;
        let not_one = || invalid("This is a locked file, but not a copy of NEXUS. NEXUS Security opens it.");
        crate::disk::room_for(&self.data_dir, whole + whole / 10)?;
        std::fs::create_dir_all(new)?;
        let key = open.key_for(KEYS);
        let (mut card, mut names, mut keys, mut done) = (None::<Card>, Vec::<String>::new(), None, 0u64);
        let read = (|| -> NexusResult<()> {
            let mut a = tar::Archive::new(&mut open);
            for e in a.entries()? {
                let mut e = e?;
                let path = e.path()?.into_owned();
                let parts: Vec<String> = path.components().map(|c| match c { Component::Normal(n) => Some(n.to_string_lossy().into_owned()), _ => None }).collect::<Option<_>>().ok_or_else(not_one)?;
                let top = parts.first().cloned().unwrap_or_default();
                if card.is_none() {
                    let mut b = Vec::new();
                    (&mut e).take(1 << 20).read_to_end(&mut b)?;
                    card = Some(serde_json::from_slice(&b).ok().filter(|c: &Card| top == ABOUT && c.nexus_copy >= 1).ok_or_else(not_one)?);
                    let c = card.as_ref().expect("just read");
                    if c.nexus_copy > 1 || numbers(&c.version) > numbers(crate::VERSION) {
                        return Err(invalid(format!("This copy was made by NEXUS {}, and this is {}. Install the newer one first.", c.version, crate::VERSION)));
                    }
                    continue;
                }
                if !e.header().entry_type().is_file() {
                    continue;
                }
                if top == KEYS && parts.len() == 1 {
                    let mut b = Vec::new();
                    (&mut e).take(16 << 20).read_to_end(&mut b)?;
                    keys = Some(crate::security::open_small(&key, &b)?);
                    continue;
                }
                let known = (parts.len() == 1 && (top == DB || FILES.contains(&top.as_str()))) || (parts.len() > 1 && FOLDERS.contains(&top.as_str()));
                if !known {
                    continue; // made by a version that kept something more
                }
                let to = parts.iter().fold(new.to_path_buf(), |p, n| p.join(n));
                std::fs::create_dir_all(to.parent().unwrap_or(new))?;
                let mut w = BufWriter::new(File::create(&to)?);
                let mut buf = vec![0u8; 256 * 1024];
                loop {
                    let n = e.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    w.write_all(&buf[..n])?;
                    done += n as u64;
                    self.tick(0.95 * done as f64 / whole.max(1) as f64)?;
                }
                w.flush()?;
                if !names.contains(&top) {
                    names.push(top);
                }
            }
            Ok(())
        })();
        let rest = std::io::copy(&mut open, &mut std::io::sink());
        if let Some(why) = open.fault.take() {
            return Err(why);
        }
        // A file of somebody is no tar at all, or one with something else in it.
        let Some(card) = card else { return Err(not_one()) };
        read?;
        rest?;
        if !names.iter().any(|n| n == DB) {
            return Err(not_one());
        }
        let now = self.get_ready(new, &card)?;
        let keys = keys.unwrap_or_else(|| Zeroizing::new(b"{}".to_vec()));
        std::fs::write(new.join(KEYS_HERE), self.keyring.shut(&keys)?)?;
        let plan = Plan { names, made: card.made.clone(), computer: card.computer.clone(), aside: None };
        std::fs::write(new.join(PLAN), serde_json::to_vec(&plan)?)?;
        Ok(json!({ "ready": true, "about": card, "holds": now, "here": self.db.with_conn(|c| Ok(holds(c)))? }))
    }

    /// The database of the copy, checked and made fit for this computer.
    fn get_ready(&self, new: &Path, card: &Card) -> NexusResult<serde_json::Map<String, Value>> {
        let conn = Connection::open(new.join(DB))?;
        if !is_sound(&conn) {
            return Err(invalid("The lists in this copy are damaged. It was not put back; try another copy."));
        }
        // What was half done then does not begin again by itself.
        let _ = conn.execute("UPDATE downloads SET status = 'paused', speed_bps = 0, eta_secs = NULL WHERE status IN ('downloading', 'queued', 'scheduled')", []);
        if setting(&conn, PAGE).is_some() {
            set_setting(&conn, PAGE_BACK, "true")?;
        }
        if let Some(raw) = setting(&conn, "app_settings") {
            if let Ok(mut all) = serde_json::from_str::<Value>(&raw) {
                let mine = serde_json::to_value(AppSettings::default_for_base_dir(&self.data_dir))?;
                let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_default();
                for key in ["download_dir", "media_dir", "conversion_output_dir", "backup_dir"] {
                    let Some(was) = all[key].as_str().filter(|s| !s.is_empty()).map(str::to_string) else { continue };
                    all[key] = json!(place_here(&was, &[(&card.data, &self.data_dir.to_string_lossy()), (&card.home, &home)], mine[key].as_str().unwrap_or("")));
                }
                set_setting(&conn, "app_settings", &all.to_string())?;
            }
        }
        let holds = holds(&conn);
        conn.pragma_update(None, "journal_mode", "DELETE")?;
        drop(conn);
        Ok(holds)
    }

    /// From here the next start puts it in place.
    pub fn put_back(&self) -> NexusResult<Value> {
        let new = self.data_dir.join(NEW);
        if self.is_busy() || !new.join(PLAN).exists() {
            return Err(invalid("Open a copy first."));
        }
        std::fs::write(new.join(GO), "")?;
        *self.now() = Now::default();
        Ok(json!({ "restart": true }))
    }

    /// Nothing is put back: what was unpacked goes away.
    pub fn leave(&self) {
        self.stop();
        let new = self.data_dir.join(NEW);
        if !self.is_busy() && !new.join(GO).exists() {
            let _ = std::fs::remove_dir_all(new);
        }
        let mut n = self.now();
        if n.doing.is_none() {
            *n = Now::default();
        }
    }

    fn one_before(&self, name: &str) -> NexusResult<PathBuf> {
        let ok = name.starts_with(BEFORE) && !name.contains(['/', '\\']) && !name.contains("..");
        let dir = self.data_dir.join(name);
        if ok && dir.is_dir() { Ok(dir) } else { Err(NexusError::NotFound("This is not there any more.".into())) }
    }

    /// Back to what was there before a copy was put in its place: the same way, at the next start.
    pub fn undo(&self, name: &str) -> NexusResult<Value> {
        let dir = self.one_before(name)?;
        let new = self.data_dir.join(NEW);
        let _ = std::fs::remove_dir_all(&new);
        let names: Vec<String> = managed().filter(|n| dir.join(n).exists()).map(str::to_string).collect();
        if !names.iter().any(|n| n == DB) {
            return Err(invalid("There is nothing in it to go back to."));
        }
        std::fs::write(dir.join(PLAN), serde_json::to_vec(&Plan { names, made: name.trim_start_matches(BEFORE).into(), ..Plan::default() })?)?;
        std::fs::rename(&dir, &new)?;
        std::fs::write(new.join(GO), "")?;
        Ok(json!({ "restart": true }))
    }

    pub fn forget(&self, name: &str) -> NexusResult<()> {
        let dir = self.one_before(name)?;
        crate::cleaner::recycle_file(&dir, &self.data_dir, &self.logger)
    }

    /* ------------------------------------------------------------ what the page keeps */

    pub fn remember_page(&self, memory: &Value) -> NexusResult<()> {
        let text = memory.to_string();
        if !memory.is_object() || text.len() > 2 << 20 {
            return Err(invalid("This is not what a page remembers."));
        }
        self.db.with_conn(|c| {
            // A page that was open while a copy was put back tells what it knew before: first it hears what it knew then.
            if setting(c, PAGE_BACK).is_some() { Ok(()) } else { set_setting(c, PAGE, &text) }
        })
    }
    /// Once, after a copy was put back.
    pub fn page_back(&self) -> NexusResult<Option<Value>> {
        self.db.with_conn(|c| {
            if setting(c, PAGE_BACK).is_none() {
                return Ok(None);
            }
            c.execute("DELETE FROM settings WHERE key = ?1", [PAGE_BACK])?;
            Ok(setting(c, PAGE).and_then(|t| serde_json::from_str(&t).ok()))
        })
    }

    pub fn rpc(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let text = |k: &str| args[k].as_str().filter(|s| !s.trim().is_empty());
        let secret = |k: &str| args[k].as_str().filter(|s| !s.is_empty()).map(|s| Zeroizing::new(s.to_string()));
        match cmd {
            "copies_make" => self.make(secret("password"), false)?,
            "copies_stop" => self.stop(),
            "copies_every" => self.every(text("every").unwrap_or("never"), args["keep"].as_u64().unwrap_or(5) as usize, secret("password"))?,
            "copies_delete" => self.delete(text("path").ok_or_else(|| invalid("Which copy?"))?)?,
            "copies_open" => self.open(self.may_open(text("path").ok_or_else(|| invalid("Which copy?"))?)?, secret("password").ok_or_else(|| invalid("Write the password of the copy."))?)?,
            "copies_leave" => self.leave(),
            "copies_put_back" => return self.put_back(),
            "copies_undo" => return self.undo(text("name").unwrap_or("")),
            "copies_forget" => self.forget(text("name").unwrap_or(""))?,
            "copies_state" => {}
            _ => return Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
        }
        self.state()
    }
}

/// Everything that is changed when a copy is put back.
fn managed() -> impl Iterator<Item = &'static str> {
    [DB, "nexus.db-wal", "nexus.db-shm", "nexus.db.safe"].into_iter().chain(FOLDERS.iter().copied()).chain(FILES.iter().copied())
}

/// A folder of the other computer on this one: under the same roof when the roof is known, as it was when it can be made, else the
/// one NEXUS would have chosen.
fn place_here(was: &str, roofs: &[(&str, &str)], mine: &str) -> String {
    let slashes = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_string();
    let w = slashes(was);
    for (old, new) in roofs {
        let old = slashes(old);
        if !old.is_empty() && !new.is_empty() && (w == old || w.starts_with(&format!("{old}/"))) {
            let rest = &w[old.len()..];
            return rest.split('/').filter(|p| !p.is_empty()).fold(PathBuf::from(new), |p, n| p.join(n)).to_string_lossy().into_owned();
        }
    }
    let p = Path::new(was);
    if p.is_absolute() && !somebody_elses(p) && std::fs::create_dir_all(p).is_ok() { was.to_string() } else { mine.to_string() }
}

/// Where a path leads, also when its last parts are not there yet.
fn real(p: &Path) -> PathBuf {
    let (mut up, mut rest) = (p, vec![]);
    loop {
        if let Ok(r) = std::fs::canonicalize(up) {
            return rest.iter().rev().fold(r, |a: PathBuf, n| a.join(n));
        }
        let (Some(above), Some(name)) = (up.parent(), up.file_name()) else { return p.to_path_buf() };
        rest.push(name.to_owned());
        up = above;
    }
}

/// Windows: the folder of another person of this computer. An administrator could make folders in it, and even one for a person who does not exist.
fn somebody_elses(p: &Path) -> bool {
    if !cfg!(windows) {
        return false; // the system says no by itself
    }
    let Some(home) = dirs::home_dir().map(|h| real(&h)) else { return false };
    let Some(all) = home.parent().filter(|a| a.parent().is_some()) else { return false };
    let p = real(p);
    p.starts_with(all) && !p.starts_with(&home) && !p.starts_with(all.join("Public"))
}

/// Another program can hold a file for a moment (an antivirus that has just seen it).
fn step(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last = Ok(());
    for wait in [0, 100, 400, 1200] {
        std::thread::sleep(Duration::from_millis(wait));
        last = std::fs::rename(from, to);
        if last.is_ok() {
            break;
        }
    }
    last
}

/// Before anything is open: puts a copy in place when one was asked for. Says what to tell the person.
pub fn at_the_start(data_dir: &Path) -> Option<Result<String, String>> {
    let new = data_dir.join(NEW);
    if !new.join(GO).exists() {
        return None;
    }
    let mut plan: Plan = std::fs::read(new.join(PLAN)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if !plan.names.iter().any(|n| n == DB) {
        let _ = std::fs::remove_dir_all(&new);
        return Some(Err("The copy could not be put back: it was not complete. Everything is as it was.".into()));
    }
    let aside = plan.aside.clone().unwrap_or_else(|| format!("{BEFORE}{}", Local::now().format("%Y-%m-%d %H.%M.%S")));
    let old = data_dir.join(&aside);
    let moved = (|| -> std::io::Result<()> {
        std::fs::create_dir_all(&old)?;
        plan.aside = Some(aside.clone());
        std::fs::write(new.join(PLAN), serde_json::to_vec(&plan).map_err(std::io::Error::other)?)?;
        // The keys of now first, closed for this computer: going back brings them back.
        let keyring = CredentialVault::new(data_dir).map_err(|e| std::io::Error::other(e.said()))?;
        if !old.join(KEYS_HERE).exists() {
            let all = keyring.all().and_then(|b| keyring.shut(&b)).map_err(|e| std::io::Error::other(e.said()))?;
            std::fs::write(old.join(KEYS_HERE), all)?;
        }
        for name in managed() {
            let (here, next, was) = (data_dir.join(name), new.join(name), old.join(name));
            let comes = plan.names.iter().any(|n| n == name);
            // One that comes from the copy and is not in it any more was put in place before the computer went off.
            if comes && !next.exists() {
                continue;
            }
            if here.exists() && !was.exists() {
                step(&here, &was)?;
            }
            if comes {
                step(&next, &here)?;
            }
        }
        Ok(())
    })();
    if let Err(e) = moved {
        // Back to how it was, name by name.
        for name in managed() {
            let (here, next, was) = (data_dir.join(name), new.join(name), old.join(name));
            if was.exists() {
                if here.exists() {
                    let _ = step(&here, &next);
                }
                let _ = step(&was, &here);
            }
        }
        let _ = std::fs::remove_dir_all(&new);
        let _ = std::fs::remove_file(old.join(KEYS_HERE));
        let _ = std::fs::remove_dir(&old);
        return Some(Err(format!("The copy could not be put back ({e}). Everything is as it was.")));
    }
    let keys = (|| -> NexusResult<usize> {
        let ring = CredentialVault::new(data_dir)?;
        let Ok(shut) = std::fs::read(new.join(KEYS_HERE)) else { return Ok(0) };
        ring.put_all(&ring.unshut(&shut)?)
    })();
    let _ = std::fs::remove_dir_all(&new);
    let when = DateTime::parse_from_rfc3339(&plan.made).map(|d| d.with_timezone(&Local).format("%-d %B %Y, %H:%M").to_string()).unwrap_or(plan.made.clone());
    let from = if plan.computer.is_empty() { format!("NEXUS is as it was before {when}.") } else { format!("The copy of {when} from {} is in place.", plan.computer) };
    let keys = if keys.is_err() { " The keys of your services could not be brought back: write them again in Settings." } else { "" };
    Some(Ok(format!("{from} What was here until now is kept: Settings, Copies, can go back to it.{keys}")))
}

#[cfg(test)]
mod tests;
