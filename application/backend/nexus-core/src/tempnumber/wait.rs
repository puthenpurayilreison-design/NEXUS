//! Waiting for one message among those for everybody else. A public number gets dozens an hour, so the person says whose code it is
//! ("Discord"). The number is read every twenty seconds for ten minutes; what does not name it is counted and left alone.
use super::{PublicSmsMessage, TempNumberManager, sources::normalize_e164};
use crate::error::{NexusError, NexusResult};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::Duration;

const MOST_MS: i64 = 10 * 60_000;
fn every() -> Duration {
    #[cfg(debug_assertions)]
    if std::env::var_os("NEXUS_SMS_TEST").is_some() {
        return Duration::from_millis(1500);
    }
    Duration::from_secs(20)
}

#[derive(Default)]
pub struct Waiting {
    turn: u64,
    on: bool,
    e164: String,
    word: String,
    until: i64,
    looked: Option<i64>,
    /// On the page before, so it belongs to somebody else, unless it came in the last two minutes: a code is often asked for first.
    before: HashSet<String>,
    /// Looked at in this turn already, or said to be somebody else's.
    judged: HashSet<String>,
    refused: HashSet<String>,
    others: usize,
    found: Option<Value>,
    error: Option<String>,
}
impl Waiting {
    fn say(&self) -> Value {
        json!({ "on": self.on, "e164": self.e164, "word": self.word, "until_ms": self.until, "looked_ms": self.looked, "others": self.others, "found": self.found, "error": self.error })
    }
}

/// Whether a message speaks of the site it is waited for from.
fn fits(word: &str, m: &PublicSmsMessage) -> bool {
    let flat = |t: &str| crate::study::words::fold(t).chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect::<String>();
    let word = flat(word).split_whitespace().collect::<Vec<_>>().join(" ");
    if word.is_empty() {
        return true;
    }
    let all = format!(" {} {} ", flat(&m.sender), flat(&m.body));
    // "X" is a letter in every message: short names only count as a word of their own.
    let there = |w: &str| if w.chars().count() < 3 { all.contains(&format!(" {w} ")) } else { all.contains(w) || all.replace(' ', "").contains(&w.replace(' ', "")) };
    there(&word) || matches!(word.as_str(), "x" | "twitter") && (there("twitter") || there("x")) || word == "facebook" && there("fb") || word == "whatsapp" && there("wa")
}

impl TempNumberManager {
    fn waiting<T>(&self, f: impl FnOnce(&mut Waiting) -> T) -> T {
        f(&mut self.waits.lock().unwrap_or_else(|p| p.into_inner()))
    }
    pub fn wait_state(&self) -> Value {
        self.waiting(|w| w.say())
    }
    pub fn wait_stop(&self) -> Value {
        self.waiting(|w| {
            *w = Waiting { turn: w.turn + 1, ..Default::default() };
            w.say()
        })
    }
    pub fn wait_start(&self, e164: &str, word: &str) -> NexusResult<Value> {
        let e164 = normalize_e164(e164).ok_or_else(|| NexusError::Validation("Choose a number first.".into()))?;
        let before: HashSet<String> = self.load_cached_messages(&e164)?.into_iter().map(|m| m.id).collect();
        let now = chrono::Utc::now().timestamp_millis();
        let (turn, state) = self.waiting(|w| {
            // Looking again after a found one: that one was not it.
            let not_mine = w.found.as_ref().filter(|_| w.e164 == e164).and_then(|f| f["id"].as_str()).map(str::to_owned);
            let mut judged = if w.e164 == e164 { std::mem::take(&mut w.refused) } else { HashSet::new() };
            judged.extend(not_mine);
            *w = Waiting { turn: w.turn + 1, on: true, e164: e164.clone(), word: word.trim().chars().take(40).collect(), until: now + MOST_MS, before, refused: judged.clone(), judged, ..Default::default() };
            (w.turn, w.say())
        });
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                let got = me.fetch_messages(&e164, None, true).await;
                let now = chrono::Utc::now().timestamp_millis();
                let fresh = me.load_cached_messages(&e164).unwrap_or_default();
                let news = me.waiting(|w| {
                    if w.turn != turn || !w.on {
                        return None;
                    }
                    w.looked = Some(now);
                    w.error = got.err().map(|e| e.said());
                    for m in fresh {
                        let young = m.received_at_approx.as_deref().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).is_some_and(|t| t.timestamp_millis() >= w.until - MOST_MS - 120_000);
                        if (w.before.contains(&m.id) && !young) || !w.judged.insert(m.id.clone()) {
                            continue;
                        }
                        if w.found.is_none() && fits(&w.word, &m) && !(m.otp_candidates.is_empty() && m.links.is_empty()) {
                            w.found = Some(json!({ "id": m.id, "code": m.otp_candidates.first().map(|c| &c.code), "sender": m.sender, "body": m.body }));
                        } else if !w.before.contains(&m.id) {
                            w.others += 1;
                        }
                    }
                    w.on = w.found.is_none() && now < w.until;
                    Some(w.say())
                });
                let Some(state) = news else { return };
                let on = state["on"] == true;
                me.emit(if state["found"].is_null() { if on { "wait_looked" } else { "wait_over" } } else { "code_for_you" }, state);
                if !on {
                    return;
                }
                tokio::time::sleep(every()).await;
                // Stopped meanwhile: the site is not asked once more for nothing.
                if me.waiting(|w| w.turn != turn || !w.on) {
                    return;
                }
            }
        });
        Ok(state)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_is_for_who_it_names() {
        let m = |sender: &str, body: &str| PublicSmsMessage { id: String::new(), source_id: String::new(), e164: String::new(), sender: sender.into(), body: body.into(), received_rel: None, received_at_approx: None, fetched_at: String::new(), otp_candidates: vec![], links: vec![] };
        assert!(fits("Discord", &m("+1 202", "Your Discord security code is 482913")));
        assert!(fits("discord", &m("DISCORD", "482913 is your code")));
        assert!(!fits("Discord", &m("Telegram", "Telegram code 48291")));
        assert!(fits("Tik Tok", &m("", "[TikTok] 4829 is your verification code")));
        assert!(fits("perché no", &m("", "Perche' no? 1234")));
        assert!(fits("X", &m("", "Your X confirmation code is 48291")) && !fits("X", &m("", "Text HELP for more")));
        assert!(fits("", &m("", "anything 1234")));
    }
}
