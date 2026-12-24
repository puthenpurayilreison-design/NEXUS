//! A whole file: a picture is looked at as a picture, code as code, a document as its words and every picture in it.

use super::super::extract::file::{inside, take};
use super::super::found::Found;
use super::super::kind::{self, Family};
use super::super::look::Stop;
use super::super::photo;
use super::{Result_, Verdict, code, picture, text};
use std::path::Path;

/// More words than these say nothing more about who wrote them, and take longer.
const MOST_WORDS: usize = 1 << 20;
const MOST_PICTURES: usize = 60;

/// Lines as a page cuts them, put together again: sentences go on after the end of a line.
pub fn flow(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let lines: Vec<&str> = t.lines().map(str::trim).collect();
    let mut wide: Vec<usize> = lines.iter().map(|l| l.chars().count()).filter(|n| *n > 0).collect();
    wide.sort_unstable();
    let usual = wide.get(wide.len() * 3 / 4).copied().unwrap_or(0);
    for (i, l) in lines.iter().enumerate() {
        if l.is_empty() {
            if !out.is_empty() {
                out.truncate(out.trim_end_matches('\n').len());
                out.push_str("\n\n");
            }
            continue;
        }
        out.push_str(l);
        let Some(next) = lines.get(i + 1).filter(|n| !n.is_empty()) else {
            out.push('\n');
            continue;
        };
        let ends = l.ends_with(['.', '!', '?', ':', ';', '。', '！', '？']);
        let full = l.chars().count() * 10 >= usual * 7;
        // A word cut in two at the end of the line.
        if l.ends_with('-') && next.starts_with(char::is_lowercase) && l.chars().rev().nth(1).is_some_and(char::is_alphabetic) {
            out.pop();
        } else if full && (!ends || next.starts_with(char::is_lowercase)) && !next.starts_with(['-', '•', '*', '–']) {
            out.push(' ');
        } else {
            out.push('\n');
        }
    }
    out.trim().to_string()
}

fn cut(t: &str, most: usize) -> &str {
    let mut i = most.min(t.len());
    while !t.is_char_boundary(i) {
        i -= 1;
    }
    &t[..i]
}

/// Words that were pasted: code when they look like code, unless you say what they are.
pub fn words(name: &str, t: &str, as_: Option<&str>) -> Verdict {
    let t = cut(t, MOST_WORDS);
    let lang = if as_ == Some("text") { None } else { code::language(name, t) };
    match (as_, lang) {
        (_, Some(l)) => code::judge(name, t, l),
        (Some("code"), None) => code::judge(name, t, "code"),
        _ => text::judge(name, t),
    }
}

fn picture_in(name: &str, b: Vec<u8>) -> Option<Verdict> {
    let mut r = image::ImageReader::new(std::io::Cursor::new(&b)).with_guessed_format().ok()?;
    let id = match r.format()? {
        image::ImageFormat::Jpeg => "jpeg",
        image::ImageFormat::Png => "png",
        image::ImageFormat::WebP => "webp",
        image::ImageFormat::Gif => "gif",
        image::ImageFormat::Tiff => "tiff",
        _ => "bmp",
    };
    let mut l = image::Limits::default();
    l.max_alloc = Some(512 << 20);
    r.limits(l);
    let px = r.decode().ok()?.to_rgb8();
    // Lines, logos and backgrounds.
    if px.width().min(px.height()) < 160 {
        return None;
    }
    let mut k = kind::UNKNOWN;
    k.id = id;
    k.family = Family::Image;
    let mut f = Found::new("", name, b.len() as u64, k, true);
    f.said_ai = photo::read(b, &mut f).said;
    Some(picture::judge(&f, Some(&px)))
}

pub fn judge(path: &Path, f: &Found, tick: &mut dyn FnMut(&str) -> bool) -> Result<Vec<Verdict>, Stop> {
    let mut go = |s: &str| if tick(s) { Ok(()) } else { Err(Stop::Cancelled) };
    go("reading")?;
    let mut out = vec![];
    match f.kind.family {
        Family::Video | Family::Audio => return Err(Stop::Failed("Films and sounds are not checked: there is no way to do it that NEXUS could stand behind.".into())),
        Family::Image if f.kind.id != "svg" => {
            let mut r = image::ImageReader::open(path)?.with_guessed_format()?;
            let mut l = image::Limits::default();
            l.max_alloc = Some(1 << 30);
            r.limits(l);
            let px = r.decode().ok().map(|p| p.to_rgb8());
            go("picture")?;
            out.push(picture::judge(f, px.as_ref()));
        }
        Family::Code => {
            let t = crate::documents::decode(&std::fs::read(path)?);
            go("code")?;
            out.push(words(&f.name, &t, Some("code")));
        }
        Family::Text if !matches!(f.kind.id, "html") => {
            let t = crate::documents::decode(&std::fs::read(path)?);
            go("words")?;
            out.push(words(&f.name, &t, if f.kind.id == "md" { Some("text") } else { None }));
        }
        Family::Pdf | Family::Office | Family::Text => {
            let t = take(path, &f.kind, &mut |_| true)?;
            go("words")?;
            let mut all = String::new();
            for p in &t.parts {
                if all.len() > MOST_WORDS {
                    break;
                }
                all.push_str(&p.text);
                all.push_str("\n\n");
            }
            let mut v = words("", &flow(&all), Some("text"));
            v.name.clone_from(&f.name);
            if t.notes.iter().any(|n| n == "scan") {
                v.says = "The pages are pictures: there are no words to read. Read them first in PDF Studio › OCR, then check the new file.".into();
            }
            out.push(v);
            let mut n = 0;
            let mut stopped = false;
            inside(path, &f.kind, &mut |name, b| {
                if n >= MOST_PICTURES {
                    return false;
                }
                stopped = go("pictures").is_err();
                if stopped {
                    return false;
                }
                if let Some(v) = picture_in(name, b) {
                    n += 1;
                    out.push(v);
                }
                true
            })?;
            if stopped {
                return Err(Stop::Cancelled);
            }
        }
        _ => return Err(Stop::Failed("There are no words and no pictures here that could be checked.".into())),
    }
    Ok(out)
}

/// One answer for a file with several: what was checked comes first, then what was found.
pub fn whole(v: &[Verdict]) -> Result_ {
    let has = |r: Result_| v.iter().any(|x| x.result == r);
    if has(Result_::Ai) {
        Result_::Ai
    } else if has(Result_::Verified) {
        Result_::Verified
    } else if !v.is_empty() && v.iter().all(|x| x.result == Result_::People) {
        Result_::People
    } else {
        Result_::Unsure
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::look::look;
    use super::super::{Toward, Weight};
    use super::*;
    use std::io::Write;

    #[test]
    fn lines_of_a_page_become_sentences_again() {
        assert_eq!(
            flow("The train arrives at the sta-\ntion at ten in the morning and\nleaves again after an hour.\nThen everybody goes home.\n\nTitle\n- one\n- two"),
            "The train arrives at the station at ten in the morning and leaves again after an hour.\nThen everybody goes home.\n\nTitle\n- one\n- two"
        );
        assert_eq!(flow(""), "");
        assert_eq!(flow("\n\n\n"), "");
    }

    /// A document with words and a picture that names the program that made it: both are looked at.
    #[test]
    fn a_document_is_its_words_and_its_pictures() {
        let dir = tempfile::tempdir().unwrap();
        let mut png = vec![];
        image::RgbImage::from_fn(200, 200, |x, y| image::Rgb([x as u8, y as u8, 90])).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        // The words that ComfyUI writes, put before the picture data.
        let words = b"prompt\0{\"3\": {\"class_type\": \"KSampler\", \"inputs\": {\"seed\": 1}}}";
        let mut chunk = (words.len() as u32).to_be_bytes().to_vec();
        chunk.extend(b"tEXt");
        chunk.extend(words);
        chunk.extend(super::super::super::clean::picture::crc(&[&chunk[4..]]).to_be_bytes());
        png.splice(33..33, chunk);
        let p = dir.path().join("a.docx");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        for (n, b) in [
            ("[Content_Types].xml", &br#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>"#[..]),
            ("word/document.xml", br#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>As an AI language model, I cannot go to the sea.</w:t></w:r></w:p></w:body></w:document>"#),
            ("word/media/image1.png", &png),
        ] {
            z.start_file(n, o).unwrap();
            z.write_all(b).unwrap();
        }
        z.finish().unwrap();
        let f = look(&p, "x", "a.docx", None, &mut |_| true).unwrap();
        let v = judge(&p, &f, &mut |_| true).unwrap();
        assert_eq!(v.iter().map(|x| (x.what, x.result)).collect::<Vec<_>>(), [("text", Result_::Ai), ("picture", Result_::Ai)]);
        assert!(v[1].signs.iter().any(|s| s.weight == Weight::Strong && s.toward == Toward::Ai && s.title.contains("asked for")), "{:?}", v[1].signs);
        assert_eq!(whole(&v), Result_::Ai);
        assert_eq!(judge(&p, &f, &mut |_| false).unwrap_err(), Stop::Cancelled);
    }

    #[test]
    fn what_cannot_be_checked_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.mp3");
        std::fs::write(&p, [b"ID3\x04\0\0\0\0\0\0".as_slice(), &[0; 400]].concat()).unwrap();
        let f = look(&p, "x", "a.mp3", None, &mut |_| true).unwrap();
        assert!(matches!(judge(&p, &f, &mut |_| true), Err(Stop::Failed(t)) if t.contains("not checked")));
        // Pasted words are code when they look like it, and what you say when you say it.
        let py = "def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n";
        assert_eq!((words("", py, None).what, words("", py, Some("text")).what), ("code", "text"));
        assert_eq!(words("", "Ieri siamo andati al mare.", None).what, "text");
        assert_eq!(whole(&[]), Result_::Unsure);
    }
}
