//! Words, sentences and languages, for the check of texts.

use std::ops::Range;

/// Letters that are words by themselves.
pub fn alone(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0xAC00..=0xD7AF)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Word,
    Number,
    Mark(char),
}
#[derive(Debug, Clone)]
pub struct Token {
    pub kind: Kind,
    pub at: Range<usize>,
    /// The first letter is a capital one.
    pub big: bool,
    /// A new sentence begins here.
    pub first: bool,
}

/// One pass over the text. An apostrophe or a hyphen between two letters belongs to the word.
pub fn tokens(t: &str) -> Vec<Token> {
    let c: Vec<(usize, char)> = t.char_indices().collect();
    let at = |i: usize| c.get(i).map_or(t.len(), |x| x.0);
    let mut out: Vec<Token> = vec![];
    let (mut i, mut first) = (0, true);
    while i < c.len() {
        let x = c[i].1;
        let from = i;
        if alone(x) {
            i += 1;
            out.push(Token {
                kind: Kind::Word,
                at: at(from)..at(i),
                big: false,
                first,
            });
            first = false;
        } else if x.is_alphanumeric() {
            while i < c.len() {
                let y = c[i].1;
                let joins = matches!(y, '\'' | '’' | '-') && i > from && c.get(i + 1).is_some_and(|z| z.1.is_alphabetic()) && c[i - 1].1.is_alphabetic();
                // Marks that belong to a letter, as in Arabic and Hindi.
                let rides = !y.is_alphanumeric() && !y.is_whitespace() && !y.is_ascii() && matches!(y as u32, 0x300..=0x36F | 0x610..=0x61A | 0x64B..=0x65F | 0x670 | 0x6D6..=0x6ED | 0x900..=0x903 | 0x93A..=0x94F | 0xD00..=0xD03 | 0xD3E..=0xD4D | 0x200C | 0x200D);
                if !(y.is_alphanumeric() && !alone(y) || joins || rides) {
                    break;
                }
                i += 1;
            }
            let s = &t[at(from)..at(i)];
            let number = s.chars().all(|c| c.is_numeric()) || (s.starts_with(|c: char| c.is_ascii_digit()) && s.chars().filter(char::is_ascii_digit).count() * 2 >= s.chars().count());
            out.push(Token {
                kind: if number { Kind::Number } else { Kind::Word },
                at: at(from)..at(i),
                big: x.is_uppercase(),
                first,
            });
            first = false;
        } else {
            i += 1;
            if x.is_whitespace() {
                // An empty line ends whatever was being said.
                if x == '\n' && c.get(i).is_some_and(|y| y.1 == '\n') {
                    first = true;
                }
                continue;
            }
            out.push(Token {
                kind: Kind::Mark(x),
                at: at(from)..at(i),
                big: false,
                first: false,
            });
            if matches!(x, '。' | '！' | '？') || (matches!(x, '.' | '!' | '?' | '…' | '۔' | '؟' | '।') && c.get(i).is_none_or(|y| y.1.is_whitespace() || matches!(y.1, '"' | '\'' | '”' | '’' | ')' | '»' | ']'))) {
                // `Dr. Rossi` and `3. Punto` are not two sentences.
                let short = x == '.'
                    && out.len() > 1
                    && {
                        let b = &out[out.len() - 2];
                        let w = &t[b.at.clone()];
                        b.at.end == at(from) && ((b.kind == Kind::Word && b.big && w.chars().count() <= 3 && !b.first) || (b.kind == Kind::Number && b.first))
                    };
                first = !short;
            }
        }
    }
    out
}

/// Sentences as ranges of tokens; those without a word are none.
pub fn sentences(t: &[Token]) -> Vec<Range<usize>> {
    let mut out = vec![];
    let mut from = 0;
    for i in 1..=t.len() {
        if i == t.len() || t[i].first {
            if t[from..i].iter().any(|x| x.kind == Kind::Word) {
                out.push(from..i);
            }
            from = i;
        }
    }
    out
}

/// Small words that every text has, by language.
const SMALL: &[(&str, &str)] = &[
    ("en", " the of and to in is that it for was with as on are be this by from have not they his which you were "),
    ("it", " di che il la per un in non una sono del con le da si come della più alla anche gli nel dei è delle questo ha siamo abbiamo ieri oggi domani lo mi ti ci ma se io tu quando perché quella quello stato stata molto dal dalla nella sul al ai "),
    ("de", " der die und in den von zu das mit sich des auf für ist im dem nicht ein eine als auch es an werden aus "),
    ("fr", " de la le et les des en un du une que est pour qui dans par plus au sur ne pas ce il sont avec "),
    ("es", " de la que el en y los del se las por un para con no una su al lo como más pero sus le ya o este "),
    ("pt", " de a que e do da em um para é com não uma os no se na por mais as dos como mas foi ao ele das "),
    ("nl", " de het een van en in is dat op te zijn met voor niet aan er om ook als bij maar door over uit "),
    ("id", " yang dan di dengan untuk pada ini dari dalam tidak akan itu juga adalah ke bisa oleh telah sebagai karena "),
    ("pl", " i w na z do się nie to że jest o jak po co ale za od przez dla tym czy są "),
    ("tr", " ve bir bu için ile da de çok olarak daha gibi ne en olan sonra kadar ama "),
    ("ro", " de și în a la cu pe din nu o că este un pentru mai ce sau care prin "),
];
/// The language, as two letters; `xx` when it cannot be said.
pub fn language(t: &str) -> &'static str {
    let mut n = [0usize; 12];
    for c in t.chars().take(20_000) {
        let i = match c as u32 {
            0x41..=0x24F => 0,
            0x400..=0x52F => 1,
            0x600..=0x6FF | 0x750..=0x77F | 0xFB50..=0xFDFF | 0xFE70..=0xFEFF => 2,
            0x4E00..=0x9FFF | 0x3400..=0x4DBF => 3,
            0x3040..=0x30FF => 4,
            0xAC00..=0xD7AF => 5,
            0x900..=0x97F => 6,
            0xD00..=0xD7F => 7,
            0x370..=0x3FF => 8,
            0x590..=0x5FF => 9,
            0xE00..=0xE7F => 10,
            _ => continue,
        };
        n[i] += 1;
    }
    let all: usize = n.iter().sum();
    let best = (0..n.len()).max_by_key(|i| n[*i]).unwrap_or(0);
    if all < 20 {
        return "xx";
    }
    // A few kana are enough: Chinese has none.
    if n[4] * 20 > n[3] + n[4] && n[4] > 5 {
        return "ja";
    }
    match best {
        1 => {
            let low = t.to_lowercase();
            // Letters only one of them has.
            if low.contains('ы') || low.contains('э') || low.contains('ё') {
                "ru"
            } else if low.contains('і') || low.contains('ї') || low.contains('є') {
                "uk"
            } else if low.contains('ъ') {
                "bg"
            } else {
                "ru"
            }
        }
        2 => {
            if t.contains(['ے', 'ں', 'ٹ', 'ڈ', 'ہ']) {
                "ur"
            } else if t.contains(['پ', 'چ', 'گ', 'ژ']) {
                "fa"
            } else {
                "ar"
            }
        }
        3 => "zh",
        5 => "ko",
        6 => "hi",
        7 => "ml",
        8 => "el",
        9 => "he",
        10 => "th",
        _ => {
            let low = t.chars().take(20_000).collect::<String>().to_lowercase();
            let words: Vec<&str> = low.split(|c: char| !c.is_alphabetic()).filter(|w| !w.is_empty()).take(3000).collect();
            let (mut top, mut second) = (("xx", 0usize), 0usize);
            for (l, list) in SMALL {
                let k = words.iter().filter(|w| list.contains(&format!(" {w} "))).count();
                if k > top.1 {
                    second = top.1;
                    top = (l, k);
                } else if k > second {
                    second = k;
                }
            }
            if top.1 * 12 >= words.len() && top.1 > second { top.0 } else { "xx" }
        }
    }
}
/// Its name, for the page.
pub fn called(l: &str) -> &'static str {
    match l {
        "en" => "English",
        "it" => "Italian",
        "de" => "German",
        "fr" => "French",
        "es" => "Spanish",
        "pt" => "Portuguese",
        "nl" => "Dutch",
        "id" => "Indonesian",
        "pl" => "Polish",
        "tr" => "Turkish",
        "ro" => "Romanian",
        "ru" => "Russian",
        "uk" => "Ukrainian",
        "bg" => "Bulgarian",
        "ar" => "Arabic",
        "ur" => "Urdu",
        "fa" => "Persian",
        "zh" => "Chinese",
        "ja" => "Japanese",
        "ko" => "Korean",
        "hi" => "Hindi",
        "ml" => "Malayalam",
        "el" => "Greek",
        "he" => "Hebrew",
        "th" => "Thai",
        _ => "a language NEXUS does not recognise",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sentences_end_where_they_end() {
        let t = "Il Dr. Rossi è qui. Dove? L'ho visto alle 10.30 – non c'era… Ecco:\n\n1. Primo punto\n\nFine";
        let k = tokens(t);
        let s: Vec<&str> = sentences(&k).iter().map(|r| &t[k[r.start].at.start..k[r.end - 1].at.end]).collect();
        assert_eq!(s, ["Il Dr. Rossi è qui.", "Dove?", "L'ho visto alle 10.30 – non c'era…", "Ecco:", "1. Primo punto", "Fine"]);
        assert_eq!(tokens("L'ho don't up-to-date").len(), 3);
        assert_eq!(tokens("你好吗").len(), 3);
    }
    #[test]
    fn languages_are_told_apart() {
        for (t, l) in [
            ("The cat sat on the mat and it was not happy with that at all.", "en"),
            ("Il gatto non era contento che la porta fosse chiusa per tutta la notte.", "it"),
            ("Der Hund ist nicht mit dem Mann auf der Straße und das ist gut.", "de"),
            ("Это не то, что мы хотели сказать вам вчера вечером.", "ru"),
            ("Това е българският език, който се пише със същите букви, но ъ е негов.", "bg"),
            ("这是一个关于中文的测试,我们想知道它是否被识别出来了没有。", "zh"),
            ("これは日本語の文章です。とても短いですが、十分でしょう。", "ja"),
            ("کیا آپ مجھے بتا سکتے ہیں کہ یہ کون سی زبان ہے؟", "ur"),
            ("ഇത് മലയാളം ആണ് നിങ്ങൾക്ക് മനസ്സിലായോ എന്ന് പറയൂ", "ml"),
            ("12 34", "xx"),
        ] {
            assert_eq!(language(t), l, "{t}");
        }
    }
}
