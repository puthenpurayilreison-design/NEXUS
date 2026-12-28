//! Quantities worked out together: "12 kWh / 350 W" is 34 hours and a bit, "100 km / 80 km/h" is 1 h 15 min, "2 m × 3 m" is 6 m².
//!
//! Every unit is carried along, so what does not go together (5 km + 3 kg) has no result and says nothing. Read here is only what is
//! written as a calculation: a sentence with other words in it is a question for the model.

use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Signed, ToPrimitive, Zero};

use crate::calc::{Point, number_at};
use crate::units::{Kind, Unit, named, unit_at};

/// Metres, kilograms, seconds, bytes: how many times each of them is in a quantity.
type Dims = [i32; 4];

/// What the first unit of a kind is made of, and how much of it: the litre is a thousandth of a cubic metre.
fn made_of(kind: Kind) -> Option<(Dims, BigRational)> {
    let one = BigRational::one;
    Some(match kind {
        Kind::Length => ([1, 0, 0, 0], one()),
        Kind::Area => ([2, 0, 0, 0], one()),
        Kind::Volume => ([3, 0, 0, 0], BigRational::new(1.into(), 1000.into())),
        Kind::Mass => ([0, 1, 0, 0], one()),
        Kind::Time => ([0, 0, 1, 0], one()),
        Kind::Speed => ([1, 0, -1, 0], one()),
        Kind::Data => ([0, 0, 0, 1], one()),
        Kind::Rate => ([0, 0, -1, 1], one()),
        Kind::Energy => ([2, 1, -2, 0], one()),
        Kind::Power => ([2, 1, -3, 0], one()),
        Kind::Pressure => ([-1, 1, -2, 0], one()),
        // 20 °C and 20 °C are not 40 °C.
        Kind::Heat => return None,
    })
}
const KINDS: [Kind; 11] = [Kind::Length, Kind::Area, Kind::Volume, Kind::Mass, Kind::Time, Kind::Speed, Kind::Data, Kind::Rate, Kind::Energy, Kind::Power, Kind::Pressure];

#[derive(Clone)]
struct Qty {
    v: BigRational,
    dims: Dims,
    /// The unit it is written in, as long as nothing but numbers and its own kind have touched it.
    unit: Option<&'static Unit>,
}

/// A calculation that was read: what was written, its result, and the unit to say it in (none for "10 km / 2 km").
pub(crate) struct Worked {
    pub asked: String,
    pub value: BigRational,
    pub unit: Option<&'static Unit>,
    /// The same time in hours, minutes and seconds.
    pub clock: Option<String>,
    /// Its hours alone: "34 hours and 17 minutes" says the result as well.
    pub hours: Option<String>,
}

struct Reader<'a> {
    rest: &'a str,
    point: Point,
    italian: bool,
    seen: Vec<&'static Unit>,
    signs: usize,
    depth: usize,
}

impl Reader<'_> {
    fn eat(&mut self, len: usize) {
        self.rest = self.rest[len..].trim_start();
    }
    /// One of these words or signs, if the text goes on with it. A word ends where its letters end, and "x" stands before a number.
    fn sign(&mut self, of: &[&str]) -> bool {
        for w in of {
            let Some(head) = self.rest.get(..w.len()).filter(|h| h.eq_ignore_ascii_case(w)) else { continue };
            let after = self.rest[head.len()..].chars().next();
            let word = w.ends_with(|c: char| c.is_alphabetic());
            if word && after.is_some_and(|c| c.is_alphabetic() || (c.is_numeric() && *w != "x")) {
                continue;
            }
            self.eat(w.len());
            self.signs += 1;
            return true;
        }
        false
    }

    fn sum(&mut self) -> Option<Qty> {
        let mut all = self.product()?;
        loop {
            let less = if self.sign(&["+", "più", "piu'", "plus"]) {
                false
            } else if self.sign(&["-", "−", "–", "meno", "minus"]) {
                true
            } else {
                return Some(all);
            };
            let next = self.product()?;
            if next.dims != all.dims {
                return None;
            }
            all.v = if less { all.v - next.v } else { all.v + next.v };
            // "5 km - 10 km" is from here to there, not a length below nought.
            if all.v.is_negative() {
                return None;
            }
            all.unit = all.unit.or(next.unit);
        }
    }

    fn product(&mut self) -> Option<Qty> {
        let mut all = self.one()?;
        loop {
            let (times, over): (&[&str], &[&str]) = if self.italian {
                (&["×", "*", "·", "x", "per", "moltiplicato per"], &["/", "÷", ":", "diviso per", "diviso"])
            } else {
                (&["×", "*", "·", "x", "times", "multiplied by"], &["/", "÷", ":", "divided by"])
            };
            let over = if self.sign(over) {
                true
            } else if self.sign(times) {
                false
            } else {
                return Some(all);
            };
            let next = self.one()?;
            if over && next.v.is_zero() {
                return None;
            }
            let plain = |q: &Qty| q.dims == [0; 4];
            // Only a number on the other side leaves the unit as it is; "3 / 2 km" is one over a length.
            let unit = if plain(&next) { all.unit } else if plain(&all) && !over { next.unit } else { None };
            for (a, b) in all.dims.iter_mut().zip(next.dims) {
                *a += if over { -b } else { b };
            }
            all.v = if over { all.v / next.v } else { all.v * next.v };
            all.unit = unit;
        }
    }

    fn one(&mut self) -> Option<Qty> {
        if self.rest.starts_with('(') {
            self.depth += 1;
            if self.depth > 8 {
                return None;
            }
            self.eat(1);
            let q = self.sum()?;
            if !self.rest.starts_with(')') {
                return None;
            }
            self.eat(1);
            self.depth -= 1;
            return Some(q);
        }
        let mut q = self.quantity()?;
        // "2 h 30 min", "5 ft 3 in": one quantity in two units, the smaller one after the larger.
        while let Some(large) = q.unit.filter(|_| self.rest.starts_with(|c: char| c.is_ascii_digit())) {
            let next = self.quantity()?;
            let small = next.unit.filter(|u| u.kind == large.kind && u.size < large.size)?;
            if next.v >= made_of(small.kind)?.1 * &large.size {
                return None;
            }
            q.v += next.v;
        }
        Some(q)
    }

    fn quantity(&mut self) -> Option<Qty> {
        let end = self.rest.find(|c: char| !c.is_ascii_digit() && !matches!(c, '.' | ',')).unwrap_or(self.rest.len());
        let number = self.rest[..end].trim_end_matches(['.', ',']);
        if number.is_empty() {
            return None;
        }
        let n = number_at(number, self.point)?;
        self.eat(number.len());
        let Some((unit, len)) = unit_at(self.rest, true) else { return Some(Qty { v: n, dims: [0; 4], unit: None }) };
        let (dims, base) = made_of(unit.kind)?;
        self.eat(len);
        self.seen.push(unit);
        Some(Qty { v: n * &unit.size * base, dims, unit: Some(unit) })
    }
}

/// The unit a result is said in: that of what was written, or the one people use for such an amount.
fn unit_for(q: &Qty, kind: Kind, seen: &[&'static Unit]) -> Option<&'static Unit> {
    if let Some(u) = q.unit {
        return Some(u);
    }
    let v = q.v.to_f64()?;
    let any = |signs: &[&str]| seen.iter().any(|u| signs.contains(&u.sign));
    let all = |sign: &str| seen.iter().filter(|u| u.kind == Kind::Length).all(|u| u.sign == sign);
    // The largest unit of which there is at least one.
    let fit = |steps: &[(f64, &'static str)]| steps.iter().find(|(least, _)| v >= *least).or(steps.last()).map_or("", |s| s.1);
    named(match kind {
        Kind::Time => fit(&[(259_200.0, "d"), (3600.0, "h"), (60.0, "min"), (0.0, "s")]),
        Kind::Length if any(&["mph", "mi"]) => "mi",
        Kind::Length if any(&["kn", "NM"]) => "NM",
        Kind::Length => fit(&[(1000.0, "km"), (1.0, "m"), (0.01, "cm"), (0.0, "mm")]),
        Kind::Area if all("cm") => "cm²",
        Kind::Area if all("km") => "km²",
        Kind::Area if all("ft") => "sq ft",
        Kind::Area => fit(&[(1e6, "km²"), (0.0, "m²")]),
        Kind::Volume if all("cm") && v < 0.001 => "cm³",
        Kind::Volume if v >= 1.0 && all("m") => "m³",
        Kind::Volume => "l",
        Kind::Mass => fit(&[(1.0, "kg"), (0.0, "g")]),
        Kind::Speed if any(&["mi", "mph"]) => "mph",
        Kind::Speed if any(&["km", "h", "km/h"]) => "km/h",
        Kind::Speed => "m/s",
        Kind::Data => fit(&[(1e12, "TB"), (1e9, "GB"), (1e6, "MB"), (1e3, "kB"), (0.0, "B")]),
        Kind::Rate if any(&["bit", "kbit", "Mbit", "Gbit"]) => "Mbit/s",
        Kind::Rate => fit(&[(1e9, "GB/s"), (1e6, "MB/s"), (1e3, "kB/s"), (0.0, "B/s")]),
        Kind::Energy if any(&["W", "kW", "MW", "Wh", "kWh", "h", "CV", "hp"]) => fit(&[(3.6e6, "kWh"), (0.0, "Wh")]),
        Kind::Energy => fit(&[(1000.0, "kJ"), (0.0, "J")]),
        Kind::Power => fit(&[(1e6, "MW"), (1e3, "kW"), (0.0, "W")]),
        Kind::Pressure => "Pa",
        Kind::Heat => return None,
    })
}

/// 123429 seconds are "34 h 17 min 9 s" beside a result in hours, and "1 d 10 h 17 min 9 s" beside one in days. And its hours.
fn clock(seconds: &BigRational, beside: &str) -> Option<(String, u64)> {
    const STEPS: [(u64, &str); 4] = [(86_400, "d"), (3600, "h"), (60, "min"), (1, "s")];
    let mut left = seconds.round().to_integer().to_u64()?;
    let (whole, mut said) = (left / 3600, Vec::new());
    for &(size, sign) in &STEPS[STEPS.iter().position(|s| s.1 == beside).unwrap_or(0)..] {
        if left >= size {
            said.push(format!("{} {sign}", left / size));
            left %= size;
        }
    }
    (said.len() > 1).then(|| (said.join(" "), whole))
}

const BEFORE: &[&str] = &["quanto fa", "quanto fanno", "quanto viene", "quanto è", "quant'è", "calcolami", "calcola", "how much is", "what is", "what's", "calculate", "compute", "work out"];

/// Reads a sentence that is a calculation with quantities, from its first letter to its last.
pub(crate) fn read(sentence: &str, point: Point, italian: bool) -> Option<Worked> {
    let mut text = sentence.trim().trim_end_matches(['=', '?', ' ', '.', '!']).trim_end();
    for b in BEFORE {
        if let Some(rest) = text.get(..b.len()).filter(|h| h.eq_ignore_ascii_case(b)).and_then(|_| text[b.len()..].strip_prefix([' ', ':'])) {
            text = rest.trim_start();
            break;
        }
    }
    if !text.starts_with(|c: char| c.is_ascii_digit() || c == '(') {
        return None;
    }
    let mut r = Reader { rest: text, point, italian, seen: Vec::new(), signs: 0, depth: 0 };
    let q = r.sum()?;
    let asked = text[..text.len() - r.rest.len()].trim_end().to_string();
    // "… in minuti": the unit it is wanted in.
    let wanted = if r.rest.is_empty() {
        None
    } else {
        let after = ["in ", "to ", "into "].iter().find_map(|w| r.rest.get(..w.len()).filter(|h| h.eq_ignore_ascii_case(w)).map(|_| r.rest[w.len()..].trim_start()))?;
        let (u, len) = unit_at(after, true)?;
        if len != after.len() || made_of(u.kind)?.0 != q.dims {
            return None;
        }
        Some(u)
    };
    if r.signs == 0 || r.seen.is_empty() {
        return None;
    }
    if q.dims == [0; 4] {
        return Some(Worked { asked, value: q.v, unit: None, clock: None, hours: None });
    }
    let kind = KINDS.into_iter().find(|k| made_of(*k).is_some_and(|(d, _)| d == q.dims))?;
    let unit = wanted.or_else(|| unit_for(&q, kind, &r.seen))?;
    let value = &q.v / (&unit.size * made_of(unit.kind)?.1);
    let clock = (kind == Kind::Time && wanted.is_none() && !(value.is_integer() && value < BigRational::from_integer(BigInt::from(60)))).then(|| clock(&q.v, unit.sign)).flatten();
    let hours = clock.as_ref().filter(|c| c.1 > 0).map(|c| c.1.to_string());
    Some(Worked { asked, value, unit: Some(unit), clock: clock.map(|c| c.0), hours })
}

#[cfg(test)]
mod tests {
    fn result(q: &str) -> String {
        crate::units::run(q).first().map_or("-".into(), |o| o.summary.clone())
    }

    #[test]
    fn quantities_worked_out_together() {
        for (q, want) in [
            ("12 kWh / 350 W", "12 kWh / 350 W ≈ 34.2857 h; 34 h 17 min 9 s"),
            ("quanto fa 100 km / 80 km/h?", "100 km / 80 km/h = 1,25 h; 1 h 15 min"),
            ("calcola 60 km/h per 2,5 ore", "60 km/h per 2,5 ore = 150 km"),
            ("5 GB / 100 Mbit/s", "5 GB / 100 Mbit/s ≈ 6.66667 min; 6 min 40 s"),
            ("50 GB / 100 Mbps =", "50 GB / 100 Mbps ≈ 1.11111 h; 1 h 6 min 40 s"),
            ("2 m x 3 m", "2 m x 3 m = 6 m²"),
            ("10 cm x 15 cm x 2 cm", "10 cm x 15 cm x 2 cm = 300 cm³"),
            ("2m x 3m x 1,5m", "2m x 3m x 1,5m = 9 m³"),
            ("5 km + 300 m", "5 km + 300 m = 5.3 km"),
            ("2 h - 45 min", "2 h - 45 min = 1.25 h; 1 h 15 min"),
            ("2 h 30 min × 3", "2 h 30 min × 3 = 7.5 h; 7 h 30 min"),
            ("1500 W * 3 h", "1500 W * 3 h = 4.5 kWh"),
            ("60 W * 90 min", "60 W * 90 min = 90 Wh"),
            ("10 km / 2 km", "10 km / 2 km = 5"),
            ("12 kWh / 3", "12 kWh / 3 = 4 kWh"),
            ("3 × 2.5 kg", "3 × 2.5 kg = 7.5 kg"),
            ("100 km / 2 h in m/s", "100 km / 2 h ≈ 13,8889 m/s"),
            ("how much is (2 km + 500 m) * 4", "(2 km + 500 m) * 4 = 10 km"),
            ("100 m / 9.58 s", "100 m / 9.58 s ≈ 10.4384 m/s"),
            ("26.2 mi / 3 h", "26.2 mi / 3 h ≈ 8.73333 mph"),
            ("1.200 kg + 300 kg quanto fa", "-"),
            ("quanto fa 1.200 kg + 300 kg", "1.200 kg + 300 kg = 1500 kg"),
            ("quanti MB/s sono 100 Mbps?", "100 Mbit/s = 12,5 MB/s"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
    }

    #[test]
    fn what_does_not_go_together_says_nothing() {
        for q in [
            "5 km + 3 kg", "10 - 20 km", "5 km - 10 km", "5 km", "3 kg x 2 m", "12 kWh / 0 W", "100 km / h", "30 °C + 5 °C", "20 °C x 2", "16:9 m", "1/2 m", "3/4 kg", "5 m/s", "2 h 3 h", "2 h 90 min", "2 min 1 h",
            "un'auto fa 100 km / 2 h", "100 km / 2 h di viaggio", "100 km / 2 h in kg", "5 mb/s x 3 s", "(2 km + 3 km", "2 km + ", "2 km x", "7 giorni su 7", "24/7 h", "100 km per 2 h", "((((((((((1 km))))))))))", "5 km / 2 km / 0",
        ] {
            assert_eq!(result(q), "-", "{q}");
        }
    }
}
