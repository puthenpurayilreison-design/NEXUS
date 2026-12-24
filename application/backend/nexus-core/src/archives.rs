//! r43 - archives for the converter: ZIP, TAR and 7Z, unpacked safely and
//! repacked without reading whole files into memory.

use crate::error::{NexusError, NexusResult};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;
use zip::write::SimpleFileOptions;

fn bad(e: impl std::fmt::Display) -> NexusError {
    NexusError::Conversion(e.to_string())
}

fn ruined(kind: &str) -> NexusError {
    NexusError::Conversion(format!("This {kind} is damaged and cannot be opened."))
}

/// Counts bytes for the progress bar and notices a cancelled job.
pub struct Meter<'a> {
    pub total: u64,
    pub done: u64,
    pub report: &'a mut dyn FnMut(f64),
    pub cancelled: &'a dyn Fn() -> bool,
}

impl Meter<'_> {
    /// So much was done elsewhere.
    pub fn add(&mut self, n: u64) {
        self.done += n;
        if self.total > 0 {
            (self.report)((self.done as f64 / self.total as f64 * 100.0).min(99.9));
        }
    }
    pub fn copy(&mut self, from: &mut dyn Read, to: &mut dyn Write) -> NexusResult<u64> {
        let mut buf = vec![0u8; 256 * 1024];
        let mut n_all = 0;
        loop {
            if (self.cancelled)() {
                return Err(NexusError::Cancelled);
            }
            let n = from.read(&mut buf).map_err(|e| {
                use std::io::ErrorKind as K;
                match e.kind() {
                    K::InvalidData | K::InvalidInput | K::UnexpectedEof | K::Other => {
                        NexusError::Conversion(
                            "This archive is damaged: a file in it cannot be read.".into(),
                        )
                    }
                    _ => e.into(),
                }
            })?;
            if n == 0 {
                return Ok(n_all);
            }
            to.write_all(&buf[..n])?;
            n_all += n as u64;
            self.done += n as u64;
            if self.total > 0 {
                (self.report)((self.done as f64 / self.total as f64 * 100.0).min(99.9));
            }
        }
    }
}

/// An address inside the target folder, whatever the archive claims.
fn inside(base: &Path, name: &Path) -> NexusResult<PathBuf> {
    let mut out = PathBuf::from(base);
    for c in name.components() {
        match c {
            Component::Normal(p) => out.push(p),
            Component::CurDir | Component::RootDir => {}
            _ => {
                return Err(NexusError::Conversion(
                    "This archive tries to write outside its own folder. It was not opened.".into(),
                ));
            }
        }
    }
    Ok(out)
}

fn set_time(path: &Path, t: Option<SystemTime>) {
    if let (Some(t), Ok(f)) = (t, File::options().write(true).open(path)) {
        let _ = f.set_modified(t);
    }
}

pub(crate) fn zip_time(d: zip::DateTime) -> Option<SystemTime> {
    use chrono::TimeZone;
    chrono::Local
        .with_ymd_and_hms(
            d.year() as i32,
            d.month() as u32,
            d.day() as u32,
            d.hour() as u32,
            d.minute() as u32,
            d.second() as u32,
        )
        .single()
        .map(SystemTime::from)
}

pub fn zip_options(path: &Path) -> SimpleFileOptions {
    let mut o = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let Ok(m) = std::fs::metadata(path) else {
        return o;
    };
    // Without this flag a file over 4 GB stops the whole archive at the end.
    o = o.large_file(m.len() >= 0xFFFF_0000);
    if let Ok(t) = m.modified() {
        use chrono::{Datelike, Timelike};
        let l: chrono::DateTime<chrono::Local> = t.into();
        if let Ok(d) = zip::DateTime::from_date_and_time(
            l.year().clamp(1980, 2107) as u16,
            l.month() as u8,
            l.day() as u8,
            l.hour() as u8,
            l.minute() as u8,
            l.second().min(59) as u8,
        ) {
            o = o.last_modified_time(d);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        o = o.unix_permissions(m.permissions().mode() & 0o777);
    }
    o
}

/// Unpacks into an empty folder. The answer is how many links were left out:
/// a link can point at any file of this computer, and packing it again would
/// put that file into the new archive.
pub fn unpack(src: &Path, format: &str, to: &Path, m: &mut Meter) -> NexusResult<usize> {
    let mut links = 0;
    match format {
        "zip" => {
            let mut z = zip::ZipArchive::new(BufReader::new(File::open(src)?))
                .map_err(|_| ruined("ZIP"))?;
            let size = (0..z.len())
                .filter_map(|i| z.by_index_raw(i).ok().map(|f| f.size()))
                .fold(0u64, u64::saturating_add);
            // A few kilobytes can unpack into more than the disk holds.
            crate::disk::room_for(to, size)?;
            m.total = size.saturating_mul(2);
            for i in 0..z.len() {
                let mut e = z.by_index(i).map_err(|e| match e {
                    zip::result::ZipError::UnsupportedArchive(t) if t.contains("assword") => {
                        NexusError::Conversion("This ZIP is protected with a password.".into())
                    }
                    e => bad(e),
                })?;
                if e.unix_mode().is_some_and(|x| x & 0o170000 == 0o120000) {
                    links += 1;
                    continue;
                }
                let name = e.enclosed_name().ok_or_else(|| {
                    NexusError::Conversion(
                        "This archive tries to write outside its own folder. It was not opened."
                            .into(),
                    )
                })?;
                let out = inside(to, &name)?;
                if e.is_dir() {
                    std::fs::create_dir_all(&out)?;
                    continue;
                }
                if let Some(p) = out.parent() {
                    std::fs::create_dir_all(p)?;
                }
                let time = e.last_modified().and_then(zip_time);
                let mut f = BufWriter::new(File::create(&out)?);
                m.copy(&mut e, &mut f)?;
                f.flush()?;
                drop(f);
                set_time(&out, time);
            }
        }
        "tar" => {
            m.total = 2 * std::fs::metadata(src)?.len();
            let mut ar = tar::Archive::new(BufReader::new(File::open(src)?));
            for e in ar.entries()? {
                let mut e = e?;
                let kind = e.header().entry_type();
                let out = inside(to, &e.path()?.into_owned())?;
                if kind.is_dir() {
                    std::fs::create_dir_all(&out)?;
                } else if kind.is_file() {
                    if let Some(p) = out.parent() {
                        std::fs::create_dir_all(p)?;
                    }
                    let time = e
                        .header()
                        .mtime()
                        .ok()
                        .map(|s| SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(s));
                    let mut f = BufWriter::new(File::create(&out)?);
                    m.copy(&mut e, &mut f)?;
                    f.flush()?;
                    drop(f);
                    set_time(&out, time);
                } else if kind.is_symlink() || kind.is_hard_link() {
                    links += 1;
                }
            }
        }
        "7z" => {
            let cancelled = m.cancelled;
            // The first error of ours: the library passes on only its own.
            let mut why: Option<NexusError> = None;
            sevenz_rust2::decompress_file_with_extract_fn(src, to, |entry, reader, _| {
                let stop = || sevenz_rust2::Error::from(std::io::Error::other("stopped"));
                if let Err(e) = crate::disk::room_for(to, entry.size()) {
                    why = Some(e);
                    return Err(stop());
                }
                let out = match inside(to, Path::new(entry.name())) {
                    Ok(p) => p,
                    Err(e) => {
                        why = Some(e);
                        return Err(stop());
                    }
                };
                if entry.is_directory() {
                    std::fs::create_dir_all(&out)?;
                    return Ok(true);
                }
                if let Some(p) = out.parent() {
                    std::fs::create_dir_all(p)?;
                }
                let mut f = BufWriter::new(File::create(&out)?);
                if let Err(e) = m.copy(reader, &mut f) {
                    if !matches!(e, NexusError::Conversion(_)) {
                        why = Some(e);
                    }
                    return Err(stop());
                }
                f.flush()?;
                drop(f);
                if entry.has_last_modified_date {
                    set_time(&out, Some(entry.last_modified_date().into()));
                }
                Ok(true)
            })
            .map_err(|e| {
                use sevenz_rust2::Error as E;
                if cancelled() {
                    return NexusError::Cancelled;
                }
                why.take().unwrap_or_else(|| match e {
                    E::PasswordRequired | E::MaybeBadPassword(_) => {
                        NexusError::Conversion("This 7Z is protected with a password.".into())
                    }
                    _ => ruined("7Z"),
                })
            })?;
        }
        other => {
            return Err(NexusError::Conversion(format!(
                "Unsupported archive: {other}"
            )));
        }
    }
    Ok(links)
}

/// Every file and every empty folder, folders first, in a stable order.
pub fn list(base: &Path, cur: &Path, out: &mut Vec<(PathBuf, PathBuf, bool)>) -> NexusResult<()> {
    let mut entries: Vec<_> = std::fs::read_dir(cur)?.collect::<Result<_, _>>()?;
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let path = e.path();
        let kind = e.file_type()?;
        let rel = path.strip_prefix(base).map_err(bad)?.to_path_buf();
        if kind.is_dir() {
            out.push((path.clone(), rel, true));
            list(base, &path, out)?;
        } else if kind.is_file() {
            out.push((path, rel, false));
        }
    }
    Ok(())
}

fn pack(
    files: &[(PathBuf, PathBuf, bool)],
    folder: &Path,
    format: &str,
    dst: &Path,
    m: &mut Meter,
) -> NexusResult<()> {
    // A folder has a size of its own on disk that never passes through here.
    let size: u64 = files
        .iter()
        .filter(|f| !f.2)
        .filter_map(|f| std::fs::metadata(&f.0).ok())
        .map(|x| x.len())
        .sum();
    // The second half of the bar belongs to this step.
    if m.done > 0 {
        m.total = m.done + size;
    } else {
        m.total = size;
    }
    let name = |p: &Path| p.to_string_lossy().replace('\\', "/");
    match format {
        "zip" => {
            let mut z = zip::ZipWriter::new(BufWriter::new(File::create(dst)?));
            for (full, rel, dir) in files {
                if *dir {
                    z.add_directory(format!("{}/", name(rel)), zip_options(full))
                        .map_err(bad)?;
                } else {
                    z.start_file(name(rel), zip_options(full)).map_err(bad)?;
                    m.copy(&mut BufReader::new(File::open(full)?), &mut z)?;
                }
            }
            z.finish().map_err(bad)?.flush()?;
        }
        "tar" => {
            let mut t = tar::Builder::new(BufWriter::new(File::create(dst)?));
            for (full, rel, dir) in files {
                if (m.cancelled)() {
                    return Err(NexusError::Cancelled);
                }
                if *dir {
                    t.append_dir(rel, full)?;
                } else {
                    t.append_path_with_name(full, rel)?;
                    m.done += std::fs::metadata(full).map(|x| x.len()).unwrap_or(0);
                    if m.total > 0 {
                        (m.report)((m.done as f64 / m.total as f64 * 100.0).min(99.9));
                    }
                }
            }
            t.into_inner()?.flush()?;
        }
        "7z" => sevenz_rust2::compress_to_path(folder, dst)
            .map_err(|e| NexusError::Conversion(format!("The 7Z could not be written: {e}")))?,
        other => {
            return Err(NexusError::Conversion(format!(
                "Unsupported archive: {other}"
            )));
        }
    }
    Ok(())
}

/// Archive to archive, or one plain file into an archive.
pub fn convert(
    src: &Path,
    from: &str,
    to: &str,
    dst: &Path,
    m: &mut Meter,
) -> NexusResult<Option<String>> {
    if !matches!(from, "zip" | "tar" | "7z") {
        let name = src
            .file_name()
            .ok_or_else(|| NexusError::Validation("This file has no name.".into()))?;
        // Straight from where it is: no second copy of a large film on disk.
        pack(
            &[(src.to_path_buf(), PathBuf::from(name), false)],
            src,
            to,
            dst,
            m,
        )?;
        return Ok(None);
    }
    let room = tempfile::Builder::new().prefix("nexus_arc_").tempdir()?;
    let links = unpack(src, from, room.path(), m)?;
    let mut files = Vec::new();
    list(room.path(), room.path(), &mut files)?;
    pack(&files, room.path(), to, dst, m)?;
    Ok((links > 0).then(|| {
        format!(
            "{links} link{} to other files {} left out.",
            if links == 1 { "" } else { "s" },
            if links == 1 { "was" } else { "were" }
        )
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(src: &Path, from: &str, to: &str, dst: &Path) -> NexusResult<(Option<String>, f64)> {
        let mut top = 0.0f64;
        let mut rep = |p: f64| top = top.max(p);
        let mut m = Meter {
            total: 0,
            done: 0,
            report: &mut rep,
            cancelled: &|| false,
        };
        let r = convert(src, from, to, dst, &mut m)?;
        Ok((r, top))
    }

    #[test]
    fn a_ruined_archive_says_so_in_words() {
        let d = tempfile::tempdir().unwrap();
        let from = d.path().join("in.txt");
        std::fs::write(&from, b"parole ".repeat(4000)).unwrap();
        let out = d.path().join("out.tar");
        for kind in ["zip", "7z"] {
            let good = d.path().join(format!("a.{kind}"));
            pack(
                &[(from.clone(), "in.txt".into(), false)],
                d.path(),
                kind,
                &good,
                &mut Meter {
                    total: 0,
                    done: 0,
                    report: &mut |_| {},
                    cancelled: &|| false,
                },
            )
            .unwrap();
            assert!(run(&good, kind, "tar", &out).is_ok());
            let whole = std::fs::read(&good).unwrap();
            // Cut in the middle, and with one byte changed inside.
            let mut bent = whole.clone();
            bent[60] ^= 0x55;
            for b in [whole[..whole.len() / 2].to_vec(), bent, b"ciao".to_vec()] {
                std::fs::write(&good, b).unwrap();
                let said = run(&good, kind, "tar", &out).unwrap_err().to_string();
                assert!(said.contains("is damaged"), "{kind}: {said}");
                assert!(!said.contains("EOCD") && !said.contains('"'), "{said}");
            }
        }
    }

    #[test]
    fn archives_keep_folders_names_and_dates() {
        let d = tempfile::tempdir().unwrap();
        let box_ = d.path().join("in");
        std::fs::create_dir_all(box_.join("vuota")).unwrap();
        std::fs::create_dir_all(box_.join("città")).unwrap();
        std::fs::write(box_.join("città/già.txt"), b"ciao").unwrap();
        let old = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
        set_time(&box_.join("città/già.txt"), Some(old));
        let mut files = Vec::new();
        list(&box_, &box_, &mut files).unwrap();
        let tar = d.path().join("a.tar");
        pack(
            &files,
            &box_,
            "tar",
            &tar,
            &mut Meter {
                total: 0,
                done: 0,
                report: &mut |_| {},
                cancelled: &|| false,
            },
        )
        .unwrap();
        let zip = d.path().join("a.zip");
        let (note, top) = run(&tar, "tar", "zip", &zip).unwrap();
        assert_eq!(note, None);
        assert!(top > 50.0, "{top}");
        let seven = d.path().join("a.7z");
        run(&zip, "zip", "7z", &seven).unwrap();
        let back = d.path().join("b.zip");
        run(&seven, "7z", "zip", &back).unwrap();
        let mut z = zip::ZipArchive::new(File::open(&back).unwrap()).unwrap();
        let names: Vec<String> = (0..z.len())
            .map(|i| z.by_index(i).unwrap().name().unwrap().to_string())
            .collect();
        assert!(names.contains(&"città/già.txt".to_string()), "{names:?}");
        let mut z = zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
        assert!(z.by_name("vuota/").is_ok(), "empty folders stay");
        let t = zip_time(z.by_name("città/già.txt").unwrap().last_modified().unwrap()).unwrap();
        assert!(
            t.duration_since(old)
                .map(|x| x.as_secs())
                .unwrap_or_else(|e| e.duration().as_secs())
                <= 2
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_link_never_smuggles_a_file_out() {
        let d = tempfile::tempdir().unwrap();
        let secret = d.path().join("secret.txt");
        std::fs::write(&secret, b"PASSWORD").unwrap();
        let tar = d.path().join("evil.tar");
        let mut b = tar::Builder::new(File::create(&tar).unwrap());
        let mut h = tar::Header::new_gnu();
        h.set_entry_type(tar::EntryType::Symlink);
        h.set_size(0);
        b.append_link(&mut h, "photo.jpg", &secret).unwrap();
        let mut h = tar::Header::new_gnu();
        h.set_size(2);
        h.set_mode(0o644);
        b.append_data(&mut h, "ok.txt", &b"ok"[..]).unwrap();
        b.finish().unwrap();
        drop(b);
        let zip = d.path().join("out.zip");
        let (note, _) = run(&tar, "tar", "zip", &zip).unwrap();
        assert!(note.unwrap().starts_with("1 link"));
        let z = zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
        assert_eq!(z.len(), 1);
    }

    #[test]
    fn a_cancelled_job_stops_in_the_middle() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("a.bin");
        std::fs::write(&f, vec![7u8; 4_000_000]).unwrap();
        let seen = std::cell::Cell::new(0);
        let mut m = Meter {
            total: 0,
            done: 0,
            report: &mut |_| {},
            cancelled: &|| {
                seen.set(seen.get() + 1);
                seen.get() > 3
            },
        };
        let r = convert(&f, "bin", "zip", &d.path().join("a.zip"), &mut m);
        assert!(matches!(r, Err(NexusError::Cancelled)));
    }
}
