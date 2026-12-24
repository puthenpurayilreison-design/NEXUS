//! NX COUNT: countdowns to the dates the user chooses. A collection, not a calendar.
//!
//! The engine keeps them, checks them and says to which moment to count (`count/when.rs`); the
//! page only measures the distance from the clock. Reminders become notifications inside NEXUS
//! while it runs, or at its next start: nothing is handed to the system behind the user's back.

pub mod calendar;
pub mod movies;
pub mod when;
mod clocks;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use chrono::{Datelike, Utc};
use movies::Movies;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use uuid::Uuid;
use when::Repeat;

pub const CATEGORIES: &[&str] = &[
    "birthday",
    "movie",
    "travel",
    "anniversary",
    "school",
    "personal",
    "custom",
];
const MOST: usize = 500;
const MOST_PICTURE: u64 = 40 * 1024 * 1024;
/// A day without an hour is announced at nine in the morning, not at midnight.
const MORNING_MS: i64 = 9 * 3_600_000;
/// A reminder missed by more than this is not told any more.
const LATE_MS: i64 = 36 * 3_600_000;

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

/// The one to count to.
fn coming(p: &Plan, now: i64) -> Option<when::Coming> {
    when::next_until(
        when::date(&p.date).ok()?,
        p.time.as_deref().and_then(|t| when::time(t).ok()),
        p.zone.as_deref().and_then(|z| when::zone(z).ok()),
        Repeat::parse(&p.repeat).ok()?,
        p.ends.as_deref().and_then(|d| when::date(d).ok()),
        now,
    )
}

/// When a reminder is told, `minutes` before the moment `at`.
fn bell(at: i64, minutes: i64, day: bool) -> i64 {
    at - minutes * 60_000 + if day { MORNING_MS } else { 0 }
}

/// Another date that belongs to the same countdown, such as the way back.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Stop {
    pub title: String,
    pub date: String,
    #[serde(default)]
    pub time: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Film {
    pub id: Option<u64>,
    pub title: String,
    pub year: Option<String>,
    pub overview: String,
    pub director: String,
    pub cast: Vec<String>,
    /// Names of files kept beside the countdowns.
    pub poster: Option<String>,
    pub backdrop: Option<String>,
}

/// What the user writes. All of it is stored as one text, so that a later version can add to it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Plan {
    pub title: String,
    pub category: String,
    pub date: String,
    /// Without it the whole day counts.
    pub time: Option<String>,
    /// Without it: the clock of this computer, wherever it is.
    pub zone: Option<String>,
    pub repeat: String,
    /// The last day on which it comes back.
    pub ends: Option<String>,
    pub note: String,
    pub place: String,
    /// Year the age is reckoned from, only if the user gave a date of birth.
    pub born: Option<String>,
    pub stops: Vec<Stop>,
    pub look: String,
    pub image: Option<String>,
    pub film: Option<Film>,
    /// Minutes before; 0 is the moment itself.
    pub reminders: Vec<i64>,
    /// Days of lessons in a week, 5 or 6, to count those that are left. 0: not counted.
    pub school_week: u8,
    /// Made from a document of the vault. Nothing else about it is known here.
    pub from_vault: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Count {
    pub id: String,
    pub pinned: bool,
    pub place_in_list: i64,
    pub created_at: String,
    #[serde(flatten)]
    pub plan: Plan,
    /// The moment to count to, and until when it is "now".
    pub target_ms: i64,
    pub until_ms: i64,
    pub target_date: String,
    /// Where the way to it began: the time before, or the day it was written.
    pub since_ms: i64,
    /// Which one it is: the age on that day, or how many years or months.
    pub turns: Option<i64>,
    pub next_reminder_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Prefs {
    /// From how many days before a date is "near".
    pub near_days: u32,
    pub view: String,
    pub sort: String,
    pub calm: bool,
    /// Also ask the system to show reminders. The page says whether it may.
    pub system: bool,
    /// Everything that lies on Home, and where.
    pub home: Vec<Widget>,
    /// The places come from the person. Before, they are made from the older order of the blocks.
    pub home_placed: bool,
}
/// One widget of Home: which kind, how large, and which countdown (none: the next one).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Widget {
    pub id: String,
    pub kind: String,
    pub size: String,
    #[serde(default)]
    pub pick: Option<String>,
    /// Place on a grid of six columns, and rows an eighth of a small widget high.
    #[serde(default)]
    pub x: u32,
    #[serde(default)]
    pub y: u32,
    #[serde(default)]
    pub w: u32,
    #[serde(default)]
    pub h: u32,
}
impl Default for Prefs {
    fn default() -> Self {
        Self {
            near_days: 7,
            view: "cards".into(),
            sort: "soon".into(),
            calm: false,
            system: false,
            home: vec![Widget {
                id: "first".into(),
                kind: "next".into(),
                size: "medium".into(),
                pick: None,
                x: 0,
                y: 0,
                w: 2,
                h: 8,
            }],
            home_placed: false,
        }
    }
}

#[derive(Clone)]
pub struct Counts {
    db: Database,
    dir: PathBuf,
    pub movies: Movies,
}

struct Kept {
    id: String,
    pinned: bool,
    place: i64,
    told: Vec<String>,
    created_at: String,
    plan: Plan,
}

impl Counts {
    pub fn new(db: Database, keyring: CredentialVault, data_dir: &Path) -> NexusResult<Self> {
        let dir = data_dir.join("Counts");
        std::fs::create_dir_all(&dir)?;
        db.with_conn(|c| {
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS counts (
                    id TEXT PRIMARY KEY,
                    plan_json TEXT NOT NULL,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    place INTEGER NOT NULL DEFAULT 0,
                    told_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );",
            )?;
            Ok(())
        })?;
        let movies = Movies::new(db.clone(), keyring, dir.clone())?;
        Ok(Self { db, dir, movies })
    }

    /* ---------------------------------------------------------------- rules */

    fn checked(&self, mut p: Plan) -> NexusResult<Plan> {
        let cut = |s: &str, n: usize| s.trim().chars().take(n).collect::<String>();
        p.title = cut(&p.title, 120);
        if p.title.is_empty() {
            return Err(invalid("Give the countdown a name."));
        }
        if !CATEGORIES.contains(&p.category.as_str()) {
            return Err(invalid("This category is not known."));
        }
        when::date(&p.date)?;
        p.time = p.time.filter(|t| !t.trim().is_empty());
        if let Some(t) = &p.time {
            when::time(t)?;
        }
        p.zone = p.zone.filter(|z| !z.trim().is_empty());
        if let Some(z) = &p.zone {
            when::zone(z)?;
        }
        let once = Repeat::parse(&p.repeat)? == Repeat::None;
        p.ends = p.ends.filter(|d| !once && !d.trim().is_empty());
        if let Some(e) = &p.ends {
            if when::date(e)? < when::date(&p.date)? {
                return Err(invalid("It stops coming back before it begins."));
            }
        }
        p.born = p.born.filter(|b| !b.trim().is_empty());
        if let Some(b) = &p.born {
            if when::date(b)? > when::date(&p.date)? {
                return Err(invalid(
                    "The date of birth is after the birthday to count to.",
                ));
            }
        }
        p.note = cut(&p.note, 4000);
        p.place = cut(&p.place, 120);
        p.look = cut(&p.look, 24);
        if ![0, 5, 6].contains(&p.school_week) {
            p.school_week = 0;
        }
        p.stops.truncate(12);
        for s in &mut p.stops {
            s.title = cut(&s.title, 80);
            when::date(&s.date)?;
            s.time = s.time.take().filter(|t| !t.trim().is_empty());
            if let Some(t) = &s.time {
                when::time(t)?;
            }
        }
        p.reminders.retain(|m| (0..=60 * 24 * 366).contains(m));
        p.reminders.sort_unstable();
        p.reminders.dedup();
        p.reminders.truncate(8);
        // Only names of files that are really here.
        p.image = p.image.filter(|n| self.own(n).is_some());
        if let Some(f) = &mut p.film {
            f.poster = f.poster.take().filter(|n| self.own(n).is_some());
            f.backdrop = f.backdrop.take().filter(|n| self.own(n).is_some());
            f.overview = cut(&f.overview, 2000);
            f.cast.truncate(8);
        }
        Ok(p)
    }

    fn own(&self, name: &str) -> Option<PathBuf> {
        let plain = !name.is_empty()
            && name.len() < 120
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            && !name.starts_with('.');
        plain.then(|| self.dir.join(name)).filter(|p| p.is_file())
    }

    fn look_ahead(k: Kept, now: i64) -> Option<Count> {
        let p = &k.plan;
        let first = when::date(&p.date).ok()?;
        let time = p.time.as_deref().and_then(|t| when::time(t).ok());
        let zone = p.zone.as_deref().and_then(|z| when::zone(z).ok());
        let repeat = Repeat::parse(&p.repeat).ok()?;
        let c = coming(p, now)?;
        let made =
            chrono::DateTime::parse_from_rfc3339(&k.created_at).map_or(0, |d| d.timestamp_millis());
        let before = (c.n > 0)
            .then(|| when::nth(first, repeat, c.n - 1))
            .flatten()
            .and_then(|d| when::at(zone, d, time));
        let turns = match (&p.born, repeat) {
            (Some(b), _) => when::date(b)
                .ok()
                .map(|b| i64::from(c.date.year() - b.year())),
            (None, Repeat::Yearly) if p.category == "anniversary" => Some(i64::from(c.n)),
            _ => None,
        }
        .filter(|n| *n > 0);
        let next_reminder_ms = p
            .reminders
            .iter()
            .map(|m| bell(c.at, *m, time.is_none()))
            .filter(|t| *t > now)
            .min();
        Some(Count {
            id: k.id,
            pinned: k.pinned,
            place_in_list: k.place,
            created_at: k.created_at,
            target_ms: c.at,
            until_ms: c.until,
            target_date: c.date.to_string(),
            since_ms: before.unwrap_or(made).min(c.at),
            turns,
            next_reminder_ms,
            plan: k.plan,
        })
    }

    /* ---------------------------------------------------------------- store */

    fn kept(&self) -> NexusResult<Vec<Kept>> {
        self.db.with_conn(|c| {
            let mut s = c.prepare("SELECT id, plan_json, pinned, place, told_json, created_at FROM counts ORDER BY place, created_at")?;
            let rows = s.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? != 0, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?))
            })?;
            let mut out = Vec::new();
            for row in rows {
                let (id, plan, pinned, place, told, created_at) = row?;
                // One that cannot be read must not hide the others.
                let Ok(plan) = serde_json::from_str::<Plan>(&plan) else { continue };
                out.push(Kept { id, pinned, place, told: serde_json::from_str(&told).unwrap_or_default(), created_at, plan });
            }
            Ok(out)
        })
    }

    pub fn list(&self) -> NexusResult<Vec<Count>> {
        let now = Utc::now().timestamp_millis();
        Ok(self
            .kept()?
            .into_iter()
            .filter_map(|k| Self::look_ahead(k, now))
            .collect())
    }

    pub fn save(&self, id: Option<&str>, plan: Plan) -> NexusResult<Count> {
        let mut plan = self.checked(plan)?;
        let now = Utc::now();
        let stamp = now.to_rfc3339();
        let old = self.kept()?;
        let id = match id.filter(|i| !i.is_empty()) {
            Some(i) => {
                let was = old.iter().find(|k| k.id == i).ok_or_else(|| {
                    NexusError::NotFound("This countdown is not there any more.".into())
                })?;
                plan.from_vault = was.plan.from_vault;
                i.to_owned()
            }
            None if old.len() >= MOST => {
                return Err(invalid(format!(
                    "There are already {MOST} countdowns. Delete one first."
                )));
            }
            None => Uuid::new_v4().to_string(),
        };
        let text = serde_json::to_string(&plan)?;
        self.db.with_conn(|c| {
            // A changed date gets its reminders again.
            c.execute(
                "INSERT INTO counts(id, plan_json, place, created_at, updated_at)
                 VALUES(?1, ?2, (SELECT COALESCE(MIN(place), 0) - 1 FROM counts), ?3, ?3)
                 ON CONFLICT(id) DO UPDATE SET plan_json = excluded.plan_json, updated_at = excluded.updated_at, told_json = '[]'",
                params![id, text, stamp],
            )?;
            Ok(())
        })?;
        // What is already past today is not news.
        self.hush(&id, now.timestamp_millis())?;
        self.sweep()?;
        self.get(&id)?
            .ok_or_else(|| invalid("This date is too far away."))
    }

    pub fn get(&self, id: &str) -> NexusResult<Option<Count>> {
        Ok(self.list()?.into_iter().find(|c| c.id == id))
    }

    pub fn delete(&self, id: &str) -> NexusResult<()> {
        let n = self
            .db
            .with_conn(|c| Ok(c.execute("DELETE FROM counts WHERE id = ?1", params![id])?))?;
        if n == 0 {
            return Err(NexusError::NotFound(
                "This countdown is not there any more.".into(),
            ));
        }
        self.sweep()
    }

    /* ------------------------------------------------------------- calendars */

    /// The dates in a calendar, a list of contacts or a table. Nothing is kept yet.
    pub fn read_dates(&self, bytes: &[u8], rows: Option<Vec<Vec<String>>>) -> NexusResult<calendar::Read> {
        let now = Utc::now().timestamp_millis();
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).replace('\0', "").to_ascii_uppercase();
        let mut r = match rows {
            Some(rows) => calendar::table(&rows, now),
            None if head.contains("BEGIN:VCARD") => calendar::contacts(bytes, now),
            None if head.contains("BEGIN:VCALENDAR") || head.contains("BEGIN:VEVENT") => calendar::calendar(bytes, now),
            None => return Err(invalid("This is not a calendar (.ics), a list of contacts (.vcf) or a table with dates.")),
        };
        if r.found.is_empty() {
            return Err(invalid(match r.kind {
                "contacts" => "None of these contacts has a birthday.",
                "table" => "There is no column with names and dates in this table.",
                _ => "There are no dates in this calendar.",
            }));
        }
        let mine = self.list()?;
        let same = |t: &str| crate::study::words::fold(t);
        let known: std::collections::HashSet<(String, i64)> = mine.iter().map(|c| (same(&c.plan.title), c.target_ms)).collect();
        let ids: std::collections::HashSet<String> = mine.iter().map(|c| format!("{}@nx-count.nexus", c.id)).collect();
        for f in &mut r.found {
            f.already = ids.contains(&f.uid) || known.contains(&(same(&f.plan.title), f.at_ms));
        }
        // What is still to come first, the nearest at the top; then what is over, the last at the top.
        r.found.sort_by_key(|f| (f.past, if f.past { -f.at_ms } else { f.at_ms }));
        Ok(r)
    }

    /// Keeps many at once. Says which ones, so that it can be taken back.
    pub fn add_many(&self, plans: Vec<Plan>) -> NexusResult<Value> {
        let there = self.kept()?.len();
        if there + plans.len() > MOST {
            return Err(invalid(format!("NX COUNT holds {MOST} countdowns and {there} are there: choose at most {}.", MOST.saturating_sub(there))));
        }
        let (mut good, mut wrong) = (Vec::new(), Vec::new());
        for p in plans {
            let title = p.title.clone();
            match self.checked(p) {
                Ok(mut p) => {
                    p.from_vault = false;
                    good.push((Uuid::new_v4().to_string(), serde_json::to_string(&p)?));
                }
                Err(e) => wrong.push(json!({ "title": title, "why": e.said() })),
            }
        }
        let now = Utc::now();
        self.db.with_conn_mut(|c| {
            let t = c.transaction()?;
            let first: i64 = t.query_row("SELECT COALESCE(MIN(place), 0) FROM counts", [], |r| r.get(0))?;
            for (i, (id, text)) in good.iter().enumerate() {
                t.execute("INSERT INTO counts(id, plan_json, place, created_at, updated_at) VALUES(?1, ?2, ?3, ?4, ?4)", params![id, text, first - good.len() as i64 + i as i64, now.to_rfc3339()])?;
            }
            t.commit()?;
            Ok(())
        })?;
        // What is already past today is not news.
        let new: std::collections::HashSet<&str> = good.iter().map(|(i, _)| i.as_str()).collect();
        for k in self.kept()?.iter().filter(|k| new.contains(k.id.as_str())) {
            let past: Vec<String> = Self::due(k, now.timestamp_millis()).into_iter().map(|(m, ..)| m).collect();
            if !past.is_empty() {
                self.mark(k, past)?;
            }
        }
        Ok(json!({ "ids": good.iter().map(|(i, _)| i).collect::<Vec<_>>(), "wrong": wrong }))
    }

    pub fn delete_many(&self, ids: &[String]) -> NexusResult<usize> {
        let n = self.db.with_conn_mut(|c| {
            let t = c.transaction()?;
            let mut n = 0;
            for id in ids {
                n += t.execute("DELETE FROM counts WHERE id = ?1", params![id])?;
            }
            t.commit()?;
            Ok(n)
        })?;
        self.sweep()?;
        Ok(n)
    }

    /// A calendar file with these, or with all that are still to come. What was made from a document of the vault stays here,
    /// unless it is asked for by itself: its name says which documents there are.
    pub fn write_calendar(&self, ids: Option<&[String]>, dir: &Path) -> NexusResult<Value> {
        let now = Utc::now();
        let all = self.list()?;
        let picked: Vec<&Count> = match ids {
            Some(ids) => all.iter().filter(|c| ids.contains(&c.id)).collect(),
            None => all.iter().filter(|c| c.until_ms > now.timestamp_millis() && !c.plan.from_vault).collect(),
        };
        if picked.is_empty() {
            return Err(invalid("There is nothing to put in a calendar."));
        }
        let kept_back = if ids.is_none() { all.iter().filter(|c| c.plan.from_vault && c.until_ms > now.timestamp_millis()).count() } else { 0 };
        let text = calendar::write(&picked.iter().map(|c| calendar::Out { id: &c.id, plan: &c.plan }).collect::<Vec<_>>(), now);
        std::fs::create_dir_all(dir)?;
        let name = if let [one] = picked[..] { crate::names::safe(&one.plan.title, 80).unwrap_or_else(|| "Countdown".into()) } else { "NX COUNT".into() };
        let to = crate::free_path(dir, &name, "ics");
        let part = to.with_extension("part");
        std::fs::write(&part, text)?;
        std::fs::rename(&part, &to)?;
        Ok(json!({ "path": to, "count": picked.len(), "kept_back": kept_back }))
    }

    pub fn duplicate(&self, id: &str) -> NexusResult<Count> {
        let mut c = self
            .get(id)?
            .ok_or_else(|| NexusError::NotFound("This countdown is not there any more.".into()))?;
        c.plan.title = format!("{} (copy)", c.plan.title);
        c.plan.from_vault = false;
        self.save(None, c.plan)
    }

    pub fn pin(&self, id: &str, on: bool) -> NexusResult<()> {
        self.db
            .with_conn(|c| {
                Ok(c.execute(
                    "UPDATE counts SET pinned = ?2 WHERE id = ?1",
                    params![id, on],
                )?)
            })
            .map(|_| ())
    }

    pub fn order(&self, ids: &[String]) -> NexusResult<()> {
        self.db.with_conn_mut(|c| {
            let t = c.transaction()?;
            for (i, id) in ids.iter().enumerate() {
                t.execute(
                    "UPDATE counts SET place = ?2 WHERE id = ?1",
                    params![id, i as i64],
                )?;
            }
            t.commit()?;
            Ok(())
        })
    }

    pub fn prefs(&self) -> NexusResult<Prefs> {
        self.db.with_conn(|c| {
            let raw: Option<String> = c
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'nx_count'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            Ok(raw
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default())
        })
    }

    pub fn set_prefs(&self, mut p: Prefs) -> NexusResult<Prefs> {
        p.near_days = p.near_days.clamp(1, 90);
        p.home.truncate(24);
        // A kind this version does not know (from a newer one, or a mistake) is left out.
        p.home.retain(|w| {
            [
                "next",
                "ring",
                "list",
                "art",
                "telemetry",
                "downloads",
                "vault",
                "quick_launch",
                "recent_files",
            ]
            .contains(&w.kind.as_str())
        });
        for w in &mut p.home {
            if !["small", "medium", "large"].contains(&w.size.as_str()) {
                w.size = "medium".into();
            }
            w.w = w.w.clamp(1, 6);
            w.x = w.x.min(6 - w.w);
            w.y = w.y.min(4000);
            w.h = w.h.clamp(1, 400);
        }
        if !["cards", "compact"].contains(&p.view.as_str()) {
            p.view = "cards".into();
        }
        if !["soon", "own", "name"].contains(&p.sort.as_str()) {
            p.sort = "soon".into();
        }
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO settings(key, value_json, updated_at) VALUES('nx_count', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![serde_json::to_string(&p)?, Utc::now().to_rfc3339()],
            )?;
            Ok(())
        })?;
        Ok(p)
    }

    /* ------------------------------------------------------------- pictures */

    /// Takes a picture of the user in: turned the right way up, not larger than a screen needs,
    /// without the place and the camera that may be written in it.
    pub fn take_picture(&self, from: &Path) -> NexusResult<String> {
        if std::fs::metadata(from)?.len() > MOST_PICTURE {
            return Err(invalid("This picture is larger than 40 MB."));
        }
        let img = crate::pictures::from_memory(&std::fs::read(from)?, 16_000)?.0;
        let img = if img.width().max(img.height()) > 2000 {
            img.resize(2000, 2000, image::imageops::FilterType::CatmullRom)
        } else {
            img
        };
        let name = format!("own-{}.jpg", Uuid::new_v4().simple());
        let mut out = std::io::Cursor::new(Vec::new());
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 88)
            .encode_image(&img.to_rgb8())
            .map_err(|_| invalid("This picture could not be kept."))?;
        std::fs::write(self.dir.join(&name), out.into_inner())?;
        Ok(name)
    }

    /// Pictures no countdown uses any more. New ones are left alone: they may belong to a form
    /// that is still open.
    fn sweep(&self) -> NexusResult<()> {
        let used: std::collections::HashSet<String> = self
            .kept()?
            .into_iter()
            .flat_map(|k| {
                let f = k.plan.film.unwrap_or_default();
                [k.plan.image, f.poster, f.backdrop].into_iter().flatten()
            })
            .collect();
        for e in std::fs::read_dir(&self.dir)?.flatten() {
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|a| a.as_secs() > 3600);
            if old && !used.contains(e.file_name().to_string_lossy().as_ref()) {
                let _ = std::fs::remove_file(e.path());
            }
        }
        Ok(())
    }

    /* ------------------------------------------------------------ reminders */

    fn due(k: &Kept, now: i64) -> Vec<(String, i64, when::Coming)> {
        let p = &k.plan;
        let time = p.time.as_deref().and_then(|t| when::time(t).ok());
        // Also the one that has just ended: NEXUS may have been closed on the day.
        let mut out: Vec<(String, i64, when::Coming)> = Vec::new();
        for back in [now - LATE_MS, now] {
            let Some(c) = coming(p, back) else {
                continue;
            };
            for m in &p.reminders {
                let at = bell(c.at, *m, time.is_none());
                let mark = format!("{}:{m}", c.at);
                if at <= now
                    && now - at < LATE_MS
                    && !k.told.contains(&mark)
                    && !out.iter().any(|(x, ..)| *x == mark)
                {
                    out.push((mark, *m, c));
                }
            }
        }
        out
    }

    fn mark(&self, k: &Kept, marks: Vec<String>) -> NexusResult<()> {
        let mut told: Vec<String> = k.told.iter().rev().take(24).rev().cloned().collect();
        told.extend(marks);
        self.db.with_conn(|c| {
            c.execute(
                "UPDATE counts SET told_json = ?2 WHERE id = ?1",
                params![k.id, serde_json::to_string(&told)?],
            )?;
            Ok(())
        })
    }

    fn hush(&self, id: &str, now: i64) -> NexusResult<()> {
        for k in self.kept()?.iter().filter(|k| k.id == id) {
            let past: Vec<String> = Self::due(k, now).into_iter().map(|(m, ..)| m).collect();
            if !past.is_empty() {
                self.mark(k, past)?;
            }
        }
        Ok(())
    }

    /// Writes the reminders that are due into the list of notifications, once each, and says when
    /// to look again. A name that came from the vault is not repeated here.
    pub fn tick(&self) -> NexusResult<Value> {
        let now = Utc::now().timestamp_millis();
        let mut news = Vec::new();
        for k in self.kept()? {
            let due = Self::due(&k, now);
            if due.is_empty() {
                continue;
            }
            self.mark(&k, due.iter().map(|(m, ..)| m.clone()).collect())?;
            // Several at once after a long time away: the nearest one says it all.
            let Some((_, _, c)) = due.iter().min_by_key(|(_, m, _)| *m) else {
                continue;
            };
            let title = if k.plan.from_vault {
                "A document expires".to_owned()
            } else {
                k.plan.title.clone()
            };
            let text = if c.until <= now {
                "The moment has passed".to_owned()
            } else {
                left(c.at - now, k.plan.time.is_none())
            };
            self.db.push_notification("info", "count", &title, &text)?;
            news.push(json!({ "id": k.id, "title": title, "text": text, "category": k.plan.category, "reached": c.at <= now && c.until > now }));
        }
        let next = self.list()?.iter().filter_map(|c| c.next_reminder_ms).min();
        Ok(json!({ "news": news, "next_ms": next }))
    }

    /* ------------------------------------------------------ from the vault */

    /// A document of the vault changed its date, or lost it.
    pub fn follow_document(&self, count_id: &str, date: Option<&str>) -> NexusResult<bool> {
        let Some(k) = self
            .kept()?
            .into_iter()
            .find(|k| k.id == count_id && k.plan.from_vault)
        else {
            return Ok(false);
        };
        match date {
            Some(d) => {
                let mut p = k.plan;
                p.date = d.to_owned();
                self.save(Some(count_id), p)?;
            }
            None => self.delete(count_id)?,
        }
        Ok(true)
    }
}

fn left(ms: i64, day: bool) -> String {
    let some = |n: i64, one: &str| {
        if n == 1 {
            format!("In one {one}")
        } else {
            format!("In {n} {one}s")
        }
    };
    if ms <= 0 {
        return if day {
            "It is today".into()
        } else {
            "It is now".into()
        };
    }
    let minutes = (ms + 59_999) / 60_000;
    if day || minutes >= 48 * 60 {
        match (ms + 86_399_999) / 86_400_000 {
            1 => "Tomorrow".into(),
            n => some(n, "day"),
        }
    } else if minutes >= 60 {
        some((minutes + 30) / 60, "hour")
    } else {
        some(minutes, "minute")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn fresh() -> (TempDir, Counts) {
        let d = TempDir::new().unwrap();
        let db = Database::open(&d.path().join("c.db")).unwrap();
        let c = Counts::new(db, CredentialVault::new(d.path()).unwrap(), d.path()).unwrap();
        (d, c)
    }
    fn plan(title: &str, date: &str) -> Plan {
        Plan {
            title: title.into(),
            category: "personal".into(),
            date: date.into(),
            zone: Some("Europe/Rome".into()),
            ..Plan::default()
        }
    }

    #[test]
    fn a_countdown_is_made_changed_copied_ordered_and_deleted() {
        let (d, c) = fresh();
        let a = c.save(None, plan("  Esame  ", "2099-06-17")).unwrap();
        assert_eq!(a.plan.title, "Esame");
        let mut p = a.plan.clone();
        p.time = Some("08:30".into());
        let b = c.save(Some(&a.id), p).unwrap();
        assert_eq!((b.target_ms - a.target_ms) / 60_000, 8 * 60 + 30);
        let copy = c.duplicate(&a.id).unwrap();
        assert_eq!(copy.plan.title, "Esame (copy)");
        c.order(&[a.id.clone(), copy.id.clone()]).unwrap();
        c.pin(&copy.id, true).unwrap();
        // Still there after a restart.
        let again = Counts::new(
            Database::open(&d.path().join("c.db")).unwrap(),
            CredentialVault::new(d.path()).unwrap(),
            d.path(),
        )
        .unwrap();
        let l = again.list().unwrap();
        assert_eq!(
            l.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            [a.id.as_str(), copy.id.as_str()]
        );
        assert!(l[1].pinned);
        c.delete(&a.id).unwrap();
        assert!(c.delete(&a.id).is_err());
        assert_eq!(c.list().unwrap().len(), 1);
    }

    #[test]
    fn wrong_input_is_refused_with_words() {
        let (_d, c) = fresh();
        let mut no_name = plan("   ", "2099-01-01");
        assert!(c.save(None, no_name.clone()).is_err());
        no_name.title = "x".into();
        for bad in [
            Plan {
                date: "2099-02-30".into(),
                ..no_name.clone()
            },
            Plan {
                time: Some("25:00".into()),
                ..no_name.clone()
            },
            Plan {
                zone: Some("Mars/Base".into()),
                ..no_name.clone()
            },
            Plan {
                category: "work".into(),
                ..no_name.clone()
            },
            Plan {
                repeat: "sometimes".into(),
                ..no_name.clone()
            },
            Plan {
                born: Some("2100-01-01".into()),
                ..no_name.clone()
            },
        ] {
            assert!(c.save(None, bad).is_err());
        }
        assert!(c.save(Some("nobody"), no_name).is_err());
        assert!(c.list().unwrap().is_empty());
    }

    #[test]
    fn age_and_anniversaries_count_the_years() {
        let (_d, c) = fresh();
        let p = Plan {
            category: "birthday".into(),
            repeat: "yearly".into(),
            born: Some("2000-06-15".into()),
            ..plan("Anna", "2000-06-15")
        };
        let a = c.save(None, p).unwrap();
        let year: i64 = a.target_date[..4].parse().unwrap();
        assert_eq!(a.turns, Some(year - 2000));
        assert!(a.since_ms < a.target_ms && a.target_ms - a.since_ms < 367 * 86_400_000);
        // Without a date of birth no age is made up.
        let b = c
            .save(
                None,
                Plan {
                    category: "birthday".into(),
                    repeat: "yearly".into(),
                    ..plan("Luca", "2001-06-15")
                },
            )
            .unwrap();
        assert_eq!(b.turns, None);
    }

    #[test]
    fn reminders_are_told_once_and_not_for_what_is_long_past() {
        let (_d, c) = fresh();
        let now = Utc::now().timestamp_millis();
        let at = chrono::DateTime::from_timestamp_millis(now + 30 * 60_000).unwrap();
        let p = Plan {
            zone: Some("UTC".into()),
            time: Some(at.format("%H:%M").to_string()),
            reminders: vec![0, 60, 10],
            ..plan("Treno", &at.format("%Y-%m-%d").to_string())
        };
        let a = c.save(None, p).unwrap();
        assert!(
            c.tick().unwrap()["news"].as_array().unwrap().is_empty(),
            "the hour before was already gone when it was written"
        );
        // As if it had been written yesterday.
        c.db.with_conn(|x| Ok(x.execute("UPDATE counts SET told_json = '[]'", [])?))
            .unwrap();
        let t = c.tick().unwrap();
        assert_eq!(t["news"].as_array().unwrap().len(), 1);
        assert_eq!(t["next_ms"].as_i64().unwrap(), a.target_ms - 10 * 60_000);
        assert!(
            c.tick().unwrap()["news"].as_array().unwrap().is_empty(),
            "only once"
        );
        assert_eq!(c.db.list_notifications(9).unwrap().len(), 1);
        c.save(
            None,
            Plan {
                reminders: vec![0],
                ..plan("Vecchio", "2001-01-01")
            },
        )
        .unwrap();
        c.db.with_conn(|x| {
            Ok(x.execute(
                "UPDATE counts SET told_json = '[]' WHERE plan_json LIKE '%Vecchio%'",
                [],
            )?)
        })
        .unwrap();
        assert!(c.tick().unwrap()["news"].as_array().unwrap().is_empty());
    }

    #[test]
    fn a_document_moves_or_removes_only_its_own_countdown() {
        let (_d, c) = fresh();
        let own = c.save(None, plan("Mia", "2099-01-01")).unwrap();
        assert!(
            !c.follow_document(&own.id, Some("2098-01-01")).unwrap(),
            "not made from a document"
        );
        let day = c
            .save(
                None,
                Plan {
                    reminders: vec![1440],
                    ..plan("Giorno", "2099-01-02")
                },
            )
            .unwrap();
        assert_eq!(
            day.next_reminder_ms.unwrap(),
            day.target_ms - 15 * 3_600_000,
            "nine in the morning, the day before"
        );
        c.delete(&day.id).unwrap();
        let doc = c
            .save(
                None,
                Plan {
                    from_vault: true,
                    reminders: vec![0],
                    ..plan("Scadenza passaporto", "2099-01-01")
                },
            )
            .unwrap();
        assert!(c.follow_document(&doc.id, Some("2097-05-05")).unwrap());
        assert_eq!(c.get(&doc.id).unwrap().unwrap().plan.date, "2097-05-05");
        assert!(c.follow_document(&doc.id, None).unwrap());
        assert_eq!(c.list().unwrap().len(), 1);
    }

    #[test]
    fn pictures_are_checked_made_smaller_and_cleaned_up() {
        let (d, c) = fresh();
        let big = d.path().join("in.png");
        image::RgbImage::from_pixel(3000, 1200, image::Rgb([9, 90, 200]))
            .save(&big)
            .unwrap();
        let name = c.take_picture(&big).unwrap();
        assert_eq!(
            image::image_dimensions(c.dir.join(&name)).unwrap(),
            (2000, 800)
        );
        std::fs::write(d.path().join("bad.png"), b"not a picture").unwrap();
        assert!(c.take_picture(&d.path().join("bad.png")).is_err());
        let a = c
            .save(
                None,
                Plan {
                    image: Some(name.clone()),
                    ..plan("Foto", "2099-01-01")
                },
            )
            .unwrap();
        assert_eq!(a.plan.image.as_deref(), Some(name.as_str()));
        let b = c
            .save(
                None,
                Plan {
                    image: Some("../nexus.db".into()),
                    ..plan("Furbo", "2099-01-01")
                },
            )
            .unwrap();
        assert_eq!(b.plan.image, None);
    }

    #[test]
    fn words_for_the_time_left() {
        let h = 3_600_000;
        assert_eq!(left(0, false), "It is now");
        assert_eq!(left(-5, true), "It is today");
        assert_eq!(left(24 * h, true), "Tomorrow");
        assert_eq!(left(7 * 24 * h, true), "In 7 days");
        assert_eq!(left(h, false), "In one hour");
        assert_eq!(left(9 * 60_000, false), "In 9 minutes");
    }
}
