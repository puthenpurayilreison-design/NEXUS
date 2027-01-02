//! Virus Total › Check this PC: the places where viruses, trojans and miners settle down. Everything that starts by itself, what is
//! running now, the folders where programs land without being installed, the extensions of the browsers, and what was changed in
//! Windows to keep them there. Nothing is run and nothing is changed; what cannot be read is said.

use super::signs::{Sign, Weight, ext, runs_by_name, sign};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// A program or a file that stands in one of the places.
#[derive(Debug, Clone)]
pub struct Spot {
    pub place: &'static str,
    pub name: String,
    pub path: Option<PathBuf>,
    /// The whole line it is started with, where there is one.
    pub line: String,
    pub signs: Vec<Sign>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Place {
    pub id: String,
    /// waiting | looking | done | closed (it could not be read) | none (there is no such place on this computer)
    pub state: String,
    pub looked: usize,
    /// Things in it that need a look.
    pub odd: usize,
    pub why: String,
}
pub const PLACES: &[&str] = &["running", "startup", "tasks", "services", "hooks", "temp", "downloads", "appdata", "browsers"];

pub enum Seen {
    Spots(Vec<Spot>, usize),
    #[cfg_attr(not(windows), allow(dead_code))]
    Closed(&'static str),
    Nowhere,
}

pub fn visit(place: &'static str) -> Seen {
    match place {
        "running" => running(),
        "startup" => startup(),
        "tasks" => tasks(),
        "services" => services(),
        "hooks" => hooks(),
        "temp" => folders(place, &temps(), 3),
        "downloads" => folders(place, &dirs::download_dir().into_iter().collect::<Vec<_>>(), 2),
        "appdata" => folders(place, &homes(), 1),
        "browsers" => browsers(),
        _ => Seen::Nowhere,
    }
}

fn spot(place: &'static str, name: impl Into<String>, path: Option<PathBuf>, line: impl Into<String>, signs: Vec<Sign>) -> Spot {
    Spot { place, name: name.into(), path, line: line.into(), signs }
}

/// A test tells its own places: `NEXUS_VIRUS_HOME` stands for the folder of the user.
fn temps() -> Vec<PathBuf> {
    let mut all = vec![std::env::temp_dir()];
    if cfg!(windows) {
        all.extend([r"C:\Windows\Temp", r"C:\Users\Public"].map(PathBuf::from));
    } else {
        all.extend(["/var/tmp", "/dev/shm"].map(PathBuf::from));
    }
    all.dedup();
    all
}
fn homes() -> Vec<PathBuf> {
    if cfg!(windows) {
        ["APPDATA", "LOCALAPPDATA", "ProgramData"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect()
    } else {
        [dirs::data_local_dir(), dirs::config_dir()].into_iter().flatten().collect()
    }
}

/// Programs and scripts that lie in a folder, `deep` folders down. NEXUS' own folder is not looked at.
fn folders(place: &'static str, roots: &[PathBuf], deep: usize) -> Seen {
    const MOST: usize = 400;
    let (began, mut out, mut looked, mut any) = (Instant::now(), vec![], 0, false);
    let mut todo: Vec<(PathBuf, usize)> = roots.iter().map(|r| (r.clone(), deep)).collect();
    while let Some((dir, left)) = todo.pop() {
        let Ok(list) = std::fs::read_dir(&dir) else { continue };
        any = true;
        for e in list.flatten() {
            if out.len() >= MOST || began.elapsed() > Duration::from_secs(20) {
                return Seen::Spots(out, looked);
            }
            let Ok(t) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if t.is_dir() && left > 0 && !name.eq_ignore_ascii_case("nexus") {
                todo.push((e.path(), left - 1));
            } else if t.is_file() {
                looked += 1;
                if runs_by_name(&name) && ext(&name) != "dll" {
                    let mut signs = vec![];
                    // Programs are installed in a folder of their own. One that lies loose where settings are kept put itself there.
                    if place == "appdata" && left == deep {
                        signs.push(sign(Weight::Odd, "It lies loose among the settings of other programs, where programs do not belong"));
                    }
                    out.push(spot(place, name, Some(e.path()), "", signs));
                }
            }
        }
    }
    if any { Seen::Spots(out, looked) } else { Seen::Nowhere }
}

// ───────────────────────────── a line that starts something ─────────────────────────────

/// Words that take their work from the line itself, so the program on it says nothing.
const LENT: &[&str] = &["powershell", "pwsh", "cmd", "wscript", "cscript", "mshta", "rundll32", "regsvr32", "msbuild", "installutil", "certutil", "curl", "bash", "sh", "python", "python3"];

/// The program on the line is only lent: what it is, and who signed it, says nothing about the line.
pub fn lent(path: &Path) -> bool {
    path.file_stem().is_some_and(|s| LENT.contains(&s.to_string_lossy().to_lowercase().as_str()))
}

/// What a line starts, and what is strange about it.
pub fn of_line(line: &str) -> (Option<PathBuf>, Vec<Sign>) {
    let full = crate::analyzer::line_opened(line);
    let path = crate::analyzer::program_of_line(&full);
    let (low, mut signs) = (full.to_lowercase(), vec![]);
    let who = path.as_ref().and_then(|p| p.file_stem()).map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    if LENT.contains(&who.as_str()) {
        let web = low.contains("http://") || low.contains("https://");
        let sealed = ["-enc", "-e jab", "frombase64", "vbscript:", "javascript:"].iter().any(|w| low.contains(w));
        let hidden = sealed || ["-w hidden", "-windowstyle hidden", "-w 1 "].iter().any(|w| low.contains(w));
        if web && sealed {
            signs.push(sign(Weight::Bad, format!("It makes {who} fetch something from the internet, out of sight, every time")));
        } else if sealed || web && hidden {
            signs.push(sign(Weight::Odd, format!("It makes {who} do something it does not show")));
        } else if web {
            signs.push(sign(Weight::Odd, format!("It makes {who} fetch something from the internet")));
        }
    }
    if let Some(p) = &path {
        if let Some(s) = odd_home(p) {
            signs.push(s);
        }
    }
    (path, signs)
}
fn odd_home(p: &Path) -> Option<Sign> {
    let low = p.to_string_lossy().to_lowercase().replace('\\', "/");
    let here = |w: &str| low.contains(w);
    (here("/appdata/local/temp/") || here("/windows/temp/") || here("/users/public/") || here("$recycle.bin") || low.starts_with("/tmp/") || low.starts_with("/var/tmp/") || low.starts_with("/dev/shm/"))
        .then(|| sign(Weight::Odd, "It starts from a folder for things that are thrown away. Installed programs do not"))
}

fn startup() -> Seen {
    let mut out = vec![];
    for a in crate::analyzer::PcAnalyzer::list_startup_apps().unwrap_or_default() {
        let (path, mut signs) = of_line(&a.command);
        if !a.enabled {
            signs.push(sign(Weight::Note, "It is switched off"));
        }
        out.push(spot("startup", a.name, path, a.command, signs));
    }
    #[cfg(windows)]
    for hive in ["HKCU", "HKLM"] {
        for key in [r"Software\Microsoft\Windows\CurrentVersion\RunOnce", r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer\Run"] {
            for (name, line) in crate::analyzer::win32_ffi::enum_reg_string_values(&format!("{hive}\\{key}")) {
                let (path, signs) = of_line(&line);
                out.push(spot("startup", name, path, line, signs));
            }
        }
    }
    let n = out.len();
    Seen::Spots(out, n)
}

// ───────────────────────────── tasks and services ─────────────────────────────

fn unescaped(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}
/// `schtasks /query /xml ONE`: a comment with the name, then the task. The same in every language.
#[cfg_attr(not(windows), allow(dead_code))]
fn read_tasks(xml: &str) -> Vec<(String, String)> {
    let inner = |t: &str, tag: &str| t.split_once(&format!("<{tag}>")).and_then(|(_, r)| r.split_once(&format!("</{tag}>"))).map(|(v, _)| unescaped(v.trim())).unwrap_or_default();
    let mut out = vec![];
    for part in xml.split("<!--").skip(1) {
        let Some((name, rest)) = part.split_once("-->") else { continue };
        for x in rest.split("<Exec>").skip(1).chain(rest.split("<Exec ").skip(1)) {
            let x = x.split("</Exec>").next().unwrap_or(x);
            let (c, a) = (inner(x, "Command"), inner(x, "Arguments"));
            if !c.is_empty() {
                let c = if c.contains(' ') && !c.starts_with('"') { format!("\"{c}\"") } else { c };
                out.push((name.trim().to_string(), format!("{c} {a}").trim().to_string()));
            }
        }
    }
    out
}
/// `reg query … /s /v Name`: the key on a line of its own, its value under it.
#[cfg_attr(not(windows), allow(dead_code))]
fn read_reg(text: &str, value: &str) -> Vec<(String, String)> {
    let (mut out, mut key) = (vec![], String::new());
    for l in text.lines() {
        if l.starts_with("HKEY_") {
            key = l.trim().rsplit('\\').next().unwrap_or("").to_string();
        } else if let Some(v) = l.trim_start().strip_prefix(value).filter(|r| r.starts_with([' ', '\t'])) {
            if let Some((_, v)) = v.trim_start().split_once("_SZ") {
                out.push((key.clone(), v.trim().to_string()));
            }
        }
    }
    out
}
#[cfg(windows)]
fn told(program: &str, args: &[&str]) -> Option<String> {
    let o = crate::std_cmd_no_window(program).args(args).output().ok()?;
    let b = o.stdout;
    if b.is_empty() {
        return None;
    }
    // Some versions of Windows answer in UTF-16.
    Some(if b.starts_with(&[0xFF, 0xFE]) || b.iter().skip(1).step_by(2).take(40).all(|c| *c == 0) {
        String::from_utf16_lossy(&b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())
    } else {
        String::from_utf8_lossy(&b).into_owned()
    })
}
/// Windows' own things stay out: they lie where only Windows may write.
#[cfg(windows)]
fn of_windows(path: &Option<PathBuf>, signs: &[Sign]) -> bool {
    signs.is_empty() && path.as_ref().is_some_and(|p| {
        let p = p.to_string_lossy().to_lowercase();
        p.starts_with(r"c:\windows\") && !p.contains(r"\temp\") || p.starts_with("system32") || p.starts_with(r"\systemroot\")
    })
}

#[cfg(windows)]
fn tasks() -> Seen {
    let Some(xml) = told("schtasks", &["/query", "/xml", "ONE"]) else { return Seen::Closed("Windows did not show its tasks") };
    let all = read_tasks(&xml);
    let looked = all.len();
    Seen::Spots(all.into_iter().map(|(name, line)| { let (p, s) = of_line(&line); spot("tasks", name.trim_start_matches('\\').to_string(), p, line, s) }).filter(|s| !of_windows(&s.path, &s.signs)).collect(), looked)
}
#[cfg(windows)]
fn services() -> Seen {
    let Some(t) = told("reg", &["query", r"HKLM\SYSTEM\CurrentControlSet\Services", "/s", "/v", "ImagePath"]) else { return Seen::Closed("Windows did not show its services") };
    let all = read_reg(&t, "ImagePath");
    let looked = all.len();
    Seen::Spots(all.into_iter().filter(|(_, l)| !l.to_lowercase().trim_start_matches(r"\??\").starts_with("system32")).map(|(name, line)| { let line = line.trim_start_matches(r"\??\").to_string(); let (p, s) = of_line(&line); spot("services", name, p, line, s) }).filter(|s| !of_windows(&s.path, &s.signs)).collect(), looked)
}
#[cfg(not(windows))]
fn tasks() -> Seen {
    // What cron does for this person, and the timers of systemd.
    let text = crate::std_cmd_no_window("crontab").arg("-l").output().ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let out: Vec<Spot> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#') && !l.contains('=') )
        .filter_map(|l| {
            let line = if l.starts_with('@') { l.split_once(char::is_whitespace)?.1.to_string() } else { l.split_whitespace().skip(5).collect::<Vec<_>>().join(" ") };
            let (p, s) = of_line(&line);
            Some(spot("tasks", line.chars().take(60).collect::<String>(), p, line, s))
        })
        .collect();
    let n = out.len();
    Seen::Spots(out, n)
}
#[cfg(not(windows))]
fn services() -> Seen {
    let Some(dir) = dirs::config_dir().map(|d| d.join("systemd/user")).filter(|d| d.is_dir()) else { return Seen::Nowhere };
    let out: Vec<Spot> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "service"))
        .filter_map(|e| {
            let t = std::fs::read_to_string(e.path()).ok()?;
            let line = t.lines().find_map(|l| l.trim().strip_prefix("ExecStart="))?.trim_start_matches(['-', '@', '+', '!']).to_string();
            let (p, s) = of_line(&line);
            Some(spot("services", e.file_name().to_string_lossy().into_owned(), p, line, s))
        })
        .collect();
    let n = out.len();
    Seen::Spots(out, n)
}

// ───────────────────────────── what was changed in the system ─────────────────────────────

/// Sites a virus keeps you away from, so that nobody helps you.
const HELP: &[&str] = &["virustotal.com", "malwarebytes.com", "kaspersky.com", "avast.com", "avg.com", "bitdefender.com", "eset.com", "norton.com", "mcafee.com", "sophos.com", "drweb.com", "avira.com"];
fn read_hosts(text: &str) -> (Vec<Sign>, usize) {
    let (mut away, mut n) = (vec![], 0);
    for l in text.lines() {
        let mut w = l.split('#').next().unwrap_or("").split_whitespace();
        let Some(_to) = w.next() else { continue };
        for h in w {
            n += 1;
            // The site itself. Lists against advertising name the counters of the same makers: "analytics.avast.com".
            let h = h.to_lowercase();
            if HELP.contains(&h.trim_start_matches("www.")) {
                away.push(h.to_string());
            }
        }
    }
    away.sort();
    away.dedup_by(|a, b| a.trim_start_matches("www.") == b.trim_start_matches("www."));
    (away.first().filter(|_| away.len() > 1).map(|h| sign(Weight::Bad, format!("It keeps this computer away from sites that help against viruses, such as {h}"))).into_iter().collect(), n)
}
fn hosts_file() -> PathBuf {
    if cfg!(windows) { PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join(r"System32\drivers\etc\hosts") } else { "/etc/hosts".into() }
}

fn hooks() -> Seen {
    let (mut out, mut looked) = (vec![], 0);
    let hosts = hosts_file();
    if let Ok(t) = std::fs::read_to_string(&hosts) {
        let (signs, n) = read_hosts(&t);
        looked += n;
        if !signs.is_empty() {
            out.push(spot("hooks", "The list of addresses (hosts)", Some(hosts), "", signs));
        }
    }
    #[cfg(windows)]
    {
        use crate::analyzer::win32_ffi::{enum_reg_string_values, query_reg_value};
        let logon = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";
        for (value, usual) in [("Shell", "explorer.exe"), ("Userinit", "userinit.exe")] {
            looked += 1;
            if let Some(v) = query_reg_value(logon, value) {
                let odd: Vec<&str> = v.split(',').map(str::trim).filter(|p| !p.is_empty() && !p.trim_matches('"').to_lowercase().ends_with(usual)).collect();
                if let Some(first) = odd.first() {
                    let (p, mut s) = of_line(first);
                    s.insert(0, sign(Weight::Bad, "It was hung onto the sign-in of Windows, where only Windows itself belongs"));
                    out.push(spot("hooks", format!("Sign-in ({value})"), p, v.clone(), s));
                }
            }
        }
        if let Some(v) = query_reg_value(r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Windows", "AppInit_DLLs").filter(|v| !v.trim().is_empty()) {
            out.push(spot("hooks", "Loaded into every program (AppInit)", None, v, vec![sign(Weight::Odd, "It is loaded into every program that has a window")]));
        }
        if let Some(t) = told("reg", &["query", r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options", "/s", "/v", "Debugger"]) {
            for (name, line) in read_reg(&t, "Debugger") {
                looked += 1;
                let (p, mut s) = of_line(&line);
                s.insert(0, sign(Weight::Odd, format!("It starts in the place of {name}. Some tools do that on purpose, viruses to hide or to stop an antivirus")));
                out.push(spot("hooks", format!("Instead of {name}"), p, line, s));
            }
        }
        for (kind, what) in [("Paths", "folder"), ("Processes", "program"), ("Extensions", "kind of file")] {
            for (name, _) in enum_reg_string_values(&format!(r"HKLM\SOFTWARE\Microsoft\Windows Defender\Exclusions\{kind}")) {
                looked += 1;
                out.push(spot("hooks", name.clone(), Some(PathBuf::from(&name)).filter(|p| p.is_file()), "", vec![sign(Weight::Odd, format!("Windows Defender was told to leave this {what} alone. If it was not you, a virus did it"))]));
            }
        }
        let off = [r"HKLM\SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", r"HKLM\SOFTWARE\Microsoft\Windows Defender\Real-Time Protection"].iter().any(|k| query_reg_value(k, "DisableRealtimeMonitoring").as_deref() == Some("1"));
        looked += 1;
        if off {
            out.push(spot("hooks", "Windows Defender", None, "", vec![sign(Weight::Odd, "Its protection while you work is switched off. Another antivirus does that, or a virus")]));
        }
    }
    Seen::Spots(out, looked)
}

// ───────────────────────────── what is running ─────────────────────────────

/// Programs of Windows that viruses like to be called, and the only folder they live in.
const NAMES: &[&str] = &["svchost", "csrss", "lsass", "services", "winlogon", "wininit", "smss", "spoolsv", "dwm", "taskhostw", "conhost", "runtimebroker", "dllhost", "sihost", "ctfmon", "fontdrvhost"];
fn pretends(path: &Path) -> bool {
    let (low, stem) = (path.to_string_lossy().to_lowercase(), path.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default());
    NAMES.contains(&stem.as_str()) && low.ends_with(".exe") && !low.contains(r"\windows\system32\") && !low.contains(r"\windows\syswow64\") && !low.contains(r"\windows\winsxs\")
}
/// Time of the processor each one has used, in seconds.
fn clocks() -> Vec<(u32, String, f64)> {
    #[cfg(windows)]
    return crate::readings::processes().into_iter().map(|(p, n, t, _)| (p, n, t as f64 / 1e7)).collect();
    #[cfg(not(windows))]
    std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p: u32 = e.file_name().to_str()?.parse().ok()?;
            let s = std::fs::read_to_string(e.path().join("stat")).ok()?;
            let (head, rest) = s.rsplit_once(')')?;
            let w: Vec<&str> = rest.split_whitespace().collect();
            let t: f64 = w.get(11)?.parse::<f64>().ok()? + w.get(12)?.parse::<f64>().ok()?;
            Some((p, head.split_once('(')?.1.to_string(), t / 100.0))
        })
        .collect()
}
const LOOK: Duration = Duration::from_secs(4);
fn running() -> Seen {
    let before: HashMap<u32, f64> = clocks().into_iter().map(|(p, _, t)| (p, t)).collect();
    // The card compares two readings as well.
    let _ = crate::gpu_counter::sample();
    let began = Instant::now();
    std::thread::sleep(LOOK);
    let now = clocks();
    let (secs, cores) = (began.elapsed().as_secs_f64(), std::thread::available_parallelism().map_or(1, |n| n.get()) as f64);
    let card: HashMap<u32, f32> = crate::gpu_counter::sample().into_iter().flat_map(|c| c.processes).fold(HashMap::new(), |mut m, (p, n)| { *m.entry(p).or_default() += n; m });
    let me = std::process::id();
    // One row for a program, however many parts it has.
    let mut all: HashMap<PathBuf, (String, f64, f32)> = HashMap::new();
    for (pid, name, t) in &now {
        if *pid == me {
            continue;
        }
        let Some(path) = crate::programs::file_of(*pid).map(PathBuf::from) else { continue };
        let e = all.entry(path).or_insert_with(|| (name.clone(), 0.0, 0.0));
        e.1 += before.get(pid).map_or(0.0, |b| (t - b).max(0.0) / secs / cores * 100.0);
        e.2 += card.get(pid).copied().unwrap_or(0.0);
    }
    let out = all
        .into_iter()
        .filter_map(|(path, (name, cpu, gpu))| {
            let mut signs = vec![];
            if pretends(&path) {
                signs.push(sign(Weight::Bad, "It has the name of a part of Windows, but does not live where Windows does"));
            }
            signs.extend(odd_home(&path));
            if path.to_string_lossy().ends_with(" (deleted)") {
                signs.push(sign(Weight::Odd, "It is running, and its file was deleted"));
            }
            let works = [(cpu >= 40.0).then(|| format!("{cpu:.0}% of the processor")), (gpu >= 60.0).then(|| format!("{:.0}% of the graphics card", gpu.min(100.0)))].into_iter().flatten().collect::<Vec<_>>();
            let heavy = !works.is_empty();
            if heavy {
                signs.push(sign(Weight::Note, format!("While NEXUS looked it used {}. Miners do that all the time, games and films as well", works.join(" and "))));
            }
            // Windows and what is installed properly is not a find, unless something is strange.
            let low = path.to_string_lossy().to_lowercase();
            let installed = low.starts_with(r"c:\windows\") || low.contains(r"\windowsapps\") || low.starts_with(r"c:\program files") || ["/usr/", "/opt/", "/lib/", "/bin/", "/sbin/", "/snap/"].iter().any(|r| low.starts_with(r));
            (!installed || signs.iter().any(|s| s.weight > Weight::Note) || heavy).then(|| spot("running", name, Some(path), "", signs))
        })
        .collect();
    Seen::Spots(out, now.len())
}

// ───────────────────────────── browsers ─────────────────────────────

fn browsers() -> Seen {
    let roots: Vec<(&str, PathBuf)> = if cfg!(windows) {
        let at = |v: &str, p: &str| std::env::var_os(v).map(|b| PathBuf::from(b).join(p));
        [("Chrome", at("LOCALAPPDATA", r"Google\Chrome\User Data")), ("Edge", at("LOCALAPPDATA", r"Microsoft\Edge\User Data")), ("Brave", at("LOCALAPPDATA", r"BraveSoftware\Brave-Browser\User Data")), ("Vivaldi", at("LOCALAPPDATA", r"Vivaldi\User Data")), ("Opera", at("APPDATA", r"Opera Software\Opera Stable")), ("Opera GX", at("APPDATA", r"Opera Software\Opera GX Stable"))].into_iter().filter_map(|(n, p)| Some((n, p?))).collect()
    } else {
        dirs::config_dir().map(|c| vec![("Chrome", c.join("google-chrome")), ("Chromium", c.join("chromium")), ("Brave", c.join("BraveSoftware/Brave-Browser"))]).unwrap_or_default()
    };
    let (mut out, mut looked, mut any) = (vec![], 0, false);
    for (browser, root) in roots {
        // Opera keeps its one profile at the top, the others one folder down.
        let profiles = std::iter::once(root.clone()).chain(std::fs::read_dir(&root).into_iter().flatten().flatten().map(|e| e.path()));
        for dir in profiles.map(|p| p.join("Extensions")).filter(|p| p.is_dir()) {
            any = true;
            for id in std::fs::read_dir(&dir).into_iter().flatten().flatten().filter(|e| e.path().is_dir()) {
                let Some(m) = std::fs::read_dir(id.path()).into_iter().flatten().flatten().map(|e| e.path().join("manifest.json")).find(|p| p.is_file()) else { continue };
                let Some(v) = std::fs::read_to_string(&m).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(t.trim_start_matches('\u{feff}')).ok()) else { continue };
                looked += 1;
                let signs = of_extension(&v);
                if signs.iter().any(|s| s.weight > Weight::Note) {
                    out.push(spot("browsers", format!("{} in {browser}", name_of(&v, &m)), Some(m), "", signs));
                }
            }
        }
    }
    let fox = if cfg!(windows) { std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(r"Mozilla\Firefox\Profiles")) } else { dirs::home_dir().map(|h| h.join(".mozilla/firefox")) };
    for p in fox.iter().flat_map(|f| std::fs::read_dir(f).into_iter().flatten().flatten()) {
        let Some(v) = std::fs::read_to_string(p.path().join("extensions.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()) else { continue };
        any = true;
        for a in v["addons"].as_array().into_iter().flatten().filter(|a| a["type"] == "extension" && a["location"] == "app-profile") {
            looked += 1;
            // 2 and above: signed by Mozilla. A temporary or unsigned one came in another way.
            if a["signedState"].as_i64().unwrap_or(0) < 1 && a["active"] == true {
                out.push(spot("browsers", format!("{} in Firefox", a["defaultLocale"]["name"].as_str().unwrap_or("An extension")), a["path"].as_str().map(PathBuf::from), "", vec![sign(Weight::Odd, "Mozilla did not sign it. If you did not put it there yourself, take it out")]));
            }
        }
    }
    if any { Seen::Spots(out, looked) } else { Seen::Nowhere }
}
fn name_of(v: &serde_json::Value, manifest: &Path) -> String {
    let raw = v["name"].as_str().unwrap_or("An extension");
    // "__MSG_appName__" stands for a word in the language of the extension.
    let Some(key) = raw.strip_prefix("__MSG_").and_then(|k| k.strip_suffix("__")) else { return raw.chars().take(80).collect() };
    let lang = v["default_locale"].as_str().unwrap_or("en");
    manifest
        .parent()
        .and_then(|d| std::fs::read_to_string(d.join("_locales").join(lang).join("messages.json")).ok())
        .and_then(|t| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&t).ok())
        .and_then(|m| m.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).and_then(|(_, x)| x["message"].as_str().map(|s| s.chars().take(80).collect())))
        .unwrap_or_else(|| "An extension".into())
}
fn of_extension(v: &serde_json::Value) -> Vec<Sign> {
    let words: Vec<&str> = ["permissions", "host_permissions"].iter().flat_map(|k| v[*k].as_array().into_iter().flatten()).filter_map(|x| x.as_str()).collect();
    let store = v["update_url"].as_str().is_some_and(|u| ["clients2.google.com", "edge.microsoft.com", "extension-updates.opera.com", "vivaldi.com", "brave.com"].iter().any(|s| u.contains(s)));
    let all = words.iter().any(|w| matches!(*w, "<all_urls>" | "*://*/*" | "http://*/*" | "https://*/*"));
    let mut out = vec![];
    if !store {
        out.push(sign(Weight::Odd, if all { "It did not come from the store of the browser, and it can read every page you open" } else { "It did not come from the store of the browser" }));
        if words.contains(&"nativeMessaging") || words.contains(&"debugger") {
            out.push(sign(Weight::Odd, "It can also speak with programs outside the browser, or steer its pages"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_windows_answers_is_read() {
        let x = "<?xml version=\"1.0\"?>\n<Tasks>\n<!-- \\Updater -->\n<Task><Actions><Exec>\n<Command>C:\\Program Files\\App\\up.exe</Command><Arguments>--a &amp; b</Arguments></Exec></Actions></Task>\n<!-- \\Two\\Jobs -->\n<Task><Actions><Exec id=\"1\"><Command>powershell.exe</Command><Arguments>-enc AAAA http://x</Arguments></Exec><ComHandler/></Actions></Task></Tasks>";
        let t = read_tasks(x);
        assert_eq!(t[0], ("\\Updater".into(), "\"C:\\Program Files\\App\\up.exe\" --a & b".into()));
        assert_eq!(t.len(), 2);
        let (p, s) = of_line(&t[1].1);
        assert_eq!((p.unwrap().to_string_lossy().as_ref(), s[0].weight), ("powershell.exe", Weight::Bad));
        let r = "\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Steam\r\n    ImagePath    REG_EXPAND_SZ    \"C:\\Program Files\\Steam\\s.exe\" /RunAsService\r\n\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\b\r\n    ImagePathX    REG_SZ    no\r\n\r\nFine della ricerca: 1 corrispondenze trovate.\r\n";
        assert_eq!(read_reg(r, "ImagePath"), [("Steam".to_string(), "\"C:\\Program Files\\Steam\\s.exe\" /RunAsService".to_string())]);
    }
    #[test]
    fn strange_lines_and_strange_places() {
        assert_eq!(of_line(r"C:\Users\a\AppData\Local\Temp\x.exe -q").1[0].weight, Weight::Odd);
        for good in [r#""C:\Program Files\Discord\Update.exe" --processStart Discord.exe"#, "powershell.exe -File C:\\Scripts\\backup.ps1", r"C:\Users\a\AppData\Local\Programs\App\App.exe"] {
            assert!(of_line(good).1.is_empty(), "{good}");
        }
        assert!(pretends(Path::new(r"C:\Users\a\AppData\Roaming\svchost.exe")) || !cfg!(windows));
        let (s, n) = read_hosts("127.0.0.1 localhost # www.virustotal.com\n0.0.0.0 www.kaspersky.com\n0.0.0.0 www.virustotal.com\n");
        assert_eq!((s[0].weight, n), (Weight::Bad, 3));
        assert!(read_hosts("127.0.0.1 localhost\n").0.is_empty());
        assert!(read_hosts("0.0.0.0 analytics.avast.com\n0.0.0.0 preset.com\n0.0.0.0 www.avg.com\n0.0.0.0 avg.com\n0.0.0.0 telemetry.malwarebytes.com\n").0.is_empty(), "a list against advertising");
        let e = |t: &str| of_extension(&serde_json::from_str(t).unwrap());
        assert!(e(r#"{"name":"a","update_url":"https://clients2.google.com/service/update2/crx","permissions":["<all_urls>","nativeMessaging"]}"#).is_empty());
        assert_eq!(e(r#"{"name":"a","permissions":["<all_urls>","debugger"]}"#).len(), 2);
    }
}
