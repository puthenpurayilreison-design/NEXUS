//! Names of files that come from outside: an address, a server, a mail, a title. One rule for
//! all of them, so that the file can be made on Windows too and its name says what it is.

/// Characters that nobody sees and that change what is read: with U+202E `photo\u{202E}gpj.exe`
/// looks like `photoexe.jpg`.
pub fn is_hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')
}

/// `CON`, `NUL`, `COM1`: names that Windows keeps for itself, with any extension.
pub fn is_reserved(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.ends_with(|c: char| ('1'..='9').contains(&c)))
}

/// A name that every disk takes: no folder in it, no forbidden or hidden character, at most
/// `most` bytes with its extension kept. `None` when nothing is left.
pub fn safe(raw: &str, most: usize) -> Option<String> {
    let clean: String = raw
        .chars()
        // An emoji made of parts is held together by U+200D: that one stays.
        .filter(|c| !is_hidden(*c) || *c == '\u{200D}')
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c => c,
        })
        .collect();
    let clean = clean.trim_matches(['.', ' ']);
    if clean.chars().all(|c| c == '_' || c == '\u{200D}') {
        return None;
    }
    let whole = if is_reserved(clean) {
        format!("_{clean}")
    } else {
        clean.to_string()
    };
    Some(cut(&whole, most))
}

/// Shorter, with the extension and with whole letters.
fn cut(name: &str, most: usize) -> String {
    if name.len() <= most {
        return name.to_string();
    }
    let (stem, end) = match name.rfind('.') {
        Some(dot) if dot > 0 && name.len() - dot <= 16 => name.split_at(dot),
        _ => (name, ""),
    };
    let mut at = most.saturating_sub(end.len()).min(stem.len());
    while !stem.is_char_boundary(at) {
        at -= 1;
    }
    format!(
        "{}{end}",
        stem[..at].trim_end_matches(['.', ' ', '\u{200D}'])
    )
}

/// The first free name in a folder: `a.txt`, `a (2).txt`, `a (3).txt`…
pub fn free(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let (stem, end) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    (1..)
        .map(|n| match n {
            1 => dir.join(name),
            n => dir.join(format!("{stem} ({n}){end}")),
        })
        .find(|p| !p.exists())
        .expect("there is always a next number")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_from_outside_can_always_be_a_file() {
        let dir = tempfile::tempdir().unwrap();
        for raw in [
            "résumé 🙂.pdf",
            "../../etc/passwd",
            "..\\..\\evil.exe",
            "CON.txt",
            "com1",
            "a\r\nb\t.zip",
            "photo\u{202E}gpj.exe",
            "name. . .",
            &format!("{}.tar.gz", "è".repeat(300)),
            &"🙂".repeat(200),
        ] {
            let name = safe(raw, 180).unwrap();
            assert!(name.len() <= 180 && !is_reserved(&name), "{name:?}");
            assert!(!name.contains(['/', '\\', '\n', '\u{202E}']), "{name:?}");
            std::fs::write(dir.path().join(&name), "x").unwrap();
        }
        assert_eq!(safe("photo\u{202E}gpj.exe", 180).unwrap(), "photogpj.exe");
        assert_eq!(safe("CON.txt", 180).unwrap(), "_CON.txt");
        assert_eq!(safe("👨‍👩‍👧.png", 180).unwrap(), "👨‍👩‍👧.png");
        assert!(
            safe(&format!("{}.zip", "a".repeat(400)), 180)
                .unwrap()
                .ends_with(".zip")
        );
        for nothing in ["", " ", "...", "///", "\u{202E}"] {
            assert_eq!(safe(nothing, 180), None, "{nothing:?}");
        }
    }
}
