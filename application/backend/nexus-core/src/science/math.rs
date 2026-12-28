//! Maths: equations of degree 1-4, linear systems up to 4×4, symbolic derivatives,
//! integrals of polynomials and basic functions, exact fractions.

use super::{Ask, Work, fmt};
use serde_json::json;
use std::fmt::Write as _;

// ───────────────────────────── expressions ─────────────────────────────

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum E {
    N(f64),
    V(char),
    Add(Box<E>, Box<E>),
    Sub(Box<E>, Box<E>),
    Mul(Box<E>, Box<E>),
    Div(Box<E>, Box<E>),
    Pow(Box<E>, Box<E>),
    Neg(Box<E>),
    F(Func, Box<E>),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Func {
    Sin,
    Cos,
    Tan,
    Exp,
    Ln,
    Sqrt,
}

impl Func {
    fn name(self) -> &'static str {
        match self {
            Func::Sin => "sin",
            Func::Cos => "cos",
            Func::Tan => "tan",
            Func::Exp => "exp",
            Func::Ln => "ln",
            Func::Sqrt => "sqrt",
        }
    }
}

use E::*;

fn b(e: E) -> Box<E> {
    Box::new(e)
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Var(char),
    Fun(Func),
    Op(char),
    Open,
    Close,
}

fn tokens(src: &str, vars: &str) -> Option<Vec<Tok>> {
    let s: Vec<char> = src
        .replace("²", "^2")
        .replace("³", "^3")
        .replace("·", "*")
        .replace("×", "*")
        .replace("÷", "/")
        .replace("−", "-")
        .replace("π", "pi")
        .chars()
        .collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && s.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let start = i;
            while i < s.len() && (s[i].is_ascii_digit() || s[i] == '.' || s[i] == ',') {
                i += 1;
            }
            let text: String = s[start..i].iter().collect();
            out.push(Tok::Num(super::num(&text)?));
            continue;
        }
        if c.is_ascii_alphabetic() {
            let start = i;
            while i < s.len() && s[i].is_ascii_alphabetic() {
                i += 1;
            }
            let word: String = s[start..i].iter().collect::<String>().to_lowercase();
            let f = match word.as_str() {
                "sin" | "sen" => Some(Func::Sin),
                "cos" => Some(Func::Cos),
                "tan" | "tg" => Some(Func::Tan),
                "exp" => Some(Func::Exp),
                "ln" | "log" => Some(Func::Ln),
                "sqrt" | "radq" => Some(Func::Sqrt),
                _ => None,
            };
            if let Some(f) = f {
                out.push(Tok::Fun(f));
            } else if word == "pi" {
                out.push(Tok::Num(std::f64::consts::PI));
            } else if word == "e" {
                out.push(Tok::Num(std::f64::consts::E));
            } else {
                // A run of variables like "xy" is a product.
                for ch in word.chars() {
                    if !vars.contains(ch) {
                        return None;
                    }
                    out.push(Tok::Var(ch));
                }
            }
            continue;
        }
        match c {
            '+' | '-' | '*' | '/' | '^' => out.push(Tok::Op(c)),
            '(' | '[' => out.push(Tok::Open),
            ')' | ']' => out.push(Tok::Close),
            _ => return None,
        }
        i += 1;
    }
    // Implicit multiplication: 2x, 3(x+1), x(x+1), )(, )x
    let mut with = Vec::with_capacity(out.len() * 2);
    for t in out {
        let needs = matches!(
            (with.last(), &t),
            (
                Some(Tok::Num(_) | Tok::Var(_) | Tok::Close),
                Tok::Num(_) | Tok::Var(_) | Tok::Open | Tok::Fun(_)
            )
        );
        if needs {
            with.push(Tok::Op('*'));
        }
        with.push(t);
    }
    Some(with)
}

struct P {
    t: Vec<Tok>,
    i: usize,
}

impl P {
    fn peek(&self) -> Option<&Tok> {
        self.t.get(self.i)
    }
    fn next(&mut self) -> Option<Tok> {
        let t = self.t.get(self.i).cloned();
        self.i += 1;
        t
    }
    fn expr(&mut self) -> Option<E> {
        let mut l = self.term()?;
        while let Some(Tok::Op(op @ ('+' | '-'))) = self.peek().cloned() {
            self.i += 1;
            let r = self.term()?;
            l = if op == '+' {
                Add(b(l), b(r))
            } else {
                Sub(b(l), b(r))
            };
        }
        Some(l)
    }
    fn term(&mut self) -> Option<E> {
        let mut l = self.unary()?;
        while let Some(Tok::Op(op @ ('*' | '/'))) = self.peek().cloned() {
            self.i += 1;
            let r = self.unary()?;
            l = if op == '*' {
                Mul(b(l), b(r))
            } else {
                Div(b(l), b(r))
            };
        }
        Some(l)
    }
    fn unary(&mut self) -> Option<E> {
        match self.peek() {
            Some(Tok::Op('-')) => {
                self.i += 1;
                Some(Neg(b(self.unary()?)))
            }
            Some(Tok::Op('+')) => {
                self.i += 1;
                self.unary()
            }
            _ => self.power(),
        }
    }
    fn power(&mut self) -> Option<E> {
        let base = self.atom()?;
        if let Some(Tok::Op('^')) = self.peek() {
            self.i += 1;
            let exp = self.unary()?;
            return Some(Pow(b(base), b(exp)));
        }
        Some(base)
    }
    fn atom(&mut self) -> Option<E> {
        match self.next()? {
            Tok::Num(v) => Some(N(v)),
            Tok::Var(c) => Some(V(c)),
            Tok::Fun(f) => {
                let arg = if let Some(Tok::Open) = self.peek() {
                    self.atom()?
                } else {
                    self.power()?
                };
                Some(F(f, b(arg)))
            }
            Tok::Open => {
                let e = self.expr()?;
                match self.next()? {
                    Tok::Close => Some(e),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

pub(crate) fn parse(src: &str, vars: &str) -> Option<E> {
    let t = tokens(src, vars)?;
    if t.is_empty() {
        return None;
    }
    let mut p = P { t, i: 0 };
    let e = p.expr()?;
    (p.i == p.t.len()).then_some(e)
}

pub(crate) fn eval(e: &E, vals: &[(char, f64)]) -> f64 {
    let v = |e: &E| eval(e, vals);
    match e {
        N(n) => *n,
        V(c) => vals
            .iter()
            .find(|(k, _)| k == c)
            .map_or(f64::NAN, |(_, x)| *x),
        Add(a, c) => v(a) + v(c),
        Sub(a, c) => v(a) - v(c),
        Mul(a, c) => v(a) * v(c),
        Div(a, c) => v(a) / v(c),
        Pow(a, c) => v(a).powf(v(c)),
        Neg(a) => -v(a),
        F(f, a) => {
            let x = v(a);
            match f {
                Func::Sin => x.sin(),
                Func::Cos => x.cos(),
                Func::Tan => x.tan(),
                Func::Exp => x.exp(),
                Func::Ln => x.ln(),
                Func::Sqrt => x.sqrt(),
            }
        }
    }
}

fn has_var(e: &E, x: char) -> bool {
    match e {
        N(_) => false,
        V(c) => *c == x,
        Add(a, c) | Sub(a, c) | Mul(a, c) | Div(a, c) | Pow(a, c) => has_var(a, x) || has_var(c, x),
        Neg(a) | F(_, a) => has_var(a, x),
    }
}

pub(crate) fn simplify(e: E) -> E {
    match e {
        Add(a, c) => match (simplify(*a), simplify(*c)) {
            (N(x), N(y)) => N(x + y),
            (N(z), r) | (r, N(z)) if z == 0.0 => r,
            (l, Neg(r)) => simplify(Sub(b(l), r)),
            (l, r) => Add(b(l), b(r)),
        },
        Sub(a, c) => match (simplify(*a), simplify(*c)) {
            (N(x), N(y)) => N(x - y),
            (l, N(z)) if z == 0.0 => l,
            (N(z), r) if z == 0.0 => simplify(Neg(b(r))),
            (l, r) if l == r => N(0.0),
            (l, N(y)) if y < 0.0 => Add(b(l), b(N(-y))),
            (l, r) => Sub(b(l), b(r)),
        },
        Mul(a, c) => match (simplify(*a), simplify(*c)) {
            (N(x), N(y)) => N(x * y),
            (N(z), _) | (_, N(z)) if z == 0.0 => N(0.0),
            (N(o), r) | (r, N(o)) if o == 1.0 => r,
            (N(m), r) | (r, N(m)) if m == -1.0 => simplify(Neg(b(r))),
            (N(x), Mul(k, r)) if matches!(*k, N(_)) => {
                let N(y) = *k else { unreachable!() };
                Mul(b(N(x * y)), r)
            }
            (l, N(x)) => Mul(b(N(x)), b(l)),
            (Neg(l), r) => simplify(Neg(b(Mul(l, b(r))))),
            (l, Neg(r)) => simplify(Neg(b(Mul(b(l), r)))),
            (l, r) if l == r => Pow(b(l), b(N(2.0))),
            (l, r) => Mul(b(l), b(r)),
        },
        Div(a, c) => match (simplify(*a), simplify(*c)) {
            (N(x), N(y)) if y != 0.0 && (x / y).fract() == 0.0 => N(x / y),
            (N(z), _) if z == 0.0 => N(0.0),
            (l, N(o)) if o == 1.0 => l,
            (l, r) if l == r => N(1.0),
            (l, r) => Div(b(l), b(r)),
        },
        Pow(a, c) => match (simplify(*a), simplify(*c)) {
            (N(x), N(y)) => N(x.powf(y)),
            (_, N(z)) if z == 0.0 => N(1.0),
            (l, N(o)) if o == 1.0 => l,
            (Pow(l, k), N(y)) if matches!(*k, N(_)) => {
                let N(x) = *k else { unreachable!() };
                Pow(l, b(N(x * y)))
            }
            (l, r) => Pow(b(l), b(r)),
        },
        Neg(a) => match simplify(*a) {
            N(x) => N(-x),
            Neg(r) => *r,
            Mul(k, r) if matches!(*k, N(_)) => {
                let N(x) = *k else { unreachable!() };
                Mul(b(N(-x)), r)
            }
            r => Neg(b(r)),
        },
        F(f, a) => {
            let a = simplify(*a);
            match (f, &a) {
                (Func::Ln, F(Func::Exp, inner)) => (**inner).clone(),
                (Func::Exp, F(Func::Ln, inner)) => (**inner).clone(),
                (_, N(x)) if *x == 0.0 && matches!(f, Func::Sin | Func::Tan | Func::Sqrt) => N(0.0),
                _ => F(f, b(a)),
            }
        }
        other => other,
    }
}

fn prec(e: &E) -> u8 {
    match e {
        Add(..) | Sub(..) => 1,
        Mul(..) | Div(..) => 2,
        Neg(..) => 3,
        Pow(..) => 4,
        N(v) if *v < 0.0 => 3,
        _ => 5,
    }
}

pub(crate) fn show(e: &E) -> String {
    let wrap = |inner: &E, min: u8| {
        let s = show(inner);
        if prec(inner) < min {
            format!("({s})")
        } else {
            s
        }
    };
    match e {
        N(v) => {
            if (*v - std::f64::consts::PI).abs() < 1e-15 {
                "π".into()
            } else if (*v - std::f64::consts::E).abs() < 1e-15 {
                "e".into()
            } else {
                fmt(*v, 10)
            }
        }
        V(c) => c.to_string(),
        Add(a, c) => format!("{} + {}", show(a), wrap(c, 2)),
        Sub(a, c) => format!("{} − {}", show(a), wrap(c, 2)),
        Mul(a, c) => {
            let l = wrap(a, 2);
            let r = wrap(c, 3);
            if matches!(**a, N(_)) && !matches!(**c, N(_)) {
                format!("{l}{r}")
            } else {
                format!("{l}·{r}")
            }
        }
        Div(a, c) => format!("{}/{}", wrap(a, 2), wrap(c, 3)),
        Pow(a, c) => format!("{}^{}", wrap(a, 5), wrap(c, 5)),
        Neg(a) => format!("−{}", wrap(a, 3)),
        F(f, a) => format!("{}({})", f.name(), show(a)),
    }
}

pub(crate) fn derive(e: &E, x: char) -> E {
    let d = |e: &E| derive(e, x);
    let c = |e: &E| e.clone();
    match e {
        N(_) => N(0.0),
        V(v) => N(if *v == x { 1.0 } else { 0.0 }),
        Add(a, g) => Add(b(d(a)), b(d(g))),
        Sub(a, g) => Sub(b(d(a)), b(d(g))),
        Mul(a, g) => Add(b(Mul(b(d(a)), b(c(g)))), b(Mul(b(c(a)), b(d(g))))),
        Div(a, g) => Div(
            b(Sub(b(Mul(b(d(a)), b(c(g)))), b(Mul(b(c(a)), b(d(g)))))),
            b(Pow(b(c(g)), b(N(2.0)))),
        ),
        Pow(a, g) if !has_var(g, x) => Mul(
            b(Mul(b(c(g)), b(Pow(b(c(a)), b(Sub(b(c(g)), b(N(1.0)))))))),
            b(d(a)),
        ),
        Pow(a, g) => {
            // d(a^g) = a^g · (g' ln a + g a'/a)
            Mul(
                b(c(e)),
                b(Add(
                    b(Mul(b(d(g)), b(F(Func::Ln, b(c(a)))))),
                    b(Div(b(Mul(b(c(g)), b(d(a)))), b(c(a)))),
                )),
            )
        }
        Neg(a) => Neg(b(d(a))),
        F(f, a) => {
            let inner = d(a);
            let outer = match f {
                Func::Sin => F(Func::Cos, b(c(a))),
                Func::Cos => Neg(b(F(Func::Sin, b(c(a))))),
                Func::Tan => Div(b(N(1.0)), b(Pow(b(F(Func::Cos, b(c(a)))), b(N(2.0))))),
                Func::Exp => F(Func::Exp, b(c(a))),
                Func::Ln => Div(b(N(1.0)), b(c(a))),
                Func::Sqrt => Div(b(N(1.0)), b(Mul(b(N(2.0)), b(F(Func::Sqrt, b(c(a))))))),
            };
            Mul(b(outer), b(inner))
        }
    }
}

// ───────────────────────────── polynomials ─────────────────────────────

/// Coefficients from the constant term up, or None if `e` is not a polynomial in x.
pub(crate) fn poly(e: &E, x: char) -> Option<Vec<f64>> {
    fn add(a: &[f64], c: &[f64], sign: f64) -> Vec<f64> {
        let n = a.len().max(c.len());
        (0..n)
            .map(|i| a.get(i).copied().unwrap_or(0.0) + sign * c.get(i).copied().unwrap_or(0.0))
            .collect()
    }
    fn mul(a: &[f64], c: &[f64]) -> Vec<f64> {
        let mut out = vec![0.0; a.len() + c.len() - 1];
        for (i, p) in a.iter().enumerate() {
            for (j, q) in c.iter().enumerate() {
                out[i + j] += p * q;
            }
        }
        out
    }
    let p = match e {
        N(v) => vec![*v],
        V(c) if *c == x => vec![0.0, 1.0],
        V(_) => return None,
        Add(a, c) => add(&poly(a, x)?, &poly(c, x)?, 1.0),
        Sub(a, c) => add(&poly(a, x)?, &poly(c, x)?, -1.0),
        Mul(a, c) => mul(&poly(a, x)?, &poly(c, x)?),
        Div(a, c) => {
            let d = poly(c, x)?;
            if d.iter().skip(1).any(|v| *v != 0.0) || d[0] == 0.0 {
                return None;
            }
            poly(a, x)?.iter().map(|v| v / d[0]).collect()
        }
        Pow(a, c) => {
            let n = poly(c, x)?;
            if n.len() != 1 || n[0] < 0.0 || n[0].fract() != 0.0 || n[0] > 8.0 {
                return None;
            }
            let base = poly(a, x)?;
            let mut out = vec![1.0];
            for _ in 0..n[0] as usize {
                out = mul(&out, &base);
            }
            out
        }
        Neg(a) => poly(a, x)?.iter().map(|v| -v).collect(),
        F(..) => return None,
    };
    let mut p = p;
    while p.len() > 1 && p.last().is_some_and(|v| v.abs() < 1e-12) {
        p.pop();
    }
    Some(p)
}

fn show_poly(p: &[f64], x: char) -> String {
    let mut s = String::new();
    for (i, c) in p.iter().enumerate().rev() {
        if c.abs() < 1e-12 {
            continue;
        }
        let sign = if *c < 0.0 { " − " } else { " + " };
        let a = c.abs();
        let coef = if (a - 1.0).abs() < 1e-12 && i > 0 {
            String::new()
        } else {
            fmt(a, 10)
        };
        let term = match i {
            0 => coef,
            1 => format!("{coef}{x}"),
            _ => format!("{coef}{x}^{i}"),
        };
        if s.is_empty() {
            if *c < 0.0 {
                s.push('−');
            }
            s.push_str(&term);
        } else {
            s.push_str(sign);
            s.push_str(&term);
        }
    }
    if s.is_empty() { "0".into() } else { s }
}

fn horner(p: &[f64], x: f64) -> f64 {
    p.iter().rev().fold(0.0, |acc, c| acc * x + c)
}

/// All roots (re, im) of a polynomial of degree ≤ 6, Durand–Kerner, then polished.
fn roots(p: &[f64]) -> Vec<(f64, f64)> {
    let n = p.len() - 1;
    let lead = p[n];
    let a: Vec<f64> = p.iter().map(|c| c / lead).collect();
    type C = (f64, f64);
    let mulc = |x: C, y: C| (x.0 * y.0 - x.1 * y.1, x.0 * y.1 + x.1 * y.0);
    let subc = |x: C, y: C| (x.0 - y.0, x.1 - y.1);
    let divc = |x: C, y: C| {
        let d = y.0 * y.0 + y.1 * y.1;
        ((x.0 * y.0 + x.1 * y.1) / d, (x.1 * y.0 - x.0 * y.1) / d)
    };
    let evalc = |z: C| {
        let mut acc = (1.0, 0.0);
        for k in (0..n).rev() {
            acc = mulc(acc, z);
            acc.0 += a[k];
        }
        acc
    };
    let mut z: Vec<C> = (0..n)
        .map(|k| {
            let ang = 0.4 + 2.0 * std::f64::consts::PI * k as f64 / n as f64;
            let r = 1.0 + a.iter().take(n).fold(0.0f64, |m, c| m.max(c.abs()));
            (r * ang.cos(), r * ang.sin())
        })
        .collect();
    for _ in 0..500 {
        let mut moved = 0.0f64;
        for i in 0..n {
            let mut den = (1.0, 0.0);
            for j in 0..n {
                if i != j {
                    den = mulc(den, subc(z[i], z[j]));
                }
            }
            let step = divc(evalc(z[i]), den);
            z[i] = subc(z[i], step);
            moved = moved.max(step.0.abs() + step.1.abs());
        }
        if moved < 1e-15 {
            break;
        }
    }
    z.into_iter()
        .map(|(re, im)| {
            let clean = |v: f64| if v.abs() < 1e-9 { 0.0 } else { v };
            let re = (re * 1e9).round() / 1e9;
            (clean(re), clean(im))
        })
        .collect()
}

fn surd(n: i64) -> (i64, i64) {
    // √n = k√m with m square-free
    let mut k = 1;
    let mut m = n;
    let mut f = 2;
    while f * f <= m {
        while m % (f * f) == 0 {
            m /= f * f;
            k *= f;
        }
        f += 1;
    }
    (k, m)
}

fn gcd(a: i128, b: i128) -> i128 {
    if b == 0 { a.abs() } else { gcd(b, a % b) }
}

fn frac(num: i128, den: i128) -> String {
    let g = gcd(num, den).max(1);
    let (mut n, mut d) = (num / g, den / g);
    if d < 0 {
        n = -n;
        d = -d;
    }
    if d == 1 {
        n.to_string()
    } else {
        format!("{n}/{d}")
    }
}

/// The variable used in a question: x unless only one other letter appears.
fn var_of(expr: &str) -> char {
    let letters: std::collections::BTreeSet<char> =
        expr.chars().filter(|c| c.is_ascii_lowercase()).collect();
    let words = [
        "sin", "cos", "tan", "exp", "ln", "log", "sqrt", "pi", "sen", "tg",
    ];
    let mut stripped = expr.to_string();
    for w in words {
        stripped = stripped.replace(w, "");
    }
    let rest: Vec<char> = stripped
        .chars()
        .filter(|c| c.is_ascii_lowercase() && *c != 'e')
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    if rest.contains(&'x') || rest.is_empty() {
        'x'
    } else if rest.len() == 1 {
        rest[0]
    } else {
        letters.into_iter().next().unwrap_or('x')
    }
}

/// Takes the maths part of a question: after "risolvi", "solve", ":" and so on, and before "e spiegami i passaggi".
fn body<'a>(ask: &'a Ask, keys: &[&str]) -> Option<&'a str> {
    let at = keys.iter().find_map(|k| ask.low.find(k).map(|i| i + k.len()))?;
    let end = re!(r"[,;.]?\s+(?:(?:e|and|then|poi)\s+)?(?:spieg|mostr|scriv|dimmi|verific|disegn|explain|show|draw|tell|check|con i passagg|passo (?:per|a|dopo) passo|passaggio per|step by step|grazie|per favore|please|usando|using|con la formula|con il metodo)")
        .find_at(&ask.low, at)
        .map_or(ask.low.len(), |m| m.start());
    let rest = ask.plain[at..end].trim_start_matches(|c: char| c == ':' || c.is_whitespace());
    let rest = rest
        .trim_start_matches("di ")
        .trim_start_matches("of ")
        .trim_start_matches("f(x) =")
        .trim_start_matches("f(x)=")
        .trim_start_matches("y =")
        .trim_start_matches("y=");
    let rest = rest.trim_end_matches(|c: char| c == '?' || c == '.' || c == ',' || c.is_whitespace());
    (!rest.is_empty()).then_some(rest)
}

/// The same equation with whole coefficients that have nothing in common, the first of them above zero. None when they are not few decimals.
fn whole(p: &[f64]) -> Option<Vec<i128>> {
    let ints = (0..=6).find_map(|k| {
        let scale = 10f64.powi(k);
        p.iter().map(|c| c * scale).map(|x| ((x - x.round()).abs() < 1e-9 && x.abs() < 1e12).then_some(x.round() as i128)).collect::<Option<Vec<i128>>>()
    })?;
    let g = ints.iter().fold(0, |g, c| gcd(g, *c)).max(1);
    let sign = if *ints.last()? < 0 { -1 } else { 1 };
    Some(ints.iter().map(|c| c / g * sign).collect())
}

/// The polynomial with each of its solutions only once: two that coincide are far harder to find with numbers. From p / gcd(p, p').
fn once_each(p: &[i128]) -> Option<Vec<f64>> {
    use num_bigint::BigInt;
    use num_rational::BigRational;
    use num_traits::{ToPrimitive, Zero};
    type Poly = Vec<BigRational>;
    let tidy = |mut p: Poly| {
        while p.last().is_some_and(Zero::is_zero) {
            p.pop();
        }
        p
    };
    // Quotient and remainder, from the highest power down.
    let divide = |a: &Poly, d: &Poly| -> Option<(Poly, Poly)> {
        let (mut rest, lead) = (a.clone(), d.last()?.clone());
        let mut q = vec![BigRational::zero(); (a.len() + 1).saturating_sub(d.len())];
        while rest.len() >= d.len() {
            let (at, k) = (rest.len() - d.len(), rest.last()?.clone() / lead.clone());
            for (i, c) in d.iter().enumerate() {
                rest[at + i] = rest[at + i].clone() - k.clone() * c.clone();
            }
            q[at] = k;
            rest.pop();
            rest = tidy(rest);
        }
        Some((q, rest))
    };
    let of = |n: i128| BigRational::from_integer(BigInt::from(n));
    let f: Poly = p.iter().map(|c| of(*c)).collect();
    let slope: Poly = p.iter().enumerate().skip(1).map(|(i, c)| of(*c * i as i128)).collect();
    let (mut a, mut b) = (f.clone(), tidy(slope));
    while !b.is_empty() {
        let rest = divide(&a, &b)?.1;
        a = b;
        b = rest;
    }
    let (q, _) = divide(&f, &a)?;
    q.iter().map(ToPrimitive::to_f64).collect()
}

/// A solution found with numbers, as the fraction it is: n/d with d a divisor of the first coefficient, tried in the equation without rounding.
fn as_fraction(p: &[i128], s: f64) -> Option<(i128, i128)> {
    let lead = p.last()?.unsigned_abs();
    (1..=lead.min(10_000)).filter(|d| lead % d == 0).find_map(|d| {
        let (d, n) = (d as i128, (s * d as f64).round());
        if (s * d as f64 - n).abs() > 1e-6 || n.abs() > 1e12 {
            return None;
        }
        let (n, mut sum, mut power) = (n as i128, 0i128, 1i128);
        // p(n/d)·d^k = Σ cᵢ·nⁱ·d^(k−i), by Horner's rule
        for c in p.iter().rev() {
            sum = sum.checked_mul(n)?.checked_add(c.checked_mul(power)?)?;
            power = power.checked_mul(d)?;
        }
        (sum == 0).then_some((n, d))
    })
}

/// A number inside a sum: (−5)², because −5² is −25.
fn in_brackets(v: f64) -> String {
    if v < 0.0 { format!("(−{})", fmt(-v, 10)) } else { fmt(v, 10) }
}

/// "(−b ± √Δ)/(2a)", with everything taken out that can be.
fn exact_pair(a: i128, b: i128, disc: i128) -> Option<Vec<String>> {
    let root = (disc as f64).sqrt().round() as i128;
    if let Some(r) = (root - 1..=root + 1).find(|r| r * r == disc) {
        let mut two = vec![frac(-b - r, 2 * a), frac(-b + r, 2 * a)];
        two.dedup();
        return Some(two);
    }
    let (k, m) = surd(i64::try_from(disc).ok().filter(|d| *d <= 1_000_000_000_000)?);
    let g = gcd(gcd(b, k.into()), 2 * a).max(1);
    let (head, times, under) = (-b / g, i128::from(k) / g, 2 * a / g);
    let times = if times == 1 { String::new() } else { times.to_string() };
    Some(vec![match (head, under) {
        (0, 1) => format!("±{times}√{m}"),
        (0, d) => format!("±{times}√{m}/{d}"),
        (h, 1) => format!("{h} ± {times}√{m}"),
        (h, d) => format!("({h} ± {times}√{m})/{d}"),
    }])
}

// ───────────────────────────── tools ─────────────────────────────

pub(crate) fn equation(ask: &Ask) -> Option<Work> {
    if !ask.has(&[
        "risolvi", "solve", "equazion", "equation", "trova x", "find x", "radici", "roots of",
        "zeri di",
    ]) {
        return None;
    }
    if ask.has(&["sistema", "system"]) {
        return None;
    }
    let text = body(
        ask,
        &[
            "equazione",
            "equation",
            "risolvi",
            "solve",
            "trova x",
            "find x",
            "radici",
            "roots of",
            "zeri di",
        ],
    )?;
    if text.matches('=').count() > 1 || text.contains(';') {
        return None;
    }
    let (l, r) = text.split_once('=').unwrap_or((text, "0"));
    let x = var_of(text);
    let lhs = parse(l, &x.to_string())?;
    let rhs = parse(r, &x.to_string())?;
    let f = Sub(b(lhs), b(rhs));
    let p = poly(&f, x)?;
    let deg = p.len() - 1;
    let title = ask.t(
        "Equazione risolta in modo esatto",
        "Equation solved exactly",
    );
    let mut w = Work::new("equation_solver", title).step(
        ask.t("Equazione", "Equation"),
        format!("{} = 0", show_poly(&p, x)),
    );
    if deg == 0 {
        return Some(if p[0].abs() < 1e-12 {
            w.result(
                ask.t(
                    "Identità: vera per ogni valore",
                    "Identity: true for every value",
                ),
                json!({"solutions": "all"}),
            )
        } else {
            w.result(
                ask.t("Impossibile: nessuna soluzione", "Impossible: no solution"),
                json!({"solutions": []}),
            )
        });
    }
    if deg > 4 {
        return Some(w.fail(ask.t(
            "Grado oltre 4: serve un metodo numerico",
            "Degree above 4: needs a numeric method",
        )));
    }
    let ints = whole(&p);
    let real: Vec<f64>;
    let mut exact = Vec::new();
    if deg == 1 {
        real = vec![-p[0] / p[1]];
        if let Some(q) = &ints {
            exact.push(frac(-q[0], q[1]));
        }
        w = w.step(ask.t("Formula", "Formula"), format!("{x} = −b/a = {}/{}", fmt(-p[0], 10), in_brackets(p[1])));
    } else if deg == 2 {
        let (a, bb, c) = (p[2], p[1], p[0]);
        let disc = bb * bb - 4.0 * a * c;
        w = w
            .step(ask.t("Formula", "Formula"), format!("{x} = (−b ± √Δ)/(2a), Δ = b² − 4ac"))
            .step("Δ", format!("{}² − 4·{}·{} = {}", in_brackets(bb), in_brackets(a), in_brackets(c), fmt(disc, 10)));
        if disc < -1e-12 {
            let re = -bb / (2.0 * a);
            let im = (-disc).sqrt() / (2.0 * a).abs();
            let s = format!("{x} = {} ± {}i", fmt(re, 6), fmt(im, 6));
            return Some(w.result(
                format!("{} {s}", ask.t("Nessuna soluzione reale (Δ < 0). Soluzioni complesse:", "No real solution (Δ < 0). Complex solutions:")),
                json!({"real_solutions": [], "complex": [[re, im], [re, -im]], "discriminant": disc}),
            ));
        }
        let sq = disc.max(0.0).sqrt();
        let mut r = vec![(-bb - sq) / (2.0 * a), (-bb + sq) / (2.0 * a)];
        if disc.abs() < 1e-12 {
            r.truncate(1);
        }
        real = r;
        if let Some(q) = &ints {
            exact = exact_pair(q[2], q[1], q[1] * q[1] - 4 * q[2] * q[0]).unwrap_or_default();
        }
    } else {
        // Solutions that coincide (as in (x−1)³ = 0) are taken once first.
        let simple = ints.as_ref().and_then(|q| once_each(q)).unwrap_or_else(|| p.clone());
        let found: Vec<f64> = if simple.len() == 2 { vec![-simple[0] / simple[1]] } else { roots(&simple).into_iter().filter(|(_, im)| im.abs() < 1e-7).map(|(re, _)| re).collect() };
        let fractions: Vec<Option<(i128, i128)>> = found.iter().map(|s| ints.as_ref().and_then(|q| as_fraction(q, *s))).collect();
        real = found.iter().zip(&fractions).map(|(s, f)| f.map_or(*s, |(n, d)| n as f64 / d as f64)).collect();
        if fractions.iter().all(Option::is_some) {
            let mut in_order: Vec<(i128, i128)> = fractions.into_iter().flatten().collect();
            in_order.sort_by(|a, b| (a.0 * b.1).cmp(&(b.0 * a.1)));
            exact = in_order.into_iter().map(|(n, d)| frac(n, d)).collect();
            exact.dedup();
        }
        w = w.step(ask.t("Metodo", "Method"), ask.t("radici numeriche (Durand–Kerner), poi verifica", "numeric roots (Durand–Kerner), then checked"));
    }
    let mut real = real;
    real.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
    real.dedup_by(|p, q| (*p - *q).abs() < 1e-9);
    let check = real
        .iter()
        .all(|s| horner(&p, *s).abs() < 1e-6 * (1.0 + p.iter().map(|c| c.abs()).sum::<f64>()));
    let shown: Vec<String> = real.iter().map(|s| fmt(*s, 8)).collect();
    w = w.step(
        ask.t("Verifica", "Check"),
        if check {
            ask.t(
                "sostituendo ogni soluzione si ottiene 0",
                "each solution substituted gives 0",
            )
        } else {
            ask.t("verifica non riuscita", "check failed")
        },
    );
    let summary = if real.is_empty() {
        ask.t("Nessuna soluzione reale", "No real solution")
            .to_string()
    } else if exact.is_empty() || exact == shown {
        format!("{x} = {}", shown.join(", "))
    } else {
        format!("{x} = {}  (≈ {})", exact.join(", "), shown.join(", "))
    };
    let mut w = w.result(
        summary,
        json!({"real_solutions": real, "exact": exact, "degree": deg}),
    );
    w.ok = check;
    Some(w)
}

pub(crate) fn system(ask: &Ask) -> Option<Work> {
    if !ask.has(&["sistema", "system", "simultane"]) {
        return None;
    }
    let text = body(ask, &["equazioni", "equations", "sistema", "system"])?;
    let eqs: Vec<&str> = text
        .split([';', '\n'])
        .flat_map(|s| s.split(" e ").flat_map(|t| t.split(" and ")))
        .flat_map(|s| {
            // "x+y=3, x-y=1" — split on commas only between equations
            let parts: Vec<&str> = s.split(',').collect();
            if parts.iter().all(|p| p.contains('=')) {
                parts
            } else {
                vec![s]
            }
        })
        .map(str::trim)
        .filter(|s| s.contains('='))
        .collect();
    if !(2..=4).contains(&eqs.len()) {
        return None;
    }
    let vars: Vec<char> = {
        let mut set = std::collections::BTreeSet::new();
        for e in &eqs {
            for c in e.chars().filter(|c| c.is_ascii_lowercase()) {
                set.insert(c);
            }
        }
        set.into_iter().collect()
    };
    if vars.is_empty() || vars.len() > 4 {
        return None;
    }
    let vs: String = vars.iter().collect();
    let n = vars.len();
    let mut rows: Vec<Vec<f64>> = Vec::new();
    for e in &eqs {
        let (l, r) = e.split_once('=')?;
        let f = Sub(b(parse(l, &vs)?), b(parse(r, &vs)?));
        let at = |pt: &[f64]| {
            eval(
                &f,
                &vars
                    .iter()
                    .copied()
                    .zip(pt.iter().copied())
                    .collect::<Vec<_>>(),
            )
        };
        let zero = vec![0.0; n];
        let c0 = at(&zero);
        let mut row: Vec<f64> = (0..n)
            .map(|i| {
                let mut pt = zero.clone();
                pt[i] = 1.0;
                at(&pt) - c0
            })
            .collect();
        let probe: Vec<f64> = (0..n).map(|i| 1.7 + i as f64 * 0.9).collect();
        let lin = c0 + row.iter().zip(&probe).map(|(a, p)| a * p).sum::<f64>();
        if (lin - at(&probe)).abs() > 1e-9 * (1.0 + lin.abs()) {
            return Some(
                Work::new("linear_system", ask.t("Sistema", "System"))
                    .fail(ask.t("Il sistema non è lineare", "The system is not linear")),
            );
        }
        row.push(-c0);
        rows.push(row);
    }
    let m = rows.len();
    // Gaussian elimination with partial pivoting.
    let mut a = rows.clone();
    let mut rank = 0;
    let mut piv_cols = Vec::new();
    for col in 0..n {
        let Some(p) = (rank..m).max_by(|&i, &j| {
            a[i][col]
                .abs()
                .partial_cmp(&a[j][col].abs())
                .unwrap_or(std::cmp::Ordering::Equal)
        }) else {
            break;
        };
        if a[p][col].abs() < 1e-12 {
            continue;
        }
        a.swap(rank, p);
        for r in 0..m {
            if r != rank {
                let k = a[r][col] / a[rank][col];
                for c in col..=n {
                    a[r][c] -= k * a[rank][c];
                }
            }
        }
        piv_cols.push(col);
        rank += 1;
    }
    let title = ask.t("Sistema lineare risolto", "Linear system solved");
    let mut w = Work::new("linear_system", title)
        .step(ask.t("Equazioni", "Equations"), eqs.join(";  "))
        .step(
            ask.t("Metodo", "Method"),
            ask.t("eliminazione di Gauss", "Gaussian elimination"),
        );
    let inconsistent = a.iter().skip(rank).any(|r| r[n].abs() > 1e-9);
    if inconsistent {
        return Some(w.result(
            ask.t(
                "Impossibile: nessuna soluzione",
                "Inconsistent: no solution",
            ),
            json!({"solutions": "none"}),
        ));
    }
    if rank < n {
        return Some(w.result(
            ask.t(
                "Indeterminato: infinite soluzioni",
                "Dependent: infinitely many solutions",
            ),
            json!({"solutions": "infinite"}),
        ));
    }
    let mut sol = vec![0.0; n];
    for (r, col) in piv_cols.iter().enumerate() {
        sol[*col] = a[r][n] / a[r][*col];
    }
    let check = rows.iter().all(|r| {
        ((0..n).map(|i| r[i] * sol[i]).sum::<f64>() - r[n]).abs() < 1e-8 * (1.0 + r[n].abs())
    });
    let ints = rows.iter().flatten().all(|v| v.fract() == 0.0);
    let shown: Vec<String> = vars
        .iter()
        .zip(&sol)
        .map(|(v, s)| {
            if ints {
                // Exact fraction from a small denominator search.
                for d in 1..=1000i128 {
                    let nn = s * d as f64;
                    if (nn - nn.round()).abs() < 1e-9 {
                        return format!("{v} = {}", frac(nn.round() as i128, d));
                    }
                }
            }
            format!("{v} = {}", fmt(*s, 8))
        })
        .collect();
    w = w.step(
        ask.t("Verifica", "Check"),
        if check {
            ask.t(
                "sostituito in tutte le equazioni",
                "substituted into every equation",
            )
        } else {
            ask.t("verifica non riuscita", "check failed")
        },
    );
    let obj: serde_json::Map<String, serde_json::Value> = vars
        .iter()
        .zip(&sol)
        .map(|(v, s)| (v.to_string(), json!(((s * 1e9).round()) / 1e9)))
        .collect();
    let mut w = w.result(shown.join(", "), json!({"solutions": obj}));
    w.ok = check;
    Some(w)
}

pub(crate) fn derivative(ask: &Ask) -> Option<Work> {
    if !ask.has(&["deriva", "derivative", "differentiate", "d/dx"]) {
        return None;
    }
    let text = body(
        ask,
        &[
            "derivata di",
            "derivata",
            "derivative of",
            "derivative",
            "differentiate",
            "d/dx",
        ],
    )?;
    let text = re!(r"(?i)\s+(?:in|at|per|for|con|when|quando|nel punto)\s").split(text).next().unwrap_or(text);
    let x = var_of(text);
    let e = parse(text, &x.to_string())?;
    let d = simplify(simplify(derive(&e, x)));
    // Check against a central difference at three points where the function is there: ln(x − 5) has none near 1.
    let pts: Vec<(f64, f64)> = [0.7, 1.3, 2.1, -0.6, -1.4, 3.7, 6.3, 11.9, -5.5, 40.3, 0.21, -23.0]
        .iter()
        .map(|&p| {
            let h = 1e-5 * (1.0 + f64::abs(p));
            (p, (eval(&e, &[(x, p + h)]) - eval(&e, &[(x, p - h)])) / (2.0 * h))
        })
        .filter(|(_, slope)| slope.is_finite() && slope.abs() < 1e7)
        .take(3)
        .collect();
    let ok = pts.len() == 3 && pts.iter().all(|&(p, slope)| (slope - eval(&d, &[(x, p)])).abs() < 1e-4 * (1.0 + slope.abs()));
    let mut w = Work::new(
        "derivative",
        ask.t("Derivata simbolica", "Symbolic derivative"),
    )
    .step("f", show(&e))
    .step(
        ask.t("Regole", "Rules"),
        ask.t(
            "somma, prodotto, quoziente, potenza, catena",
            "sum, product, quotient, power, chain",
        ),
    )
    .step(
        ask.t("Verifica", "Check"),
        if ok {
            ask.t(
                "confrontata con il rapporto incrementale in 3 punti",
                "matched a numeric difference at 3 points",
            )
        } else {
            ask.t(
                "non coincide con il controllo numerico",
                "does not match the numeric check",
            )
        },
    );
    if re!(r"(?:^|\W)log\W").is_match(&ask.low) {
        w = w.step(ask.t("Nota", "Note"), ask.t("log letto come logaritmo naturale (ln)", "log read as the natural logarithm (ln)"));
    }
    let at = re!(r"(?:in|at|per|for|con|when|quando|nel punto)\s+[a-z]\s*=\s*(-?\d+(?:\.\d+)?)(?:$|[^\w./^*])")
        .captures(&ask.low)
        .and_then(|c| super::num(c.get(1)?.as_str()));
    let mut data = json!({"derivative": show(&d)});
    let mut summary = format!("f'({x}) = {}", show(&d));
    if let Some(p) = at {
        let v = eval(&d, &[(x, p)]);
        let _ = write!(summary, ";  f'({}) = {}", fmt(p, 6), fmt(v, 8));
        data["value"] = json!(v);
    }
    w = w.result(summary, data);
    w.ok = ok;
    Some(w)
}

/// ∫ of a linear combination of c·xⁿ, c/x, c·sin x, c·cos x, c·eˣ.
fn antiderivative(e: &E, x: char) -> Option<E> {
    if !has_var(e, x) {
        return Some(Mul(b(e.clone()), b(V(x))));
    }
    match e {
        Add(a, c) => Some(Add(b(antiderivative(a, x)?), b(antiderivative(c, x)?))),
        Sub(a, c) => Some(Sub(b(antiderivative(a, x)?), b(antiderivative(c, x)?))),
        Neg(a) => Some(Neg(b(antiderivative(a, x)?))),
        Mul(k, g) if !has_var(k, x) => Some(Mul(k.clone(), b(antiderivative(g, x)?))),
        Mul(g, k) if !has_var(k, x) => Some(Mul(k.clone(), b(antiderivative(g, x)?))),
        Div(g, k) if !has_var(k, x) => Some(Div(b(antiderivative(g, x)?), k.clone())),
        Div(k, g) if !has_var(k, x) && **g == V(x) => Some(Mul(k.clone(), b(F(Func::Ln, b(V(x)))))),
        V(_) => Some(Div(b(Pow(b(V(x)), b(N(2.0)))), b(N(2.0)))),
        Pow(g, n) if **g == V(x) && !has_var(n, x) => {
            let k = eval(n, &[]);
            if (k + 1.0).abs() < 1e-12 {
                Some(F(Func::Ln, b(V(x))))
            } else {
                Some(Div(b(Pow(b(V(x)), b(N(k + 1.0)))), b(N(k + 1.0))))
            }
        }
        F(Func::Sin, g) if **g == V(x) => Some(Neg(b(F(Func::Cos, b(V(x)))))),
        F(Func::Cos, g) if **g == V(x) => Some(F(Func::Sin, b(V(x)))),
        F(Func::Exp, g) if **g == V(x) => Some(F(Func::Exp, b(V(x)))),
        Pow(base, g) if **g == V(x) && !has_var(base, x) => {
            // aˣ → aˣ / ln a
            Some(Div(b(e.clone()), b(F(Func::Ln, base.clone()))))
        }
        _ => {
            let p = poly(e, x)?;
            let mut out = N(0.0);
            for (i, c) in p.iter().enumerate() {
                if *c != 0.0 {
                    let n = (i + 1) as f64;
                    out = Add(b(out), b(Mul(b(N(c / n)), b(Pow(b(V(x)), b(N(n)))))));
                }
            }
            Some(out)
        }
    }
}

fn simpson(e: &E, x: char, a: f64, c: f64) -> f64 {
    let n = 2000;
    let h = (c - a) / n as f64;
    let f = |t: f64| eval(e, &[(x, t)]);
    let mut s = f(a) + f(c);
    for i in 1..n {
        s += f(a + i as f64 * h) * if i % 2 == 1 { 4.0 } else { 2.0 };
    }
    s * h / 3.0
}

pub(crate) fn integral(ask: &Ask) -> Option<Work> {
    if !ask.has(&["integral", "integra", "∫", "primitiva", "antiderivative"]) {
        return None;
    }
    let text = body(
        ask,
        &[
            "integrale di",
            "integrale",
            "integral of",
            "integral",
            "integra",
            "∫",
            "primitiva di",
            "antiderivative of",
        ],
    )?;
    let bounds =
        re!(r"(?:da|from|tra|fra|between)\s+(-?\d+(?:\.\d+)?|pi|π)\s+(?:a|to|e|and)\s+(-?\d+(?:\.\d+)?|pi|π)(?:$|[^\w./^*])");
    let lim = bounds.captures(&ask.low).and_then(|c| {
        let v = |s: &str| {
            if s == "pi" || s == "π" {
                Some(std::f64::consts::PI)
            } else {
                super::num(s)
            }
        };
        Some((v(c.get(1)?.as_str())?, v(c.get(2)?.as_str())?))
    });
    let mut text = text.to_string();
    for cut in [" da ", " from ", " tra ", " fra ", " between ", " dx", " d x"] {
        if let Some(i) = super::lower_same_length(&text).find(cut) {
            text.truncate(i);
        }
    }
    // Ends that are not plain numbers (3π, 1/2, +∞): the primitive alone would not be the answer.
    if lim.is_none() && ask.word(&["da", "from", "tra", "fra", "between"]) {
        return None;
    }
    let text = text.trim().trim_end_matches("dx").trim();
    let x = var_of(text);
    let e = parse(text, &x.to_string())?;
    let anti = antiderivative(&e, x).map(|a| simplify(simplify(a)));
    // ∫ 1/x is ln|x|: `antiderivative` never meets another ln(x).
    let say = |a: &E| show(a).replace(&format!("ln({x})"), &format!("ln|{x}|"));
    let mut w = Work::new("integral", ask.t("Integrale", "Integral")).step("f", show(&e));
    if let Some(a) = &anti {
        // F' must give back f.
        let back = simplify(derive(a, x));
        let ok = [0.6, 1.4, 2.3].iter().all(|&p| {
            (eval(&back, &[(x, p)]) - eval(&e, &[(x, p)])).abs()
                < 1e-7 * (1.0 + eval(&e, &[(x, p)]).abs())
        });
        w = w
            .step(
                ask.t("Primitiva", "Antiderivative"),
                format!("F({x}) = {} + C", say(a)),
            )
            .step(
                ask.t("Verifica", "Check"),
                if ok { "F' = f" } else { "F' ≠ f" },
            );
        if !ok {
            return Some(w.fail(ask.t(
                "La primitiva non torna con la verifica",
                "The antiderivative failed its check",
            )));
        }
    }
    match (lim, &anti) {
        (Some((lo, hi)), _) => {
            let numeric = simpson(&e, x, lo, hi);
            let exact = anti.as_ref().map(|a| eval(a, &[(x, hi)]) - eval(a, &[(x, lo)]));
            let value = exact.unwrap_or(numeric);
            let agree = exact.is_none_or(|v| (v - numeric).abs() < 1e-6 * (1.0 + v.abs()));
            w = w.step(ask.t("Estremi", "Bounds"), format!("{} → {}", fmt(lo, 6), fmt(hi, 6))).step(ask.t("Controllo numerico", "Numeric check"), format!("Simpson: {}", fmt(numeric, 10)));
            let mut w = w.result(format!("∫ = {}", fmt(value, 10)), json!({"value": value}));
            w.ok = agree && value.is_finite();
            Some(w)
        }
        (None, Some(a)) => Some(w.result(format!("∫ f d{x} = {} + C", say(a)), json!({"antiderivative": say(a)}))),
        (None, None) => Some(w.fail(ask.t(
            "Integrale non risolvibile con le regole di base: indica gli estremi per il valore numerico",
            "Not solvable with the basic rules: give bounds for a numeric value",
        ))),
    }
}

// ───────────────────────────── exact fractions ─────────────────────────────

#[derive(Clone, Copy)]
struct Q(i128, i128);

impl Q {
    fn norm(self) -> Option<Q> {
        if self.1 == 0 {
            return None;
        }
        let g = gcd(self.0, self.1).max(1);
        let s = if self.1 < 0 { -1 } else { 1 };
        Some(Q(s * self.0 / g, s * self.1 / g))
    }
}

fn qeval(e: &E) -> Option<Q> {
    Some(match e {
        N(v) => {
            if v.fract() != 0.0 {
                let d = 10i128.pow(
                    v.to_string()
                        .split('.')
                        .nth(1)
                        .map_or(0, |s| s.len())
                        .min(12) as u32,
                );
                Q((v * d as f64).round() as i128, d).norm()?
            } else {
                Q(*v as i128, 1)
            }
        }
        Add(a, c) => {
            let (x, y) = (qeval(a)?, qeval(c)?);
            Q(
                x.0.checked_mul(y.1)?.checked_add(y.0.checked_mul(x.1)?)?,
                x.1.checked_mul(y.1)?,
            )
            .norm()?
        }
        Sub(a, c) => {
            let (x, y) = (qeval(a)?, qeval(c)?);
            Q(
                x.0.checked_mul(y.1)?.checked_sub(y.0.checked_mul(x.1)?)?,
                x.1.checked_mul(y.1)?,
            )
            .norm()?
        }
        Mul(a, c) => {
            let (x, y) = (qeval(a)?, qeval(c)?);
            Q(x.0.checked_mul(y.0)?, x.1.checked_mul(y.1)?).norm()?
        }
        Div(a, c) => {
            let (x, y) = (qeval(a)?, qeval(c)?);
            Q(x.0.checked_mul(y.1)?, x.1.checked_mul(y.0)?).norm()?
        }
        Pow(a, c) => {
            let (x, y) = (qeval(a)?, qeval(c)?);
            if y.1 != 1 || y.0.abs() > 30 {
                return None;
            }
            let k = y.0.unsigned_abs() as u32;
            let r = Q(x.0.checked_pow(k)?, x.1.checked_pow(k)?);
            if y.0 < 0 { Q(r.1, r.0).norm()? } else { r }
        }
        Neg(a) => {
            let x = qeval(a)?;
            Q(-x.0, x.1)
        }
        _ => return None,
    })
}

pub(crate) fn fraction(ask: &Ask) -> Option<Work> {
    let about = ask.has(&["frazion", "fraction", "semplifica", "simplify"]);
    if !about && !(ask.has(&["esatt", "exact"]) && ask.has(&["calcola", "calculate", "quanto fa", "valore", "risultato", "value", "result", "how much is"])) {
        return None;
    }
    let text = body(
        ask,
        &[
            "frazione",
            "fraction",
            "semplifica",
            "simplify",
            "calcola",
            "calculate",
            "esatto",
            "exact",
            "esatta",
        ],
    )?;
    let text = &text[text.find(|c: char| c.is_ascii_digit() || c == '(' || c == '-')?..];
    // A sum with a fraction in it, or a decimal to turn into one. Not a date, nor "24/7".
    let a_sum = text.contains(['/', '÷']) || about && text.contains('.');
    if !a_sum || text.chars().any(|c| c.is_ascii_alphabetic()) || re!(r"\d{1,2}/\d{1,2}/\d{2,4}").is_match(text) {
        return None;
    }
    let e = parse(text, "")?;
    let q = qeval(&e)?;
    let dec = q.0 as f64 / q.1 as f64;
    let check = (dec - eval(&e, &[])).abs() < 1e-9 * (1.0 + dec.abs());
    let mixed = if q.1 != 1 && q.0.abs() > q.1 {
        format!("{} {}/{}", q.0 / q.1, (q.0 % q.1).abs(), q.1)
    } else {
        String::new()
    };
    let mut w = Work::new(
        "exact_fraction",
        ask.t("Frazioni esatte", "Exact fractions"),
    )
    .step(ask.t("Espressione", "Expression"), show(&e))
    .step(
        ask.t("Metodo", "Method"),
        ask.t(
            "minimo comune denominatore, poi semplificazione con il MCD",
            "common denominator, then reduced by the GCD",
        ),
    );
    if !mixed.is_empty() {
        w = w.step(ask.t("Numero misto", "Mixed number"), mixed);
    }
    let mut w = w.result(
        format!("{} ≈ {}", frac(q.0, q.1), fmt(dec, 10)),
        json!({"fraction": frac(q.0, q.1), "decimal": dec}),
    );
    w.ok = check;
    Some(w)
}
