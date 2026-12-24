use super::*;

#[test]
fn what_the_system_needs_is_never_ended() {
    for n in ["csrss.exe", "SVCHOST.EXE", "explorer.exe", "lsass", "MsMpEng.exe", "systemd"] { assert!(kept(n, &[4], 1).is_some(), "{n}"); }
    assert!(kept("NEXUS-1.0.0.73.exe", &[4], 1).is_some() && kept("notepad.exe", &[4, 7], 7).is_some() && kept("msedgewebview2.exe", &[4], 1).is_some());
    for n in ["chrome.exe", "notepad.exe", "Discord.exe", "systematics.exe"] { assert_eq!(kept(n, &[4], 1), None, "{n}"); }
    assert!(end("systemd").is_err() && rpc("program_end", &json!({ "name": "nothing-of-that-name" })).is_err(), "and nothing without a yes");
}

#[cfg(unix)]
#[test]
fn a_program_is_closed_or_ended() {
    use std::os::unix::process::ExitStatusExt;
    // A shell that waits for a word, under a name of its own, so that only this one is meant. (`sleep` of a new Ubuntu is one program with
    // many names: under another name it does nothing.)
    let d = tempfile::tempdir().unwrap();
    let me = format!("nx{}", std::process::id());
    let file = d.path().join(&me);
    std::fs::copy(std::fs::canonicalize("/bin/sh").unwrap(), &file).unwrap();
    let go = || { let c = std::process::Command::new(&file).args(["-c", "read x; :"]).stdin(std::process::Stdio::piped()).spawn().unwrap(); for _ in 0..200 { if look(&me).is_ok_and(|p| p.pids.contains(&c.id())) { break; } std::thread::sleep(std::time::Duration::from_millis(20)); } c };
    let (mut a, mut b) = (go(), go());
    let p = look(&me).unwrap();
    assert_eq!((p.pids.len(), p.stuck, p.kept), (2, false, None));
    assert!(p.path.unwrap().ends_with(&me));
    unsafe { libc::kill(b.id() as i32, libc::SIGSTOP) };
    std::thread::sleep(std::time::Duration::from_millis(60));
    assert!(look(&me).unwrap().stuck && stuck().contains(&b.id()));
    assert_eq!(close(&me).unwrap(), 2);
    assert_eq!(a.wait().unwrap().signal(), Some(libc::SIGTERM));
    // The stuck one hears nothing: it has to be ended.
    assert_eq!(rpc("program_end", &json!({ "name": me, "confirmed": true })).unwrap(), json!({ "ended": 1, "kept": 0 }));
    assert_eq!(b.wait().unwrap().signal(), Some(libc::SIGKILL));
    assert_eq!(rpc("program_look", &json!({ "name": me })).unwrap(), Value::Null);
}

#[test]
fn only_what_nexus_has_started_steps_back() {
    let all: Vec<(u32, u32, String)> = [(0, 0, ""), (4, 0, "System"), (10, 4, "NEXUS.exe"), (11, 10, "ffmpeg.exe"), (12, 10, "yt-dlp.exe"), (13, 12, "ffmpeg.exe"), (14, 10, "msedgewebview2.exe"), (20, 4, "game.exe"), (21, 20, "ffmpeg.exe"), (10, 13, "NEXUS.exe")]
        .into_iter().map(|(p, q, n)| (p, q, n.to_string())).collect();
    let mut got = mine(&all, 10);
    got.sort();
    assert_eq!(got.iter().map(|(p, n)| (*p, n.as_str())).collect::<Vec<_>>(), [(11, "ffmpeg"), (12, "yt-dlp"), (13, "ffmpeg"), (14, "msedgewebview2")]);
}

#[test]
fn the_system_tells_who_started_whom() {
    let sleep = if cfg!(windows) { ("ping", vec!["-n", "20", "127.0.0.1"]) } else { ("sleep", vec!["20"]) };
    let mut child = crate::std_cmd_no_window(sleep.0).args(sleep.1).stdout(std::process::Stdio::null()).spawn().unwrap();
    let mine = mine(&sys::parents(), std::process::id());
    let there = mine.iter().any(|(p, _)| *p == child.id());
    // Aside and back: it goes on living.
    sys::turn(child.id(), true);
    sys::turn(child.id(), false);
    let alive = child.try_wait().unwrap().is_none();
    let _ = child.kill();
    let _ = child.wait();
    assert!(there, "{mine:?}");
    assert!(alive);
}
