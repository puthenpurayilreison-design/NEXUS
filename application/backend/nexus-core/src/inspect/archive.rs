//! Archives: what is in them, without unpacking anything. And what they say about the computer they come from.

use super::found::{Found, Group, Sort, When, bytes_text, key_date};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

/// Files that systems leave behind and nobody means to send.
pub fn left_behind(name: &str) -> bool {
    let last = name.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or(name);
    name.starts_with("__MACOSX/") || matches!(last, ".DS_Store" | "Thumbs.db" | "ehthumbs.db" | "desktop.ini" | ".Spotlight-V100" | ".Trashes") || last.starts_with("._")
}
/// A name that would leave the folder it is unpacked into.
fn escapes(name: &str) -> bool {
    name.starts_with(['/', '\\']) || name.split(['/', '\\']).any(|p| p == "..") || name.as_bytes().get(1) == Some(&b':')
}

struct Row {
    name: String,
    size: u64,
    packed: u64,
    folder: bool,
    time: Option<String>,
}

fn tell(list: &[Row], whole: usize, found: &mut Found) {
    let files: Vec<&Row> = list.iter().filter(|r| !r.folder).collect();
    found.add("archive.files", Group::Archive, "Files in it", "entries", format!("{}{}", files.len(), if whole > list.len() { format!(" of the first {}", list.len()) } else { String::new() }), None);
    let (size, packed): (u64, u64) = files.iter().fold((0, 0), |a, r| (a.0.saturating_add(r.size), a.1.saturating_add(r.packed)));
    found.add("archive.size", Group::Archive, "Size when unpacked", "uncompressed", bytes_text(size), None);
    // A few kilobytes that become terabytes are made to fill a disk.
    if packed > 0 && size / packed.max(1) > 200 && size > 1 << 30 {
        found.note("warn", format!("Unpacked, this archive would be {}: hundreds of times what it is now. It can be made to fill a disk.", bytes_text(size)));
    }
    let bad = files.iter().filter(|r| escapes(&r.name)).count();
    if bad > 0 {
        found.add("archive.escape", Group::Privacy, "Names that leave the folder", "path traversal", bad.to_string(), Some(Sort::Hidden));
        found.note("warn", "Some names in this archive would write outside the folder it is unpacked into. That is a trick: do not unpack it with an old program.");
    }
    let left: Vec<&str> = files.iter().filter(|r| left_behind(&r.name)).map(|r| r.name.as_str()).collect();
    if !left.is_empty() {
        found.say("archive.left", Group::Privacy, "Files left behind by the system", "hidden files", left.iter().take(12).copied().collect::<Vec<_>>().join(", "), Some(format!("{} in all. They can hold names of folders and small pictures", left.len())), Some(Sort::Hidden));
    }
    let programs = files.iter().filter(|r| matches!(r.name.rsplit('.').next().map(str::to_ascii_lowercase).as_deref(), Some("exe" | "scr" | "bat" | "cmd" | "ps1" | "vbs" | "msi" | "jar" | "lnk" | "hta"))).count();
    if programs > 0 {
        found.add("archive.programs", Group::Archive, "Programs in it", "exe, bat, lnk…", programs.to_string(), None);
    }
    let mut times: Vec<&String> = files.iter().filter_map(|r| r.time.as_ref()).collect();
    times.sort();
    if let (Some(a), Some(b)) = (times.first(), times.last()) {
        found.add("archive.times", Group::Archive, "Dates of the files in it", "entries", if a == b { a.replace('T', " ") } else { format!("from {} to {}", a.replace('T', " "), b.replace('T', " ")) }, Some(Sort::Time));
        if let Some(d) = key_date(When::Modified, b, "newest file in it") {
            found.date(d);
        }
    }
    found.add("archive.names", Group::Archive, "First names in it", "entries", files.iter().take(30).map(|r| format!("{} ({})", r.name, bytes_text(r.size))).collect::<Vec<_>>().join("\n"), None);
}

fn zip(path: &Path, found: &mut Found) {
    let Ok(mut z) = File::open(path).map_err(zip::result::ZipError::from).and_then(|f| zip::ZipArchive::new(BufReader::new(f))) else {
        found.note("warn", "This archive is damaged: its list of files cannot be read.");
        return;
    };
    let note = crate::documents::decode(z.comment());
    found.add("zip.comment", Group::Privacy, "Comment", "ZIP comment", note, Some(Sort::Comment));
    let whole = z.len();
    let (mut list, mut locked, mut extra, mut words) = (vec![], 0usize, false, 0usize);
    for i in 0..whole.min(20_000) {
        let Ok(e) = z.by_index_raw(i) else { continue };
        locked += usize::from(e.encrypted());
        // Numbers of a user, times to the second: more than the name and the date.
        extra |= e.extra_data().is_some_and(|x| x.windows(2).step_by(1).any(|w| w == b"UT" || w == b"ux"));
        words += usize::from(!e.comment().is_empty());
        list.push(Row {
            name: e.name().map(|n| n.into_owned()).unwrap_or_default(),
            size: e.size(),
            packed: e.compressed_size(),
            folder: e.is_dir(),
            time: e.last_modified().filter(|d| d.year() > 1980 || d.month() > 1).map(|d| format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}", d.year(), d.month(), d.day(), d.hour(), d.minute(), d.second())),
        });
    }
    tell(&list, whole, found);
    if locked > 0 {
        found.say("zip.locked", Group::Archive, "Protected with a password", "ZIP encryption", format!("{locked} files"), Some("Their names can be read without the password".into()), None);
    }
    if extra {
        found.add("zip.extra", Group::Privacy, "Number of the user and exact times", "ZIP extra fields", "Written by the program that made it", Some(Sort::Identifier));
    }
    if words > 0 {
        found.add("zip.words", Group::Privacy, "Comments of single files", "ZIP entry comments", words.to_string(), Some(Sort::Comment));
    }
}

fn tar(r: impl Read, found: &mut Found) {
    let mut a = tar::Archive::new(r);
    let (mut list, mut owners) = (vec![], std::collections::BTreeSet::new());
    let Ok(entries) = a.entries() else { return };
    for e in entries.take(20_000) {
        let Ok(e) = e else {
            found.note("warn", "This archive is damaged: its end cannot be read.");
            break;
        };
        let h = e.header();
        for n in [h.username(), h.groupname()].into_iter().flatten().flatten().filter(|n| !n.is_empty() && *n != "root") {
            owners.insert(n.to_string());
        }
        list.push(Row {
            name: e.path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
            size: e.size(),
            packed: e.size(),
            folder: h.entry_type().is_dir(),
            time: h.mtime().ok().filter(|t| *t > 0).and_then(|t| chrono::DateTime::from_timestamp(t as i64, 0)).map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string()),
        });
    }
    if list.is_empty() {
        return;
    }
    let n = list.len();
    tell(&list, n, found);
    if !owners.is_empty() {
        let v = owners.into_iter().take(20).collect::<Vec<_>>().join(", ");
        found.add("tar.owners", Group::Privacy, "Users of the computer it comes from", "TAR owner and group", &v, Some(Sort::Identifier));
        found.author("User of the computer", &v, "TAR owner and group");
    }
}

fn gz(path: &Path, found: &mut Found) {
    let Ok(f) = File::open(path) else { return };
    let mut d = flate2::read::MultiGzDecoder::new(BufReader::new(f));
    // The head is read with the first bytes.
    let mut first = [0u8; 512];
    let mut n = 0;
    while n < 512 {
        match d.read(&mut first[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => n += k,
        }
    }
    if let Some(h) = d.header() {
        if let Some(name) = h.filename() {
            found.add("gz.name", Group::Privacy, "Name of the file inside", "GZIP FNAME", crate::documents::decode(name), Some(Sort::Identifier));
        }
        if let Some(c) = h.comment() {
            found.add("gz.comment", Group::Privacy, "Comment", "GZIP FCOMMENT", crate::documents::decode(c), Some(Sort::Comment));
        }
        if let Some(t) = Some(h.mtime()).filter(|t| *t > 0).and_then(|t| chrono::DateTime::from_timestamp(i64::from(t), 0)) {
            let at = t.format("%Y-%m-%dT%H:%M:%SZ").to_string();
            found.add("gz.time", Group::Archive, "Packed file changed on", "GZIP MTIME", &at, Some(Sort::Time));
            key_date(When::Modified, &at, "GZIP MTIME").into_iter().for_each(|d| found.date(d));
        }
    }
    if n == 512 && &first[257..262] == b"ustar"
        && let Ok(f) = File::open(path)
    {
        // Not more than eight gigabytes are unpacked to look at a list.
        tar(flate2::read::MultiGzDecoder::new(BufReader::new(f)).take(8 << 30), found);
    }
}

pub fn read(path: &Path, found: &mut Found) {
    match found.kind.id {
        "zip" | "jar" | "apk" => zip(path, found),
        "tar" => {
            if let Ok(f) = File::open(path) {
                tar(BufReader::new(f), found);
            }
        }
        "gz" => gz(path, found),
        "7z" => match sevenz_rust::SevenZReader::open(path, sevenz_rust::Password::empty()) {
            Ok(z) => {
                let list: Vec<Row> = z
                    .archive()
                    .files
                    .iter()
                    .take(20_000)
                    .map(|e| Row {
                        name: e.name().to_string(),
                        size: e.size(),
                        packed: e.compressed_size,
                        folder: e.is_directory(),
                        time: None,
                    })
                    .collect();
                let n = list.len();
                tell(&list, n, found);
            }
            Err(_) => found.note("info", "The list of this 7Z cannot be read: it is protected with a password, or damaged."),
        },
        _ => found.note("info", "What is in this kind of archive is not read. Its kind, its size and its print are right."),
    }
}

#[cfg(test)]
mod tests {
    use super::super::kind;
    use super::*;
    fn look(p: &Path) -> Found {
        let mut f = Found::new("x", "x", 1, kind::of(p, "x").unwrap(), true);
        read(p, &mut f);
        f
    }

    #[test]
    fn what_an_archive_says_without_being_unpacked() {
        use std::io::Write;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.zip");
        let mut z = zip::ZipWriter::new(File::create(&p).unwrap());
        let o = zip::write::SimpleFileOptions::default().last_modified_time(zip::DateTime::from_date_and_time(2024, 6, 1, 12, 0, 0).unwrap());
        for n in ["foto/a.jpg", "__MACOSX/foto/._a.jpg", "../../etc/passwd"] {
            z.start_file(n, o).unwrap();
            z.write_all(b"ciao").unwrap();
        }
        let _ = z.set_comment("from the PC of Ada");
        z.finish().unwrap();
        let f = look(&p);
        let of = |id: &str| f.fields.iter().find(|x| x.id == id).map(|x| x.value.clone()).unwrap_or_default();
        assert_eq!(of("zip.comment"), "from the PC of Ada");
        assert_eq!(of("archive.files"), "3");
        assert_eq!(of("archive.escape"), "1");
        assert!(of("archive.left").contains("._a.jpg"));
        assert_eq!(f.key.dates[0].at, "2024-06-01T12:00:00");

        let t = d.path().join("a.tar.gz");
        let mut b = tar::Builder::new(flate2::write::GzEncoder::new(File::create(&t).unwrap(), flate2::Compression::fast()));
        let mut h = tar::Header::new_ustar();
        h.set_path("tesi.txt").unwrap();
        h.set_size(4);
        h.set_username("ada").unwrap();
        h.set_mtime(1_717_236_000);
        h.set_cksum();
        b.append(&h, &b"ciao"[..]).unwrap();
        b.into_inner().unwrap().finish().unwrap();
        let f = look(&t);
        assert_eq!(f.key.author[0].value, "ada");
        assert_eq!(f.key.dates[0].at, "2024-06-01T10:00:00");
    }
}
