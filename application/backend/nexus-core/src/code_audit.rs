//! A reading of code that does not run it: quotes and brackets that are never closed, and the few mistakes that are mistakes for sure.
//!
//! What is found here is shown to people as a defect. So each language is read by its own rules, and one that is not known here is not read at
//! all: a docstring of Python, a lifetime of Rust, the text of a page or an apostrophe in a log are no open strings.

use crate::omnibrain_tools::OmniToolOutput;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Instant;

macro_rules! re {
    ($p:expr_2021) => {{
        static R: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
        R.get_or_init(|| Regex::new($p).expect("valid pattern"))
    }};
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodeAuditIssue {
    pub severity: String, // "confirmed_error" | "advisory"
    pub line: usize,
    pub message: String,
}

fn issue(sure: bool, line: usize, message: impl Into<String>) -> CodeAuditIssue {
    CodeAuditIssue { severity: if sure { "confirmed_error" } else { "advisory" }.into(), line, message: message.into() }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Lang {
    /// JavaScript and TypeScript
    Script,
    Python,
    Rust,
    /// C and C++
    C,
    Java,
    CSharp,
    Go,
}

fn lang_of(name: &str) -> Option<Lang> {
    Some(match name.trim().to_ascii_lowercase().as_str() {
        "js" | "javascript" | "mjs" | "cjs" | "ts" | "typescript" | "jsx" | "tsx" => Lang::Script,
        "py" | "python" | "python3" => Lang::Python,
        "rs" | "rust" => Lang::Rust,
        "c" | "cpp" | "c++" | "cc" | "h" | "hpp" | "arduino" | "ino" => Lang::C,
        "java" => Lang::Java,
        "cs" | "csharp" | "c#" => Lang::CSharp,
        "go" | "golang" => Lang::Go,
        _ => return None,
    })
}

/// The language of code that does not say it, where its own words leave no doubt.
fn guessed(code: &str) -> Option<&'static str> {
    if re!(r"(?m)^\s*(?:def \w+\(.*\).*:|class \w+.*:|from \w[\w.]* import |import \w[\w.]*\s*$|if __name__ == )").is_match(code) {
        Some("python")
    } else if re!(r"(?m)^\s*(?:pub(?:\(\w+\))? )?fn \w+").is_match(code) && re!(r"let (?:mut )?\w+|->|::|&(?:mut |str|\[)").is_match(code) {
        Some("rust")
    } else if re!(r"(?m)^\s*(?:(?:export |async )*function \w+\s*\(|(?:const|let|var) \w+\s*=|console\.log\()").is_match(code) {
        Some("javascript")
    } else {
        None
    }
}

/// The code with nothing in its strings and comments, line by line as it was, and what is wrong in how it is written.
struct Reading {
    plain: String,
    issues: Vec<CodeAuditIssue>,
}

/// Where a string or a comment ends.
enum End {
    At(usize),
    /// The template goes on after an expression: `${`
    Into(usize),
    Never(&'static str),
}

struct Reader<'a> {
    c: &'a [char],
    lang: Lang,
}

impl Reader<'_> {
    fn is(&self, at: usize, text: &str) -> bool {
        text.chars().enumerate().all(|(k, ch)| self.c.get(at + k) == Some(&ch))
    }

    fn find(&self, from: usize, text: &str) -> Option<usize> {
        (from..self.c.len()).find(|i| self.is(*i, text))
    }

    /// The closing quote, over what is escaped. A string of most languages ends with its line.
    fn closing(&self, from: usize, quote: &str, one_line: bool) -> Option<usize> {
        let mut i = from;
        while i < self.c.len() {
            if self.c[i] == '\\' {
                i += if self.is(i + 1, "\r\n") { 3 } else { 2 };
            } else if self.is(i, quote) {
                return Some(i + quote.len());
            } else if one_line && self.c[i] == '\n' {
                return None;
            } else {
                i += 1;
            }
        }
        None
    }

    fn line_end(&self, from: usize) -> usize {
        self.find(from, "\n").unwrap_or(self.c.len())
    }

    fn comment(&self, at: usize, first_of_line: bool) -> Option<End> {
        if self.lang == Lang::Python {
            return (self.c[at] == '#').then(|| End::At(self.line_end(at)));
        }
        // "#include <…>", "#error don't": not code of the language.
        if first_of_line && self.c[at] == '#' && matches!(self.lang, Lang::C | Lang::CSharp) && !self.is(at, "#define") {
            return Some(End::At(self.line_end(at)));
        }
        if self.is(at, "//") {
            return Some(End::At(self.line_end(at)));
        }
        if !self.is(at, "/*") {
            return None;
        }
        let (mut i, mut depth) = (at + 2, 1);
        while i < self.c.len() {
            if self.is(i, "*/") {
                depth -= 1;
                i += 2;
                if depth == 0 {
                    return Some(End::At(i));
                }
            } else if self.lang == Lang::Rust && self.is(i, "/*") {
                depth += 1;
                i += 2;
            } else {
                i += 1;
            }
        }
        Some(End::Never("Comment opened with `/*` and never closed"))
    }

    fn template(&self, from: usize) -> End {
        let mut i = from;
        while i < self.c.len() {
            match self.c[i] {
                '\\' => i += 2,
                '`' => return End::At(i + 1),
                '$' if self.c.get(i + 1) == Some(&'{') => return End::Into(i + 2),
                _ => i += 1,
            }
        }
        End::Never("Template opened with a backtick and never closed")
    }

    /// A string, a character or a regular expression that starts here. `last` is the last sign before it, `word` the last word.
    fn text(&self, at: usize, last: Option<char>, word: &str) -> Option<End> {
        const OPEN: &str = "String opened and never closed";
        let end = |found: Option<usize>| Some(found.map_or(End::Never(OPEN), End::At));
        let stuck = at > 0 && (self.c[at - 1].is_alphanumeric() || self.c[at - 1] == '_');
        let ch = self.c[at];
        match self.lang {
            Lang::Script => match ch {
                '\'' | '"' => end(self.closing(at + 1, &ch.to_string(), true)),
                '`' => Some(self.template(at + 1)),
                '/' if last.is_none_or(|l| "(,=:[!&|?{;+-*%~^<>\n".contains(l)) || matches!(word, "return" | "typeof" | "case" | "in" | "of" | "delete" | "void" | "throw" | "else" | "do" | "await" | "yield") => {
                    let (mut i, mut class) = (at + 1, false);
                    while i < self.c.len() && self.c[i] != '\n' {
                        match self.c[i] {
                            '\\' => i += 1,
                            '[' => class = true,
                            ']' => class = false,
                            '/' if !class => return Some(End::At(i + 1)),
                            _ => {}
                        }
                        i += 1;
                    }
                    None
                }
                _ => None,
            },
            Lang::Python => match ch {
                '\'' | '"' => {
                    let three = ch.to_string().repeat(3);
                    if self.is(at, &three) { end(self.closing(at + 3, &three, false)) } else { end(self.closing(at + 1, &ch.to_string(), true)) }
                }
                _ => None,
            },
            Lang::Rust => {
                if matches!(ch, 'r' | 'b' | 'c') && !stuck {
                    let mut i = at + usize::from(ch != 'r');
                    if self.c.get(i) == Some(&'r') {
                        i += 1;
                        let hashes = self.c[i..].iter().take_while(|c| **c == '#').count();
                        if self.c.get(i + hashes) == Some(&'"') {
                            let close = format!("\"{}", "#".repeat(hashes));
                            return end(self.find(i + hashes + 1, &close).map(|e| e + close.len()));
                        }
                    }
                    return None;
                }
                match ch {
                    '"' => end(self.closing(at + 1, "\"", false)),
                    // 'a' and '\n' are characters, 'a alone is a lifetime.
                    '\'' if self.c.get(at + 1) == Some(&'\\') => end(self.closing(at + 1, "'", true)),
                    '\'' if self.c.get(at + 2) == Some(&'\'') => Some(End::At(at + 3)),
                    _ => None,
                }
            }
            Lang::C => match ch {
                // R"name( … )name"
                'R' if self.is(at + 1, "\"") && !stuck => {
                    let open = self.find(at + 2, "(")?;
                    let close = format!("){}\"", self.c[at + 2..open].iter().collect::<String>());
                    end(self.find(open, &close).map(|e| e + close.chars().count()))
                }
                '"' => end(self.closing(at + 1, "\"", true)),
                // 1'000'000
                '\'' if stuck && self.c.get(at + 1).is_some_and(|c| c.is_ascii_hexdigit()) && self.c[at - 1].is_ascii_hexdigit() => Some(End::At(at + 1)),
                '\'' => end(self.closing(at + 1, "'", true)),
                _ => None,
            },
            Lang::Java | Lang::CSharp | Lang::Go => match ch {
                '`' if self.lang == Lang::Go => end(self.find(at + 1, "`").map(|e| e + 1)),
                '@' if self.lang == Lang::CSharp && (self.is(at + 1, "\"") || self.is(at + 1, "$\"")) => {
                    // A quote is written twice here, and nothing is escaped.
                    let mut i = self.find(at, "\"")? + 1;
                    loop {
                        i = match self.find(i, "\"") {
                            None => return end(None),
                            Some(q) if self.is(q, "\"\"") => q + 2,
                            Some(q) => return end(Some(q + 1)),
                        };
                    }
                }
                '"' if self.lang != Lang::Go && self.is(at, "\"\"\"") => {
                    let n = self.c[at..].iter().take_while(|c| **c == '"').count();
                    let close = "\"".repeat(n);
                    end(self.closing(at + n, &close, false))
                }
                '"' | '\'' => end(self.closing(at + 1, &ch.to_string(), true)),
                _ => None,
            },
        }
    }
}

fn read(code: &str, lang: Lang) -> Reading {
    let c: Vec<char> = code.chars().collect();
    let r = Reader { c: &c, lang };
    let mut plain = c.clone();
    let mut issues = Vec::new();
    // Brackets still open, with their line; '$' is the `${` of a template.
    let mut open: Vec<(char, usize)> = Vec::new();
    let (mut i, mut line, mut last, mut word) = (0, 1, None::<char>, String::new());
    let mut line_began = true;
    // An excerpt starts or stops in the middle of something: what is open there is no mistake.
    let excerpt = code.lines().any(|l| matches!(l.trim().trim_start_matches(['/', '#', '*', ' ']), "..." | "…" | "[...]")) || code.lines().find(|l| !l.trim().is_empty()).is_some_and(|l| l.starts_with([' ', '\t']));
    let mut broken = false;
    while i < c.len() {
        let ch = c[i];
        if ch == '\n' {
            line += 1;
            line_began = true;
            i += 1;
            continue;
        }
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        // Back in the template after `${ … }`
        let resumes = ch == '}' && open.last().is_some_and(|(o, _)| *o == '$');
        let found = if resumes {
            open.pop();
            Some(r.template(i + 1))
        } else {
            r.comment(i, line_began).or_else(|| r.text(i, last, &word))
        };
        line_began = false;
        if let Some(found) = found {
            let end = match found {
                End::At(end) => end.min(c.len()),
                End::Into(end) => {
                    open.push(('$', line));
                    end.min(c.len())
                }
                End::Never(what) => {
                    issues.push(issue(!excerpt, line, what));
                    broken = true;
                    break;
                }
            };
            // A comment leaves the last sign as it was; a string counts as a value.
            if !matches!((c[i], c.get(i + 1)), ('/', Some('/' | '*')) | ('#', _)) {
                last = Some('"');
                word.clear();
            }
            for k in i..end {
                if c[k] == '\n' {
                    line += 1;
                    line_began = true;
                } else {
                    plain[k] = ' ';
                }
            }
            i = end;
            continue;
        }
        if ch.is_alphanumeric() || ch == '_' {
            if !(i > 0 && (c[i - 1].is_alphanumeric() || c[i - 1] == '_')) {
                word.clear();
            }
            word.push(ch);
        } else {
            word.clear();
        }
        last = Some(ch);
        if matches!(ch, '(' | '[' | '{') {
            open.push((ch, line));
        } else if matches!(ch, ')' | ']' | '}') {
            let wanted = match ch {
                ')' => '(',
                ']' => '[',
                _ => '{',
            };
            match open.pop() {
                Some((o, _)) if o == wanted => {}
                // The first one is the mistake, what follows only its shadow.
                Some((o, at)) => {
                    issues.push(issue(!excerpt, line, format!("Mismatched closing `{ch}` (opened `{}` on line {at})", if o == '$' { '{' } else { o })));
                    broken = true;
                    break;
                }
                None => {
                    issues.push(issue(!excerpt, line, format!("Unexpected unmatched closing `{ch}`")));
                    broken = true;
                    break;
                }
            }
        }
        i += 1;
    }
    if let Some((o, at)) = open.last().filter(|_| !broken) {
        issues.push(issue(!excerpt, *at, format!("Unclosed delimiter `{}` opened on line {at}", if *o == '$' { '{' } else { *o })));
    }
    Reading { plain: plain.into_iter().collect(), issues }
}

/// Whether the loop on `line` uses its counter as the place in the same list, without asking first whether it is still in it.
fn reads_past_the_end(lines: &[&str], line: usize, list: &str, counter: Option<&str>) -> bool {
    let (list, counter) = (regex::escape(list), counter.map_or(r"[A-Za-z_]\w*".to_string(), regex::escape));
    let Ok(place) = Regex::new(&format!(r"(?:^|[^\w.]){list}\[\s*{counter}\s*\]")) else { return false };
    // `i < a.length`; the `i <= a.length` of the loop itself is none.
    let Ok(guard) = Regex::new(&format!(r"{counter}\s*(?:<|===?|!==?)\s*(?:{list}\.(?:length|len\(\)|size\(\))|len\({list}\))")) else { return false };
    let body = &lines[line..lines.len().min(line + 12)];
    body.iter().any(|l| place.is_match(l)) && !body.iter().any(|l| guard.is_match(l))
}

pub fn audit_code_snippet(code: &str, lang: &str) -> (bool, Vec<CodeAuditIssue>) {
    if lang.eq_ignore_ascii_case("json") {
        return match serde_json::from_str::<Value>(code) {
            Ok(_) => (true, Vec::new()),
            Err(e) => (false, vec![issue(true, e.line(), format!("JSON syntax error at column {}: {e}", e.column()))]),
        };
    }
    let Some(lang) = lang_of(lang) else { return (true, Vec::new()) };
    let Reading { plain, mut issues } = read(code, lang);
    // The text between the tags of JSX is no code: "Don't" opens nothing.
    if lang == Lang::Script && re!(r"</[A-Za-z][\w.]*>|</?>|<[A-Za-z][^<>]*/>").is_match(code) {
        issues.clear();
    }

    let lines: Vec<&str> = plain.lines().collect();
    for (idx, line) in lines.iter().enumerate() {
        let at = idx + 1;
        if let Some(c) = re!(r"for\s*\(\s*(?:\w+\s+)*([A-Za-z_$][\w$]*)\s*=\s*0\s*;\s*([A-Za-z_$][\w$]*)\s*<=\s*([A-Za-z_$][\w$]*)\.(?:length|len\(\)|size\(\))\s*;").captures(line) {
            if c[1] == c[2] && reads_past_the_end(&lines, idx, &c[3], Some(&c[1])) {
                issues.push(issue(true, at, "Off-by-one loop bound (`<= .length`) reads one element past the end of a list counted from 0. Use `<`."));
            }
        }
        if let Some(c) = re!(r"\.\.=\s*([A-Za-z_]\w*)\.len\(\)").captures(line) {
            if reads_past_the_end(&lines, idx, &c[1], None) {
                issues.push(issue(true, at, "Off-by-one inclusive range (`..=slice.len()`) includes the invalid out-of-bounds index `slice.len()` on a 0-indexed sequence and will panic. Use half-open `0..slice.len()`, `slice.iter()`, safe `slice.get(i)`, or `slice.last().copied()`."));
            }
        }
        if let Some(c) = re!(r"for\s+([A-Za-z_]\w*)\s+in\s+range\(\s*(?:0\s*,\s*)?len\(\s*([A-Za-z_]\w*)\s*\)\s*\+\s*1\s*\)").captures(line) {
            if reads_past_the_end(&lines, idx, &c[2], Some(&c[1])) {
                issues.push(issue(true, at, "Off-by-one loop bound (`range(len(...) + 1)`) reads one element past the end of a list counted from 0. Use `range(len(...))`."));
            }
        }
        // Energy in Wh over power in W is hours, whatever the name says.
        if re!(r"(?i)\b\w*(?:minutes?|minuti|seconds?|secondi|_mins?|_secs?)\s*(?::\s*\w+\s*)?=\s*\w*(?:wh|watt_hours)\s*/\s*\w*(?:_w|watts?|power\w*|load\w*)\s*(?:;|$)").is_match(line) {
            issues.push(issue(true, at, "Dimensional unit mismatch: dividing energy in `Wh` by power in `W` yields **hours** (`h`), not minutes or seconds (missing `* 60.0` or `* 3600.0` conversion factor)."));
        }
        if re!(r"(?i)\b\w*(?:joules?|_j)\s*(?::\s*\w+\s*)?=\s*\w*(?:_wh|watt_hours)\s*\*\s*60(?:\.0)?\s*(?:;|$)").is_match(line) {
            issues.push(issue(true, at, "Dimensional energy-scaling bug: `1 Wh = 3600 J` (`60 min * 60 s`), not `60 J`."));
        }
        // A mean of a list that may be empty.
        if let Some(c) = re!(r"return\s+[^;]*/\s*([A-Za-z_$][\w$]*)\.length\s*;").captures(line) {
            let list = &c[1];
            let asks = [format!("{list}.length === 0"), format!("{list}.length == 0"), format!("!{list}.length"), format!("{list}.length > 0"), format!("{list}.length ?")];
            if lang == Lang::Script && !asks.iter().any(|a| plain.contains(a.as_str())) {
                issues.push(issue(false, at, format!("Potential division by zero (`NaN`) when `{list}` is empty (`length === 0`).")));
            }
        }
    }
    (!issues.iter().any(|x| x.severity == "confirmed_error"), issues)
}

/// The code in a question, read once. Nothing is said about a language that is not known here.
pub fn run_code_tools_on_prompt(prompt: &str) -> Vec<OmniToolOutput> {
    let Some(caps) = re!(r"(?s)```([A-Za-z0-9_+#-]*)[^\n]*\n(.*?)```").captures(prompt) else { return Vec::new() };
    let code = caps[2].trim_end();
    let said = caps[1].trim();
    // JSON has its own tool.
    let lang = match if said.is_empty() { guessed(code) } else { Some(said) } {
        Some(lang) if lang_of(lang).is_some() => lang,
        _ => return Vec::new(),
    };
    let t0 = Instant::now();
    let (syntax_ok, issues) = audit_code_snippet(code, lang);
    let say = crate::omnibrain_tools::tongue(&prompt[..caps.get(0).map_or(0, |m| m.start())]);
    let lines = if issues.is_empty() {
        format!("- {}", say("Nessuna stringa o parentesi rimasta aperta, e nessuno degli errori sicuri di cicli e unità di misura.", "No string or bracket left open, and none of the sure mistakes of loops and units."))
    } else {
        issues.iter().map(|i| format!("- **{} {}{}:** {}", say("Riga", "Line"), i.line, if i.severity == "confirmed_error" { "" } else { say(" (da vedere)", " (to look at)") }, i.message)).collect::<Vec<_>>().join("\n")
    };
    vec![OmniToolOutput {
        tool: "code_syntax_checker".into(),
        title: say("Codice letto, non eseguito", "Code, read without running it").into(),
        ok: true,
        verified: true,
        duration_ms: t0.elapsed().as_secs_f64() * 1000.0,
        summary: format!("{lang}: {} issue(s) found", issues.len()),
        markdown_block: format!("**{} ({lang})**\n{lines}", say("Il codice, letto senza eseguirlo", "The code, read without running it")),
        structured: json!({"language": lang, "syntax_ok": syntax_ok, "issues": issues}),
    }]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(code: &str, lang: &str) -> Vec<String> {
        audit_code_snippet(code, lang).1.into_iter().map(|i| format!("{} {}: {}", i.severity, i.line, i.message)).collect()
    }

    /// Code that is right, with everything that looks like an open string and is not one.
    #[test]
    fn right_code_has_no_defects() {
        for (lang, code) in [
            ("python", "def media(v):\n    \"\"\"Fa la media.\n\n    Non usare con una lista vuota: non c'è media.\n    \"\"\"\n    return sum(v) / len(v)  # it's fine (really"),
            ("python", "s = '''it's\n(open'''\nt = r'\\d+\\'' + f\"{s['a']}\" + 'a\\\nb'\nprint(s, t)"),
            ("rust", "fn first<'a>(s: &'a str) -> Option<&'a str> {\n    let open = '(';\n    let quote = '\"';\n    let esc = '\\'';\n    let raw = r#\"it's \"raw\" ( { \"#;\n    /* one /* two */ still */\n    s.split(open).next().filter(|x| !x.contains(quote) && *x != raw && !x.contains(esc))\n}"),
            ("rust", "let s = \"two\nlines (\";"),
            ("js", "const re = /[\"'(]/g, other = s.replace(/\\/'/, '');\nconst t = `a ${list.map((x) => `<b>${x}</b>`).join(\"'\")} it's (`;\nconst half = a / b / 2; // don't"),
            ("ts", "type A = { a: 'x' | \"y\" };\nfunction f(x: number): number { return /'/.test(String(x)) ? 1 : 2; }"),
            ("tsx", "export function A() {\n  return <p className=\"x\">Don't worry (really</p>;\n}"),
            ("c", "#include <stdio.h>\n#error don't\nint main(void) { char c = '\"'; char d = '('; printf(\"it's (%d)\\n\", 1); return 0; } /* it's */"),
            ("cpp", "auto n = 1'000'000; auto s = R\"x(it's \" ( )x\"; int a[] = {1, 2};"),
            ("java", "String s = \"\"\"\n  it's \"here\" (\n  \"\"\";\nchar q = '\\'';"),
            ("csharp", "var p = @\"C:\\temp\\\"; var q = @\"say \"\"it's\"\" (\"; var r = $\"{p}\";"),
            ("go", "s := `it's (\nraw`\nr := '\\''\nfmt.Println(s, r)"),
            // loops one step longer on purpose
            ("js", "for (let i = 0; i <= a.length; i++) { dp[i] = i; }\nfor (let i = 0; i <= a.length; i++) if (i < a.length) use(a[i]);"),
            ("python", "for i in range(len(v) + 1):\n    p[i] = total(v[:i])"),
            ("rust", "for i in 0..=v.len() {\n    v2.insert(i, x);\n}"),
            ("python", "energy_j = energy_wh * 60 * 60\nminutes = battery_wh / load_w * 60\npercent = seconds * 100 / total\nmin_load = capacity_wh / hours"),
            // not languages of this file
            ("", "Errore: impossibile aprire l'archivio (codice 5"),
            ("bash", "echo \"two\nlines\" # don't"),
            ("html", "<p>Don't (</p>"),
            ("sql", "-- it's\nselect 'a'"),
            ("powershell", "Write-Host \"a`nb\""),
        ] {
            assert_eq!(said(code, lang), [] as [String; 0], "{lang}: {code}");
        }
    }

    #[test]
    fn wrong_code_has_the_first_mistake_and_its_line() {
        for (lang, code, wanted) in [
            ("js", "const a = 1;\nconsole.log('ciao);\nfoo(1);", "confirmed_error 2: String opened and never closed"),
            ("js", "function f() {\n  return (1 + 2;\n}", "confirmed_error 3: Mismatched closing `}` (opened `(` on line 2)"),
            ("python", "def f(x:\n    return x", "confirmed_error 1: Unclosed delimiter `(` opened on line 1"),
            ("python", "x = \"\"\"mai\nchiusa", "confirmed_error 1: String opened and never closed"),
            ("rust", "fn main() { println!(\"a\")); }", "confirmed_error 1: Mismatched closing `)` (opened `{` on line 1)"),
            ("c", "int main() { return 0; }\n}", "confirmed_error 2: Unexpected unmatched closing `}`"),
            ("java", "/* mai chiuso\nint a;", "confirmed_error 1: Comment opened with `/*` and never closed"),
            ("js", "const t = `a ${b(}`;", "confirmed_error 1: Mismatched closing `}` (opened `(` on line 1)"),
            // a piece of something longer
            ("js", "function f() {\n  // ...\n  if (x) {", "advisory 3: Unclosed delimiter `{` opened on line 3"),
            ("python", "joules = energy_wh * 60", "confirmed_error 1: Dimensional energy-scaling bug: `1 Wh = 3600 J` (`60 min * 60 s`), not `60 J`."),
            ("python", "for i in range(len(v) + 1):\n    print(v[i])", "confirmed_error 1: Off-by-one loop bound (`range(len(...) + 1)`) reads one element past the end of a list counted from 0. Use `range(len(...))`."),
        ] {
            assert_eq!(said(code, lang), [wanted], "{lang}: {code}");
        }
    }

    #[test]
    fn only_code_that_is_known_is_read() {
        let tools = |p: &str| run_code_tools_on_prompt(p).into_iter().map(|t| t.summary).collect::<Vec<_>>();
        assert_eq!(tools("Che errore è?\n```\nErrore: impossibile aprire l'archivio\n```"), [] as [&str; 0]);
        assert_eq!(tools("Formatta questo:\n```python\ndef f():\n    return 1\n```"), ["python: 0 issue(s) found"]);
        assert_eq!(tools("Cosa fa?\n```\ndef f():\n    return 'a\n```"), ["python: 1 issue(s) found"]);
        assert_eq!(tools("Cosa fa?\n```json\n{\"a\": 1}\n```"), [] as [&str; 0]);
        assert_eq!(tools("```yaml\na: it's\n```"), [] as [&str; 0]);
    }

    /// Any text at all is read to its end, and says nothing it should not.
    #[test]
    fn texts_made_by_chance() {
        let signs: Vec<char> = "ab1 \n\\'\"`$/*{}()[]#r@R<>=;é🙂".chars().collect();
        let mut seed = 7u64;
        let mut next = |n: usize| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as usize % n
        };
        for _ in 0..4000 {
            let code: String = (0..next(60)).map(|_| signs[next(signs.len())]).collect();
            for lang in ["js", "python", "rust", "cpp", "java", "cs", "go"] {
                let read = read(&code, lang_of(lang).unwrap());
                assert_eq!(read.plain.chars().count(), code.chars().count());
                assert_eq!(read.plain.lines().count(), code.lines().count());
                assert!(read.issues.len() <= 1);
            }
        }
    }
}
