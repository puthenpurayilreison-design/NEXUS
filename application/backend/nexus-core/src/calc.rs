//! NEXUS AI's sums, read the way people write them: "3,5 * 2", "1.250 + 750", "il 15% di 240", "radice quadrata di 144", "media di 7, 8 e 6".
//!
//! Exact: a number is a fraction of two whole numbers, as long as it needs to be, and is never rounded on the way. What cannot be exact (a
//! root, a sine) says so with ≈. And only a question that IS a calculation gets one: the years "1939-1945" in a piece of history, a phone
//! number or a page range are not. A model can answer what this does not read; a wrong result marked as checked cannot be taken back.

use std::sync::OnceLock;
use std::time::Instant;

use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Pow, Signed, ToPrimitive, Zero};
use regex::Regex;
use serde_json::json;

use crate::omnibrain_tools::OmniToolOutput;

macro_rules! re {
    ($p:expr_2021) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($p).expect("valid pattern"))
    }};
}

/// Which sign parts the decimals, for who wrote the question.
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Point {
    Comma,
    Dot,
}

#[derive(Clone, Debug)]
pub(crate) enum Val {
    Exact(BigRational),
    Near(f64),
}

/// Why a calculation has no result. `Impossible` is an answer too: nothing can be divided by nought.
#[derive(Clone, Debug, PartialEq)]
enum No {
    NotOne,
    ByZero,
    NotReal,
}

type Got<T> = Result<T, No>;

fn whole(n: i64) -> Val {
    Val::Exact(BigRational::from_integer(BigInt::from(n)))
}

impl Val {
    pub(crate) fn f(&self) -> f64 {
        match self {
            Val::Near(v) => *v,
            Val::Exact(r) => r.to_f64().unwrap_or(f64::NAN),
        }
    }
    /// Too large to be said is not the same as impossible.
    fn near(v: f64) -> Got<Val> {
        if v.is_finite() {
            Ok(Val::Near(v))
        } else {
            Err(if v.is_nan() { No::NotReal } else { No::NotOne })
        }
    }
    fn is_zero(&self) -> bool {
        match self {
            Val::Exact(r) => r.is_zero(),
            Val::Near(v) => *v == 0.0,
        }
    }
    fn join(self, o: Val, exact: fn(BigRational, BigRational) -> BigRational, near: fn(f64, f64) -> f64) -> Got<Val> {
        match (self, o) {
            (Val::Exact(a), Val::Exact(b)) => Ok(Val::Exact(exact(a, b))),
            (a, b) => Val::near(near(a.f(), b.f())),
        }
    }
    fn add(self, o: Val) -> Got<Val> {
        self.join(o, |a, b| a + b, |a, b| a + b)
    }
    fn sub(self, o: Val) -> Got<Val> {
        self.join(o, |a, b| a - b, |a, b| a - b)
    }
    fn times(self, o: Val) -> Got<Val> {
        self.join(o, |a, b| a * b, |a, b| a * b)
    }
    fn over(self, o: Val) -> Got<Val> {
        if o.is_zero() {
            return Err(No::ByZero);
        }
        self.join(o, |a, b| a / b, |a, b| a / b)
    }
    fn rest(self, o: Val) -> Got<Val> {
        if o.is_zero() {
            return Err(No::ByZero);
        }
        match (&self, &o) {
            // As in school: the rest of -7 divided by 3 is 2.
            (Val::Exact(a), Val::Exact(b)) => Ok(Val::Exact(a - b * (a / b).floor())),
            _ => Val::near(self.f().rem_euclid(o.f())),
        }
    }
    fn neg(self) -> Val {
        match self {
            Val::Exact(r) => Val::Exact(-r),
            Val::Near(v) => Val::Near(-v),
        }
    }
    fn integer(&self) -> Option<BigInt> {
        match self {
            Val::Exact(r) if r.is_integer() => Some(r.to_integer()),
            _ => None,
        }
    }
    fn power(self, by: Val) -> Got<Val> {
        if let (Val::Exact(b), Val::Exact(e)) = (&self, &by) {
            if e.is_integer() {
                if let Some(n) = e.to_integer().to_i64() {
                    if b.is_zero() && n < 0 {
                        return Err(No::ByZero);
                    }
                    let size = b.numer().bits().max(b.denom().bits()).saturating_mul(n.unsigned_abs());
                    if size <= 400_000 {
                        let k = n.unsigned_abs() as u32;
                        let up = BigRational::new(Pow::pow(b.numer().clone(), k), Pow::pow(b.denom().clone(), k));
                        return Ok(Val::Exact(if n < 0 { up.recip() } else { up }));
                    }
                }
            } else if let Some(q) = e.denom().to_u32().filter(|q| *q <= 12) {
                // 8^(1/3) is 2, and exactly 2.
                if let Some(r) = exact_root(b, q) {
                    return Val::Exact(r).power(Val::Exact(BigRational::from_integer(e.numer().clone())));
                }
            }
            if b.is_negative() && !e.is_integer() {
                return Err(No::NotReal);
            }
        }
        Val::near(self.f().powf(by.f()))
    }
    fn root(self, n: u32) -> Got<Val> {
        if let Val::Exact(r) = &self {
            if let Some(x) = exact_root(r, n) {
                return Ok(Val::Exact(x));
            }
        }
        let v = self.f();
        if v < 0.0 && n % 2 == 0 {
            return Err(No::NotReal);
        }
        Val::near(if n == 3 { v.cbrt() } else { v.powf(1.0 / f64::from(n)) })
    }
    fn factorial(self) -> Got<Val> {
        let n = self.integer().and_then(|n| n.to_u32()).filter(|n| *n <= 2000).ok_or(No::NotOne)?;
        Ok(Val::Exact(BigRational::from_integer((2..=n).fold(BigInt::one(), |a, k| a * k))))
    }
    fn round_to(self, how: fn(&BigRational) -> BigRational) -> Got<Val> {
        match self {
            Val::Exact(r) => Ok(Val::Exact(how(&r))),
            Val::Near(v) => BigRational::from_float(v).map(|r| Val::Exact(how(&r))).ok_or(No::NotReal),
        }
    }
}

fn exact_root(r: &BigRational, n: u32) -> Option<BigRational> {
    if r.is_negative() && n % 2 == 0 {
        return None;
    }
    let one = |x: &BigInt| {
        let y = x.nth_root(n);
        (Pow::pow(y.clone(), n) == *x).then_some(y)
    };
    Some(BigRational::new(one(r.numer())?, one(r.denom())?))
}

// ---- numbers, as they are written -----------------------------------------------------------------------------------------------

/// A number as written: its digits, and what its signs may be.
fn read_number(s: &str, point: Point) -> Option<BigRational> {
    let (thousand, decimal) = match point {
        Point::Comma => ('.', ','),
        Point::Dot => (',', '.'),
    };
    let s: String = s.chars().filter(|c| !matches!(c, '\'' | '’' | '\u{a0}' | '\u{202f}' | ' ')).collect();
    let (mantissa, exponent) = match s.find(['e', 'E']) {
        Some(i) => (&s[..i], s[i + 1..].parse::<i32>().ok().filter(|e| e.abs() <= 400)?),
        None => (s.as_str(), 0),
    };
    let mut parts = mantissa.split(decimal);
    let (int, frac) = (parts.next()?, parts.next().unwrap_or(""));
    if parts.next().is_some() || frac.contains(thousand) {
        return None;
    }
    let groups: Vec<&str> = int.split(thousand).collect();
    if groups.len() > 1 && (groups[0].is_empty() || groups[0].len() > 3 || groups[1..].iter().any(|g| g.len() != 3)) {
        return None;
    }
    let digits = format!("{}{}", groups.concat(), frac);
    let n: BigInt = if digits.is_empty() { return None } else { digits.parse().ok()? };
    let shift = exponent - frac.len() as i32;
    let ten: BigInt = Pow::pow(BigInt::from(10), shift.unsigned_abs());
    Some(if shift < 0 { BigRational::new(n, ten) } else { BigRational::from_integer(n * ten) })
}

fn in_threes(s: &str, sign: char) -> bool {
    s.split(sign).enumerate().all(|(i, g)| if i == 0 { (1..=3).contains(&g.len()) } else { g.len() == 3 })
}

/// What one written number says about its signs: Some(point) when it can be read only one way.
fn says(s: &str) -> Option<Point> {
    let mantissa = s.split(['e', 'E']).next().unwrap_or(s);
    let (dots, commas) = (mantissa.matches('.').count(), mantissa.matches(',').count());
    let after = |c: char| mantissa.rsplit(c).next().map_or(0, str::len);
    let before = |c: char| mantissa.split(c).next().unwrap_or("");
    match (dots, commas) {
        (0, 0) => None,
        (d, c) if d > 0 && c > 0 => Some(if mantissa.rfind('.') > mantissa.rfind(',') { Point::Dot } else { Point::Comma }),
        (1, 0) if after('.') != 3 || matches!(before('.'), "0" | "") || before('.').len() > 3 => Some(Point::Dot),
        (0, 1) if after(',') != 3 || matches!(before(','), "0" | "") || before(',').len() > 3 => Some(Point::Comma),
        // Two dots are thousands: so the comma is that of the decimals. An address (192.168.1.10) or a list (10,20,30) says nothing.
        (d, 0) if d > 1 && in_threes(mantissa, '.') => Some(Point::Comma),
        (0, c) if c > 1 && in_threes(mantissa, ',') => Some(Point::Dot),
        _ => None,
    }
}

/// "5.972e24", "1,250 × 10^3": before a power of ten there is one digit and then the decimals, however many they are.
fn says_before_a_power(s: &str, rest: &str) -> Option<Point> {
    let c = s.chars().nth(1).filter(|c| matches!(c, '.' | ','))?;
    let one = s.matches(['.', ',']).count() == 1 && re!(r"^(?:[eE][-+]?\d|\s*[×x·*]\s*10\s*(?:\^|[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]))").is_match(rest);
    one.then_some(if c == '.' { Point::Dot } else { Point::Comma })
}

/// How the numbers of a text are written: what they say themselves, or else the custom of its language. None when they contradict each other.
pub(crate) fn point_of(text: &str, italian: bool) -> Option<Point> {
    let mut found = None;
    for m in re!(r"\d[\d.,]*\d|\d").find_iter(text) {
        if let Some(p) = says_before_a_power(m.as_str(), &text[m.end()..]).or_else(|| says(m.as_str())) {
            if found.is_some_and(|f| f != p) {
                return None;
            }
            found = Some(p);
        }
    }
    Some(found.unwrap_or(if italian { Point::Comma } else { Point::Dot }))
}

pub(crate) fn number_at(text: &str, point: Point) -> Option<BigRational> {
    read_number(text, point)
}

/// A text with its numbers written for a machine: "2,5 kW" becomes "2.5 kW", "1.250,50" becomes "1250.5". None when they contradict each
/// other ("1.5 and 2,5").
pub(crate) fn plain_numbers_in(text: &str, italian: bool) -> Option<String> {
    let text = re!(r"(\d)[\u{a0}\u{202f}](\d{3})").replace_all(text, "$1$2");
    let point = point_of(&text, italian)?;
    let plain = re!(r"\d+(?:[.,]\d+)+").replace_all(&text, |c: &regex::Captures| {
        let said = read_number(&c[0], point).map(|n| say(&Val::Exact(n), Point::Dot));
        said.filter(|s| s.exact).map_or_else(|| c[0].to_string(), |s| s.plain)
    });
    Some(plain.into_owned())
}

// ---- what is written, piece by piece ----------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Debug)]
enum Fun {
    Sqrt,
    Cbrt,
    Factorial,
    Abs,
    Sin,
    Cos,
    Tan,
    Asin,
    Acos,
    Atan,
    Ln,
    Log10,
    Log2,
    Log,
    Exp,
    Floor,
    Ceil,
    Round,
    Pow,
    Min,
    Max,
    Gcd,
    Lcm,
}

#[derive(Clone, PartialEq, Debug)]
enum Tok {
    Num(BigRational, String),
    /// A part of what follows: "half of", "un terzo di", "il doppio di".
    Part(i64, i64),
    Op(char),
    /// Straight after what is before it: al quadrato, squared, ².
    Raise(u32),
    Open,
    Close,
    Sep,
    Percent,
    /// "% di", "percent of": what comes after is what the part is taken of.
    PercentOf,
    Bang,
    Mod,
    Degrees,
    Pi,
    E,
    /// `true` when it is followed by its brackets, `false` when by what it applies to ("radice di 144").
    Fun(Fun, bool),
}

/// Words that are a sign. Longer ones first, so that "elevato alla" is not read as "alla".
fn phrases() -> &'static [(&'static str, Tok)] {
    static P: OnceLock<Vec<(&'static str, Tok)>> = OnceLock::new();
    P.get_or_init(|| {
        let mut all: Vec<(&'static str, Tok)> = Vec::new();
        let mut say = |words: &'static str, t: Tok| all.extend(words.split('|').map(|w| (w, t.clone())));
        say("moltiplicato per|moltiplicata per|moltiplicati per|multiplied by|times|per|volte|x", Tok::Op('*'));
        say("diviso per|divisa per|divisi per|diviso|divisa|fratto|divided by|over", Tok::Op('/'));
        say("più|piu|piu'|plus", Tok::Op('+'));
        say("meno|minus", Tok::Op('-'));
        say("elevato alla|elevato a|elevato|elevata alla|elevata a|alla potenza di|alla|to the power of|raised to the power of|raised to", Tok::Op('^'));
        say("al quadrato|alla seconda|elevato al quadrato|elevato alla seconda|squared", Tok::Raise(2));
        say("al cubo|alla terza|elevato al cubo|elevato alla terza|cubed", Tok::Raise(3));
        say("alla quarta|elevato alla quarta", Tok::Raise(4));
        say("alla quinta|elevato alla quinta", Tok::Raise(5));
        say("la radice quadrata di|radice quadrata di|radice quadrata|la radice di|radice di|the square root of|square root of|square root", Tok::Fun(Fun::Sqrt, false));
        say("la radice cubica di|radice cubica di|radice cubica|the cube root of|cube root of|cube root", Tok::Fun(Fun::Cbrt, false));
        say("il fattoriale di|fattoriale di|fattoriale|the factorial of|factorial of", Tok::Fun(Fun::Factorial, false));
        say("il logaritmo naturale di|logaritmo naturale di|the natural logarithm of|natural log of", Tok::Fun(Fun::Ln, false));
        say("il logaritmo di|logaritmo di|the logarithm of|logarithm of|log of", Tok::Fun(Fun::Log10, false));
        say("il seno di|seno di|the sine of|sine of", Tok::Fun(Fun::Sin, false));
        say("il coseno di|coseno di|the cosine of|cosine of", Tok::Fun(Fun::Cos, false));
        say("la tangente di|tangente di|the tangent of|tangent of", Tok::Fun(Fun::Tan, false));
        say("la metà di|metà di|half of|half", Tok::Part(1, 2));
        say("un terzo di|un terzo del|a third of|one third of", Tok::Part(1, 3));
        say("due terzi di|two thirds of", Tok::Part(2, 3));
        say("un quarto di|a quarter of|one quarter of", Tok::Part(1, 4));
        say("tre quarti di|three quarters of", Tok::Part(3, 4));
        say("un quinto di|a fifth of|one fifth of", Tok::Part(1, 5));
        say("un decimo di|a tenth of|one tenth of", Tok::Part(1, 10));
        say("il doppio di|doppio di|double|twice", Tok::Part(2, 1));
        say("il triplo di|triplo di|triple", Tok::Part(3, 1));
        say("per cento di|percento di|per cento del|percento del|per cento su|percento su|percent of|per cent of", Tok::PercentOf);
        say("per cento|percento|percent|per cent", Tok::Percent);
        say("modulo|mod", Tok::Mod);
        say("gradi|degrees|deg", Tok::Degrees);
        say("pi greco|pigreco|pi", Tok::Pi);
        all.sort_by_key(|(w, _)| std::cmp::Reverse(w.len()));
        all
    })
}

const FUNCTIONS: &[(&str, Fun)] = &[
    ("sqrt", Fun::Sqrt),
    ("radice", Fun::Sqrt),
    ("cbrt", Fun::Cbrt),
    ("abs", Fun::Abs),
    ("arcsin", Fun::Asin),
    ("asin", Fun::Asin),
    ("arccos", Fun::Acos),
    ("acos", Fun::Acos),
    ("arctan", Fun::Atan),
    ("atan", Fun::Atan),
    ("sin", Fun::Sin),
    ("sen", Fun::Sin),
    ("cos", Fun::Cos),
    ("tan", Fun::Tan),
    ("tg", Fun::Tan),
    ("ln", Fun::Ln),
    ("log10", Fun::Log10),
    ("log2", Fun::Log2),
    ("log", Fun::Log),
    ("exp", Fun::Exp),
    ("floor", Fun::Floor),
    ("ceil", Fun::Ceil),
    ("round", Fun::Round),
    ("pow", Fun::Pow),
    ("min", Fun::Min),
    ("max", Fun::Max),
    ("gcd", Fun::Gcd),
    ("mcd", Fun::Gcd),
    ("lcm", Fun::Lcm),
    ("mcm", Fun::Lcm),
];

/// Cuts a text into pieces, up to the first word that is not of a calculation. Gives back the pieces and what was left.
fn cut<'a>(text: &'a str, point: Point) -> (Vec<Tok>, &'a str) {
    let mut out: Vec<Tok> = Vec::new();
    let mut at = 0usize;
    let mut done = 0usize;
    let letter = |c: Option<char>| c.is_some_and(char::is_alphabetic);
    while at < text.len() {
        let rest = &text[at..];
        let c = rest.chars().next().unwrap_or(' ');
        if c.is_whitespace() {
            at += c.len_utf8();
            continue;
        }
        // 1 250 000: groups of three with a space between them.
        let number = re!(r"^(?:\d{1,3}(?:[ \u{a0}\u{202f}'’]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*|[.,]\d+)(?:[eE][+-]?\d+)?")
            .find(rest)
            .filter(|m| !m.as_str().contains(' ') || !rest[m.end()..].starts_with(|c: char| c.is_ascii_digit()));
        if let Some(m) = number {
            let mut s = m.as_str();
            // "2e" is not a number with an exponent: "7 e 8" are two.
            if letter(rest[m.end()..].chars().next()) {
                s = s.trim_end_matches(|c: char| c.is_ascii_digit() || matches!(c, '+' | '-')).trim_end_matches(['e', 'E']);
                if s.is_empty() || !m.as_str().contains(['e', 'E']) {
                    s = m.as_str();
                }
            }
            // A number straight after another one is a list, not a sum.
            if matches!(out.last(), Some(Tok::Num(..))) {
                break;
            }
            let Some(n) = read_number(s, point) else { break };
            out.push(Tok::Num(n, s.to_string()));
            at += s.len();
            done = at;
            continue;
        }
        let sign = match c {
            '+' => Some(Tok::Op('+')),
            '-' | '−' | '–' => Some(Tok::Op('-')),
            '×' | '·' | '⋅' | '∙' => Some(Tok::Op('*')),
            '*' if rest.starts_with("**") => {
                at += 1;
                Some(Tok::Op('^'))
            }
            '*' => Some(Tok::Op('*')),
            '/' | '÷' | '∕' => Some(Tok::Op('/')),
            // 12 : 4, as it is written at school.
            ':' if matches!(out.last(), Some(Tok::Num(..) | Tok::Close)) && rest[1..].trim_start().starts_with(|c: char| c.is_ascii_digit() || c == '(') => Some(Tok::Op('/')),
            '^' => Some(Tok::Op('^')),
            '(' | '[' | '{' => Some(Tok::Open),
            ')' | ']' | '}' => Some(Tok::Close),
            ';' => Some(Tok::Sep),
            ',' => Some(Tok::Sep),
            '!' => Some(Tok::Bang),
            '²' => Some(Tok::Raise(2)),
            '³' => Some(Tok::Raise(3)),
            '⁴' => Some(Tok::Raise(4)),
            '√' => Some(Tok::Fun(Fun::Sqrt, false)),
            '∛' => Some(Tok::Fun(Fun::Cbrt, false)),
            'π' => Some(Tok::Pi),
            '°' => Some(Tok::Degrees),
            '½' => Some(Tok::Part(1, 2)),
            _ => None,
        };
        if let Some(t) = sign {
            // A comma and a bracket mean something only inside brackets.
            let depth = out.iter().fold(0i32, |d, t| d + i32::from(*t == Tok::Open) - i32::from(*t == Tok::Close));
            if matches!(t, Tok::Sep | Tok::Close) && depth <= 0 {
                break;
            }
            out.push(t);
            at += c.len_utf8();
            done = at;
            continue;
        }
        if c == '%' {
            let after = rest[1..].trim_start();
            let of = re!(r"^(?:di|del|della|dell'|dei|degli|delle|su|sul|of|on)\b").find(after);
            if let Some(m) = of {
                out.push(Tok::PercentOf);
                at = text.len() - after.len() + m.end();
            } else {
                // 17 % 5 is the rest of a division, 15% is a part.
                let modulo = after.starts_with(|c: char| c.is_ascii_digit() || c == '(') && text[..at].ends_with(' ');
                out.push(if modulo { Tok::Mod } else { Tok::Percent });
                at += 1;
            }
            done = at;
            continue;
        }
        if matches!(c, '€' | '$' | '£') {
            at += c.len_utf8();
            done = at;
            continue;
        }
        let before_letter = letter(text[..at].chars().next_back());
        if !before_letter {
            if let Some((name, f)) = FUNCTIONS.iter().find(|(n, _)| rest.strip_prefix(n).is_some_and(|r| r.trim_start().starts_with('('))) {
                out.push(Tok::Fun(*f, true));
                at += name.len();
                continue;
            }
            if let Some((w, t)) = phrases().iter().find(|(w, _)| rest.strip_prefix(w).is_some_and(|r| !letter(r.chars().next()))) {
                out.push(t.clone());
                at += w.len();
                done = at;
                continue;
            }
            if let Some(m) = re!(r"^(?:euros?|dollari|dollars?)\b").find(rest) {
                at += m.end();
                done = at;
                continue;
            }
            // e is a number only next to a sign: "ln(e)", "e^2". In Italian it is "and".
            if let Some(after) = rest.strip_prefix('e').filter(|r| !letter(r.chars().next())) {
                let next = after.trim_start().chars().next();
                if next == Some('^') || (next == Some(')') && matches!(out.last(), Some(Tok::Open))) {
                    out.push(Tok::E);
                    at += 1;
                    done = at;
                    continue;
                }
            }
        }
        break;
    }
    (out, &text[done..])
}

// ---- working it out ---------------------------------------------------------------------------------------------------------------

struct Sum<'a> {
    t: &'a [Tok],
    i: usize,
    deep: u32,
    /// Angles without a unit: read as degrees, or as radians.
    degrees: bool,
    /// An angle without a unit was met.
    unsaid: bool,
}

impl Sum<'_> {
    fn peek(&self) -> Option<&Tok> {
        self.t.get(self.i)
    }
    fn eat(&mut self, t: &Tok) -> bool {
        let yes = self.peek() == Some(t);
        self.i += usize::from(yes);
        yes
    }
    fn expr(&mut self) -> Got<Val> {
        self.deep += 1;
        if self.deep > 60 {
            return Err(No::NotOne);
        }
        let mut left = self.term()?.0;
        while let Some(Tok::Op(op @ ('+' | '-'))) = self.peek().cloned() {
            self.i += 1;
            let (right, part) = self.term()?;
            // 100 - 20% is 80: a part of what is before it, as on every calculator.
            let right = if part { left.clone().times(right)? } else { right };
            left = if op == '+' { left.add(right)? } else { left.sub(right)? };
        }
        self.deep -= 1;
        Ok(left)
    }
    /// The value, and whether it is only a percentage ("20%").
    fn term(&mut self) -> Got<(Val, bool)> {
        let from = self.i;
        let mut left = self.signed()?;
        let mut part = self.t[from..self.i].last() == Some(&Tok::Percent);
        let mut divided = false;
        loop {
            let op = match self.peek() {
                Some(Tok::Op(o @ ('*' | '/'))) => *o,
                Some(Tok::Mod) => '%',
                Some(Tok::PercentOf) => 'p',
                // 2(3+4), 2π
                Some(Tok::Open | Tok::Pi | Tok::Fun(..)) => {
                    if divided {
                        return Err(No::NotOne); // 6/2(1+2) is read in two ways
                    }
                    left = left.times(self.signed()?)?;
                    part = false;
                    continue;
                }
                _ => return Ok((left, part)),
            };
            self.i += 1;
            let right = self.signed()?;
            part = false;
            divided = op == '/';
            left = match op {
                '*' => left.times(right)?,
                '/' => left.over(right)?,
                '%' => left.rest(right)?,
                _ => left.over(whole(100))?.times(right)?,
            };
        }
    }
    fn signed(&mut self) -> Got<Val> {
        self.deep += 1;
        if self.deep > 200 {
            return Err(No::NotOne);
        }
        let v = match self.peek().cloned() {
            Some(Tok::Op('+')) => {
                self.i += 1;
                self.signed()?
            }
            // -2^2 is -4: the power comes first.
            Some(Tok::Op('-')) => {
                self.i += 1;
                self.signed()?.neg()
            }
            Some(Tok::Part(a, b)) => {
                self.i += 1;
                self.signed()?.times(Val::Exact(BigRational::new(a.into(), b.into())))?
            }
            _ => self.power()?,
        };
        self.deep -= 1;
        Ok(v)
    }
    fn power(&mut self) -> Got<Val> {
        let base = self.after()?;
        if self.eat(&Tok::Op('^')) {
            let by = self.signed()?;
            return base.power(by);
        }
        Ok(base)
    }
    fn after(&mut self) -> Got<Val> {
        let mut v = self.one()?;
        loop {
            match self.peek() {
                Some(Tok::Bang) => v = v.factorial()?,
                Some(Tok::Percent) => v = v.over(whole(100))?,
                Some(Tok::Raise(n)) => v = v.power(whole(i64::from(*n)))?,
                _ => return Ok(v),
            }
            self.i += 1;
        }
    }
    fn one(&mut self) -> Got<Val> {
        let t = self.peek().cloned().ok_or(No::NotOne)?;
        self.i += 1;
        match t {
            Tok::Num(n, _) => Ok(Val::Exact(n)),
            Tok::Pi => Ok(Val::Near(std::f64::consts::PI)),
            Tok::E => Ok(Val::Near(std::f64::consts::E)),
            Tok::Open => {
                let v = self.expr()?;
                if self.eat(&Tok::Close) { Ok(v) } else { Err(No::NotOne) }
            }
            Tok::Fun(f, brackets) => {
                let mut args = Vec::new();
                let mut degrees = false;
                if brackets {
                    if !self.eat(&Tok::Open) {
                        return Err(No::NotOne);
                    }
                    loop {
                        args.push(self.expr()?);
                        degrees |= self.eat(&Tok::Degrees);
                        if !self.eat(&Tok::Sep) {
                            break;
                        }
                    }
                    if !self.eat(&Tok::Close) {
                        return Err(No::NotOne);
                    }
                } else {
                    // "radice di -4" too has an answer: there is none.
                    args.push(if matches!(self.peek(), Some(Tok::Op('-'))) { self.signed()? } else { self.power()? });
                    degrees = self.eat(&Tok::Degrees);
                }
                self.call(f, args, degrees)
            }
            _ => Err(No::NotOne),
        }
    }
    fn call(&mut self, f: Fun, mut args: Vec<Val>, degrees: bool) -> Got<Val> {
        use Fun::*;
        let many = args.len();
        if matches!(f, Min | Max | Gcd | Lcm) {
            if many < 2 {
                return Err(No::NotOne);
            }
            if matches!(f, Min | Max) {
                let pick = |a: Val, b: Val| {
                    let less = match (&a, &b) {
                        (Val::Exact(x), Val::Exact(y)) => x < y,
                        _ => a.f() < b.f(),
                    };
                    if less == (f == Min) { a } else { b }
                };
                return args.into_iter().reduce(pick).ok_or(No::NotOne);
            }
            let ints: Option<Vec<BigInt>> = args.iter().map(|a| a.integer().map(|i| i.abs()).filter(|i| !i.is_zero())).collect();
            let of = |a: BigInt, b: BigInt| {
                let (mut x, mut y) = (a.clone(), b.clone());
                while !y.is_zero() {
                    (x, y) = (y.clone(), x % y);
                }
                if f == Gcd { x } else { a * b / x }
            };
            return ints.and_then(|v| v.into_iter().reduce(of)).map(|i| Val::Exact(BigRational::from_integer(i))).ok_or(No::NotOne);
        }
        if many == 2 && matches!(f, Pow | Log) {
            let b = args.pop().ok_or(No::NotOne)?;
            let a = args.pop().ok_or(No::NotOne)?;
            if f == Pow {
                return a.power(b);
            }
            let v = a.f().ln() / b.f().ln();
            return tidy(v, |k| b.clone().power(whole(k)).ok().is_some_and(|p| (p.f() / a.f() - 1.0).abs() < 1e-12));
        }
        if many != 1 {
            return Err(No::NotOne);
        }
        let a = args.pop().ok_or(No::NotOne)?;
        let v = a.f();
        let angle = |s: &mut Self| {
            if !degrees && a.is_zero() {
                return v;
            }
            s.unsaid |= !degrees;
            if degrees || s.degrees { v.to_radians() } else { v }
        };
        match f {
            Sqrt => a.root(2),
            Cbrt => a.root(3),
            Factorial => a.factorial(),
            Abs => Ok(if v < 0.0 { a.neg() } else { a }),
            Sin => tidy_angle(angle(self).sin()),
            Cos => tidy_angle(angle(self).cos()),
            Tan => {
                let x = angle(self);
                if x.cos().abs() < 1e-15 { Err(No::NotReal) } else { tidy_angle(x.tan()) }
            }
            Asin | Acos if v.abs() > 1.0 => Err(No::NotReal),
            Asin => Val::near(v.asin()),
            Acos => Val::near(v.acos()),
            Atan => Val::near(v.atan()),
            Ln | Log10 | Log2 | Log if v <= 0.0 => Err(No::NotReal),
            Ln => Val::near(v.ln()),
            Log10 | Log => tidy(v.log10(), |k| whole(10).power(whole(k)).ok().is_some_and(|p| (p.f() / v - 1.0).abs() < 1e-13)),
            Log2 => tidy(v.log2(), |k| whole(2).power(whole(k)).ok().is_some_and(|p| (p.f() / v - 1.0).abs() < 1e-13)),
            Exp => Val::near(v.exp()),
            Floor => a.round_to(BigRational::floor),
            Ceil => a.round_to(BigRational::ceil),
            Round => a.round_to(BigRational::round),
            _ => Err(No::NotOne),
        }
    }
}

/// A logarithm that is a whole number is exactly that number.
fn tidy(v: f64, is: impl Fn(i64) -> bool) -> Got<Val> {
    let k = v.round();
    if (v - k).abs() < 1e-9 && k.abs() < 4000.0 && is(k as i64) { Ok(whole(k as i64)) } else { Val::near(v) }
}

/// The sines everybody knows are those numbers: the sine of 30 degrees is a half, not 0.49999999999999994.
fn tidy_angle(v: f64) -> Got<Val> {
    for (n, d) in [(0, 1), (1, 2), (1, 1), (-1, 2), (-1, 1)] {
        if (v - n as f64 / d as f64).abs() < 1e-14 {
            return Ok(Val::Exact(BigRational::new(n.into(), d.into())));
        }
    }
    Val::near(v)
}

fn work_out(t: &[Tok], degrees: bool) -> Got<(Val, bool)> {
    let mut s = Sum { t, i: 0, deep: 0, degrees, unsaid: false };
    let v = s.expr()?;
    if s.i == t.len() { Ok((v, s.unsaid)) } else { Err(No::NotOne) }
}

// ---- saying it --------------------------------------------------------------------------------------------------------------------

/// A result in words: as people of that language write it, and plain ("7.5") for who compares it.
#[derive(Clone, Debug)]
pub(crate) struct Said {
    pub text: String,
    pub plain: String,
    pub exact: bool,
    pub fraction: Option<String>,
}

fn group(digits: &str, sign: char) -> String {
    if digits.len() < 5 {
        return digits.to_string();
    }
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(sign);
        }
        out.push(c);
    }
    out
}

/// "-1234.5" as people write it: −1.234,5 or −1,234.5.
pub(crate) fn write_plain(plain: &str, point: Point) -> String {
    let (t, d) = if point == Point::Comma { ('.', ',') } else { (',', '.') };
    let (minus, body) = plain.strip_prefix('-').map_or(("", plain), |b| ("−", b));
    let (int, frac) = body.split_once('.').map_or((body, None), |(a, b)| (a, Some(b)));
    format!("{minus}{}{}", group(int, t), frac.map(|f| format!("{d}{f}")).unwrap_or_default())
}

fn significant(v: f64, n: usize) -> String {
    if v == 0.0 {
        return "0".into();
    }
    let decimals = (n as i32 - 1 - v.abs().log10().floor() as i32).clamp(0, 30) as usize;
    let s = format!("{v:.decimals$}");
    if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s }
}

fn scientific(v: &Val, point: Point) -> Option<String> {
    // The digits come from the whole number itself: it may be too large for a float.
    let r = match v {
        Val::Exact(r) => r.clone(),
        Val::Near(f) => BigRational::from_float(*f)?,
    };
    let int = r.abs().to_integer().to_string();
    if int.len() < 16 {
        return None;
    }
    let head: f64 = format!("{}.{}", &int[..1], &int[1..int.len().min(12)]).parse().ok()?;
    Some(format!("{}{} × 10^{}", if r.is_negative() { "−" } else { "" }, write_plain(&significant(head, 8), point), int.len() - 1))
}

pub(crate) fn say(v: &Val, point: Point) -> Said {
    if let Val::Exact(r) = v {
        if r.is_integer() {
            let digits = r.to_integer().to_string();
            let long = digits.len() > 45;
            let text = if long { scientific(v, point).unwrap_or_else(|| digits.clone()) } else { write_plain(&digits, point) };
            return Said { text, plain: digits, exact: !long, fraction: None };
        }
        // Decimals that end: only twos and fives below the line.
        let (mut d, mut twos, mut fives) = (r.denom().clone(), 0u32, 0u32);
        let (two, five) = (BigInt::from(2), BigInt::from(5));
        while (&d % &two).is_zero() && twos < 40 {
            d /= &two;
            twos += 1;
        }
        while (&d % &five).is_zero() && fives < 40 {
            d /= &five;
            fives += 1;
        }
        let fraction = (r.denom() <= &BigInt::from(9999)).then(|| format!("{}/{}", r.numer(), r.denom()));
        let places = twos.max(fives);
        if d.is_one() && places <= 18 {
            let scaled = (r * BigRational::from_integer(Pow::pow(BigInt::from(10), places))).to_integer();
            let digits = format!("{:0>w$}", scaled.abs().to_string(), w = places as usize + 1);
            let (int, frac) = digits.split_at(digits.len() - places as usize);
            let plain = format!("{}{int}.{frac}", if r.is_negative() { "-" } else { "" });
            return Said { text: write_plain(&plain, point), plain, exact: true, fraction };
        }
        let plain = significant(v.f(), 11);
        return Said { text: write_plain(&plain, point), plain, exact: false, fraction };
    }
    let f = v.f();
    if let Some(text) = scientific(v, point) {
        return Said { text, plain: significant(f, 11), exact: false, fraction: None };
    }
    if f != 0.0 && f.abs() < 1e-6 {
        let s = format!("{f:.6e}");
        let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
        let m = m.trim_end_matches('0').trim_end_matches('.');
        return Said { text: format!("{} × 10^{e}", write_plain(m, point)), plain: s.clone(), exact: false, fraction: None };
    }
    let plain = significant(f, 11);
    Said { text: write_plain(&plain, point), plain, exact: false, fraction: None }
}

impl Said {
    /// The other ways an answer may give the same result: rounded, or as a fraction.
    pub(crate) fn also(&self) -> Vec<String> {
        let mut out: Vec<String> = self.fraction.iter().cloned().collect();
        if let (Ok(v), Some(frac)) = (self.plain.parse::<f64>(), self.plain.split_once('.').map(|(_, f)| f.len())) {
            for d in [1usize, 2, 3, 4, 5, 6] {
                // With two figures at least: 0.83 is five sixths, 0.8 is not.
                if d < frac && v.abs() * 10f64.powi(d as i32) >= 9.5 {
                    out.push(format!("{v:.d$}"));
                }
            }
        }
        out.dedup();
        out
    }
}

/// The calculation as it was read, with the signs of a book: so who asked sees that "1.250" was taken for one thousand two hundred and fifty.
fn write(t: &[Tok], point: Point) -> String {
    let mut out = String::new();
    let num = |n: &BigRational| say(&Val::Exact(n.clone()), point).text;
    for (i, k) in t.iter().enumerate() {
        let tight = i == 0 || matches!(t[i - 1], Tok::Open | Tok::Fun(..) | Tok::Op('^')) || (matches!(t[i - 1], Tok::Op('-' | '+')) && (i == 1 || matches!(t[i - 2], Tok::Open | Tok::Op(_) | Tok::Sep)));
        let s = match k {
            Tok::Num(n, _) => num(n),
            Tok::Part(a, 1) => format!("{a} ×"),
            Tok::Part(a, b) => format!("{a}/{b} ×"),
            Tok::Op('*') => "×".into(),
            Tok::Op('/') => "÷".into(),
            Tok::Op('-') => "−".into(),
            Tok::Op(c) => c.to_string(),
            Tok::Raise(n) => format!("^{n}"),
            Tok::Open => "(".into(),
            Tok::Close => ")".into(),
            Tok::Sep => ";".into(),
            Tok::Percent => "%".into(),
            Tok::PercentOf => if point == Point::Comma { "% di".into() } else { "% of".into() },
            Tok::Bang => "!".into(),
            Tok::Mod => "mod".into(),
            Tok::Degrees => "°".into(),
            Tok::Pi => "π".into(),
            Tok::E => "e".into(),
            Tok::Fun(f, _) => match f {
                Fun::Sqrt => "√".into(),
                Fun::Cbrt => "∛".into(),
                Fun::Factorial => "fact ".into(),
                Fun::Log10 => "log₁₀".into(),
                Fun::Log2 => "log₂".into(),
                other => format!("{other:?}").to_lowercase(),
            },
        };
        let stuck = tight || matches!(k, Tok::Close | Tok::Percent | Tok::PercentOf | Tok::Bang | Tok::Raise(_) | Tok::Degrees | Tok::Sep | Tok::Op('^')) || (*k == Tok::Open && matches!(t[i - 1], Tok::Fun(..)));
        if !stuck {
            out.push(' ');
        }
        out.push_str(&s);
    }
    out.trim().to_string()
}

pub(crate) struct Answer {
    pub title: &'static str,
    pub tool: &'static str,
    pub asked: String,
    pub said: Said,
    pub notes: Vec<String>,
}

impl Answer {
    pub(crate) fn out(self, start: Instant) -> OmniToolOutput {
        // "7 ÷ 0: not possible" has no equals sign.
        let sign = if !self.said.plain.bytes().any(|b| b.is_ascii_digit()) { ":" } else if self.said.exact { " =" } else { " ≈" };
        let line = format!("{}{sign} {}", self.asked, self.said.text);
        let mut block = format!("**{line}**");
        for n in &self.notes {
            block.push_str(&format!("\n- {n}"));
        }
        OmniToolOutput {
            tool: self.tool.into(),
            title: self.title.into(),
            ok: true,
            verified: true,
            duration_ms: start.elapsed().as_secs_f64() * 1000.0,
            summary: std::iter::once(line).chain(self.notes.iter().cloned()).collect::<Vec<_>>().join("; "),
            markdown_block: block,
            structured: json!({ "expression": self.asked, "result": self.said.plain, "also": self.said.also(), "exact": self.said.exact }),
        }
    }
}

fn answer(asked: String, said: Said, notes: Vec<String>) -> Answer {
    Answer { title: "Calculator", tool: "calculator", asked, said, notes }
}

// ---- which questions are calculations --------------------------------------------------------------------------------------------

/// What asks for a calculation. What comes after it must be one, whole.
fn lead() -> &'static Regex {
    re!(
        r"(?x)(?:^|[\s,.:;(])(?:
            (?:mi\s+)?(?:sai|puoi|potresti|riesci\s+a)\s+(?:dirmi|dire|calcolare|calcolarmi)(?:\s+quanto\s+(?:fa|è|fanno|viene))?
          | quanto\s+(?:fa|fanno|è|e'|vale|viene|farebbe|sarebbe|risulta|dà)
          | (?:calcola|calcolami|calcolare|calcolate|svolgi|computa|risolvi)(?:\s+(?:esattamente|il\s+risultato\s+di|il\s+valore\s+di|quanto\s+fa|quanto\s+è))?
          | (?:qual\s*è\s+|dimmi\s+|trova\s+)?(?:il\s+)?(?:risultato|valore)\s+(?:di|della|del|dell')
          | qual\s*è
          | (?:please\s+)?(?:can\s+you\s+|could\s+you\s+)?(?:calculate|compute|evaluate|work\s+out|solve)(?:\s+(?:exactly|the\s+(?:value|result)\s+of))?
          | what(?:'s|\s+is|\s+are|s)(?:\s+the\s+(?:value|result|sum|product)\s+of)?
          | how\s+much\s+(?:is|are|does)
          | find\s+the\s+value\s+of
          | the\s+result\s+of
        )(?:\s*:\s*|\s+)"
    )
}

/// What may follow a calculation without changing it.
fn only_manners(rest: &str) -> bool {
    re!(
        r"(?x)^(?:\s|[.,;:?!=\x22'`»”)]|per\s+favore|perfavore|grazie|please|thanks|thank\s+you|secondo\s+te|esattamente|exactly|precisely|in\s+totale|in\s+total|circa|about|step[\s-]by[\s-]step|passo\s+passo|con\s+i\s+passaggi|(?:e\s+)?(?:spiega|spiegami|mostra|mostrami|fammi\s+vedere)\b.*|and\s+(?:explain|show)\b.*|with\s+(?:the\s+)?steps|il\s+risultato|quanto\s+fa|e)*$"
    )
    .is_match(rest)
}

/// Reads the whole of `body` as a calculation: with a sign in it, and nothing after it but good manners.
fn read(body: &str, italian: bool, strict: bool) -> Option<Answer> {
    let body = body.trim();
    if body.is_empty() || !body.chars().any(|c| c.is_ascii_digit() || c == 'π') {
        return None;
    }
    let point = point_of(body, italian)?;
    let (mut toks, rest) = cut(body, point);
    while matches!(toks.last(), Some(Tok::Op(_) | Tok::Sep)) {
        toks.pop();
    }
    // In "12 + 3!" the mark may be a factorial or only a loud voice.
    let loud = toks.last() == Some(&Tok::Bang) && !rest.contains(['?', '=']) && toks.iter().any(|t| matches!(t, Tok::Op(_)));
    if loud || !only_manners(rest) {
        return None;
    }
    let signs = toks.iter().skip(1).filter(|t| matches!(t, Tok::Op(_) | Tok::Raise(_) | Tok::PercentOf | Tok::Percent | Tok::Bang | Tok::Mod)).count();
    let asks = signs > 0 || toks.iter().any(|t| matches!(t, Tok::Fun(..) | Tok::Part(..)));
    if !asks || (toks.len() == 2 && toks[1] == Tok::Percent) {
        return None;
    }
    // Alone, without being asked, only what cannot be a date, a telephone number, a pair of years or a score.
    if strict && toks.iter().all(|t| matches!(t, Tok::Num(..) | Tok::Op('-' | '/'))) && !body.contains(' ') && !body.ends_with('=') {
        return None;
    }
    let shown = write(&toks, point);
    let no = |why: &str| Said { text: why.to_string(), plain: why.to_string(), exact: true, fraction: None };
    match work_out(&toks, true) {
        Ok((v, false)) => {
            let said = say(&v, point);
            let notes = said.fraction.iter().filter(|_| !said.exact).map(|f| format!("{} {f}", if italian { "Esatto:" } else { "Exact:" })).collect();
            Some(answer(shown, said, notes))
        }
        // An angle without a unit may be either: both are said.
        Ok((deg, true)) => {
            let rad = work_out(&toks, false).ok()?.0;
            let (a, b) = (say(&deg, point), say(&rad, point));
            Some(answer(format!("{shown} ({})", if italian { "in gradi" } else { "in degrees" }), a, vec![format!("{} {}", if italian { "In radianti:" } else { "In radians:" }, b.text)]))
        }
        Err(No::ByZero) => Some(answer(shown, no(if italian { "non si può: non si divide per zero" } else { "not possible: nothing can be divided by zero" }), vec![])),
        Err(No::NotReal) => Some(answer(shown, no(if italian { "non esiste tra i numeri reali" } else { "does not exist among the real numbers" }), vec![])),
        Err(No::NotOne) => None,
    }
}

const N: &str = r"(\d[\d.,'’]*\d|\d)";

/// Percentages said in words: a discount, a rise, what part one number is of another.
fn percentages(low: &str, italian: bool) -> Option<Answer> {
    static ALL: OnceLock<Vec<(Regex, u8)>> = OnceLock::new();
    let money = r"(?:\s*(?:€|\$|euro|dollars?))?";
    let all = ALL.get_or_init(|| {
        let p = r"\s*(?:%|per\s*cento|percento|percent)";
        [
            // kind 1: first the part, then the number, less. 2: the number, then the part, less. 3 and 4: more. 5: a on b. 6: b, then a.
            (format!(r"(?:sconto|ribasso|riduzione)\s+(?:del\s+|di\s+)?{N}{p}\s+(?:su|di|a)\s+(?:€\s*)?{N}{money}"), 1),
            (format!(r"{N}{p}\s+(?:off|discount\s+on)\s+(?:of\s+)?(?:\$\s*)?{N}{money}"), 1),
            (format!(r"{N}{money}\s+(?:scontat[oaie]|ribassat[oaie]|diminuit[oaie]|ridott[oaie]|con\s+(?:lo\s+|uno\s+)?sconto)\s+(?:del\s+|di\s+|dal\s+)?{N}{p}"), 2),
            (format!(r"{N}{money}\s+(?:with\s+(?:a\s+)?|decreased\s+by\s+|reduced\s+by\s+|minus\s+){N}{p}(?:\s+discount)?"), 2),
            (format!(r"(?:aumento|rincaro)\s+(?:del\s+|di\s+)?{N}{p}\s+(?:su|di|a)\s+(?:€\s*)?{N}{money}"), 3),
            (format!(r"{N}{money}\s+(?:aumentat[oaie]|rincarat[oaie]|cresciut[oaie])\s+(?:del\s+|di\s+)?{N}{p}"), 4),
            (format!(r"(?:increase\s+)?{N}{money}\s+(?:increased\s+)?by\s+{N}{p}"), 4),
            (format!(r"(?:che|quale|quanta)\s+percentuale\s+(?:è|sono|rappresenta(?:no)?)\s+{N}{money}\s+(?:su|di)\s+{N}{money}"), 5),
            (format!(r"{N}{money}\s+(?:è|sono)\s+(?:il\s+)?(?:che|quale|quanta)\s+percentuale\s+(?:su|di)\s+{N}{money}"), 5),
            (format!(r"{N}{money}\s+(?:su|di)\s+{N}{money}\s+in\s+percentuale"), 5),
            (format!(r"{N}{money}\s+is\s+what\s+percent(?:age)?\s+of\s+{N}{money}"), 5),
            (format!(r"what\s+percent(?:age)?\s+of\s+{N}{money}\s+is\s+{N}{money}"), 6),
        ]
        .into_iter()
        .map(|(p, k)| (Regex::new(&format!(r"^(?:(?:quanto\s+(?:fa|è|viene|costa|pago)|calcola|qual\s*è|what\s+is|what's|calculate|how\s+much\s+is)\s*:?\s+)?(?:lo\s+|il\s+|un\s+|uno\s+|la\s+|a\s+)?{p}\s*[?.!=]*$")).expect("percent pattern"), k))
        .collect()
    });
    let (c, kind) = all.iter().find_map(|(r, k)| r.captures(low).map(|c| (c, *k)))?;
    let point = point_of(&format!("{} {}", &c[1], &c[2]), italian)?;
    let (a, b) = (Val::Exact(read_number(&c[1], point)?), Val::Exact(read_number(&c[2], point)?));
    let show = |v: &Val| say(v, point).text;
    let hundred = whole(100);
    let (part, of) = match kind {
        1 | 3 => (a, b),
        5 | 6 => {
            let (x, y) = if kind == 5 { (a, b) } else { (b, a) };
            let mut said = say(&x.clone().over(y.clone()).ok()?.times(hundred).ok()?, point);
            said.text.push('%');
            return Some(answer(format!("{} {} {}", show(&x), if italian { "su" } else { "of" }, show(&y)), said, vec![]));
        }
        _ => (b, a),
    };
    let share = of.clone().times(part.clone()).ok()?.over(hundred).ok()?;
    let less = kind <= 2;
    let end = if less { of.clone().sub(share.clone()) } else { of.clone().add(share.clone()) }.ok()?;
    let word = match (italian, less) {
        (true, true) => "Sconto:",
        (true, false) => "Aumento:",
        (false, true) => "Discount:",
        (false, false) => "Increase:",
    };
    Some(answer(format!("{} {} {}%", show(&of), if less { "−" } else { "+" }, show(&part)), say(&end, point), vec![format!("{word} {}", show(&share))]))
}

/// The numbers of a list, however they are parted: "7, 8, 6", "6,5 7 8 5,5", "7,8,6,9", "7 8 e 9".
fn list(text: &str, italian: bool) -> Option<(Vec<BigRational>, Point)> {
    let t = text.trim().trim_end_matches(['?', '.', '!', ' ', '=']).trim_start_matches([':', ' ']).trim_matches(['[', ']', '(', ')']);
    let t = re!(r"(?:\s+(?:e|ed|and|&)\s+)|;|\s*\+\s*").replace_all(t, " ; ").to_string();
    // A comma with a space after it parts; so does one of many without spaces (7,8,6,9).
    let run = re!(r"^\d+(?:,\d+){2,}$").is_match(t.trim());
    let t = if run { t.replace(',', " ; ") } else { re!(r",\s").replace_all(&t, " ; ").to_string() };
    let pieces: Vec<&str> = t.split([';', ' ', '\n', '\t']).map(str::trim).filter(|x| !x.is_empty()).collect();
    if pieces.len() < 2 || pieces.len() > 400 || !pieces.iter().all(|p| re!(r"^[-−]?\d[\d.,]*$").is_match(p)) {
        return None;
    }
    let point = point_of(&pieces.join(" "), italian)?;
    let all: Option<Vec<BigRational>> = pieces
        .iter()
        .map(|p| {
            let (minus, body) = p.strip_prefix(['-', '−']).map_or((false, *p), |b| (true, b));
            read_number(body, point).map(|n| if minus { -n } else { n })
        })
        .collect();
    all.map(|a| (a, point))
}

/// The first run of three numbers or more in a text, as a list.
pub(crate) fn list_in(text: &str) -> Option<Vec<f64>> {
    let m = re!(r"[-−]?\d[\d.,]*(?:(?:\s*[,;]\s*|\s+(?:e|ed|and)\s+|\s+)[-−]?\d[\d.,]*){2,}").find(text)?;
    let (all, _) = list(m.as_str(), is_italian(text))?;
    all.iter().map(|x| x.to_f64().filter(|v| v.is_finite())).collect()
}

/// An average, a middle value or a sum of a list.
fn averages(low: &str, italian: bool) -> Option<Answer> {
    let c = re!(
        r"(?x)^(?:(?:quanto\s+(?:fa|è)|calcola(?:mi)?|calcolare|qual\s*è|quale\s+è|trova|dimmi|fammi|fai|what\s+is|what's|calculate|compute|find|give\s+me)\s*:?\s+)?
          (?:la\s+|the\s+)?(media|mediana|somma|average|mean|median|sum)(?:\s+(?:aritmetica|semplice|arithmetic))?
          (?:\s+(?:dei|delle|degli|di|tra|fra|of|between|the|questi|queste|these|voti|numeri|valori|numbers|values|grades|following|seguenti))*\s*:?\s*
          ([-−\[(]?\d.*)$"
    )
    .captures(low)?;
    let (all, point) = list(&c[2], italian)?;
    let n = all.len();
    let sum: BigRational = all.iter().fold(BigRational::zero(), |a, b| a + b);
    let shown = all.iter().map(|x| say(&Val::Exact(x.clone()), point).text).collect::<Vec<_>>();
    let head = if n > 12 { format!("{} … ({n})", shown[..10].join("; ")) } else { shown.join("; ") };
    let total = say(&Val::Exact(sum.clone()), point).text;
    let word = &c[1];
    let (v, note) = match word {
        "somma" | "sum" => (sum, format!("{} {n}", if italian { "Numeri:" } else { "Numbers:" })),
        "mediana" | "median" => {
            let mut s = all.clone();
            s.sort();
            let mid = if n % 2 == 1 { s[n / 2].clone() } else { (s[n / 2 - 1].clone() + s[n / 2].clone()) / BigRational::from_integer(2.into()) };
            (mid, format!("{} {n}", if italian { "Numeri:" } else { "Numbers:" }))
        }
        _ => (sum / BigRational::from_integer(BigInt::from(n)), if italian { format!("Somma {total}, divisa per {n}") } else { format!("Sum {total}, divided by {n}") }),
    };
    let mut name = word.to_string();
    name[..1].make_ascii_uppercase();
    Some(answer(format!("{name} ({head})"), say(&Val::Exact(v), point), vec![note]))
}

/// "Il 20 per cento di 50", "the square root of 9".
fn read_after_article(body: &str, italian: bool, strict: bool) -> Option<Answer> {
    read(body, italian, strict).or_else(|| re!(r"^(?:il|lo|la|the)\s+(.*)$").captures(body).and_then(|c| read(c.get(1)?.as_str(), italian, strict)))
}

/// One question, one sentence.
fn one(sentence: &str) -> Option<Answer> {
    let low = crate::science::lower_same_length(sentence.trim());
    // Out of reach: too long to be one calculation, or an address.
    if low.len() > 400 || low.contains("://") {
        return None;
    }
    let italian = italian(&low);
    if let Some(m) = re!(r"`([^`\n]{3,200})`").captures(&low) {
        if let Some(a) = read(&m[1], italian, false) {
            return Some(a);
        }
    }
    let bare = low.trim_start_matches(|c: char| matches!(c, ',' | '.' | ':' | ' ' | '-' | '–') && !low.starts_with('-'));
    percentages(bare, italian).or_else(|| averages(bare, italian)).or_else(|| {
        // What comes after the last "quanto fa": before it there may be a story.
        let after = lead().find_iter(&low).filter(|m| m.end() < low.len()).last().map(|m| &low[m.end()..]);
        match after {
            Some(body) => read_after_article(body.trim_start_matches(|c: char| c == ':' || c.is_whitespace()), italian, false),
            None => read_after_article(bare, italian, true),
        }
    })
}

/// Whether who asks writes in Italian: then a comma parts the decimals. Without a word that tells, the numbers do.
fn italian(low: &str) -> bool {
    let words = re!(
        r"(?:^|[^\p{L}])(?:quant[oaie]|fa|calcola\w*|qual|quali|è|di|del|dello|della|dei|degli|delle|il|lo|la|le|gli|una|più|meno|diviso|alla|al|ai|alle|dal|dalla|nel|nella|sul|sulla|radice|metà|terzo|mediana|somma|sconto|sconta\w+|aument\w+|risolvi|dimmi|percentuale|risultato|quadrato|cubo|con|su|e|ed|ma|non|sono|puoi|ho|hai|ha|mi|ti|si|ci|come|dove|quando|chi|perché|anche|era|ogni|euro|numeri|voti|converti|trasforma|decodifica|codifica|traduci|valida|valido|controlla|verifica|trova|spiega|errori|totale|questo|questa|queste|questi|cosa|che|scrivi|binario|esadecimale|giorni)(?:$|[^\p{L}])"
    );
    let english = re!(
        r"(?:^|[^\p{L}])(?:what|what's|is|the|of|calculate|compute|evaluate|how|much|many|are|times|plus|minus|divided|by|root|percent|percentage|average|mean|sum|please|solve|exactly|convert|to|decode|encode|validate|this|these|that|binary|days|and|or|for|from|with|my|your|you|it|an|was|were|which|when|where|who|do|does|did|can|check|find|write|explain|errors|total)(?:$|[^\p{L}])"
    );
    // Words of both languages: they tell only when no other one does ("100 km/h in m/s").
    let either = re!(r"(?:^|[^\p{L}])(?:in|per|un|media|da)(?:$|[^\p{L}])");
    let count = |r: &Regex| r.find_iter(low).count();
    let (here, there) = (count(words), count(english));
    here > there || (here == 0 && there == 0 && count(either) > 0)
}

pub(crate) fn is_italian(text: &str) -> bool {
    italian(&crate::science::lower_same_length(text))
}

/// The sentences of a line, each with its mark (it tells a factorial from a loud voice). Not cut at the dot of 3.5, at the mark of 5!, nor at the
/// semicolon that parts the numbers inside a bracket.
fn sentences(line: &str) -> Vec<&str> {
    let (mut out, mut from, mut depth) = (Vec::new(), 0usize, 0i32);
    for (i, c) in line.char_indices() {
        let after = &line[i + c.len_utf8()..];
        let ends = after.is_empty() || after.starts_with(char::is_whitespace);
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            '?' | '.' if ends => {}
            ';' if ends && depth <= 0 => {}
            '!' if ends && after.trim_start().starts_with(char::is_alphabetic) => {}
            _ => continue,
        }
        if matches!(c, '(' | ')') {
            continue;
        }
        let keep = if matches!(c, '?' | '!') { i + 1 } else { i };
        out.push(&line[from..keep]);
        from = i + 1;
        depth = 0;
    }
    out.push(&line[from..]);
    out
}

/// The calculations of a question: one for each point of a list, one for a single question.
pub fn run(prompt: &str) -> Vec<OmniToolOutput> {
    if prompt.len() > 12_000 || !prompt.bytes().any(|b| b.is_ascii_digit()) {
        return Vec::new();
    }
    let start = Instant::now();
    let mut seen = std::collections::HashSet::new();
    let numbered = crate::omnibrain_policy::numbered_tasks(prompt) > 0;
    let mut pieces = Vec::new();
    for line in prompt.lines() {
        let line = if numbered { re!(r"^\s*\d{1,3}[.)]\s+").replace(line, "").to_string() } else { line.to_string() };
        pieces.extend(sentences(&line).into_iter().map(str::to_string));
    }
    pieces.iter().filter(|p| p.bytes().any(|b| b.is_ascii_digit())).take(200).filter_map(|p| one(p)).filter(|a| seen.insert(a.asked.clone())).take(8).map(|a| a.out(start)).collect()
}

/// A short question that is only a calculation: no model is needed for it.
pub fn is_only_a_calculation(prompt: &str) -> bool {
    let p = prompt.trim();
    p.len() <= 220 && !p.contains('\n') && run(p).len() == 1 && {
        // Nothing else is asked beside it.
        let parts = p.split_inclusive(['?', '.', '!']).filter(|s| s.chars().filter(|c| c.is_alphabetic()).count() > 14).count();
        parts <= 1 && !re!(r"(?i)\b(?:spiega|spiegami|perché|perche|passaggi|passo passo|explain|why|steps?|show)\b").is_match(p)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(q: &str) -> String {
        run(q).first().map_or("-".into(), |o| o.structured["result"].as_str().unwrap_or("?").to_string())
    }

    #[test]
    fn numbers_as_people_write_them() {
        for (q, want) in [
            ("Calcola 3,5 * 2", "7"),
            ("quanto fa 0,1 + 0,2", "0.3"),
            ("quanto fa 1.250 + 750?", "2000"),
            ("what is 1,250 + 750?", "2000"),
            ("what is 1.250 + 750?", "751.25"),
            ("Quanto fa 1.234,50 * 2?", "2469"),
            ("How much is 1,234.50 * 2?", "2469"),
            ("quanto fa 1.250 + 0.5?", "1.75"),
            ("Quanto fa 12 * 37?", "444"),
            ("quanto fa 3 x 4", "12"),
            ("quanto fa 12 : 4?", "3"),
            ("1 250 000 / 2", "625000"),
            ("quanto fa 2,5e3 * 2", "5000"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
    }

    #[test]
    fn exact_however_long() {
        assert_eq!(result("Quanto fa 123456789 * 987654321?"), "121932631112635269");
        assert_eq!(result("Quanto fa 20!?"), "2432902008176640000");
        assert_eq!(result("2^100"), "1267650600228229401496703205376");
        assert_eq!(result("Calcola esattamente: 48273 × 9164 − 7^11"), "-1534952971");
        assert_eq!(result("Compute 3^100 mod 17"), "13");
        assert_eq!(result("Calculate ((37 * 43) + sqrt(1764) - (2^10 / 16)) * 3 exactly."), "4707");
        let third = &run("Quanto fa 1/2 + 1/3?")[0];
        assert_eq!(third.structured["also"][0], "5/6");
        assert!(third.summary.contains("≈ 0,83333333333"), "{}", third.summary);
        assert_eq!(result("quanto fa 1/8"), "0.125");
    }

    #[test]
    fn signs_and_order() {
        for (q, want) in [
            ("quanto fa -5 + 3?", "-2"),
            ("quanto fa -2^2", "-4"),
            ("quanto fa (-2)^2", "4"),
            ("quanto fa 2^3^2", "512"),
            ("quanto fa 10 - 3 - 2", "5"),
            ("quanto fa 7 - -3", "10"),
            ("calcola (3+4)*5-2^3", "27"),
            ("quanto fa 2(3+4)", "14"),
            ("quanto fa 17 mod 5", "2"),
            ("8^(1/3)", "2"),
            ("quanto fa 5 + 3 * 2 - 8 / 4", "9"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
        assert_eq!(result("quanto fa 6/2(1+2)"), "-", "read in two ways: not ours to choose");
    }

    #[test]
    fn words_of_both_languages() {
        for (q, want) in [
            ("radice quadrata di 144", "12"),
            ("qual è la radice quadrata di 2?", "1.4142135624"),
            ("quanto fa 2,5 al quadrato?", "6.25"),
            ("quanto fa 2 alla terza", "8"),
            ("quanto fa 2 alla 10?", "1024"),
            ("quanto fa 7 per 8?", "56"),
            ("quanto fa dodici", "-"),
            ("Quanto fa un terzo di 90?", "30"),
            ("quanto è la metà di 37", "18.5"),
            ("quanto fa 100 diviso 8", "12.5"),
            ("quanto fa 9 più 3 meno 2", "10"),
            ("what is 12 times 12?", "144"),
            ("what is the square root of 81", "9"),
            ("what is 5 squared plus 1?", "26"),
            ("quanto fa il fattoriale di 6", "720"),
            ("quanto fa log2(8)", "3"),
            ("quanto fa log(1000)", "3"),
            ("quanto fa ln(e^2)", "2"),
            ("quanto fa max(3; 7; 5)", "7"),
            ("quanto fa mcm(4; 6)", "12"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
    }

    #[test]
    fn percentages_of_every_day() {
        for (q, want) in [
            ("quanto fa 15% di 240?", "36"),
            ("what is 15% of 240?", "36"),
            ("il 20 per cento di 50", "10"),
            ("quanto fa 100 - 20%?", "80"),
            ("quanto fa 50 + 10%", "55"),
            ("sconto del 30% su 89,90 euro", "62.93"),
            ("quanto fa 89,90 scontato del 30%?", "62.93"),
            ("30% off $80", "56"),
            ("aumento del 10% su 50", "55"),
            ("che percentuale è 45 su 200?", "22.5"),
            ("45 su 200 in percentuale", "22.5"),
            ("what percentage of 200 is 45?", "22.5"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
    }

    #[test]
    fn averages_of_every_day() {
        for (q, want) in [
            ("media di 7, 8, 6, 9", "7.5"),
            ("qual è la media dei voti 6,5 7 8 5,5?", "6.75"),
            ("media di 7,8,6,9", "7.5"),
            ("calcola la media tra 7 8 e 9", "8"),
            ("mediana di 3, 9, 4, 100", "6.5"),
            ("somma di 1, 2, 3, 4,5", "10.5"),
            ("average of 2, 4, 9", "5"),
        ] {
            assert_eq!(result(q), want, "{q}");
        }
    }

    #[test]
    fn lists_and_numbers_for_the_other_tools() {
        assert_eq!(list_in("Analizza [12, 14, 15, 15] e dimmi la mediana"), Some(vec![12.0, 14.0, 15.0, 15.0]));
        assert_eq!(list_in("deviazione standard di 6,5; 7; 8,25"), Some(vec![6.5, 7.0, 8.25]));
        assert_eq!(list_in("standard deviation of 1.5, 2.5, 3.5 and 4"), Some(vec![1.5, 2.5, 3.5, 4.0]));
        assert_eq!(list_in("ho 2 fratelli e 3 sorelle"), None);
        let plain_numbers = |text: &str| plain_numbers_in(text, is_italian(text)).unwrap_or_else(|| text.to_string());
        assert_eq!(plain_numbers("una stufa da 2,5 kW per 1.250,50 ore"), "una stufa da 2.5 kW per 1250.5 ore");
        assert_eq!(plain_numbers("a 2.5 kW heater, 1,250 hours, 192.168.1.10"), "a 2.5 kW heater, 1250 hours, 192.168.1.10");
        assert_eq!(plain_numbers("1.5 and 2,5"), "1.5 and 2,5");
        assert_eq!(plain_numbers("massa 5.972e24 kg, 1,250 × 10^3"), "massa 5.972e24 kg, 1,250 × 10^3");
        assert_eq!(plain_numbers("massa 5,972 × 10^24 kg e 1.200 m"), "massa 5.972 × 10^24 kg e 1200 m");
    }

    #[test]
    fn angles_say_which() {
        let a = &run("quanto fa sin(30)")[0];
        assert_eq!(a.structured["result"], "0.5");
        assert!(a.summary.contains("In radianti: −0,98803162409"), "{}", a.summary);
        assert_eq!(result("quanto fa sin(30°)"), "0.5");
        assert_eq!(run("quanto fa sin(30°)")[0].structured["expression"], "sin(30°)");
        assert_eq!(result("coseno di 60 gradi"), "0.5");
        assert!(run("quanto fa tan(90°)")[0].summary.contains("non esiste"));
    }

    #[test]
    fn what_cannot_be_done_is_said() {
        assert!(run("quanto fa 7 diviso 0?")[0].summary.contains("non si divide per zero"));
        assert!(run("what is 7/0?")[0].summary.contains("divided by zero"));
        assert!(run("radice quadrata di -4")[0].summary.contains("non esiste"));
    }

    /// The numbers of a normal question are not a calculation: a "checked" result under an answer about history was the worst mistake of all.
    #[test]
    fn questions_that_are_no_calculation() {
        for q in [
            "Riassumi la seconda guerra mondiale (1939-1945) in 5 righe",
            "Il 10-12 dicembre vado a Roma, cosa posso vedere?",
            "Leggi le pagine 10-15 del libro e fammi un riassunto",
            "Il mio numero è 345-678-9012, scrivi un biglietto da visita",
            "Mi scrivi una mail alla prof per dire che manco il 14/01?",
            "Che vuol dire 24/7?",
            "What are the best 5 movies of 2020-2025?",
            "Il monitor è 1920x1080 a 144 Hz, va bene per giocare?",
            "dammi 3 idee per il compleanno di mia zia",
            "Fammi un piano di allenamento 3x10 per 4 settimane",
            "La partita è finita 3-1, chi ha segnato?",
            "Che cos'è 2001: Odissea nello spazio?",
            "2026-12-28",
            "345-678-9012",
            "14/01/2026",
            "calcola quanta vernice serve per 4 stanze da 20 metri",
            "Qual è la differenza tra 4G e 5G?",
            "what is 5G?",
            "what is 3 kg + 500 g in pounds?",
            "quanto è lungo un campo da 100 metri",
            "Quanto fa 100 km in miglia?",
            "quanto fa freddo a -10 gradi?",
            "Spiegami perché 0,999... = 1",
            "",
            "???",
            "((((((((((1",
        ] {
            assert_eq!(result(q), "-", "{q}");
        }
    }

    #[test]
    fn one_for_each_question_of_a_list() {
        let c = run("Rispondi:\n1. Calcola esattamente: 48273 × 9164 − 7^11\n2. Un prezzo di 240 € aumenta del 25%.\n3. Quanto fa 12 ÷ 4?");
        assert_eq!(c.iter().map(|o| o.structured["result"].as_str().unwrap()).collect::<Vec<_>>(), ["-1534952971", "3"]);
        assert_eq!(run("Ciao! Ho comprato 3 mele. Quanto fa 12 * 37? Grazie")[0].structured["result"], "444");
    }

    #[test]
    fn only_calculations_go_without_a_model() {
        assert!(is_only_a_calculation("Quanto fa 12 * 37?"));
        assert!(is_only_a_calculation("Calculate (19 * 23) + 100"));
        assert!(!is_only_a_calculation("Quanto fa 12 * 37? Spiegami i passaggi"));
        assert!(!is_only_a_calculation("Scrivi una storia di 100 parole"));
    }

    /// Anything may be written: nothing may break or take long.
    #[test]
    fn texts_made_by_chance() {
        let bits = ["quanto fa ", "calcola ", "7", "3,5", "1.250", "0", "(", ")", "+", "-", "*", "/", "^", "%", "% di ", "!", "sqrt(", "radice di ", " e ", "log(", ";", ",", "π", "9999999999", " al cubo", "mod ", "²", "?", ". ", "\n", "un terzo di ", "sin(", "°", "media di ", "é", "🙂", "e^", "''", "1 000 "];
        let mut seed = 11u64;
        let start = Instant::now();
        for _ in 0..30_000 {
            let mut s = String::new();
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            for k in 0..(1 + (seed >> 40) % 14) {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407 + k);
                s.push_str(bits[((seed >> 33) % bits.len() as u64) as usize]);
            }
            run(&s);
        }
        run(&format!("quanto fa {}1", "(".repeat(5000)));
        run(&format!("quanto fa {}1", "-".repeat(5000)));
        run("quanto fa 9^9^9^9");
        run("quanto fa 2000!^2000");
        assert!(start.elapsed().as_secs() < 60, "{:?}", start.elapsed());
    }
}
