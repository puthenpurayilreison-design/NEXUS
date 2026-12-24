//! What is found in a file, in the shape the page shows: single fields, and the four things that matter
//! most (when, with what, by whom, where). Nothing here is ever made up: what is worked out says so.

use super::kind::Kind;
use serde::{Deserialize, Serialize};

/// What a field tells about a person. Also what can be chosen to be taken out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Sort {
    Location,
    Device,
    Author,
    Time,
    Identifier,
    Thumbnail,
    Software,
    Camera,
    Comment,
    Document,
    Hidden,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Group {
    Camera,
    Image,
    Video,
    Audio,
    Document,
    Office,
    Text,
    Archive,
    Technical,
    Privacy,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Field {
    /// Stable: `exif.0110`, `xmp.dc:creator`, `pdf.Author`.
    pub id: String,
    pub group: Group,
    pub label: String,
    /// As it is called in the file itself.
    pub name: String,
    pub value: String,
    /// What the value means, where it is not plain.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meaning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort: Option<Sort>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum When {
    Captured,
    Digitized,
    Created,
    Modified,
    Printed,
    Gps,
    /// The date the file system gives. It changes with every copy, and is never the date of a photo.
    File,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ZoneFrom {
    Written,
    /// From the difference between the clock of the camera and the time of the satellites.
    Worked,
    Utc,
    Unknown,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KeyDate {
    pub role: When,
    /// As on the clock of the device: `2024-06-01T12:33:21`.
    pub at: String,
    pub zone: Option<String>,
    pub zone_from: ZoneFrom,
    pub source: String,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Fact {
    pub label: String,
    pub value: String,
    pub source: String,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Place {
    pub lat: f64,
    pub lon: f64,
    pub altitude: Option<f64>,
    /// Degrees from north, and whether true or magnetic.
    pub direction: Option<f64>,
    pub direction_ref: Option<String>,
    pub accuracy_m: Option<f64>,
    pub at: Option<String>,
    pub source: String,
}
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Key {
    pub dates: Vec<KeyDate>,
    pub device: Vec<Fact>,
    pub author: Vec<Fact>,
    pub place: Option<Place>,
    /// A place written in words (IPTC, XMP), which is not the same as a point on the map.
    pub place_words: Vec<Fact>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Note {
    /// `good`, `warn`, `info`.
    pub tone: &'static str,
    pub text: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Cleaning {
    pub able: bool,
    /// The picture, the sound or the words are not touched.
    pub lossless: bool,
    /// What cannot be taken out of this kind of file, or why nothing can.
    pub limits: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub kind: Kind,
    /// The name ends as this kind of file does.
    pub fits: bool,
    pub sha256: String,
    pub fields: Vec<Field>,
    pub key: Key,
    pub notes: Vec<Note>,
    pub cleaning: Cleaning,
    /// Sealed provenance (C2PA), when there is any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seal: Option<super::c2pa::Seal>,
    /// A small picture found in the file itself, for kinds a browser cannot draw.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    /// Names of programs that make pictures, where the file itself says one of them made it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub said_ai: Vec<Fact>,
}

/// Longer values are cut for the page; the report has them whole.
const MOST: usize = 4000;
const MOST_FIELDS: usize = 1500;

impl Found {
    pub fn new(id: &str, name: &str, size: u64, kind: Kind, fits: bool) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            size,
            kind,
            fits,
            sha256: String::new(),
            fields: vec![],
            key: Key::default(),
            notes: vec![],
            cleaning: Cleaning::default(),
            seal: None,
            preview: None,
            said_ai: vec![],
        }
    }

    /// Adds a field, unless it is empty or already there.
    pub fn add(&mut self, id: impl Into<String>, group: Group, label: &str, name: &str, value: impl Into<String>, sort: Option<Sort>) -> &mut Self {
        self.say(id, group, label, name, value, None, sort)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn say(&mut self, id: impl Into<String>, group: Group, label: &str, name: &str, value: impl Into<String>, meaning: Option<String>, sort: Option<Sort>) -> &mut Self {
        let id = id.into();
        let value = plain(&value.into());
        if value.is_empty() || self.fields.len() >= MOST_FIELDS {
            return self;
        }
        if self.fields.iter().any(|f| f.id == id && f.value == value) {
            return self;
        }
        self.fields.push(Field {
            id,
            group,
            label: label.into(),
            name: name.into(),
            meaning: meaning.map(|m| plain(&m)).filter(|m| !m.is_empty() && *m != value),
            value,
            sort,
        });
        self
    }

    pub fn note(&mut self, tone: &'static str, text: impl Into<String>) {
        let text = text.into();
        if !self.notes.iter().any(|n| n.text == text) {
            self.notes.push(Note { tone, text });
        }
    }

    pub fn date(&mut self, d: KeyDate) {
        if !self.key.dates.iter().any(|x| x.role == d.role && x.at == d.at) {
            self.key.dates.push(d);
        }
    }

    pub fn device(&mut self, label: &str, value: &str, source: &str) {
        fact(&mut self.key.device, label, value, source);
    }
    pub fn author(&mut self, label: &str, value: &str, source: &str) {
        fact(&mut self.key.author, label, value, source);
    }
    pub fn place_words(&mut self, label: &str, value: &str, source: &str) {
        fact(&mut self.key.place_words, label, value, source);
    }

    /// The date of the file system, last: it says when this copy was written.
    pub fn sort_out(&mut self) {
        self.key.dates.sort_by_key(|d| d.role);
    }
}

fn fact(list: &mut Vec<Fact>, label: &str, value: &str, source: &str) {
    let value = plain(value);
    if value.is_empty() || list.iter().any(|f| f.label == label && f.value.eq_ignore_ascii_case(&value)) {
        return;
    }
    list.push(Fact {
        label: label.into(),
        value,
        source: source.into(),
    });
}

/// One line of readable text: no control characters, nothing that turns the direction of the words round.
pub fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len().min(MOST));
    for c in s.trim_matches(|c: char| c == '\0' || c.is_whitespace()).chars() {
        if out.len() >= MOST {
            out.push('…');
            break;
        }
        match c {
            '\n' | '\t' => out.push(c),
            '\r' | '\0' => {}
            c if c.is_control() => out.push('\u{FFFD}'),
            '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => {}
            c => out.push(c),
        }
    }
    out
}

pub fn bytes_text(n: u64) -> String {
    const U: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let (mut v, mut u) = (n as f64, 0);
    while v >= 1024.0 && u < 4 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 {
        format!("{n} B")
    } else {
        format!("{v:.1} {}", U[u])
    }
}

/// `2024:06:01 12:33:21`, `2024-06-01T12:33:21+02:00`, `D:20240601123321+02'00'`, `20240601T123321`: the parts, or nothing.
pub fn moment(raw: &str) -> Option<(String, Option<String>)> {
    let s = raw.trim().trim_start_matches("D:").trim();
    // Year, month and day first; then what follows of the time.
    let digits: Vec<u8> = s.bytes().filter(u8::is_ascii_digit).collect();
    if digits.len() < 4 || !s.as_bytes().first()?.is_ascii_digit() {
        return None;
    }
    // Where the zone begins: a sign or a Z after the day.
    let from = s.char_indices().skip(8).find(|(i, c)| (*c == '+' || *c == 'Z' || *c == 'z' || (*c == '-' && *i > 9)) && s[..*i].bytes().filter(u8::is_ascii_digit).count() >= 8).map(|(i, _)| i);
    let (body, zone) = match from {
        Some(i) => (&s[..i], Some(&s[i..])),
        None => (s, None),
    };
    let body = body.split('.').next().unwrap_or(body);
    let d: Vec<u8> = body.bytes().filter(u8::is_ascii_digit).collect();
    let n = |a: usize, b: usize, or: u32| -> Option<u32> {
        if d.len() < b {
            return Some(or);
        }
        std::str::from_utf8(&d[a..b]).ok()?.parse().ok()
    };
    let (y, mo, da, h, mi, se) = (n(0, 4, 0)?, n(4, 6, 1)?, n(6, 8, 1)?, n(8, 10, 0)?, n(10, 12, 0)?, n(12, 14, 0)?);
    chrono::NaiveDate::from_ymd_opt(y as i32, mo, da)?.and_hms_opt(h, mi, se.min(59))?;
    if !(1800..=2200).contains(&y) {
        return None;
    }
    let zone = zone.and_then(|z| {
        if z.starts_with(['Z', 'z']) {
            return Some("+00:00".to_string());
        }
        let d: String = z.chars().filter(char::is_ascii_digit).take(4).collect();
        let (h, m) = (d.get(0..2)?, d.get(2..4).unwrap_or("00"));
        (h.parse::<u32>().ok()? <= 14 && m.parse::<u32>().ok()? < 60).then(|| format!("{}{h}:{m}", &z[..1]))
    });
    let at = if d.len() >= 10 { format!("{y:04}-{mo:02}-{da:02}T{h:02}:{mi:02}:{se:02}") } else { format!("{y:04}-{mo:02}-{da:02}") };
    Some((at, zone))
}

/// A date from words in a file, ready for the first screen.
pub fn key_date(role: When, raw: &str, source: &str) -> Option<KeyDate> {
    let (at, zone) = moment(raw)?;
    let zone_from = if zone.is_some() { ZoneFrom::Written } else { ZoneFrom::Unknown };
    Some(KeyDate {
        role,
        at,
        zone,
        zone_from,
        source: source.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_in_every_way_they_are_written() {
        let m = |s: &str| moment(s).map(|(a, z)| format!("{a}{}", z.unwrap_or_default()));
        assert_eq!(m("2024:06:01 12:33:21").as_deref(), Some("2024-06-01T12:33:21"));
        assert_eq!(m("2024-06-01T12:33:21+02:00").as_deref(), Some("2024-06-01T12:33:21+02:00"));
        assert_eq!(m("2024-06-01T10:33:21Z").as_deref(), Some("2024-06-01T10:33:21+00:00"));
        assert_eq!(m("2024-06-01T10:33:21.123-0530").as_deref(), Some("2024-06-01T10:33:21-05:30"));
        assert_eq!(m("D:20240601123321+02'00'").as_deref(), Some("2024-06-01T12:33:21+02:00"));
        assert_eq!(m("D:20240601").as_deref(), Some("2024-06-01"));
        assert_eq!(m("2024").as_deref(), Some("2024-01-01"));
        for bad in ["", "0000:00:00 00:00:00", "    :  :     :  :  ", "2024:13:41 12:00:00", "yesterday", "9999:99:99"] {
            assert_eq!(m(bad), None, "{bad}");
        }
    }

    #[test]
    fn values_become_one_readable_text() {
        assert_eq!(plain("  Canon\0\0 "), "Canon");
        assert_eq!(plain("a\u{202E}gpj.exe"), "agpj.exe");
        assert_eq!(plain("a\u{7}b"), "a\u{FFFD}b");
    }
}
