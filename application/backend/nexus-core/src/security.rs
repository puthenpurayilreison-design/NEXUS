//! NEXUS Security › Lock: files and folders sealed with a password (and, if you want, a key
//! file) into one `.nxsafe` file. Nothing about the content can be read without the password,
//! not even its name.
//!
//! Format, version 1 (all integers little-endian, except the chunk counter):
//!   header (52 bytes): "NXSAFE\x01\0" · Argon2id memory KiB u32 · passes u32 · lanes u32 ·
//!                      flags u8 (1 = key file) · salt 16 · nonce prefix 15
//!   then records: u32 length · XChaCha20-Poly1305 ciphertext
//!   record 0 is the description (name, file or folder, size); then the content in 1 MiB parts.
//!   Nonce of record i = prefix · i as u64 big-endian · kind (2 description, 0 part, 1 last part).
//!   Every record has the whole header as associated data, so nothing can be changed, cut short,
//!   reordered or moved to another file without the password check failing.
//!
//! The key is Argon2id(password, salt, secret = SHA-256 of the key file) with 256 MiB and 4
//! passes: each guess costs an attacker a quarter of a gigabyte and about a second.
//!
//! "Opens anywhere" writes the same content into one `.html` file together with a small page that
//! opens it (application/frontend/opener/, built into security_opener.html): any browser and the
//! password are enough, without NEXUS and without a connection. It uses 128 MiB, so that phones can
//! open it too. NEXUS opens these files as well.

use crate::error::{NexusError, NexusResult};
use crate::settings::SettingsManager;
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use zeroize::Zeroizing;

const MAGIC: &[u8; 8] = b"NXSAFE\x01\0";
const HEADER: usize = 52;
const PART: usize = 1 << 20;
pub const EXT: &str = "nxsafe";
const OPENER: &str = include_str!("security_opener.html");
const OPENER_MARK: &str = "NEXUS-OPENS-ANYWHERE";
const DATA_BEGINS: &str = r#"<script type="text/plain" id="d">"#;
/// A browser holds the whole file in memory: above this only NEXUS opens it.
pub const ANYWHERE_MOST: u64 = 250 * 1024 * 1024;

/// Strength of the key derivation. Tests use a light one; files always say which they used.
#[derive(Clone, Copy, Debug)]
pub struct Cost {
    pub memory_kib: u32,
    pub passes: u32,
    pub lanes: u32,
}
pub const MAX: Cost = Cost {
    memory_kib: 256 * 1024,
    passes: 4,
    lanes: 4,
};

pub const ANYWHERE: Cost = Cost {
    memory_kib: 128 * 1024,
    passes: 4,
    lanes: 4,
};

fn invalid(m: &str) -> NexusError {
    NexusError::Validation(m.into())
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Item {
    pub staged_path: String,
    pub relative_path: String,
}

#[derive(Serialize, Deserialize)]
pub(crate) struct About {
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub files: usize,
}

fn derive(
    password: &str,
    key_file: Option<&Path>,
    salt: &[u8],
    cost: Cost,
) -> NexusResult<Zeroizing<[u8; 32]>> {
    // A file is too heavy to hold in memory only if it is huge: the key file is read in parts.
    let secret = match key_file {
        Some(p) => {
            let mut h = Sha256::new();
            let mut f = BufReader::new(
                File::open(p).map_err(|_| invalid("The key file is not there any more."))?,
            );
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Some(h.finalize().to_vec())
        }
        None => None,
    };
    let params = Params::new(cost.memory_kib, cost.passes, cost.lanes, Some(32))
        .map_err(|_| invalid("This file is damaged."))?;
    let argon = match &secret {
        Some(s) => Argon2::new_with_secret(s, Algorithm::Argon2id, Version::V0x13, params)
            .map_err(|_| invalid("This file is damaged."))?,
        None => Argon2::new(Algorithm::Argon2id, Version::V0x13, params),
    };
    let mut out = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, out.as_mut())
        .map_err(|_| NexusError::Crypto("There is not enough memory to work with the password. Close something and try again.".into()))?;
    Ok(out)
}

/// A second key from the first one, for something inside that not everybody who opens the file has to read (`copies.rs`).
fn beside(key: &[u8; 32], what: &str) -> Zeroizing<[u8; 32]> {
    let mut h = Sha256::new();
    h.update(what.as_bytes());
    h.update([0]);
    h.update(key);
    Zeroizing::new(h.finalize().into())
}

/// Something short, closed with a key that is there already: 24 random bytes and what they close.
pub(crate) fn close_small(key: &[u8; 32], msg: &[u8]) -> NexusResult<Vec<u8>> {
    let mut n = [0u8; 24];
    crate::os_rng().fill_bytes(&mut n);
    let c = XChaCha20Poly1305::new(&Key::try_from(&key[..]).expect("32 bytes"));
    let shut = c.encrypt(&XNonce::try_from(&n[..]).expect("24 bytes"), msg).map_err(|_| NexusError::Crypto("This could not be locked. Try again.".into()))?;
    Ok([&n[..], &shut].concat())
}
pub(crate) fn open_small(key: &[u8; 32], closed: &[u8]) -> NexusResult<Zeroizing<Vec<u8>>> {
    let damaged = || invalid("This file is damaged.");
    let (n, shut) = closed.split_at_checked(24).ok_or_else(damaged)?;
    let c = XChaCha20Poly1305::new(&Key::try_from(&key[..]).expect("32 bytes"));
    c.decrypt(&XNonce::try_from(n).expect("24 bytes"), shut).map(Zeroizing::new).map_err(|_| damaged())
}

fn nonce(prefix: &[u8], i: u64, kind: u8) -> [u8; 24] {
    let mut n = [0u8; 24];
    n[..15].copy_from_slice(prefix);
    n[15..23].copy_from_slice(&i.to_be_bytes());
    n[23] = kind;
    n
}

fn write_record(
    out: &mut impl Write,
    c: &XChaCha20Poly1305,
    header: &[u8],
    i: u64,
    kind: u8,
    msg: &[u8],
) -> NexusResult<()> {
    let n = nonce(&header[37..52], i, kind);
    let ct = c
        .encrypt(
            &XNonce::try_from(&(&n)[..]).expect("24 bytes"),
            Payload { msg, aad: header },
        )
        .map_err(|_| NexusError::Crypto("This could not be locked. Try again.".into()))?;
    out.write_all(&(ct.len() as u32).to_le_bytes())?;
    out.write_all(&ct)?;
    Ok(())
}

fn read_record(
    inp: &mut impl Read,
    c: &XChaCha20Poly1305,
    header: &[u8],
    i: u64,
    kind: u8,
) -> NexusResult<Option<Zeroizing<Vec<u8>>>> {
    let mut len = [0u8; 4];
    match inp.read_exact(&mut len) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.into()),
    }
    let len = u32::from_le_bytes(len) as usize;
    if len < 16 || len > PART + 16 {
        return Err(invalid("This file is damaged."));
    }
    let mut ct = vec![0u8; len];
    inp.read_exact(&mut ct)
        .map_err(|_| invalid("This file is damaged or cut short."))?;
    let n = nonce(&header[37..52], i, kind);
    Ok(c.decrypt(
        &XNonce::try_from(&(&n)[..]).expect("24 bytes"),
        Payload {
            msg: &ct,
            aad: header,
        },
    )
    .ok()
    .map(Zeroizing::new))
}

/// Writes a locked file while its content passes through. What comes in never lies on the disk unlocked.
pub(crate) struct Sealer<W: Write> {
    w: W,
    c: XChaCha20Poly1305,
    header: Vec<u8>,
    i: u64,
    held: Zeroizing<Vec<u8>>,
    key: Zeroizing<[u8; 32]>,
}
impl<W: Write> Sealer<W> {
    pub(crate) fn key_for(&self, what: &str) -> Zeroizing<[u8; 32]> {
        beside(&self.key, what)
    }
    pub(crate) fn new(mut w: W, about: &About, password: &str, key_file: Option<&Path>, cost: Cost) -> NexusResult<Self> {
        let mut header = Vec::with_capacity(HEADER);
        header.extend_from_slice(MAGIC);
        header.extend_from_slice(&cost.memory_kib.to_le_bytes());
        header.extend_from_slice(&cost.passes.to_le_bytes());
        header.extend_from_slice(&cost.lanes.to_le_bytes());
        header.push(u8::from(key_file.is_some()));
        let mut salt = [0u8; 16];
        let mut prefix = [0u8; 15];
        crate::os_rng().fill_bytes(&mut salt);
        crate::os_rng().fill_bytes(&mut prefix);
        header.extend_from_slice(&salt);
        header.extend_from_slice(&prefix);
        let key = derive(password, key_file, &salt, cost)?;
        let c = XChaCha20Poly1305::new(&Key::try_from(&(key.as_ref())[..]).expect("32 bytes"));
        w.write_all(&header)?;
        write_record(&mut w, &c, &header, 0, 2, &serde_json::to_vec(about)?)?;
        Ok(Self { w, c, header, i: 1, held: Zeroizing::new(Vec::with_capacity(PART)), key })
    }
    /// The part that is held back becomes the last one, and says so.
    pub(crate) fn finish(mut self) -> NexusResult<W> {
        write_record(&mut self.w, &self.c, &self.header, self.i, 1, &self.held)?;
        self.w.flush()?;
        Ok(self.w)
    }
}
impl<W: Write> Write for Sealer<W> {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        if data.is_empty() {
            return Ok(0);
        }
        // A full part goes out only when more follows: until then it may be the last.
        if self.held.len() == PART {
            write_record(&mut self.w, &self.c, &self.header, self.i, 0, &self.held).map_err(|e| std::io::Error::other(e.said()))?;
            self.i += 1;
            self.held.clear();
        }
        let n = data.len().min(PART - self.held.len());
        self.held.extend_from_slice(&data[..n]);
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Reads a locked file from the front to the end. What comes out has been checked, part by part; what was changed, cut short or
/// added is an error, and nothing comes out after it.
pub(crate) struct Opener<R: Read> {
    r: R,
    c: XChaCha20Poly1305,
    header: Vec<u8>,
    i: u64,
    now: Zeroizing<Vec<u8>>,
    at: usize,
    end: bool,
    key: Zeroizing<[u8; 32]>,
    pub about: About,
    /// Why reading stopped, in words for a person.
    pub fault: Option<NexusError>,
}
impl<R: Read> Opener<R> {
    pub(crate) fn key_for(&self, what: &str) -> Zeroizing<[u8; 32]> {
        beside(&self.key, what)
    }
    pub(crate) fn new(mut r: R, password: &str, key_file: Option<&Path>) -> NexusResult<Self> {
        let (header, cost, wants_key) = read_header(&mut r)?;
        if wants_key && key_file.is_none() {
            return Err(invalid(
                "This file was locked with a key file too. Choose it and try again.",
            ));
        }
        let key = derive(password, key_file.filter(|_| wants_key), &header[21..37], cost)?;
        let c = XChaCha20Poly1305::new(&Key::try_from(&(key.as_ref())[..]).expect("32 bytes"));
        let about = read_record(&mut r, &c, &header, 0, 2)?.ok_or(NexusError::InvalidCredentials)?;
        let about = serde_json::from_slice(&about).map_err(|_| invalid("This file is damaged."))?;
        Ok(Self { r, c, header, i: 1, now: Zeroizing::new(Vec::new()), at: 0, end: false, key, about, fault: None })
    }

    /// The next part, or nothing after the last one.
    fn next(&mut self) -> NexusResult<bool> {
        if self.end {
            return Ok(false);
        }
        let cut = || invalid("This file is cut short: part of it is missing.");
        let mut len = [0u8; 4];
        self.r.read_exact(&mut len).map_err(|_| cut())?;
        let len = u32::from_le_bytes(len) as usize;
        if !(16..=PART + 16).contains(&len) {
            return Err(invalid("This file is damaged."));
        }
        let mut ct = vec![0u8; len];
        self.r.read_exact(&mut ct).map_err(|_| cut())?;
        // Each part is tried as an ordinary and as the last one: only the right one opens.
        for kind in [0u8, 1u8] {
            let n = nonce(&self.header[37..52], self.i, kind);
            let read = self.c.decrypt(&XNonce::try_from(&n[..]).expect("24 bytes"), Payload { msg: &ct, aad: &self.header });
            if let Ok(plain) = read {
                self.now = Zeroizing::new(plain);
                self.at = 0;
                self.i += 1;
                self.end = kind == 1;
                if self.end && self.r.read(&mut [0u8; 1])? != 0 {
                    return Err(invalid(
                        "This file has something added after its end. It was not opened.",
                    ));
                }
                return Ok(true);
            }
        }
        Err(invalid(
            "This file was changed after it was locked. It was not opened.",
        ))
    }
}
impl<R: Read> Read for Opener<R> {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        while self.at == self.now.len() {
            match self.next() {
                Ok(true) => {}
                Ok(false) => return Ok(0),
                Err(e) => {
                    let said = e.said();
                    self.fault.get_or_insert(e);
                    return Err(std::io::Error::other(said));
                }
            }
        }
        let n = into.len().min(self.now.len() - self.at);
        into[..n].copy_from_slice(&self.now[self.at..self.at + n]);
        self.at += n;
        Ok(n)
    }
}

/// The lines before a file in a tar: the builder writes the names, long ones too; the bytes of the file are written by who has them.
pub(crate) fn tar_head(mut h: tar::Header, name: &str, len: u64) -> NexusResult<Vec<u8>> {
    let rel: PathBuf = name.split(['/', '\\']).filter(|p| !p.is_empty() && *p != "." && *p != "..").collect();
    h.set_size(0);
    let mut t = tar::Builder::new(Vec::new());
    t.append_data(&mut h, &rel, std::io::empty())?;
    let mut raw = t.get_ref().clone();
    // The last block is the entry itself: now with its true length.
    let at = raw.len() - 512;
    let mut last = tar::Header::new_gnu();
    last.as_mut_bytes().copy_from_slice(&raw[at..]);
    last.set_size(len);
    last.set_cksum();
    raw[at..].copy_from_slice(last.as_bytes());
    Ok(raw)
}

/// Locks what was chosen into `out`: one file as it is, several or a folder with their names and their shape.
/// `tick` hears how many bytes were read, and stops the work with an error.
#[allow(clippy::too_many_arguments)]
pub(crate) fn seal(items: &[Item], folder: bool, name: &str, password: &str, key_file: Option<&Path>, cost: Cost, out: &Path, tick: &mut dyn FnMut(u64) -> NexusResult<()>) -> NexusResult<()> {
    let size = items.iter().filter_map(|i| std::fs::metadata(&i.staged_path).ok()).map(|m| m.len()).sum();
    let about = About { name: name.into(), kind: if folder { "folder" } else { "file" }.into(), size, files: items.len() };
    let tmp = out.with_extension("nxsafe-part");
    let result = (|| -> NexusResult<()> {
        let mut to = Sealer::new(BufWriter::new(File::create(&tmp)?), &about, password, key_file, cost)?;
        let mut buf = Zeroizing::new(vec![0u8; 256 * 1024]);
        // A folder is packed as a tar on its way in.
        let head = |to: &mut Sealer<BufWriter<File>>, it: &Item, f: &File| -> NexusResult<u64> {
            let m = f.metadata()?;
            let mut h = tar::Header::new_gnu();
            h.set_metadata_in_mode(&m, tar::HeaderMode::Complete);
            to.write_all(&tar_head(h, &it.relative_path, m.len())?)?;
            Ok(m.len())
        };
        for it in items {
            let mut f = File::open(&it.staged_path).map_err(|_| NexusError::NotFound(format!("{} is not there any more.", it.relative_path)))?;
            let want = if folder { Some(head(&mut to, it, &f)?) } else { None };
            let mut left = want.unwrap_or(u64::MAX);
            while left > 0 {
                let most = buf.len().min(usize::try_from(left).unwrap_or(usize::MAX));
                let n = f.read(&mut buf[..most])?;
                if n == 0 {
                    break;
                }
                to.write_all(&buf[..n])?;
                left -= n as u64;
                tick(n as u64)?;
            }
            if let Some(len) = want {
                if left > 0 {
                    return Err(invalid(&format!("{} changed while it was read. Try again.", it.relative_path)));
                }
                to.write_all(&[0u8; 512][..(512 - (len % 512) as usize) % 512])?;
            }
        }
        if folder {
            to.write_all(&[0u8; 1024])?;
        }
        to.finish()?.get_ref().sync_all()?;
        Ok(())
    })();
    match result {
        Ok(()) => Ok(std::fs::rename(&tmp, out)?),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

fn fill(r: &mut impl Read, buf: &mut [u8]) -> NexusResult<usize> {
    let mut n = 0;
    while n < buf.len() {
        let k = r.read(&mut buf[n..])?;
        if k == 0 {
            break;
        }
        n += k;
    }
    Ok(n)
}

fn read_header(inp: &mut impl Read) -> NexusResult<(Vec<u8>, Cost, bool)> {
    let mut header = vec![0u8; HEADER];
    inp.read_exact(&mut header)
        .map_err(|_| invalid("This is not a file locked by NEXUS Security."))?;
    if &header[..8] != MAGIC {
        return Err(invalid("This is not a file locked by NEXUS Security."));
    }
    let u = |a: usize| u32::from_le_bytes(header[a..a + 4].try_into().unwrap());
    let cost = Cost {
        memory_kib: u(8),
        passes: u(12),
        lanes: u(16),
    };
    // A made-up file must not make this computer spend gigabytes or minutes.
    if cost.memory_kib > 2 * 1024 * 1024 || cost.passes > 16 || cost.lanes == 0 || cost.lanes > 16 {
        return Err(invalid(
            "This file asks for an unsafe amount of work. It was not opened.",
        ));
    }
    Ok((header.clone(), cost, header[20] == 1))
}

/// Puts the locked content into the page that opens it.
fn wrap(sealed: &Path, out: &Path) -> NexusResult<()> {
    let (before, after) = OPENER
        .split_once("%DATA%")
        .ok_or_else(|| NexusError::Internal("The opener page is not complete.".into()))?;
    let tmp = out.with_extension("html-part");
    let result = (|| -> NexusResult<()> {
        let mut w = BufWriter::new(File::create(&tmp)?);
        w.write_all(before.as_bytes())?;
        let mut r = BufReader::new(File::open(sealed)?);
        // Whole groups of three bytes: the text of all parts together is one base64 text.
        let mut buf = vec![0u8; 3 << 18];
        loop {
            let n = fill(&mut r, &mut buf)?;
            w.write_all(B64.encode(&buf[..n]).as_bytes())?;
            if n < buf.len() {
                break;
            }
        }
        w.write_all(after.as_bytes())?;
        w.flush()?;
        w.get_ref().sync_all()?;
        Ok(())
    })();
    match result {
        Ok(()) => Ok(std::fs::rename(&tmp, out)?),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// The locked content of `source`: the file itself, or what lies in a page that opens anywhere.
/// The second one is a copy that goes away with the returned value.
fn content_of(source: &Path, dir: &Path) -> NexusResult<(PathBuf, Option<tempfile::TempPath>)> {
    let mut head = vec![0u8; 512];
    let n = fill(&mut File::open(source)?, &mut head)?;
    if !String::from_utf8_lossy(&head[..n]).contains(OPENER_MARK) {
        return Ok((source.to_path_buf(), None));
    }
    let broken = || invalid("This file is damaged.");
    if std::fs::metadata(source)?.len() > 2 * ANYWHERE_MOST {
        return Err(broken());
    }
    let page = std::fs::read(source)?;
    let find = |text: &[u8], what: &[u8]| text.windows(what.len()).position(|w| w == what);
    let from = find(&page, DATA_BEGINS.as_bytes()).ok_or_else(broken)? + DATA_BEGINS.len();
    let to = from
        + page[from..]
            .iter()
            .position(|b| *b == b'<')
            .ok_or_else(broken)?;
    let data = B64
        .decode(page[from..to].trim_ascii())
        .map_err(|_| broken())?;
    std::fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&data)?;
    tmp.flush()?;
    let path = tmp.into_temp_path();
    Ok((path.to_path_buf(), Some(path)))
}

/// Opens `source` into `out_file`; returns what the first record says.
fn open_sealed(
    source: &Path,
    out_file: &Path,
    password: &str,
    key_file: Option<&Path>,
) -> NexusResult<About> {
    let mut from = Opener::new(BufReader::new(File::open(source)?), password, key_file).map_err(|e| match e {
        NexusError::InvalidCredentials => invalid("Wrong password (or key file)."),
        e => e,
    })?;
    let tmp = out_file.with_extension("nxsafe-open");
    let result = (|| -> NexusResult<()> {
        let mut w = BufWriter::new(File::create(&tmp)?);
        let copied = std::io::copy(&mut from, &mut w);
        if let Some(why) = from.fault.take() {
            return Err(why);
        }
        copied?;
        w.flush()?;
        Ok(())
    })();
    match result {
        Ok(()) => {
            std::fs::rename(&tmp, out_file)?;
            Ok(from.about)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// A name that is safe as a file name on Windows, macOS and Linux.
fn clean(name: &str) -> String {
    crate::names::safe(name, 150).unwrap_or_else(|| "Locked".into())
}

fn free(dir: &Path, stem: &str, ext: Option<&str>) -> PathBuf {
    for n in 1.. {
        let name = match (n, ext) {
            (1, Some(e)) => format!("{stem}.{e}"),
            (1, None) => stem.to_string(),
            (_, Some(e)) => format!("{stem} ({n}).{e}"),
            (_, None) => format!("{stem} ({n})"),
        };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
    }
    unreachable!()
}

/// Random password of 24 letters, digits and signs: about 150 bits.
pub fn strong_password() -> String {
    const A: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@#%+=";
    let mut b = [0u8; 24];
    crate::os_rng().fill_bytes(&mut b);
    // Rejection keeps every sign equally likely.
    let mut out = String::new();
    let mut pool = b.to_vec();
    while out.len() < 24 {
        if pool.is_empty() {
            let mut more = [0u8; 24];
            crate::os_rng().fill_bytes(&mut more);
            pool.extend_from_slice(&more);
        }
        let v = pool.remove(0) as usize;
        if v < 256 - 256 % A.len() {
            out.push(A[v % A.len()] as char);
        }
    }
    out
}

#[derive(Clone)]
pub struct Security {
    settings: Arc<SettingsManager>,
    data_dir: PathBuf,
    cost: Cost,
}

impl Security {
    pub fn new(settings: Arc<SettingsManager>, data_dir: PathBuf) -> Self {
        Self {
            settings,
            data_dir,
            cost: MAX,
        }
    }

    pub(crate) fn out_dir(&self, sub: &str) -> NexusResult<PathBuf> {
        self.out_dir_in("NEXUS Security", sub)
    }

    fn out_dir_in(&self, top: &str, sub: &str) -> NexusResult<PathBuf> {
        let base = self
            .settings
            .get()
            .ok()
            .map(|s| PathBuf::from(s.conversion_output_dir))
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| self.data_dir.join("Converted"));
        let dir = if sub.is_empty() {
            base.join(top)
        } else {
            base.join(top).join(sub)
        };
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub fn lock(
        &self,
        items: &[Item],
        name: &str,
        password: &str,
        key_file: Option<&Path>,
        anywhere: bool,
    ) -> NexusResult<Value> {
        if items.is_empty() {
            return Err(invalid("Choose what to lock."));
        }
        if password.chars().count() < 8 && key_file.is_none() {
            return Err(invalid("Use a password of at least 8 characters."));
        }
        for it in items {
            if !Path::new(&it.staged_path).is_file() {
                return Err(NexusError::NotFound(format!(
                    "{} is not there any more.",
                    it.relative_path
                )));
            }
        }
        let folder = items.len() > 1 || items[0].relative_path.contains(['/', '\\']);
        let dir = self.out_dir("Locked")?;
        let stem = clean(if name.trim().is_empty() {
            &items[0].relative_path
        } else {
            name
        });
        let stem = stem.rsplit(['/', '\\']).next().unwrap_or(&stem).to_string();
        let size: u64 = items
            .iter()
            .filter_map(|i| std::fs::metadata(&i.staged_path).ok())
            .map(|m| m.len())
            .sum();
        if anywhere && size > ANYWHERE_MOST {
            return Err(invalid(
                "This is too large for a browser. Lock it so that NEXUS opens it.",
            ));
        }
        let cost = if anywhere && self.cost.memory_kib == MAX.memory_kib {
            ANYWHERE
        } else {
            self.cost
        };
        let target = free(&dir, &stem, Some(if anywhere { "html" } else { EXT }));
        let out = if anywhere {
            dir.join(format!(".{}.{EXT}", uuid::Uuid::new_v4()))
        } else {
            target.clone()
        };
        // The names and the shape of a folder are locked too.
        let name = if folder {
            stem.clone()
        } else {
            clean(&Path::new(&items[0].relative_path).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| stem.clone()))
        };
        seal(items, folder, &name, password, key_file, cost, &out, &mut |_| Ok(()))?;
        if anywhere {
            let wrapped = wrap(&out, &target);
            let _ = std::fs::remove_file(&out);
            wrapped?;
        }
        let out = target;
        let bytes = std::fs::metadata(&out)?.len();
        Ok(
            json!({"path": out.to_string_lossy(), "name": out.file_name().map(|n| n.to_string_lossy()), "size": bytes, "files": items.len(), "folder": folder, "anywhere": anywhere}),
        )
    }

    pub fn unlock(
        &self,
        source: &Path,
        password: &str,
        key_file: Option<&Path>,
    ) -> NexusResult<Value> {
        let (source, _copy) = content_of(source, &self.data_dir.join("staged_uploads"))?;
        let source = source.as_path();
        let dir = self.out_dir("Unlocked")?;
        let tmp = dir.join(format!(".{}.open", uuid::Uuid::new_v4()));
        let about = open_sealed(source, &tmp, password, key_file)?;
        let result = (|| -> NexusResult<PathBuf> {
            if about.kind == "folder" {
                let target = free(&dir, &clean(&about.name), None);
                std::fs::create_dir_all(&target)?;
                let mut a = tar::Archive::new(BufReader::new(File::open(&tmp)?));
                for entry in a.entries()? {
                    let mut e = entry?;
                    // `unpack_in` refuses any path that would leave the folder.
                    e.unpack_in(&target)?;
                }
                Ok(target)
            } else {
                let name = clean(&about.name);
                let (stem, ext) = match name.rsplit_once('.') {
                    Some((s, e)) if !s.is_empty() => (s.to_string(), Some(e.to_string())),
                    _ => (name.clone(), None),
                };
                let target = free(&dir, &stem, ext.as_deref());
                std::fs::rename(&tmp, &target)?;
                Ok(target)
            }
        })();
        let _ = std::fs::remove_file(&tmp);
        let target = result?;
        Ok(
            json!({"path": target.to_string_lossy(), "name": about.name, "kind": about.kind, "size": about.size, "files": about.files}),
        )
    }

    /// Where the Image Editor keeps what it makes.
    pub fn pictures_dir(&self) -> NexusResult<PathBuf> {
        self.out_dir_in("NEXUS ImgWorkshop", "")
    }

    /// Keeps a hidden (redacted) picture or PDF made in the page.
    pub fn keep(&self, staged: &Path, name: &str, place: &str) -> NexusResult<Value> {
        if !staged.is_file() {
            return Err(NexusError::NotFound(
                "The edited file is not there any more.".into(),
            ));
        }
        // Poster Studio and the background remover keep theirs apart.
        let dir = if place == "imgworkshop" {
            self.pictures_dir()?
        } else {
            self.out_dir("Hidden")?
        };
        let name = clean(name);
        let (stem, ext) = name
            .rsplit_once('.')
            .map(|(s, e)| (s.to_string(), e.to_string()))
            .unwrap_or((name.clone(), "png".into()));
        let out = free(&dir, &stem, Some(&ext));
        std::fs::copy(staged, &out)?;
        Ok(
            json!({"path": out.to_string_lossy(), "name": out.file_name().map(|n| n.to_string_lossy()), "size": std::fs::metadata(&out)?.len()}),
        )
    }

    pub fn inspect(&self, source: &Path) -> NexusResult<Value> {
        let (source, copy) = content_of(source, &self.data_dir.join("staged_uploads"))?;
        let mut r = BufReader::new(File::open(source)?);
        let (_, cost, key) = read_header(&mut r)?;
        Ok(
            json!({"locked": true, "key_file": key, "memory_mib": cost.memory_kib / 1024, "passes": cost.passes, "anywhere": copy.is_some()}),
        )
    }

    pub async fn handle(&self, cmd: &str, args: &Value) -> NexusResult<Value> {
        let s = self.clone();
        let args = args.clone();
        let cmd = cmd.to_string();
        let path = |k: &str| {
            args[k]
                .as_str()
                .filter(|p| !p.is_empty())
                .map(PathBuf::from)
        };
        let password = Zeroizing::new(args["password"].as_str().unwrap_or("").to_string());
        let key_file = path("key_file");
        match cmd.as_str() {
            "security_password" => Ok(json!({"password": strong_password()})),
            "security_lock" => {
                let items: Vec<Item> = serde_json::from_value(args["items"].clone())
                    .map_err(|_| invalid("Choose what to lock."))?;
                let name = args["name"].as_str().unwrap_or("").to_string();
                let anywhere = args["anywhere"].as_bool().unwrap_or(false);
                tokio::task::spawn_blocking(move || {
                    s.lock(&items, &name, &password, key_file.as_deref(), anywhere)
                })
                .await
                .map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "security_unlock" => {
                let src = path("staged_path").ok_or_else(|| invalid("Choose a locked file."))?;
                tokio::task::spawn_blocking(move || s.unlock(&src, &password, key_file.as_deref()))
                    .await
                    .map_err(|e| NexusError::Internal(e.to_string()))?
            }
            "security_inspect" => {
                s.inspect(&path("staged_path").ok_or_else(|| invalid("Choose a file."))?)
            }
            "security_keep" => s.keep(
                &path("staged_path").ok_or_else(|| invalid("Nothing to keep."))?,
                args["name"].as_str().unwrap_or("Hidden.png"),
                args["place"].as_str().unwrap_or(""),
            ),
            _ => Err(NexusError::NotFound(format!("Unknown command {cmd}"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const LIGHT: Cost = Cost {
        memory_kib: 1024,
        passes: 1,
        lanes: 1,
    };

    fn sec(dir: &Path) -> Security {
        let db = crate::db::Database::open(&dir.join("t.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db, dir.to_path_buf()));
        let mut s = Security::new(settings, dir.to_path_buf());
        s.cost = LIGHT;
        let mut cfg = s.settings.get().unwrap();
        cfg.conversion_output_dir = dir.join("out").to_string_lossy().into_owned();
        let _ = s.settings.save(&cfg);
        s
    }

    #[test]
    fn a_folder_of_every_size_and_name_comes_back_the_same() {
        let d = tempfile::tempdir().unwrap();
        let s = sec(d.path());
        let long = format!("{}/{}.txt", "una cartella con un nome lungo".repeat(4), "è un nome davvero molto lungo, più di cento lettere in tutto ".repeat(3));
        // Empty, one block, one byte more, a whole part, a part and a bit.
        let mut items = Vec::new();
        for (i, (name, len)) in [("vuoto.txt", 0usize), ("blocco.bin", 512), ("quasi.bin", 513), (long.as_str(), 77), ("sotto/parte.bin", PART), ("sotto/altra/più.bin", PART * 2 + 9)].into_iter().enumerate() {
            let p = d.path().join(format!("in{i}"));
            std::fs::write(&p, (0..len).map(|k| (k * 7 + i) as u8).collect::<Vec<u8>>()).unwrap();
            items.push(Item { staged_path: p.to_string_lossy().into_owned(), relative_path: name.into() });
        }
        for anywhere in [false, true] {
            let r = s.lock(&items, "Cartella", "una password", None, anywhere).unwrap();
            let back = s.unlock(Path::new(r["path"].as_str().unwrap()), "una password", None).unwrap();
            assert_eq!((back["kind"].as_str(), back["files"].as_u64()), (Some("folder"), Some(6)));
            for it in &items {
                let there = std::fs::read(Path::new(back["path"].as_str().unwrap()).join(&it.relative_path)).unwrap();
                assert!(there == std::fs::read(&it.staged_path).unwrap(), "{}", it.relative_path);
            }
        }
        // Nothing readable is left beside it.
        let left: Vec<String> = std::fs::read_dir(d.path().join("out/NEXUS Security/Locked")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left.len(), 2, "{left:?}");
        // Stopped in the middle: nothing stays.
        let out = d.path().join("stopped.nxsafe");
        let mut n = 0;
        let e = seal(&items, true, "x", "una password", None, LIGHT, &out, &mut |k| { n += k; if n > PART as u64 { Err(NexusError::Cancelled) } else { Ok(()) } });
        assert!(matches!(e, Err(NexusError::Cancelled)) && !out.exists() && !d.path().join("stopped.nxsafe-part").exists());
    }

    #[test]
    fn a_file_comes_back_only_with_its_password_and_untouched() {
        let d = tempfile::tempdir().unwrap();
        let s = sec(d.path());
        let src = d.path().join("Bank statement.pdf");
        // Bigger than two parts, not a multiple of one: every border is crossed.
        let data: Vec<u8> = (0..(2 * PART + 12345))
            .map(|i| (i * 31 % 251) as u8)
            .collect();
        std::fs::write(&src, &data).unwrap();
        let r = s
            .lock(
                &[Item {
                    staged_path: src.to_string_lossy().into(),
                    relative_path: "Bank statement.pdf".into(),
                }],
                "",
                "correct horse battery",
                None,
                false,
            )
            .unwrap();
        let locked = PathBuf::from(r["path"].as_str().unwrap());
        assert!(locked.extension().unwrap() == EXT);
        let raw = std::fs::read(&locked).unwrap();
        assert!(
            !raw.windows(14).any(|w| w == b"Bank statement"),
            "the name is not readable"
        );
        assert!(
            !raw.windows(64).any(|w| w == &data[1000..1064]),
            "the content is not readable"
        );
        assert!(
            s.unlock(&locked, "wrong password", None)
                .unwrap_err()
                .to_string()
                .contains("Wrong password")
        );
        let o = s.unlock(&locked, "correct horse battery", None).unwrap();
        assert_eq!(o["name"], "Bank statement.pdf");
        assert_eq!(std::fs::read(o["path"].as_str().unwrap()).unwrap(), data);
        // One changed byte, one part cut off, or something added: never opened.
        let mut bad = raw.clone();
        let mid = bad.len() / 2;
        bad[mid] ^= 1;
        let p = d.path().join("bad.nxsafe");
        std::fs::write(&p, &bad).unwrap();
        assert!(s.unlock(&p, "correct horse battery", None).is_err());
        std::fs::write(&p, &raw[..raw.len() - PART / 2]).unwrap();
        assert!(s.unlock(&p, "correct horse battery", None).is_err());
        let mut more = raw.clone();
        more.push(0);
        std::fs::write(&p, &more).unwrap();
        assert!(s.unlock(&p, "correct horse battery", None).is_err());
        assert!(
            s.lock(
                &[Item {
                    staged_path: src.to_string_lossy().into(),
                    relative_path: "x".into()
                }],
                "",
                "short",
                None,
                false
            )
            .is_err()
        );
    }

    #[test]
    fn a_folder_with_a_key_file_and_empty_files() {
        let d = tempfile::tempdir().unwrap();
        let s = sec(d.path());
        let a = d.path().join("a.txt");
        let b = d.path().join("b.jpg");
        let empty = d.path().join("empty");
        std::fs::write(&a, b"segreto").unwrap();
        std::fs::write(&b, vec![7u8; 5000]).unwrap();
        std::fs::write(&empty, b"").unwrap();
        let key = d.path().join("key.png");
        std::fs::write(&key, b"any file can be a key").unwrap();
        let items = vec![
            Item {
                staged_path: a.to_string_lossy().into(),
                relative_path: "Docs/a.txt".into(),
            },
            Item {
                staged_path: b.to_string_lossy().into(),
                relative_path: "Docs/photos/b.jpg".into(),
            },
            Item {
                staged_path: empty.to_string_lossy().into(),
                relative_path: "Docs/../../escape".into(),
            },
        ];
        let r = s.lock(&items, "Docs", "pw", Some(&key), false).unwrap();
        let locked = PathBuf::from(r["path"].as_str().unwrap());
        assert!(
            s.unlock(&locked, "pw", None)
                .unwrap_err()
                .to_string()
                .contains("key file")
        );
        let other = d.path().join("other");
        std::fs::write(&other, b"not the key").unwrap();
        assert!(s.unlock(&locked, "pw", Some(&other)).is_err());
        let o = s.unlock(&locked, "pw", Some(&key)).unwrap();
        let root = PathBuf::from(o["path"].as_str().unwrap());
        assert_eq!(std::fs::read(root.join("Docs/a.txt")).unwrap(), b"segreto");
        assert_eq!(
            std::fs::read(root.join("Docs/photos/b.jpg")).unwrap().len(),
            5000
        );
        assert!(root.join("Docs/escape").is_file(), "'..' stays inside");
        assert_eq!(o["files"], 3);
        let p = strong_password();
        assert_eq!(p.len(), 24);
        assert_ne!(p, strong_password());
    }

    #[test]
    fn the_page_that_opens_anywhere_holds_the_same_locked_content() {
        let d = tempfile::tempdir().unwrap();
        let s = sec(d.path());
        let src = d.path().join("diary.txt");
        let data = "caro diario ".repeat(90_000);
        std::fs::write(&src, &data).unwrap();
        let item = || {
            vec![Item {
                staged_path: src.to_string_lossy().into(),
                relative_path: "diary.txt".into(),
            }]
        };
        let r = s
            .lock(&item(), "", "correct horse battery", None, true)
            .unwrap();
        let page = PathBuf::from(r["path"].as_str().unwrap());
        assert_eq!(page.extension().unwrap(), "html");
        let text = std::fs::read_to_string(&page).unwrap();
        assert!(text.contains("default-src 'none'"), "it can send nothing");
        assert!(!text.contains("caro diario") && !text.contains(&B64.encode("caro diario ")));
        assert_eq!(s.inspect(&page).unwrap()["anywhere"], true);
        assert!(s.unlock(&page, "wrong password", None).is_err());
        let o = s.unlock(&page, "correct horse battery", None).unwrap();
        assert_eq!(
            std::fs::read_to_string(o["path"].as_str().unwrap()).unwrap(),
            data
        );
        // Nothing half done stays behind.
        let left = std::fs::read_dir(page.parent().unwrap()).unwrap().count();
        assert_eq!(left, 1);
        let at = text.find(DATA_BEGINS).unwrap() + DATA_BEGINS.len() + 900_000;
        let mut bad = text.into_bytes();
        bad[at] = if bad[at] == b'A' { b'B' } else { b'A' };
        std::fs::write(&page, bad).unwrap();
        assert!(s.unlock(&page, "correct horse battery", None).is_err());
        assert!(s.lock(&item(), "", "short", None, true).is_err());
    }
}
