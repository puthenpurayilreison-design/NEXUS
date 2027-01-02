//! Virus Total › what lies in an archive. An antivirus that is asked for the fingerprint of a ZIP knows that ZIP, and seldom what is in
//! it: so every file inside is read as if it lay there alone, also in an archive inside an archive, and what can run gets a
//! fingerprint of its own. Nothing is started, and what has to be put on the disk for a moment goes away at once. What could not be
//! read is said: an archive nobody can look into is never called clean.

use super::online::{Listed, Opinion};
use super::signs::{self, Kind, Sign, Weight};
use crate::archives::Meter;
use crate::unpack::{self, Kind as Pack};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, BufReader, Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

const MB: u64 = 1024 * 1024;
/// As many as the page can show.
const MOST: usize = 60;
/// Of a large file its beginning and its end are read, as on the disk.
const ENDS: usize = 24 * MB as usize;

#[derive(Debug, Clone, Serialize)]
pub struct Thing {
    /// Its place in the archive, and in the archives inside.
    pub name: String,
    pub size: u64,
    pub kind: String,
    pub sha256: String,
    pub signs: Vec<Sign>,
    pub listed: Option<Listed>,
    pub virustotal: Option<Opinion>,
    /// A program itself, not a script or a document.
    #[serde(skip)]
    pub program: bool,
}
#[derive(Debug, Clone, Default, Serialize)]
pub struct Inside {
    /// Files that were read.
    pub looked: usize,
    /// Everything was read.
    pub whole: bool,
    /// It wants a password.
    pub locked: bool,
    /// Why not everything was read.
    pub why: String,
    /// What can do something, or is strange: the worst first.
    pub things: Vec<Thing>,
    /// There is something in it that can do something.
    #[serde(skip)]
    pub runs: bool,
}
/// The password did not open it.
#[derive(Debug, PartialEq)]
pub struct Wrong;

struct Walk<'a> {
    left: u64,
    files: usize,
    deep: usize,
    until: Instant,
    many: bool,
    password: &'a str,
    wrong: bool,
    /// Something that runs is locked, or nobody can see what is.
    shut: bool,
    out: Inside,
}

/// What is in it, and what that says about the archive itself.
pub fn open(path: &Path, name: &str, many: bool, password: &str) -> Result<(Inside, Vec<Sign>), Wrong> {
    let mut w = Walk {
        left: if many { 96 * MB } else { 4096 * MB },
        files: if many { 400 } else { 20_000 },
        deep: if many { 1 } else { 4 },
        until: Instant::now() + Duration::from_secs(if many { 6 } else { 120 }),
        many, password, wrong: false, shut: false,
        out: Inside { whole: true, ..Inside::default() },
    };
    w.archive(path, name, "", 0);
    if w.wrong {
        return Err(Wrong);
    }
    let mut out = w.out;
    let worst = |t: &Thing| t.signs.iter().map(|s| s.weight).max();
    out.things.sort_by(|a, b| worst(b).cmp(&worst(a)).then(b.program.cmp(&a.program)).then(b.size.cmp(&a.size)).then(a.name.cmp(&b.name)));
    let mut signs = vec![];
    if w.shut {
        signs.push(signs::hidden("It is locked with a password, so no antivirus can look at what runs in it. Who sends viruses does that, and honest people too"));
    }
    if let Some(t) = out.things.first() {
        let odd = t.signs.iter().filter(|s| s.weight == Weight::Odd).count();
        for s in &t.signs {
            // One thing that is only unusual is told beside the file itself.
            if s.weight == Weight::Bad || s.weight == Weight::Odd && (s.hides || odd > 1) {
                signs.push(Sign { text: format!("Inside, {}: {}", short(&t.name), s.text), ..s.clone() });
            }
        }
    }
    out.things.truncate(MOST);
    Ok((out, signs))
}
fn short(n: &str) -> &str {
    n.rsplit(['/', '\\']).next().unwrap_or(n)
}
fn stopped() -> io::Error {
    io::Error::new(io::ErrorKind::TimedOut, "enough")
}

impl Walk<'_> {
    fn part(&mut self, why: &str) {
        self.out.whole = false;
        if self.out.why.is_empty() {
            self.out.why = why.into();
        }
    }
    fn lock(&mut self, runs: bool) {
        self.out.locked = true;
        self.shut |= runs;
        self.part("It is locked with a password");
    }

    fn archive(&mut self, path: &Path, name: &str, at: &str, depth: usize) {
        let kind = match Pack::of(path) { Pack::Other if unpack::carries(path) => Pack::Zip, k => k };
        let went = match kind {
            Pack::Zip => self.zip(path, at, depth),
            Pack::Seven => self.seven(path, at, depth),
            Pack::Tar | Pack::TarGz | Pack::TarBz2 | Pack::TarXz => self.tar(path, kind, at, depth),
            Pack::Gz | Pack::Bz2 | Pack::Xz => unpack::opened(path, kind, None).and_then(|mut r| {
                let n = name.rsplit_once('.').map_or(name, |(a, _)| a);
                self.one(&format!("{at}{}", short(n)), &mut r, depth)
            }),
            Pack::Rar | Pack::Iso | Pack::Cab if !self.many => self.outside(path, name, at, depth),
            Pack::Rar | Pack::Iso | Pack::Cab => { self.part("Choose this file alone, and NEXUS looks into it"); Ok(()) }
            Pack::Other => { self.part("NEXUS cannot open this kind of archive"); Ok(()) }
        };
        if let Err(e) = went {
            self.part(if e.kind() == io::ErrorKind::TimedOut { "It holds more than NEXUS reads at once" } else { "A part of it is damaged and could not be read" });
        }
    }

    fn zip(&mut self, path: &Path, at: &str, depth: usize) -> io::Result<()> {
        let mut z = zip::ZipArchive::new(BufReader::new(File::open(path)?)).map_err(io::Error::other)?;
        // What runs comes first, then archives: if the time ends, it ends among the pictures.
        let mut all = vec![];
        for i in 0..z.len().min(200_000) {
            let Ok(f) = z.by_index_raw(i) else { self.part("A part of it is damaged and could not be read"); continue };
            if f.is_dir() { continue; }
            let n = unpack::zip_name(f.name_raw());
            all.push((if signs::runs_by_name(&n) { 0 } else if signs::packed_by_name(&n) { 1 } else { 2 }, i, n, f.encrypted()));
        }
        all.sort_by_key(|x| (x.0, x.1));
        let mut broken = false;
        for (order, i, n, locked) in all {
            let full = format!("{at}{n}");
            if locked && self.password.is_empty() {
                self.name_only(&full, order < 2);
                continue;
            }
            let r = if locked { z.by_index_decrypt(i, self.password.as_bytes()) } else { z.by_index(i) };
            let went = match r {
                Ok(mut f) => self.one(&full, &mut f, depth),
                Err(zip::result::ZipError::InvalidPassword) => { self.wrong = depth == 0; if self.wrong { return Ok(()); } self.name_only(&full, order < 2); Ok(()) }
                Err(_) => { broken = true; Ok(()) }
            };
            match went {
                Err(e) if e.kind() == io::ErrorKind::TimedOut => return Err(e),
                // The old lock of ZIP lets one wrong password in two hundred through: it shows when nothing fits.
                Err(_) if locked && self.out.looked == 0 => { self.wrong = true; return Ok(()); }
                Err(_) => broken = true,
                Ok(()) => {}
            }
        }
        if broken { self.part("A part of it is damaged and could not be read"); }
        Ok(())
    }
    /// A locked file shows its name and nothing else.
    fn name_only(&mut self, full: &str, runs: bool) {
        self.lock(runs);
        let signs = signs::by_name(short(full));
        if (runs || !signs.is_empty()) && self.out.things.len() < 2000 {
            self.out.things.push(Thing { name: full.into(), size: 0, kind: "Locked".into(), sha256: String::new(), signs, listed: None, virustotal: None, program: false });
        }
    }

    fn seven(&mut self, path: &Path, at: &str, depth: usize) -> io::Result<()> {
        let mut z = match unpack::seven_open(path, self.password) {
            Ok(z) => z,
            Err(e) if unpack::wants_password(&e) => { if self.password.is_empty() || depth > 0 { self.lock(true); } else { self.wrong = true; } return Ok(()); }
            Err(_) => return Err(io::Error::other("damaged")),
        };
        let names: Vec<String> = z.archive().files.iter().filter(|f| !f.is_directory()).map(|f| f.name().to_string()).collect();
        if self.password.is_empty() && (0..z.archive().files.len()).any(|i| z.archive().is_file_encrypted(i)) {
            for n in &names { self.name_only(&format!("{at}{n}"), signs::runs_by_name(n) || signs::packed_by_name(n)); }
            return Ok(());
        }
        let mut kept = None;
        let r = z.for_each_entries(|e, r| {
            if e.is_directory() { return Ok(true); }
            self.one(&format!("{at}{}", e.name()), r, depth).map(|()| true).or_else(|x| { kept = Some(x.kind()); Ok(false) })
        });
        if kept == Some(io::ErrorKind::TimedOut) { return Err(stopped()); }
        if kept.is_some() || r.is_err() {
            if !self.password.is_empty() && depth == 0 && self.out.looked == 0 { self.wrong = true; return Ok(()); }
            return Err(io::Error::other("damaged"));
        }
        Ok(())
    }

    fn tar(&mut self, path: &Path, kind: Pack, at: &str, depth: usize) -> io::Result<()> {
        let mut t = tar::Archive::new(unpack::opened(path, kind, None)?);
        for e in t.entries()? {
            let mut e = e?;
            if !e.header().entry_type().is_file() { continue; }
            let n = String::from_utf8_lossy(&e.path_bytes()).into_owned();
            self.one(&format!("{at}{n}"), &mut e, depth)?;
        }
        Ok(())
    }

    /// RAR, ISO and CAB: another program of this computer takes them out, into a folder that is gone a moment later.
    fn outside(&mut self, path: &Path, name: &str, at: &str, depth: usize) -> io::Result<()> {
        let to = tempfile::Builder::new().prefix("nexus-look-").tempdir()?;
        let (until, most) = (self.until, self.left);
        let size = || unpack::weigh(to.path()).1;
        let last = std::cell::Cell::new(Instant::now());
        let over = || {
            if Instant::now() > until { return true; }
            if last.get().elapsed() < Duration::from_secs(1) { return false; }
            last.set(Instant::now());
            size() > most
        };
        let took = unpack::take(path, name, to.path(), &[], self.password, &mut Meter { total: 0, done: 0, report: &mut |_| {}, cancelled: &over });
        match took {
            Ok(t) => if t.short.is_some() || !t.broken.is_empty() { self.part("A part of it is damaged and could not be read"); },
            Err(e) if unpack::wants_password(&e) => { if self.password.is_empty() || depth > 0 { self.lock(true); } else { self.wrong = true; } return Ok(()); }
            Err(crate::error::NexusError::Cancelled) => return Err(stopped()),
            Err(e) => { self.part(&e.to_string()); return Ok(()); }
        }
        let (files, more) = crate::given::walk_all(to.path(), self.files);
        if more { self.part("It holds more than NEXUS reads at once"); }
        if files.is_empty() { self.part("NEXUS found nothing it can read in it"); }
        for p in files {
            let n = p.strip_prefix(to.path()).unwrap_or(&p).to_string_lossy().replace('\\', "/");
            match File::open(&p) {
                Ok(mut f) => self.one(&format!("{at}{n}"), &mut f, depth)?,
                // ERROR_VIRUS_INFECTED, ERROR_VIRUS_DELETED, or already gone: the antivirus of this computer was faster.
                Err(e) if cfg!(windows) && matches!(e.raw_os_error(), Some(2 | 225 | 226)) => self.out.things.push(Thing { name: format!("{at}{n}"), size: 0, kind: String::new(), sha256: String::new(), signs: vec![signs::taken()], listed: None, virustotal: None, program: false }),
                Err(_) => self.part("A part of it could not be read"),
            }
        }
        Ok(())
    }

    /// One file, read once from its beginning to its end.
    fn one(&mut self, full: &str, r: &mut dyn Read, depth: usize) -> io::Result<()> {
        if self.files == 0 || Instant::now() > self.until {
            return Err(stopped());
        }
        self.files -= 1;
        let name = short(full).to_string();
        let mut head = Vec::new();
        r.take(64 * 1024).read_to_end(&mut head)?;
        let (kind, label) = signs::kind_of(&head, &signs::ext(&name));
        // An archive or a document has to be walked through, back and forth.
        let mut spool = if matches!(kind, Kind::Archive | Kind::Office) { Some(tempfile::Builder::new().prefix("nexus-look-").tempfile()?) } else { None };
        let (mut sum, mut size, mut first, mut last) = (Sha256::new(), 0u64, Vec::new(), Vec::new());
        let (mut even, mut blocks) = (0u64, 0u64);
        let mut buf = head;
        loop {
            size += buf.len() as u64;
            if buf.len() as u64 > self.left { return Err(stopped()); }
            self.left -= buf.len() as u64;
            sum.update(&buf);
            for b in buf.chunks(4096) { blocks += 1; even += u64::from(signs::even(b)); }
            if let Some(s) = &mut spool { s.write_all(&buf)?; } else if first.len() < ENDS { first.extend_from_slice(&buf); } else {
                last.extend_from_slice(&buf);
                if last.len() > 2 * ENDS { last.drain(..last.len() - ENDS); }
            }
            if Instant::now() > self.until { return Err(stopped()); }
            buf.resize(256 * 1024, 0);
            let n = r.read(&mut buf)?;
            if n == 0 { break; }
            buf.truncate(n);
        }
        self.out.looked += 1;
        let mut found = if let Some(s) = &spool {
            s.as_file().sync_data().ok();
            signs::look(s.path(), &name, self.many).map(|l| l.signs).unwrap_or_else(|_| vec![signs::taken()].into_iter().filter(|_| cfg!(windows)).collect())
        } else {
            first.extend_from_slice(&last);
            signs::of_bytes(&first, &name, size, None).signs
        };
        if kind == Kind::Program && size >= signs::BLOWN && even * 4 >= blocks * 3 {
            found.push(signs::blown());
        }
        found.sort_by(|a, b| b.weight.cmp(&a.weight));
        self.out.runs |= kind.acts() && kind != Kind::Archive;
        if (kind.acts() && !matches!(kind, Kind::Archive | Kind::Opens) || found.iter().any(|s| s.weight > Weight::Note)) && self.out.things.len() < 2000 {
            self.out.things.push(Thing { name: full.into(), size, kind: label.into(), sha256: hex::encode(sum.finalize()), signs: found, listed: None, virustotal: None, program: matches!(kind, Kind::Program | Kind::Installer) });
        }
        if kind == Kind::Archive && let Some(s) = spool {
            if depth + 1 < self.deep { self.archive(s.path(), &name, &format!("{full}/"), depth + 1); } else { self.part("It holds archives in archives in archives"); }
        }
        Ok(())
    }
}
