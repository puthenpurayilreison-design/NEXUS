use super::*;
use rusqlite::params;

const WORD: &str = "una parola lunga";

struct Home {
    /// The place where the test lives, and in it the folder of NEXUS.
    _dir: tempfile::TempDir,
    data: PathBuf,
    out: PathBuf,
    /// On Windows the keys of every test lie in the same drawer of the system: one test after the other.
    _alone: MutexGuard<'static, ()>,
}
static ONE: Mutex<()> = Mutex::new(());

fn home() -> Home {
    let alone = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let (data, out) = (dir.path().join("NEXUS"), dir.path().join("Copies on a stick"));
    std::fs::create_dir_all(&data).unwrap();
    Home { data, out, _dir: dir, _alone: alone }
}

impl Home {
    fn open(&self) -> (Copies, Database) {
        let db = Database::open(&self.data.join(DB)).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), self.data.clone()));
        settings.change(&json!({ "backup_dir": self.out.to_string_lossy() })).unwrap();
        let ring = CredentialVault::new(&self.data).unwrap();
        (Copies::new(db.clone(), settings, ring, StructuredLogger::new(), &self.data), db)
    }
}

fn note(db: &Database, key: &str, value: &str) {
    db.with_conn(|c| set_setting(c, key, value)).unwrap();
}
fn said(db: &Database, key: &str) -> Option<String> {
    db.with_conn(|c| Ok(setting(c, key))).unwrap()
}
fn wait(c: &Copies) -> Now {
    for _ in 0..600 {
        let n = c.now().clone();
        if n.doing.is_none() {
            return n;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("it never ended");
}
fn secret(s: &str) -> Zeroizing<String> {
    Zeroizing::new(s.into())
}
/// SQLite keeps the last writes in a file of its own: closed, everything is in one.
fn closed(c: Copies, db: Database) {
    db.with_conn(|c| Ok(c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?)).unwrap();
    drop(c);
    drop(db);
}

/// A NEXUS with something in it, and a copy of that.
fn lived(h: &Home) -> PathBuf {
    let (c, db) = h.open();
    note(&db, "mine", "\"then\"");
    db.with_conn(|k| {
        for (id, status) in [("a", "downloading"), ("b", "completed"), ("c", "scheduled")] {
            k.execute("INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, status, created_at) VALUES (?1, 'https://example.org', 'f', 'd', 'p', 'x', ?2, 'now')", params![id, status])?;
        }
        Ok(())
    })
    .unwrap();
    std::fs::create_dir_all(h.data.join("Counts/deep")).unwrap();
    std::fs::write(h.data.join("Counts/film.jpg"), vec![7u8; 3 * 1024 * 1024 + 11]).unwrap();
    std::fs::write(h.data.join(format!("Counts/deep/{} è lungo.png", "nome ".repeat(30))), b"small").unwrap();
    std::fs::write(h.data.join("phones.json"), "[]").unwrap();
    std::fs::write(h.data.join("Counts/empty"), "").unwrap();
    c.keyring.put_secret("tmdb", "the key of then").unwrap();
    c.remember_page(&json!({ "nexus.sea": "off" })).unwrap();
    c.make(Some(secret(WORD)), false).unwrap();
    let n = wait(&c);
    assert_eq!(n.wrong, None);
    let made = n.done.unwrap();
    assert_eq!(made["holds"]["downloads"], 3);
    let path = PathBuf::from(made["path"].as_str().unwrap());
    let list = c.state().unwrap();
    assert_eq!(list["list"][0]["here"], true, "{list}");
    assert_eq!(list["same_disk"], true);
    closed(c, db);
    path
}

#[test]
fn a_copy_comes_back_whole_and_what_was_there_is_kept() {
    let h = home();
    let copy = lived(&h);
    // Nothing of it can be read from outside, not even the names.
    let raw = std::fs::read(&copy).unwrap();
    for word in ["the key of then", "film.jpg", "nexus.db", "downloads"] {
        assert!(!raw.windows(word.len()).any(|w| w == word.as_bytes()), "{word}");
    }

    // Later: other things, another key, one picture less and one more.
    let (c, db) = h.open();
    note(&db, "mine", "\"now\"");
    note(&db, "only now", "1");
    c.keyring.put_secret("tmdb", "the key of now").unwrap();
    std::fs::remove_file(h.data.join("Counts/film.jpg")).unwrap();
    std::fs::write(h.data.join("Counts/new.jpg"), "new").unwrap();
    std::fs::create_dir_all(h.data.join("Home")).unwrap();
    std::fs::write(h.data.join("Home/later.jpg"), "later").unwrap();

    c.open(copy.clone(), secret("another password")).unwrap();
    assert!(wait(&c).wrong.unwrap().contains("password is wrong"));
    c.open(copy.clone(), secret(WORD)).unwrap();
    let ready = wait(&c);
    assert_eq!(ready.wrong, None);
    assert_eq!(ready.done.as_ref().unwrap()["holds"]["downloads"], 3);
    assert_eq!(said(&db, "mine").as_deref(), Some("\"now\""), "nothing has changed yet");
    let new = h.data.join(NEW);
    let written = walkdir(&new);
    assert!(!written.iter().any(|b| b.windows(15).any(|w| w == b"the key of then")), "the keys never lie on the disk in the clear");
    c.put_back().unwrap();
    closed(c, db);

    let told = at_the_start(&h.data).unwrap().unwrap();
    assert!(told.contains("is in place"), "{told}");
    assert!(at_the_start(&h.data).is_none(), "once");
    let (c, db) = h.open();
    assert_eq!(said(&db, "mine").as_deref(), Some("\"then\""));
    assert_eq!(said(&db, "only now"), None);
    assert_eq!(c.keyring.get_secret("tmdb").unwrap().unwrap().as_str(), "the key of then");
    assert_eq!(std::fs::read(h.data.join("Counts/film.jpg")).unwrap(), vec![7u8; 3 * 1024 * 1024 + 11]);
    assert!(h.data.join("Counts/empty").exists() && !h.data.join("Counts/new.jpg").exists() && !h.data.join("Home").exists());
    let states: Vec<String> = db.with_conn(|k| Ok(k.prepare("SELECT status FROM downloads ORDER BY id")?.query_map([], |r| r.get(0))?.flatten().collect())).unwrap();
    assert_eq!(states, ["paused", "completed", "paused"], "nothing begins by itself");
    c.remember_page(&json!({ "nexus.sea": "what a page that stayed open still knows" })).unwrap();
    assert_eq!(c.page_back().unwrap().unwrap()["nexus.sea"], "off");
    assert_eq!(c.page_back().unwrap(), None, "the page hears it once");

    // And back again.
    let state = c.state().unwrap();
    let before = state["before"][0]["name"].as_str().unwrap().to_string();
    assert!(state["before"][0]["size"].as_u64().unwrap() > 0);
    c.undo(&before).unwrap();
    closed(c, db);
    at_the_start(&h.data).unwrap().unwrap();
    let (c, db) = h.open();
    assert_eq!(said(&db, "mine").as_deref(), Some("\"now\""));
    assert_eq!(c.keyring.get_secret("tmdb").unwrap().unwrap().as_str(), "the key of now");
    assert!(h.data.join("Counts/new.jpg").exists() && h.data.join("Home/later.jpg").exists() && !h.data.join("Counts/film.jpg").exists());
    assert_eq!(c.state().unwrap()["before"].as_array().unwrap().len(), 1, "the copy that was put away is kept in its turn");
    assert!(c.undo("Before ../..").is_err() && c.forget("Counts").is_err());
}

fn walkdir(dir: &Path) -> Vec<Vec<u8>> {
    files_under(dir).into_iter().map(|f| std::fs::read(f.0).unwrap()).collect()
}

/// The computer goes off after every single step of the change: the next start finishes it, always to the same end.
#[test]
fn a_computer_that_goes_off_in_the_middle() {
    let h = home();
    let copy = lived(&h);
    let (c, db) = h.open();
    note(&db, "mine", "\"now\"");
    std::fs::create_dir_all(h.data.join("Home")).unwrap();
    std::fs::write(h.data.join("Home/later.jpg"), "later").unwrap();
    c.open(copy, secret(WORD)).unwrap();
    assert_eq!(wait(&c).wrong, None);
    c.put_back().unwrap();
    closed(c, db);
    // The state just before, to begin from it again and again.
    let still = h.data.with_file_name("still");
    copy_all(&h.data, &still);
    let steps = 2 * managed().count();
    for stop in 0..steps {
        std::fs::remove_dir_all(&h.data).unwrap();
        copy_all(&still, &h.data);
        half(&h.data, stop);
        at_the_start(&h.data).unwrap().unwrap();
        let (c, db) = h.open();
        assert_eq!(said(&db, "mine").as_deref(), Some("\"then\""), "stopped after {stop}");
        assert!(h.data.join("Counts/film.jpg").exists() && !h.data.join("Home").exists(), "stopped after {stop}");
        assert_eq!(c.state().unwrap()["before"].as_array().unwrap().len(), 1, "stopped after {stop}");
        let before = h.data.join(c.state().unwrap()["before"][0]["name"].as_str().unwrap());
        assert!(before.join("Home/later.jpg").exists() && before.join(DB).exists() && before.join(KEYS_HERE).exists(), "stopped after {stop}");
        closed(c, db);
    }
}

fn copy_all(from: &Path, to: &Path) {
    for (p, rel, _) in files_under(from) {
        let t = to.join(rel);
        std::fs::create_dir_all(t.parent().unwrap()).unwrap();
        std::fs::copy(p, t).unwrap();
    }
}
/// What `at_the_start` does, stopped after so many moves.
fn half(data: &Path, moves: usize) {
    let new = data.join(NEW);
    let mut plan: Plan = serde_json::from_slice(&std::fs::read(new.join(PLAN)).unwrap()).unwrap();
    let aside = "Before 2026-12-24 15.31.22";
    let old = data.join(aside);
    std::fs::create_dir_all(&old).unwrap();
    plan.aside = Some(aside.into());
    std::fs::write(new.join(PLAN), serde_json::to_vec(&plan).unwrap()).unwrap();
    let ring = CredentialVault::new(data).unwrap();
    std::fs::write(old.join(KEYS_HERE), ring.shut(&ring.all().unwrap()).unwrap()).unwrap();
    let mut left = moves;
    for name in managed() {
        let (here, next, was) = (data.join(name), new.join(name), old.join(name));
        if here.exists() {
            if left == 0 { return; }
            left -= 1;
            std::fs::rename(&here, &was).unwrap();
        }
        if plan.names.iter().any(|n| n == name) {
            if left == 0 { return; }
            left -= 1;
            std::fs::rename(&next, &here).unwrap();
        }
    }
}

#[cfg(unix)]
#[test]
fn what_cannot_be_moved_leaves_everything_as_it_was() {
    use std::os::unix::fs::PermissionsExt;
    if unsafe { libc::geteuid() } == 0 {
        // Nothing is forbidden to root: here the new pictures are missing instead, and a file stands where a folder has to go.
        let h = home();
        let copy = lived(&h);
        let (c, db) = h.open();
        note(&db, "mine", "\"now\"");
        c.open(copy, secret(WORD)).unwrap();
        assert_eq!(wait(&c).wrong, None);
        c.put_back().unwrap();
        closed(c, db);
        // The folder for what was there cannot be made: its name is taken by a file.
        let new = h.data.join(NEW);
        let mut plan: Plan = serde_json::from_slice(&std::fs::read(new.join(PLAN)).unwrap()).unwrap();
        plan.aside = Some("Before 2026-12-24 15.31.22".into());
        std::fs::write(new.join(PLAN), serde_json::to_vec(&plan).unwrap()).unwrap();
        std::fs::write(h.data.join("Before 2026-12-24 15.31.22"), "in the way").unwrap();
        let told = at_the_start(&h.data).unwrap().unwrap_err();
        assert!(told.contains("Everything is as it was"), "{told}");
        assert!(at_the_start(&h.data).is_none());
        let (_c, db) = h.open();
        assert_eq!(said(&db, "mine").as_deref(), Some("\"now\""));
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
}

#[test]
fn a_changed_file_and_another_locked_file_are_refused() {
    let h = home();
    let copy = lived(&h);
    let (c, _db) = h.open();
    let good = std::fs::read(&copy).unwrap();
    let bad = h.out.join("bad.nxsafe");
    let try_it = |b: &[u8]| {
        std::fs::write(&bad, b).unwrap();
        c.open(bad.clone(), secret(WORD)).unwrap();
        let w = wait(&c).wrong.expect("must be refused");
        assert!(!h.data.join(NEW).exists(), "nothing is left behind");
        w
    };
    let mut one = good.clone();
    let mid = one.len() / 2;
    one[mid] ^= 1;
    assert!(try_it(&one).contains("changed after it was locked"));
    assert!(try_it(&good[..good.len() - 10]).contains("cut short"));
    assert!(try_it(&[&good[..], b"x"].concat()).contains("added after its end"));
    assert!(try_it(b"hello").contains("not a file locked"));
    // A file of somebody, locked with the same word.
    let mut to = Sealer::new(Vec::new(), &About { name: "x".into(), kind: "file".into(), size: 5, files: 1 }, WORD, None, c.cost).unwrap();
    to.write_all(&[b'x'; 2000]).unwrap();
    assert!(try_it(&to.finish().unwrap()).contains("not a copy of NEXUS"));
    // One from the future.
    let card = Card { nexus_copy: 1, version: "9.0.0.1".into(), ..Card::default() };
    c.seal(&[], &card, WORD, 0, &bad).unwrap();
    let b = std::fs::read(&bad).unwrap();
    assert!(try_it(&b).contains("Install the newer one first"));
}

#[test]
fn by_itself_when_it_is_time_and_only_the_newest_stay() {
    let h = home();
    let (c, db) = h.open();
    assert!(!c.when_due().unwrap(), "never is never");
    assert!(c.every("day", 2, None).is_err(), "without a password nothing begins");
    c.every("day", 2, Some(secret(WORD))).unwrap();
    assert!(c.when_due().unwrap());
    assert_eq!(wait(&c).wrong, None);
    assert!(!c.when_due().unwrap(), "one a day");
    let ago = |days: i64| note(&db, LAST, &format!("\"{}\"", (Utc::now() - chrono::Duration::days(days)).to_rfc3339()));
    ago(1);
    assert!(c.when_due().unwrap());
    wait(&c);
    // Older ones, one of another computer and one made by hand: only the old ones of this computer that were made alone go.
    let me = computer();
    for name in [format!("NEXUS copy {me} 2025-01-01 10.00 auto.nxsafe"), "NEXUS copy OTHER 2025-01-01 10.00 auto.nxsafe".into(), format!("NEXUS copy {me} 2025-01-02 10.00.nxsafe"), "holidays.nxsafe".into()] {
        std::fs::write(h.out.join(name), "x").unwrap();
    }
    c.thin_out();
    let mut left: Vec<String> = std::fs::read_dir(&h.out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    left.sort();
    assert!(!left.contains(&format!("NEXUS copy {me} 2025-01-01 10.00 auto.nxsafe")), "{left:?}");
    assert!(left.contains(&"NEXUS copy OTHER 2025-01-01 10.00 auto.nxsafe".into()) && left.contains(&format!("NEXUS copy {me} 2025-01-02 10.00.nxsafe")) && left.contains(&"holidays.nxsafe".into()));
    assert_eq!(left.iter().filter(|n| n.contains(" auto")).count(), 3);
    assert!(c.delete(&h.out.join("holidays.nxsafe").to_string_lossy()).is_err(), "not a copy of NEXUS");
    ago(9);
    assert_eq!(c.state().unwrap()["late"], true);
    // The stick is not there: nothing happens, and nothing is made somewhere else.
    c.settings.change(&json!({ "backup_dir": if cfg!(windows) { r"Q:\nowhere\copies" } else { "/proc/nowhere/copies" } })).unwrap();
    assert!(!c.when_due().unwrap());
    c.every("never", 2, None).unwrap();
    assert!(!c.keyring.has_secret(PASSWORD), "the password goes with the habit");
}

#[test]
fn names_that_say_whose_and_when() {
    let (who, at, auto) = read_name("NEXUS copy REISON-PC 2026-12-24 15.31 auto (2).nxsafe").unwrap();
    assert_eq!((who.as_str(), at.format(STAMP).to_string().as_str(), auto), ("REISON-PC", "2026-12-24 15.31", true));
    assert!(!read_name("NEXUS copy PC di Reison è qui 2026-01-02 03.04.nxsafe").unwrap().2);
    for no in ["NEXUS copy .nxsafe", "NEXUS copy è.nxsafe", "photo.nxsafe", "NEXUS copy PC 2026-13-24 15.31.nxsafe"] {
        assert!(read_name(no).is_none(), "{no}");
    }
}

#[test]
fn folders_find_their_place_on_another_computer() {
    let d = tempfile::tempdir().unwrap();
    let new = d.path().to_string_lossy().into_owned();
    let roofs = [("C:\\Users\\Old\\AppData\\Local\\NEXUS", new.as_str()), ("C:\\Users\\Old", "/home/new")];
    assert_eq!(place_here("C:\\Users\\Old\\AppData\\Local\\NEXUS\\Converted", &roofs, "x"), d.path().join("Converted").to_string_lossy());
    assert_eq!(place_here("C:/Users/Old/Downloads/NEXUS", &roofs, "x").replace('\\', "/"), "/home/new/Downloads/NEXUS");
    assert_eq!(place_here("C:\\Users\\Older\\Downloads", &roofs, "mine"), "mine", "a name that only begins the same is somebody else");
    let there = d.path().join("elsewhere").to_string_lossy().into_owned();
    assert_eq!(place_here(&there, &roofs, "mine"), there);
}
