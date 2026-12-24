//! Questions made without any AI, from what notes always have: definitions, lists, dates and numbers, words that come
//! back often. Simple, but every answer is a sentence of the notes.

use super::words::{fold, keys, root};
use crate::inspect::ai::words::{sentences, tokens};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, Default)]
pub struct Made {
    pub question: String,
    pub answer: String,
    pub simple: String,
    pub quote: String,
    pub kind: String,
}

struct Tongue {
    is: &'static [(&'static str, bool)],
    what: fn(&str, bool) -> String,
    list: fn(&str) -> String,
    gap: fn(&str) -> String,
}
fn low_article(s: &str) -> String {
    let first = s.split([' ', '\'', '’']).next().unwrap_or("");
    if ["il", "lo", "la", "l", "i", "gli", "le", "un", "uno", "una", "the", "a", "an", "les", "el", "los", "las", "der", "die", "das"].contains(&fold(first).as_str()) {
        let mut c = s.chars();
        c.next().map_or(String::new(), |f| f.to_lowercase().collect::<String>() + c.as_str())
    } else {
        s.to_string()
    }
}
fn tongue(lang: &str) -> Tongue {
    match lang {
        "it" => Tongue {
            is: &[(" è ", false), (" sono ", true), (" si chiama ", false), (" si chiamano ", true), (" si definisce ", false), (" significa ", false), (" indica ", false), (" consiste ", false), (" rappresenta ", false)],
            what: |s, many| format!("{} {}?", if many { "Che cosa sono" } else { "Che cos'è" }, low_article(s)),
            list: |s| format!("{s}: quali?"),
            gap: |s| format!("Completa: {s}"),
        },
        "fr" => Tongue {
            is: &[(" est ", false), (" sont ", true), (" désigne ", false), (" signifie ", false)],
            what: |s, _| format!("Qu'est-ce que {} ?", low_article(s)),
            list: |s| format!("{s} : lesquels ?"),
            gap: |s| format!("Complète : {s}"),
        },
        "es" => Tongue {
            is: &[(" es ", false), (" son ", true), (" significa ", false), (" se llama ", false)],
            what: |s, many| format!("¿Qué {} {}?", if many { "son" } else { "es" }, low_article(s)),
            list: |s| format!("{s}: ¿cuáles?"),
            gap: |s| format!("Completa: {s}"),
        },
        "de" => Tongue {
            is: &[(" ist ", false), (" sind ", true), (" bedeutet ", false), (" bezeichnet ", false)],
            what: |s, many| format!("Was {} {}?", if many { "sind" } else { "ist" }, low_article(s)),
            list: |s| format!("{s}: welche?"),
            gap: |s| format!("Ergänze: {s}"),
        },
        _ => Tongue {
            is: &[(" is ", false), (" are ", true), (" means ", false), (" refers to ", false), (" is called ", false)],
            what: |s, many| format!("What {} {}?", if many { "are" } else { "is" }, low_article(s)),
            list: |s| format!("{s}: which ones?"),
            gap: |s| format!("Complete: {s}"),
        },
    }
}

const OPEN: &str = "____";
fn bullet(l: &str) -> Option<&str> {
    let t = l.trim_start();
    if let Some(r) = ["- ", "• ", "* ", "– ", "◦ ", "▪ ", "· ", "+ ", "> "].iter().find_map(|m| t.strip_prefix(m)) {
        return Some(r.trim());
    }
    t.split_once([')', '.']).filter(|(n, r)| (n.len() <= 2 && !n.is_empty()) && (n.bytes().all(|b| b.is_ascii_digit()) || (n.len() == 1 && n.as_bytes()[0].is_ascii_lowercase())) && r.starts_with(' ')).map(|x| x.1.trim())
}
fn ends(s: &str) -> String {
    let t = s.trim().trim_end_matches([';', ',']);
    let mut c = t.chars();
    let t = c.next().map_or(String::new(), |f| f.to_uppercase().collect::<String>() + c.as_str());
    if t.ends_with(['.', '!', '?', ':']) { t } else { t + "." }
}
fn few(s: &str, most: usize) -> bool {
    (1..=most).contains(&s.split_whitespace().count())
}
/// `Pallet EUR: piattaforma…`, `Pallet EUR – piattaforma…`; not `alle 12:30`, not `https://`.
fn term(l: &str) -> Option<(String, String)> {
    let l = bullet(l).unwrap_or(l.trim());
    for m in [": ", " – ", " — ", " = ", " - "] {
        if let Some((a, b)) = l.split_once(m) {
            let (a, b) = (a.trim().trim_matches(['"', '«', '»', '“', '”', '*', '_']), b.trim());
            let clean = few(a, 7) && a.chars().count() >= 3 && a.chars().next().is_some_and(char::is_alphanumeric) && !a.contains(['.', '?', '!', ',']);
            if clean && b.split_whitespace().count() >= 3 && !b.ends_with(':') && b.chars().count() <= 420 {
                return Some((a.to_string(), b.to_string()));
            }
        }
    }
    None
}

/// At most `most`, spread over the whole text.
pub fn make(text: &str, lang: &str, most: usize) -> Vec<Made> {
    let t = tongue(lang);
    let mut out: Vec<(usize, u8, Made)> = vec![];
    let lines: Vec<&str> = text.lines().collect();
    let mut taken = HashSet::new();
    // Lists: a line that ends with a colon and at least two points under it.
    for (i, l) in lines.iter().enumerate() {
        let head = bullet(l).unwrap_or(l.trim());
        if let Some(h) = head.strip_suffix(':').filter(|h| few(h, 16)) {
            let points: Vec<&str> = lines[i + 1..].iter().skip_while(|x| x.trim().is_empty()).map_while(|x| bullet(x)).take(12).collect();
            if points.len() >= 2 {
                let answer = points.iter().map(|p| term(p).map_or_else(|| p.trim_end_matches([';', '.', ',']).to_string(), |(a, _)| a)).collect::<Vec<_>>().join(", ");
                out.push((i, 1, Made { question: (t.list)(h.trim()), answer: ends(&answer), quote: format!("{head} {}", points.join("; ")), kind: "list".into(), ..Default::default() }));
                taken.insert(i);
            }
        }
        if let Some((a, b)) = term(l).filter(|_| !taken.contains(&i)) {
            let many = lang == "it" && fold(&a).split(' ').next().is_some_and(|w| ["i", "gli", "le"].contains(&w));
            out.push((i, 0, Made { question: (t.what)(&a, many), answer: ends(&b), quote: l.trim().to_string(), kind: "term".into(), ..Default::default() }));
            taken.insert(i);
        }
    }
    // Sentences of the running text.
    let mut often: HashMap<String, usize> = HashMap::new();
    for w in keys(text) {
        *often.entry(root(&w)).or_default() += 1;
    }
    for (i, l) in paragraphs(&lines, &taken) {
        let tk = tokens(&l);
        for r in sentences(&tk) {
            let s = l[tk[r.start].at.start..tk[r.end - 1].at.end].trim();
            let n = s.split_whitespace().count();
            if !(5..=60).contains(&n) || s.ends_with(['?', ':']) {
                continue;
            }
            if let Some((a, _, many)) = t.is.iter().filter_map(|(v, many)| s.find(v).map(|p| (&s[..p], &s[p + v.len()..], *many))).min_by_key(|x| x.0.len()) {
                let plain = few(a, 7) && a.chars().next().is_some_and(char::is_uppercase) && !a.contains([',', ';', '(']);
                let first = fold(a);
                let first = first.split([' ', '\'']).next().unwrap_or("").to_string();
                let points = ["questo", "questa", "questi", "queste", "esso", "essa", "essi", "ci", "c", "non", "e", "ma", "se", "it", "this", "that", "these", "there", "they", "he", "she", "se", "ce", "c'est", "il", "elle", "ils", "eso", "es"].contains(&first.as_str());
                // "Il pallet è" begins with an article, "Il est" with a pronoun.
                if plain && (!points || (first == "il" && lang == "it")) && s.len() > a.len() + 24 {
                    out.push((i, 0, Made { question: (t.what)(a, many), answer: ends(s), quote: s.to_string(), kind: "term".into(), ..Default::default() }));
                    continue;
                }
            }
            // A number that says when or how much, then a word the notes come back to.
            let words: Vec<&str> = s.split_whitespace().collect();
            let bare = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).to_string();
            let num = words.iter().map(|w| bare(w)).find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit()) && (w.len() >= 2) && w.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | ',')));
            let gap = num.map(|w| (w, 2)).or_else(|| words.iter().skip(1).map(|w| bare(w)).filter(|w| w.chars().count() >= 6).map(|w| (often.get(&root(&fold(&w))).copied().unwrap_or(0), w)).filter(|x| x.0 >= 3).max_by_key(|x| (x.0, x.1.len())).map(|x| (x.1, 3)));
            if let Some((w, rank)) = gap {
                out.push((i, rank, Made { question: (t.gap)(&s.replacen(&w, OPEN, 1)), answer: w, simple: s.to_string(), quote: s.to_string(), kind: "gap".into() }));
            }
        }
    }
    // The same thing asked twice helps nobody.
    let mut seen = HashSet::new();
    out.retain(|x| seen.insert(fold(&x.2.question)));
    if out.len() > most {
        // The better kinds first, and of one kind from every part of the text.
        out.sort_by_key(|x| (x.1, x.0));
        let mut kept = vec![];
        for rank in 0..4 {
            let of: Vec<_> = out.iter().filter(|x| x.1 == rank).cloned().collect();
            let room = most - kept.len();
            if of.len() <= room {
                kept.extend(of);
            } else {
                kept.extend((0..room).map(|k| of[k * of.len() / room].clone()));
                break;
            }
        }
        out = kept;
    }
    out.sort_by_key(|x| x.0);
    out.into_iter().map(|x| x.2).collect()
}

/// Lines that belong together (a PDF breaks them where the page ends), with the number of the first.
fn paragraphs(lines: &[&str], taken: &HashSet<usize>) -> Vec<(usize, String)> {
    let (mut out, mut now, mut from) = (vec![], String::new(), 0);
    for (i, l) in lines.iter().enumerate() {
        let t = l.trim();
        let own = bullet(l).is_some() || taken.contains(&i);
        if t.is_empty() || own || t.starts_with('#') {
            if !now.is_empty() {
                out.push((from, std::mem::take(&mut now)));
            }
            if own && !taken.contains(&i) {
                out.push((i, bullet(l).unwrap_or(t).to_string()));
            }
            continue;
        }
        if now.is_empty() {
            from = i;
        } else if now.ends_with('-') && t.starts_with(char::is_lowercase) {
            now.pop(); // a word cut at the end of the line
        } else {
            now.push(' ');
        }
        now.push_str(t);
    }
    if !now.is_empty() {
        out.push((from, now));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const NOTES: &str = "Le unità di carico\n\nLa logistica è l'insieme delle attività che organizzano il flusso delle merci dal fornitore al cliente. Questo è importante.\nIl pallet EUR misura 800 × 1200 mm e pesa circa 25 kg. Fu introdotto nel 1961 dalle ferrovie europee.\n\nPallet: piattaforma di legno o plastica su cui si appoggia la merce.\nContainer – cassone di metallo con misure uguali in tutto il mondo\nOrario: 12:30\n\nI mezzi di trasporto sono:\n- la nave;\n- il treno;\n- il camion: porta la merce fino alla porta;\n\nIl magazzino ha una zona di ricevimento. Nel magazzino la merce viene controllata. Il magazzino spedisce la merce ordinata.";

    #[test]
    fn notes_become_questions() {
        let m = make(NOTES, "it", 40);
        let has = |q: &str, a: &str| m.iter().any(|x| x.question == q && x.answer == a);
        assert!(has("Che cos'è la logistica?", "La logistica è l'insieme delle attività che organizzano il flusso delle merci dal fornitore al cliente."), "{m:#?}");
        assert!(has("Che cos'è Pallet?", "Piattaforma di legno o plastica su cui si appoggia la merce."), "{m:#?}");
        assert!(has("Che cos'è Container?", "Cassone di metallo con misure uguali in tutto il mondo."));
        assert!(has("I mezzi di trasporto sono: quali?", "La nave, il treno, il camion."), "{m:#?}");
        assert!(has("Completa: Fu introdotto nel ____ dalle ferrovie europee.", "1961"));
        assert!(!m.iter().any(|x| x.question.contains("Questo") || x.question.contains("Orario")), "{m:#?}");
        // Every quote is in the notes, and nothing is asked twice.
        for x in m.iter().filter(|x| x.kind != "list") {
            assert!(NOTES.replace('\n', " ").contains(&x.quote), "{x:?}");
        }
        assert_eq!(make(NOTES, "it", 3).len(), 3);
        assert!(make("", "it", 9).is_empty() && make("ciao", "it", 9).is_empty());
    }

    #[test]
    fn in_english_too() {
        let m = make("Photosynthesis is the process by which plants turn light into sugar and oxygen. It is slow. The first computer was built in 1945 by a team in Pennsylvania.", "en", 9);
        assert_eq!(m[0].question, "What is Photosynthesis?");
        assert!(m.iter().any(|x| x.answer == "1945"), "{m:#?}");
    }
}
