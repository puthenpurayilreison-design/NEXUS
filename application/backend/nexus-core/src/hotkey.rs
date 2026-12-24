//! The keys that open NEXUS from any program: "Ctrl+Alt+N". Read here, given to Windows by the window
//! (`nexus-host/src/win32_around.rs`).

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Keys {
    /// As Windows wants them: 1 Alt, 2 Ctrl, 4 Shift, 8 Windows.
    pub with: u32,
    /// The number of the key.
    pub key: u32,
}

const NAMED: &[(&str, u32)] = &[("Space", 0x20), ("PageUp", 0x21), ("PageDown", 0x22), ("End", 0x23), ("Home", 0x24), ("Left", 0x25), ("Up", 0x26), ("Right", 0x27), ("Down", 0x28), ("Insert", 0x2D)];

/// `None` when it is not a shortcut for the whole computer: a key alone, or with only one of Ctrl, Alt and Shift, belongs to
/// the program in front (Ctrl+C, Alt+F).
pub fn parse(said: &str) -> Option<Keys> {
    let (mut with, mut key) = (0u32, None);
    for part in said.split('+').map(str::trim) {
        let bit = match part.to_ascii_lowercase().as_str() {
            "alt" => 1,
            "ctrl" => 2,
            "shift" => 4,
            "win" => 8,
            _ => 0,
        };
        if bit != 0 {
            with |= bit;
            continue;
        }
        if key.is_some() {
            return None;
        }
        let one = part.as_bytes();
        key = Some(match one {
            [c] if c.is_ascii_alphanumeric() => u32::from(c.to_ascii_uppercase()),
            [b'F' | b'f', rest @ ..] if !rest.is_empty() && rest.iter().all(u8::is_ascii_digit) => {
                let n: u32 = part[1..].parse().ok().filter(|n| (1..=24).contains(n))?;
                0x6F + n
            }
            _ => NAMED.iter().find(|(n, _)| n.eq_ignore_ascii_case(part))?.1,
        });
    }
    let key = key?;
    let only_for_this = (0x7C..=0x87).contains(&key); // F13 to F24 are on no keyboard by chance
    (with & 8 != 0 || with.count_ones() >= 2 || only_for_this).then_some(Keys { with, key })
}

/// The same keys, written always in the same way. Empty stays empty.
pub fn tidy(said: &str) -> Option<String> {
    if said.trim().is_empty() {
        return Some(String::new());
    }
    let k = parse(said)?;
    let mut out: Vec<String> = [(8, "Win"), (2, "Ctrl"), (1, "Alt"), (4, "Shift")].iter().filter(|(b, _)| k.with & b != 0).map(|(_, n)| n.to_string()).collect();
    out.push(match k.key {
        0x70..=0x87 => format!("F{}", k.key - 0x6F),
        c @ (0x30..=0x39 | 0x41..=0x5A) => char::from(c as u8).to_string(),
        n => NAMED.iter().find(|(_, v)| *v == n)?.0.to_string(),
    });
    Some(out.join("+"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_for_the_whole_computer() {
        assert_eq!(parse("Ctrl+Alt+N"), Some(Keys { with: 3, key: 0x4E }));
        assert_eq!(parse(" win + alt + space "), Some(Keys { with: 9, key: 0x20 }));
        assert_eq!(parse("Ctrl+Shift+F12"), Some(Keys { with: 6, key: 0x7B }));
        assert_eq!(parse("F13"), Some(Keys { with: 0, key: 0x7C }));
        assert_eq!(parse("Win+7"), Some(Keys { with: 8, key: 0x37 }));
        for no in ["", "N", "Ctrl+C", "Alt+F", "Shift+A", "F5", "Ctrl+Alt", "Ctrl+Alt+N+M", "Ctrl+Alt+F25", "Ctrl+Alt+€", "Ctrl+Alt+Delete", "Ctrl+Alt+"] {
            assert_eq!(parse(no), None, "{no}");
        }
    }

    #[test]
    fn written_always_the_same() {
        assert_eq!(tidy("alt+CTRL+n").as_deref(), Some("Ctrl+Alt+N"));
        assert_eq!(tidy("shift+win+pagedown").as_deref(), Some("Win+Shift+PageDown"));
        assert_eq!(tidy("ctrl+shift+f5").as_deref(), Some("Ctrl+Shift+F5"));
        assert_eq!(tidy("  ").as_deref(), Some(""));
        assert_eq!(tidy("Ctrl+C"), None);
    }
}
