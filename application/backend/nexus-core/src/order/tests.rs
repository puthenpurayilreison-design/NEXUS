use super::*;

fn write(dir: &Path, name: &str, body: &str) {
    let p = dir.join(name);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, body).unwrap();
}
fn read(dir: &Path, name: &str) -> String {
    std::fs::read_to_string(dir.join(name)).unwrap_or_else(|_| "(nothing)".into())
}
fn all(dir: &Path) -> Vec<String> {
    let mut out = vec![];
    let mut open = vec![dir.to_path_buf()];
    while let Some(d) = open.pop() {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            if e.path().is_dir() { open.push(e.path()); } else { out.push(slash(e.path().strip_prefix(dir).unwrap())); }
        }
    }
    out.sort();
    out
}
fn desk() -> (tempfile::TempDir, PathBuf, OrderManager) {
    let d = tempfile::tempdir().unwrap();
    let files = d.path().join("Scaricati");
    std::fs::create_dir(&files).unwrap();
    let m = OrderManager::new(Database::open(&d.path().join("x.db")).unwrap());
    (d, files, m)
}
fn moves(list: &[(&str, &str)]) -> Vec<Move> {
    list.iter().map(|(a, b)| Move { from: a.to_string(), to: b.to_string() }).collect()
}

#[test]
fn a_folder_is_looked_at() {
    let (_d, f, _) = desk();
    for n in ["IMG-20240512-WA0001.jpg", "tesina.docx", "film.mp4.crdownload", ".nascosto", "Collegamento.lnk", "desktop.ini", "Scuola/orario.pdf"] {
        write(&f, n, n);
    }
    let l = look(f.to_str().unwrap(), true, false).unwrap();
    assert_eq!(l.files.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["IMG-20240512-WA0001.jpg", "tesina.docx"]);
    assert_eq!((l.files[0].taken.as_deref(), l.files[0].by, l.files[1].taken.as_deref()), (Some("2024-05-12T00:00:00"), Some("name"), None));
    assert_eq!((l.folders, l.left), (vec!["Scuola".to_string()], vec![("Collegamento.lnk".to_string(), "a shortcut"), ("film.mp4.crdownload".to_string(), "still coming")]));
    assert!(look(f.to_str().unwrap(), false, true).unwrap().files.iter().any(|x| x.name == "Scuola/orario.pdf"));
    write(&f, "package.json", "{}");
    assert!(look(f.to_str().unwrap(), false, false).unwrap().careful.is_some());
    for n in ["a.dll", "b.dll", "c.dll"] { write(&f, n, ""); }
    assert!(look(f.to_str().unwrap(), false, false).unwrap_err().to_string().contains("folder of a program"));
}

#[test]
fn folders_that_are_not_yours_are_refused() {
    let home = dirs::home_dir().unwrap();
    let mut bad = vec!["", "Downloads", "/", "/usr/bin", "/etc", "/questa/non/esiste"];
    let h = home.to_string_lossy().into_owned();
    bad.push(&h);
    for p in bad {
        if cfg!(windows) && p.starts_with('/') { continue; }
        assert!(look(p, false, false).is_err(), "{p}");
    }
    let (_d, f, m) = desk();
    write(&f, "a.txt", "a");
    for (a, b) in [("a.txt", "../fuori.txt"), ("a.txt", "/etc/x"), ("../x.db", "a.txt"), ("a.txt", "CON.txt"), ("a.txt", "a?.txt"), ("a.txt", ""), ("a.txt", "b\\c.txt"), ("a.txt", "fine. /x.txt")] {
        assert!(m.apply(f.to_str().unwrap(), "tidy", &moves(&[(a, b)])).is_err(), "{a} {b}");
    }
    assert_eq!(all(&f), ["a.txt"]);
}

#[test]
fn days_in_names() {
    for (n, d) in [
        ("IMG_20240512_102201.jpg", Some("2024-05-12T10:22:01")), ("Screenshot 2024-05-12 at 10.22.01.png", Some("2024-05-12T10:22:01")), ("2023-12-24 cena.jpg", Some("2023-12-24T00:00:00")),
        ("WhatsApp Image 2024-05-12 at 10.22.01 (1).jpeg", Some("2024-05-12T10:22:01")), ("20249912.jpg", None), ("120240512.jpg", None), ("202405121.jpg", None), ("fattura 1234.pdf", None), ("2099-01-01.jpg", None), ("", None),
    ] {
        assert_eq!(day_in(n).as_deref(), d, "{n}");
    }
}

/// Tidy, take back: every file is where it was, with what was in it.
#[test]
fn a_folder_is_tidied_and_put_back() {
    let (_d, f, m) = desk();
    for (n, b) in [("mare.jpg", "1"), ("tesina.pdf", "2"), ("Immagini/mare.jpg", "vecchia"), ("note.txt", "3"), ("Resta.txt", "4")] {
        write(&f, n, b);
    }
    let before = all(&f);
    let r = m.apply(f.to_str().unwrap(), "tidy", &moves(&[("mare.jpg", "Immagini/mare.jpg"), ("tesina.pdf", "Scuola/2026/tesina.pdf"), ("note.txt", "Scuola/note.txt"), ("non c'è.txt", "Scuola/x.txt")])).unwrap();
    assert_eq!((r.done, r.numbered, r.failed.len()), (3, 1, 1), "{:?}", r.failed);
    assert_eq!(all(&f), ["Immagini/mare (2).jpg", "Immagini/mare.jpg", "Resta.txt", "Scuola/2026/tesina.pdf", "Scuola/note.txt"]);
    assert_eq!((read(&f, "Immagini/mare.jpg").as_str(), read(&f, "Immagini/mare (2).jpg").as_str()), ("vecchia", "1"));
    let l = m.rounds().unwrap();
    assert_eq!((l[0]["count"].as_u64(), l[0]["name"].as_str(), l[0]["undone"].as_bool()), (Some(3), Some("Scaricati"), Some(false)));
    // One of them was changed meanwhile, and a new file has the old name of another.
    write(&f, "Scuola/2026/tesina.pdf", "2 con correzioni");
    write(&f, "note.txt", "nuova");
    let u = m.undo(&r.id).unwrap();
    assert_eq!((u["back"].as_u64(), u["left"].as_array().unwrap().len()), (Some(3), 0), "{u}");
    let mut want = before.clone();
    want.push("note (2).txt".into());
    want.sort();
    assert_eq!(all(&f), want);
    assert_eq!((read(&f, "tesina.pdf").as_str(), read(&f, "note.txt").as_str(), read(&f, "note (2).txt").as_str()), ("2 con correzioni", "nuova", "3"));
    // The folders of that round are gone, the one that was there before is not.
    assert!(!f.join("Scuola").exists() && f.join("Immagini").exists());
    assert!(m.undo(&r.id).unwrap_err().to_string().contains("already"));
}

/// Names that change places, only the size of the letters, and two that want the same one.
#[test]
fn many_names_at_once() {
    let (_d, f, m) = desk();
    for n in ["1.txt", "2.txt", "3.txt", "FOTO.JPG", "x.txt", "y.txt"] {
        write(&f, n, n);
    }
    let r = m.apply(f.to_str().unwrap(), "rename", &moves(&[("1.txt", "2.txt"), ("2.txt", "3.txt"), ("3.txt", "1.txt"), ("FOTO.JPG", "foto.jpg"), ("x.txt", "z.txt"), ("y.txt", "Z.txt")])).unwrap();
    assert_eq!((r.done, r.numbered, r.failed.len()), (6, 1, 0), "{:?}", r.failed);
    assert_eq!((read(&f, "2.txt"), read(&f, "3.txt"), read(&f, "1.txt"), read(&f, "foto.jpg"), read(&f, "z.txt"), read(&f, "Z (2).txt")), ("1.txt".into(), "2.txt".into(), "3.txt".into(), "FOTO.JPG".into(), "x.txt".into(), "y.txt".into()));
    assert!(!all(&f).iter().any(|n| n.contains(".nexus")));
    m.undo(&r.id).unwrap();
    for n in ["1.txt", "2.txt", "3.txt", "FOTO.JPG", "x.txt", "y.txt"] {
        assert_eq!(read(&f, n), n);
    }
}

/// The power went away in the middle: the round is written down, some files moved and some not.
#[test]
fn a_round_that_was_cut_off() {
    let (_d, f, m) = desk();
    for n in ["a.txt", "b.txt"] { write(&f, n, n); }
    let r = m.apply(f.to_str().unwrap(), "tidy", &moves(&[("a.txt", "Testi/a.txt"), ("b.txt", "Testi/b.txt")])).unwrap();
    std::fs::rename(f.join("Testi/b.txt"), f.join("b.txt")).unwrap();
    m.db.with_conn(|c| Ok(c.execute("UPDATE order_rounds SET state = 'begun'", [])?)).unwrap();
    let u = m.undo(&r.id).unwrap();
    assert_eq!((u["back"].as_u64(), u["left"].as_array().unwrap().len()), (Some(1), 0));
    assert_eq!(all(&f), ["a.txt", "b.txt"]);
}

#[test]
fn rules_are_kept() {
    let (_d, _, m) = desk();
    assert_eq!(m.rules(None).unwrap(), json!([]));
    let r = json!([{ "words": "logistica, magazzino", "folder": "Scuola/Logistica" }]);
    assert_eq!(m.rules(Some(&r)).unwrap(), r);
    assert!(m.rules(Some(&json!([{ "words": "a", "folder": "../x" }]))).is_err() && m.rules(Some(&json!([{ "words": " ", "folder": "x" }]))).is_err());
    assert_eq!(m.rules(None).unwrap(), r);
}

/// Three thousand files: quick enough to wait for, and back again.
#[test]
fn a_very_full_folder() {
    let (_d, f, m) = desk();
    for i in 0..3000 { std::fs::write(f.join(format!("IMG-2024{:02}{:02}-{i}.jpg", i % 12 + 1, i % 28 + 1)), "x").unwrap(); }
    let t = std::time::Instant::now();
    let l = look(f.to_str().unwrap(), true, false).unwrap();
    assert!(l.files.len() == 3000 && l.files.iter().all(|x| x.by == Some("name")));
    let list: Vec<Move> = l.files.iter().map(|x| Move { from: x.name.clone(), to: format!("{}/{}", &x.taken.as_ref().unwrap()[..7], x.name) }).collect();
    let r = m.apply(f.to_str().unwrap(), "tidy", &list).unwrap();
    assert_eq!((r.done, r.failed.len()), (3000, 0));
    assert_eq!(m.undo(&r.id).unwrap()["back"].as_u64(), Some(3000));
    assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
}
