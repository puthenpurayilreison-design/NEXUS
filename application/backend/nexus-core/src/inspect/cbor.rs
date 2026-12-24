//! CBOR, as much of it as sealed provenance uses. Only reading; depth and size are limited.

#[derive(Debug, Clone, PartialEq)]
pub enum Cbor {
    Int(i128),
    Bytes(Vec<u8>),
    Text(String),
    List(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Tag(u64, Box<Cbor>),
    Bool(bool),
    Null,
    Float(f64),
}

impl Cbor {
    pub fn get(&self, key: &str) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| matches!(k, Cbor::Text(t) if t == key)).map(|(_, v)| v),
            Cbor::Tag(_, v) => v.get(key),
            _ => None,
        }
    }
    pub fn at(&self, key: i128) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| matches!(k, Cbor::Int(i) if *i == key)).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn text(&self) -> Option<&str> {
        match self {
            Cbor::Text(t) => Some(t),
            Cbor::Tag(_, v) => v.text(),
            _ => None,
        }
    }
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Cbor::Bytes(b) => Some(b),
            Cbor::Tag(_, v) => v.bytes(),
            _ => None,
        }
    }
    pub fn list(&self) -> Option<&[Cbor]> {
        match self {
            Cbor::List(l) => Some(l),
            Cbor::Tag(_, v) => v.list(),
            _ => None,
        }
    }
    pub fn int(&self) -> Option<i128> {
        match self {
            Cbor::Int(i) => Some(*i),
            _ => None,
        }
    }
}

struct Reader<'a> {
    b: &'a [u8],
    i: usize,
    left: usize,
}
impl Reader<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let r = self.b.get(self.i..self.i.checked_add(n)?)?;
        self.i += n;
        Some(r)
    }
    /// The number in the head; `None` inside is "until the break".
    fn head(&mut self) -> Option<(u8, u8, Option<u64>)> {
        let h = *self.take(1)?.first()?;
        let (kind, low) = (h >> 5, h & 31);
        let n = match low {
            0..=23 => Some(u64::from(low)),
            24 => Some(u64::from(self.take(1)?[0])),
            25 => Some(u64::from(u16::from_be_bytes(self.take(2)?.try_into().ok()?))),
            26 => Some(u64::from(u32::from_be_bytes(self.take(4)?.try_into().ok()?))),
            27 => Some(u64::from_be_bytes(self.take(8)?.try_into().ok()?)),
            31 => None,
            _ => return None,
        };
        Some((kind, low, n))
    }
    fn ends(&mut self) -> bool {
        let e = self.b.get(self.i) == Some(&0xFF);
        if e {
            self.i += 1;
        }
        e
    }
    fn value(&mut self, deep: u8) -> Option<Cbor> {
        self.left = self.left.checked_sub(1)?;
        if deep > 32 {
            return None;
        }
        let (kind, low, n) = self.head()?;
        Some(match kind {
            0 => Cbor::Int(i128::from(n?)),
            1 => Cbor::Int(-1 - i128::from(n?)),
            2 | 3 => {
                let mut v = vec![];
                match n {
                    Some(n) => v.extend_from_slice(self.take(usize::try_from(n).ok()?)?),
                    None => {
                        while !self.ends() {
                            match self.value(deep + 1)? {
                                Cbor::Bytes(b) if kind == 2 => v.extend(b),
                                Cbor::Text(t) if kind == 3 => v.extend(t.into_bytes()),
                                _ => return None,
                            }
                        }
                    }
                }
                if kind == 2 { Cbor::Bytes(v) } else { Cbor::Text(String::from_utf8(v).ok()?) }
            }
            4 => {
                let mut l = vec![];
                while n.map_or_else(|| !self.ends(), |n| (l.len() as u64) < n) {
                    l.push(self.value(deep + 1)?);
                }
                Cbor::List(l)
            }
            5 => {
                let mut m = vec![];
                while n.map_or_else(|| !self.ends(), |n| (m.len() as u64) < n) {
                    m.push((self.value(deep + 1)?, self.value(deep + 1)?));
                }
                Cbor::Map(m)
            }
            6 => Cbor::Tag(n?, Box::new(self.value(deep + 1)?)),
            _ => match (low, n) {
                (20, _) => Cbor::Bool(false),
                (21, _) => Cbor::Bool(true),
                (25, Some(h)) => {
                    let (s, e, m) = ((h >> 15) & 1, ((h >> 10) & 31) as i32, (h & 1023) as f64);
                    let v = if e == 0 { m * 2f64.powi(-24) } else if e == 31 { if m == 0.0 { f64::INFINITY } else { f64::NAN } } else { (1.0 + m / 1024.0) * 2f64.powi(e - 15) };
                    Cbor::Float(if s == 1 { -v } else { v })
                }
                (26, Some(b)) => Cbor::Float(f64::from(f32::from_bits(b as u32))),
                (27, Some(b)) => Cbor::Float(f64::from_bits(b)),
                _ => Cbor::Null,
            },
        })
    }
}

pub fn read(b: &[u8]) -> Option<Cbor> {
    Reader {
        b,
        i: 0,
        left: 200_000,
    }
    .value(0)
}

/// A string of bytes, as CBOR writes it. For what a signature is checked against.
pub fn write_bytes(out: &mut Vec<u8>, kind: u8, b: &[u8]) {
    let n = b.len();
    match n {
        0..=23 => out.push(kind << 5 | n as u8),
        24..=0xFF => out.extend([kind << 5 | 24, n as u8]),
        0x100..=0xFFFF => {
            out.push(kind << 5 | 25);
            out.extend((n as u16).to_be_bytes());
        }
        _ => {
            out.push(kind << 5 | 26);
            out.extend((n as u32).to_be_bytes());
        }
    }
    out.extend_from_slice(b);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn values_and_lies() {
        // {"a": [1, -2, h'01', true], "b": 1.5}
        let v = read(&[0xA2, 0x61, b'a', 0x84, 1, 0x21, 0x41, 1, 0xF5, 0x61, b'b', 0xF9, 0x3E, 0x00]).unwrap();
        assert_eq!(v.get("a").unwrap().list().unwrap()[1], Cbor::Int(-2));
        assert_eq!(v.get("b"), Some(&Cbor::Float(1.5)));
        assert_eq!(read(&[0x7F, 0x61, b'x', 0x61, b'y', 0xFF]).unwrap().text(), Some("xy"));
        assert_eq!(read(&[0x5B, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]), None);
        assert_eq!(read(&[0x9B, 0, 0, 0, 1, 0, 0, 0, 0]), None);
        assert_eq!(read(&[0x81; 400]), None, "too deep");
    }
}
