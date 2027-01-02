//! What is in an archive, and all or some of it taken out: ZIP, 7Z, TAR (also packed with GZ, BZ2 or XZ), one packed file, and
//! with the help of other programs of the computer (`outside`) RAR, ISO, CAB and archives cut into pieces. Nothing an archive says
//! is believed: names stay inside the folder and fit every disk, links are left out, sizes are counted again, and the free space is
//! asked before the first byte.

mod outside;

use crate::archives::Meter;
use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use sevenz_rust2 as seven;
use std::collections::HashSet;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Zip,
    Seven,
    Tar,
    TarGz,
    TarBz2,
    TarXz,
    Gz,
    Bz2,
    Xz,
    Rar,
    Iso,
    Cab,
    /// Only 7-Zip knows what it is, where there is one.
    Other,
}

impl Kind {
    /// By the first bytes: the end of a name says nothing.
    pub fn of(path: &Path) -> Self {
        Self::known(path).unwrap_or(Self::Other)
    }
    fn known(path: &Path) -> Option<Self> {
        let mut f = File::open(path).ok()?;
        let mut head = [0u8; 600];
        let n = fill(&mut f, &mut head);
        let h = &head[..n];
        let tar = |b: &[u8]| b.len() >= 512 && (&b[257..262] == b"ustar" || tar_sum(b));
        let packed = |r: &mut dyn Read, tarred: Self, alone: Self| {
            let mut b = [0u8; 600];
            let n = fill(r, &mut b);
            Some(if tar(&b[..n]) { tarred } else { alone })
        };
        if h.starts_with(b"PK\x03\x04") || h.starts_with(b"PK\x05\x06") || h.starts_with(b"PK\x07\x08") {
            Some(Self::Zip)
        } else if h.starts_with(b"7z\xBC\xAF\x27\x1C") {
            Some(Self::Seven)
        } else if h.starts_with(b"Rar!\x1A\x07") {
            Some(Self::Rar)
        } else if h.starts_with(b"MSCF") {
            Some(Self::Cab)
        } else if h.starts_with(&[0x1F, 0x8B]) {
            packed(&mut opened(path, Self::Gz, None).ok()?, Self::TarGz, Self::Gz)
        } else if h.starts_with(b"BZh") {
            packed(&mut opened(path, Self::Bz2, None).ok()?, Self::TarBz2, Self::Bz2)
        } else if h.starts_with(&[0xFD, b'7', b'z', b'X', b'Z', 0]) {
            packed(&mut opened(path, Self::Xz, None).ok()?, Self::TarXz, Self::Xz)
        } else if tar(h) {
            Some(Self::Tar)
        } else {
            let mut cd = [0u8; 5];
            (f.seek(SeekFrom::Start(0x8001)).is_ok() && fill(&mut f, &mut cd) == 5 && &cd == b"CD001").then_some(Self::Iso)
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Zip => "ZIP",
            Self::Seven => "7Z",
            Self::Tar => "TAR",
            Self::TarGz => "TAR.GZ",
            Self::TarBz2 => "TAR.BZ2",
            Self::TarXz => "TAR.XZ",
            Self::Gz => "GZ",
            Self::Bz2 => "BZ2",
            Self::Xz => "XZ",
            Self::Rar => "RAR",
            Self::Iso => "ISO",
            Self::Cab => "CAB",
            Self::Other => "archive",
        }
    }
    /// Not read here.
    fn outside(self) -> bool {
        matches!(self, Self::Rar | Self::Iso | Self::Cab | Self::Other)
    }
    fn tarred(self) -> bool {
        matches!(self, Self::Tar | Self::TarGz | Self::TarBz2 | Self::TarXz)
    }
}

fn fill(r: &mut dyn Read, buf: &mut [u8]) -> usize {
    let mut n = 0;
    while n < buf.len() {
        match r.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => n += k,
        }
    }
    n
}
/// A tar from before "ustar": only the sum of its first block tells.
fn tar_sum(b: &[u8]) -> bool {
    let told = std::str::from_utf8(&b[148..156]).ok().and_then(|s| u32::from_str_radix(s.trim_matches(['\0', ' ']), 8).ok());
    let sum: u32 = b[..512].iter().enumerate().map(|(i, x)| if (148..156).contains(&i) { 32 } else { u32::from(*x) }).sum();
    b[0] != 0 && told == Some(sum)
}

/// Knows how far it is in the packed file: the only honest share where nobody says how much comes out.
struct Seen<R> {
    inner: R,
    at: Arc<AtomicU64>,
}
impl<R: Read> Read for Seen<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.at.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

/// What lies inside a packed stream, unpacked while it is read.
/// A ZIP lies behind something else, as in an installer that takes itself apart. Found by its end, where its list is.
pub fn carries(path: &Path) -> bool {
    // The list ends near the end, with room for a signature behind it. Without this the whole of a large file would be searched.
    let near = || -> std::io::Result<bool> {
        let mut f = File::open(path)?;
        let size = f.metadata()?.len();
        f.seek(SeekFrom::Start(size.saturating_sub(1 << 20)))?;
        let mut end = Vec::new();
        f.read_to_end(&mut end)?;
        Ok(memchr::memmem::find(&end, b"PK\x05\x06").is_some())
    };
    near().unwrap_or(false) && File::open(path).ok().and_then(|f| zip::ZipArchive::new(BufReader::new(f)).ok()).is_some_and(|z| !z.is_empty())
}
pub fn opened(path: &Path, kind: Kind, at: Option<Arc<AtomicU64>>) -> std::io::Result<Box<dyn Read>> {
    let f = Seen { inner: File::open(path)?, at: at.unwrap_or_default() };
    let r = BufReader::with_capacity(256 * 1024, f);
    Ok(match kind {
        Kind::Gz | Kind::TarGz => Box::new(flate2::bufread::MultiGzDecoder::new(r)),
        Kind::Bz2 | Kind::TarBz2 => Box::new(bzip2::bufread::MultiBzDecoder::new(r)),
        Kind::Xz | Kind::TarXz => Box::new(lzma_rust2::XzReader::new(r, true)),
        _ => Box::new(r),
    })
}

fn ruined(kind: Kind) -> NexusError {
    NexusError::Conversion(if kind == Kind::Other { "This is not an archive NEXUS can open.".into() } else { format!("This {} is damaged and cannot be opened.", kind.label()) })
}
const LOCKED: &str = "This archive is protected with a password.";
const WRONG: &str = "The password is wrong.";
/// The page asks for a password when it hears one of these two.
pub fn wants_password(e: &NexusError) -> bool {
    matches!(e, NexusError::Conversion(m) if m == LOCKED || m == WRONG)
}
fn no(text: &str) -> NexusError {
    NexusError::Conversion(text.into())
}

/* ---- names --------------------------------------------------------------- */

const CP850: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u{AD}±‗¾¶§÷¸°¨·¹³²■\u{A0}";
/// The name as it was meant: a Mac writes UTF-8 without saying so, and the old Windows of Western Europe its own letters.
pub fn zip_name(raw: &[u8]) -> String {
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => raw.iter().map(|b| if *b < 128 { *b as char } else { CP850.chars().nth(usize::from(*b) - 128).unwrap_or('_') }).collect(),
    }
}

/// One name of a file or a folder that every disk takes. A dot at the beginning belongs to it.
fn piece(raw: &str) -> String {
    let dot = raw.starts_with('.') && raw.trim_start_matches('.').len() + 1 == raw.len();
    let name = crate::names::safe(raw, 200).unwrap_or_else(|| "_".into());
    if dot { format!(".{name}") } else { name }
}
/// The place of a file inside the folder, piece by piece; nothing for the folder itself.
fn place(name: &str) -> NexusResult<Vec<String>> {
    let mut out = Vec::new();
    for p in name.split(['/', '\\']) {
        match p {
            "" | "." => {}
            ".." => return Err(no("This archive tries to write outside its own folder. It was not opened.")),
            // "C:" at the beginning means a disk, not a folder.
            p if out.is_empty() && p.len() == 2 && p.ends_with(':') => {}
            p => out.push(piece(p)),
        }
    }
    Ok(out)
}

/* ---- what is in it --------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
pub struct One {
    pub name: String,
    pub size: u64,
    #[serde(skip)]
    folder: bool,
    /// Its number in the archive.
    #[serde(skip)]
    at: usize,
    #[serde(skip)]
    time: Option<SystemTime>,
}
#[derive(Debug, Serialize)]
pub struct Inside {
    pub kind: &'static str,
    pub files: usize,
    pub folders: usize,
    /// How much comes out of it, when it says so.
    pub bytes: Option<u64>,
    pub packed: u64,
    /// A password is needed, and the one that was given opens it.
    pub locked: bool,
    pub opens: bool,
    /// The first files, by name.
    pub list: Vec<One>,
    /// More than are shown here, or more than were counted.
    pub more: bool,
    /// A list can be taken from, one by one.
    pub picks: bool,
}
#[derive(Default)]
struct Listed {
    all: Vec<One>,
    links: usize,
    locked: bool,
    known: bool,
    /// Not everything was looked at.
    cut: bool,
}

/// So many names go to the page.
const SHOWN: usize = 3000;
/// A tar has no list: it is read through, but not for longer than somebody waits.
const PATIENCE: Duration = Duration::from_secs(4);

pub fn look(path: &Path, name: &str, password: &str) -> NexusResult<Inside> {
    let packed = std::fs::metadata(path)?.len();
    let kind = Kind::of(path);
    let (l, helper) = match any(path, kind, name, password, Some(PATIENCE)) {
        // Even the names are locked.
        Err(e) if wants_password(&e) => return Ok(Inside { kind: kind.label(), files: 0, folders: 0, bytes: None, packed, locked: true, opens: false, list: vec![], more: false, picks: false }),
        r => r?,
    };
    let opens = !l.locked
        || (!password.is_empty()
            && match &helper {
                Some(h) => h.right(path, &l, password),
                None => right(path, kind, &l, password),
            });
    let bytes = l.known.then(|| l.all.iter().fold(0u64, |n, o| n.saturating_add(o.size)));
    let folders = l.all.iter().filter(|o| o.folder).count();
    let mut list: Vec<One> = l.all.into_iter().filter(|o| !o.folder && !crate::inspect::archive::left_behind(&o.name)).collect();
    let files = list.len();
    list.sort_by_cached_key(|o| o.name.to_lowercase());
    let more = l.cut || files > SHOWN;
    list.truncate(SHOWN);
    let picks = files > 1 && !matches!(kind, Kind::Gz | Kind::Bz2 | Kind::Xz) && helper.is_none_or(|h| h.picks());
    Ok(Inside { kind: kind.label(), files, folders, bytes, packed, locked: l.locked, opens, list, more, picks })
}

/// The list, read here or by a program that can: what this reader cannot open, another one on the computer may.
fn any(path: &Path, kind: Kind, name: &str, password: &str, patience: Option<Duration>) -> NexusResult<(Listed, Option<outside::Helper>)> {
    let ours = if kind.outside() { Err(ruined(kind)) } else { listed(path, kind, name, password, patience) };
    let e = match ours {
        Ok(l) => return Ok((l, None)),
        Err(e) if wants_password(&e) => return Err(e),
        Err(e) => e,
    };
    let (l, h) = outside::list(path, kind, password).map_err(|other| {
        if wants_password(&other) {
            return other;
        }
        cut_up(name).unwrap_or(if kind.outside() { other } else { e })
    })?;
    safe_names(&l)?;
    Ok((l, Some(h)))
}
fn safe_names(l: &Listed) -> NexusResult<()> {
    // One look at the names is enough to refuse all of it.
    l.all.iter().try_for_each(|o| place(&o.name).map(|_| ()))
}
/// "film.7z.001", "foto.part2.rar", "tesi.z01": one of several pieces.
fn cut_up(name: &str) -> Option<NexusError> {
    let n = name.to_lowercase();
    let end = n.rsplit('.').next().unwrap_or("");
    let number = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let part = n.strip_suffix(".rar").and_then(|s| s.rsplit_once(".part")).is_some_and(|(_, k)| number(k));
    (part || (end.len() == 3 && (number(end) || (end.starts_with(['z', 'r']) && number(&end[1..]))))).then(|| no("This is one piece of an archive that was cut into several. With all the pieces in one folder and 7-Zip on this computer, NEXUS can open the first one."))
}

fn listed(path: &Path, kind: Kind, name: &str, password: &str, patience: Option<Duration>) -> NexusResult<Listed> {
    let mut l = Listed { all: vec![], links: 0, locked: false, known: true, cut: false };
    match kind {
        Kind::Zip => {
            let mut z = zip::ZipArchive::new(BufReader::new(File::open(path)?)).map_err(|_| ruined(kind))?;
            for at in 0..z.len() {
                let e = z.by_index_raw(at).map_err(|_| ruined(kind))?;
                if e.is_symlink() {
                    l.links += 1;
                    continue;
                }
                l.locked |= e.encrypted();
                l.all.push(One { name: zip_name(e.name_raw()).replace('\\', "/"), size: e.size(), folder: e.is_dir(), at, time: e.last_modified().and_then(crate::archives::zip_time) });
            }
        }
        Kind::Seven => {
            let z = seven_open(path, password)?;
            let a = z.archive();
            for (at, e) in a.files.iter().enumerate() {
                l.locked |= a.is_file_encrypted(at);
                if e.is_anti_item() {
                    continue;
                }
                // Attributes of a Mac or of Linux lie in the upper half: 0o120000 is a link.
                if (e.windows_attributes() >> 16) & 0o170000 == 0o120000 {
                    l.links += 1;
                    continue;
                }
                l.all.push(One { name: e.name().replace('\\', "/"), size: e.size(), folder: e.is_directory(), at, time: e.has_last_modified_date.then(|| e.last_modified_date().into()) });
            }
        }
        k if k.tarred() => {
            let began = Instant::now();
            let mut t = tar::Archive::new(opened(path, kind, None)?);
            for (at, e) in t.entries().map_err(|_| ruined(kind))?.enumerate() {
                // The end may be missing: what came before is still there.
                let Ok(e) = e else {
                    if at == 0 {
                        return Err(ruined(kind));
                    }
                    l.cut = true;
                    break;
                };
                if patience.is_some_and(|p| began.elapsed() > p) {
                    (l.cut, l.known) = (true, false);
                    break;
                }
                let h = e.header().entry_type();
                if h.is_symlink() || h.is_hard_link() {
                    l.links += 1;
                } else if h.is_file() || h.is_dir() {
                    l.all.push(One { name: String::from_utf8_lossy(&e.path_bytes()).into_owned(), size: e.size(), folder: h.is_dir(), at, time: None });
                }
            }
        }
        Kind::Gz | Kind::Bz2 | Kind::Xz => {
            let within = if kind == Kind::Gz {
                let mut d = flate2::bufread::GzDecoder::new(BufReader::new(File::open(path)?));
                let _ = d.read(&mut [0u8; 1]);
                d.header().and_then(|h| h.filename()).map(crate::documents::decode).and_then(|n| place(&n).ok()?.pop())
            } else {
                None
            };
            l.known = false;
            l.all.push(One { name: within.unwrap_or_else(|| stem(name)), size: 0, folder: false, at: 0, time: None });
        }
        _ => return Err(ruined(kind)),
    }
    safe_names(&l)?;
    Ok(l)
}
/// "tesi.tar.gz" is "tesi", "note.txt.gz" is "note.txt".
pub fn stem(name: &str) -> String {
    let s = name.rsplit_once('.').map_or(name, |(s, _)| s);
    let s = s.strip_suffix(".tar").unwrap_or(s);
    if s.trim().is_empty() { "archive".into() } else { s.into() }
}

pub fn seven_open(path: &Path, password: &str) -> NexusResult<seven::ArchiveReader<File>> {
    let word = if password.is_empty() { seven::Password::empty() } else { seven::Password::from(password) };
    let mut z = seven::ArchiveReader::open(path, word).map_err(|e| seven_said(&e, password))?;
    z.set_thread_count(threads() as u32);
    Ok(z)
}
pub fn seven_said(e: &seven::Error, password: &str) -> NexusError {
    match e {
        seven::Error::PasswordRequired => no(LOCKED),
        seven::Error::MaybeBadPassword(_) => no(if password.is_empty() { LOCKED } else { WRONG }),
        seven::Error::UnsupportedCompressionMethod(_) | seven::Error::Unsupported(_) => no("This 7Z was packed in a way NEXUS cannot open. 7-Zip opens it."),
        seven::Error::MaxMemLimited { .. } => no("This 7Z needs more memory than NEXUS may use. 7-Zip opens it."),
        _ => ruined(Kind::Seven),
    }
}
fn threads() -> usize {
    std::thread::available_parallelism().map_or(2, |n| n.get()).clamp(1, 4)
}

/// The smallest locked file is opened: its checksum says whether the word is right.
fn right(path: &Path, kind: Kind, l: &Listed, password: &str) -> bool {
    match kind {
        Kind::Zip => {
            let Ok(mut z) = File::open(path).map_err(zip::result::ZipError::from).and_then(|f| zip::ZipArchive::new(BufReader::new(f))) else { return false };
            let mut of: Vec<&One> = l.all.iter().filter(|o| !o.folder && o.size > 0).collect();
            of.sort_by_key(|o| o.size);
            for o in of {
                if !z.by_index_raw(o.at).is_ok_and(|e| e.encrypted()) {
                    continue;
                }
                return z.by_index_decrypt(o.at, password.as_bytes()).is_ok_and(|mut e| {
                    // A large one is believed by its first bytes.
                    let n = std::io::copy(&mut (&mut e).take(64 << 20), &mut std::io::sink());
                    n.is_ok()
                });
            }
            true
        }
        Kind::Seven => {
            let Ok(mut z) = seven_open(path, password) else { return false };
            let mut good = true;
            let r = z.for_each_entries(|e, r| {
                if e.is_directory() || e.size() == 0 {
                    return Ok(true);
                }
                good = std::io::copy(&mut r.take(64 << 20), &mut std::io::sink()).is_ok();
                Ok(false)
            });
            good && r.is_ok()
        }
        _ => true,
    }
}

/* ---- taking out ------------------------------------------------------------ */

#[derive(Debug, Default)]
pub struct Taken {
    pub files: usize,
    pub bytes: u64,
    pub links: usize,
    /// Files whose bytes are damaged: the others are there.
    pub broken: Vec<String>,
    /// What a Mac or Windows leaves behind in every folder.
    pub left: usize,
    /// Why there is less than there should be.
    pub short: Option<String>,
}
impl Taken {
    /// What the list says beside the size.
    pub fn said(&self) -> String {
        let n = |k: usize, one: &str| format!("{k} {one}{}", if k == 1 { "" } else { "s" });
        let mut out = n(self.files, "file");
        if !self.broken.is_empty() {
            let names: Vec<&str> = self.broken.iter().take(3).map(|b| b.rsplit('/').next().unwrap_or(b)).collect();
            out += &format!(". Damaged and left out: {}{}", names.join(", "), if self.broken.len() > 3 { format!(" and {} more", self.broken.len() - 3) } else { String::new() });
        }
        if self.links > 0 {
            out += &format!(". {} to other files left out", n(self.links, "link"));
        }
        if let Some(s) = &self.short {
            out += &format!(". {s}");
        }
        out
    }
}

/// Of a few chosen things only what sets them apart comes out: "a/b/c.txt" alone is "c.txt", and "a/b/" alone is "b". So many folders
/// all of them lie in.
fn shared(picks: &[String]) -> usize {
    let over: Vec<Vec<String>> = picks.iter().filter_map(|p| place(p).ok()).map(|mut w| { w.pop(); w }).collect();
    let Some(first) = over.first() else { return 0 };
    (0..first.len()).take_while(|i| over.iter().all(|w| w.get(*i) == first.get(*i))).count()
}

struct Plan {
    at: usize,
    name: String,
    to: PathBuf,
    size: u64,
    time: Option<SystemTime>,
}

/// Which files, and where each of them goes. Folders are made here, so that the files can come in any order.
fn plan(l: Listed, to: &Path, picks: &[String], out: &mut Taken) -> NexusResult<Vec<Plan>> {
    let wanted = |name: &str| picks.is_empty() || picks.iter().any(|p| p == name || (p.ends_with('/') && name.starts_with(p.as_str())));
    let mut chosen: Vec<(One, Vec<String>)> = vec![];
    for o in l.all {
        if o.folder && !picks.is_empty() || !wanted(&o.name) {
            continue;
        }
        if picks.is_empty() && crate::inspect::archive::left_behind(&o.name) {
            out.left += usize::from(!o.folder);
            continue;
        }
        let way = place(&o.name)?;
        if !way.is_empty() {
            chosen.push((o, way));
        }
    }
    if picks.is_empty() {
        out.links = l.links;
    } else if chosen.is_empty() {
        return Err(no("What you chose is not in this archive any more."));
    }
    let common = shared(picks);
    let mut taken = HashSet::new();
    let mut made = HashSet::new();
    let mut plans = Vec::with_capacity(chosen.len());
    for (o, way) in chosen {
        let way = &way[common..];
        let mut dir = to.to_path_buf();
        let (last, before) = way.split_last().expect("never empty");
        for p in before {
            dir.push(p);
        }
        if o.folder {
            dir.push(last);
        }
        if made.insert(dir.clone()) {
            // A file and a folder of the same name: the folder steps aside with everything in it.
            std::fs::create_dir_all(&dir).map_err(|e| NexusError::Io(format!("“{}” could not be made: {e}", o.name)))?;
        }
        if o.folder {
            continue;
        }
        // "A.txt" and "a.txt" are one file on Windows.
        let (stem, end) = match last.rfind('.') {
            Some(d) if d > 0 => last.split_at(d),
            _ => (last.as_str(), ""),
        };
        let to = (1..).map(|n| dir.join(if n == 1 { last.clone() } else { format!("{stem} ({n}){end}") })).find(|p| taken.insert(p.to_string_lossy().to_lowercase()) && !made.contains(p)).expect("there is always a next number");
        plans.push(Plan { at: o.at, name: o.name, to, size: o.size, time: o.time });
    }
    Ok(plans)
}

/// Windows writes beside a downloaded archive that it comes from the internet: what comes out of it comes from there, too.
fn mark(from: &Path) -> Option<Vec<u8>> {
    if !cfg!(windows) {
        return None;
    }
    let mut p = from.as_os_str().to_owned();
    p.push(":Zone.Identifier");
    std::fs::read(p).ok().filter(|b| b.len() < 4096)
}

/// The last touches of one finished file.
fn settle(to: &Path, time: Option<SystemTime>, mark: Option<&[u8]>) {
    if let Some(m) = mark {
        let mut p = to.as_os_str().to_owned();
        p.push(":Zone.Identifier");
        let _ = std::fs::write(p, m);
    }
    if let (Some(t), Ok(f)) = (time, File::options().write(true).open(to)) {
        let _ = f.set_modified(t);
    }
}

/// Why one file did not come out.
enum Bad {
    /// Its bytes are damaged: the others may be fine.
    Bytes,
    Stop(NexusError),
}
impl From<std::io::Error> for Bad {
    fn from(e: std::io::Error) -> Self {
        Self::Stop(e.into())
    }
}

/// One file, at most as large as it said.
fn write_one(from: &mut dyn Read, p: &Plan, known: bool, stop: &dyn Fn() -> bool, told: &dyn Fn(u64)) -> Result<u64, Bad> {
    let mut f = BufWriter::with_capacity(256 * 1024, File::create(&p.to)?);
    let (mut buf, mut all) = (vec![0u8; 256 * 1024], 0u64);
    loop {
        if stop() {
            return Err(Bad::Stop(NexusError::Cancelled));
        }
        let n = match from.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(Bad::Bytes),
        };
        all += n as u64;
        if known && all > p.size {
            return Err(Bad::Bytes);
        }
        f.write_all(&buf[..n])?;
        told(n as u64);
    }
    f.flush()?;
    if known && all < p.size { Err(Bad::Bytes) } else { Ok(all) }
}

/// Takes everything, or what was chosen, into an empty folder. Damaged files are left out and named; when nothing is left, it fails.
pub fn take(path: &Path, name: &str, to: &Path, picks: &[String], password: &str, m: &mut Meter) -> NexusResult<Taken> {
    let kind = Kind::of(path);
    let mut out = Taken::default();
    let mark = mark(path);
    if matches!(kind, Kind::Gz | Kind::Bz2 | Kind::Xz) || kind.tarred() {
        return streamed(path, name, kind, to, picks, mark.as_deref(), m);
    }
    let (l, helper) = any(path, kind, name, password, None)?;
    if l.locked && password.is_empty() {
        return Err(no(LOCKED));
    }
    if let Some(h) = helper {
        return outside::take(h, l, &outside::Ask { path, name, kind, picks, password, mark: mark.as_deref() }, to, m);
    }
    let locked = l.locked;
    let plans = plan(l, to, picks, &mut out)?;
    m.total = plans.iter().fold(0u64, |n, p| n.saturating_add(p.size));
    crate::disk::room_for(to, m.total)?;
    match kind {
        Kind::Zip => zip_take(path, password, &plans, mark.as_deref(), &mut out, m)?,
        _ => seven_take(path, password, &plans, mark.as_deref(), &mut out, m)?,
    }
    if out.files == 0 && !out.broken.is_empty() {
        return Err(if locked { no(WRONG) } else { cut_up(name).unwrap_or_else(|| ruined(kind)) });
    }
    Ok(out)
}

/// The files of a ZIP do not need each other: several come out at the same time.
fn zip_take(path: &Path, password: &str, plans: &[Plan], mark: Option<&[u8]>, out: &mut Taken, m: &mut Meter) -> NexusResult<()> {
    let hands = if m.total < 4 << 20 { 1 } else { threads().min(plans.len().max(1)) };
    let (next, done, stop) = (AtomicUsize::new(0), AtomicU64::new(0), AtomicBool::new(false));
    let (files, bytes) = (AtomicUsize::new(0), AtomicU64::new(0));
    let broken = Mutex::new(Vec::<(usize, String)>::new());
    let why = Mutex::new(None::<NexusError>);
    let end = |e: NexusError| {
        why.lock().unwrap().get_or_insert(e);
        stop.store(true, Ordering::Relaxed);
    };
    let work = || {
        let mut z = match File::open(path).map_err(zip::result::ZipError::from).and_then(|f| zip::ZipArchive::new(BufReader::with_capacity(256 * 1024, f))) {
            Ok(z) => z,
            Err(_) => return end(ruined(Kind::Zip)),
        };
        while !stop.load(Ordering::Relaxed) {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some(p) = plans.get(i) else { break };
            let locked = z.by_index_raw(p.at).is_ok_and(|e| e.encrypted());
            let entry = if locked { z.by_index_decrypt(p.at, password.as_bytes()) } else { z.by_index(p.at) };
            let r = match entry {
                Ok(mut e) => write_one(&mut e, p, true, &|| stop.load(Ordering::Relaxed), &|n| { done.fetch_add(n, Ordering::Relaxed); }),
                Err(zip::result::ZipError::InvalidPassword) => Err(Bad::Stop(no(WRONG))),
                Err(zip::result::ZipError::CompressionMethodNotSupported(_) | zip::result::ZipError::UnsupportedArchive(_)) => Err(Bad::Stop(no("This ZIP was packed in a way NEXUS cannot open. 7-Zip opens it."))),
                Err(_) => Err(Bad::Bytes),
            };
            match r {
                Ok(n) => {
                    settle(&p.to, p.time, mark);
                    files.fetch_add(1, Ordering::Relaxed);
                    bytes.fetch_add(n, Ordering::Relaxed);
                }
                Err(Bad::Bytes) => {
                    let _ = std::fs::remove_file(&p.to);
                    broken.lock().unwrap().push((i, p.name.clone()));
                }
                Err(Bad::Stop(e)) => end(e),
            }
        }
    };
    std::thread::scope(|s| {
        let all: Vec<_> = (0..hands).map(|_| s.spawn(work)).collect();
        while all.iter().any(|h| !h.is_finished()) {
            if (m.cancelled)() {
                end(NexusError::Cancelled);
            }
            m.done = done.load(Ordering::Relaxed);
            m.add(0);
            std::thread::sleep(Duration::from_millis(if plans.len() < 20 { 5 } else { 40 }));
        }
    });
    if let Some(e) = why.into_inner().unwrap() {
        return Err(e);
    }
    out.files = files.into_inner();
    out.bytes = bytes.into_inner();
    let mut b = broken.into_inner().unwrap();
    b.sort();
    out.broken = b.into_iter().map(|(_, n)| n).collect();
    Ok(())
}

fn seven_take(path: &Path, password: &str, plans: &[Plan], mark: Option<&[u8]>, out: &mut Taken, m: &mut Meter) -> NexusResult<()> {
    let mut z = seven_open(path, password)?;
    // The library shows its own entries, not their numbers: the name finds the plan, in the order they come.
    let mut by: std::collections::HashMap<String, std::collections::VecDeque<&Plan>> = Default::default();
    for p in plans {
        by.entry(p.name.clone()).or_default().push_back(p);
    }
    let (mut left, mut why) = (plans.len(), None::<NexusError>);
    if left == 0 {
        return Ok(());
    }
    let (cancelled, seen) = (m.cancelled, AtomicU64::new(0));
    let mut tick = Instant::now();
    let r = z.for_each_entries_with_decision(|e, r| {
        use seven::EntryDecision as D;
        if cancelled() {
            why = Some(NexusError::Cancelled);
            return Ok(D::Stop);
        }
        let Some(p) = (!e.is_directory()).then(|| by.get_mut(&e.name().replace('\\', "/")).and_then(|q| q.pop_front())).flatten() else { return Ok(D::Continue) };
        let r = write_one(r, p, true, cancelled, &|n| { seen.fetch_add(n, Ordering::Relaxed); });
        m.done = seen.load(Ordering::Relaxed);
        if tick.elapsed() > Duration::from_millis(40) {
            tick = Instant::now();
            m.add(0);
        }
        match r {
            Ok(n) => {
                settle(&p.to, p.time, mark);
                out.files += 1;
                out.bytes += n;
            }
            Err(Bad::Bytes) => {
                let _ = std::fs::remove_file(&p.to);
                out.broken.push(p.name.clone());
            }
            Err(Bad::Stop(e)) => {
                why = Some(e);
                return Ok(D::Stop);
            }
        }
        left -= 1;
        Ok(if left == 0 { D::Stop } else { D::Continue })
    });
    if let Some(e) = why {
        return Err(e);
    }
    match r {
        Ok(()) => Ok(()),
        // The rest of a block that broke cannot be read: what came out before stays.
        Err(e) if out.files == 0 => Err(seven_said(&e, password)),
        Err(_) => {
            out.broken.extend(by.into_values().flatten().map(|p| p.name.clone()));
            out.broken.sort();
            Ok(())
        }
    }
}

/// A tar has no list and no way to jump: it is read once, from the beginning to the end. The same for a single packed file.
fn streamed(path: &Path, name: &str, kind: Kind, to: &Path, picks: &[String], mark: Option<&[u8]>, m: &mut Meter) -> NexusResult<Taken> {
    let at = Arc::new(AtomicU64::new(0));
    m.total = std::fs::metadata(path)?.len();
    crate::disk::room_for(to, if kind == Kind::Tar { m.total } else { 0 })?;
    let r = opened(path, kind, Some(at.clone()))?;
    let guard = crate::disk::Guard::new(to);
    let cancelled = m.cancelled;
    let stop = || cancelled() || guard.full();
    let mut out = Taken::default();
    let mut names = HashSet::new();
    if !kind.tarred() {
        let one = listed(path, kind, name, "", None)?.all.remove(0);
        let mut r = r;
        let p = Plan { at: 0, to: to.join(piece(&one.name)), name: one.name, size: 0, time: None };
        let tell = Mutex::new(&mut *m);
        return match write_one(&mut r, &p, false, &stop, &|_| { let mut m = tell.lock().unwrap(); m.done = at.load(Ordering::Relaxed); m.add(0); }) {
            Ok(n) => {
                settle(&p.to, None, mark);
                Ok(Taken { files: 1, bytes: n, ..out })
            }
            Err(Bad::Bytes) => Err(ruined(kind)),
            Err(Bad::Stop(e)) => guard.instead(Err(e)),
        };
    }
    let mut t = tar::Archive::new(r);
    for (n, e) in t.entries().map_err(|_| ruined(kind))?.enumerate() {
        if stop() {
            return guard.instead(Err(NexusError::Cancelled));
        }
        let mut e = match e {
            Ok(e) => e,
            Err(_) if out.files == 0 => return Err(if n == 0 { ruined(kind) } else { no("This archive is damaged: nothing in it can be read.") }),
            // Its end is missing: what came before stays, and it is said.
            Err(_) => {
                out.broken.push("the end of the archive".into());
                break;
            }
        };
        let h = e.header().entry_type();
        let name = String::from_utf8_lossy(&e.path_bytes()).into_owned();
        if h.is_symlink() || h.is_hard_link() {
            out.links += 1;
            continue;
        }
        if !h.is_file() && !h.is_dir() {
            continue;
        }
        let way = place(&name)?;
        let wanted = picks.is_empty() || picks.iter().any(|p| *p == name || (p.ends_with('/') && name.starts_with(p.as_str())));
        let Some((last, before)) = way.split_last() else { continue };
        if !wanted {
            continue;
        }
        if picks.is_empty() && crate::inspect::archive::left_behind(&name) {
            out.left += usize::from(h.is_file());
            continue;
        }
        let dir = before.iter().fold(to.to_path_buf(), |d, p| d.join(p));
        if h.is_dir() {
            if picks.is_empty() {
                std::fs::create_dir_all(dir.join(last))?;
            }
            continue;
        }
        std::fs::create_dir_all(&dir)?;
        let mut free = crate::names::free(&dir, last);
        while !names.insert(free.to_string_lossy().to_lowercase()) {
            free = crate::names::free(&dir, last);
        }
        let time = e.header().mtime().ok().map(|s| SystemTime::UNIX_EPOCH + Duration::from_secs(s));
        let p = Plan { at: n, to: free, size: e.size(), name, time };
        let r = write_one(&mut e, &p, true, &stop, &|_| {});
        m.done = at.load(Ordering::Relaxed);
        m.add(0);
        match r {
            Ok(b) => {
                settle(&p.to, p.time, mark);
                out.files += 1;
                out.bytes += b;
            }
            // A stream that broke once has no more to give.
            Err(Bad::Bytes) => {
                let _ = std::fs::remove_file(&p.to);
                out.broken.push(p.name);
                break;
            }
            Err(Bad::Stop(e)) => return guard.instead(Err(e)),
        }
    }
    if out.files == 0 && !out.broken.is_empty() {
        return Err(ruined(kind));
    }
    if !picks.is_empty() {
        if out.files == 0 {
            return Err(no("What you chose is not in this archive any more."));
        }
        closer(to, shared(picks))?;
    }
    Ok(out)
}

/// The folders that all the chosen things lie in go away: their names on the disk are the ones the archive has.
fn closer(to: &Path, common: usize) -> NexusResult<()> {
    let mut base = to.to_path_buf();
    for _ in 0..common {
        let Some(only) = std::fs::read_dir(&base)?.flatten().next() else { return Err(no("What you chose is not in this archive any more.")) };
        base = only.path();
    }
    if base == to {
        return Ok(());
    }
    let top = std::fs::read_dir(to)?.flatten().next().map(|e| e.path()).unwrap_or_default();
    // Aside first: "a/a.txt" would be in its own way.
    let aside = to.join(".nexus-aside");
    std::fs::rename(&base, &aside)?;
    if top.exists() {
        std::fs::remove_dir_all(&top)?;
    }
    for e in std::fs::read_dir(&aside)?.flatten() {
        std::fs::rename(e.path(), to.join(e.file_name()))?;
    }
    std::fs::remove_dir(&aside)?;
    Ok(())
}

pub fn weigh(dir: &Path) -> (usize, u64) {
    let mut all = Vec::new();
    let _ = crate::archives::list(dir, dir, &mut all);
    all.iter().filter(|e| !e.2).fold((0, 0), |(n, b), e| (n + 1, b + std::fs::metadata(&e.0).map_or(0, |m| m.len())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::unstable::write::FileOptionsExt;

    fn pack_zip(at: &Path, files: &[(&str, &[u8])], word: Option<&str>) {
        let mut z = zip::ZipWriter::new(File::create(at).unwrap());
        for (n, b) in files {
            let o = zip::write::SimpleFileOptions::default().last_modified_time(zip::DateTime::from_date_and_time(2024, 6, 1, 12, 30, 0).unwrap());
            match word {
                Some(w) => z.start_file(*n, o.with_aes_encryption(zip::AesMode::Aes256, w)).unwrap(),
                None => z.start_file(*n, o).unwrap(),
            }
            z.write_all(b).unwrap();
        }
        z.finish().unwrap();
    }
    fn go(from: &Path, to: &Path, picks: &[&str], word: &str) -> NexusResult<Taken> {
        std::fs::create_dir_all(to).unwrap();
        let picks: Vec<String> = picks.iter().map(|p| p.to_string()).collect();
        let mut top = 0.0f64;
        let mut rep = |p: f64| {
            assert!(p >= top - 0.001, "never back: {top} then {p}");
            top = p;
        };
        take(from, &from.file_name().unwrap().to_string_lossy(), to, &picks, word, &mut Meter { total: 0, done: 0, report: &mut rep, cancelled: &|| false })
    }
    fn there(dir: &Path) -> Vec<String> {
        let mut all = Vec::new();
        crate::archives::list(dir, dir, &mut all).unwrap();
        let mut l: Vec<String> = all.iter().filter(|e| !e.2).map(|e| e.1.to_string_lossy().replace('\\', "/")).collect();
        l.sort();
        l
    }

    #[test]
    fn every_kind_comes_out_the_same() {
        let d = tempfile::tempdir().unwrap();
        let big: Vec<u8> = (0..3_000_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 27) as u8).collect();
        let files: Vec<(&str, &[u8])> = vec![("Gita/uno.txt", b"ciao"), ("Gita/mare/due è.bin", &big), ("Gita/vuoto", b""), ("Gita/.nascosto", b"x")];
        let mut tar = Vec::new();
        {
            let mut t = tar::Builder::new(&mut tar);
            for (n, b) in &files {
                let mut h = tar::Header::new_gnu();
                h.set_size(b.len() as u64);
                h.set_mtime(1_717_236_000);
                h.set_mode(0o644);
                t.append_data(&mut h, n, *b).unwrap();
            }
            t.finish().unwrap();
        }
        let src = d.path().join("src");
        for (n, b) in &files {
            let p = src.join(n);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b).unwrap();
        }
        let at = |n: &str| d.path().join(n);
        pack_zip(&at("a.zip"), &files, None);
        std::fs::write(at("a.tar"), &tar).unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&tar).unwrap();
        std::fs::write(at("a.tar.gz"), gz.finish().unwrap()).unwrap();
        let mut bz = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast());
        bz.write_all(&tar).unwrap();
        std::fs::write(at("a.tar.bz2"), bz.finish().unwrap()).unwrap();
        let mut xz = lzma_rust2::XzWriter::new(Vec::new(), lzma_rust2::XzOptions::with_preset(1)).unwrap();
        xz.write_all(&tar).unwrap();
        std::fs::write(at("a.tar.xz"), xz.finish().unwrap()).unwrap();
        seven::compress_to_path(&src, at("a.7z")).unwrap();
        for n in ["a.zip", "a.tar", "a.tar.gz", "a.tar.bz2", "a.tar.xz", "a.7z"] {
            let l = look(&at(n), n, "").unwrap();
            assert_eq!((l.files, l.locked, l.bytes), (4, false, Some(3_000_005)), "{n}");
            assert_eq!(l.kind.to_lowercase(), n[2..], "{n}");
            assert!(l.list.iter().any(|o| o.name == "Gita/mare/due è.bin" && o.size == 3_000_000), "{n}");
            let to = at(&format!("out {n}"));
            let t = go(&at(n), &to, &[], "").unwrap();
            assert_eq!((t.files, t.bytes, t.broken.len()), (4, 3_000_005, 0), "{n}");
            assert_eq!(there(&to), ["Gita/.nascosto", "Gita/mare/due è.bin", "Gita/uno.txt", "Gita/vuoto"], "{n}");
            assert!(std::fs::read(to.join("Gita/mare/due è.bin")).unwrap() == big, "{n}");
            // Only one: without the folders around it.
            let one = at(&format!("one {n}"));
            assert_eq!(go(&at(n), &one, &["Gita/mare/due è.bin"], "").unwrap().files, 1, "{n}");
            assert_eq!(there(&one), ["due è.bin"], "{n}");
            let two = at(&format!("two {n}"));
            assert_eq!(go(&at(n), &two, &["Gita/uno.txt", "Gita/mare/"], "").unwrap().files, 2, "{n}");
            assert_eq!(there(&two), ["mare/due è.bin", "uno.txt"], "{n}");
            let dir = at(&format!("dir {n}"));
            assert_eq!(go(&at(n), &dir, &["Gita/mare/"], "").unwrap().files, 1, "{n}");
            assert_eq!(there(&dir), ["mare/due è.bin"], "{n}: a folder keeps its name");
            assert!(go(&at(n), &at("none"), &["not there"], "").is_err(), "{n}");
        }
        let when = std::fs::metadata(at("out a.tar").join("Gita/uno.txt")).unwrap().modified().unwrap();
        assert_eq!(when.duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs(), 1_717_236_000);
        // One packed file has no list.
        let mut g = flate2::GzBuilder::new().filename("diario segreto.txt").write(Vec::new(), flate2::Compression::fast());
        g.write_all(b"oggi ").unwrap();
        std::fs::write(at("scaricato.gz"), g.finish().unwrap()).unwrap();
        let l = look(&at("scaricato.gz"), "scaricato.gz", "").unwrap();
        assert_eq!((l.kind, l.list[0].name.as_str(), l.bytes, l.picks), ("GZ", "diario segreto.txt", None, false));
        assert_eq!(go(&at("scaricato.gz"), &at("g"), &[], "").unwrap().bytes, 5);
        assert_eq!(there(&at("g")), ["diario segreto.txt"]);
    }

    #[test]
    fn a_password_is_asked_and_checked() {
        let d = tempfile::tempdir().unwrap();
        let z = d.path().join("segreto.zip");
        pack_zip(&z, &[("a.txt", b"ciao a tutti"), ("b.txt", &[7; 90_000])], Some("Mare 7"));
        let old = d.path().join("vecchio.zip");
        {
            let mut w = zip::ZipWriter::new(File::create(&old).unwrap());
            w.start_file("a.txt", zip::write::SimpleFileOptions::default().with_deprecated_encryption(b"Mare 7").unwrap()).unwrap();
            w.write_all(&[9; 50_000]).unwrap();
            w.finish().unwrap();
        }
        std::fs::create_dir_all(d.path().join("s")).unwrap();
        std::fs::write(d.path().join("s/a.txt"), b"ciao a tutti").unwrap();
        let s = d.path().join("segreto.7z");
        seven::compress_to_path_encrypted(d.path().join("s"), &s, seven::Password::from("Mare 7")).unwrap();
        for f in [&z, &old, &s] {
            let n = f.file_name().unwrap().to_string_lossy().into_owned();
            let l = look(f, &n, "").unwrap();
            assert!(l.locked && !l.opens, "{n}");
            assert!(!look(f, &n, "Mare 8").unwrap().opens, "{n}");
            let l = look(f, &n, "Mare 7").unwrap();
            assert!(l.locked && l.opens && l.files >= 1, "{n}");
            assert!(wants_password(&go(f, &d.path().join("no"), &[], "").unwrap_err()), "{n}");
            assert!(wants_password(&go(f, &d.path().join("no"), &[], "Mare 8").unwrap_err()), "{n}");
            let to = d.path().join(format!("out {n}"));
            assert!(go(f, &to, &[], "Mare 7").unwrap().files >= 1, "{n}");
        }
        assert_eq!(std::fs::read(d.path().join("out segreto.7z/a.txt")).unwrap(), b"ciao a tutti");
    }

    #[test]
    fn names_are_not_believed() {
        let d = tempfile::tempdir().unwrap();
        for bad in ["../fuori.txt", "a/../../fuori.txt", "..\\fuori.txt"] {
            let z = d.path().join("cattivo.zip");
            pack_zip(&z, &[("bene.txt", b"1"), (bad, b"2")], None);
            assert!(look(&z, "cattivo.zip", "").unwrap_err().said().contains("outside its own folder"), "{bad}");
            let to = d.path().join("o");
            assert!(go(&z, &to, &[], "").is_err());
            assert!(there(&to).is_empty() && !d.path().join("fuori.txt").exists(), "{bad}");
        }
        let z = d.path().join("nomi.zip");
        pack_zip(&z, &[("/etc/radice.txt", b"1"), ("C:\\Windows\\sys.txt", b"2"), ("CON.txt", b"3"), ("dir/nul", b"4"), ("nota:segreta.txt", b"5"), ("A.txt", b"6"), ("a.txt", b"7"), ("punti...", b"8"), ("__MACOSX/._A.txt", b"9"), ("foto\u{202E}gpj.exe", b"0")], None);
        let to = d.path().join("nomi");
        let t = go(&z, &to, &[], "").unwrap();
        assert_eq!((t.files, t.left), (9, 1));
        assert_eq!(there(&to), ["A.txt", "Windows/sys.txt", "_CON.txt", "a (2).txt", "dir/_nul", "etc/radice.txt", "fotogpj.exe", "nota_segreta.txt", "punti"]);
        assert_eq!(std::fs::read(to.join("a (2).txt")).unwrap(), b"7");
    }

    #[test]
    fn names_from_a_mac_and_from_the_old_windows() {
        assert_eq!(zip_name("Perché è così.txt".as_bytes()), "Perché è così.txt");
        // "Perché.txt" and "È già lì.txt" as Windows wrote them with code page 850.
        assert_eq!(zip_name(b"Perch\x82.txt"), "Perché.txt");
        assert_eq!(zip_name(b"\xD4 gi\x85 l\x8D.txt"), "È già lì.txt");
        assert_eq!(CP850.chars().count(), 128);
        assert_eq!((stem("tesi.tar.gz"), stem("note.txt.gz"), stem("Foto v1.2.zip"), stem(".zip")), ("tesi".into(), "note.txt".into(), "Foto v1.2".into(), "archive".into()));
    }

    #[test]
    fn a_damaged_file_does_not_take_the_others_with_it() {
        let d = tempfile::tempdir().unwrap();
        let z = d.path().join("rotto.zip");
        let mut x = 88_172_645_463_325_252u64;
        let noise: Vec<u8> = (0..200_000).map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x as u8 }).collect();
        pack_zip(&z, &[("uno.bin", &noise), ("due.bin", &noise), ("tre.txt", b"salvo")], None);
        let mut b = std::fs::read(&z).unwrap();
        b[120_000] ^= 0xFF;
        std::fs::write(&z, &b).unwrap();
        let to = d.path().join("o");
        let t = go(&z, &to, &[], "").unwrap();
        assert_eq!((t.files, t.broken.as_slice()), (2, &["uno.bin".to_string()][..]));
        assert_eq!(there(&to), ["due.bin", "tre.txt"]);
        assert_eq!(t.said(), "2 files. Damaged and left out: uno.bin");
        // Its end is missing: a ZIP has its list there.
        std::fs::write(&z, &b[..150_000]).unwrap();
        // Another program of the computer may still find something in it: here only what this reader says.
        assert!(listed(&z, Kind::of(&z), "rotto.zip", "", None).is_err_and(|e| e.said().contains("damaged")));
        assert!(["a.zip.001", "a.part12.rar", "a.r07", "a.z01"].iter().all(|n| cut_up(n).is_some()) && ["a.zip", "part1.rar", "a.001.zip", "v2.rar"].iter().all(|n| cut_up(n).is_none()));
        std::fs::write(&z, b"PK\x05\x06 niente").unwrap();
        assert!(look(&z, "x.zip", "").is_err());
        std::fs::write(&z, b"solo parole").unwrap();
        assert!(look(&z, "x.zip", "").unwrap_err().said().contains("not an archive"));
        // Half a tar gives what came before.
        let mut tar = Vec::new();
        let mut t = tar::Builder::new(&mut tar);
        for n in ["a.txt", "b.txt"] {
            let mut h = tar::Header::new_gnu();
            h.set_size(100_000);
            h.set_mode(0o644);
            t.append_data(&mut h, n, &noise[..100_000]).unwrap();
        }
        t.finish().unwrap();
        drop(t);
        let half = d.path().join("meta.tar");
        std::fs::write(&half, &tar[..130_000]).unwrap();
        let t = go(&half, &d.path().join("h"), &[], "").unwrap();
        assert_eq!((t.files, t.broken.len()), (1, 1));
    }

    #[test]
    fn a_link_is_no_file_and_a_bomb_does_not_fit() {
        let d = tempfile::tempdir().unwrap();
        let z = d.path().join("l.zip");
        let mut w = zip::ZipWriter::new(File::create(&z).unwrap());
        w.add_symlink("passwords", "/etc/passwd", zip::write::SimpleFileOptions::default()).unwrap();
        w.start_file("vero.txt", zip::write::SimpleFileOptions::default()).unwrap();
        w.write_all(b"si").unwrap();
        w.finish().unwrap();
        let to = d.path().join("o");
        let t = go(&z, &to, &[], "").unwrap();
        assert_eq!((t.files, t.links, t.said().as_str()), (1, 1, "1 file. 1 link to other files left out"));
        assert_eq!(there(&to), ["vero.txt"]);
        crate::disk::tests::pretend(&to, 70 << 20);
        let b = d.path().join("bomba.zip");
        pack_zip(&b, &[("zeri", &vec![0u8; 40 << 20])], None);
        assert!(std::fs::metadata(&b).unwrap().len() < 100_000);
        assert!(go(&b, &to, &[], "").unwrap_err().said().starts_with("Not enough space"));
    }

    /// Lists of what the tar of the system can open, where there is one.
    #[test]
    fn the_tar_of_the_system_opens_the_rest() {
        let Some(tar) = outside::system_tar() else { return };
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("s/dentro")).unwrap();
        std::fs::write(d.path().join("s/uno.txt"), b"ciao").unwrap();
        std::fs::write(d.path().join("s/dentro/due con spazi.txt"), [5; 9000]).unwrap();
        let iso = d.path().join("disco.iso");
        let ok = std::process::Command::new(tar).args(["--format=iso9660", "-cf"]).arg(&iso).arg("-C").arg(d.path().join("s")).args(["uno.txt", "dentro"]).status().is_ok_and(|s| s.success());
        if !ok {
            return; // this tar reads the format and does not write it
        }
        let l = look(&iso, "disco.iso", "").unwrap();
        assert_eq!((l.kind, l.files, l.bytes), ("ISO", 2, Some(9004)));
        assert!(l.list.iter().any(|o| o.name == "dentro/due con spazi.txt" && o.size == 9000), "{:?}", l.list);
        let to = d.path().join("o");
        assert_eq!(go(&iso, &to, &[], "").unwrap().files, 2);
        assert_eq!(there(&to), ["dentro/due con spazi.txt", "uno.txt"]);
    }
}
