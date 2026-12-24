//! Media Downloader, what can be asked beside the quality: only a piece of a video, its subtitles, one file for each
//! chapter. Read from what the page says (yt-dlp's description of it), handed to yt-dlp, and put in the library.

use crate::error::{NexusError, NexusResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct MediaExtras {
    /// Only this piece, in seconds from the beginning.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<f64>,
    /// Languages, as the page names them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub subtitles: Vec<String>,
    /// Beside the video as .srt files, not inside it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub beside: bool,
    /// One more file for each chapter.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub chapters: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Subtitle {
    pub lang: String,
    pub name: String,
    /// Written by a machine from what is said.
    pub auto: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Chapter {
    pub title: String,
    pub start: f64,
    pub end: f64,
}

impl MediaExtras {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub fn checked(mut self) -> NexusResult<Self> {
        let no = |m: &str| Err(NexusError::Validation(m.into()));
        self.from = self.from.filter(|x| *x != 0.0);
        if [self.from, self.to].iter().flatten().any(|x| !x.is_finite() || *x < 0.0) {
            return no("The times are not numbers.");
        }
        if self.to.is_some_and(|t| t - self.from.unwrap_or(0.0) < 0.5) {
            return no("The end has to come after the beginning.");
        }
        // These words become part of a command: only what a language can be called.
        let fine = |l: &String| l.starts_with(|c: char| c.is_ascii_alphanumeric()) && l.len() <= 40 && l.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
        if self.subtitles.len() > 12 || !self.subtitles.iter().all(fine) {
            return no("Choose at most twelve languages from the list.");
        }
        self.beside &= !self.subtitles.is_empty();
        Ok(self)
    }

    pub fn cuts(&self) -> bool {
        self.from.is_some() || self.to.is_some()
    }

    /// For yt-dlp. Everything here needs FFmpeg; without it nothing of it is offered.
    pub fn args(&self, audio: bool, staging: &Path) -> Vec<String> {
        let mut a: Vec<String> = Vec::new();
        if self.cuts() {
            let end = self.to.map_or("inf".into(), |t| format!("{t:.3}"));
            a.extend(["--download-sections".into(), format!("*{:.3}-{end}", self.from.unwrap_or(0.0))]);
        }
        if !self.subtitles.is_empty() {
            a.extend(["--write-subs", "--write-auto-subs", "--sub-langs"].map(String::from));
            a.push(self.subtitles.join(","));
            a.extend(["--convert-subs", "srt"].map(String::from));
            // yt-dlp leaves the subtitles of a piece at the times of the whole video: those are moved here first.
            if !audio && !self.beside && !self.cuts() {
                a.push("--embed-subs".into());
            }
        }
        if self.chapters {
            a.push("--split-chapters".into());
            a.push("-o".into());
            a.push(format!("chapter:{}", staging.join("chapters").join("%(section_number)02d %(section_title).80B.%(ext)s").to_string_lossy()));
        }
        a
    }

    /// The subtitles of a piece, moved to its times, and inside it when that was asked.
    pub async fn finish(&self, staging: &Path, done: &Path) {
        if !self.cuts() || self.subtitles.is_empty() {
            return;
        }
        let list: Vec<PathBuf> = std::fs::read_dir(staging).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "srt")).collect();
        for f in &list {
            if let Ok(b) = std::fs::read(f) {
                let _ = std::fs::write(f, moved(&String::from_utf8_lossy(&b), self.from.unwrap_or(0.0), self.to));
            }
        }
        let ext = done.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        let kind = match ext.as_str() {
            "mp4" | "mov" | "m4v" => "mov_text",
            "mkv" => "srt",
            "webm" => "webvtt",
            _ => return,
        };
        let list: Vec<PathBuf> = list.into_iter().filter(|f| std::fs::metadata(f).is_ok_and(|m| m.len() > 10)).collect();
        if self.beside || list.is_empty() {
            return;
        }
        let Some(bin) = crate::converter::ConverterManager::find_binary("ffmpeg") else { return };
        let out = staging.join(format!("with-words.{ext}"));
        let mut cmd = crate::tokio_cmd_no_window(bin);
        cmd.args(["-y", "-nostdin", "-v", "error", "-i"]).arg(done);
        for f in &list {
            cmd.arg("-i").arg(f);
        }
        cmd.args(["-map", "0"]);
        for (i, f) in list.iter().enumerate() {
            let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let lang = name.rsplitn(3, '.').nth(1).unwrap_or("und").to_string();
            cmd.args(["-map", &(i + 1).to_string(), &format!("-metadata:s:s:{i}"), &format!("language={}", three_letters(&lang))]);
        }
        cmd.args(["-c", "copy", "-c:s", kind]).arg(&out);
        let ran = crate::media_jobs::run_tool(cmd, std::time::Duration::from_secs(600)).await;
        if ran.is_ok_and(|o| o.status.success()) && std::fs::metadata(&out).is_ok_and(|m| m.len() > 0) {
            // The new file takes the place of the old one only when it is whole.
            let _ = std::fs::rename(&out, done).or_else(|_| std::fs::copy(&out, done).map(|_| ()));
        }
    }

    /// Puts what came beside the file next to it: "Name.it.srt", and a folder with the chapters.
    pub fn bring_home(&self, staging: &Path, done: &Path) -> Vec<PathBuf> {
        let mut made = Vec::new();
        let (Some(dir), Some(stem)) = (done.parent(), done.file_stem().map(|s| s.to_string_lossy().into_owned())) else { return made };
        let files = |d: &Path| std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_file()).collect::<Vec<_>>();
        let put = |from: &Path, to: PathBuf| -> Option<PathBuf> {
            let to = crate::media::unique_destination(to.parent()?, &to);
            std::fs::rename(from, &to).or_else(|_| std::fs::copy(from, &to).map(|_| ())).ok().map(|()| to)
        };
        if self.beside {
            for f in files(staging).into_iter().filter(|p| p.extension().is_some_and(|e| e == "srt" || e == "vtt")) {
                let name = f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                // "Title.it.srt": the language is what stands between the last two dots.
                let tail: Vec<&str> = name.rsplitn(3, '.').collect();
                let lang = if tail.len() == 3 { format!(".{}", tail[1]) } else { String::new() };
                made.extend(put(&f, dir.join(format!("{stem}{lang}.{}", tail[0]))));
            }
        }
        let parts = files(&staging.join("chapters"));
        if self.chapters && parts.len() > 1 {
            let home = crate::media::unique_destination(dir, &dir.join(format!("{stem} chapters")));
            if std::fs::create_dir_all(&home).is_ok() {
                for f in parts {
                    if let Some(n) = f.file_name() {
                        made.extend(put(&f, home.join(n)));
                    }
                }
            }
        }
        made
    }

    /// In words, for the library.
    pub fn said(&self, chapters: usize) -> Option<String> {
        let mut l = Vec::new();
        if self.cuts() {
            let c = crate::clip::clock;
            l.push(match self.to {
                Some(t) => format!("{} to {}", c(self.from.unwrap_or(0.0)), c(t)),
                None => format!("from {}", c(self.from.unwrap_or(0.0))),
            });
        }
        if !self.subtitles.is_empty() {
            l.push(format!("subtitles {}", self.subtitles.join(", ")));
        }
        if self.chapters && chapters > 0 {
            l.push(format!("{chapters} chapters in a folder"));
        }
        (!l.is_empty()).then(|| l.join(", "))
    }
}

/// Which subtitles a page has. Of the automatic ones only those in the language that is spoken: the others are
/// translations made on request, which the large sites soon refuse.
pub fn subtitles(v: &Value) -> Vec<Subtitle> {
    let named = |code: &str, list: &Value| {
        list.as_array()
            .and_then(|l| l.iter().find_map(|x| x["name"].as_str()))
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| language_name(code))
    };
    let mut out: Vec<Subtitle> = Vec::new();
    for (code, list) in v["subtitles"].as_object().into_iter().flatten() {
        if code != "live_chat" && code.len() <= 40 && list.as_array().is_some_and(|l| !l.is_empty()) {
            out.push(Subtitle { lang: code.clone(), name: named(code, list), auto: false });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    let spoken = v["language"].as_str().unwrap_or("");
    for (code, list) in v["automatic_captions"].as_object().into_iter().flatten() {
        let own = code.strip_suffix("-orig").or((!spoken.is_empty() && code == spoken).then_some(spoken));
        let Some(plain) = own else { continue };
        if out.iter().any(|s| s.lang == plain || s.lang == *code || (s.auto && s.lang.starts_with(plain))) {
            continue;
        }
        let name = named(plain, list);
        out.push(Subtitle { lang: code.clone(), name: name.replace(" (Original)", ""), auto: true });
    }
    out.truncate(80);
    out
}

/// Subtitles (SRT) of a piece: earlier by where the piece begins, without what is said before and after it.
fn moved(srt: &str, from: f64, to: Option<f64>) -> String {
    let read = |t: &str| -> Option<f64> {
        let t = t.trim().replace(',', ".");
        t.split(':').try_fold(0.0, |sum, x| x.parse::<f64>().ok().map(|x| sum * 60.0 + x))
    };
    let write = |s: f64| {
        let ms = (s.max(0.0) * 1000.0).round() as u64;
        format!("{:02}:{:02}:{:02},{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
    };
    let end = to.unwrap_or(f64::MAX);
    let mut out = String::new();
    let mut n = 0;
    for block in srt.replace("\r\n", "\n").split("\n\n") {
        let lines: Vec<&str> = block.lines().collect();
        let Some(i) = lines.iter().position(|l| l.contains("-->")) else { continue };
        let mut t = lines[i].split("-->");
        let (Some(a), Some(b)) = (t.next().and_then(read), t.next().and_then(|x| read(x.trim().split(' ').next().unwrap_or("")))) else { continue };
        if b <= from || a >= end {
            continue;
        }
        n += 1;
        out.push_str(&format!("{n}\n{} --> {}\n{}\n\n", write(a - from), write(b.min(end) - from), lines[i + 1..].join("\n")));
    }
    out
}

/// MP4 knows languages by three letters.
fn three_letters(code: &str) -> &str {
    match code.split(['-', '_']).next().unwrap_or(code) {
        "it" => "ita",
        "en" => "eng",
        "fr" => "fra",
        "de" => "deu",
        "es" => "spa",
        "pt" => "por",
        "nl" => "nld",
        "pl" => "pol",
        "ro" => "ron",
        "ru" => "rus",
        "uk" => "ukr",
        "ar" => "ara",
        "hi" => "hin",
        "ml" => "mal",
        "ta" => "tam",
        "te" => "tel",
        "ja" => "jpn",
        "ko" => "kor",
        "zh" => "zho",
        "tr" => "tur",
        x if x.len() == 3 => x,
        _ => "und",
    }
}

fn language_name(code: &str) -> String {
    let base = code.split(['-', '_']).next().unwrap_or(code).to_lowercase();
    let n = match base.as_str() {
        "it" | "ita" => "Italian",
        "en" | "eng" => "English",
        "fr" | "fra" | "fre" => "French",
        "de" | "deu" | "ger" => "German",
        "es" | "spa" => "Spanish",
        "pt" | "por" => "Portuguese",
        "nl" | "dut" | "nld" => "Dutch",
        "pl" | "pol" => "Polish",
        "ro" | "ron" | "rum" => "Romanian",
        "ru" | "rus" => "Russian",
        "uk" | "ukr" => "Ukrainian",
        "ar" | "ara" => "Arabic",
        "hi" | "hin" => "Hindi",
        "ml" | "mal" => "Malayalam",
        "ta" | "tam" => "Tamil",
        "te" | "tel" => "Telugu",
        "ja" | "jpn" => "Japanese",
        "ko" | "kor" => "Korean",
        "zh" | "zho" | "chi" => "Chinese",
        "tr" | "tur" => "Turkish",
        "und" => "Unknown language",
        _ => return code.to_string(),
    };
    n.into()
}

pub fn chapters(v: &Value) -> Vec<Chapter> {
    let list: Vec<Chapter> = v["chapters"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let (start, end) = (c["start_time"].as_f64()?, c["end_time"].as_f64()?);
            (end > start).then(|| Chapter { title: c["title"].as_str().unwrap_or("").trim().chars().take(160).collect(), start, end })
        })
        .take(400)
        .collect();
    // One chapter is the whole video.
    if list.len() > 1 { list } else { Vec::new() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_a_page_offers_is_read_without_the_translations() {
        let v = json!({
            "language": "en",
            "subtitles": {"it": [{"ext": "vtt", "name": "Italian"}], "live_chat": [{"ext": "json"}], "mal": [{"ext": "vtt"}], "xx": []},
            "automatic_captions": {"en-orig": [{"ext": "vtt", "name": "English (Original)"}], "en": [{"ext": "vtt", "name": "English"}], "de": [{"ext": "vtt", "name": "German"}]},
            "chapters": [{"start_time": 0.0, "end_time": 60.0, "title": "Intro"}, {"start_time": 60.0, "end_time": 90.5, "title": " The sea "}]
        });
        let s = subtitles(&v);
        assert_eq!(s.iter().map(|s| (s.lang.as_str(), s.name.as_str(), s.auto)).collect::<Vec<_>>(), [("it", "Italian", false), ("mal", "Malayalam", false), ("en", "English", true)]);
        assert_eq!(chapters(&v)[1], Chapter { title: "The sea".into(), start: 60.0, end: 90.5 });
        assert!(chapters(&json!({"chapters": [{"start_time": 0, "end_time": 9, "title": "all"}]})).is_empty());
    }

    #[test]
    fn only_what_makes_sense_reaches_the_command() {
        let e = |v: Value| serde_json::from_value::<MediaExtras>(v).unwrap().checked();
        assert!(e(json!({"from": 0})).unwrap().is_empty());
        assert!(e(json!({"from": 20, "to": 10})).is_err());
        assert!(e(json!({"subtitles": ["it; rm -rf"]})).is_err() && e(json!({"subtitles": ["--exec"]})).is_err());
        let a = e(json!({"from": 61.5, "to": 90, "subtitles": ["it", "en-orig"], "chapters": true})).unwrap().args(false, Path::new("/s")).join(" ");
        assert!(a.starts_with("--download-sections *61.500-90.000 --write-subs --write-auto-subs --sub-langs it,en-orig --convert-subs srt --split-chapters -o chapter:"), "{a}");
        assert!(e(json!({"subtitles": ["it"]})).unwrap().args(false, Path::new("/s")).contains(&"--embed-subs".to_string()));
        assert!(!e(json!({"subtitles": ["it"], "beside": true})).unwrap().args(false, Path::new("/s")).contains(&"--embed-subs".to_string()));
        assert_eq!(e(json!({"from": 61.5, "subtitles": ["it"], "chapters": true})).unwrap().said(4).unwrap(), "from 1:01.5, subtitles it, 4 chapters in a folder");
    }

    #[test]
    fn the_words_of_a_piece_come_at_its_own_times() {
        let srt = "1\r\n00:00:01,000 --> 00:00:04,000\r\nSi parte dal porto.\r\n\r\n2\r\n00:01:06,000 --> 00:01:09,500\r\nIl mare\r\nè calmo.\r\n\r\n3\r\n00:02:00,000 --> 00:02:03,000\r\nFine.\r\n";
        assert_eq!(moved(srt, 2.0, Some(68.0)), "1\n00:00:00,000 --> 00:00:02,000\nSi parte dal porto.\n\n2\n00:01:04,000 --> 00:01:06,000\nIl mare\nè calmo.\n\n");
        assert_eq!(moved("nothing here", 1.0, None), "");
    }

    #[test]
    fn what_comes_beside_the_file_stays_beside_it() {
        let d = tempfile::tempdir().unwrap();
        let (st, lib) = (d.path().join("st"), d.path().join("lib"));
        std::fs::create_dir_all(st.join("chapters")).unwrap();
        std::fs::create_dir_all(&lib).unwrap();
        for f in ["Il mare. Parte 1.it.srt", "chapters/01 Intro.mp4", "chapters/02 Fine.mp4"] {
            std::fs::write(st.join(f), "x").unwrap();
        }
        std::fs::write(lib.join("Il mare.mp4"), "film").unwrap();
        let e = MediaExtras { subtitles: vec!["it".into()], beside: true, chapters: true, ..Default::default() };
        assert_eq!(e.bring_home(&st, &lib.join("Il mare.mp4")).len(), 3);
        assert!(lib.join("Il mare.it.srt").is_file() && lib.join("Il mare chapters/02 Fine.mp4").is_file());
    }
}
