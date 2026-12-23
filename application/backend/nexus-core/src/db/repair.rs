//! A damaged database (a power cut, a full disk, a dying drive) must not close NEXUS for ever.
//!
//! Once a day a checked copy of the database is kept beside it (`nexus.db.safe`). When the file
//! turns out to be damaged it is put aside, never deleted; NEXUS goes on from the copy, and every
//! table that can still be read in the damaged file is brought over, rows included.

use super::Database;
use crate::error::{NexusError, NexusResult};
use rusqlite::{Connection, params_from_iter, types::Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// How often the copy is made.
const COPY_EVERY: Duration = Duration::from_secs(20 * 3600);

/// `nexus.db` + `.safe`: names that begin with `nexus.db` are never served to anyone.
fn beside(db: &Path, end: &str) -> PathBuf {
    let mut name = db.file_name().unwrap_or_default().to_os_string();
    name.push(end);
    db.with_file_name(name)
}

/// SQLite's own words for a file whose content is broken.
pub fn says_damaged(e: &NexusError) -> bool {
    let NexusError::Database(m) = e else {
        return false;
    };
    m.contains("disk image is malformed")
        || m.contains("malformed database schema")
        || m.contains("file is not a database")
}

/// The next start repairs the database first.
pub fn ask(db: &Path) {
    let _ = std::fs::write(beside(db, ".repair"), "");
}

pub fn is_asked(db: &Path) -> bool {
    beside(db, ".repair").exists()
}

fn is_sound(conn: &Connection) -> bool {
    conn.query_row("PRAGMA quick_check(1)", [], |r| r.get::<_, String>(0))
        .is_ok_and(|said| said == "ok")
}

/// The daily copy, on a connection of its own. `Ok(false)`: not needed yet.
pub fn keep_copy(db: &Path) -> NexusResult<bool> {
    let (safe, fresh) = (beside(db, ".safe"), beside(db, ".safe.new"));
    let age = std::fs::metadata(&safe)
        .and_then(|m| m.modified())
        .ok()
        .map(|t| t.elapsed().unwrap_or_default());
    if age.is_some_and(|a| a < COPY_EVERY) {
        return Ok(false);
    }
    let conn = Connection::open(db)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    // Only a sound database is copied: a damaged one must not take the place of the good copy.
    if !is_sound(&conn) {
        ask(db);
        return Err(NexusError::Database(
            "database disk image is malformed".into(),
        ));
    }
    let _ = std::fs::remove_file(&fresh);
    let done = conn.execute("VACUUM INTO ?1", [fresh.to_string_lossy()]);
    if let Err(e) = done {
        let _ = std::fs::remove_file(&fresh);
        return Err(e.into());
    }
    std::fs::rename(&fresh, &safe)?;
    Ok(true)
}

#[derive(Debug, Default)]
pub struct Repaired {
    /// The damaged file, kept.
    pub aside: PathBuf,
    /// There was a copy to start from.
    pub from_copy: bool,
    /// Tables that came whole from the damaged file, and those of which only a part was readable.
    pub whole: usize,
    pub partial: Vec<String>,
}

impl Repaired {
    pub fn said(&self) -> String {
        let mut said = String::from("The file where NEXUS keeps its lists was damaged. ");
        said.push_str(if self.partial.is_empty() && self.whole > 0 {
            "Everything in it was brought over."
        } else if self.from_copy {
            "What could still be read was brought over, the rest comes from the last daily copy."
        } else if self.whole > 0 {
            "What could still be read was brought over."
        } else {
            "Nothing in it could be read, and there was no copy yet: NEXUS starts from an empty one."
        });
        said.push_str(&format!(
            " The damaged file is kept as {}.",
            self.aside.file_name().unwrap_or_default().to_string_lossy()
        ));
        said
    }
}

/// Puts the damaged file aside and makes a new one from the copy and from what is still readable.
pub fn repair(db: &Path) -> NexusResult<Repaired> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let aside = beside(db, &format!(".damaged-{stamp}"));
    // SQLite finds the rest of a database by its name: the three files move together.
    for end in ["", "-wal", "-shm"] {
        let from = beside(db, end);
        if from.exists() {
            std::fs::rename(&from, beside(&aside, end))?;
        }
    }
    let mut done = Repaired {
        aside: aside.clone(),
        ..Default::default()
    };
    let safe = beside(db, ".safe");
    if safe.exists() && Connection::open(&safe).is_ok_and(|c| is_sound(&c)) {
        done.from_copy = std::fs::copy(&safe, db).is_ok();
    }
    // The tables of this version first, then what the damaged file still says.
    let fresh = Database::open_file(db)?;
    let _ = fresh.with_conn(|conn| {
        conn.pragma_update(None, "foreign_keys", "OFF")?;
        if let Ok(old) = Connection::open(&aside) {
            bring_over(&old, conn, &mut done);
        }
        // A row whose parent was in the unreadable part would only be in the way.
        let lost: Vec<(String, i64)> = conn
            .prepare("PRAGMA foreign_key_check")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .flatten()
            .collect();
        for (table, row) in lost {
            conn.execute(
                &format!("DELETE FROM {} WHERE rowid = ?1", quoted(&table)),
                [row],
            )?;
        }
        conn.pragma_update(None, "foreign_keys", "ON")?;
        Ok(())
    });
    let _ = std::fs::remove_file(beside(db, ".repair"));
    Ok(done)
}

fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn columns(conn: &Connection, table: &str) -> Vec<String> {
    conn.prepare(&format!("PRAGMA table_info({})", quoted(table)))
        .and_then(|mut s| {
            s.query_map([], |r| r.get::<_, String>(1))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default()
}

/// Two connections, one for each file: in one alone, an error of the damaged file also stops the
/// writing of the good one.
fn bring_over(old: &Connection, new: &Connection, done: &mut Repaired) {
    let tables: Vec<(String, String)> = old
        .prepare(
            "SELECT name, sql FROM sqlite_master
             WHERE type = 'table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
        )
        .and_then(|mut s| {
            s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    for (table, sql) in tables {
        // Some tables are made by their own tool, later: here they are made as they were.
        if columns(new, &table).is_empty() && new.execute_batch(&sql).is_err() {
            continue;
        }
        let here = columns(new, &table);
        let both: Vec<String> = columns(old, &table)
            .into_iter()
            .filter(|c| here.contains(c))
            .map(|c| quoted(&c))
            .collect();
        if both.is_empty() {
            continue;
        }
        let (name, cols) = (quoted(&table), both.join(", "));
        let get = format!("SELECT {cols} FROM {name}");
        let put = format!(
            "INSERT OR REPLACE INTO {name} ({cols}) VALUES ({})",
            vec!["?"; both.len()].join(", ")
        );
        let rows =
            |end: &str| rows_until_the_break(old, new, &format!("{get}{end}"), &put, both.len());
        // All of it, or nothing of it: then the rows of the copy stay as they were.
        let _ = new.execute_batch(&format!("SAVEPOINT whole; DELETE FROM {name}"));
        if rows("").is_ok() {
            done.whole += 1;
        } else {
            let _ = new.execute_batch("ROLLBACK TO whole");
            // From the first and from the last, up to the broken page.
            let _ = rows(" ORDER BY rowid ASC");
            let _ = rows(" ORDER BY rowid DESC");
            done.partial.push(table);
        }
        let _ = new.execute_batch("RELEASE whole");
    }
}

/// An error is one of the damaged file: a row that this version cannot take is only left out.
fn rows_until_the_break(
    old: &Connection,
    new: &Connection,
    get: &str,
    put: &str,
    n: usize,
) -> rusqlite::Result<()> {
    let (mut get, mut put) = (old.prepare(get)?, new.prepare(put)?);
    let mut rows = get.query([])?;
    while let Some(row) = rows.next()? {
        if let Ok(cells) = (0..n)
            .map(|i| row.get(i))
            .collect::<Result<Vec<Value>, _>>()
        {
            let _ = put.execute(params_from_iter(cells));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    fn with_downloads(db: &Database, from: usize, to: usize) {
        db.with_conn(|c| {
            for i in from..to {
                c.execute(
                    "INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, status, created_at)
                     VALUES (?1, ?2, 'a', 'b', 'c', 'd', 'completed', 'now')",
                    params![format!("id-{i:05}"), "x".repeat(300)],
                )?;
            }
            c.execute("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES ('k', '\"mine\"', 'now')", [])?;
            Ok(())
        })
        .unwrap();
    }

    fn count(db: &Database) -> i64 {
        db.with_conn(|c| Ok(c.query_row("SELECT COUNT(*) FROM downloads", [], |r| r.get(0))?))
            .unwrap()
    }

    fn closed(db: Database) {
        db.with_conn(|c| Ok(c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?))
            .unwrap();
        drop(db);
    }

    #[test]
    fn a_file_of_rubbish_starts_from_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nexus.db");
        let db = Database::open(&path).unwrap();
        with_downloads(&db, 0, 50);
        assert!(keep_copy(&path).unwrap());
        assert!(!keep_copy(&path).unwrap(), "once a day is enough");
        closed(db);
        std::fs::write(&path, "this is not a database at all".repeat(400)).unwrap();
        let db = Database::open(&path).unwrap();
        assert_eq!(count(&db), 50);
        let kept: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|f| f.file_name().to_string_lossy().contains(".damaged-"))
            .collect();
        assert_eq!(kept.len(), 1, "the damaged file is never deleted");
        let told = db.list_notifications(5).unwrap();
        assert!(
            told[0].message.contains("daily copy"),
            "{}",
            told[0].message
        );
    }

    #[test]
    fn what_can_still_be_read_is_brought_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nexus.db");
        let db = Database::open(&path).unwrap();
        with_downloads(&db, 0, 2000);
        // One page in the middle of the long table.
        let (page, size): (usize, usize) = db
            .with_conn(|c| {
                Ok(c.query_row(
                    "SELECT (SELECT rootpage FROM sqlite_master WHERE name = 'downloads'), page_size FROM pragma_page_size",
                    [],
                    |r| Ok((r.get::<_, i64>(0)? as usize, r.get::<_, i64>(1)? as usize)),
                )?)
            })
            .unwrap();
        closed(db);
        let mut bytes = std::fs::read(&path).unwrap();
        let pages = bytes.len() / size;
        // The table is far longer than anything else: its middle is the middle of the file.
        let broken = (pages / 2).max(page + 1);
        bytes[broken * size..(broken + 1) * size].fill(0xff);
        std::fs::write(&path, &bytes).unwrap();
        assert!(!is_sound(&Connection::open(&path).unwrap()));
        ask(&path);
        let db = Database::open(&path).unwrap();
        let n = count(&db);
        assert!(n > 1800, "only {n} of 2000 rows came back");
        let mine: String = db
            .with_conn(|c| {
                Ok(
                    c.query_row("SELECT value_json FROM settings WHERE key = 'k'", [], |r| {
                        r.get(0)
                    })?,
                )
            })
            .unwrap();
        assert_eq!(mine, "\"mine\"");
        assert!(db.with_conn(|c| Ok(is_sound(c))).unwrap());
        assert!(!is_asked(&path), "it repairs once, not at every start");
    }

    #[test]
    fn a_damaged_database_never_replaces_the_good_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nexus.db");
        let db = Database::open(&path).unwrap();
        with_downloads(&db, 0, 800);
        closed(db);
        let mut bytes = std::fs::read(&path).unwrap();
        let middle = bytes.len() / 2 / 4096 * 4096;
        bytes[middle..middle + 4096].fill(0xff);
        std::fs::write(&path, &bytes).unwrap();
        assert!(keep_copy(&path).is_err());
        assert!(!beside(&path, ".safe").exists());
        assert!(is_asked(&path), "the next start repairs it");
    }
}
