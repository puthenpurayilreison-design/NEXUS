//! What newspapers write into photos (IPTC, inside a Photoshop block): who, where, what for.

use super::found::{Found, Group, Sort, When, key_date};

/// Parts of a Photoshop block: number, and where its data lies.
pub fn blocks(b: &[u8]) -> Vec<(u16, std::ops::Range<usize>)> {
    let mut out = vec![];
    let mut i = 0;
    while i + 12 <= b.len() && matches!(&b[i..i + 4], b"8BIM" | b"MeSa" | b"PHUT" | b"AgHg" | b"DCSR") {
        let id = u16::from_be_bytes([b[i + 4], b[i + 5]]);
        // A name with its length in front, padded to an even number.
        let name = (b[i + 6] as usize + 2) & !1;
        let at = i + 6 + name;
        let Some(len) = b.get(at..at + 4).map(|l| u32::from_be_bytes([l[0], l[1], l[2], l[3]]) as usize) else { break };
        let (from, to) = (at + 4, at + 4 + len);
        if to > b.len() {
            break;
        }
        out.push((id, from..to));
        i = to + (len & 1);
    }
    out
}

/// Single entries: record, number, and where the value lies; `whole` is with its head.
pub struct Entry {
    pub record: u8,
    pub number: u8,
    pub value: std::ops::Range<usize>,
    pub whole: std::ops::Range<usize>,
}
pub fn entries(b: &[u8]) -> Vec<Entry> {
    let mut out = vec![];
    let mut i = 0;
    while i + 5 <= b.len() {
        if b[i] != 0x1C {
            i += 1;
            continue;
        }
        let len = u16::from_be_bytes([b[i + 3], b[i + 4]]) as usize;
        // Very long values say first how long their length is: nobody writes them in photos.
        if len & 0x8000 != 0 || i + 5 + len > b.len() {
            break;
        }
        out.push(Entry {
            record: b[i + 1],
            number: b[i + 2],
            value: i + 5..i + 5 + len,
            whole: i..i + 5 + len,
        });
        i += 5 + len;
    }
    out
}

pub fn known(number: u8) -> (&'static str, &'static str, Group, Option<Sort>) {
    use Group::{Image, Privacy, Technical};
    let (place, author, time, words) = (Some(Sort::Location), Some(Sort::Author), Some(Sort::Time), Some(Sort::Comment));
    match number {
        5 => ("Title", "ObjectName", Image, words),
        25 => ("Keyword", "Keywords", Image, words),
        26 => ("Place code", "ContentLocationCode", Privacy, place),
        27 => ("Place", "ContentLocationName", Privacy, place),
        40 => ("Instructions", "SpecialInstructions", Image, words),
        55 => ("Date taken", "DateCreated", Technical, time),
        60 => ("Time taken", "TimeCreated", Technical, time),
        62 => ("Date digitized", "DigitalCreationDate", Technical, time),
        63 => ("Time digitized", "DigitalCreationTime", Technical, time),
        65 => ("Program", "OriginatingProgram", Technical, Some(Sort::Software)),
        80 => ("Photographer", "By-line", Privacy, author),
        85 => ("Role of the photographer", "By-lineTitle", Privacy, author),
        90 => ("City", "City", Privacy, place),
        92 => ("Part of the city", "Sub-location", Privacy, place),
        95 => ("Region", "Province-State", Privacy, place),
        100 => ("Country code", "Country-PrimaryLocationCode", Privacy, place),
        101 => ("Country", "Country-PrimaryLocationName", Privacy, place),
        105 => ("Headline", "Headline", Image, words),
        110 => ("Credit", "Credit", Privacy, author),
        115 => ("Source", "Source", Privacy, author),
        116 => ("Copyright", "CopyrightNotice", Privacy, author),
        118 => ("Contact", "Contact", Privacy, author),
        120 => ("Caption", "Caption-Abstract", Image, words),
        122 => ("Writer of the caption", "Writer-Editor", Privacy, author),
        _ => ("Other field", "", Technical, None),
    }
}

pub fn read(b: &[u8], found: &mut Found) {
    let list = entries(b);
    let of = |n: u8| list.iter().find(|e| e.record == 2 && e.number == n).map(|e| crate::documents::decode(&b[e.value.clone()]));
    for e in list.iter().filter(|e| e.record == 2 && e.number != 0) {
        let (label, name, group, sort) = known(e.number);
        let name = if name.is_empty() { format!("IPTC 2:{:03}", e.number) } else { format!("IPTC {name} (2:{:03})", e.number) };
        found.add(format!("iptc.{:03}", e.number), group, label, &name, crate::documents::decode(&b[e.value.clone()]), sort);
    }
    for (n, label, source) in [(80, "Photographer", "IPTC By-line"), (110, "Credit", "IPTC Credit"), (116, "Copyright", "IPTC CopyrightNotice"), (118, "Contact", "IPTC Contact")] {
        // A photo can have more than one photographer.
        for e in list.iter().filter(|e| e.record == 2 && e.number == n) {
            found.author(label, &crate::documents::decode(&b[e.value.clone()]), source);
        }
    }
    for (n, label, source) in [(92, "Part of the city", "IPTC Sub-location"), (90, "City", "IPTC City"), (95, "Region", "IPTC Province-State"), (101, "Country", "IPTC Country")] {
        if let Some(v) = of(n) {
            found.place_words(label, &v, source);
        }
    }
    if let Some(day) = of(55) {
        // `20240601` and `123321+0200`, in two fields.
        let time = of(60).unwrap_or_default();
        if let Some(d) = key_date(When::Captured, &format!("{day}{}{time}", if time.is_empty() { "" } else { "T" }), "IPTC DateCreated") {
            if !found.key.dates.iter().any(|x| x.role == When::Captured) {
                found.date(d);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn one(n: u8, v: &str) -> Vec<u8> {
        let mut o = vec![0x1C, 2, n];
        o.extend((v.len() as u16).to_be_bytes());
        o.extend(v.as_bytes());
        o
    }
    #[test]
    fn names_places_and_dates() {
        let mut b = vec![];
        for (n, v) in [(80, "Ada Rossi"), (90, "Ravenna"), (101, "Italia"), (55, "20240601"), (60, "123321+0200")] {
            b.extend(one(n, v));
        }
        let mut f = Found::new("x", "x.jpg", 1, super::super::kind::UNKNOWN, true);
        read(&b, &mut f);
        assert_eq!(f.key.author[0].value, "Ada Rossi");
        assert_eq!(f.key.place_words.len(), 2);
        assert_eq!((f.key.dates[0].at.as_str(), f.key.dates[0].zone.as_deref()), ("2024-06-01T12:33:21", Some("+02:00")));
        // Cut in the middle: what is whole is read, and nothing breaks.
        assert_eq!(entries(&b[..b.len() - 4]).len(), 4);
        let mut p = b"8BIM\x04\x04\0\0".to_vec();
        p.extend((b.len() as u32).to_be_bytes());
        p.extend(&b);
        assert_eq!(blocks(&p)[0].0, 0x0404);
        assert!(blocks(&p[..20]).is_empty());
    }
}
