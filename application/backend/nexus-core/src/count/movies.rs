//! NX COUNT: films, from the official API of TMDB (developer.themoviedb.org) and nothing else.
//!
//! The key is the user's own and stays in the keyring; the page never sees it. Answers are kept
//! for a while, so the same film is not asked for twice. Without a key, without a connection or
//! without a result a countdown is written by hand: nothing here is needed for that.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::tempmail::keyring::CredentialVault;
use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::Duration;

const KEY: &str = "tmdb_api_key";
const SEARCH_HOURS: i64 = 24;
const DETAIL_HOURS: i64 = 24 * 14;
/// Nothing from TMDB is kept longer than this.
const KEPT_DAYS: i64 = 150;
const MOST_PICTURE: usize = 12 * 1024 * 1024;

fn invalid(m: &str) -> NexusError {
    NexusError::Validation(m.into())
}

#[derive(Clone)]
pub struct Movies {
    db: Database,
    keyring: CredentialVault,
    dir: PathBuf,
    api: String,
    pictures: String,
}

impl Movies {
    pub fn new(db: Database, keyring: CredentialVault, dir: PathBuf) -> NexusResult<Self> {
        db.with_conn(|c| {
            c.execute_batch(
                "CREATE TABLE IF NOT EXISTS count_movies (
                    ask TEXT PRIMARY KEY, answer TEXT NOT NULL, at INTEGER NOT NULL
                );",
            )?;
            c.execute(
                "DELETE FROM count_movies WHERE at < ?1",
                params![Utc::now().timestamp() - KEPT_DAYS * 86_400],
            )?;
            Ok(())
        })?;
        // The tests of the page answer in place of TMDB. Never in the program that is given out.
        let stand_in = |name: &str| std::env::var(name).ok().filter(|_| cfg!(debug_assertions));
        Ok(Self {
            db,
            keyring,
            dir,
            api: stand_in("NEXUS_TMDB_API")
                .unwrap_or_else(|| "https://api.themoviedb.org/3".into()),
            pictures: stand_in("NEXUS_TMDB_IMAGES")
                .unwrap_or_else(|| "https://image.tmdb.org/t/p".into()),
        })
    }

    pub fn has_key(&self) -> bool {
        self.keyring.has_secret(KEY)
    }

    pub async fn set_key(&self, key: &str) -> NexusResult<()> {
        let key = key.trim();
        if !(20..=1024).contains(&key.len())
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return Err(invalid(
                "This does not look like a TMDB key. Copy it whole from your TMDB account, under API.",
            ));
        }
        self.ask(key, "/configuration", &[]).await?;
        self.keyring.put_secret(KEY, key)
    }

    pub fn forget_key(&self) -> NexusResult<()> {
        self.keyring.delete_secret(KEY)
    }

    async fn ask(&self, key: &str, path: &str, more: &[(&str, &str)]) -> NexusResult<Value> {
        let mut q: Vec<(&str, &str)> = more.to_vec();
        // The short key goes in the address, the long "read token" in the header.
        let short = key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit());
        if short {
            q.push(("api_key", key));
        }
        let mut r = crate::http_client()
            .get(format!("{}{path}", self.api))
            .query(&q)
            .timeout(Duration::from_secs(12))
            .header("accept", "application/json");
        if !short {
            r = r.bearer_auth(key);
        }
        // Never the error's own words: they would hold the address, and with it the key.
        let answer = r.send().await.map_err(|e| {
            NexusError::Network(
                if e.is_timeout() {
                    "TMDB took too long to answer. Try again, or write the film by hand."
                } else {
                    "TMDB cannot be reached. Check the connection, or write the film by hand."
                }
                .into(),
            )
        })?;
        match answer.status().as_u16() {
            200 => {}
            401 | 403 => return Err(NexusError::Auth("TMDB does not accept this key.".into())),
            404 => return Err(NexusError::NotFound("TMDB does not know this film.".into())),
            429 => {
                let wait = answer
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<u32>().ok());
                return Err(NexusError::Network(match wait {
                    Some(s) => format!("TMDB asks to wait {s} seconds before the next search."),
                    None => "TMDB asks to wait a moment before the next search.".into(),
                }));
            }
            s => {
                return Err(NexusError::Network(format!(
                    "TMDB answered with error {s}. Try again later."
                )));
            }
        }
        answer.json().await.map_err(|_| {
            NexusError::Network("TMDB answered with something that cannot be read.".into())
        })
    }

    fn kept(&self, ask: &str, hours: i64) -> NexusResult<Option<Value>> {
        self.db.with_conn(|c| {
            Ok(c.query_row(
                "SELECT answer FROM count_movies WHERE ask = ?1 AND at > ?2",
                params![ask, Utc::now().timestamp() - hours * 3600],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .and_then(|s| serde_json::from_str(&s).ok()))
        })
    }

    fn keep(&self, ask: &str, answer: &Value) -> NexusResult<()> {
        self.db.with_conn(|c| {
            c.execute(
                "INSERT INTO count_movies(ask, answer, at) VALUES(?1, ?2, ?3)
                 ON CONFLICT(ask) DO UPDATE SET answer = excluded.answer, at = excluded.at",
                params![ask, answer.to_string(), Utc::now().timestamp()],
            )?;
            Ok(())
        })
    }

    fn key(&self) -> NexusResult<zeroize::Zeroizing<String>> {
        self.keyring
            .get_secret(KEY)?
            .ok_or_else(|| invalid("Add your free TMDB key first, or write the film by hand."))
    }

    pub async fn search(&self, words: &str, language: &str) -> NexusResult<Value> {
        let words = words.trim();
        if words.is_empty() || words.chars().count() > 120 {
            return Err(invalid("Write the title of a film."));
        }
        let language = lang(language);
        let ask = format!("search:{language}:{}", words.to_lowercase());
        if let Some(v) = self.kept(&ask, SEARCH_HOURS)? {
            return Ok(v);
        }
        let key = self.key()?;
        let raw = self
            .ask(
                &key,
                "/search/movie",
                &[
                    ("query", words),
                    ("language", language),
                    ("include_adult", "false"),
                ],
            )
            .await?;
        let films: Vec<Value> = raw["results"]
            .as_array()
            .into_iter()
            .flatten()
            .take(20)
            .filter_map(brief)
            .collect();
        let v = json!({ "films": films, "total": raw["total_results"].as_u64().unwrap_or(films.len() as u64) });
        self.keep(&ask, &v)?;
        Ok(v)
    }

    /// The films that come out next, the nearest first: what one can count down to without knowing a title.
    pub async fn coming(&self, language: &str) -> NexusResult<Value> {
        let language = lang(language);
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let ask = format!("coming:{language}:{today}");
        if let Some(v) = self.kept(&ask, SEARCH_HOURS)? {
            return Ok(v);
        }
        let key = self.key()?;
        // "it-IT" names the country too: films do not come out everywhere on the same day.
        let country = language
            .split('-')
            .nth(1)
            .filter(|c| c.len() == 2)
            .map(str::to_uppercase);
        let mut more = vec![("language", language), ("page", "1")];
        if let Some(c) = country.as_deref() {
            more.push(("region", c));
        }
        let raw = self.ask(&key, "/movie/upcoming", &more).await?;
        let mut films: Vec<Value> = raw["results"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(brief)
            .filter(|f| {
                f["release_date"]
                    .as_str()
                    .is_some_and(|d| d >= today.as_str())
            })
            .collect();
        films.sort_by(|a, b| a["release_date"].as_str().cmp(&b["release_date"].as_str()));
        films.truncate(12);
        let v = json!({ "films": films });
        self.keep(&ask, &v)?;
        Ok(v)
    }

    pub async fn film(&self, id: u64, language: &str) -> NexusResult<Value> {
        let language = lang(language);
        let ask = format!("film:{language}:{id}");
        if let Some(v) = self.kept(&ask, DETAIL_HOURS)? {
            return Ok(v);
        }
        let key = self.key()?;
        let raw = self
            .ask(
                &key,
                &format!("/movie/{id}"),
                &[("language", language), ("append_to_response", "credits")],
            )
            .await?;
        let mut v = brief(&raw)
            .ok_or_else(|| NexusError::NotFound("TMDB does not know this film.".into()))?;
        let names = |list: &Value, f: &dyn Fn(&Value) -> bool, n: usize| -> Vec<String> {
            list.as_array()
                .into_iter()
                .flatten()
                .filter(|p| f(p))
                .filter_map(|p| p["name"].as_str().map(str::to_owned))
                .take(n)
                .collect()
        };
        v["director"] =
            json!(names(&raw["credits"]["crew"], &|p| p["job"] == "Director", 2).join(", "));
        v["cast"] = json!(names(&raw["credits"]["cast"], &|_| true, 5));
        v["runtime"] = json!(raw["runtime"].as_u64().filter(|m| *m > 0));
        self.keep(&ask, &v)?;
        Ok(v)
    }

    /// A small poster for the list of results, straight to the page.
    pub fn small(&self, path: &str) -> Option<String> {
        picture_name(path).map(|p| format!("{}/w185/{p}", self.pictures))
    }

    /// Fetches a poster ("p") or a wide picture ("b") once and keeps it with the countdowns.
    pub async fn picture(&self, path: &str, wide: bool) -> NexusResult<String> {
        let name = picture_name(path).ok_or_else(|| invalid("This is not a picture of TMDB."))?;
        let own = format!("tmdb-{}-{name}", if wide { "b" } else { "p" });
        let to = self.dir.join(&own);
        if to.is_file() {
            return Ok(own);
        }
        let away = || {
            NexusError::Network(
                "The poster could not be fetched. The countdown works without it.".into(),
            )
        };
        let r = crate::http_client()
            .get(format!(
                "{}/{}/{name}",
                self.pictures,
                if wide { "w1280" } else { "w500" }
            ))
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| away())?;
        if !r.status().is_success()
            || r.content_length()
                .is_some_and(|n| n as usize > MOST_PICTURE)
        {
            return Err(away());
        }
        let bytes = r.bytes().await.map_err(|_| away())?;
        if bytes.len() > MOST_PICTURE || image::guess_format(&bytes).is_err() {
            return Err(away());
        }
        let part = self.dir.join(format!("{own}.part"));
        tokio::fs::write(&part, &bytes).await?;
        tokio::fs::rename(&part, &to).await?;
        Ok(own)
    }
}

fn lang(s: &str) -> &str {
    if (2..=5).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-') {
        s
    } else {
        "en-US"
    }
}

/// "/abc123.jpg" and nothing that could lead elsewhere.
fn picture_name(p: &str) -> Option<&str> {
    let n = p.strip_prefix('/').unwrap_or(p);
    let (stem, ext) = n.rsplit_once('.')?;
    (!stem.is_empty()
        && n.len() < 80
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        && ["jpg", "png", "webp"].contains(&ext))
    .then_some(n)
}

fn brief(f: &Value) -> Option<Value> {
    let title = f["title"].as_str().filter(|t| !t.is_empty())?;
    let date = f["release_date"]
        .as_str()
        .filter(|d| super::when::date(d).is_ok());
    Some(json!({
        "id": f["id"].as_u64()?,
        "title": title,
        "original": f["original_title"].as_str().filter(|o| *o != title),
        "year": date.map(|d| &d[..4]),
        "release_date": date,
        "overview": f["overview"].as_str().unwrap_or(""),
        "poster_path": f["poster_path"].as_str(),
        "backdrop_path": f["backdrop_path"].as_str(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_of_tmdb_pictures_pass() {
        assert_eq!(
            picture_name("/1E5baAaEse26fej7uHcjOgEE2t2.jpg"),
            Some("1E5baAaEse26fej7uHcjOgEE2t2.jpg")
        );
        for bad in [
            "",
            "/",
            "/../../nexus.db",
            "/a/b.jpg",
            "/a.exe",
            "http://x/y.jpg",
            "/a b.jpg",
            "/.jpg",
        ] {
            assert_eq!(picture_name(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_film_without_poster_or_date_is_still_a_film() {
        let v = brief(
            &json!({"id": 7, "title": "Senza data", "release_date": "", "poster_path": null}),
        )
        .unwrap();
        assert!(v["year"].is_null() && v["poster_path"].is_null());
        assert!(brief(&json!({"id": 7, "title": ""})).is_none());
    }
}
