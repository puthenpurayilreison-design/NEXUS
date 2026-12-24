//! Texts. Two kinds of signs, kept apart: leftovers that only a machine leaves (its own words about itself, the
//! numbers of its sources), and the way of writing, measured against thousands of texts of people and of models.

use super::words::{self, Kind, Token};
use super::{Measured, Part, Result_, Sign, Toward, Verdict, Weight, sign, thousands};
use regex::Regex;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Write;
use std::sync::LazyLock;

/// How many numbers describe the way a text is written.
pub const SHAPE: usize = 44;
/// Places in the table of words.
pub const PLACES: u32 = 1 << 18;

fn hash(parts: &[&str]) -> u32 {
    let mut h = 0x811C_9DC5u32;
    for p in parts {
        for b in p.bytes().chain([0x1F]) {
            h = (h ^ u32::from(b)).wrapping_mul(0x0100_0193);
        }
    }
    // The low bits of this print are the weaker ones.
    (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D) >> 14
}

/// Words and pairs of words as places in the table, with how often, and which token each came from.
pub struct Grams {
    pub list: Vec<(u32, f32)>,
    pub from: HashMap<u32, usize>,
}
/// Names and numbers say what a text is about, not who wrote it: they all count as one word.
fn plain(t: &str, k: &Token, lang: &str) -> String {
    match &k.kind {
        Kind::Number => "<n>".into(),
        Kind::Mark(c) => match c {
            '’' | '‘' => "'".into(),
            '“' | '”' | '«' | '»' | '„' => "\"".into(),
            '–' => "–".into(),
            c => c.to_string(),
        },
        Kind::Word if k.big && !k.first && lang != "de" => "<name>".into(),
        Kind::Word => t[k.at.clone()].to_lowercase().replace('’', "'"),
    }
}
pub fn grams(t: &str, k: &[Token], lang: &str) -> Grams {
    let w: Vec<String> = k.iter().map(|x| plain(t, x, lang)).collect();
    let mut n: HashMap<u32, f32> = HashMap::new();
    let mut from = HashMap::new();
    let mut put = |h: u32, i: usize| {
        *n.entry(h).or_insert(0.0) += 1.0;
        from.entry(h).or_insert(i);
    };
    let dense = matches!(lang, "zh" | "ja");
    for i in 0..w.len() {
        put(hash(&[lang, "1", &w[i]]), i);
        if i + 1 < w.len() && !k[i + 1].first {
            put(hash(&[lang, "2", &w[i], &w[i + 1]]), i);
            if dense && i + 2 < w.len() && !k[i + 2].first {
                put(hash(&[lang, "3", &w[i], &w[i + 1], &w[i + 2]]), i);
            }
        }
        if k[i].first {
            put(hash(&[lang, "^", &w[i]]), i);
        }
        if !dense && k[i].kind == Kind::Word && w[i].chars().count() > 5 {
            let end: String = w[i].chars().rev().take(3).collect();
            put(hash(&[lang, "e", &end]), i);
        }
    }
    // How often counts less and less, and long texts do not weigh more than short ones.
    let mut list: Vec<(u32, f32)> = n.into_iter().map(|(h, c)| (h, 1.0 + c.ln())).collect();
    let len = list.iter().map(|x| x.1 * x.1).sum::<f32>().sqrt().max(1e-6);
    list.iter_mut().for_each(|x| x.1 /= len);
    list.sort_unstable_by_key(|x| x.0);
    Grams {
        list,
        from,
    }
}

fn spread(v: &[f32]) -> (f32, f32) {
    if v.is_empty() {
        return (0.0, 0.0);
    }
    let m = v.iter().sum::<f32>() / v.len() as f32;
    (m, (v.iter().map(|x| (x - m).powi(2)).sum::<f32>() / v.len() as f32).sqrt())
}
fn packed(t: &str) -> f32 {
    let mut e = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::best());
    let _ = e.write_all(t.as_bytes());
    e.finish().map_or(1.0, |v| v.len() as f32) / t.len().max(1) as f32
}

/// The way a text is written, in numbers that do not depend on what it is about.
pub fn shape(t: &str, k: &[Token]) -> [f32; SHAPE] {
    let mut f = [0f32; SHAPE];
    let words: Vec<&Token> = k.iter().filter(|x| x.kind == Kind::Word).collect();
    let n = words.len().max(1) as f32;
    let per = |c: usize| c as f32 / n * 100.0;
    let s = words::sentences(k);
    let lens: Vec<f32> = s.iter().map(|r| k[r.clone()].iter().filter(|x| x.kind == Kind::Word).count() as f32).collect();
    let (mean, sd) = spread(&lens);
    f[0] = mean.min(80.0);
    f[1] = sd.min(60.0);
    f[2] = if mean > 0.0 { sd / mean } else { 0.0 };
    // How much one sentence differs from the next.
    f[3] = if lens.len() > 1 { lens.windows(2).map(|w| (w[0] - w[1]).abs()).sum::<f32>() / (lens.len() - 1) as f32 / mean.max(1.0) } else { 0.0 };
    let share = |x: usize| x as f32 / lens.len().max(1) as f32;
    f[4] = share(lens.iter().filter(|l| **l < 6.0).count());
    f[5] = share(lens.iter().filter(|l| **l > 35.0).count());
    f[6] = share(lens.iter().filter(|l| (12.0..=26.0).contains(*l)).count());

    let mark = |list: &[char]| k.iter().filter(|x| matches!(x.kind, Kind::Mark(c) if list.contains(&c))).count();
    f[7] = per(mark(&[',', '，', '،', '、']));
    f[8] = per(mark(&[';', '؛', '；']));
    f[9] = per(mark(&[':', '：']));
    f[10] = per(mark(&['—']));
    f[11] = per(mark(&['–']));
    f[12] = per(mark(&['(', ')', '（', '）']));
    f[13] = per(mark(&['!', '！']));
    f[14] = per(mark(&['?', '？', '؟']));
    f[15] = per(mark(&['…']) + t.matches("...").count());
    f[16] = per(mark(&['"', '“', '”', '«', '»', '„']));
    f[17] = per(mark(&['“', '”', '’']));
    f[18] = per(words.iter().filter(|w| t[w.at.clone()].contains(['\'', '’'])).count());
    f[19] = per(k.iter().filter(|x| x.kind == Kind::Number).count());
    f[20] = per(words.iter().filter(|w| w.big && !w.first).count());
    f[21] = per(words.iter().filter(|w| t[w.at.clone()].contains('-')).count());

    let low: Vec<String> = words.iter().map(|w| t[w.at.clone()].to_lowercase()).collect();
    let long: Vec<f32> = low.iter().map(|w| w.chars().count() as f32).collect();
    let (wm, ws) = spread(&long);
    f[22] = wm;
    f[23] = ws;
    f[24] = per(long.iter().filter(|l| **l >= 10.0).count());
    f[25] = per(long.iter().filter(|l| **l <= 3.0).count());
    // Different words in every hundred: the length of the text does not count.
    let win: Vec<f32> = low.chunks(100).filter(|c| c.len() >= 50).map(|c| c.iter().collect::<HashSet<_>>().len() as f32 / c.len() as f32).collect();
    f[26] = if win.is_empty() { low.iter().collect::<HashSet<_>>().len() as f32 / n } else { spread(&win).0 };
    let mut count: HashMap<&str, usize> = HashMap::new();
    low.iter().for_each(|w| *count.entry(w).or_insert(0) += 1);
    f[27] = count.values().filter(|c| **c == 1).count() as f32 / count.len().max(1) as f32;
    let repeated = |k: usize| {
        let mut m: HashMap<&[String], usize> = HashMap::new();
        low.windows(k).for_each(|w| *m.entry(w).or_insert(0) += 1);
        m.values().filter(|c| **c > 1).sum::<usize>() as f32 / low.len().max(1) as f32
    };
    f[28] = repeated(2);
    f[29] = repeated(3);
    f[30] = repeated(5);
    f[31] = -count.values().map(|c| *c as f32 / n).map(|p| p * p.log2()).sum::<f32>() / n.log2().max(1.0);
    let begins: Vec<&str> = s.iter().filter_map(|r| k[r.clone()].iter().find(|x| x.kind == Kind::Word)).map(|x| &t[x.at.clone()]).collect();
    f[32] = begins.iter().collect::<HashSet<_>>().len() as f32 / begins.len().max(1) as f32;
    f[33] = begins.windows(2).filter(|w| w[0].eq_ignore_ascii_case(w[1])).count() as f32 / begins.len().max(1) as f32;
    // A sentence that begins with a word and a comma: "Moreover, …".
    f[34] = share(s.iter().filter(|r| r.len() > 3 && (matches!(k[r.start + 1].kind, Kind::Mark(',' | '，')) || matches!(k[r.start + 2].kind, Kind::Mark(',' | '，')))).count());

    let c: Vec<char> = t.chars().collect();
    let m = c.len().max(1) as f32 / 100.0;
    // Small slips of the hand.
    let slips = |p: &dyn Fn(&[char]) -> bool| c.windows(3).filter(|w| p(w)).count() as f32 / m;
    f[35] = slips(&|w| matches!(w[0], ',' | '.' | '!' | '?') && w[1].is_alphabetic() && w[2].is_alphabetic());
    f[36] = slips(&|w| w[0].is_alphanumeric() && w[1] == ' ' && matches!(w[2], ',' | '.' | '!' | '?' | ';'));
    f[37] = slips(&|w| w[0] == ' ' && w[1] == ' ' && w[2] != ' ');
    f[38] = slips(&|w| w[0] == w[1] && w[1] == w[2] && w[0].is_alphanumeric() && !w[0].is_numeric());
    f[39] = share(begins.iter().filter(|b| b.chars().next().is_some_and(char::is_lowercase)).count());
    let lines: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
    let ln = lines.len().max(1) as f32;
    f[40] = lines.iter().filter(|l| l.trim_start().starts_with(['-', '*', '•', '#']) || l.trim_start().chars().take(3).collect::<String>().ends_with(['.', ')']) && l.trim_start().starts_with(|c: char| c.is_ascii_digit())).count() as f32 / ln;
    f[41] = (t.matches("**").count() + t.matches("__").count()) as f32 / n * 100.0;
    f[42] = packed(&t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(1200).collect::<String>());
    f[43] = (n.min(2000.0)).ln();
    f.iter_mut().for_each(|x| {
        if !x.is_finite() {
            *x = 0.0;
        }
    });
    f
}

/* ---------------------------------------------------------------- what only a machine leaves behind */

struct Left {
    weight: Weight,
    title: &'static str,
    detail: &'static str,
    find: Regex,
}
fn left(weight: Weight, title: &'static str, detail: &'static str, find: &str) -> Left {
    Left {
        weight,
        title,
        detail,
        find: Regex::new(find).expect("a pattern that was tested"),
    }
}
static LEFT: LazyLock<Vec<Left>> = LazyLock::new(|| {
    vec![
        left(Weight::Strong, "It speaks of itself as an AI", "Words a model says about itself, left in the text", r"(?i)\b(?:as an? (?:ai|large language model|artificial intelligence)(?: language)?(?: model| assistant)?,? i|as an ai language model|i(?:'m| am) (?:just )?an ai (?:language )?(?:model|assistant)|i (?:do not|don't|cannot|can't) (?:have (?:personal (?:opinions|experiences)|real-time access)|browse the internet)|(?:my|as of my) (?:last )?(?:knowledge (?:cut-?off|update)|training data)|in quanto (?:modello linguistico|intelligenza artificiale|ia\b)|come (?:modello linguistico|intelligenza artificiale),|sono (?:solo )?un(?:'intelligenza artificiale| modello linguistico| assistente virtuale)|(?:fino al|al) mio ultimo aggiornamento|en tant que modèle de langage|als ki-(?:sprachmodell|modell)|como modelo de lenguaje|como modelo de linguagem|как языковая модель)"),
        left(Weight::Strong, "Marks of a chat with a model", "Numbers of sources and orders that only programs like ChatGPT, Gemini, Claude or Perplexity write", r"(?::contentReference\[oaicite|oai_citation|【\d+(?::\d+)?†|\bturn\d+(?:search|view|news|image|file)\d+|utm_source=(?:chatgpt|openai|copilot|perplexity)|\[cite_start\]|\[cite: ?\d|<antArtifact|</?antml|\bfilecite|\bgrok_render|grok-card|\bAI-generated content may be incorrect|\[web:\d+\])"),
        left(Weight::Medium, "The answer begins like an answer", "The first words of a chat, before what was asked for", r"(?im)^(?:certainly|sure|of course|absolutely|great question)[!,.] (?:here|i|let|below)|^here(?:'s| is) (?:a|an|the|your) (?:revised|polished|rewritten|improved|updated|possible|draft|sample|concise|detailed)|^(?:certo|certamente|assolutamente|ottima domanda|ecco)[!,:]? (?:ecco|di seguito|una versione|una possibile|il testo)|^ecco (?:una|il|la|un) (?:versione|possibile|testo|bozza|esempio|riassunto|traccia)\b"),
        left(Weight::Medium, "The answer ends like an answer", "An offer to go on, which belongs to a chat", r"(?i)\b(?:let me know if you(?:'d| would)? (?:like|need|want)|would you like me to|i hope this helps|feel free to (?:ask|reach out|adjust|modify)|fammi sapere se (?:vuoi|desideri|hai bisogno|ti serve)|vuoi che (?:lo|la|li|ti|io) \w+|se vuoi,? posso (?:anche )?\w+|spero che (?:questo )?(?:ti|vi) sia (?:utile|d'aiuto))"),
        left(Weight::Medium, "Empty places to fill in", "A model leaves them where it does not know a name", r"(?i)\[(?:your|insert|il tuo|la tua|inserisci|nome|cognome|company|recipient|data|date|name|city|città|azienda|indirizzo|address)[^\]\n]{0,40}\]"),
        left(Weight::Light, "Marks of Markdown in plain text", "Stars and signs that a chat turns into bold letters and titles, and a person does not type", r"(?m)\*\*[^*\n]{2,80}\*\*|^#{2,4} \S"),
        left(Weight::Light, "Narrow spaces that a keyboard does not have", "Some models write them between a number and its unit, or in the middle of a sentence", r"\u{202F}"),
    ]
});

/* ---------------------------------------------------------------- the way of writing */

#[derive(Deserialize)]
struct Usual {
    mid: Vec<f32>,
    wide: Vec<f32>,
    ai: Option<f32>,
    human: Option<f32>,
}
#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct Rate {
    people: u32,
    wrong: f32,
    models: u32,
    found: f32,
    missed: f32,
}
#[derive(Deserialize)]
struct Report {
    unseen: Rate,
    seen: Option<Rate>,
}
#[derive(Deserialize)]
struct Learned {
    #[serde(rename = "use")]
    used: Vec<usize>,
    words: Vec<(u32, f32)>,
    shape: Vec<f32>,
    bias: f32,
    ai: f32,
    human: f32,
    way: Vec<f32>,
    way_bias: f32,
    says: f32,
    usual: BTreeMap<String, Usual>,
    report: BTreeMap<String, Report>,
}
/// Worked out by scripts/ai/text_train.py from texts whose author is known.
static LEARNED: LazyLock<Learned> = LazyLock::new(|| serde_json::from_str(include_str!("text.json")).expect("the weights are part of the program"));
/// Phrases that models like in Italian, chosen by hand.
static SAYS: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("(?i){}", include_str!("frasi.txt").trim_end().replace('\n', "|"))).expect("the phrases are part of the program"));

/// Fewer words than this say nothing about who wrote them.
pub const FEWEST: usize = 80;

struct Score {
    value: f32,
    /// How far each number is from what is usual for people, in the order of `used`.
    far: Vec<f32>,
    pull: Vec<f32>,
    shape: [f32; SHAPE],
    says: Vec<String>,
    /// Words that weighed most for a machine.
    liked: Vec<String>,
}
fn score(t: &str, lang: &str) -> Option<Score> {
    let l = &*LEARNED;
    let u = l.usual.get(lang)?;
    let k = words::tokens(t);
    let f = shape(t, &k);
    let far: Vec<f32> = l.used.iter().map(|i| ((f[*i] - u.mid[*i]) / u.wide[*i]).clamp(-4.0, 4.0)).collect();
    let (mut says, mut liked) = (vec![], vec![]);
    let (value, pull);
    if lang == "en" {
        let g = grams(t, &k, lang);
        pull = far.iter().zip(&l.shape).map(|(a, b)| a * b).collect::<Vec<_>>();
        let mut sum = l.bias + pull.iter().sum::<f32>();
        let mut most: Vec<(f32, u32)> = vec![];
        for (p, x) in &g.list {
            if let Ok(i) = l.words.binary_search_by_key(p, |w| w.0) {
                sum += l.words[i].1 * x;
                most.push((l.words[i].1 * x, *p));
            }
        }
        most.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (v, p) in most.iter().take(24) {
            let Some(tok) = g.from.get(p).map(|i| &k[*i]).filter(|x| x.kind == Kind::Word) else { continue };
            let w = t[tok.at.clone()].to_lowercase();
            // Only words with something in them: `the` says nothing to a reader.
            if *v > 0.03 && w.chars().count() > 5 && w.chars().all(char::is_alphabetic) && !liked.contains(&w) && liked.len() < 8 {
                liked.push(w);
            }
        }
        value = sum;
    } else {
        pull = far.iter().zip(&l.way).map(|(a, b)| a * b).collect::<Vec<_>>();
        let mut sum = l.way_bias + pull.iter().sum::<f32>();
        if lang == "it" {
            let mut seen = HashSet::new();
            for m in SAYS.find_iter(t) {
                if seen.insert(m.as_str().to_lowercase()) {
                    says.push(m.as_str().trim_end_matches(',').to_lowercase());
                }
            }
            sum += l.says * says.len() as f32 / t.split_whitespace().count().max(1) as f32 * 100.0;
        }
        value = sum;
    }
    Some(Score {
        value,
        far,
        pull,
        shape: f,
        says,
        liked,
    })
}

/// What a number means, high or low, and which way it points. The way is the one seen in the texts it was measured on,
/// kind by kind: a number that points one way here and the other way there has no line of its own.
fn means(i: usize, high: bool) -> Option<(Toward, &'static str, &'static str)> {
    use Toward::{Ai, People};
    Some(match (i, high) {
        (1..=3, false) => (Ai, "Sentences of the same length", "One sentence is about as long as the next. People mix long ones and short ones more."),
        (1..=3, true) => (People, "Sentences of very different lengths", "Long ones and short ones follow each other, as when people write."),
        (4, false) => (Ai, "Hardly any short sentence", "People often write one of a few words. Here there is almost none."),
        (4, true) => (People, "Many very short sentences", "Sentences of a few words are more usual for people."),
        (6, true) => (Ai, "Most sentences have a middle length", "Between twelve and twenty-six words, one after the other."),
        (12, false) => (Ai, "Hardly any brackets", "People add things in brackets more often."),
        (12, true) => (People, "Things added in brackets", "People do this more often than models."),
        (19, false) => (Ai, "Few numbers", "Dates, amounts and measures are rarer than usual: the text stays general."),
        (20, false) => (Ai, "Few names", "Hardly any names of people and places: the text stays general."),
        (20, true) => (People, "Many names", "Names of people and places: the text speaks of precise things."),
        (22 | 24, true) => (Ai, "Long words", "More long words than people use."),
        (27 | 31, true) => (People, "Many different words", "Hardly any word comes back. Models keep to the ones they like."),
        (27 | 31, false) => (Ai, "The same words come back", "Fewer different words than people use in a text of this length."),
        (28..=30, true) => (Ai, "The same phrases come back", "Rows of words are used again and again."),
        (32, false) => (Ai, "Sentences that begin in the same way", "One after the other they start with the same word."),
        (34, true) => (Ai, "Sentences that begin with a linking word", "Moreover, in addition, however: at the beginning, with a comma after it."),
        (35 | 36 | 39, true) => (People, "Small slips of the hand", "Missing spaces, double spaces, small letters after a full stop: models hardly make them."),
        (35 | 36 | 39, false) => (Ai, "Not one slip", "No space, comma or capital letter out of place."),
        (13..=15, true) => (People, "Exclamation marks, questions, dots", "Signs of somebody who talks to somebody."),
        (42, true) => (People, "Hard to foresee", "A computer can hardly make the text shorter: little in it repeats itself."),
        (42, false) => (Ai, "Easy to foresee", "The text can be made much shorter by a computer: a lot in it repeats itself."),
        _ => return None,
    })
}

fn few(v: &[String]) -> Vec<String> {
    v.iter().take(8).cloned().collect()
}

/// Pieces of a few hundred words, cut where a paragraph ends: the check was made for that length.
fn pieces(t: &str, dense: bool) -> Vec<&str> {
    let size = |s: &str| if dense { s.chars().filter(|c| words::alone(*c)).count() * 6 / 10 } else { s.split_whitespace().count() };
    if size(t) <= 460 {
        return vec![t];
    }
    let mut out = vec![];
    let (mut from, mut n, mut i) = (0, 0, 0);
    for line in t.split_inclusive('\n') {
        // A paragraph longer than a piece is cut where a sentence ends.
        for s in line.split_inclusive(['.', '!', '?', '。', '！', '？']) {
            i += s.len();
            n += size(s);
            if n >= 400 {
                out.push(&t[from..i]);
                from = i;
                n = 0;
            }
        }
        if n >= 260 {
            out.push(&t[from..i]);
            from = i;
            n = 0;
        }
    }
    // What is left at the end belongs to the piece before when it is too short to stand alone.
    if from < t.len() {
        match out.pop() {
            Some(last) if n < 120 => {
                let start = last.as_ptr() as usize - t.as_ptr() as usize;
                out.push(&t[start..]);
            }
            Some(last) => {
                out.push(last);
                out.push(&t[from..]);
            }
            None => out.push(&t[from..]),
        }
    }
    out
}

pub fn judge(name: &str, t: &str) -> Verdict {
    let t = t.trim_start_matches('\u{feff}').trim();
    let lang = words::language(t);
    let dense = matches!(lang, "zh" | "ja");
    let size = if dense { t.chars().filter(|c| words::alone(*c)).count() * 6 / 10 } else { t.split_whitespace().count() };
    let mut signs: Vec<Sign> = vec![];

    for l in LEFT.iter() {
        let all: Vec<String> = l.find.find_iter(t).map(|m| m.as_str().trim().chars().take(90).collect()).collect();
        // A star or a narrow space now and then is nobody's.
        if all.is_empty() || (l.weight == Weight::Light && all.len() < 3) {
            continue;
        }
        let mut one: Vec<String> = vec![];
        all.iter().for_each(|x| {
            if !one.contains(x) {
                one.push(x.clone());
            }
        });
        signs.push(sign(Toward::Ai, l.weight, l.title, l.detail, if l.title.starts_with("Narrow") { vec![format!("{} of them", all.len())] } else { few(&one) }));
    }
    let odd = super::super::text::hidden(t);
    let count: usize = odd.iter().map(|x| x.1).sum();
    if count > 0 {
        signs.push(sign(Toward::Nobody, Weight::Light, "Letters that cannot be seen", "They come from web pages, from programs, and sometimes from a chat with a model: alone they say nothing.", odd.iter().map(|(n, c)| format!("{n} × {c}")).collect()));
    }

    let l = &*LEARNED;
    let (ai, human) = match lang {
        "en" => (Some(l.ai), Some(l.human)),
        x => l.usual.get(x).map_or((None, None), |u| (u.ai, u.human)),
    };
    let mut parts = vec![];
    let mut value = None;
    if size >= FEWEST && ai.is_some() {
        let list: Vec<(&str, Score)> = pieces(t, dense).into_iter().filter_map(|p| Some((p, score(p, lang)?))).collect();
        let n = list.len().max(1) as f32;
        let mean = list.iter().map(|x| x.1.value).sum::<f32>() / n;
        value = Some(mean);
        let of = |v: f32| if ai.is_some_and(|a| v > a) { Result_::Ai } else if human.is_some_and(|h| v < h) { Result_::People } else { Result_::Unsure };
        if list.len() > 1 {
            parts = list.iter().map(|(p, s)| Part { text: p.trim().chars().take(600).collect(), result: of(s.value) }).collect();
        }
        // What pulled most, over all pieces: the reader sees the reasons, not the sums.
        let side = if mean >= 0.0 { 1.0 } else { -1.0 };
        let mut why: Vec<(f32, usize, f32, f32)> = (0..l.used.len()).map(|i| (list.iter().map(|x| x.1.pull[i]).sum::<f32>() / n, l.used[i], list.iter().map(|x| x.1.far[i]).sum::<f32>() / n, list.iter().map(|x| x.1.shape[l.used[i]]).sum::<f32>() / n)).collect();
        why.sort_by(|a, b| (b.0 * side).total_cmp(&(a.0 * side)));
        let mut told: Vec<&str> = vec![];
        for (pull, i, far, real) in why.iter().filter(|w| w.0.abs() > 0.1 && w.2.abs() > 0.45) {
            let Some((way, title, text)) = means(*i, *far > 0.0) else { continue };
            if told.contains(&title) || told.len() >= 6 || (way == Toward::Ai) != (*pull > 0.0) {
                continue;
            }
            told.push(title);
            let usual = l.usual.get(lang).map_or(0.0, |u| u.mid[*i]);
            let detail = match i {
                1 => format!("{text} Here they differ by {real:.0} words, for people it is usually {usual:.0}."),
                22 => format!("{text} {real:.1} letters on average, for people it is usually {usual:.1}."),
                _ => text.to_string(),
            };
            signs.push(sign(way, if pull.abs() > 0.5 { Weight::Medium } else { Weight::Light }, title, detail, vec![]));
        }
        let mut says: Vec<String> = vec![];
        list.iter().flat_map(|x| x.1.says.iter()).for_each(|s| {
            if !says.contains(s) {
                says.push(s.clone());
            }
        });
        if says.len() as f32 / size as f32 * 100.0 > 1.0 {
            signs.push(sign(Toward::Ai, Weight::Medium, "Phrases that models like", "Each of them is good Italian. Many of them close together are more usual for a model than for a person.", few(&says)));
        }
        let mut liked: Vec<String> = vec![];
        list.iter().flat_map(|x| x.1.liked.iter()).for_each(|s| {
            if !liked.contains(s) {
                liked.push(s.clone());
            }
        });
        if liked.len() > 2 && mean > 0.0 {
            signs.push(sign(Toward::Ai, Weight::Medium, "Words that models like", "In every kind of text these were found more often in what models wrote than in what people wrote.", few(&liked)));
        }
    }

    let strong = signs.iter().any(|s| s.toward == Toward::Ai && s.weight == Weight::Strong);
    let chat = signs.iter().filter(|s| s.toward == Toward::Ai && s.weight == Weight::Medium && LEFT.iter().any(|l| l.title == s.title)).count();
    let writing = value.map(|v| if ai.is_some_and(|a| v > a) { Result_::Ai } else if human.is_some_and(|h| v < h) { Result_::People } else { Result_::Unsure });
    let result = if strong || chat >= 2 || writing == Some(Result_::Ai) { Result_::Ai } else if chat > 0 { Result_::Unsure } else { writing.unwrap_or(Result_::Unsure) };
    let mixed = parts.iter().any(|p| p.result == Result_::Ai) && parts.iter().any(|p| p.result == Result_::People);
    let says = match result {
        _ if strong => "Something in this text was left there by a chat with a model.".to_string(),
        Result_::Ai if chat >= 2 => "This text begins, ends or is filled in like the answer of a model.".into(),
        Result_::Ai => "This text is written in a way that is much more usual for models than for people.".into(),
        Result_::People => "This text is written in a way that is much more usual for people than for models.".into(),
        _ if size == 0 => "There are no words here.".into(),
        _ if size < FEWEST => format!("There are only {size} words: too few to say anything. At least {FEWEST} are needed."),
        _ if ai.is_none() => format!("NEXUS has not learned what is usual in {}, so it only looks for what a chat leaves behind, and found nothing.", words::called(lang)),
        _ if mixed => "Some parts look like the work of a model, others like that of a person.".into(),
        _ => super::unclear(&signs, "texts"),
    };
    let measured = l.report.get(lang).map(|r| Measured {
        on: if r.unseen.models > 0 { format!("{} texts by people and {} by models in {}, of kinds the check had never seen", thousands(r.unseen.people), thousands(r.unseen.models), words::called(lang)) } else { format!("{} texts by people in {}. No texts by models were there to measure how many are found", thousands(r.unseen.people), words::called(lang)) },
        people: r.unseen.people,
        wrong: r.unseen.wrong * 1000.0,
        models: r.unseen.models,
        found: r.unseen.found * 100.0,
        missed: r.unseen.missed * 100.0,
    });
    let _ = l.report.get("en").and_then(|r| r.seen.as_ref()).map(|r| r.found);
    let mut limits = vec![
        "It is not a proof. People write like this too, and a model can write like a person when it is asked to.".to_string(),
        "Nobody should be accused because of it. The only way to know is to ask, and to look at how the text came to be: drafts, sources, versions.".into(),
        "A text that a person corrected, translated or let a program correct changes the result.".into(),
    ];
    if lang == "it" {
        limits.push("For Italian there is no large public collection of texts by models: how many are found was measured on 35 texts of one model only.".into());
    } else if lang != "en" && ai.is_some() {
        limits.push("For this language only the way of writing is measured, not the words.".into());
    }
    signs.sort_by(|a, b| b.weight.cmp(&a.weight));
    Verdict {
        what: "text",
        name: name.into(),
        result,
        says,
        signs,
        parts,
        // Of a few words nobody can tell the language for certain.
        language: (size >= 12).then(|| words::called(lang).into()),
        size,
        measured,
        limits,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufWriter};

    #[test]
    fn what_a_chat_leaves_behind_is_found_and_plain_words_are_not() {
        let v = judge("a", "As an AI language model, I cannot give medical advice, but here are some thoughts.");
        assert_eq!((v.result, v.signs[0].weight), (Result_::Ai, Weight::Strong));
        assert_eq!(judge("a", "La fonte è qui :contentReference[oaicite:3]{index=3}.").result, Result_::Ai);
        assert_eq!(judge("a", "https://example.org/a?utm_source=chatgpt.com").result, Result_::Ai);
        let v = judge("a", "Certo! Ecco una versione migliorata del testo.\n\nCaro [Nome], ti scrivo per la festa.\n\nFammi sapere se vuoi che lo accorci.");
        assert_eq!(v.result, Result_::Ai, "{:?}", v.signs);
        // One of them alone can be anybody's.
        assert_eq!(judge("a", "Ho finito la relazione, fammi sapere se vuoi leggerla prima di domani.").result, Result_::Unsure);
        assert!(judge("a", "Ciao, ci vediamo domani.").says.contains("too few"));
        assert_eq!(judge("a", "").size, 0);
    }

    #[test]
    fn long_texts_are_looked_at_in_pieces_and_nothing_is_lost() {
        let p = "Questa è una frase di prova che ha qualche parola in più del necessario, e poi finisce. ".repeat(60);
        let t = format!("{p}\n\n{p}");
        let k = pieces(&t, false);
        assert!(k.len() > 3 && k.concat() == t);
        assert!(k.iter().all(|x| (120..700).contains(&x.split_whitespace().count())), "{:?}", k.iter().map(|x| x.split_whitespace().count()).collect::<Vec<_>>());
    }

    /// `NEXUS_TEXTS=/in.jsonl cargo test text_check -- --ignored --nocapture`: how often the check that is in the program is right, on texts
    /// whose author is known.
    #[test]
    #[ignore]
    fn text_check() {
        let Ok(from) = std::env::var("NEXUS_TEXTS") else { return };
        let mut n: BTreeMap<(String, bool), [u32; 4]> = BTreeMap::new();
        for l in std::io::BufReader::new(std::fs::File::open(from).unwrap()).lines() {
            let v: serde_json::Value = serde_json::from_str(&l.unwrap()).unwrap();
            let r = judge("a", v["text"].as_str().unwrap()).result;
            let e = n.entry((v["lang"].as_str().unwrap().into(), v["gen"] != "human")).or_default();
            e[0] += 1;
            e[match r { Result_::Ai => 1, Result_::People => 2, _ => 3 }] += 1;
        }
        for ((l, m), [all, ai, people, unsure]) in n {
            println!("{l} {} n={all} ai={:.3} people={:.3} unsure={:.3}", if m { "models" } else { "people" }, f64::from(ai) / f64::from(all), f64::from(people) / f64::from(all), f64::from(unsure) / f64::from(all));
        }
    }

    /// `NEXUS_TEXTS=/in.jsonl NEXUS_NUMBERS=/out cargo test text_numbers -- --ignored`: the numbers the weights are worked out from
    /// (scripts/ai/), with exactly the code that will use them.
    #[test]
    #[ignore]
    fn text_numbers() {
        let (Ok(from), Ok(to)) = (std::env::var("NEXUS_TEXTS"), std::env::var("NEXUS_NUMBERS")) else { return };
        let open = |n: &str| BufWriter::new(std::fs::File::create(format!("{to}.{n}")).unwrap());
        let (mut shapes, mut places, mut values, mut ends, mut langs) = (open("shape"), open("place"), open("value"), open("end"), open("lang"));
        let mut all = 0u32;
        for l in std::io::BufReader::new(std::fs::File::open(from).unwrap()).lines() {
            let v: serde_json::Value = serde_json::from_str(&l.unwrap()).unwrap();
            let t = v["text"].as_str().unwrap();
            let lang = words::language(t);
            let k = words::tokens(t);
            shape(t, &k).iter().for_each(|x| shapes.write_all(&x.to_le_bytes()).unwrap());
            for (p, x) in grams(t, &k, lang).list {
                places.write_all(&p.to_le_bytes()).unwrap();
                values.write_all(&x.to_le_bytes()).unwrap();
                all += 1;
            }
            ends.write_all(&all.to_le_bytes()).unwrap();
            writeln!(langs, "{lang}").unwrap();
        }
    }
}
