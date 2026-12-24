//! What a file really is: from its first bytes, never from its name.

use serde::Serialize;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Family {
    Image,
    Video,
    Audio,
    Pdf,
    Office,
    Text,
    Code,
    Archive,
    Other,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Kind {
    /// Short and stable: `jpeg`, `heic`, `docx`, `mp4`…
    pub id: &'static str,
    pub label: &'static str,
    pub mime: &'static str,
    pub family: Family,
}

const fn k(id: &'static str, label: &'static str, mime: &'static str, family: Family) -> Kind {
    Kind {
        id,
        label,
        mime,
        family,
    }
}

use Family::*;
pub const UNKNOWN: Kind = k("unknown", "Unknown file", "application/octet-stream", Other);
const EMPTY: Kind = k("empty", "Empty file", "application/x-empty", Other);

/// Fixed bytes at a fixed place. The longer and rarer ones come first.
const MARKS: &[(usize, &[u8], Kind)] = &[
    (0, b"\xFF\xD8\xFF", k("jpeg", "JPEG picture", "image/jpeg", Image)),
    (0, b"\x89PNG\r\n\x1a\n", k("png", "PNG picture", "image/png", Image)),
    (0, b"GIF87a", k("gif", "GIF picture", "image/gif", Image)),
    (0, b"GIF89a", k("gif", "GIF picture", "image/gif", Image)),
    (0, b"8BPS\0", k("psd", "Photoshop document", "image/vnd.adobe.photoshop", Image)),
    (0, b"\0\0\0\x0CJXL \r\n\x87\n", k("jxl", "JPEG XL picture", "image/jxl", Image)),
    (0, b"\xFF\x0A", k("jxl", "JPEG XL picture", "image/jxl", Image)),
    (0, b"\0\0\0\x0CjP  \r\n\x87\n", k("jp2", "JPEG 2000 picture", "image/jp2", Image)),
    (0, b"\x76\x2F\x31\x01", k("exr", "OpenEXR picture", "image/x-exr", Image)),
    (0, b"FUJIFILMCCD-RAW", k("raf", "Fujifilm raw photo", "image/x-fuji-raf", Image)),
    (0, b"IIRO", k("orf", "Olympus raw photo", "image/x-olympus-orf", Image)),
    (0, b"IIU\0", k("rw2", "Panasonic raw photo", "image/x-panasonic-rw2", Image)),
    (0, b"%PDF-", k("pdf", "PDF document", "application/pdf", Pdf)),
    (0, b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1", k("ole", "Office document (97–2003)", "application/x-ole-storage", Office)),
    (0, b"{\\rtf", k("rtf", "Rich text document", "application/rtf", Office)),
    (0, b"\x1A\x45\xDF\xA3", k("mkv", "Matroska video", "video/x-matroska", Video)),
    (0, b"FLV\x01", k("flv", "Flash video", "video/x-flv", Video)),
    (0, b"\x30\x26\xB2\x75\x8E\x66\xCF\x11", k("asf", "Windows Media", "video/x-ms-asf", Video)),
    (0, b"\x00\x00\x01\xBA", k("mpg", "MPEG video", "video/mpeg", Video)),
    (0, b"\x00\x00\x01\xB3", k("mpg", "MPEG video", "video/mpeg", Video)),
    (0, b"OggS", k("ogg", "Ogg audio", "audio/ogg", Audio)),
    (0, b"fLaC", k("flac", "FLAC audio", "audio/flac", Audio)),
    (0, b"ID3", k("mp3", "MP3 audio", "audio/mpeg", Audio)),
    (0, b"MThd", k("mid", "MIDI music", "audio/midi", Audio)),
    (0, b"7z\xBC\xAF\x27\x1C", k("7z", "7-Zip archive", "application/x-7z-compressed", Archive)),
    (0, b"Rar!\x1A\x07", k("rar", "RAR archive", "application/vnd.rar", Archive)),
    (0, b"\x1F\x8B", k("gz", "Gzip archive", "application/gzip", Archive)),
    (0, b"BZh", k("bz2", "Bzip2 archive", "application/x-bzip2", Archive)),
    (0, b"\xFD7zXZ\0", k("xz", "XZ archive", "application/x-xz", Archive)),
    (0, b"\x28\xB5\x2F\xFD", k("zst", "Zstandard archive", "application/zstd", Archive)),
    (257, b"ustar", k("tar", "Tar archive", "application/x-tar", Archive)),
    (0, b"SQLite format 3\0", k("sqlite", "SQLite database", "application/vnd.sqlite3", Other)),
    (0, b"MZ", k("exe", "Windows program", "application/vnd.microsoft.portable-executable", Other)),
    (0, b"\x7FELF", k("elf", "Linux program", "application/x-elf", Other)),
    (0, b"wOF2", k("woff2", "Web font", "font/woff2", Other)),
    (0, b"\x00\x01\x00\x00\x00", k("ttf", "TrueType font", "font/ttf", Other)),
    (0, b"OTTO", k("otf", "OpenType font", "font/otf", Other)),
    (0, b"\x00\x00\x01\x00", k("ico", "Icon", "image/x-icon", Image)),
    (0, b"BM", k("bmp", "Bitmap picture", "image/bmp", Image)),
];

/// The "brand" of a file made of boxes (ISO base media): the same shape is a film, a song or a photo.
fn boxes(b: &[u8]) -> Kind {
    let brands: Vec<&[u8]> = std::iter::once(&b[8..12])
        .chain(b.get(16..).unwrap_or(&[]).chunks(4).take(16))
        .collect();
    let has = |list: &[&[u8]]| brands.iter().any(|x| list.contains(x));
    if has(&[b"crx "]) {
        k("cr3", "Canon raw photo", "image/x-canon-cr3", Image)
    } else if has(&[b"avif", b"avis"]) {
        k("avif", "AVIF picture", "image/avif", Image)
    } else if has(&[b"heic", b"heix", b"hevc", b"heim", b"heis", b"hevx", b"mif1", b"msf1"]) {
        k("heic", "HEIC photo", "image/heic", Image)
    } else if has(&[b"M4A ", b"M4B ", b"M4P "]) {
        k("m4a", "M4A audio", "audio/mp4", Audio)
    } else if has(&[b"qt  "]) {
        k("mov", "QuickTime video", "video/quicktime", Video)
    } else if has(&[b"3gp4", b"3gp5", b"3gp6", b"3g2a", b"3g2b"]) {
        k("3gp", "3GP video", "video/3gpp", Video)
    } else {
        k("mp4", "MP4 video", "video/mp4", Video)
    }
}

/// A ZIP can be a document: what is in it says which.
fn zipped(f: &mut std::fs::File) -> Kind {
    let zip = k("zip", "ZIP archive", "application/zip", Archive);
    let _ = f.seek(SeekFrom::Start(0));
    let Ok(mut z) = zip::ZipArchive::new(f) else {
        return zip;
    };
    if let Ok(m) = z.by_name("mimetype") {
        let mut s = String::new();
        let _ = m.take(120).read_to_string(&mut s);
        match s.trim() {
            "application/vnd.oasis.opendocument.text" => return k("odt", "OpenDocument text", "application/vnd.oasis.opendocument.text", Office),
            "application/vnd.oasis.opendocument.spreadsheet" => return k("ods", "OpenDocument spreadsheet", "application/vnd.oasis.opendocument.spreadsheet", Office),
            "application/vnd.oasis.opendocument.presentation" => return k("odp", "OpenDocument presentation", "application/vnd.oasis.opendocument.presentation", Office),
            "application/epub+zip" => return k("epub", "EPUB book", "application/epub+zip", Office),
            _ => {}
        }
    }
    let has = |n: &str| z.index_for_name(n).is_some();
    if has("word/document.xml") {
        k("docx", "Word document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", Office)
    } else if has("xl/workbook.xml") || has("xl/workbook.bin") {
        k("xlsx", "Excel workbook", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Office)
    } else if has("ppt/presentation.xml") {
        k("pptx", "PowerPoint presentation", "application/vnd.openxmlformats-officedocument.presentationml.presentation", Office)
    } else if has("AndroidManifest.xml") {
        k("apk", "Android app", "application/vnd.android.package-archive", Archive)
    } else if has("META-INF/MANIFEST.MF") {
        k("jar", "Java archive", "application/java-archive", Archive)
    } else {
        zip
    }
}

const RAW_TIFF: &[(&str, Kind)] = &[
    ("cr2", k("cr2", "Canon raw photo", "image/x-canon-cr2", Image)),
    ("nef", k("nef", "Nikon raw photo", "image/x-nikon-nef", Image)),
    ("nrw", k("nef", "Nikon raw photo", "image/x-nikon-nef", Image)),
    ("arw", k("arw", "Sony raw photo", "image/x-sony-arw", Image)),
    ("dng", k("dng", "DNG raw photo", "image/x-adobe-dng", Image)),
    ("pef", k("pef", "Pentax raw photo", "image/x-pentax-pef", Image)),
    ("srw", k("srw", "Samsung raw photo", "image/x-samsung-srw", Image)),
];

/// Languages the code engine knows, by the end of the name.
pub const CODE: &[(&str, &str)] = &[
    ("rs", "Rust"), ("py", "Python"), ("js", "JavaScript"), ("mjs", "JavaScript"), ("cjs", "JavaScript"), ("jsx", "JavaScript"), ("ts", "TypeScript"), ("tsx", "TypeScript"),
    ("c", "C"), ("h", "C"), ("cpp", "C++"), ("cc", "C++"), ("cxx", "C++"), ("hpp", "C++"), ("java", "Java"), ("kt", "Kotlin"), ("cs", "C#"), ("go", "Go"), ("rb", "Ruby"), ("php", "PHP"),
    ("swift", "Swift"), ("lua", "Lua"), ("sh", "Shell"), ("bash", "Shell"), ("ps1", "PowerShell"), ("sql", "SQL"), ("r", "R"), ("dart", "Dart"), ("scala", "Scala"), ("html", "HTML"), ("css", "CSS"),
];
pub fn language_of(name: &str) -> Option<&'static str> {
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    CODE.iter().find(|(e, _)| *e == ext).map(|(_, l)| *l)
}

/// Text or not: no zero bytes unless it is UTF-16, and hardly any control characters.
fn is_text(b: &[u8]) -> bool {
    if b.starts_with(&[0xFF, 0xFE]) || b.starts_with(&[0xFE, 0xFF]) {
        return true;
    }
    if b.contains(&0) {
        return false;
    }
    let odd = b.iter().filter(|c| **c < 9 || (**c > 13 && **c < 32 && **c != 27)).count();
    odd * 200 <= b.len()
}

/// `name` only helps where the bytes cannot say: plain text, and raw photos that are all TIFF inside.
pub fn of(path: &Path, name: &str) -> std::io::Result<Kind> {
    let mut f = std::fs::File::open(path)?;
    let mut b = vec![0u8; 8192];
    let mut n = 0;
    while n < b.len() {
        let r = f.read(&mut b[n..])?;
        if r == 0 {
            break;
        }
        n += r;
    }
    b.truncate(n);
    if b.is_empty() {
        return Ok(EMPTY);
    }
    let ext = name.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
    if b.len() > 12 && &b[4..8] == b"ftyp" {
        return Ok(boxes(&b));
    }
    if b.len() > 16 && matches!(&b[4..8], b"moov" | b"mdat" | b"wide" | b"free" | b"skip") && b[0] == 0 {
        return Ok(k("mov", "QuickTime video", "video/quicktime", Video));
    }
    if b.len() > 12 && b.starts_with(b"RIFF") {
        return Ok(match &b[8..12] {
            b"WEBP" => k("webp", "WebP picture", "image/webp", Image),
            b"WAVE" => k("wav", "WAV audio", "audio/wav", Audio),
            b"AVI " => k("avi", "AVI video", "video/x-msvideo", Video),
            _ => UNKNOWN,
        });
    }
    if b.len() > 12 && b.starts_with(b"FORM") && (&b[8..12] == b"AIFF" || &b[8..12] == b"AIFC") {
        return Ok(k("aiff", "AIFF audio", "audio/aiff", Audio));
    }
    if b.starts_with(b"PK\x03\x04") || b.starts_with(b"PK\x05\x06") {
        return Ok(zipped(&mut f));
    }
    if b.starts_with(b"II\x2A\0") || b.starts_with(b"MM\0\x2A") {
        if let Some((_, kind)) = RAW_TIFF.iter().find(|(e, _)| *e == ext) {
            return Ok(kind.clone());
        }
        if b.get(8..10) == Some(b"CR") {
            return Ok(RAW_TIFF[0].1.clone());
        }
        return Ok(k("tiff", "TIFF picture", "image/tiff", Image));
    }
    for (at, mark, kind) in MARKS {
        if b.get(*at..at + mark.len()) == Some(*mark) {
            if kind.id == "mkv" && b.windows(4).take(64).any(|w| w == b"webm") {
                return Ok(k("webm", "WebM video", "video/webm", Video));
            }
            // Two letters are few: a text can begin with BM or MZ, too.
            if (kind.id == "bmp" || kind.id == "exe") && is_text(&b) {
                break;
            }
            return Ok(kind.clone());
        }
    }
    // MPEG audio without a header of its own: eleven bits set, and a layer that exists.
    if b.len() > 4 && b[0] == 0xFF && b[1] & 0xE0 == 0xE0 {
        if b[1] & 0xF6 == 0xF0 {
            return Ok(k("aac", "AAC audio", "audio/aac", Audio));
        }
        if b[1] & 0x06 != 0 && b[2] & 0xF0 != 0xF0 && b[2] & 0x0C != 0x0C {
            return Ok(k("mp3", "MP3 audio", "audio/mpeg", Audio));
        }
    }
    if b.len() > 376 && b[0] == 0x47 && b[188] == 0x47 && b[376] == 0x47 {
        return Ok(k("ts", "MPEG transport stream", "video/mp2t", Video));
    }
    if is_text(&b) {
        let head = String::from_utf8_lossy(&b[..b.len().min(600)]).trim_start_matches('\u{feff}').trim_start().to_ascii_lowercase();
        return Ok(if head.starts_with("<svg") || (head.starts_with("<?xml") && head.contains("<svg")) {
            k("svg", "SVG drawing", "image/svg+xml", Image)
        } else if head.starts_with("<!doctype html") || head.starts_with("<html") {
            k("html", "Web page", "text/html", Text)
        } else if language_of(name).is_some() && ext != "html" {
            k("code", "Source code", "text/plain", Code)
        } else if matches!(ext.as_str(), "md" | "markdown") {
            k("md", "Markdown text", "text/markdown", Text)
        } else if ext == "json" && (head.starts_with('{') || head.starts_with('[')) {
            k("json", "JSON data", "application/json", Text)
        } else if ext == "csv" {
            k("csv", "CSV table", "text/csv", Text)
        } else if head.starts_with("%!ps") {
            k("ps", "PostScript", "application/postscript", Other)
        } else if ext == "xmp" || head.starts_with("<?xpacket") || head.starts_with("<x:xmpmeta") {
            k("xmp", "XMP sheet", "application/rdf+xml", Text)
        } else if head.starts_with("<?xml") {
            k("xml", "XML data", "application/xml", Text)
        } else {
            k("txt", "Plain text", "text/plain", Text)
        });
    }
    Ok(UNKNOWN)
}

/// Names that belong to what a file is. A picture called `invoice.pdf` is worth a word.
pub fn fits(kind: &Kind, name: &str) -> bool {
    let Some(ext) = name.rsplit_once('.').map(|x| x.1.to_ascii_lowercase()) else {
        return true;
    };
    let good: &[&str] = match kind.id {
        "jpeg" => &["jpg", "jpeg", "jpe", "jfif", "mpo", "jps"],
        "tiff" => &["tif", "tiff", "btf"],
        "jp2" => &["jp2", "j2k", "jpx", "jpf"],
        "aac" => &["aac", "adts"],
        "heic" => &["heic", "heif", "hif"],
        "mov" => &["mov", "qt", "mp4"],
        "mp4" => &["mp4", "m4v", "f4v", "m4a", "mov"],
        "mkv" => &["mkv", "mka", "webm", "mks"],
        "mpg" => &["mpg", "mpeg", "vob", "m2v"],
        "ts" => &["ts", "m2ts", "mts"],
        "asf" => &["wmv", "wma", "asf"],
        "ogg" => &["ogg", "oga", "ogv", "opus", "spx"],
        "aiff" => &["aif", "aiff", "aifc"],
        "ole" => &["doc", "xls", "ppt", "msg", "msi", "dot", "xlt", "pps", "db"],
        "docx" => &["docx", "docm", "dotx", "dotm"],
        "xlsx" => &["xlsx", "xlsm", "xltx", "xltm", "xlsb"],
        "pptx" => &["pptx", "pptm", "ppsx", "potx", "ppsm"],
        "exe" => &["exe", "dll", "sys", "scr", "ocx", "msstyles", "cpl"],
        "gz" => &["gz", "tgz", "svgz"],
        "ps" => &["ps", "eps", "pfa", "ai"],
        "html" => &["html", "htm", "xhtml"],
        "ttf" => &["ttf", "ttc"],
        "3gp" => &["3gp", "3g2", "mp4"],
        "m4a" => &["m4a", "m4b", "m4p", "mp4", "aac"],
        // Any name is right for text, code and what is not known.
        "txt" | "code" | "md" | "json" | "csv" | "xml" | "svg" | "ico" | "sqlite" | "unknown" | "empty" | "zip" | "jar" | "elf" => return !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "gif" | "webp" | "heic" | "pdf" | "docx" | "xlsx" | "pptx" | "mp4" | "mov" | "mp3" | "wav" | "exe") || kind.id == "unknown" || kind.id == "empty",
        id => return ext == id,
    };
    good.contains(&ext.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(name: &str, bytes: &[u8]) -> Kind {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x");
        std::fs::write(&p, bytes).unwrap();
        of(&p, name).unwrap()
    }

    #[test]
    fn the_bytes_say_what_it_is_and_the_name_does_not() {
        assert_eq!(at("invoice.pdf", b"\xFF\xD8\xFF\xE0\0\x10JFIF").id, "jpeg");
        assert_eq!(at("photo.jpg", b"%PDF-1.7\n").id, "pdf");
        assert_eq!(at("a.mp4", b"\0\0\0\x18ftypisom\0\0\x02\0isomiso2").id, "mp4");
        assert_eq!(at("a.heic", b"\0\0\0\x18ftypheic\0\0\0\0mif1heic").id, "heic");
        assert_eq!(at("a.m4a", b"\0\0\0\x18ftypM4A \0\0\0\0M4A mp42").id, "m4a");
        assert_eq!(at("a", b"RIFF\0\0\0\0WEBPVP8 ").id, "webp");
        assert_eq!(at("a", b"").id, "empty");
        assert_eq!(at("a", &[0u8, 1, 2, 3, 0, 0, 7]).id, "unknown");
        assert_eq!(at("BMW.txt", b"BMW is a car maker\n").id, "txt");
        assert_eq!(at("main.rs", b"fn main() {}\n").family, Family::Code);
        assert_eq!(at("a.cr2", b"II\x2A\0\x10\0\0\0CR\x02\0").id, "cr2");
        assert!(!fits(&at("photo.jpg", b"%PDF-1.7\n"), "photo.jpg"));
        assert!(fits(&at("a.jpeg", b"\xFF\xD8\xFF\xE0"), "a.JPEG"));
    }

    #[test]
    fn a_zip_with_a_document_in_it_is_a_document() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        z.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut z, b"<w:document/>").unwrap();
        z.finish().unwrap();
        assert_eq!(of(&p, "x.zip").unwrap().id, "docx");
    }
}
