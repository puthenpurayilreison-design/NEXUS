//! Private Vault: the codes with six numbers that change every thirty seconds (2FA, RFC 6238). Reads the key a site gives, as letters, as a link, as
//! the picture of its QR code, or as the code with which Google Authenticator hands over all its keys at once.
use super::{VaultManager, invalid};
use crate::error::NexusResult;
use ring::hmac;
use serde::Serialize;
use zeroize::Zeroizing;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Hash {
    Sha1,
    Sha256,
    Sha512,
}
/// One key, with what the site says about it.
pub struct Key {
    secret: Zeroizing<Vec<u8>>,
    hash: Hash,
    digits: u32,
    period: u64,
    /// Steam writes five letters instead of numbers.
    steam: bool,
    pub title: String,
    pub user: String,
}
#[derive(Serialize, Clone)]
pub struct Code {
    pub code: String,
    /// The one after this.
    pub next: String,
    pub left_ms: u64,
    pub period_ms: u64,
}
#[derive(Serialize)]
pub struct ItemCode {
    pub id: String,
    #[serde(flatten)]
    pub code: Code,
}
#[derive(Serialize)]
pub struct Read {
    pub title: String,
    pub user: String,
    /// The key as a link: this is what is kept.
    pub otp: String,
    #[serde(flatten)]
    pub code: Code,
}

const LETTERS: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEAM: &[u8; 26] = b"23456789BCDFGHJKMNPQRTVWXY";

fn from_base32(text: &str) -> Option<Vec<u8>> {
    let (mut out, mut hold, mut bits) = (vec![], 0u32, 0);
    for c in text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'-' && *c != b'=') {
        let v = LETTERS.iter().position(|l| *l == c.to_ascii_uppercase())? as u32;
        hold = (hold << 5 | v) & 0xFFFF;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((hold >> bits) as u8);
        }
    }
    Some(out)
}
fn to_base32(data: &[u8]) -> String {
    let (mut out, mut hold, mut bits) = (String::new(), 0u32, 0);
    for b in data {
        hold = (hold << 8 | *b as u32) & 0xFFFF;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(LETTERS[(hold >> bits & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(LETTERS[(hold << (5 - bits) & 31) as usize] as char);
    }
    out
}
fn escaped(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>().replace('+', "%20")
}

/// "abcde-12345", one or several: what GitHub and others give for the day the phone is lost. Other pages make six numbers also out
/// of these, and no site lets anybody in with them.
fn recovery(text: &str) -> bool {
    let hex = |p: &str| p.len() == 5 && p.bytes().all(|c| c.is_ascii_hexdigit());
    let mut words = text.split(|c: char| !c.is_ascii_alphanumeric() && c != '-').filter(|w| !w.is_empty()).peekable();
    words.peek().is_some() && words.all(|w| w.split_once('-').is_some_and(|(a, b)| hex(a) && hex(b)))
}

impl Key {
    /// One key, from whatever a site shows.
    pub fn read(text: &str) -> NexusResult<Key> {
        let mut all = Self::all(text)?;
        if all.len() == 1 { Ok(all.remove(0)) } else { Err(invalid("There are several keys in it. Bring them in with “Bring 2FA keys” in the menu of the vault.")) }
    }

    pub fn all(text: &str) -> NexusResult<Vec<Key>> {
        let t = text.trim();
        let low = t.to_ascii_lowercase();
        if low.starts_with("otpauth-migration:") {
            return handed_over(t);
        }
        if low.starts_with("otpauth:") {
            return Ok(vec![Self::link_read(t)?]);
        }
        let plain = |secret: &str, steam: bool| -> NexusResult<Vec<Key>> {
            if (6..=8).contains(&secret.len()) && secret.bytes().all(|c| c.is_ascii_digit()) {
                return Err(invalid("This is a code, not the key. The site shows the key as letters, next to its QR code."));
            }
            if recovery(secret) {
                return Err(invalid("These are recovery codes, not the key. Each works once, in the place of the six numbers."));
            }
            let bytes = from_base32(secret).filter(|b| b.len() >= 5).ok_or_else(|| invalid("This is not a 2FA key. It is made of letters and the numbers from 2 to 7."))?;
            Ok(vec![Key { secret: Zeroizing::new(bytes), hash: Hash::Sha1, digits: if steam { 5 } else { 6 }, period: 30, steam, title: if steam { "Steam".into() } else { String::new() }, user: String::new() }])
        };
        match low.strip_prefix("steam://") {
            Some(_) => plain(&t[8..], true),
            None => plain(t, false),
        }
    }

    fn link_read(t: &str) -> NexusResult<Key> {
        let u = url::Url::parse(t).map_err(|_| invalid("This link is cut off. Copy it again from the site."))?;
        match u.host_str().map(str::to_ascii_lowercase).as_deref() {
            Some("totp") | Some("steam") => {}
            Some("hotp") => return Err(invalid("This key counts how often it was used, not the time. NEXUS cannot make its codes.")),
            _ => return Err(invalid("This link has no 2FA key in it.")),
        }
        let get = |k: &str| u.query_pairs().find(|(n, _)| n.eq_ignore_ascii_case(k)).map(|(_, v)| v.into_owned());
        let secret = get("secret").and_then(|s| from_base32(&s)).filter(|b| b.len() >= 5).ok_or_else(|| invalid("This link has no 2FA key in it."))?;
        let label = urlencoding(u.path().trim_start_matches('/'));
        let (before, user) = match label.split_once(':') {
            Some((a, b)) => (a.trim().to_string(), b.trim().to_string()),
            None => (String::new(), label.trim().to_string()),
        };
        let title = get("issuer").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or(before);
        let steam = title.eq_ignore_ascii_case("steam") && get("digits").as_deref() == Some("5") || u.host_str() == Some("steam") || get("encoder").is_some_and(|e| e.eq_ignore_ascii_case("steam"));
        let hash = match get("algorithm").unwrap_or_default().to_ascii_uppercase().replace(['-', '_'], "").trim_start_matches("HMAC") {
            "" | "SHA1" => Hash::Sha1,
            "SHA256" => Hash::Sha256,
            "SHA512" => Hash::Sha512,
            _ => return Err(invalid("This site makes its codes in a way NEXUS does not know.")),
        };
        let digits = get("digits").and_then(|d| d.parse().ok()).unwrap_or(6);
        let period = get("period").and_then(|d| d.parse().ok()).unwrap_or(30);
        if !(5..=10).contains(&digits) || !(5..=600).contains(&period) {
            return Err(invalid("This link is not one of a site: its numbers make no sense."));
        }
        Ok(Key { secret: Zeroizing::new(secret), hash, digits, period, steam, title, user })
    }

    /// The key as one link, the same however it came: only this is kept.
    pub fn link(&self) -> String {
        let label = match (self.title.is_empty(), self.user.is_empty()) {
            (false, false) => format!("{}:{}", escaped(&self.title), escaped(&self.user)),
            (false, true) => escaped(&self.title),
            _ => escaped(&self.user),
        };
        let mut l = format!("otpauth://totp/{label}?secret={}", to_base32(&self.secret));
        if !self.title.is_empty() {
            l += &format!("&issuer={}", escaped(&self.title));
        }
        if self.hash != Hash::Sha1 {
            l += &format!("&algorithm={}", if self.hash == Hash::Sha256 { "SHA256" } else { "SHA512" });
        }
        if self.digits != 6 {
            l += &format!("&digits={}", self.digits);
        }
        if self.period != 30 {
            l += &format!("&period={}", self.period);
        }
        if self.steam {
            l += "&encoder=steam";
        }
        l
    }

    /// The code of one stretch of time (RFC 4226, 5.3).
    fn step(&self, n: u64) -> String {
        let with = match self.hash {
            Hash::Sha1 => hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY,
            Hash::Sha256 => hmac::HMAC_SHA256,
            Hash::Sha512 => hmac::HMAC_SHA512,
        };
        let tag = hmac::sign(&hmac::Key::new(with, &self.secret), &n.to_be_bytes());
        let t = tag.as_ref();
        let at = (t[t.len() - 1] & 15) as usize;
        let mut v = u32::from_be_bytes([t[at] & 0x7F, t[at + 1], t[at + 2], t[at + 3]]) as u64;
        if self.steam {
            return (0..self.digits).map(|_| { let c = STEAM[(v % 26) as usize] as char; v /= 26; c }).collect();
        }
        format!("{:0w$}", v % 10u64.pow(self.digits), w = self.digits as usize)
    }

    pub fn at(&self, ms: u64) -> Code {
        let period = self.period * 1000;
        let n = ms / period;
        Code { code: self.step(n), next: self.step(n + 1), left_ms: period - ms % period, period_ms: period }
    }
}

fn urlencoding(s: &str) -> String {
    let (mut out, b, mut i) = (vec![], s.as_bytes(), 0);
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What Google Authenticator writes in the code with which it moves to another phone: a list of accounts, as Protocol Buffers.
fn handed_over(t: &str) -> NexusResult<Vec<Key>> {
    let no = || invalid("This is not the whole code of Google Authenticator.");
    let u = url::Url::parse(t).map_err(|_| no())?;
    let data = u.query_pairs().find(|(k, _)| k == "data").map(|(_, v)| v.replace(' ', "+")).ok_or_else(no)?;
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, data.trim()).map_err(|_| no())?;
    let mut out = vec![];
    let mut counting = 0;
    for (n, v) in parts(&bytes).ok_or_else(no)? {
        let (1, Part::Bytes(one)) = (n, v) else { continue };
        let mut k = Key { secret: Zeroizing::new(vec![]), hash: Hash::Sha1, digits: 6, period: 30, steam: false, title: String::new(), user: String::new() };
        let mut by_time = true;
        for (n, v) in parts(one).ok_or_else(no)? {
            match (n, v) {
                (1, Part::Bytes(b)) => k.secret = Zeroizing::new(b.to_vec()),
                (2, Part::Bytes(b)) => k.user = String::from_utf8_lossy(b).trim().to_string(),
                (3, Part::Bytes(b)) => k.title = String::from_utf8_lossy(b).trim().to_string(),
                (4, Part::Number(v)) => k.hash = match v { 2 => Hash::Sha256, 3 => Hash::Sha512, _ => Hash::Sha1 },
                (5, Part::Number(2)) => k.digits = 8,
                (6, Part::Number(v)) => by_time = v != 1,
                _ => {}
            }
        }
        // The name is often written before the user, too: "GitHub:anna".
        if let Some((a, b)) = k.user.clone().split_once(':') {
            if k.title.is_empty() { k.title = a.trim().to_string(); }
            if a.trim().eq_ignore_ascii_case(&k.title) { k.user = b.trim().to_string(); }
        }
        if !by_time { counting += 1; } else if k.secret.len() >= 5 { out.push(k); }
    }
    if out.is_empty() {
        return Err(if counting > 0 { invalid("These keys count how often they were used, not the time. NEXUS cannot make their codes.") } else { no() });
    }
    Ok(out)
}
enum Part<'a> {
    Number(u64),
    Bytes(&'a [u8]),
}
fn parts(mut b: &[u8]) -> Option<Vec<(u64, Part<'_>)>> {
    fn number(b: &mut &[u8]) -> Option<u64> {
        let mut v = 0u64;
        for i in 0..10 {
            let (c, rest) = b.split_first()?;
            *b = rest;
            v |= ((c & 127) as u64) << (7 * i);
            if c & 128 == 0 { return Some(v); }
        }
        None
    }
    let mut out = vec![];
    while !b.is_empty() {
        let tag = number(&mut b)?;
        match tag & 7 {
            0 => out.push((tag >> 3, Part::Number(number(&mut b)?))),
            2 => {
                let n = usize::try_from(number(&mut b)?).ok().filter(|n| *n <= b.len())?;
                out.push((tag >> 3, Part::Bytes(&b[..n])));
                b = &b[n..];
            }
            1 => b = b.get(8..)?,
            5 => b = b.get(4..)?,
            _ => return None,
        }
    }
    Some(out)
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The keys in a text or in the picture of a QR code. Nothing of it is written anywhere.
pub fn read(text: &str, picture: Option<&[u8]>) -> NexusResult<Vec<Read>> {
    let keys = match picture {
        None => Key::all(text)?,
        Some(bytes) => {
            let img = crate::pictures::from_bytes(bytes)?;
            let luma = image::DynamicImage::to_luma8(&img);
            let mut said: Vec<String> = crate::qr::read_like_a_phone(&luma);
            if !said.iter().any(|s| s.to_ascii_lowercase().starts_with("otpauth")) {
                // A small code in a large picture of the screen, or white on black.
                let big = image::imageops::resize(&luma, (luma.width() * 2).min(6000), (luma.height() * 2).min(6000), image::imageops::FilterType::Triangle);
                said.extend(crate::qr::read_like_a_phone(&big));
                let mut other = luma;
                image::imageops::invert(&mut other);
                said.extend(crate::qr::read_like_a_phone(&other));
            }
            let mine: Vec<&String> = said.iter().filter(|s| s.to_ascii_lowercase().starts_with("otpauth")).collect();
            if mine.is_empty() {
                return Err(invalid(if said.is_empty() { "There is no QR code in this picture that can be read." } else { "The QR code in this picture is not one for 2FA." }));
            }
            let mut out: Vec<Key> = vec![];
            for m in mine {
                for k in Key::all(m)? {
                    if !out.iter().any(|o| *o.secret == *k.secret && o.user == k.user) { out.push(k); }
                }
            }
            out
        }
    };
    let ms = now_ms();
    Ok(keys.into_iter().map(|k| Read { otp: k.link(), code: k.at(ms), title: k.title, user: k.user }).collect())
}

impl VaultManager {
    /// The codes of all entries that have a key. It is the page that asks, every thirty seconds: this is no use of the vault, and it still locks itself.
    pub fn codes(&self) -> NexusResult<Vec<ItemCode>> {
        let list = self.with_dek_quietly(|dek| self.open_all(dek))?;
        let ms = now_ms();
        Ok(list.into_iter().filter_map(|(id, d)| Some(ItemCode { id, code: Key::read(d.otp.as_deref()?).ok()?.at(ms) })).collect())
    }
}

/// A key that was typed becomes the link that is kept.
pub fn tidy(otp: Option<String>) -> NexusResult<Option<String>> {
    match otp {
        Some(t) if t.trim().is_empty() => Ok(None),
        Some(t) => Key::read(&t).map(|k| Some(k.link())),
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(secret: &[u8], hash: Hash) -> Key {
        Key { secret: Zeroizing::new(secret.to_vec()), hash, digits: 8, period: 30, steam: false, title: String::new(), user: String::new() }
    }

    /// The table at the end of RFC 6238.
    #[test]
    fn the_codes_of_the_standard() {
        let ones = |n: usize| "1234567890".bytes().cycle().take(n).collect::<Vec<u8>>();
        let rows = [
            (59, "94287082", "46119246", "90693936"),
            (1_111_111_109, "07081804", "68084774", "25091201"),
            (1_111_111_111, "14050471", "67062674", "99943326"),
            (1_234_567_890, "89005924", "91819424", "93441116"),
            (2_000_000_000, "69279037", "90698825", "38618901"),
            (20_000_000_000, "65353130", "77737706", "47863826"),
        ];
        for (t, a, b, c) in rows {
            assert_eq!(key(&ones(20), Hash::Sha1).at(t * 1000).code, a);
            assert_eq!(key(&ones(32), Hash::Sha256).at(t * 1000).code, b);
            assert_eq!(key(&ones(64), Hash::Sha512).at(t * 1000).code, c);
        }
        let k = key(&ones(20), Hash::Sha1).at(1_111_111_109_500);
        assert_eq!((k.next.as_str(), k.left_ms, k.period_ms), ("14050471", 500, 30_000));
    }

    #[test]
    fn keys_as_sites_write_them() {
        let k = Key::read("otpauth://totp/GitHub:anna%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub").unwrap();
        assert_eq!((k.title.as_str(), k.user.as_str(), k.at(0).code.len()), ("GitHub", "anna@example.com", 6));
        assert_eq!(k.link(), "otpauth://totp/GitHub:anna%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub");
        // The same key, typed with spaces and small letters as sites show it.
        assert_eq!(Key::read(" jbsw y3dp ehpk 3pxp ").unwrap().at(59_000).code, k.at(59_000).code);
        let odd = Key::read("otpauth://totp/Banca%20di%20Prova:anna?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=60").unwrap();
        assert_eq!((odd.title.as_str(), odd.digits, odd.period, odd.hash), ("Banca di Prova", 8, 60, Hash::Sha256));
        let again = Key::read(&odd.link()).unwrap();
        assert_eq!((again.title.as_str(), again.at(5).code), ("Banca di Prova", odd.at(5).code));
        let s = Key::read("steam://JBSWY3DPEHPK3PXP").unwrap();
        assert!(s.at(0).code.len() == 5 && s.at(0).code.bytes().all(|c| STEAM.contains(&c)));
        assert_eq!(Key::read(&s.link()).unwrap().at(0).code, s.at(0).code);
        for (t, why) in [("123456", "a code, not the key"), ("abcde-12345`", "recovery codes"), ("0a1b2-98765\n abcde-23456", "recovery codes"), ("ciao!", "not a 2FA key"), ("otpauth://hotp/a?secret=JBSWY3DPEHPK3PXP&counter=1", "how often"), ("otpauth://totp/a", "no 2FA key"), ("otpauth://totp/a?secret=JBSWY3DPEHPK3PXP&digits=99", "make no sense"), ("", "not a 2FA key")] {
            let e = Key::read(t).err().map(|e| e.to_string()).unwrap_or_default();
            assert!(e.contains(why), "{t}: {e}");
        }
        assert_eq!(tidy(Some("  ".into())).unwrap(), None);
    }

    #[test]
    fn what_google_authenticator_hands_over() {
        // Two accounts by time and one that counts, written by hand as Protocol Buffers.
        let field = |n: u8, b: &[u8]| [&[n << 3 | 2, b.len() as u8][..], b].concat();
        let one = |secret: &[u8], name: &str, issuer: &str, digits: u8, kind: u8| field(1, &[field(1, secret), field(2, name.as_bytes()), field(3, issuer.as_bytes()), vec![4 << 3, 1, 5 << 3, digits, 6 << 3, kind]].concat());
        let all = [one(b"12345678901234567890", "GitHub:anna", "GitHub", 1, 2), one(b"abcdefghij", "anna@example.com", "", 2, 2), one(b"abcdefghij", "vecchio", "Banca", 1, 1), vec![2 << 3, 1, 3 << 3, 1]].concat();
        let link = format!("otpauth-migration://offline?data={}", escaped(&base64::Engine::encode(&base64::engine::general_purpose::STANDARD, all)));
        let k = Key::all(&link).unwrap();
        assert_eq!(k.iter().map(|k| (k.title.as_str(), k.user.as_str(), k.digits)).collect::<Vec<_>>(), [("GitHub", "anna", 6), ("", "anna@example.com", 8)]);
        assert_eq!(k[0].at(59_000).code, "287082");
        assert!(Key::read(&link).is_err() && Key::all("otpauth-migration://offline?data=AAAA").is_err() && Key::all("otpauth-migration://offline?data=CpkB").is_err());
    }

    #[test]
    fn a_picture_of_the_code() {
        let code = qrcode::QrCode::new("otpauth://totp/Prova:anna?secret=JBSWY3DPEHPK3PXP&issuer=Prova").unwrap();
        let qr = code.render::<image::Luma<u8>>().min_dimensions(260, 260).build();
        // In the middle of a picture of the whole screen.
        let mut screen = image::GrayImage::from_pixel(1280, 720, image::Luma([228]));
        image::imageops::overlay(&mut screen, &qr, 700, 200);
        let mut png = std::io::Cursor::new(vec![]);
        image::DynamicImage::ImageLuma8(screen).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let r = read("", Some(png.get_ref())).unwrap();
        assert_eq!((r.len(), r[0].title.as_str(), r[0].user.as_str()), (1, "Prova", "anna"));
        let e = read("", Some(b"no picture")).err().unwrap().to_string();
        assert!(!e.is_empty());
    }
}
