//! AI check: what in a text, a piece of code or a picture is known to come from machines more often than from people,
//! and what is known to come from people. It shows signs and how often it is wrong; it never proves who made something.

pub mod code;
pub mod file;
pub mod mark;
pub mod picture;
pub mod text;
pub mod words;

use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Result_ {
    /// A seal that was checked says it.
    Verified,
    Ai,
    People,
    Unsure,
}
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Weight {
    Light,
    Medium,
    Strong,
    Proof,
}
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Toward {
    Ai,
    People,
    Nobody,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Sign {
    pub toward: Toward,
    pub weight: Weight,
    pub title: String,
    pub detail: String,
    /// The words themselves, where there are any.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<String>,
}
/// How often this very check was right, on texts, code or pictures whose author is known.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Measured {
    /// What it was measured on, in words.
    pub on: String,
    pub people: u32,
    /// Of a thousand things by people, how many were taken for those of a machine.
    pub wrong: f32,
    pub models: u32,
    /// Of a hundred things by machines, how many were found.
    pub found: f32,
    /// Of a hundred things by machines, how many were taken for those of people.
    pub missed: f32,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Part {
    pub text: String,
    pub result: Result_,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Verdict {
    /// `text`, `code`, `picture`.
    pub what: &'static str,
    pub name: String,
    pub result: Result_,
    /// One sentence that says what was found, and nothing more.
    pub says: String,
    pub signs: Vec<Sign>,
    pub parts: Vec<Part>,
    /// The language of the text or of the code.
    pub language: Option<String>,
    pub size: usize,
    pub measured: Option<Measured>,
    pub limits: Vec<String>,
}

/// 25983 as people write it: 25,983.
pub fn thousands(n: u32) -> String {
    let s = n.to_string();
    let mut o = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            o.push(',');
        }
        o.push(c);
    }
    o
}

/// What is said when the signs are not enough, by where they point.
fn unclear(signs: &[Sign], what: &str) -> String {
    let has = |t: Toward| signs.iter().any(|s| s.toward == t);
    match (has(Toward::Ai), has(Toward::People)) {
        (true, true) => format!("There are signs in both directions. That is the honest answer for most {what}."),
        (true, false) => "Some things here are more usual for models, but not enough of them to say so.".into(),
        (false, true) => "Some things here are more usual for people, but not enough of them to say so.".into(),
        (false, false) => format!("No clear sign in either direction. That is the honest answer for most {what}."),
    }
}

pub fn sign(toward: Toward, weight: Weight, title: &str, detail: impl Into<String>, examples: Vec<String>) -> Sign {
    Sign {
        toward,
        weight,
        title: title.into(),
        detail: detail.into(),
        examples,
    }
}
