use super::*;
use axum::{Json, Router, extract::{Path as At, State}, http::StatusCode, response::IntoResponse, routing::{get, post}};

fn virus(dir: &Path) -> Virus {
    Virus::new(CredentialVault::new(dir).unwrap(), StructuredLogger::new(), dir.to_path_buf()).unwrap()
}
async fn ended(v: &Virus) -> Job {
    for _ in 0..4000 {
        let j = v.now();
        if j.state != "working" { return j; }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("it did not end: {:?}", v.now().stage)
}
fn chosen(p: &Path) -> Chosen {
    Chosen { path: p.to_path_buf(), name: p.file_name().unwrap().to_string_lossy().into_owned(), copy: false }
}

#[tokio::test]
async fn a_folder_is_looked_through_and_the_worst_comes_first() {
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("Stuff");
    std::fs::create_dir_all(f.join("in")).unwrap();
    std::fs::write(f.join("note.txt"), "hello").unwrap();
    std::fs::write(f.join("in/bill.pdf.exe"), [b"MZ".to_vec(), vec![0; 100]].concat()).unwrap();
    let v = virus(d.path());
    v.check(vec![chosen(&f)], false).unwrap();
    assert!(v.check(vec![chosen(&f)], false).is_err() || v.now().state != "working", "one look at a time");
    let j = ended(&v).await;
    assert_eq!((j.state.as_str(), j.looked, j.rows.len()), ("done", 2, 2));
    assert_eq!((j.rows[0].name.as_str(), j.rows[0].level, j.rows[0].place.as_str()), ("bill.pdf.exe", Level::Danger, "Stuff/in"));
    assert_eq!(j.rows[1].level, Level::Quiet);
    assert_eq!(j.rows[1].sha256, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    assert!(j.rows.iter().all(|r| r.listed.is_none() && r.virustotal.is_none()), "nobody was asked");
    // Nothing goes without a yes, and nothing that is quiet goes at all.
    assert!(v.bin(j.rows[0].id, false).is_err() && v.bin(j.rows[1].id, true).is_err() && v.send(j.rows[0].id, false).await.is_err());
    std::fs::write(f.join("in/bill.pdf.exe"), "another").unwrap();
    assert!(v.bin(j.rows[0].id, true).unwrap_err().to_string().contains("changed"));
    assert!(v.clear().rows.is_empty());
}

#[test]
fn a_good_seal_explains_what_is_strange() {
    let mut a = Row { seal: Some(Seal::Good { by: "X".into() }), signs: vec![sign(Weight::Odd, "loose"), sign(Weight::Odd, "mines coins"), sign(Weight::Bad, "lie")], ..blank("a.exe".into(), Path::new("/a.exe"), "") };
    weigh(&mut a);
    assert_eq!(a.signs.iter().map(|s| s.weight).collect::<Vec<_>>(), [Weight::Note, Weight::Odd, Weight::Note]);
}

/// Programs, libraries and scripts that thousands of people use every day, as they lie on this computer: not one of them may raise
/// anything. By hand, and on GitHub's Windows at every change: `cargo test no_false_alarm -- --ignored --nocapture`.
#[test]
#[ignore = "reads thousands of files"]
fn no_false_alarm_on_programs_everybody_uses() {
    let roots: &[&str] = if cfg!(windows) { &[r"C:\Program Files", r"C:\Program Files (x86)", r"C:\Windows\System32", r"C:\Windows\SysWOW64", r"C:\Strawberry", r"C:\msys64", r"C:\hostedtoolcache", r"C:\ProgramData\chocolatey"] } else { &["/usr", "/opt", "/home"] };
    let began = std::time::Instant::now();
    let (mut read_, mut programs, mut signed, mut held, mut wrong, mut asked) = (0, 0, 0, 0, vec![], vec![]);
    for root in roots {
        let (all, _) = crate::given::walk_all(Path::new(root), 400_000);
        // Evenly through each place, not only its beginning.
        let all: Vec<_> = all.into_iter().filter(|p| !p.components().any(|c| matches!(c.as_os_str().to_str(), Some("target" | "nexus")))).filter(|p| { let e = signs::ext(&p.to_string_lossy()); signs::runs_by_name(&p.to_string_lossy()) || matches!(e.as_str(), "py" | "pdf" | "zip" | "docx" | "jar" | "so" | "html" | "svg" | "7z" | "rar" | "gz" | "tgz" | "xz" | "bz2" | "cab" | "nupkg" | "whl" | "xpi" | "rtf" | "chm") || e.is_empty() }).collect();
        let step = (all.len() / 6000).max(1);
        for p in all.iter().step_by(step) {
            if began.elapsed() > Duration::from_secs(900) { break; }
            let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
            // An archive is opened as if it had been chosen alone: everything in it is read.
            let alone = signs::packed_by_name(&name) || matches!(signs::ext(&name).as_str(), "nupkg" | "whl");
            let r = read(blank(name, p, ""), Some(p), !alone);
            held += r.inside.as_ref().map_or(0, |i| i.looked);
            read_ += 1;
            programs += usize::from(r.acts);
            signed += usize::from(matches!(r.seal, Some(Seal::Good { .. })));
            let line = || format!("{} {:?}", r.path, r.signs.iter().filter(|s| s.weight > Weight::Note).map(|s| &s.text).collect::<Vec<_>>());
            match r.level { Level::Danger => wrong.push(line()), Level::Watch => asked.push(line()), _ => {} }
        }
    }
    println!("::notice title=Virus Total, false alarms::{read_} files read in {} s and {held} more inside archives, {programs} of them can act, {signed} signed: {} false alarms, {} questions", began.elapsed().as_secs(), wrong.len(), asked.len());
    for l in asked.iter().take(30) { println!("question: {l}"); }
    assert!(wrong.is_empty() && asked.is_empty(), "false alarms {}: {:#?} questions {}: {:#?}", wrong.len(), &wrong[..wrong.len().min(20)], asked.len(), &asked[..asked.len().min(20)]);
}

/// A VirusTotal and a CIRCL of our own, on this computer.
#[tokio::test]
async fn others_are_asked_with_the_fingerprint_alone_and_the_file_goes_only_when_told() {
    type Heard = Arc<Mutex<Vec<String>>>;
    async fn vt_file(State(h): State<Heard>, At(sha): At<String>, head: axum::http::HeaderMap) -> axum::response::Response {
        if head.get("x-apikey").and_then(|k| k.to_str().ok()) != Some(&"a".repeat(64)) { return StatusCode::UNAUTHORIZED.into_response(); }
        h.lock().unwrap().push(format!("ask {sha}"));
        StatusCode::NOT_FOUND.into_response()
    }
    async fn vt_take(State(h): State<Heard>, body: axum::body::Bytes) -> Json<Value> {
        let t = String::from_utf8_lossy(&body).into_owned();
        h.lock().unwrap().push(format!("file {}", if t.contains("PRIVATE NAME") { "with its name" } else if t.contains("file.exe") { "without its name" } else { "?" }));
        Json(json!({ "data": { "id": "look-1" } }))
    }
    let heard = Heard::default();
    let app = Router::new()
        .route("/vt/files/{sha}", get(vt_file))
        .route("/vt/files", post(vt_take))
        .route("/vt/analyses/{id}", get(|| async { Json(json!({ "data": { "attributes": { "status": "completed", "date": 1, "stats": { "malicious": 5, "suspicious": 1, "undetected": 60, "harmless": 0, "timeout": 2 }, "results": { "Zeta": { "category": "malicious", "engine_name": "Zeta", "result": "Trojan.X" }, "Alfa": { "category": "undetected", "result": null } } } } })) }))
        .route("/circl/lookup/sha256/{sha}", get(|| async { Json(json!({ "FileName": "./usr/bin/tool", "source": "NSRL", "hashlookup:trust": 60 })) }))
        .with_state(heard.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    unsafe {
        std::env::set_var("NEXUS_VT_API", format!("{at}/vt"));
        std::env::set_var("NEXUS_CIRCL_API", format!("{at}/circl"));
    }
    let d = tempfile::tempdir().unwrap();
    let f = d.path().join("PRIVATE NAME.pdf.exe");
    std::fs::write(&f, [b"MZ".to_vec(), vec![0; 100]].concat()).unwrap();
    let v = virus(d.path());
    assert!(v.handle("virus_key_save", &json!({ "key": "short" })).await.is_err());
    assert!(v.handle("virus_key_save", &json!({ "key": "b".repeat(64) })).await.unwrap_err().to_string().contains("does not accept"));
    v.handle("virus_key_save", &json!({ "key": "a".repeat(64) })).await.unwrap();
    v.check(vec![chosen(&f)], true).unwrap();
    let j = ended(&v).await;
    let r = &j.rows[0];
    assert_eq!((r.listed.as_ref().unwrap().name.as_str(), r.listed.as_ref().unwrap().state.as_str()), ("tool", "known"));
    assert_eq!(r.virustotal.as_ref().unwrap().state, "unknown");
    assert!(heard.lock().unwrap().iter().all(|h| h.starts_with("ask ")), "no file has left");
    v.send(r.id, true).await.unwrap();
    let mut o = None;
    for _ in 0..200 {
        o = v.now().rows[0].virustotal.clone().filter(|o| o.state != "waiting");
        if o.is_some() { break; }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let o = o.unwrap();
    assert_eq!((o.bad, o.odd, o.of, o.names.clone()), (5, 1, 66, vec![("Zeta".to_string(), "Trojan.X".to_string())]), "{}", o.why);
    assert!(heard.lock().unwrap().contains(&"file without its name".to_string()), "{:?}", heard.lock().unwrap());
    v.handle("virus_key_delete", &json!({})).await.unwrap();
    assert_eq!(v.handle("virus_key", &json!({})).await.unwrap()["there"], false);
}

#[tokio::test]
async fn this_computer_is_looked_through_to_the_end() {
    let d = tempfile::tempdir().unwrap();
    let v = virus(d.path());
    v.sweep(false).unwrap();
    let j = ended(&v).await;
    assert_eq!(j.state, "done");
    assert!(j.places.iter().all(|p| matches!(p.state.as_str(), "done" | "none" | "closed")), "{:?}", j.places);
    for r in j.rows.iter().filter(|r| r.level >= Level::Watch) { println!("{:?} {} {} {:?}", r.level, r.place, r.path, r.signs); }
}

/// On a real Windows (GitHub's): its own answers, not samples of them.
#[cfg(windows)]
#[tokio::test]
async fn windows_itself_answers() {
    if std::env::var_os("WINEPREFIX").is_some() {
        return;
    }
    let edge = ["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(std::env::var_os).map(|p| PathBuf::from(p).join(r"Microsoft\Edge\Application\msedge.exe")).find(|p| p.is_file()).expect("Edge is on every Windows");
    assert!(matches!(trust::seal(&edge), Some(Seal::Good { by }) if by.contains("Microsoft")), "{:?}", trust::seal(&edge));
    assert_eq!(trust::seal(&std::env::current_exe().unwrap()), Some(Seal::None));
    let d = tempfile::tempdir().unwrap();
    let changed = d.path().join("edge.exe");
    let mut b = std::fs::read(&edge).unwrap();
    let at = b.len() / 3;
    b[at] ^= 0xFF;
    std::fs::write(&changed, b).unwrap();
    assert_eq!(trust::seal(&changed), Some(Seal::Broken));
    for (place, least) in [("tasks", 20), ("services", 100), ("running", 10)] {
        match places::visit(place) {
            Seen::Spots(spots, looked) => {
                assert!(looked >= least, "{place}: only {looked}");
                assert!(spots.iter().all(|s| !s.signs.iter().any(|x| x.weight == Weight::Bad)), "{place}: {:?}", spots.iter().filter(|s| s.signs.iter().any(|x| x.weight == Weight::Bad)).collect::<Vec<_>>());
            }
            _ => panic!("{place} could not be read"),
        }
    }
    // The trial file every scanner knows. Where Defender is switched off it says so; what it may never say is that there is nothing.
    let trial = d.path().join("trial.com");
    let said = match std::fs::write(&trial, signs::trial()) {
        Ok(()) => defender::ask(&trial, Duration::from_secs(240)).await,
        Err(_) => return,
    };
    println!("Windows Defender: {said:?}");
    assert!(said != Said::Clean || !trial.exists(), "Defender found nothing in the trial file");
}
