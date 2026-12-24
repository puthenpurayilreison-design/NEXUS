//! Code. The same two kinds of signs as for texts: what only a chat leaves behind, and habits (comments, names, spaces,
//! empty lines) measured against thousands of files of people and of models, in eight languages.

use super::{Measured, Part, Result_, Sign, Toward, Verdict, Weight, sign};
use regex::Regex;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

pub const SHAPE: usize = 40;

/// Words that every language has as its own; everything else is a name somebody chose.
const OWN: &str = " if else for while do switch case break continue return function def class struct enum interface impl trait fn let var const static public private protected void int long float double char bool boolean string str None null nil undefined true false True False import from include using namespace package try except catch finally throw throws raise new delete this self super in is not and or with as lambda yield async await match pub mut use mod extends implements override final abstract auto typedef sizeof template typename echo print println printf main std cout cin endl vector map set list dict len range append push push_back size length Math System out in args argv i32 u32 usize i64 u64 f64 Vec String Option Some Ok Err Result where type export default require module exports console log foreach elseif endif elif pass global nonlocal assert del goto unsigned signed short extern inline virtual operator friend readonly get set func go chan defer select fallthrough make cap nullptr NULL unsafe dyn move ref loop Box Self crate ";

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Name,
    Number,
    Text,
    Note,
    Sign(char),
    /// A new line: how many empty ones before it, and how the depth changes.
    Line(usize, i8),
}
struct Token {
    tok: Tok,
    at: std::ops::Range<usize>,
}

/// Comments of a language: one line, and from … to.
fn notes(lang: &str) -> (&'static [&'static str], &'static [(&'static str, &'static str)]) {
    match lang {
        "Python" | "Ruby" | "Shell" | "R" | "PowerShell" => (&["#"], &[("\"\"\"", "\"\"\""), ("'''", "'''"), ("<#", "#>")]),
        "PHP" => (&["//", "#"], &[("/*", "*/")]),
        "SQL" | "Lua" => (&["--"], &[("/*", "*/"), ("--[[", "]]")]),
        "HTML" => (&[], &[("<!--", "-->")]),
        "CSS" => (&[], &[("/*", "*/")]),
        _ => (&["//"], &[("/*", "*/")]),
    }
}

fn tokens(t: &str, lang: &str) -> Vec<Token> {
    let (one, many) = notes(lang);
    let b = t.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    let (mut depth, mut empty) = (0usize, 0usize);
    let mut begins = true;
    while i < b.len() {
        if begins {
            let from = i;
            let mut d = 0;
            while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
                d += if b[i] == b'\t' { 4 } else { 1 };
                i += 1;
            }
            if i < b.len() && (b[i] == b'\n' || b[i] == b'\r') {
                if b[i] == b'\n' {
                    empty += 1;
                }
                i += 1;
                continue;
            }
            out.push(Token {
                tok: Tok::Line(empty, (d as i64 - depth as i64).signum() as i8),
                at: from..i,
            });
            empty = 0;
            depth = d;
            begins = false;
            continue;
        }
        let rest = &t[i..];
        if let Some((a, z)) = many.iter().find(|m| rest.starts_with(m.0)) {
            let end = rest[a.len()..].find(z).map_or(b.len(), |e| i + a.len() + e + z.len());
            out.push(Token {
                tok: Tok::Note,
                at: i..end,
            });
            i = end;
            continue;
        }
        if one.iter().any(|m| rest.starts_with(m)) {
            let end = rest.find('\n').map_or(b.len(), |e| i + e);
            out.push(Token {
                tok: Tok::Note,
                at: i..end,
            });
            i = end;
            continue;
        }
        let c = rest.chars().next().unwrap_or(' ');
        match c {
            '\n' => {
                begins = true;
                i += 1;
            }
            '"' | '\'' | '`' => {
                let from = i;
                i += 1;
                while i < b.len() && b[i] != c as u8 && (c == '`' || b[i] != b'\n') {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                i = (i + 1).min(b.len());
                while !t.is_char_boundary(i) {
                    i += 1;
                }
                out.push(Token {
                    tok: Tok::Text,
                    at: from..i,
                });
            }
            c if c.is_alphabetic() || c == '_' || c == '$' => {
                let from = i;
                i += rest.find(|x: char| !(x.is_alphanumeric() || x == '_' || x == '$')).unwrap_or(rest.len());
                out.push(Token {
                    tok: Tok::Name,
                    at: from..i,
                });
            }
            c if c.is_ascii_digit() => {
                let from = i;
                i += rest.find(|x: char| !(x.is_ascii_alphanumeric() || x == '.' || x == '_')).unwrap_or(rest.len());
                out.push(Token {
                    tok: Tok::Number,
                    at: from..i,
                });
            }
            c if c.is_whitespace() => i += c.len_utf8(),
            c => {
                out.push(Token {
                    tok: Tok::Sign(c),
                    at: i..i + c.len_utf8(),
                });
                i += c.len_utf8();
            }
        }
    }
    out
}

fn style(n: &str) -> &'static str {
    let n = n.trim_start_matches(['_', '$']);
    if n.chars().count() <= 1 {
        "<1>"
    } else if n.contains('_') {
        if n.chars().any(char::is_lowercase) { "<snake>" } else { "<UPPER>" }
    } else if n.chars().all(|c| !c.is_lowercase()) {
        "<UP>"
    } else if n.starts_with(char::is_uppercase) {
        "<Camel>"
    } else if n.chars().any(char::is_uppercase) {
        "<camel>"
    } else if n.len() <= 3 {
        "<abc>"
    } else {
        "<word>"
    }
}
fn hash(parts: &[&str]) -> u32 {
    let mut h = 0x811C_9DC5u32;
    for p in parts {
        for b in p.bytes().chain([0x1F]) {
            h = (h ^ u32::from(b)).wrapping_mul(0x0100_0193);
        }
    }
    (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D) >> 14
}
fn note_words(n: &str) -> Vec<String> {
    n.split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).map(str::to_lowercase).collect()
}

fn grams(t: &str, k: &[Token]) -> Vec<(u32, f32)> {
    let mut n: HashMap<u32, f32> = HashMap::new();
    let mut put = |h: u32| *n.entry(h).or_insert(0.0) += 1.0;
    let w: Vec<String> = k
        .iter()
        .map(|x| match &x.tok {
            Tok::Name => {
                let s = &t[x.at.clone()];
                if OWN.contains(&format!(" {s} ")) { s.to_string() } else { style(s).to_string() }
            }
            Tok::Number => {
                let s = &t[x.at.clone()];
                if s.len() <= 2 { s.to_string() } else { "<n>".into() }
            }
            Tok::Text => if x.at.len() <= 2 { "<\"\">" } else { "<text>" }.into(),
            Tok::Note => "<note>".into(),
            Tok::Sign(c) => c.to_string(),
            Tok::Line(e, d) => format!("\n{}{}", (*e).min(3), d),
        })
        .collect();
    for i in 0..w.len() {
        put(hash(&["1", &w[i]]));
        // With or without a space between two signs: a habit of the hand.
        if i + 1 < w.len() {
            let gap = if k[i].at.end == k[i + 1].at.start { "" } else { " " };
            put(hash(&["2", &w[i], gap, &w[i + 1]]));
            if i + 2 < w.len() {
                put(hash(&["3", &w[i], &w[i + 1], &w[i + 2]]));
            }
        }
        if k[i].tok == Tok::Note {
            let s = note_words(&t[k[i].at.clone()]);
            for (j, x) in s.iter().enumerate().take(200) {
                put(hash(&["c", x]));
                if j == 0 {
                    put(hash(&["c^", x]));
                }
                if let Some(y) = s.get(j + 1) {
                    put(hash(&["c2", x, y]));
                }
            }
        }
        if k[i].tok == Tok::Name && w[i].starts_with('<') {
            // The words a name is made of.
            let s = &t[k[i].at.clone()];
            let mut cur = String::new();
            for c in s.chars() {
                if c == '_' || c.is_uppercase() {
                    if cur.len() > 2 {
                        put(hash(&["n", &cur]));
                    }
                    cur.clear();
                }
                if c.is_alphabetic() {
                    cur.extend(c.to_lowercase());
                }
            }
            if cur.len() > 2 {
                put(hash(&["n", &cur]));
            }
        }
    }
    let mut list: Vec<(u32, f32)> = n.into_iter().map(|(h, c)| (h, 1.0 + c.ln())).collect();
    let len = list.iter().map(|x| x.1 * x.1).sum::<f32>().sqrt().max(1e-6);
    list.iter_mut().for_each(|x| x.1 /= len);
    list.sort_unstable_by_key(|x| x.0);
    list
}

fn spread(v: &[f32]) -> (f32, f32) {
    if v.is_empty() {
        return (0.0, 0.0);
    }
    let m = v.iter().sum::<f32>() / v.len() as f32;
    (m, (v.iter().map(|x| (x - m).powi(2)).sum::<f32>() / v.len() as f32).sqrt())
}

fn shape(t: &str, k: &[Token]) -> [f32; SHAPE] {
    let mut f = [0f32; SHAPE];
    let lines: Vec<&str> = t.lines().collect();
    let real: Vec<&str> = lines.iter().copied().filter(|l| !l.trim().is_empty()).collect();
    let n = real.len().max(1) as f32;
    let share = |c: usize| c as f32 / n;
    let long: Vec<f32> = real.iter().map(|l| l.chars().count() as f32).collect();
    let (m, sd) = spread(&long);
    f[0] = m.min(160.0);
    f[1] = sd.min(100.0);
    f[2] = long.iter().copied().fold(0.0, f32::max).min(240.0);
    f[3] = share(long.iter().filter(|l| **l > 80.0).count());
    f[4] = (lines.len() - real.len()) as f32 / lines.len().max(1) as f32;
    f[5] = lines.windows(2).filter(|w| w[0].trim().is_empty() && w[1].trim().is_empty()).count() as f32 / n;
    f[6] = share(lines.iter().filter(|l| l.ends_with([' ', '\t'])).count());
    f[7] = share(real.iter().filter(|l| l.starts_with('\t')).count());
    f[8] = f32::from(u8::from(real.iter().any(|l| l.starts_with('\t')) && real.iter().any(|l| l.starts_with(' '))));
    let depth: Vec<usize> = real.iter().map(|l| l.len() - l.trim_start().len()).filter(|d| *d > 0).collect();
    f[9] = depth.iter().filter(|d| *d % 4 != 0).count() as f32 / depth.len().max(1) as f32;
    f[10] = f32::from(u8::from(t.contains('\r')));

    let notes: Vec<&str> = k.iter().filter(|x| x.tok == Tok::Note).map(|x| &t[x.at.clone()]).collect();
    let c = notes.len().max(1) as f32;
    f[11] = share(notes.iter().map(|x| x.lines().count()).sum());
    f[12] = share(notes.len());
    let bare = |x: &str| x.trim_matches(|c: char| !c.is_alphanumeric() && !matches!(c, '.' | ')' | '!' | '?' | '(' | '"' | '`')).to_string();
    let said: Vec<String> = notes.iter().map(|x| bare(x)).filter(|x| !x.is_empty()).collect();
    f[13] = said.iter().filter(|x| x.starts_with(char::is_uppercase)).count() as f32 / c;
    f[14] = said.iter().filter(|x| x.ends_with('.')).count() as f32 / c;
    f[15] = spread(&said.iter().map(|x| x.split_whitespace().count() as f32).collect::<Vec<_>>()).0.min(40.0);
    // Code that was put to sleep, and notes to oneself.
    f[16] = said.iter().filter(|x| x.ends_with([';', '{', '}', ')']) || x.contains(" = ") || x.contains("==")).count() as f32 / c;
    f[17] = notes.iter().filter(|x| ["TODO", "FIXME", "XXX", "HACK", "http://", "https://"].iter().any(|m| x.contains(m))).count() as f32 / c;
    f[18] = notes.iter().filter(|x| !x.is_ascii()).count() as f32 / c;
    // A comment on a line of its own, right above the code it speaks of.
    let alone = k.windows(3).filter(|w| matches!(w[0].tok, Tok::Line(..)) && w[1].tok == Tok::Note && matches!(w[2].tok, Tok::Line(0, _))).count();
    f[19] = alone as f32 / c;
    f[20] = share(k.windows(2).filter(|w| !matches!(w[0].tok, Tok::Line(..)) && w[1].tok == Tok::Note).count());

    let names: Vec<&str> = k.iter().filter(|x| x.tok == Tok::Name).map(|x| &t[x.at.clone()]).filter(|s| !OWN.contains(&format!(" {s} "))).collect();
    let all: HashSet<&str> = names.iter().copied().collect();
    let a = all.len().max(1) as f32;
    let lens: Vec<f32> = all.iter().map(|s| s.chars().count() as f32).collect();
    let (nm, ns) = spread(&lens);
    f[21] = nm;
    f[22] = ns;
    f[23] = all.iter().filter(|s| s.chars().count() == 1).count() as f32 / a;
    f[24] = all.iter().filter(|s| s.chars().count() <= 3).count() as f32 / a;
    f[25] = all.iter().filter(|s| s.chars().count() >= 14).count() as f32 / a;
    f[26] = a / names.len().max(1) as f32;
    let kinds = |s: &str| all.iter().filter(|x| style(x) == s).count();
    let (sn, ca) = (kinds("<snake>"), kinds("<camel>"));
    f[27] = sn.min(ca) as f32 / (sn + ca).max(1) as f32;

    // Spaces around signs: always, never, or as it comes.
    let mut with = 0;
    let mut without = 0;
    for w in k.windows(3) {
        if matches!(w[1].tok, Tok::Sign('=' | '+' | '<' | '>')) && matches!(w[0].tok, Tok::Name | Tok::Number) && matches!(w[2].tok, Tok::Name | Tok::Number | Tok::Text) {
            if w[0].at.end < w[1].at.start && w[1].at.end < w[2].at.start { with += 1 } else { without += 1 }
        }
    }
    let both = (with + without).max(1) as f32;
    f[28] = without as f32 / both;
    f[29] = with.min(without) as f32 / both;
    let commas: Vec<bool> = k.windows(2).filter(|w| w[0].tok == Tok::Sign(',') && !matches!(w[1].tok, Tok::Line(..))).map(|w| w[0].at.end < w[1].at.start).collect();
    f[30] = commas.iter().filter(|x| !**x).count() as f32 / commas.len().max(1) as f32;
    f[31] = k.windows(2).filter(|w| w[0].tok == Tok::Name && w[1].tok == Tok::Sign('(') && w[0].at.end < w[1].at.start && !OWN.contains(&format!(" {} ", &t[w[0].at.clone()]))).count() as f32 / n;
    let count = |l: &[&str]| k.iter().filter(|x| x.tok == Tok::Name && l.contains(&&t[x.at.clone()])).count();
    f[32] = share(count(&["try", "except", "catch", "throw", "raise", "finally"]));
    f[33] = share(count(&["def", "function", "fn", "func", "void"]));
    f[34] = share(count(&["print", "printf", "println", "cout", "log", "echo"]));
    f[35] = share(k.iter().filter(|x| x.tok == Tok::Text).count());
    f[36] = share(k.iter().filter(|x| x.tok == Tok::Number && x.at.len() > 1).count());
    f[37] = lines.windows(2).filter(|w| w[0].trim_end().ends_with([')', ']']) && w[1].trim() == "{").count() as f32 / n;
    f[38] = share(real.iter().filter(|l| l.matches(';').count() > 1).count());
    f[39] = n.min(1000.0).ln();
    f.iter_mut().for_each(|x| {
        if !x.is_finite() {
            *x = 0.0;
        }
    });
    f
}

/* ---------------------------------------------------------------- what only a chat leaves behind */

struct Left {
    weight: Weight,
    title: &'static str,
    detail: &'static str,
    find: Regex,
}
/// One for each line of code_left.txt: how much it counts, what it is, what it means, how to find it.
static LEFT: LazyLock<Vec<Left>> = LazyLock::new(|| {
    include_str!("code_left.txt")
        .lines()
        .filter_map(|l| {
            let mut p = l.splitn(4, '\t');
            Some(Left {
                weight: match p.next()? {
                    "strong" => Weight::Strong,
                    "medium" => Weight::Medium,
                    _ => Weight::Light,
                },
                title: p.next()?,
                detail: p.next()?,
                find: Regex::new(p.next()?).expect("the patterns are part of the program"),
            })
        })
        .collect()
});

/* ---------------------------------------------------------------- the language */

const ENDS: &[(&str, &str)] = &[
    ("py", "Python"), ("pyw", "Python"), ("rs", "Rust"), ("js", "JavaScript"), ("mjs", "JavaScript"), ("cjs", "JavaScript"), ("jsx", "JavaScript"), ("ts", "TypeScript"), ("tsx", "TypeScript"), ("mts", "TypeScript"), ("c", "C"), ("h", "C"),
    ("cpp", "C++"), ("cc", "C++"), ("cxx", "C++"), ("hpp", "C++"), ("hh", "C++"), ("ino", "C++"), ("java", "Java"), ("cs", "C#"), ("go", "Go"), ("php", "PHP"), ("rb", "Ruby"), ("kt", "Kotlin"), ("kts", "Kotlin"), ("swift", "Swift"),
    ("sh", "Shell"), ("bash", "Shell"), ("ps1", "PowerShell"), ("sql", "SQL"), ("lua", "Lua"), ("html", "HTML"), ("htm", "HTML"), ("vue", "HTML"), ("svelte", "HTML"), ("css", "CSS"), ("scss", "CSS"), ("dart", "Dart"), ("scala", "Scala"), ("r", "R"),
];
/// Things that are written in one language and hardly in another, and how much they count.
static SHOWS: LazyLock<Vec<(&'static str, f32, Regex)>> = LazyLock::new(|| {
    [
        ("Python", 3.0, r"(?m)^\s*(?:def \w+\(.*\)(?: ->.*)?:|class \w+(?:\(.*\))?:|from [\w.]+ import |elif .+:|if __name__ ==)"),
        ("Python", 1.0, r"(?m)^\s*(?:import \w+(?: as \w+)?$|for .+ in .+:$|print\(|if .+:$|self\.\w+ =)"),
        ("Rust", 3.0, r"(?m)^\s*(?:pub(?:\(crate\))? )?(?:fn \w+.*\{|impl(?:<.*>)? |use (?:std|crate|super)::|let mut |#\[derive)"),
        ("Go", 3.0, r"(?m)^(?:package \w+$|func (?:\(\w+ \*?\w+\) )?\w+\()|:= "),
        ("Java", 3.0, r"(?m)^\s*(?:public (?:static |final |abstract )*(?:class|interface|enum|void) |import java|@Override|System\.out\.)|public static void main\(String"),
        ("C#", 3.0, r"(?m)^\s*(?:using System|namespace [\w.]+)|Console\.(?:Write|Read)|\{ get; (?:private )?set; \}"),
        ("C++", 3.0, r"(?m)^\s*#include\s*<(?:iostream|vector|string|map|algorithm|bits/stdc\+\+\.h|memory|queue|set)>|std::|\bcout ?<<|using namespace std|template ?<"),
        ("C", 2.0, r"(?m)^\s*#include\s*[<\x22]\w+\.h[>\x22]|\bprintf\(|\bmalloc\(|^int main\("),
        ("TypeScript", 3.0, r"(?m)^\s*(?:export )?(?:interface \w+ \{|type \w+(?:<.*>)? = |enum \w+ \{)|[\w\])?]: (?:string|number|boolean|void|unknown|any)\b|\bas const\b"),
        ("JavaScript", 2.0, r"(?m)^\s*(?:const|let|var) [\w{\[][^\n]* = |=> [{(\w]|\bconsole\.log\(|\bdocument\.\w+|\brequire\(|^\s*(?:async )?function \w*\(|^import .* from ['\x22]"),
        ("PHP", 5.0, r"<\?php|\$this->|(?m)^\s*\$\w+ = .*;$"),
        ("Ruby", 3.0, r"(?m)^\s*(?:def \w+[?!]?(?:\(.*\))?$|end$|require '|attr_accessor |puts )"),
        ("Kotlin", 3.0, r"(?m)^\s*(?:fun \w+\(|val \w+|data class |override fun )"),
        ("Swift", 3.0, r"(?m)^\s*(?:import (?:UIKit|SwiftUI|Foundation)|func \w+\(.*\) (?:-> \w+ )?\{|guard let |@State )"),
        ("SQL", 3.0, r"(?im)^\s*(?:select .+|insert into |create table |update \w+ set |alter table |delete from )"),
        ("Shell", 4.0, r"(?m)\A#!.*\b(?:ba|z)?sh\b|^\s*(?:fi|done|esac)$|^\s*(?:sudo|apt|echo \x22|export \w+=)"),
        ("HTML", 3.0, r"(?i)<!doctype html|</(?:div|span|body|html|p|head|script)>"),
        ("CSS", 2.0, r"(?m)^\s*[.#]?[\w-]+(?:[ ,:>.#\w-]*)\{\s*$|^\s*(?:color|margin|padding|display|font-size|background)\s*:[^;]+;"),
    ]
    .into_iter()
    .map(|(l, n, r)| (l, n, Regex::new(r).expect("a pattern that was tested")))
    .collect()
});

/// By the end of the name, or by how it is written; nothing when it does not look like code.
pub fn language(name: &str, t: &str) -> Option<&'static str> {
    if let Some((_, end)) = name.rsplit_once('.')
        && let Some(l) = ENDS.iter().find(|e| e.0.eq_ignore_ascii_case(end))
    {
        // A header can be of either: what is in it says which.
        return Some(if end.eq_ignore_ascii_case("h") && SHOWS.iter().any(|s| s.0 == "C++" && s.2.is_match(t)) { "C++" } else { l.1 });
    }
    let some: String = t.chars().take(40_000).collect();
    let lines = some.lines().filter(|l| !l.trim().is_empty()).count().max(1);
    let mut sums: BTreeMap<&str, f32> = BTreeMap::new();
    for (l, n, r) in SHOWS.iter() {
        *sums.entry(l).or_default() += n * r.find_iter(&some).take(200).count() as f32;
    }
    // What is C is C++ too, what is JavaScript is TypeScript too: the narrower one wins when it shows at all.
    for (wide, narrow) in [("C", "C++"), ("JavaScript", "TypeScript")] {
        let more = sums.get(wide).copied().unwrap_or(0.0);
        if let Some(n) = sums.get_mut(narrow).filter(|n| **n > 0.0) {
            *n += more;
        }
    }
    let (l, n) = sums.into_iter().max_by(|a, b| a.1.total_cmp(&b.1))?;
    let ends = some.lines().filter(|l| l.trim_end().ends_with([';', '{', '}', ':', ')', '>', ','])).count();
    (n >= 3.0 && (n / lines as f32 > 0.25 || ends * 2 > lines)).then_some(l)
}

/* ---------------------------------------------------------------- the judgement */

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct Rate {
    people: u32,
    wrong: f32,
    models: u32,
    found: f32,
}
#[derive(Deserialize)]
struct Learned {
    #[serde(rename = "use")]
    used: Vec<usize>,
    words: Vec<(u32, f32)>,
    shape: Vec<f32>,
    left: Vec<f32>,
    bias: f32,
    ai: f32,
    human: f32,
    mid: Vec<f32>,
    wide: Vec<f32>,
    all: Rate,
    by: BTreeMap<String, Rate>,
}
/// Worked out by scripts/ai/code_train.py from code whose author is known.
static LEARNED: LazyLock<Learned> = LazyLock::new(|| serde_json::from_str(include_str!("code.json")).expect("the weights are part of the program"));

/// Fewer lines than this say nothing about who wrote them.
pub const FEWEST: usize = 12;

struct Score {
    value: f32,
    far: Vec<f32>,
    pull: Vec<f32>,
}
fn score(t: &str, lang: &str) -> Score {
    let l = &*LEARNED;
    let k = tokens(t, lang);
    let f = shape(t, &k);
    let far: Vec<f32> = l.used.iter().map(|i| ((f[*i] - l.mid[*i]) / l.wide[*i]).clamp(-4.0, 4.0)).collect();
    let pull: Vec<f32> = far.iter().zip(&l.shape).map(|(a, b)| a * b).collect();
    let words: f32 = grams(t, &k).iter().filter_map(|(p, x)| l.words.binary_search_by_key(p, |w| w.0).ok().map(|i| l.words[i].1 * x)).sum();
    let left: f32 = LEFT.iter().zip(&l.left).filter(|(r, _)| r.find.is_match(t)).map(|x| x.1).sum();
    Score {
        value: l.bias + words + left + pull.iter().sum::<f32>(),
        far,
        pull,
    }
}

/// What a number means, higher or lower than usual, and which way it points. The way is the one seen in the code it was
/// measured on, language by language: names, spaces around signs and caught errors point one way here and the other way
/// there, so they have no line of their own.
fn means(i: usize, high: bool) -> Option<(Toward, &'static str, &'static str)> {
    use Toward::{Ai, People};
    Some(match (i, high) {
        (7, true) => (People, "Lines moved in with tabs", "Models nearly always use spaces."),
        (8, true) => (People, "Tabs and spaces mixed", "The mark of code put together over time, or by several hands."),
        (9, true) => (People, "Lines moved in by odd steps", "Not always four spaces: done by hand, or by the rules of a group."),
        (11 | 12, true) => (Ai, "Many comments", "More comments for each line of code than people usually write."),
        (11 | 12, false) => (People, "Few comments", "People comment less than models."),
        (13, true) => (Ai, "Comments that begin with a capital letter", "One after the other, like sentences of a book."),
        (13, false) => (People, "Comments in small letters", "Written quickly, for oneself."),
        (15, true) => (Ai, "Long comments", "Whole sentences where people write two words."),
        (16, true) => (People, "Code put to sleep", "Lines turned into comments instead of being deleted: somebody was trying things."),
        (17, true) => (People, "Notes to oneself", "TODO, FIXME, or the address of a page where something was found."),
        (18, true) => (People, "Comments in another alphabet", "Signs that models hardly use when they write code."),
        (19, true) => (Ai, "A comment above each step", "On a line of its own, right above the code that it explains."),
        (20, true) => (Ai, "Comments at the end of lines", "Beside the code, to explain what each line does."),
        (30, true) => (People, "Commas without a space after them", "A habit of quick hands."),
        (34, true) => (Ai, "Many messages on the screen", "The program tells every step that it does."),
        (37, true) => (People, "Brackets on lines of their own", "An older way of writing, which models use less."),
        _ => return None,
    })
}

/// Pieces of about a hundred lines, cut at an empty line. Of a very long file, forty of them, from all over it.
fn pieces(t: &str) -> Vec<&str> {
    let mut out = vec![];
    let (mut from, mut i, mut n) = (0, 0, 0);
    for l in t.split_inclusive('\n') {
        i += l.len();
        n += 1;
        if (n >= 80 && l.trim().is_empty()) || n >= 160 {
            out.push(&t[from..i]);
            from = i;
            n = 0;
        }
    }
    if from < t.len() && (n >= FEWEST || out.is_empty()) {
        out.push(&t[from..]);
    }
    if out.len() > 40 {
        let step = out.len() as f32 / 40.0;
        out = (0..40).map(|i| out[(i as f32 * step) as usize]).collect();
    }
    out
}

pub fn judge(name: &str, t: &str, lang: &str) -> Verdict {
    let t = t.trim_start_matches('\u{feff}');
    let size = t.lines().filter(|l| !l.trim().is_empty()).count();
    let mut signs: Vec<Sign> = vec![];
    for l in LEFT.iter() {
        let mut all: Vec<String> = vec![];
        for m in l.find.find_iter(t).take(200) {
            let line = t[m.start()..].trim_start().lines().next().unwrap_or("").trim().chars().take(90).collect::<String>();
            if !line.is_empty() && !all.contains(&line) {
                all.push(line);
            }
        }
        if !all.is_empty() && (l.weight != Weight::Light || all.len() > 1) {
            all.truncate(6);
            signs.push(sign(Toward::Ai, l.weight, l.title, l.detail, all));
        }
    }
    let l = &*LEARNED;
    // Code is never said to be the work of a person: of the 382 pieces that assistants wrote in 2026 inside whole projects,
    // more than half have the habits of people.
    let of = |v: f32| if v > l.ai { Result_::Ai } else { Result_::Unsure };
    let mut parts = vec![];
    let mut value = None;
    if size >= FEWEST {
        let list: Vec<(&str, Score)> = pieces(t).into_iter().map(|p| (p, score(p, lang))).collect();
        let n = list.len() as f32;
        let mean = list.iter().map(|x| x.1.value).sum::<f32>() / n;
        value = Some(mean);
        if list.len() > 1 {
            parts = list.iter().map(|(p, s)| Part { text: p.trim_end().chars().take(900).collect(), result: of(s.value) }).collect();
        }
        let side = if mean >= 0.0 { 1.0 } else { -1.0 };
        let mut why: Vec<(f32, usize, f32)> = (0..l.used.len()).map(|i| (list.iter().map(|x| x.1.pull[i]).sum::<f32>() / n, l.used[i], list.iter().map(|x| x.1.far[i]).sum::<f32>() / n)).collect();
        why.sort_by(|a, b| (b.0 * side).total_cmp(&(a.0 * side)));
        let mut told: Vec<&str> = vec![];
        for (pull, i, far) in why.iter().filter(|w| w.0.abs() > 0.08 && w.2.abs() > 0.4) {
            let Some((way, title, text)) = means(*i, *far > 0.0) else { continue };
            if told.contains(&title) || told.len() >= 6 || (way == Toward::Ai) != (*pull > 0.0) {
                continue;
            }
            told.push(title);
            signs.push(sign(way, if pull.abs() > 0.45 { Weight::Medium } else { Weight::Light }, title, text, vec![]));
        }
    }
    let strong = signs.iter().any(|s| s.toward == Toward::Ai && s.weight == Weight::Strong);
    let chat = signs.iter().filter(|s| s.weight == Weight::Medium && LEFT.iter().any(|l| l.title == s.title)).count();
    let writing = value.map_or(Result_::Unsure, of);
    let result = if strong || chat >= 2 || writing == Result_::Ai { Result_::Ai } else if chat > 0 { Result_::Unsure } else { writing };
    let says = match result {
        _ if strong => "Something in this code was left there by a chat with a model.".to_string(),
        Result_::Ai if chat >= 2 => "This code has the comments that a model adds to an answer.".into(),
        Result_::Ai => "This code is written in a way that is much more usual for models than for people.".into(),
        _ if size == 0 => "There is no code here.".into(),
        _ if size < FEWEST => format!("There are only {size} lines: too few to say anything. At least {FEWEST} are needed."),
        _ if value.is_some_and(|v| v < l.human) => "The habits in this code are those of people. That is not enough for an answer: assistants write whole projects in the same way.".into(),
        _ => "There are signs in both directions, or none that is clear. That is the honest answer for most code.".into(),
    };
    let r = l.by.get(lang).unwrap_or(&l.all);
    let measured = Some(Measured {
        on: match (l.by.contains_key(lang), r.models) {
            (true, 0) => format!("{} pieces of {lang} by people. No {lang} by models was there to measure how much is found", r.people),
            (true, _) => format!("{} pieces of {lang} by people and {} by models", r.people, r.models),
            _ => format!("{} pieces of code by people and {} by models, in other languages: {lang} was not measured", r.people, r.models),
        },
        people: r.people,
        wrong: r.wrong * 1000.0,
        models: r.models,
        found: r.found * 100.0,
        missed: 0.0,
    });
    signs.sort_by(|a, b| b.weight.cmp(&a.weight));
    Verdict {
        what: "code",
        name: name.into(),
        result,
        says,
        signs,
        parts,
        language: Some(lang.into()),
        size,
        measured,
        limits: vec![
            "It is not a proof. Code is short, follows rules, and is often copied: people and models write it almost in the same way.".into(),
            "What assistants wrote in 2026 inside whole projects is hardly ever recognised: of 382 pieces of Rust and TypeScript, none. For this reason the check never says that code was written by a person.".into(),
            "A program that puts code in order (Prettier, Black, rustfmt) removes many habits of whoever wrote it.".into(),
            "Nobody should be accused because of it. The history of the work (commits, drafts, a talk about it) says far more.".into(),
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufWriter, Write};

    #[test]
    fn the_language_is_known_by_the_name_or_by_the_writing() {
        for (name, text, want) in [
            ("a.py", "", Some("Python")),
            ("A.TSX", "", Some("TypeScript")),
            ("x.h", "#include <vector>\nstd::vector<int> f();", Some("C++")),
            ("x.h", "int f(void);", Some("C")),
            ("", "def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n", Some("Python")),
            ("", "fn main() {\n    let mut x = 3;\n    println!(\"{x}\");\n}\n", Some("Rust")),
            ("", "#include <iostream>\nusing namespace std;\nint main() {\n  cout << 1;\n}\n", Some("C++")),
            ("", "#include <stdio.h>\nint main() {\n  printf(\"1\");\n  return 0;\n}\n", Some("C")),
            ("", "public class A {\n    public static void main(String[] args) {\n        System.out.println(1);\n    }\n}\n", Some("Java")),
            ("", "using System;\nnamespace A {\n    class B { static void Main() { Console.WriteLine(1); } }\n}\n", Some("C#")),
            ("", "package main\n\nfunc main() {\n\tx := 1\n\tfmt.Println(x)\n}\n", Some("Go")),
            ("", "interface A {\n  name: string;\n}\nconst f = (a: A): string => a.name;\n", Some("TypeScript")),
            ("", "const f = (a) => {\n  console.log(a);\n};\nf(1);\n", Some("JavaScript")),
            ("", "<?php\n$a = 1;\necho $a;\n", Some("PHP")),
            ("", "SELECT name FROM people WHERE age > 3;\n", Some("SQL")),
            ("", "Dear Anna, thank you for the letter. I will come on Monday; the train arrives at ten.", None),
            ("", "Ieri siamo andati al mare. Faceva freddo, ma il sole era bello:\nabbiamo mangiato un gelato.\n", None),
            ("", "", None),
        ] {
            assert_eq!(language(name, text), want, "{name} {text}");
        }
    }

    #[test]
    fn what_a_chat_leaves_in_code_is_found() {
        let body = "def total(items):\n    s = 0\n    for i in items:\n        s += i.price * i.n\n    return s\n\n".repeat(3);
        let of = |t: &str| judge("a.py", t, "Python");
        for (t, title) in [
            (format!("```python\n{body}```"), "The sign with which a chat opens and closes code"),
            (format!("Here is the updated code:\n{body}"), "The answer that came with the code"),
            (format!("{body}# ... rest of the code remains the same\n"), "Code left out, with dots in its place"),
            (format!("# Generated by ChatGPT\n{body}"), "It says which model wrote it"),
            (format!("{body}\nCo-Authored-By: Claude <noreply@anthropic.com>\n"), "It says which model wrote it"),
        ] {
            let v = of(&t);
            assert_eq!(v.result, Result_::Ai, "{title}");
            assert!(v.signs.iter().any(|s| s.title == title && s.weight == Weight::Strong && !s.examples.is_empty()), "{:?}", v.signs);
        }
        let v = of(&format!("API = 'your_api_key'\n{body}# Example usage\nprint(total([]))\n"));
        assert_eq!((v.result, v.says.contains("adds to an answer")), (Result_::Ai, true), "{}", v.says);
        // The documentation of Rust has three accents in its comments.
        let doc = "/// Adds.\n/// ```\n/// assert_eq!(add(1, 2), 3);\n/// ```\npub fn add(a: u8, b: u8) -> u8 {\n    a + b\n}\n".repeat(4);
        assert_ne!(judge("a.rs", &doc, "Rust").result, Result_::Ai);
    }

    #[test]
    fn code_is_never_said_to_be_of_a_person_and_short_code_says_nothing() {
        let v = judge("a.c", "int main(){return 0;}", "C");
        assert!(v.result == Result_::Unsure && v.says.contains("too few") && v.measured.unwrap().people > 700);
        let old = "static int first(struct list *l,int n)\n{\n\tint i,j;\n\tfor(i=0;i<n;i++)\n\t{\n\t\tif(l->p[i]==0)\n\t\t\tcontinue;\n\t\tj=l->p[i];\n\t\tbreak;\n\t}\n\treturn j;\n}\n\n".repeat(6);
        let v = judge("a.c", &old, "C");
        assert_eq!(v.result, Result_::Unsure);
        assert!(v.says.contains("those of people"), "{} {:?}", v.says, v.signs);
        assert!(v.signs.iter().any(|s| s.toward == Toward::People) && v.signs.iter().all(|s| s.toward != Toward::Ai), "{:?}", v.signs);
        assert_eq!(judge("", "", "Python").says, "There is no code here.");
        // Long, odd, or not code at all: an answer comes all the same.
        let t = std::time::Instant::now();
        let v = judge("a.js", &"function f(a) {\n  return a + 1; // one more\n}\n\n".repeat(20_000), "JavaScript");
        assert!(v.parts.len() == 40 && t.elapsed().as_secs() < 8, "{} {:?}", v.parts.len(), t.elapsed());
        for t in ["\"", "/*", "'''", "é\\", "`\u{1F600}", "\0\0\0", "#", "\\"] {
            judge("a", t, "Python");
            judge("a", &t.repeat(100), "C");
            judge("a", &format!("{t}\n").repeat(100), "PHP");
        }
    }

    /// `NEXUS_TEXTS=/in.jsonl cargo test code_check -- --ignored --nocapture`: how often the program itself, whole, is right.
    #[test]
    #[ignore]
    fn code_check() {
        let Ok(from) = std::env::var("NEXUS_TEXTS") else { return };
        let mut n: BTreeMap<(String, String), [u32; 2]> = BTreeMap::new();
        let mut guess = [0u32; 3];
        for l in std::io::BufReader::new(std::fs::File::open(from).unwrap()).lines() {
            let v: serde_json::Value = serde_json::from_str(&l.unwrap()).unwrap();
            let (t, lang) = (v["text"].as_str().unwrap(), v["lang"].as_str().unwrap());
            guess[match language("", t) {
                Some(g) if g == lang => 0,
                Some(_) => 1,
                None => 2,
            }] += 1;
            let who = if v["domain"].as_str().unwrap().starts_with("models-") {
                "assistants of 2026"
            } else if v["gen"] == "human" {
                "people"
            } else {
                "models"
            };
            let e = n.entry((lang.into(), who.into())).or_default();
            e[0] += 1;
            e[1] += u32::from(judge("a", t, lang).result == Result_::Ai);
        }
        for ((l, w), [all, ai]) in n {
            println!("{l} {w} n={all} ai={:.4}", f64::from(ai) / f64::from(all));
        }
        println!("language right, wrong, not said: {guess:?}");
    }

    /// The same as for texts: `NEXUS_TEXTS=/in.jsonl NEXUS_NUMBERS=/out cargo test code_numbers -- --ignored`.
    #[test]
    #[ignore]
    fn code_numbers() {
        let (Ok(from), Ok(to)) = (std::env::var("NEXUS_TEXTS"), std::env::var("NEXUS_NUMBERS")) else { return };
        let open = |n: &str| BufWriter::new(std::fs::File::create(format!("{to}.{n}")).unwrap());
        let (mut shapes, mut places, mut values, mut ends, mut left) = (open("shape"), open("place"), open("value"), open("end"), open("left"));
        let mut all = 0u32;
        for l in std::io::BufReader::new(std::fs::File::open(from).unwrap()).lines() {
            let v: serde_json::Value = serde_json::from_str(&l.unwrap()).unwrap();
            let t = v["text"].as_str().unwrap();
            let k = tokens(t, v["lang"].as_str().unwrap());
            shape(t, &k).iter().for_each(|x| shapes.write_all(&x.to_le_bytes()).unwrap());
            left.write_all(&LEFT.iter().map(|l| u8::from(l.find.is_match(t))).collect::<Vec<_>>()).unwrap();
            for (p, x) in grams(t, &k) {
                places.write_all(&p.to_le_bytes()).unwrap();
                values.write_all(&x.to_le_bytes()).unwrap();
                all += 1;
            }
            ends.write_all(&all.to_le_bytes()).unwrap();
        }
    }
}
