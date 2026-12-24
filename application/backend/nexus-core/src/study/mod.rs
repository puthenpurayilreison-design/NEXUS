//! NEXUS AI › Study: notes, a PDF or a photo become questions, asked one at a time. "Non so" gives the answer in simple
//! words, and a question comes back on the day it would begin to be forgotten (memory.rs). With an AI the questions are
//! better; without one there are still questions (plain.rs), and answers are compared by their words (words.rs).

mod ask;
mod memory;
mod plain;
pub(crate) mod words;

pub use words::fold;

use crate::ai::AiRuntimeConfig;
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::humanizer::Target;
use chrono::{Duration as Days, NaiveDate};
use memory::Memory;
use plain::Made;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// About sixty pages in one set.
const MOST_NOTES: usize = 120_000;
const MOST_CARDS: usize = 400;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}
fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}
fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}
fn day(s: Option<String>) -> Option<NaiveDate> {
    s.and_then(|s| s.parse().ok())
}

#[derive(Debug, Clone, Serialize)]
pub struct Card {
    pub id: String,
    pub set_id: String,
    pub kind: String,
    pub question: String,
    pub answer: String,
    pub simple: String,
    pub quote: String,
    pub due: Option<NaiveDate>,
    pub last: Option<NaiveDate>,
    pub times: i64,
    pub slips: i64,
    /// The last answer: 1 not known to 4 at once.
    pub grade: Option<i64>,
    /// The chance that it is known today.
    pub known: f64,
    #[serde(skip)]
    memory: Option<Memory>,
}
const CARD: &str = "id, set_id, kind, question, answer, simple, quote, due, last, times, slips, grade, lasts, hard";
fn card(r: &Row<'_>) -> rusqlite::Result<Card> {
    let memory = match (r.get::<_, Option<f64>>(12)?, r.get::<_, Option<f64>>(13)?) {
        (Some(lasts), Some(hard)) => Some(Memory { lasts, hard }),
        _ => None,
    };
    let last = day(r.get(8)?);
    let grade: Option<i64> = r.get(11)?;
    let since = last.map_or(0, |l| (today() - l).num_days()) as f64;
    Ok(Card {
        id: r.get(0)?,
        set_id: r.get(1)?,
        kind: r.get(2)?,
        question: r.get(3)?,
        answer: r.get(4)?,
        simple: r.get(5)?,
        quote: r.get(6)?,
        due: day(r.get(7)?),
        last,
        times: r.get(9)?,
        slips: r.get(10)?,
        grade,
        known: memory.map_or(0.0, |m| if grade == Some(1) { 0.0 } else { m.known(since) }),
        memory,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct Set {
    pub id: String,
    pub title: String,
    pub subject: String,
    pub lang: String,
    pub topic: bool,
    pub exam: Option<NaiveDate>,
    /// making, ready, stopped
    pub state: String,
    pub said: Option<String>,
    pub parts: i64,
    pub part: i64,
    pub made_at: String,
    pub touched_at: String,
    pub cards: usize,
    pub due: usize,
    pub fresh: usize,
    /// About how much of it is known today, 0 to 1.
    pub known: f64,
}
const SET: &str = "id, title, subject, lang, topic, exam, state, said, parts, part, made_at, touched_at";
fn set(r: &Row<'_>) -> rusqlite::Result<Set> {
    Ok(Set {
        id: r.get(0)?,
        title: r.get(1)?,
        subject: r.get(2)?,
        lang: r.get(3)?,
        topic: r.get::<_, i64>(4)? != 0,
        exam: day(r.get(5)?),
        state: r.get(6)?,
        said: r.get(7)?,
        parts: r.get(8)?,
        part: r.get(9)?,
        made_at: r.get(10)?,
        touched_at: r.get(11)?,
        cards: 0,
        due: 0,
        fresh: 0,
        known: 0.0,
    })
}

/// How many new questions a day: twelve, or as many as it takes to see all of them twice before the test.
fn new_a_day(fresh_this_morning: usize, exam: Option<NaiveDate>, today: NaiveDate) -> usize {
    match exam.map(|e| (e - today).num_days()).filter(|d| *d > 0) {
        Some(d) => fresh_this_morning.div_ceil((d - 1).max(1) as usize).max(5),
        None => 12,
    }
}

/// The day a question comes back. Before a test it comes at least once more.
fn comes_back(m: &Memory, grade: u8, exam: Option<NaiveDate>, today: NaiveDate) -> NaiveDate {
    if grade == 1 {
        return today;
    }
    let left = exam.map(|e| (e - today).num_days()).filter(|d| *d > 0);
    let mut wait = m.wait(if left.is_some_and(|l| l <= 14) { 0.95 } else { 0.9 });
    if let Some(l) = left {
        wait = wait.min((l - 1).max(1));
    }
    today + Days::days(wait)
}

/// The notes in pieces a model can keep in mind, cut where a paragraph ends.
fn pieces(text: &str, most: usize) -> Vec<String> {
    let (mut out, mut now) = (Vec::new(), String::new());
    let mut add = |piece: &str, out: &mut Vec<String>| {
        if !now.is_empty() && now.chars().count() + piece.chars().count() > most {
            out.push(std::mem::take(&mut now));
        }
        now.push_str(piece);
        now.push('\n');
        if piece.is_empty() && now.trim().is_empty() {
            now.clear();
        }
    };
    for line in text.lines() {
        if line.chars().count() <= most {
            add(line, &mut out);
            continue;
        }
        let t = crate::inspect::ai::words::tokens(line);
        for s in crate::inspect::ai::words::sentences(&t) {
            let s: Vec<char> = line[t[s.start].at.start..t[s.end - 1].at.end].chars().collect();
            for c in s.chunks(most) {
                add(&c.iter().collect::<String>(), &mut out);
            }
        }
    }
    if !now.trim().is_empty() {
        out.push(now);
    }
    out.retain(|p| words::keys(p).len() >= 4);
    out
}
/// How many letters of notes make one question.
fn per_card(many: &str) -> usize {
    match many {
        "few" => 900,
        "many" => 260,
        _ => 480,
    }
}
fn topic_cards(many: &str) -> usize {
    match many {
        "few" => 8,
        "many" => 32,
        _ => 16,
    }
}

type Jobs = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;
#[derive(Clone)]
pub struct Study {
    db: Database,
    jobs: Jobs,
}

impl Study {
    pub fn new(db: Database) -> NexusResult<Self> {
        db.with_conn(|c| {
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS study_sets(id TEXT PRIMARY KEY, title TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT 'it', topic INTEGER NOT NULL DEFAULT 0,
                    exam TEXT, state TEXT NOT NULL DEFAULT 'ready', said TEXT, parts INTEGER NOT NULL DEFAULT 0, part INTEGER NOT NULL DEFAULT 0, made_at TEXT NOT NULL, touched_at TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '', many TEXT NOT NULL DEFAULT 'normal', lost INTEGER NOT NULL DEFAULT 0);
                 CREATE TABLE IF NOT EXISTS study_cards(id TEXT PRIMARY KEY, set_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, simple TEXT NOT NULL DEFAULT '',
                    quote TEXT NOT NULL DEFAULT '', due TEXT, last TEXT, times INTEGER NOT NULL DEFAULT 0, slips INTEGER NOT NULL DEFAULT 0, grade INTEGER, lasts REAL, hard REAL);
                 CREATE INDEX IF NOT EXISTS study_cards_set ON study_cards(set_id, seq);
                 CREATE TABLE IF NOT EXISTS study_log(id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL, set_id TEXT NOT NULL, day TEXT NOT NULL, grade INTEGER NOT NULL, before_json TEXT NOT NULL);
                 CREATE INDEX IF NOT EXISTS study_log_day ON study_log(day);",
            )?;
            // NEXUS was closed while it made questions: what is there stays, and it can go on.
            c.execute("UPDATE study_sets SET state='stopped', said='NEXUS was closed in the middle of it.' WHERE state='making'", [])?;
            Ok(())
        })?;
        Ok(Self { db, jobs: Jobs::default() })
    }

    /* ------------------------------------------------------------ reading */

    fn cards(c: &Connection, set: Option<&str>) -> NexusResult<Vec<Card>> {
        let mut q = c.prepare(&format!("SELECT {CARD} FROM study_cards WHERE ?1 IS NULL OR set_id=?1 ORDER BY set_id, seq"))?;
        let list = q.query_map(params![set], card)?.collect::<Result<Vec<_>, _>>()?;
        Ok(list)
    }
    fn count(s: &mut Set, cards: &[Card]) {
        let day = today();
        let mine: Vec<&Card> = cards.iter().filter(|c| c.set_id == s.id).collect();
        s.cards = mine.len();
        s.due = mine.iter().filter(|c| c.due.is_some_and(|d| d <= day)).count();
        s.fresh = mine.iter().filter(|c| c.memory.is_none()).count();
        s.known = if mine.is_empty() { 0.0 } else { mine.iter().map(|c| c.known).sum::<f64>() / mine.len() as f64 };
    }
    pub fn sets(&self) -> NexusResult<Vec<Set>> {
        self.db.with_conn(|c| {
            let cards = Self::cards(c, None)?;
            let mut q = c.prepare(&format!("SELECT {SET} FROM study_sets ORDER BY touched_at DESC"))?;
            let mut list = q.query_map([], set)?.collect::<Result<Vec<_>, _>>()?;
            list.iter_mut().for_each(|s| Self::count(s, &cards));
            Ok(list)
        })
    }
    fn set(&self, id: &str) -> NexusResult<Set> {
        self.db.with_conn(|c| {
            let mut s = c.query_row(&format!("SELECT {SET} FROM study_sets WHERE id=?1"), [id], set).optional()?.ok_or_else(|| NexusError::NotFound("These questions are not there any more.".into()))?;
            let cards = Self::cards(c, Some(id))?;
            Self::count(&mut s, &cards);
            Ok(s)
        })
    }
    fn card(&self, id: &str) -> NexusResult<Card> {
        self.db.with_conn(|c| Ok(c.query_row(&format!("SELECT {CARD} FROM study_cards WHERE id=?1"), [id], card).optional()?.ok_or_else(|| NexusError::NotFound("This question is not there any more.".into()))?))
    }
    /// What waits today, and for how many days in a row something was answered.
    pub fn today(&self) -> NexusResult<Value> {
        let sets = self.sets()?;
        let (days, answered): (Vec<String>, i64) = self.db.with_conn(|c| {
            let mut q = c.prepare("SELECT DISTINCT day FROM study_log ORDER BY day DESC LIMIT 400")?;
            let d = q.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
            Ok((d, c.query_row("SELECT COUNT(DISTINCT card_id) FROM study_log WHERE day=?1", [today().to_string()], |r| r.get(0))?))
        })?;
        let day = today();
        let mut row = 0;
        // Today still can be done: a row is not broken before the day is over.
        let mut at = if days.first() == Some(&day.to_string()) { day } else { day - Days::days(1) };
        for d in &days {
            if *d == at.to_string() {
                row += 1;
                at -= Days::days(1);
            }
        }
        Ok(json!({ "due": sets.iter().map(|s| s.due).sum::<usize>(), "fresh": sets.iter().map(|s| s.fresh).sum::<usize>(), "sets": sets.len(), "answered": answered, "days": row, "tests": sets.iter().filter(|s| s.exam.is_some_and(|e| e >= day)).map(|s| json!({ "id": s.id, "title": s.title, "exam": s.exam, "known": s.known })).collect::<Vec<_>>() }))
    }

    /* ------------------------------------------------------------ making */

    fn put(c: &Connection, set: &str, list: &[Made]) -> NexusResult<usize> {
        let old: Vec<Vec<String>> = Self::cards(c, Some(set))?.iter().map(|c| words::keys(&c.question)).collect();
        let mut seen = old;
        let mut n = 0;
        for m in list {
            let k = words::keys(&m.question);
            // The same question in other words: nine of ten words in common.
            let twin = seen.iter().any(|s| {
                let both = k.iter().filter(|w| s.contains(w)).count();
                !k.is_empty() && both * 10 >= 9 * k.len().max(s.len())
            });
            if twin || seen.len() >= MOST_CARDS {
                continue;
            }
            c.execute(
                "INSERT INTO study_cards(id, set_id, seq, kind, question, answer, simple, quote) VALUES (?1, ?2, (SELECT COALESCE(MAX(seq), 0) + 1 FROM study_cards WHERE set_id=?2), ?3, ?4, ?5, ?6, ?7)",
                params![uuid::Uuid::new_v4().to_string(), set, m.kind, m.question, m.answer, m.simple, m.quote],
            )?;
            seen.push(k);
            n += 1;
        }
        Ok(n)
    }
    fn state(&self, id: &str, state: &str, said: Option<&str>) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute("UPDATE study_sets SET state=?2, said=?3 WHERE id=?1", params![id, state, said])?;
            Ok(())
        })
    }

    fn make(&self, a: &Value, cfg: AiRuntimeConfig, targets: Vec<Target>) -> NexusResult<Set> {
        let word = |k: &str| a[k].as_str().unwrap_or("").trim().to_string();
        let topic = word("topic");
        let mut text = word("text").replace("\r\n", "\n").replace('\0', "");
        let ready: Vec<Made> = serde_json::from_value(a["cards"].clone()).unwrap_or_default();
        let mut said = None;
        if text.chars().count() > MOST_NOTES {
            text = text.chars().take(MOST_NOTES).collect();
            said = Some("These notes are very long: only the first part was used. Make a second set for the rest.");
        }
        let about = topic.chars().count() >= 3;
        if !about && ready.is_empty() && words::keys(&text).len() < 8 {
            return Err(invalid("There is too little to ask questions about. Add more of your notes."));
        }
        let lang = match word("lang").as_str() {
            "" | "auto" => match crate::inspect::ai::words::language(if about { &topic } else { &text }) {
                "xx" => "it",
                l => l,
            }
            .to_string(),
            l => l.chars().take(2).collect(),
        };
        let id = uuid::Uuid::new_v4().to_string();
        let title = Some(word("title")).filter(|t| !t.is_empty()).unwrap_or_else(|| if about { topic.clone() } else { heading(&text) });
        let many = match word("many").as_str() {
            m @ ("few" | "many") => m.to_string(),
            _ => "normal".into(),
        };
        let notes = if about { topic.chars().take(600).collect() } else { text };
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO study_sets(id, title, subject, lang, topic, exam, state, said, made_at, touched_at, notes, many) VALUES (?1,?2,?3,?4,?5,?6,'ready',?7,?8,?8,?9,?10)",
                params![id, title.chars().take(120).collect::<String>(), word("subject").chars().take(60).collect::<String>(), lang, about, exam(a)?.map(|d| d.to_string()), said, now(), notes, many],
            )?;
            Self::put(c, &id, &ready)?;
            Ok(())
        })?;
        if ready.is_empty() {
            self.start(&id, cfg, targets)?;
        }
        self.set(&id)
    }

    /// Makes the questions of the parts that are still missing.
    fn start(&self, id: &str, cfg: AiRuntimeConfig, targets: Vec<Target>) -> NexusResult<()> {
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
            if jobs.contains_key(id) {
                return Ok(());
            }
            jobs.insert(id.to_string(), stop.clone());
        }
        self.state(id, "making", None)?;
        let (me, id) = (self.clone(), id.to_string());
        tokio::spawn(async move {
            let end = me.run(&id, &cfg, &targets, &stop).await;
            let (state, said) = match &end {
                Ok(s) => ("ready", s.clone()),
                Err(NexusError::Cancelled) => ("stopped", None),
                Err(e) => ("stopped", Some(e.said())),
            };
            let _ = me.state(&id, state, said.as_deref());
            me.jobs.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            if let Ok(s) = me.set(&id).map_err(|_| ())
                && state == "ready"
                && s.cards > 0
            {
                let _ = me.db.push_notification("success", "ai", "The questions are ready", &format!("{}: {} questions.", s.title, s.cards));
            }
        });
        Ok(())
    }

    async fn run(&self, id: &str, cfg: &AiRuntimeConfig, targets: &[Target], stop: &AtomicBool) -> NexusResult<Option<String>> {
        let s = self.set(id)?;
        let (notes, many, mut lost): (String, String, i64) = self.db.with_conn(|c| Ok(c.query_row("SELECT notes, many, lost FROM study_sets WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?))?;
        // A model on this computer keeps less in mind and writes slower.
        let small = targets.iter().all(|t| matches!(t, Target::Local));
        let (parts, secs) = if s.topic { (vec![String::new(); topic_cards(&many).div_ceil(8)], 240) } else { (pieces(&notes, if small { 2200 } else { 3600 }), if small { 420 } else { 150 }) };
        self.db.with_conn(|c| Ok(c.execute("UPDATE study_sets SET parts=?2 WHERE id=?1", params![id, parts.len() as i64])?))?;
        let system = ask::maker(&s.lang, s.topic);
        for (i, p) in parts.iter().enumerate().skip(s.part.max(0) as usize) {
            if stop.load(Ordering::Relaxed) {
                return Err(NexusError::Cancelled);
            }
            let want = if s.topic { 8 } else { (p.chars().count() as f64 / per_card(&many) as f64).round().clamp(1.0, if small { 6.0 } else { 12.0 }) as usize };
            let user = if s.topic {
                let had: Vec<String> = self.db.with_conn(|c| Self::cards(c, Some(id)))?.iter().rev().take(40).map(|c| c.question.clone()).collect();
                format!("Make {want} questions about this subject: {notes}{}", if had.is_empty() { String::new() } else { format!("\nThese are already there, ask about other things:\n- {}", had.join("\n- ")) })
            } else {
                format!("Make {want} questions.\n\nNOTES:\n\"\"\"\n{}\n\"\"\"", p.trim())
            };
            let asked = ask::first(cfg, targets, &system, &user, 0.3, 400 + 260 * want as u32, secs);
            // Stop answers at once, also while a model is writing.
            let watch = async {
                while !stop.load(Ordering::Relaxed) {
                    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                }
            };
            let got = tokio::select! {
                r = asked => r,
                () = watch => return Err(NexusError::Cancelled),
            };
            match got {
                Ok(v) => {
                    let (list, gone) = ask::keep(&v, (!s.topic).then_some(notes.as_str()));
                    lost += gone as i64;
                    self.db.with_conn(|c| {
                        Self::put(c, id, &list)?;
                        c.execute("UPDATE study_sets SET part=?2, lost=?3 WHERE id=?1", params![id, i as i64 + 1, lost])?;
                        Ok(())
                    })?;
                }
                // Nothing yet: simple questions are better than none.
                Err(e) if i == 0 && !s.topic => {
                    let list = plain::make(&notes, &s.lang, (notes.chars().count() / per_card(&many)).clamp(4, 80));
                    if list.is_empty() {
                        return Err(invalid(format!("{} Without an AI, NEXUS finds questions only in definitions, lists and dates, and there are none here.", e.said())));
                    }
                    self.db.with_conn(|c| {
                        Self::put(c, id, &list)?;
                        Ok(c.execute("UPDATE study_sets SET part=parts WHERE id=?1", [id])?)
                    })?;
                    return Ok(Some(format!("{} So NEXUS made simple questions itself, from the definitions, lists and dates in your notes.", e.said())));
                }
                Err(e) => return Err(e),
            }
        }
        if self.set(id)?.cards == 0 {
            return Err(invalid("The AI found nothing to ask that is really in your notes. Try another one, or add questions yourself."));
        }
        Ok(match lost {
            0 => None,
            1 => Some("One question was left out: its answer is not in your notes.".into()),
            n => Some(format!("{n} questions were left out: their answers are not in your notes.")),
        })
    }

    /// For the island and the list of what is going on: title, share, id.
    pub fn making(&self) -> Vec<(String, String, f64, String)> {
        let ids: Vec<String> = self.jobs.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
        ids.iter().filter_map(|id| self.set(id).ok()).map(|s| (s.id, s.title, s.part as f64 / s.parts.max(1) as f64, s.made_at)).collect()
    }

    /* ------------------------------------------------------------ asking */

    fn session(&self, id: Option<&str>, kind: &str) -> NexusResult<Vec<Card>> {
        use rand::seq::SliceRandom;
        let day = today();
        let sets = self.sets()?;
        let mut cards: Vec<Card> = self.db.with_conn(|c| Self::cards(c, id))?;
        let mut rng = rand::rng();
        match kind {
            "all" => cards.shuffle(&mut rng),
            "hard" => {
                cards.retain(|c| c.memory.is_some() && (c.grade.is_some_and(|g| g <= 2) || c.slips > 0));
                cards.sort_by(|a, b| a.known.total_cmp(&b.known));
            }
            _ => {
                let first: HashMap<String, usize> = self.db.with_conn(|c| {
                    let mut q = c.prepare("SELECT set_id, COUNT(DISTINCT card_id) FROM study_log WHERE day=?1 AND before_json LIKE '%\"times\":0%' GROUP BY set_id")?;
                    let m = q.query_map([day.to_string()], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as usize)))?.collect::<Result<_, _>>()?;
                    Ok(m)
                })?;
                let mut due: Vec<Card> = cards.iter().filter(|c| c.due.is_some_and(|d| d <= day)).cloned().collect();
                due.sort_by(|a, b| a.known.total_cmp(&b.known));
                let mut fresh: Vec<Card> = vec![];
                for s in &sets {
                    let had = first.get(&s.id).copied().unwrap_or(0);
                    let room = new_a_day(s.fresh + had, s.exam, day).saturating_sub(had);
                    fresh.extend(cards.iter().filter(|c| c.set_id == s.id && c.memory.is_none()).take(room).cloned());
                }
                // A new one after every three known ones: easier than all the new ones in a row.
                let (mut out, mut f) = (vec![], fresh.into_iter());
                for (i, c) in due.into_iter().enumerate() {
                    out.push(c);
                    if i % 3 == 2 {
                        out.extend(f.next());
                    }
                }
                out.extend(f);
                cards = out;
            }
        }
        Ok(cards)
    }

    async fn judge(&self, id: &str, answer: &str, cfg: &AiRuntimeConfig, targets: &[Target]) -> NexusResult<Value> {
        let c = self.card(id)?;
        let answer: String = answer.trim().chars().take(4000).collect();
        if words::gives_up(&answer) {
            return Ok(json!({ "verdict": "unknown", "say": "", "missing": [], "by": "you" }));
        }
        let w = words::weigh(&c.question, &c.answer, &answer);
        // Every word of it is there: nobody has to be asked.
        if w.verdict == "right" && (w.share >= 0.999 || c.kind == "gap") {
            return Ok(json!({ "verdict": "right", "say": "", "missing": [], "by": "words" }));
        }
        let lang = self.set(&c.set_id)?.lang;
        let user = format!("QUESTION: {}\nRIGHT ANSWER: {}\n{}ANSWER OF THE STUDENT:\n\"\"\"\n{answer}\n\"\"\"", c.question, c.answer, if c.quote.is_empty() { String::new() } else { format!("FROM THE NOTES: {}\n", c.quote) });
        let v = ask::first(cfg, targets, &ask::judge(&lang), &user, 0.0, 400, 45).await;
        let own = |note: Option<String>| json!({ "verdict": w.verdict, "say": "", "missing": if w.verdict == "right" { vec![] } else { w.missing.clone() }, "by": "words", "note": note });
        Ok(match v {
            Ok(v) => match v["verdict"].as_str().map(|s| s.trim().to_ascii_lowercase()).as_deref() {
                Some(k @ ("right" | "partly" | "wrong")) => json!({ "verdict": k, "say": v["say"].as_str().unwrap_or("").chars().take(600).collect::<String>(), "missing": [], "by": "ai" }),
                _ => own(None),
            },
            Err(e) => own(Some(e.said())),
        })
    }

    fn grade(&self, id: &str, grade: u8) -> NexusResult<Value> {
        let c = self.card(id)?;
        let exam = self.set(&c.set_id)?.exam;
        let (day, grade) = (today(), grade.clamp(1, 4));
        let m = memory::after(c.memory, grade, c.last.map_or(0, |l| (day - l).num_days()));
        let due = comes_back(&m, grade, exam, day);
        let before = json!({ "lasts": c.memory.map(|m| m.lasts), "hard": c.memory.map(|m| m.hard), "due": c.due, "last": c.last, "times": c.times, "slips": c.slips, "grade": c.grade });
        let log = self.db.with_conn(|k| {
            k.execute(
                "UPDATE study_cards SET lasts=?2, hard=?3, due=?4, last=?5, times=times+1, slips=slips+?6, grade=?7 WHERE id=?1",
                params![id, m.lasts, m.hard, due.to_string(), day.to_string(), i64::from(grade == 1), grade],
            )?;
            k.execute("INSERT INTO study_log(card_id, set_id, day, grade, before_json) VALUES (?1,?2,?3,?4,?5)", params![id, c.set_id, day.to_string(), grade, before.to_string()])?;
            let log = k.last_insert_rowid();
            k.execute("UPDATE study_sets SET touched_at=?2 WHERE id=?1", params![c.set_id, now()])?;
            Ok(log)
        })?;
        Ok(json!({ "log": log, "due": due, "wait": (due - day).num_days(), "grade": grade }))
    }
    /// "I knew it": the last answer counts for something else, as if it had never counted for this.
    fn regrade(&self, log: i64, grade: u8) -> NexusResult<Value> {
        let id: String = self.db.with_conn(|k| {
            let (id, before): (String, String) = k.query_row("SELECT card_id, before_json FROM study_log WHERE id=?1 AND id=(SELECT MAX(id) FROM study_log l WHERE l.card_id=study_log.card_id)", [log], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.ok_or_else(|| invalid("This answer was already followed by another one."))?;
            let b: Value = serde_json::from_str(&before)?;
            k.execute(
                "UPDATE study_cards SET lasts=?2, hard=?3, due=?4, last=?5, times=?6, slips=?7, grade=?8 WHERE id=?1",
                params![id, b["lasts"].as_f64(), b["hard"].as_f64(), b["due"].as_str(), b["last"].as_str(), b["times"].as_i64(), b["slips"].as_i64(), b["grade"].as_i64()],
            )?;
            k.execute("DELETE FROM study_log WHERE id=?1", [log])?;
            Ok(id)
        })?;
        self.grade(&id, grade)
    }

    /* ------------------------------------------------------------ keeping */

    fn save(&self, id: &str, format: &str, dir: &Path) -> NexusResult<Value> {
        let s = self.set(id)?;
        let cards = self.db.with_conn(|c| Self::cards(c, Some(id)))?;
        std::fs::create_dir_all(dir)?;
        let to = crate::names::free(dir, &format!("{}.{format}", crate::names::safe(&s.title, 80).unwrap_or_else(|| "Questions".into())));
        let mut said = None;
        if format == "csv" {
            let mut w = csv::WriterBuilder::new().delimiter(b';').from_path(&to).map_err(|e| NexusError::Conversion(e.to_string()))?;
            for c in &cards {
                // The first two columns are what Anki and Quizlet read.
                w.write_record([&c.question, &c.answer, &c.simple]).map_err(|e| NexusError::Conversion(e.to_string()))?;
            }
            w.flush()?;
        } else {
            let mut t = format!("# {}\n\n", s.title);
            for (i, c) in cards.iter().enumerate() {
                t += &format!("**{}. {}**\n\n{}\n\n", i + 1, c.question, c.answer);
                if !c.simple.is_empty() && c.kind != "gap" {
                    t += &format!("> {}\n\n", c.simple);
                }
            }
            said = crate::pages::save(&s.title, &t, format, &to)?;
        }
        Ok(json!({ "path": to, "note": said }))
    }

    pub(crate) async fn handle(&self, cmd: &str, a: &Value, cfg: AiRuntimeConfig, targets: Vec<Target>, dir: PathBuf) -> NexusResult<Value> {
        let id = || a["id"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| invalid("Which one?"));
        let word = |k: &str, most: usize| a[k].as_str().unwrap_or("").trim().chars().take(most).collect::<String>();
        Ok(match cmd {
            "study_list" => json!({ "sets": self.sets()?, "today": self.today()? }),
            "study_today" => self.today()?,
            "study_open" => {
                let s = self.set(id()?)?;
                let cards = self.db.with_conn(|c| Self::cards(c, Some(&s.id)))?;
                let day = today();
                let ahead: Vec<usize> = (0..7).map(|d| cards.iter().filter(|c| c.due.is_some_and(|x| if d == 0 { x <= day } else { x == day + Days::days(d) })).count()).collect();
                json!({ "set": s, "cards": cards, "ahead": ahead })
            }
            "study_read" => {
                let (path, name) = (PathBuf::from(word("path", 4000)), word("name", 300));
                tokio::task::spawn_blocking(move || read(&path, &name)).await.map_err(|_| invalid("This file could not be read."))??
            }
            "study_make" => json!(self.make(a, cfg, targets)?),
            "study_more" => {
                self.start(id()?, cfg, targets)?;
                json!(self.set(id()?)?)
            }
            "study_stop" => {
                if let Some(j) = self.jobs.lock().unwrap_or_else(|e| e.into_inner()).get(id()?) {
                    j.store(true, Ordering::Relaxed);
                }
                json!(true)
            }
            "study_set" => {
                let title = word("title", 120);
                if title.is_empty() {
                    return Err(invalid("It needs a name."));
                }
                let day = exam(a)?;
                self.db.with_conn(|c| Ok(c.execute("UPDATE study_sets SET title=?2, subject=?3, exam=?4 WHERE id=?1", params![id()?, title, word("subject", 60), day.map(|d| d.to_string())])?))?;
                if let Some(e) = day {
                    // Nothing may wait until after the test.
                    self.db.with_conn(|c| Ok(c.execute("UPDATE study_cards SET due=MAX(?2, ?3) WHERE set_id=?1 AND due IS NOT NULL AND due>=?4 AND ?4>?5", params![id()?, (e - Days::days(1)).to_string(), today().to_string(), e.to_string(), today().to_string()])?))?;
                }
                json!(self.set(id()?)?)
            }
            "study_drop" => {
                if let Some(j) = self.jobs.lock().unwrap_or_else(|e| e.into_inner()).get(id()?) {
                    j.store(true, Ordering::Relaxed);
                }
                self.db.with_conn(|c| {
                    for q in ["DELETE FROM study_log WHERE set_id=?1", "DELETE FROM study_cards WHERE set_id=?1", "DELETE FROM study_sets WHERE id=?1"] {
                        c.execute(q, [id()?])?;
                    }
                    Ok(())
                })?;
                json!(true)
            }
            "study_card" => {
                let (q, an, simple) = (word("question", 400), word("answer", 1200), word("simple", 1500));
                if q.is_empty() || an.is_empty() {
                    return Err(invalid("Write a question and its answer."));
                }
                let card = match a["id"].as_str() {
                    Some(id) => {
                        self.db.with_conn(|c| Ok(c.execute("UPDATE study_cards SET question=?2, answer=?3, simple=?4 WHERE id=?1", params![id, q, an, simple])?))?;
                        id.to_string()
                    }
                    None => {
                        let set = self.set(a["set_id"].as_str().unwrap_or(""))?;
                        let new = uuid::Uuid::new_v4().to_string();
                        if set.cards >= MOST_CARDS {
                            return Err(invalid("This set is full. Make another one."));
                        }
                        self.db.with_conn(|c| {
                            Ok(c.execute("INSERT INTO study_cards(id, set_id, seq, kind, question, answer, simple) VALUES (?1, ?2, (SELECT COALESCE(MAX(seq), 0) + 1 FROM study_cards WHERE set_id=?2), 'own', ?3, ?4, ?5)", params![new, set.id, q, an, simple])?)
                        })?;
                        new
                    }
                };
                json!(self.card(&card)?)
            }
            "study_card_drop" => {
                self.db.with_conn(|c| {
                    c.execute("DELETE FROM study_log WHERE card_id=?1", [id()?])?;
                    Ok(c.execute("DELETE FROM study_cards WHERE id=?1", [id()?])?)
                })?;
                json!(true)
            }
            "study_session" => json!(self.session(a["id"].as_str(), a["kind"].as_str().unwrap_or("today"))?),
            "study_judge" => self.judge(id()?, a["answer"].as_str().unwrap_or(""), &cfg, &targets).await?,
            "study_grade" => self.grade(id()?, a["grade"].as_u64().unwrap_or(3) as u8)?,
            "study_regrade" => self.regrade(a["log"].as_i64().unwrap_or(0), a["grade"].as_u64().unwrap_or(3) as u8)?,
            "study_explain" => {
                let c = self.card(id()?)?;
                let lang = self.set(&c.set_id)?.lang;
                let v = ask::first(&cfg, &targets, &ask::explain(&lang), &format!("QUESTION: {}\nANSWER: {}\n{}", c.question, c.answer, if c.simple.is_empty() { String::new() } else { format!("THIS WAS NOT CLEAR ENOUGH: {}", c.simple) }), 0.4, 600, 90).await?;
                let simple = v["simple"].as_str().unwrap_or("").trim().chars().take(1500).collect::<String>();
                if simple.is_empty() {
                    return Err(invalid("The model did not explain it. Try again."));
                }
                self.db.with_conn(|k| Ok(k.execute("UPDATE study_cards SET simple=?2 WHERE id=?1", params![c.id, simple])?))?;
                json!({ "simple": simple })
            }
            "study_save" => {
                let (me, id, f) = (self.clone(), id()?.to_string(), word("format", 5));
                if !["pdf", "docx", "csv", "md"].contains(&f.as_str()) {
                    return Err(invalid("Save it as PDF, Word or a table."));
                }
                tokio::task::spawn_blocking(move || me.save(&id, &f, &dir)).await.map_err(|_| invalid("It was not saved."))??
            }
            _ => return Err(NexusError::Validation(format!("Unknown command: {cmd}"))),
        })
    }
}

/// The day of the test, if there is one: from today on.
fn exam(a: &Value) -> NexusResult<Option<NaiveDate>> {
    match a["exam"].as_str().filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => s.parse().map(Some).map_err(|_| invalid("This day does not exist.")),
    }
}
/// A name for notes without one: their first line, if it is short.
fn heading(text: &str) -> String {
    let first = text.lines().map(|l| l.trim().trim_start_matches('#').trim()).find(|l| !l.is_empty()).unwrap_or("");
    let mut out: String = first.split_whitespace().take(8).collect::<Vec<_>>().join(" ");
    if out.chars().count() > 60 {
        out = out.chars().take(57).collect::<String>() + "…";
    }
    if out.is_empty() { "My notes".into() } else { out.trim_end_matches([':', '.', ',']).to_string() }
}

/// The words of a file. A table with two columns is a list of questions somebody already made.
fn read(path: &Path, name: &str) -> NexusResult<Value> {
    use crate::inspect::{extract::file, kind};
    let k = kind::of(path, name)?;
    let t = file::take(path, &k, &mut |_| true).map_err(|e| match e {
        crate::inspect::look::Stop::Failed(m) => invalid(m),
        crate::inspect::look::Stop::Cancelled => NexusError::Cancelled,
    })?;
    let mut cards = vec![];
    if let Some(rows) = t.tables.first().map(|t| &t.rows).filter(|r| k.id == "csv" && !r.is_empty() && r.iter().filter(|r| r.len() >= 2 && !r[0].trim().is_empty() && !r[1].trim().is_empty()).count() * 10 >= r.len() * 8) {
        cards = rows.iter().filter(|r| r.len() >= 2 && !r[0].trim().is_empty() && !r[1].trim().is_empty()).take(MOST_CARDS).map(|r| Made { question: r[0].trim().into(), answer: r[1].trim().into(), simple: r.get(2).map(|s| s.trim().to_string()).unwrap_or_default(), quote: String::new(), kind: "own".into() }).collect();
    }
    let text = t.parts.iter().filter(|p| !matches!(p.name.as_str(), "Top of the pages" | "Bottom of the pages" | "Comments")).map(|p| p.text.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n");
    // A table of the notes that is not already in the words: `Term: what it is`.
    let mut text = text;
    if cards.is_empty() {
        for t in t.tables.iter().take(20) {
            let rows: Vec<String> = t.rows.iter().take(200).map(|r| r.iter().map(|c| c.trim()).filter(|c| !c.is_empty()).collect::<Vec<_>>()).filter(|r| !r.is_empty()).map(|r| if r.len() == 2 { r.join(": ") } else { r.join(" | ") }).collect();
            if t.rows.iter().flatten().filter(|c| c.trim().len() > 3).take(12).any(|c| !text.contains(c.trim())) {
                text = format!("{text}\n\n{}", rows.join("\n"));
            }
        }
    }
    let words = text.split_whitespace().count();
    // Pages without words are photographs of pages: the page of NEXUS reads them with its eyes.
    let scan = matches!(k.id, "pdf") && words < 8 * t.parts.len().max(1);
    Ok(json!({ "text": text, "words": words, "picture": t.notes.iter().any(|n| n == "picture"), "scan": scan, "cards": cards, "note": t.notes.iter().find(|n| *n != "picture") }))
}

#[cfg(test)]
mod tests;
