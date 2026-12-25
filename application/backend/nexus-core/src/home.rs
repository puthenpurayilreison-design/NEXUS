//! Home: its pages, the widgets that lie on each one, how they look, and the pictures you put there.
//!
//! The page decides what a widget is (application/frontend/src/modules/home/kinds.tsx). Here it is only kept,
//! within limits: a kind this version does not know stays where it is, for the version that does.

use crate::count::Counts;
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Columns of the grid of Home. The older one had half as many.
const COLS: u32 = 12;
const MOST_PAGES: usize = 9;
const MOST_ITEMS: usize = 48;
/// Pictures of one's own that wait to be a background.
const MOST_SHELF: usize = 40;
/// What a widget may keep for itself (the words of a note, a list of things to do).
const MOST_OPTIONS: usize = 24 * 1024;
const MOST_PICTURE: u64 = 40 * 1024 * 1024;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Item {
    pub id: String,
    pub kind: String,
    /// Place: columns of twelve, rows an eighth of a small widget.
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    /// The size chosen by hand (0: the one of its kind). Putting in order may stretch it, and comes back to this.
    pub own_w: u32,
    pub own_h: u32,
    /// Material (`solid`, `clear`, `color`, `bare`; empty: the one of the page) and colour.
    pub skin: String,
    pub tint: String,
    /// What only this kind has: a city, the words of a note, which part of the computer.
    pub options: Map<String, Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Page {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub items: Vec<Item>,
    /// Arranges itself whenever something comes, goes or changes size.
    pub tidy: bool,
    /// How it is arranged: `best`, `used`, `small`, `topic`.
    pub way: String,
    /// Space between the widgets, their corners, the background, what stands above them.
    pub look: Map<String, Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Home {
    pub pages: Vec<Page>,
    /// The page that was open last.
    pub at: String,
    /// The background of every tool (`all`: of the whole app), and the pictures that were taken in for them.
    pub backs: Map<String, Value>,
    pub shelf: Vec<Value>,
}

fn invalid(m: &str) -> NexusError {
    NexusError::Validation(m.into())
}

fn word(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 40
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

fn cut(s: &mut String, most: usize) {
    if s.chars().count() > most {
        *s = s.chars().take(most).collect();
    }
}

fn within(m: &mut Map<String, Value>) {
    if serde_json::to_vec(m).map_or(true, |v| v.len() > MOST_OPTIONS) {
        m.clear();
    }
}

/// Everything within limits. Nothing is refused: what cannot be kept is left out.
fn checked(mut home: Home) -> Home {
    home.pages.truncate(MOST_PAGES);
    home.pages.retain(|p| word(&p.id));
    let mut seen = HashSet::new();
    home.pages.retain(|p| seen.insert(p.id.clone()));
    for p in &mut home.pages {
        cut(&mut p.name, 40);
        cut(&mut p.icon, 24);
        if !["best", "used", "small", "topic"].contains(&p.way.as_str()) {
            p.way = "best".into();
        }
        within(&mut p.look);
        p.items.retain(|i| word(&i.id) && word(&i.kind));
        let mut ids = HashSet::new();
        p.items.retain(|i| ids.insert(i.id.clone()));
        p.items.truncate(MOST_ITEMS);
        for i in &mut p.items {
            i.w = i.w.clamp(1, COLS);
            i.x = i.x.min(COLS - i.w);
            i.h = i.h.clamp(1, 400);
            i.y = i.y.min(8000);
            i.own_w = i.own_w.min(COLS);
            i.own_h = i.own_h.min(400);
            cut(&mut i.skin, 16);
            cut(&mut i.tint, 16);
            within(&mut i.options);
        }
    }
    within(&mut home.backs);
    home.backs.retain(|k, v| word(k) && v.is_object());
    home.shelf.truncate(MOST_SHELF);
    home.shelf.retain(|v| v["name"].as_str().is_some_and(|n| n.starts_with("home-") && n.len() < 80));
    if !home.pages.iter().any(|p| p.id == home.at) {
        home.at = home.pages.first().map(|p| p.id.clone()).unwrap_or_default();
    }
    home
}

/// The names of all pictures mentioned anywhere, however deep.
fn names(v: &Value, out: &mut HashSet<String>) {
    match v {
        Value::String(s) if s.starts_with("home-") => {
            out.insert(s.clone());
        }
        Value::Array(a) => a.iter().for_each(|x| names(x, out)),
        Value::Object(o) => o.values().for_each(|x| names(x, out)),
        _ => {}
    }
}

#[derive(Clone)]
pub struct HomePages {
    db: Database,
    dir: PathBuf,
}

impl HomePages {
    pub fn new(db: Database, data_dir: &Path) -> NexusResult<Self> {
        let dir = data_dir.join("Home");
        std::fs::create_dir_all(&dir)?;
        Ok(Self { db, dir })
    }

    fn kept(&self) -> NexusResult<Option<Home>> {
        self.db.with_conn(|c| {
            let raw: Option<String> = c
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'home'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
        })
    }

    /// What is kept. The first time there is nothing: then the arrangement of the versions before
    /// (it was kept with NX COUNT, on six columns) is given as it was, and the page makes the new one from it.
    pub fn get(&self, counts: &Counts) -> NexusResult<Value> {
        let home = self.kept()?.filter(|h| !h.pages.is_empty());
        let old = if home.is_none() {
            let p = counts.prefs()?;
            p.home_placed.then_some(p.home)
        } else {
            None
        };
        Ok(json!({ "home": home, "old": old, "dir": self.dir.to_string_lossy() }))
    }

    pub fn save(&self, home: Home) -> NexusResult<Home> {
        let home = checked(home);
        if home.pages.is_empty() {
            return Err(invalid("Home needs at least one page."));
        }
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO settings(key, value_json, updated_at) VALUES('home', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![serde_json::to_string(&home)?, Utc::now().to_rfc3339()],
            )?;
            Ok(())
        })?;
        self.sweep(&home);
        Ok(home)
    }

    /// Takes a picture in: turned the right way up, not larger than a screen needs, without the place
    /// and the camera that may be written in it. A small soft one goes with it: enlarged, it is a blurred
    /// background that costs nothing to draw.
    pub fn take_picture(&self, from: &Path) -> NexusResult<Value> {
        if std::fs::metadata(from)?.len() > MOST_PICTURE {
            return Err(invalid("This picture is larger than 40 MB."));
        }
        let img = crate::pictures::taken(from, 16_000)?;
        let img = if img.width().max(img.height()) > 2560 {
            img.resize(2560, 2560, image::imageops::FilterType::CatmullRom)
        } else {
            img
        };
        let id = Uuid::new_v4().simple().to_string();
        let keep = |name: &str, img: &image::DynamicImage, quality: u8| -> NexusResult<()> {
            let mut out = std::io::Cursor::new(Vec::new());
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
                .encode_image(&crate::pictures::on_white(img))
                .map_err(|_| invalid("This picture could not be kept."))?;
            std::fs::write(self.dir.join(name), out.into_inner())?;
            Ok(())
        };
        let (name, soft) = (format!("home-{id}.jpg"), format!("home-{id}-soft.jpg"));
        keep(&name, &img, 88)?;
        let small = img.resize(160, 160, image::imageops::FilterType::Triangle);
        keep(&soft, &small.fast_blur(3.0), 80)?;
        // How light it is where the words stand: the page chooses the colour of the words from it.
        let grey = small.to_luma8();
        let light = grey.pixels().map(|p| u64::from(p[0])).sum::<u64>()
            / (grey.pixels().len().max(1) as u64);
        Ok(
            json!({ "name": name, "soft": soft, "width": img.width(), "height": img.height(), "light": light }),
        )
    }

    /// Pictures nothing on Home shows any more. New ones are left alone: an undo may bring them back.
    fn sweep(&self, home: &Home) {
        let mut used = HashSet::new();
        if let Ok(v) = serde_json::to_value(home) {
            names(&v, &mut used);
        }
        for e in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|a| a.as_secs() > 86_400);
            let whole = name.replace("-soft.jpg", ".jpg");
            if old && name.starts_with("home-") && !used.contains(&name) && !used.contains(&whole) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh() -> (tempfile::TempDir, HomePages) {
        let d = tempfile::tempdir().unwrap();
        let db = Database::open(&d.path().join("t.db")).unwrap();
        let h = HomePages::new(db, d.path()).unwrap();
        (d, h)
    }
    fn item(id: &str, kind: &str) -> Item {
        Item {
            id: id.into(),
            kind: kind.into(),
            w: 2,
            h: 8,
            ..Item::default()
        }
    }
    fn page(id: &str, items: Vec<Item>) -> Page {
        Page {
            id: id.into(),
            name: "Home".into(),
            items,
            ..Page::default()
        }
    }

    #[test]
    fn what_is_kept_comes_back_and_everything_stays_within_limits() {
        let (_d, h) = fresh();
        assert!(h.kept().unwrap().is_none());
        let mut note = item("n1", "note");
        note.options.insert("text".into(), json!("Milk, bread"));
        let mut far = item("far", "clock");
        (far.x, far.w, far.h) = (40, 99, 0);
        let saved = h
            .save(Home {
                pages: vec![
                    page(
                        "a",
                        vec![
                            note.clone(),
                            far,
                            item("n1", "twice"),
                            item("../x", "bad id"),
                        ],
                    ),
                    page("a", vec![]),
                    page("b", vec![item("later", "a_kind_of_tomorrow")]),
                ],
                at: "gone".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(saved.pages.len(), 2, "one page for each name");
        assert_eq!(saved.at, "a");
        assert_eq!(saved.pages[0].items.len(), 2);
        assert_eq!(saved.pages[0].items[0], note);
        let far = &saved.pages[0].items[1];
        assert_eq!((far.x, far.w, far.h), (0, 12, 1));
        assert_eq!(saved.pages[0].way, "best");
        assert_eq!(saved.pages[1].items[0].kind, "a_kind_of_tomorrow");
        assert_eq!(h.kept().unwrap().unwrap(), saved);
        assert!(h.save(Home::default()).is_err());
    }

    #[test]
    fn a_widget_cannot_keep_a_book() {
        let (_d, h) = fresh();
        let mut note = item("n", "note");
        note.options
            .insert("text".into(), json!("x".repeat(40_000)));
        let home = Home {
            pages: vec![page("a", vec![note])],
            at: String::new(),
            ..Default::default()
        };
        assert!(h.save(home).unwrap().pages[0].items[0].options.is_empty());
    }

    #[test]
    fn pictures_are_made_smaller_and_go_when_nothing_shows_them() {
        let (d, h) = fresh();
        let big = d.path().join("in.png");
        image::RgbImage::from_pixel(3200, 1600, image::Rgb([240, 240, 240]))
            .save(&big)
            .unwrap();
        let one = h.take_picture(&big).unwrap();
        assert_eq!(
            (one["width"].as_u64(), one["height"].as_u64()),
            (Some(2560), Some(1280))
        );
        assert!(one["light"].as_u64().unwrap() > 230);
        let two = h.take_picture(&big).unwrap();
        let (a, b) = (one["name"].as_str().unwrap(), two["name"].as_str().unwrap());
        let day = std::time::SystemTime::now() - std::time::Duration::from_secs(90_000);
        for e in std::fs::read_dir(&h.dir).unwrap().flatten() {
            let f = std::fs::File::options().write(true).open(e.path()).unwrap();
            f.set_modified(day).unwrap();
        }
        let mut photo = item("p", "photo");
        photo
            .options
            .insert("pictures".into(), json!([{ "name": a }]));
        h.save(Home {
            pages: vec![page("a", vec![photo])],
            at: "a".into(),
            ..Default::default()
        })
        .unwrap();
        assert!(h.dir.join(a).exists() && h.dir.join(one["soft"].as_str().unwrap()).exists());
        assert!(!h.dir.join(b).exists() && !h.dir.join(two["soft"].as_str().unwrap()).exists());
        // A picture kept as a background stays; what is not one of ours is left out.
        let three = h.take_picture(&big).unwrap();
        let c = three["name"].as_str().unwrap();
        std::fs::File::options().write(true).open(h.dir.join(c)).unwrap().set_modified(day).unwrap();
        let kept = h.save(Home {
            pages: vec![page("a", vec![])],
            at: "a".into(),
            backs: serde_json::from_value(json!({ "all": { "back": "photo", "photo": three }, "vault": 4 })).unwrap(),
            shelf: vec![three.clone(), json!({ "name": "../secret.jpg" })],
        }).unwrap();
        assert!(h.dir.join(c).exists() && kept.shelf.len() == 1 && kept.backs.len() == 1);
        std::fs::write(d.path().join("bad.png"), b"not a picture").unwrap();
        assert!(h.take_picture(&d.path().join("bad.png")).is_err());
    }
}
