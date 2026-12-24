//! Files handed to a phone, or to any device, on the same Wi-Fi, and taken from it. Nothing goes over the internet and nothing
//! has to be installed: the device opens an address of this computer that only the QR code says, for as long as the person
//! leaves it open. It sees what was put there and nothing else of NEXUS, and what it sends lands in one folder.
//! The pages it opens are in nexus-host/src/nearby.rs; the door is the one of `phone.rs`, opened for this alone.
use crate::error::{NexusError, NexusResult};
use crate::qr::{QrRenderOptions, QrStudioManager};
use crate::security::Item;
pub use crate::transfers::parcel::Made;
use crate::transfers::parcel::{Gauge, make};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::Rng;
use serde_json::{Value, json};
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// So long it stays open after the last sign of the other device.
const LIFE: Duration = Duration::from_secs(20 * 60);
/// A text is a link or a few lines, not a file.
pub const TEXT_MOST: usize = 64 * 1024;

struct Give {
    id: String,
    item: Item,
    name: String,
    size: u64,
    /// How far into it the device has read.
    given: u64,
}
struct Came {
    id: String,
    name: String,
    size: Option<u64>,
    done: u64,
    path: PathBuf,
    state: &'static str,
    error: Option<String>,
}
/// All of it in one ZIP: made when it is asked for, kept until something changes.
enum Pack {
    None,
    Going(Arc<Gauge>),
    Ready(Arc<Made>),
    Failed(String),
}
struct Session {
    token: String,
    gives: Vec<Give>,
    /// What all of it is called together.
    name: String,
    text: String,
    said: Vec<(String, i64)>,
    came: Vec<Came>,
    told: usize,
    pack: Pack,
    dir: PathBuf,
    seen: Option<(String, Instant)>,
    last: Instant,
    svg: Option<(String, String)>,
}
#[derive(Default)]
struct Inner {
    session: Option<Session>,
    port: Option<u16>,
    hosts: Vec<IpAddr>,
    problem: Option<String>,
}
#[derive(Clone)]
pub struct Nearby {
    inner: Arc<Mutex<Inner>>,
    staging: PathBuf,
}
/// Where what comes in is written, and what it is called there.
pub struct Coming {
    pub id: String,
    pub part: PathBuf,
}

/// The page may run this one script, load what comes from this computer, and nothing else.
pub fn policy(script: &str) -> String {
    use sha2::Digest;
    let hash = base64::engine::general_purpose::STANDARD.encode(sha2::Sha256::digest(script.as_bytes()));
    format!("default-src 'none'; script-src 'sha256-{hash}'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
}

fn random(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    crate::os_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
/// Every letter is looked at: the time taken says nothing about the token.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
fn gone() -> NexusError {
    NexusError::NotFound("This is not open any more. Scan the code on the computer again.".into())
}

impl Nearby {
    pub fn new(data_dir: &Path) -> Self {
        Self { inner: Default::default(), staging: data_dir.join("Staging") }
    }
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }
    /// The session of this token. It is a sign of life.
    fn with<T>(&self, token: &str, f: impl FnOnce(&mut Session) -> T) -> NexusResult<T> {
        let mut g = self.lock();
        let s = g.session.as_mut().filter(|s| same(&s.token, token) && s.last.elapsed() < LIFE).ok_or_else(gone)?;
        s.last = Instant::now();
        Ok(f(s))
    }

    /// Opens it with these files, or puts them in place of the ones that lie there: the code stays the same.
    pub fn open(&self, items: Vec<Item>, name: &str, text: String, dir: PathBuf) -> NexusResult<()> {
        let title = crate::names::safe(name, 100).unwrap_or_else(|| "NEXUS".into());
        let mut gives = Vec::with_capacity(items.len());
        for item in items {
            let size = std::fs::metadata(&item.staged_path).map_err(|_| NexusError::NotFound(format!("{} is not there any more. Choose it again.", item.relative_path)))?.len();
            let name = item.relative_path.replace('\\', "/");
            gives.push(Give { id: random(6), name, size, given: 0, item });
        }
        if text.len() > TEXT_MOST {
            return Err(NexusError::Validation("This text is too long. Send it as a file.".into()));
        }
        std::fs::create_dir_all(&dir)?;
        let mut g = self.lock();
        match g.session.as_mut().filter(|s| s.last.elapsed() < LIFE) {
            Some(s) => {
                // What was there already keeps its place, and how far it was read.
                for new in &mut gives {
                    if let Some(old) = s.gives.iter().find(|o| o.item.staged_path == new.item.staged_path && o.name == new.name && o.size == new.size) {
                        (new.id, new.given) = (old.id.clone(), old.given);
                    }
                }
                if title != s.name || gives.len() != s.gives.len() || gives.iter().zip(&s.gives).any(|(a, b)| a.id != b.id) {
                    s.pack = Pack::None;
                }
                (s.gives, s.name, s.text, s.dir, s.last) = (gives, title, text, dir, Instant::now());
            }
            None => {
                g.session = Some(Session { token: random(16), gives, name: title, text, said: vec![], came: vec![], told: 0, pack: Pack::None, dir, seen: None, last: Instant::now(), svg: None });
            }
        }
        Ok(())
    }
    pub fn close(&self) {
        let mut g = self.lock();
        if let Some(Session { pack: Pack::Going(gauge), .. }) = &g.session {
            gauge.stop();
        }
        g.session = None;
        g.problem = None;
    }
    pub fn is_open(&self) -> bool {
        self.lock().session.as_ref().is_some_and(|s| s.last.elapsed() < LIFE)
    }
    /// The door says where it stands, or why it cannot open.
    pub fn set_door(&self, port: Option<u16>, hosts: Vec<IpAddr>, problem: Option<String>) {
        let mut g = self.lock();
        (g.port, g.hosts, g.problem) = (port, hosts, problem);
    }

    /// What the page of NEXUS shows. `host`: another address of this computer, when the first does not work.
    pub fn state(&self, host: usize) -> Value {
        let mut g = self.lock();
        let (port, hosts, problem) = (g.port, g.hosts.clone(), g.problem.clone());
        let Some(s) = g.session.as_mut().filter(|s| s.last.elapsed() < LIFE) else {
            return json!({ "open": false, "problem": problem });
        };
        let url = port.and_then(|p| hosts.get(host % hosts.len().max(1)).map(|h| format!("http://{h}:{p}/n/{}", s.token)));
        if let Some(u) = &url {
            if s.svg.as_ref().is_none_or(|(of, _)| of != u) {
                let svg = QrStudioManager::render_qr_png_and_svg(u, [12, 14, 20, 255], [255, 255, 255, 255], "rounded", 320, None, &QrRenderOptions::default()).map(|(_, svg, _)| svg).unwrap_or_default();
                s.svg = Some((u.clone(), svg));
            }
        }
        json!({
            "open": true, "url": url, "svg": s.svg.as_ref().filter(|_| url.is_some()).map(|(_, v)| v), "problem": problem,
            "addresses": hosts.iter().map(IpAddr::to_string).collect::<Vec<_>>(),
            "closes_in": LIFE.saturating_sub(s.last.elapsed()).as_secs(),
            "seen": s.seen.as_ref().map(|(name, at)| json!({ "name": name, "here": at.elapsed() < Duration::from_secs(6) })),
            "files": s.gives.iter().map(|f| json!({ "id": f.id, "name": f.name, "size": f.size, "given": f.given })).collect::<Vec<_>>(),
            "text": s.text,
            "came": s.came.iter().map(|c| json!({ "id": c.id, "name": c.name, "size": c.size, "done": c.done, "state": c.state, "error": c.error, "path": c.path })).collect::<Vec<_>>(),
            "said": s.said.iter().map(|(t, at)| json!({ "text": t, "at": at })).collect::<Vec<_>>(),
        })
    }

    // ---- what the other device asks ----

    pub fn knock(&self, token: &str, user_agent: &str) -> NexusResult<()> {
        self.with(token, |s| s.seen = Some((crate::phone::device_name(user_agent), Instant::now())))
    }
    pub fn list(&self, token: &str) -> NexusResult<Value> {
        self.with(token, |s| {
            let pack = match &s.pack {
                Pack::None => json!(null),
                Pack::Going(g) => { let (done, total, _) = g.now(); json!({ "share": if total > 0 { done as f64 / total as f64 } else { 0.0 } }) }
                Pack::Ready(m) => json!({ "ready": true, "size": std::fs::metadata(&m.path).map(|m| m.len()).unwrap_or(0) }),
                Pack::Failed(e) => json!({ "error": e }),
            };
            json!({ "files": s.gives.iter().map(|f| json!({ "id": f.id, "name": f.name, "size": f.size })).collect::<Vec<_>>(), "text": s.text, "pack": pack })
        })
    }
    pub fn file(&self, token: &str, id: &str) -> NexusResult<(PathBuf, String)> {
        self.with(token, |s| s.gives.iter().find(|f| f.id == id).map(|f| (PathBuf::from(&f.item.staged_path), f.name.rsplit('/').next().unwrap_or(&f.name).to_string())))?.ok_or_else(gone)
    }
    /// The device has read this file up to here. Without a name it is the ZIP: read to its end, everything was taken.
    pub fn given(&self, token: &str, id: Option<&str>, upto: u64, total: u64) {
        let _ = self.with(token, |s| match id {
            Some(id) => {
                if let Some(f) = s.gives.iter_mut().find(|f| f.id == id) {
                    f.given = f.given.max(upto.min(f.size));
                }
            }
            None if upto >= total => s.gives.iter_mut().for_each(|f| f.given = f.size),
            None => {}
        });
    }
    /// Everything in one ZIP, for a device that saves one file more easily than twenty.
    pub fn pack(&self, token: &str) -> NexusResult<()> {
        let (items, name, gauge, token) = self.with(token, |s| {
            if matches!(s.pack, Pack::Going(_) | Pack::Ready(_)) || s.gives.is_empty() {
                return (vec![], String::new(), None, String::new());
            }
            let gauge = Arc::new(Gauge::new());
            s.pack = Pack::Going(gauge.clone());
            (s.gives.iter().map(|f| f.item.clone()).collect::<Vec<_>>(), s.name.clone(), Some(gauge), s.token.clone())
        })?;
        let Some(gauge) = gauge else { return Ok(()) };
        let me = self.clone();
        std::thread::spawn(move || {
            let r = make(&items, &name, None, &gauge, &me.staging);
            let _ = me.with(&token, |s| {
                // Something else was put there meanwhile: this one is of no use.
                if matches!(&s.pack, Pack::Going(g) if Arc::ptr_eq(g, &gauge)) {
                    s.pack = match r { Ok(m) => Pack::Ready(Arc::new(m)), Err(e) => Pack::Failed(e.said()) };
                }
            });
        });
        Ok(())
    }
    /// Held by whoever reads it: it is not deleted under their hands.
    pub fn packed(&self, token: &str) -> NexusResult<Arc<Made>> {
        self.with(token, |s| if let Pack::Ready(m) = &s.pack { Some(m.clone()) } else { None })?.ok_or_else(gone)
    }
    pub fn say(&self, token: &str, text: &str) -> NexusResult<()> {
        let text = text.trim();
        if text.is_empty() || text.len() > TEXT_MOST {
            return Err(NexusError::Validation("Write a few lines, or a link.".into()));
        }
        self.with(token, |s| {
            s.said.insert(0, (text.to_string(), chrono::Utc::now().timestamp_millis()));
            s.said.truncate(20);
        })
    }

    /// Something comes in: where to write it. The name is made harmless and never takes the place of another file.
    pub fn begin(&self, token: &str, name: &str, size: Option<u64>) -> NexusResult<Coming> {
        let dir = self.with(token, |s| s.dir.clone())?;
        std::fs::create_dir_all(&dir)?;
        crate::disk::room_for(&dir, size.unwrap_or(0))?;
        let name = crate::names::safe(name.rsplit(['/', '\\']).next().unwrap_or(""), 160).unwrap_or_else(|| "file".into());
        self.with(token, |s| {
            let (stem, ext) = name.rsplit_once('.').filter(|(a, _)| !a.is_empty()).map_or((name.clone(), String::new()), |(a, b)| (a.to_string(), format!(".{b}")));
            let path = (1..)
                .map(|k| dir.join(if k == 1 { name.clone() } else { format!("{stem} ({k}){ext}") }))
                .find(|p| !p.exists() && !s.came.iter().any(|c| c.state == "coming" && c.path == *p))
                .expect("there is always a next number");
            let id = random(6);
            let part = dir.join(format!(".{id}.nexus-part"));
            s.came.insert(0, Came { id: id.clone(), name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(), size, done: 0, path, state: "coming", error: None });
            Coming { id, part }
        })
    }
    /// So much has arrived. An error stops it: the person closed the door.
    pub fn arrived(&self, token: &str, id: &str, done: u64) -> NexusResult<()> {
        self.with(token, |s| {
            if let Some(c) = s.came.iter_mut().find(|c| c.id == id) {
                c.done = done;
            }
        })
    }
    /// It is whole, or it is not: then nothing of it stays. The answer is what to tell when nothing else is on its way.
    pub fn finish(&self, token: &str, coming: &Coming, wrong: Option<String>) -> Option<(usize, String)> {
        let end = self.with(token, |s| {
            let c = s.came.iter_mut().find(|c| c.id == coming.id)?;
            let wrong = wrong.or_else(|| match c.size {
                Some(n) if n != c.done => Some("Only a part of it arrived.".to_string()),
                _ => std::fs::rename(&coming.part, &c.path).err().map(|e| NexusError::from(e).said()),
            });
            c.state = if wrong.is_some() { "failed" } else { "here" };
            c.error = wrong;
            let here = s.came.iter().filter(|c| c.state == "here").count();
            if s.came.iter().any(|c| c.state == "coming") || here <= s.told {
                return None;
            }
            let new = here - s.told;
            s.told = here;
            Some((new, s.seen.as_ref().map_or("the other device".into(), |(n, _)| n.clone())))
        });
        let _ = std::fs::remove_file(&coming.part);
        end.ok().flatten()
    }
    /// What the island shows while files go one way or the other: (id, name, share).
    pub fn moving(&self) -> Vec<(String, String, Option<f64>)> {
        let g = self.lock();
        g.session.as_ref().map(|s| s.came.iter().filter(|c| c.state == "coming").map(|c| (c.id.clone(), c.name.clone(), c.size.filter(|n| *n > 0).map(|n| 100.0 * c.done as f64 / n as f64))).collect()).unwrap_or_default()
    }
    /// A file that came in this way: it may be sent on.
    pub fn knows(&self, path: &Path) -> bool {
        self.lock().session.as_ref().is_some_and(|s| s.came.iter().any(|c| c.state == "here" && std::fs::canonicalize(&c.path).is_ok_and(|p| p == path)))
    }
}

/// The addresses at which others on the same network reach this computer, the likely one first: the card of the Wi-Fi or of the
/// cable before a tunnel, whose address nobody nearby can reach. `way_out` is the one that leads to the internet.
pub fn addresses(way_out: Option<IpAddr>) -> Vec<IpAddr> {
    let mut all: Vec<(u8, IpAddr)> = cards().into_iter().map(|(name, kind, ip)| (rank(&name, &kind, ip, way_out), IpAddr::V4(ip))).collect();
    if let Some(ip) = way_out.filter(|w| !all.iter().any(|(_, ip)| ip == w)) {
        all.push((3, ip));
    }
    all.sort_by_key(|(r, _)| *r);
    all.dedup_by_key(|(_, ip)| *ip);
    all.into_iter().map(|(_, ip)| ip).take(4).collect()
}
fn rank(name: &str, kind: &str, ip: Ipv4Addr, way_out: Option<IpAddr>) -> u8 {
    let n = name.to_lowercase();
    let made_up = ["vethernet", "virtualbox", "vmware", "hyper-v", "wsl", "docker", "veth", "br-", "virbr", "vbox"].iter().any(|w| n.contains(w));
    let real = matches!(kind, "Wi-Fi" | "Ethernet" | "Mobile");
    u8::from(way_out != Some(IpAddr::V4(ip))) + if real { 0 } else { 4 } + if made_up { 6 } else { 0 }
}
#[cfg(windows)]
fn cards() -> Vec<(String, String, Ipv4Addr)> {
    let (list, _, _) = crate::analyzer::PcAnalyzer::read_networks(&mut Default::default(), 1.0);
    list.into_iter().filter(|c| c.oper_state == "Up").flat_map(|c| local(&c.ip_addresses).into_iter().map(move |ip| (format!("{} {}", c.name, c.model.clone().unwrap_or_default()), c.interface_type.clone(), ip))).collect()
}
#[cfg(not(windows))]
fn cards() -> Vec<(String, String, Ipv4Addr)> {
    let Ok(list) = sysinfo::Networks::new_with_refreshed_list() else { return vec![] };
    list.iter()
        .flat_map(|(name, d)| {
            let name = name.to_string_lossy().into_owned();
            let l = name.to_lowercase();
            let kind = if l.starts_with("wl") { "Wi-Fi" } else if l.starts_with("en") || l.starts_with("eth") { "Ethernet" } else { "Network" };
            local(&d.ip_networks().iter().map(|n| n.addr.to_string()).collect::<Vec<_>>()).into_iter().map(move |ip| (name.clone(), kind.to_string(), ip))
        })
        .collect()
}
/// Only addresses of a home or of an office: `192.168.1.5/24` and the like.
fn local(all: &[String]) -> Vec<Ipv4Addr> {
    all.iter().filter_map(|a| a.split('/').next()?.parse::<Ipv4Addr>().ok()).filter(|ip| ip.is_private()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_card_people_can_reach_comes_first() {
        let ip = |t: &str| t.parse::<Ipv4Addr>().unwrap();
        // A tunnel is the way out, yet the phone is on the Wi-Fi.
        let out = Some("10.5.0.2".parse().unwrap());
        let (wifi, tunnel, made_up) = (rank("Wi-Fi Intel AX211", "Wi-Fi", ip("192.168.1.20"), out), rank("NordLynx", "Virtual", ip("10.5.0.2"), out), rank("vEthernet (WSL)", "Ethernet", ip("172.20.0.1"), out));
        assert!(wifi < tunnel && tunnel < made_up, "{wifi} {tunnel} {made_up}");
        assert_eq!(local(&["fe80::1/64".into(), "192.168.137.1/24".into(), "169.254.3.4/16".into(), "8.8.8.8/32".into()]), [ip("192.168.137.1")]);
        println!("{:?}", addresses(None));
    }

    #[test]
    fn a_file_goes_and_a_file_comes() {
        let d = tempfile::tempdir().unwrap();
        let near = Nearby::new(d.path());
        assert!(!near.is_open() && near.list("x").is_err());
        let put = |n: &str, t: &str| { let p = d.path().join(n); std::fs::write(&p, t).unwrap(); Item { staged_path: p.to_string_lossy().into_owned(), relative_path: n.into() } };
        let into = d.path().join("Dal telefono");
        near.open(vec![put("a.txt", "ciao"), put("b.txt", "salve")], "", "https://example.com".into(), into.clone()).unwrap();
        near.set_door(Some(4777), vec!["192.168.1.5".parse().unwrap(), "10.0.0.7".parse().unwrap()], None);
        let st = near.state(0);
        let token = st["url"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
        assert!(token.len() == 22 && st["svg"].as_str().unwrap().contains("<svg") && near.state(1)["url"].as_str().unwrap().contains("10.0.0.7"));
        for wrong in ["", "x", &token[..21], &format!("{token}a")] { assert!(near.knock(wrong, "").is_err()); }
        near.knock(&token, "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)").unwrap();
        assert_eq!(near.state(0)["seen"]["name"], "iPhone");
        let l = near.list(&token).unwrap();
        let id = l["files"][0]["id"].as_str().unwrap();
        assert_eq!((near.file(&token, id).unwrap().1.as_str(), l["text"].as_str().unwrap()), ("a.txt", "https://example.com"));
        assert!(near.file(&token, "../a.txt").is_err());
        near.given(&token, Some(id), 99, 99);
        assert_eq!(near.state(0)["files"][0]["given"], 4);
        // More is added: the code and what was read stay.
        near.open(vec![put("a.txt", "ciao"), put("c.txt", "tre")], "Gita: tre", String::new(), into.clone()).unwrap();
        assert!(near.state(0)["url"].as_str().unwrap().ends_with(&token) && near.state(0)["files"][0]["given"] == 4);
        near.pack(&token).unwrap();
        let t = Instant::now();
        while near.packed(&token).is_err() { assert!(t.elapsed().as_secs() < 5); std::thread::sleep(Duration::from_millis(20)); }
        let zip = near.packed(&token).unwrap();
        assert_eq!((zip::ZipArchive::new(std::fs::File::open(&zip.path).unwrap()).unwrap().len(), zip.name.ends_with("tre.zip") && !zip.name.contains(':')), (2, true), "{}", zip.name);
        near.given(&token, None, 5, 9);
        assert_eq!(near.state(0)["files"][1]["given"], 0);
        near.given(&token, None, 9, 9);
        assert_eq!(near.state(0)["files"][1]["given"], 3);
        // Two with the same name, one cut short, one with a name that wants out.
        let mut told = vec![];
        for (name, size, text) in [("foto.jpg", Some(5), "12345"), ("foto.jpg", None, "abc"), ("rotto.bin", Some(10), "1234"), ("..\\..\\C:evil?.txt", Some(1), "x")] {
            let c = near.begin(&token, name, size).unwrap();
            std::fs::write(&c.part, text).unwrap();
            near.arrived(&token, &c.id, text.len() as u64).unwrap();
            assert_eq!(near.moving().len(), 1);
            told.push(near.finish(&token, &c, None));
        }
        let mut names: Vec<String> = std::fs::read_dir(&into).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert!(names.len() == 3 && names.contains(&"foto (2).jpg".into()) && names.contains(&"foto.jpg".into()) && !names.iter().any(|n| n.contains(':') || n.contains('?') || n.contains("part")), "{names:?}");
        assert_eq!(told, [Some((1, "iPhone".into())), Some((1, "iPhone".into())), None, Some((1, "iPhone".into()))]);
        assert!(near.knows(&std::fs::canonicalize(into.join("foto.jpg")).unwrap()) && !near.knows(d.path()));
        near.say(&token, "  https://example.org/pagina  ").unwrap();
        assert_eq!(near.state(0)["said"][0]["text"], "https://example.org/pagina");
        let pack = zip.path.clone();
        near.close();
        drop(zip);
        assert!(!pack.exists() && near.list(&token).is_err() && near.state(0)["open"] == false);
    }
}
