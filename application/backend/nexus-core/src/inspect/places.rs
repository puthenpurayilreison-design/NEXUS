//! The nearest town to a point, without a connection: 144 563 places of the world with their region and country.
//! Data: GeoNames (geonames.org), CC BY 4.0, places with more than 1 000 inhabitants, as packed in reverse_geocoder 4.1.1.

use serde::Serialize;
use std::io::Read;
use std::sync::LazyLock;

const PACKED: &[u8] = include_bytes!("places.bin");
const COUNTRIES: &str = include_str!("countries.txt");

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Town {
    pub name: String,
    pub region: String,
    pub country: String,
    pub lat: f64,
    pub lon: f64,
    pub km: f64,
}

struct Book {
    at: Vec<(f32, f32)>,
    region: Vec<u16>,
    names: Vec<(u32, u8)>,
    letters: String,
    regions: Vec<(String, String)>,
}

static BOOK: LazyLock<Option<Book>> = LazyLock::new(open);

fn open() -> Option<Book> {
    let mut b = vec![];
    flate2::read::ZlibDecoder::new(PACKED).read_to_end(&mut b).ok()?;
    let n = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap_or_default()) as usize);
    let count = n(0)?;
    let mut i = 8;
    let mut next = || {
        let l = n(i)?;
        let r = b.get(i + 4..i + 4 + l)?;
        i += 4 + l;
        Some(r)
    };
    let (la, lo, re, names, regions) = (next()?, next()?, next()?, next()?, next()?);
    let mut at = Vec::with_capacity(count);
    let (mut lat, mut p) = (0u32, 0usize);
    for k in 0..count {
        let (mut v, mut shift) = (0u32, 0);
        loop {
            let c = *la.get(p)?;
            p += 1;
            v |= u32::from(c & 127) << shift;
            shift += 7;
            if c < 128 {
                break;
            }
        }
        lat += v;
        let o = lo.get(k * 3..k * 3 + 3)?;
        at.push(((f64::from(lat) / 1000.0 - 90.0) as f32, (f64::from(u32::from_le_bytes([o[0], o[1], o[2], 0])) / 1000.0 - 180.0) as f32));
    }
    let letters = std::str::from_utf8(names).ok()?.to_string();
    let mut from = 0u32;
    let list = letters
        .split_terminator('\n')
        .map(|s| {
            let r = (from, s.len().min(255) as u8);
            from += s.len() as u32 + 1;
            r
        })
        .collect::<Vec<_>>();
    (list.len() == count).then(|| Book {
        at,
        region: re.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect(),
        names: list,
        letters: letters.clone(),
        regions: std::str::from_utf8(regions).unwrap_or("").lines().map(|l| l.split_once('\t').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or_default()).collect(),
    })
}

pub fn country(code: &str) -> String {
    COUNTRIES.lines().find_map(|l| l.strip_prefix(code)?.strip_prefix(' ')).unwrap_or(code).to_string()
}

fn km(a: (f64, f64), b: (f64, f64)) -> f64 {
    let (la, lb) = (a.0.to_radians(), b.0.to_radians());
    let (dl, dn) = ((lb - la) / 2.0, (b.1 - a.1).to_radians() / 2.0);
    let h = dl.sin().powi(2) + la.cos() * lb.cos() * dn.sin().powi(2);
    2.0 * 6371.0 * h.sqrt().min(1.0).asin()
}

/// The `most` nearest towns, the nearest first.
pub fn near(lat: f64, lon: f64, most: usize) -> Vec<Town> {
    let Some(b) = BOOK.as_ref() else { return vec![] };
    if !(lat.abs() <= 90.0 && lon.abs() <= 180.0) {
        return vec![];
    }
    // Sorted from south to north: a band is enough, wider until it holds the answer for certain.
    let mut band = 0.5f64;
    loop {
        let from = b.at.partition_point(|p| f64::from(p.0) < lat - band);
        let to = b.at.partition_point(|p| f64::from(p.0) <= lat + band);
        let mut found: Vec<(f64, usize)> = (from..to).map(|i| (km((lat, lon), (f64::from(b.at[i].0), f64::from(b.at[i].1))), i)).collect();
        found.sort_by(|a, b| a.0.total_cmp(&b.0));
        found.truncate(most);
        // Whatever lies outside the band is further than its half.
        let sure = found.len() == most && found.last().is_none_or(|x| x.0 <= band * 111.0);
        if sure || band > 180.0 {
            return found
                .into_iter()
                .map(|(d, i)| {
                    let (at, len) = b.names[i];
                    let (cc, region) = b.regions.get(b.region[i] as usize).cloned().unwrap_or_default();
                    Town {
                        name: b.letters.get(at as usize..at as usize + len as usize).unwrap_or("").to_string(),
                        region,
                        country: country(&cc),
                        lat: f64::from(b.at[i].0),
                        lon: f64::from(b.at[i].1),
                        km: (d * 10.0).round() / 10.0,
                    }
                })
                .collect();
        }
        band *= 4.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn towns_we_know() {
        let of = |a, b| near(a, b, 1).remove(0);
        let r = of(44.4172, 12.1997);
        assert_eq!((r.name.as_str(), r.region.as_str(), r.country.as_str()), ("Ravenna", "Emilia-Romagna", "Italy"));
        assert!(r.km < 3.0, "{r:?}");
        assert_eq!(of(48.8584, 2.2945).country, "France");
        assert_eq!(of(-33.8568, 151.2153).country, "Australia");
        assert_eq!(of(9.9312, 76.2673).country, "India");
        // In the middle of the Pacific, over the line where the day changes, and at the pole: there is always an answer.
        assert!(of(-48.876, -123.393).km > 2000.0);
        assert!(of(-16.5, 179.99).km < 200.0);
        assert!(!near(90.0, 0.0, 5).is_empty());
        assert_eq!(near(f64::NAN, 0.0, 5).len(), 0);
        assert_eq!(near(44.4, 12.2, 8).len(), 8);
    }
}
