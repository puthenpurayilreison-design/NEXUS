//! Virus Total › who else knows this file. Two places are asked, always with the fingerprint (SHA-256) alone, never with the file
//! or its name: CIRCL hashlookup, a free list of known files that needs no account, and VirusTotal with the key of the user. The
//! file itself goes to VirusTotal only after a yes for that one file (`send`).

use super::signs::ext;
use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::time::{Duration, Instant};

/// What VirusTotal takes.
pub const MOST_SENT: u64 = 650 * 1024 * 1024;
const MOST_PLAIN: u64 = 32 * 1024 * 1024;
/// Four questions a minute with a free key.
const PAUSE: Duration = Duration::from_millis(15_500);

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Opinion {
    /// known | unknown | busy | key | failed | waiting
    pub state: String,
    pub bad: u32,
    pub odd: u32,
    pub of: u32,
    /// What the engines call it: (engine, name).
    pub names: Vec<(String, String)>,
    pub known_as: String,
    /// Seconds since 1970.
    pub at: Option<i64>,
    /// They looked in the first days it was seen anywhere: many learn a new one later.
    pub fresh: bool,
    pub why: String,
    pub link: String,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Listed {
    /// known | bad | unknown | failed
    pub state: String,
    pub name: String,
    pub from: String,
    pub trust: Option<i64>,
}

fn base(env: &str, real: &str) -> String {
    // Only a program built for tests listens to this.
    #[cfg(any(debug_assertions, test))]
    if let Ok(v) = std::env::var(env) {
        return v;
    }
    let _ = env;
    real.into()
}

#[derive(Clone)]
pub struct Online {
    http: reqwest::Client,
    last: std::sync::Arc<tokio::sync::Mutex<Option<Instant>>>,
}

fn said(why: impl Into<String>, state: &str) -> Opinion {
    Opinion { state: state.into(), why: why.into(), ..Opinion::default() }
}

/// The part that says who found what, the same in a file and in a look that has just ended.
fn counted(stats: &Value, results: &Value) -> Opinion {
    let n = |k: &str| stats[k].as_u64().unwrap_or(0) as u32;
    let (bad, odd) = (n("malicious"), n("suspicious"));
    let mut names: Vec<(String, String)> = results
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, r)| matches!(r["category"].as_str(), Some("malicious" | "suspicious")))
        .map(|(e, r)| (r["engine_name"].as_str().unwrap_or(e).chars().take(40).collect(), r["result"].as_str().unwrap_or("").chars().take(120).collect()))
        .collect();
    names.sort_by_key(|(e, _): &(String, String)| e.to_lowercase());
    Opinion { state: "known".into(), bad, odd, of: bad + odd + n("harmless") + n("undetected"), names, ..Opinion::default() }
}

impl Online {
    pub fn new() -> NexusResult<Self> {
        Ok(Self { http: crate::http().user_agent(concat!("NEXUS/", env!("CARGO_PKG_VERSION"))).connect_timeout(Duration::from_secs(10)).build()?, last: Default::default() })
    }

    pub async fn listed(&self, sha256: &str) -> Listed {
        let url = format!("{}/lookup/sha256/{sha256}", base("NEXUS_CIRCL_API", "https://hashlookup.circl.lu"));
        let no = || Listed { state: "failed".into(), ..Listed::default() };
        let r = match self.http.get(url).header("accept", "application/json").timeout(Duration::from_secs(12)).send().await {
            Ok(r) => r,
            Err(_) => return no(),
        };
        match r.status().as_u16() {
            200 => {}
            404 => return Listed { state: "unknown".into(), ..Listed::default() },
            _ => return no(),
        }
        let Ok(v) = r.json::<Value>().await else { return no() };
        let bad = match &v["KnownMalicious"] { Value::Null => false, Value::Bool(b) => *b, Value::String(s) => !s.is_empty(), Value::Array(a) => !a.is_empty(), _ => true };
        let text = |k: &str| v[k].as_str().unwrap_or("").chars().take(160).collect::<String>();
        let trust = v["hashlookup:trust"].as_i64();
        Listed {
            state: if bad { "bad" } else { "known" }.into(),
            name: v["ProductCode"]["ProductName"].as_str().map(|s| s.chars().take(160).collect()).filter(|s: &String| !s.is_empty()).unwrap_or_else(|| text("FileName").rsplit(['/', '\\']).next().unwrap_or("").into()),
            from: text("source"),
            trust,
        }
    }

    /// One after the other, four a minute. How long the next one has to wait.
    async fn turn(&self) {
        let mut last = self.last.lock().await;
        if let Some(t) = *last {
            tokio::time::sleep(pause().saturating_sub(t.elapsed())).await;
        }
        *last = Some(Instant::now());
    }

    async fn ask(&self, key: &str, path: &str) -> Result<Value, Opinion> {
        self.turn().await;
        let r = self.http.get(format!("{}{path}", vt())).header("x-apikey", key).timeout(Duration::from_secs(25)).send().await.map_err(|e| said(format!("VirusTotal could not be asked: {}", crate::error::net(&e)), "failed"))?;
        Self::answer(r).await
    }
    async fn answer(r: reqwest::Response) -> Result<Value, Opinion> {
        match r.status().as_u16() {
            200 => r.json().await.map_err(|_| said("VirusTotal sent an answer NEXUS cannot read", "failed")),
            404 => Err(said("VirusTotal has never seen this file", "unknown")),
            401 | 403 => Err(said("VirusTotal does not accept your key", "key")),
            429 => Err(said("Your VirusTotal key has asked enough for now: 4 questions a minute, 500 a day", "busy")),
            n => Err(said(format!("VirusTotal answered {n}"), "failed")),
        }
    }

    pub async fn virustotal(&self, key: &str, sha256: &str) -> Opinion {
        let v = match self.ask(key, &format!("/files/{sha256}")).await {
            Ok(v) => v,
            Err(o) => return o,
        };
        let a = &v["data"]["attributes"];
        let at = a["last_analysis_date"].as_i64();
        Opinion {
            fresh: matches!((at, a["first_submission_date"].as_i64()), (Some(at), Some(first)) if at - first < 2 * 86_400),
            known_as: a["meaningful_name"].as_str().unwrap_or("").chars().take(160).collect(),
            at,
            link: page(sha256),
            ..counted(&a["last_analysis_stats"], &a["last_analysis_results"])
        }
    }

    /// They have the file already and look at it once more, with what they know today. Nothing leaves this computer.
    pub async fn again(&self, key: &str, sha256: &str) -> Result<String, Opinion> {
        self.turn().await;
        let r = self.http.post(format!("{}/files/{sha256}/analyse", vt())).header("x-apikey", key).timeout(Duration::from_secs(25)).send().await.map_err(|e| said(format!("VirusTotal could not be asked: {}", crate::error::net(&e)), "failed"))?;
        let v = Self::answer(r).await?;
        v["data"]["id"].as_str().map(str::to_owned).ok_or_else(|| said("VirusTotal did not say where the answer will be", "failed"))
    }

    /// Asks for a file nobody has: only whether the key is good.
    pub async fn try_key(&self, key: &str) -> NexusResult<()> {
        match self.ask(key, &format!("/files/{}", "0".repeat(64))).await {
            Ok(_) => Ok(()),
            Err(o) if o.state == "unknown" || o.state == "busy" => Ok(()),
            Err(o) => Err(if o.state == "key" { NexusError::Validation("VirusTotal does not accept this key. Copy it again from your profile.".into()) } else { NexusError::Network(format!("{}.", o.why)) }),
        }
    }

    /// The file itself goes there, with a name that says nothing. `told` hears the bytes that have left.
    pub async fn send(&self, key: &str, path: &Path, name: &str, told: impl Fn(u64) + Send + Sync + 'static) -> Result<String, Opinion> {
        let gone = |_| said("The file is not there any more", "failed");
        let size = std::fs::metadata(path).map_err(gone)?.len();
        if size > MOST_SENT {
            return Err(said("VirusTotal takes files up to 650 MB", "failed"));
        }
        let to = if size < MOST_PLAIN { format!("{}/files", vt()) } else {
            let v = self.ask(key, "/files/upload_url").await?;
            v["data"].as_str().filter(|u| u.starts_with("https://") || cfg!(any(debug_assertions, test))).ok_or_else(|| said("VirusTotal gave no place for a file this large", "failed"))?.to_string()
        };
        let f = tokio::fs::File::open(path).await.map_err(gone)?;
        // Read piece by piece: the file need not fit in the memory.
        let body = futures_util::stream::try_unfold((f, 0u64, told), |(mut f, had, told)| async move {
            use tokio::io::AsyncReadExt;
            let mut b = vec![0u8; 256 * 1024];
            let n = f.read(&mut b).await?;
            if n == 0 {
                return Ok::<_, std::io::Error>(None);
            }
            b.truncate(n);
            let had = had + n as u64;
            told(had);
            Ok(Some((bytes::Bytes::from(b), (f, had, told))))
        });
        // What a file is called can say more than what is in it: only its ending goes along.
        let end = ext(name);
        let plain = if end.is_empty() || end.len() > 8 || !end.bytes().all(|c| c.is_ascii_alphanumeric()) { "file".to_string() } else { format!("file.{end}") };
        let part = reqwest::multipart::Part::stream_with_length(reqwest::Body::wrap_stream(body), size).file_name(plain);
        self.turn().await;
        let r = self
            .http
            .post(to)
            .header("x-apikey", key)
            .multipart(reqwest::multipart::Form::new().part("file", part))
            .timeout(Duration::from_secs(2 * 3600))
            .send()
            .await
            .map_err(|e| said(format!("The file did not arrive: {}", crate::error::net(&e)), "failed"))?;
        let v = Self::answer(r).await?;
        v["data"]["id"].as_str().map(str::to_owned).ok_or_else(|| said("VirusTotal did not say where the answer will be", "failed"))
    }

    /// The look that began with `send`: nothing until it has ended.
    pub async fn finished(&self, key: &str, id: &str, sha256: &str) -> Option<Opinion> {
        match self.ask(key, &format!("/analyses/{id}")).await {
            Ok(v) => {
                let a = &v["data"]["attributes"];
                (a["status"] == "completed").then(|| Opinion { at: a["date"].as_i64(), link: page(sha256), ..counted(&a["stats"], &a["results"]) })
            }
            // Asked too often, or the line stumbled: later.
            Err(o) if o.state == "busy" || o.state == "failed" => None,
            Err(o) => Some(o),
        }
    }
}
fn vt() -> String {
    base("NEXUS_VT_API", "https://www.virustotal.com/api/v3")
}
fn pause() -> Duration {
    if cfg!(any(debug_assertions, test)) && std::env::var_os("NEXUS_VT_API").is_some() { Duration::from_millis(50) } else { PAUSE }
}
fn page(sha256: &str) -> String {
    format!("https://www.virustotal.com/gui/file/{sha256}")
}
