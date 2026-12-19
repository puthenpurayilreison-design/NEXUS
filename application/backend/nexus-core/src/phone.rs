//! Use NEXUS from a phone on the same Wi-Fi. Off until the owner switches it on.
//! A phone is paired once with a one-time code shown as a QR on the computer; it
//! then keeps a random key in a cookie. Only a SHA-256 of each key is saved, in
//! `phones.json` beside the database, so the file alone opens nothing.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::qr::{QrRenderOptions, QrStudioManager};

/// How long a pairing code works after it was shown.
const CODE_LIFE: Duration = Duration::from_secs(10 * 60);
/// More phones than this are not kept: the oldest goes.
const MOST_PHONES: usize = 12;

#[derive(Clone, Serialize, Deserialize)]
struct Phone {
    id: String,
    name: String,
    key_sha256: String,
    added: i64,
    seen: i64,
}

#[derive(Default)]
struct Inner {
    phones: Vec<Phone>,
    code: Option<(String, Instant)>,
    /// Where phones reach NEXUS, set by the program once it listens.
    address: Option<String>,
    problem: Option<String>,
}

pub struct PhoneAccess {
    file: PathBuf,
    inner: Mutex<Inner>,
    /// The door is open: read on every request from a phone, so a connection
    /// still open from before is refused as soon as the setting is switched off.
    open: AtomicBool,
}

fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

fn sha(text: &str) -> String {
    hex::encode(Sha256::digest(text.as_bytes()))
}

/// Same length, every byte looked at: the time taken says nothing about the code.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// "iPhone", "iPad", "Android phone"… from what the browser says about itself.
pub fn device_name(user_agent: &str) -> String {
    let u = user_agent.to_ascii_lowercase();
    let name = if u.contains("iphone") {
        "iPhone"
    } else if u.contains("ipad") || (u.contains("macintosh") && u.contains("mobile")) {
        "iPad"
    } else if u.contains("android") {
        "Android phone"
    } else if u.contains("macintosh") {
        "Mac"
    } else if u.contains("windows") {
        "Windows computer"
    } else {
        "Device"
    };
    name.to_string()
}

impl PhoneAccess {
    pub fn new(data_dir: &std::path::Path) -> Self {
        let file = data_dir.join("phones.json");
        let phones = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<Phone>>(&b).ok())
            .unwrap_or_default();
        Self {
            file,
            inner: Mutex::new(Inner {
                phones,
                ..Inner::default()
            }),
            open: AtomicBool::new(false),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn save(&self, phones: &[Phone]) {
        if let Ok(text) = serde_json::to_vec_pretty(phones) {
            let part = self.file.with_extension("json.part");
            if std::fs::write(&part, text).is_ok() {
                let _ = std::fs::rename(&part, &self.file);
            }
        }
    }

    /// The program says where it listens for phones, or why it cannot.
    pub fn set_address(&self, address: Option<String>, problem: Option<String>) {
        self.open.store(address.is_some(), Ordering::SeqCst);
        let mut g = self.lock();
        g.address = address;
        g.problem = problem;
        if g.address.is_none() {
            g.code = None;
        }
    }

    pub fn is_open(&self) -> bool {
        self.open.load(Ordering::SeqCst)
    }

    /// A new one-time code; the one shown before stops working.
    pub fn new_code(&self) {
        self.lock().code = Some((random_hex(16), Instant::now()));
    }

    /// The phone came with the code from the QR: it gets its key, once.
    pub fn pair(&self, code: &str, user_agent: &str) -> Option<String> {
        let mut g = self.lock();
        let (wanted, when) = g.code.clone()?;
        if when.elapsed() > CODE_LIFE || !same(code.trim(), &wanted) {
            return None;
        }
        g.code = None;
        let key = random_hex(32);
        let t = now();
        g.phones.push(Phone {
            id: random_hex(6),
            name: device_name(user_agent),
            key_sha256: sha(&key),
            added: t,
            seen: t,
        });
        if g.phones.len() > MOST_PHONES {
            g.phones.sort_by_key(|p| std::cmp::Reverse(p.seen));
            g.phones.truncate(MOST_PHONES);
        }
        let phones = g.phones.clone();
        drop(g);
        self.save(&phones);
        Some(key)
    }

    /// Is this the key of a paired phone?
    pub fn allows(&self, key: &str) -> bool {
        if key.len() != 64 {
            return false;
        }
        let hash = sha(key);
        let mut g = self.lock();
        let Some(p) = g.phones.iter_mut().find(|p| same(&p.key_sha256, &hash)) else {
            return false;
        };
        let t = now();
        let note = t - p.seen > 3600; // the file is written at most once an hour per phone
        p.seen = t;
        let phones = g.phones.clone();
        drop(g);
        if note {
            self.save(&phones);
        }
        true
    }

    pub fn forget(&self, id: &str) {
        let mut g = self.lock();
        g.phones.retain(|p| p.id != id);
        let phones = g.phones.clone();
        drop(g);
        self.save(&phones);
    }

    /// What Settings shows: the address, the QR of the code, the paired phones.
    pub fn status(&self, on: bool) -> Value {
        let g = self.lock();
        let pair = match (&g.address, &g.code) {
            (Some(address), Some((code, when))) if when.elapsed() < CODE_LIFE => {
                let url = format!("{address}/pair?code={code}");
                let svg = QrStudioManager::render_qr_png_and_svg(
                    &url,
                    [12, 14, 20, 255],
                    [255, 255, 255, 255],
                    "rounded",
                    320,
                    None,
                    &QrRenderOptions::default(),
                )
                .map(|(_, svg, _)| svg)
                .unwrap_or_default();
                json!({ "url": url, "svg": svg, "seconds_left": CODE_LIFE.saturating_sub(when.elapsed()).as_secs() })
            }
            _ => Value::Null,
        };
        let phones: Vec<Value> = g
            .phones
            .iter()
            .map(|p| json!({ "id": p.id, "name": p.name, "added": p.added, "seen": p.seen }))
            .collect();
        json!({ "on": on, "address": g.address, "problem": g.problem, "pair": pair, "phones": phones })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_is_paired_once_and_then_known_by_its_key() {
        let dir = tempfile::tempdir().unwrap();
        let p = PhoneAccess::new(dir.path());
        assert!(p.pair("anything", "iPhone").is_none(), "no code shown yet");
        p.set_address(Some("http://192.168.1.20:4777".into()), None);
        p.new_code();
        let code = p.lock().code.clone().unwrap().0;
        assert!(
            p.pair("0".repeat(32).as_str(), "x").is_none(),
            "a wrong code"
        );
        let key = p
            .pair(
                &code,
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
            )
            .unwrap();
        assert!(p.pair(&code, "x").is_none(), "the code works once");
        assert!(p.allows(&key));
        assert!(!p.allows(&"f".repeat(64)));
        assert!(
            !std::fs::read_to_string(dir.path().join("phones.json"))
                .unwrap()
                .contains(&key),
            "only a fingerprint is saved"
        );
        let again = PhoneAccess::new(dir.path());
        assert!(again.allows(&key), "remembered after a restart");
        let st = again.status(true);
        assert_eq!(st["phones"][0]["name"], "iPhone");
        again.forget(st["phones"][0]["id"].as_str().unwrap());
        assert!(!again.allows(&key));
    }

    #[test]
    fn an_old_code_does_not_work() {
        let dir = tempfile::tempdir().unwrap();
        let p = PhoneAccess::new(dir.path());
        p.lock().code = Some((
            "a".repeat(32),
            Instant::now() - CODE_LIFE - Duration::from_secs(1),
        ));
        assert!(p.pair(&"a".repeat(32), "x").is_none());
    }
}
