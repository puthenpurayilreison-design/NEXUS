//! What a sentence is about, and whether two say the same: without a model, so that Study also works with none.

use std::collections::HashSet;

/// Without capitals and accents.
pub fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .filter_map(|c| {
            Some(match c {
                'à' | 'á' | 'â' | 'ä' | 'ã' | 'å' => 'a',
                'è' | 'é' | 'ê' | 'ë' => 'e',
                'ì' | 'í' | 'î' | 'ï' => 'i',
                'ò' | 'ó' | 'ô' | 'ö' | 'õ' => 'o',
                'ù' | 'ú' | 'û' | 'ü' => 'u',
                'ç' => 'c',
                'ñ' => 'n',
                '’' | '‘' | '`' => '\'',
                '\u{300}'..='\u{36f}' => return None,
                _ => c,
            })
        })
        .collect()
}

/// Words that carry nothing by themselves: Italian, English, French, Spanish, German.
const SMALL: &str = " il lo la i gli le l un uno una di a da in con su per tra fra del dello della dei degli delle dell al allo alla ai agli alle all dal dallo dalla dai dagli dalle dall nel nello nella nei negli nelle nell sul sullo sulla sui sugli sulle sull e ed o od ma se che chi cui non si ci vi ne mi ti lo li come piu anche solo quando dove perche poiche cosi questo questa questi queste quello quella quelli quelle suo sua suoi sue loro essere e' sono era erano stato stata stati state viene vengono ha hanno avere puo possono deve devono fa fare molto tutto tutti tutte ogni quindi cioe ossia c cosa quale quali quanto \
the an of to and or is are was were be been being it its this that these those with for on at by from as not no so than then which who whom what when where why how can could may might must shall should will would do does did has have had there here also only very \
les des du est sont une dans pour par sur avec qui que quoi ne pas plus ce cette ces son sa ses leur au aux et ou \
el los las y es son por para como mas del se su sus lo al esta este esto \
der die das und oder ist sind ein eine einer eines einem einen zu mit von den dem fur auf im am nicht auch wird werden ";

/// Units are written in many ways.
const UNITS: &[(&str, &str)] = &[
    ("millimetri", "mm"), ("millimetro", "mm"), ("millimeters", "mm"), ("centimetri", "cm"), ("centimetro", "cm"), ("centimeters", "cm"), ("chilometri", "km"), ("chilometro", "km"), ("kilometers", "km"),
    ("chilogrammi", "kg"), ("chilogrammo", "kg"), ("chili", "kg"), ("chilo", "kg"), ("kilograms", "kg"), ("kilos", "kg"), ("tonnellate", "ton"), ("tonnellata", "ton"), ("tonnes", "ton"), ("tons", "ton"),
];

/// The words that say something, folded: numbers too (`1,5` is `1.5`, `800x1200mm` is three words).
pub fn keys(s: &str) -> Vec<String> {
    let (mut out, mut w) = (Vec::<String>::new(), String::new());
    let mut end = |w: &mut String| {
        let t = w.trim_matches(['.', ',']);
        let digit = t.starts_with(|c: char| c.is_ascii_digit());
        for part in if digit { vec![t.replace(',', ".")] } else { t.split(['.', ',']).map(str::to_string).collect() } {
            if (digit || part.chars().count() > 1) && !part.is_empty() && !SMALL.contains(&format!(" {part} ")) {
                out.push(UNITS.iter().find(|u| u.0 == part).map_or(part, |u| u.1.to_string()));
            }
        }
        w.clear();
    };
    for c in fold(s).chars() {
        let sign = matches!(c, '.' | ',');
        if !c.is_alphanumeric() && !sign {
            end(&mut w);
            continue;
        }
        if !sign && w.chars().last().is_some_and(|l| l.is_ascii_digit() != c.is_ascii_digit() && !matches!(l, '.' | ',')) {
            end(&mut w);
        }
        w.push(c);
    }
    end(&mut w);
    out
}

/// The word without its end: `trasporti`, `trasporto` and `trasportare` are one.
pub fn root(w: &str) -> String {
    if w.starts_with(|c: char| c.is_ascii_digit()) || w.chars().count() < 5 {
        return w.to_string();
    }
    const ENDS: &[&str] = &[
        "amento", "amenti", "imento", "imenti", "azione", "azioni", "izione", "izioni", "mente", "atore", "atori", "atrice", "ations", "ation", "ments", "ment", "ando", "endo", "ante", "anti", "ente", "enti", "ato", "ata", "ati", "ate", "ito", "ita", "iti", "ite", "uto", "uta", "uti", "ute",
        "are", "ere", "ire", "ano", "ono", "ava", "iva", "eva", "ings", "ing", "ies", "ed", "es", "er", "en", "a", "e", "i", "o", "s", "y",
    ];
    for e in ENDS {
        if let Some(r) = w.strip_suffix(e).filter(|r| r.chars().count() >= 4) {
            return r.to_string();
        }
    }
    w.to_string()
}

fn number(w: &str) -> bool {
    w.starts_with(|c: char| c.is_ascii_digit())
}
/// How many letters have to change to go from one to the other, up to three.
fn apart(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.len().abs_diff(b.len()) > 2 {
        return 3;
    }
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut before = row[0];
        row[0] = i;
        for j in 1..=b.len() {
            let now = row[j];
            row[j] = (row[j] + 1).min(row[j - 1] + 1).min(before + usize::from(a[i - 1] != b[j - 1]));
            before = now;
        }
    }
    row[b.len()].min(3)
}
/// The same word, also with a mistake in writing it. A number has no "almost".
pub fn same(a: &str, b: &str) -> bool {
    if number(a) || number(b) {
        return a == b;
    }
    let (x, y) = (root(a), root(b));
    let n = x.chars().count().min(y.chars().count());
    x == y || (n >= 5 && apart(&x, &y) <= if n >= 9 { 2 } else { 1 })
}

/// Which share of the words of `of` are in `text`.
pub fn share(of: &str, text: &str) -> f64 {
    let (a, b) = (keys(of), keys(text));
    if a.is_empty() {
        return 0.0;
    }
    let set: HashSet<String> = b.iter().map(|w| root(w)).collect();
    a.iter().filter(|w| set.contains(&root(w)) || b.iter().any(|x| same(w, x))).count() as f64 / a.len() as f64
}

/// "Non so", in the ways it is written.
pub fn gives_up(answer: &str) -> bool {
    let f = fold(answer);
    let f = f.trim().trim_matches(|c: char| !c.is_alphanumeric());
    f.is_empty()
        || ["non so", "non lo so", "nn so", "nn lo so", "boh", "bo", "mah", "non ricordo", "non me lo ricordo", "non mi ricordo", "non ne ho idea", "nessuna idea", "passo", "idk", "i don't know", "i dont know", "dont know", "don't know", "no idea", "not sure", "pass", "je ne sais pas", "no se", "no lo se", "weiss nicht", "ich weiss nicht", "ich weiß nicht", "weiß nicht"].contains(&f)
}

/// What an answer is worth, looking only at its words.
#[derive(Debug, Clone, PartialEq)]
pub struct Worth {
    /// 0 none of it, 1 all of it.
    pub share: f64,
    pub verdict: &'static str,
    /// What was not said.
    pub missing: Vec<String>,
}
pub fn weigh(question: &str, right: &str, answer: &str) -> Worth {
    let asked: HashSet<String> = keys(question).iter().map(|w| root(w)).collect();
    let mut want: Vec<String> = vec![];
    for w in keys(right) {
        if !asked.contains(&root(&w)) && !want.iter().any(|x| root(x) == root(&w)) {
            want.push(w);
        }
    }
    if want.is_empty() {
        want = keys(right);
    }
    let said = keys(answer);
    let heavy = |w: &str| if number(w) { 2.0 } else { 1.0 };
    let all: f64 = want.iter().map(|w| heavy(w)).sum();
    let (hit, missing): (Vec<&String>, Vec<&String>) = want.iter().partition(|w| said.iter().any(|x| same(w, x)));
    let share = if all > 0.0 { hit.iter().map(|w| heavy(w)).sum::<f64>() / all } else { 0.0 };
    // A long answer has many ways to be said: fewer of its words are enough.
    let enough = match want.len() {
        0..=2 => 0.99,
        3..=4 => 0.6,
        5..=8 => 0.5,
        _ => 0.4,
    };
    let no = |s: &str| fold(s).split(|c: char| !c.is_alphanumeric()).any(|w| matches!(w, "non" | "not" | "no" | "mai" | "never" | "senza" | "without" | "nessuno" | "nessuna" | "pas" | "nicht"));
    let other = said.iter().any(|w| number(w) && !want.contains(w) && !keys(question).contains(w)) && want.iter().any(|w| number(w) && !said.contains(w));
    let turned = no(right) != no(answer);
    // In a short answer every number counts.
    let short = want.len() <= 4 && missing.iter().any(|w| number(w));
    let verdict = if share >= enough && !turned && !other && !short { "right" } else if share >= 0.2 && !hit.is_empty() { "partly" } else { "wrong" };
    let back = |w: &str| right.split_whitespace().map(|x| x.trim_matches(|c: char| !c.is_alphanumeric() && c != '%')).find(|x| keys(x).iter().any(|k| k == w)).unwrap_or(w).to_string();
    Worth { share, verdict, missing: missing.into_iter().map(|w| back(w)).take(6).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_that_say_something() {
        assert_eq!(keys("Il pallet EUR misura 800x1.200 mm, cioè 1,5 metri. Pesa 25kg!"), ["pallet", "eur", "misura", "800", "1.200", "mm", "1.5", "metri", "pesa", "25", "kg"]);
        assert!(same("trasporti", "trasporto") && same("magazino", "magazzino") && same("immagazzinamento", "immagazzinare") && !same("1914", "1915") && !same("nave", "neve"));
        assert!(gives_up("Boh...") && gives_up("non lo so!") && gives_up("  ") && !gives_up("non so se è il pallet"));
    }

    #[test]
    fn an_answer_is_weighed() {
        let v = |q, r, a| weigh(q, r, a).verdict;
        let (q, r) = ("Che cos'è la logistica?", "È l'insieme delle attività che organizzano il flusso delle merci dal fornitore al cliente.");
        assert_eq!(v(q, r, "organizza le attività e i flussi di merce dai fornitori ai clienti"), "right");
        assert_eq!(v(q, r, "attività sulle merci"), "partly");
        assert_eq!(v(q, r, "è un tipo di ballo"), "wrong");
        let (q, r) = ("Quando iniziò la Prima guerra mondiale?", "Nel 1914");
        assert_eq!((v(q, r, "1914"), v(q, r, "nel 1915"), v(q, r, "la prima guerra mondiale")), ("right", "wrong", "wrong"));
        let (q, r) = ("Quanto misura un pallet EUR?", "800 per 1200 millimetri");
        assert_eq!((v(q, r, "800x1200 mm"), v(q, r, "1200 x 900"), v(q, r, "800 millimetri")), ("right", "partly", "partly"));
        let (q, r) = ("Il container può essere aperto durante il viaggio?", "No, non può essere aperto prima della dogana.");
        assert_ne!(v(q, r, "sì può essere aperto prima della dogana"), "right");
        assert_eq!(weigh(q, "La stiva e la gru", "la stiva").missing, ["gru"]);
        assert_eq!(v("Capitale della Francia?", "Parigi", "Paris"), "wrong"); // another language: only a model can tell
        assert_eq!(v("Capitale della Francia?", "Parigi", "parigi!"), "right");
    }
}
