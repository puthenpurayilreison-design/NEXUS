//! Persistent transfer jobs; live counters and cancellation handles are process-local.
use super::parcel::{Gauge, Step, is_many, make, plain};
use super::*;
use crate::security::Item;
use crate::{db::Database, settings::SettingsManager, tempmail::keyring::CredentialVault};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::params;
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashMap, path::PathBuf, sync::Mutex, time::Instant};
use tokio::sync::oneshot;
use uuid::Uuid;
use zeroize::Zeroizing;
const PIXEL_KEY: &str = "pixeldrain_api_key";
/// Milliseconds before it is tried again, when the line broke or the service did not answer.
const AGAIN: [u64; 3] = [4_000, 15_000, 45_000];
/// So long it waits for a line that is gone.
const PATIENCE: Duration = Duration::from_secs(45 * 60);

struct Live {
    gauge: Arc<Gauge>,
    cancel: Option<oneshot::Sender<()>>,
}
/// What the person wants sent, and how.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Ask {
    pub items: Vec<Item>,
    /// What the whole is called, when there is more than one.
    #[serde(default)]
    pub name: String,
    #[serde(default = "auto")]
    pub service: String,
    #[serde(default = "a_day")]
    pub expiry: String,
}
fn auto() -> String {
    "auto".into()
}
fn a_day() -> String {
    "24h".into()
}
/// What the page on the web can do: links leave with it only when it is there and understands them.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Debug)]
enum Reach {
    Gone,
    /// The page of an older NEXUS: it knows neither the address Litterbox uses today nor locked files.
    Old,
    Now,
}
#[derive(Serialize)]
pub(crate) struct Transfer {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub service: String,
    pub created_at: String,
    pub status: String,
    pub error: Option<String>,
    pub sha256: Option<String>,
    pub direct: Option<String>,
    pub share: Option<String>,
    pub expires: Option<String>,
    pub sent: u64,
    pub speed_bps: Option<f64>,
    /// How many files it holds, and whether only a password opens it.
    pub files: u64,
    pub locked: bool,
    /// While it goes on: packing, locking, uploading, line. `sent` is of `total` then.
    pub phase: Option<&'static str>,
    pub total: u64,
    /// The files are still here: it can go out once more.
    pub again: bool,
}
type Probe = Arc<tokio::sync::Mutex<Option<(String, Instant, Reach)>>>;
#[derive(Clone)]
pub(crate) struct Jobs {
    db: Database,
    vault: CredentialVault,
    settings: Arc<SettingsManager>,
    live: Arc<Mutex<HashMap<String, Live>>>,
    probe: Probe,
    staging: PathBuf,
}
fn kind(name: &str) -> &'static str {
    match Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" | "mov" | "mkv" | "webm" | "avi" => "video",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "heic" => "image",
        "mp3" | "wav" | "m4a" | "flac" | "ogg" => "audio",
        "pdf" | "txt" | "docx" | "xlsx" | "pptx" => "doc",
        "zip" | "7z" | "rar" | "gz" | "tar" => "archive",
        _ => "other",
    }
}
fn share_link(base: &str, reach: Reach, r: &Receipt, name: &str, size: u64, locked: bool) -> String {
    let fallback = || r.direct.clone();
    // The page opens only the addresses in its own list: see share/index.html.
    let host = Url::parse(&r.direct).ok().and_then(|u| u.host_str().map(String::from));
    if reach == Reach::Gone || (reach == Reach::Old && (locked || host.as_deref() == Some("litter.catbox.moe"))) {
        return fallback();
    }
    let Some(mut page) = Url::parse(base).ok().and_then(|u| if locked { u.join("open.html").ok() } else { Some(u) }) else {
        return fallback();
    };
    // Everything after the # stays in the browser: the page never tells it to a server.
    let mut fragment = url::form_urlencoded::Serializer::new(String::new());
    fragment.append_pair("u", &URL_SAFE_NO_PAD.encode(r.direct.as_bytes())).append_pair("s", &size.to_string());
    // Of a locked file the link says only how large it is: the name is part of the secret.
    if !locked {
        fragment.append_pair("n", name).append_pair("h", &r.sha256).append_pair("k", kind(name));
    }
    if let Some(e) = &r.expires {
        fragment.append_pair("e", &e.to_rfc3339());
    }
    page.set_fragment(Some(&fragment.finish()));
    page.into()
}
impl Jobs {
    pub(crate) fn new(
        db: Database,
        vault: CredentialVault,
        settings: Arc<SettingsManager>,
        data_dir: &Path,
    ) -> NexusResult<Self> {
        db.with_conn(|c| { c.execute("UPDATE transfers SET status='failed', error='NEXUS was closed before it was sent.' WHERE status='uploading'",[])?; Ok(()) })?;
        Ok(Self {
            db,
            vault,
            settings,
            live: Default::default(),
            probe: Default::default(),
            staging: data_dir.join("Staging"),
        })
    }
    async fn reach(&self, t: &Transport, base: &str) -> Reach {
        let mut guard = self.probe.lock().await;
        if let Some((last, at, up)) = &*guard {
            // A page that is there stays for hours; one that was not is asked for again soon.
            if last == base && at.elapsed() < Duration::from_secs(if *up == Reach::Gone { 60 } else { 21600 }) {
                return *up;
            }
        }
        let allowed = Url::parse(base).is_ok_and(|u| {
            u.username().is_empty()
                && u.password().is_none()
                && u.fragment().is_none()
                && u.query().is_none()
                && (u.scheme() == "https"
                    || (t.litter.scheme() == "http"
                        && u.scheme() == "http"
                        && u.host_str() == Some("127.0.0.1")))
        });
        let mut reach = Reach::Gone;
        if allowed {
            if let Ok(mut r) = t.http.get(base).timeout(Duration::from_secs(6)).send().await {
                if r.status().is_success() {
                    reach = Reach::Old;
                    // It says at its top what it understands.
                    let mut head = Vec::new();
                    while let Ok(Some(part)) = r.chunk().await {
                        head.extend_from_slice(&part);
                        if String::from_utf8_lossy(&head).contains(r#"name="nexus-receiver" content="2""#) {
                            reach = Reach::Now;
                        }
                        if reach == Reach::Now || head.len() > 64 * 1024 {
                            break;
                        }
                    }
                }
            }
        }
        *guard = Some((base.into(), Instant::now(), reach));
        reach
    }
    pub(crate) async fn status(&self, probe: bool) -> NexusResult<Value> {
        let t = Transport::new()?;
        let base = self.settings.get()?.transfers_share_base;
        let reach = if probe { self.reach(&t, &base).await } else { Reach::Gone };
        Ok(json!({"has_key":self.vault.has_secret(PIXEL_KEY), "litterbox_limit":t.litter_limit, "share_online":reach != Reach::Gone, "opens_locked":reach == Reach::Now}))
    }
    pub(crate) async fn set_key(&self, key: &str) -> NexusResult<Value> {
        let key = key.trim();
        if key.is_empty() || key.len() > 4096 || !key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(invalid("Enter a valid Pixeldrain API key."));
        }
        let limit = Transport::new()?.pixel_limit(key).await?;
        self.vault.put_secret(PIXEL_KEY, key)?;
        Ok(json!({"has_key":true,"file_size_limit":limit}))
    }
    pub(crate) fn forget_key(&self) -> NexusResult<Value> {
        self.vault.delete_secret(PIXEL_KEY)?;
        if self.vault.get_secret(PIXEL_KEY)?.is_some() {
            return Err(invalid("Could not remove the Pixeldrain key."));
        }
        Ok(json!({"has_key":false}))
    }
    pub(crate) async fn send(&self, ask: Ask, password: Option<Zeroizing<String>>) -> NexusResult<String> {
        // Caller has resolved every path against staging / download directories.
        let mut size = 0u64;
        if ask.items.is_empty() {
            return Err(invalid("Choose what to send."));
        }
        for it in &ask.items {
            let meta = tokio::fs::metadata(&it.staged_path).await.map_err(|_| NexusError::NotFound(format!("{} is not there any more. Choose it again.", plain(it))))?;
            if !meta.is_file() {
                return Err(invalid("Choose a regular file."));
            }
            size += meta.len();
        }
        if password.as_ref().is_some_and(|p| p.chars().count() < 8) {
            return Err(invalid("Use a password of at least 8 characters."));
        }
        let names: Vec<String> = ask.items.iter().map(plain).collect();
        let many = is_many(&ask.items);
        let name = if many { crate::names::safe(&ask.name, 120).unwrap_or_else(|| "Files".into()) } else { names[0].clone() };
        expiry_hours(&ask.expiry)?;
        let t = Transport::new()?;
        let key = self.vault.get_secret(PIXEL_KEY)?;
        // Said now, not after everything was packed. A ZIP can only get smaller than what goes in.
        let service = Service::select(&ask.service, size, if many && password.is_none() { t.litter_limit.saturating_mul(4) } else { t.litter_limit }, key.is_some(), names.iter().map(String::as_str))?;
        let base = self.settings.get()?.transfers_share_base;
        let id = Uuid::new_v4().to_string();
        let work = serde_json::to_string(&ask)?;
        self.db.with_conn(|c| { c.execute("INSERT INTO transfers(id,name,size,service,created_at,status,files,locked,work) VALUES(?1,?2,?3,?4,?5,'uploading',?6,?7,?8)",params![id,name,size,service.name(),Utc::now().to_rfc3339(),ask.items.len() as i64,password.is_some(),work])?; Ok(()) })?;
        let (tx, rx) = oneshot::channel();
        let gauge = Arc::new(Gauge::new());
        gauge.begin(if password.is_some() { Step::Locking } else if many { Step::Packing } else { Step::Sending }, size);
        self.live.lock().map_err(|_| invalid("Transfer state is unavailable."))?.insert(id.clone(), Live { gauge: gauge.clone(), cancel: Some(tx) });
        let jobs = self.clone();
        let job_id = id.clone();
        tokio::spawn(async move {
            let locked = password.is_some();
            let work = crate::error::guarded(jobs.run(&t, &job_id, ask, name.clone(), names, password, key, gauge.clone()));
            let result = tokio::select! {
                _ = rx => { gauge.stop(); Err(NexusError::Cancelled) },
                res = work => res,
            };
            match result {
                Ok((receipt, sent_as, size)) => {
                    let share = share_link(&base, jobs.reach(&t, &base).await, &receipt, &sent_as, size, locked);
                    let _ = jobs.db.with_conn(|c| { c.execute("UPDATE transfers SET status='ready',sha256=?1,direct=?2,share=?3,expires=?4 WHERE id=?5",params![receipt.sha256,receipt.direct,share,receipt.expires.map(|v| v.to_rfc3339()),job_id])?; Ok(()) });
                }
                Err(e) => {
                    let state = if matches!(e, NexusError::Cancelled) { "cancelled" } else { "failed" };
                    let _ = jobs.db.with_conn(|c| {
                        c.execute("UPDATE transfers SET status=?1,error=?2 WHERE id=?3", params![state, e.said(), job_id])?;
                        Ok(())
                    });
                }
            }
            if let Ok(mut live) = jobs.live.lock() {
                live.remove(&job_id);
            };
        });
        Ok(id)
    }
    /// Makes the parcel and sends it. A line that breaks costs only time.
    #[allow(clippy::too_many_arguments)]
    async fn run(&self, t: &Transport, id: &str, ask: Ask, name: String, names: Vec<String>, password: Option<Zeroizing<String>>, key: Option<Zeroizing<String>>, gauge: Arc<Gauge>) -> NexusResult<(Receipt, String, u64)> {
        let (items, dir, g, label) = (ask.items, self.staging.clone(), gauge.clone(), name.clone());
        let made = tokio::task::spawn_blocking(move || make(&items, &label, password.as_ref(), &g, &dir)).await.map_err(|e| NexusError::Internal(e.to_string()))??;
        let size = tokio::fs::metadata(&made.path).await?.len();
        // The parcel is made: now it is known where it can go.
        let service = Service::select(&ask.service, size, t.litter_limit, key.is_some(), names.iter().map(String::as_str))?;
        self.db.with_conn(|c| Ok(c.execute("UPDATE transfers SET size=?1,service=?2 WHERE id=?3", params![size, service.name(), id])?))?;
        for wait in AGAIN.into_iter().map(Some).chain([None]) {
            gauge.begin(Step::Sending, size);
            let file = File::open(&made.path).await?;
            let r = t.upload(file, &made.name, size, service, &ask.expiry, key.as_ref().map(|k| k.as_str()), gauge.done.clone()).await;
            match (r, wait) {
                (Err(NexusError::Network(_)), Some(ms)) => {
                    gauge.begin(Step::Line, 0);
                    // The stand-in of the tests is not made to wait a minute.
                    tokio::time::sleep(Duration::from_millis(if t.litter.scheme() == "http" { ms / 20 } else { ms })).await;
                    let since = Instant::now();
                    while crate::online::state().line == crate::online::Line::No && since.elapsed() < PATIENCE {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                }
                (r, _) => return Ok((r?, made.name.clone(), size)),
            }
        }
        Err(unavailable())
    }
    /// Once more, with what is still here. The password is not kept: it has to be typed again.
    pub(crate) async fn again(&self, id: &str, password: Option<Zeroizing<String>>) -> NexusResult<String> {
        let (work, locked, status): (Option<String>, bool, String) = self.db.with_conn(|c| Ok(c.query_row("SELECT work,locked,status FROM transfers WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?))?;
        if !matches!(status.as_str(), "failed" | "cancelled" | "expired") {
            return Err(invalid("This one is on its way or still online."));
        }
        if locked && password.is_none() {
            return Err(invalid("Type the password again: NEXUS does not keep it."));
        }
        let ask: Ask = work.and_then(|w| serde_json::from_str(&w).ok()).ok_or_else(|| invalid("Choose the file again."))?;
        let new = self.send(ask, password).await?;
        self.db.with_conn(|c| Ok(c.execute("UPDATE transfers SET status='deleted',share=NULL,direct=NULL,work=NULL WHERE id=?1", [id])?))?;
        Ok(new)
    }
    pub(crate) fn cancel(&self, id: &str) -> NexusResult<()> {
        let mut live = self
            .live
            .lock()
            .map_err(|_| invalid("Transfer state is unavailable."))?;
        live.get_mut(id)
            .and_then(|j| {
                j.gauge.stop();
                j.cancel.take()
            })
            .ok_or_else(|| invalid("This transfer is no longer uploading."))?
            .send(())
            .map_err(|_| invalid("This transfer has already finished."))
    }
    pub(crate) fn has_live_jobs(&self) -> bool {
        self.live
            .lock()
            .map(|jobs| !jobs.is_empty())
            .unwrap_or(false)
    }
    pub(crate) fn list(&self) -> NexusResult<Vec<Transfer>> {
        let mut rows = self.db.with_conn(|c| {
            c.execute("UPDATE transfers SET status='expired' WHERE status='ready' AND expires IS NOT NULL AND julianday(expires)<=julianday('now')",[])?;
            let mut stmt = c.prepare("SELECT id,name,size,service,created_at,status,error,sha256,direct,share,expires,files,locked,work FROM transfers WHERE status!='deleted' ORDER BY created_at DESC")?;
            let result = stmt.query_map([],|r|Ok(Transfer{id:r.get(0)?,name:r.get(1)?,size:r.get(2)?,service:r.get(3)?,created_at:r.get(4)?,status:r.get(5)?,error:r.get(6)?,sha256:r.get(7)?,direct:r.get(8)?,share:r.get(9)?,expires:r.get(10)?,sent:0,speed_bps:None,files:r.get(11)?,locked:r.get(12)?,phase:None,total:0,again:r.get::<_,Option<String>>(13)?.and_then(|w|serde_json::from_str::<Ask>(&w).ok()).is_some_and(|a|a.items.iter().all(|i|Path::new(&i.staged_path).is_file()))}))?.collect::<Result<Vec<_>,_>>()?;
            Ok(result)
        })?;
        let live = self
            .live
            .lock()
            .map_err(|_| invalid("Transfer state is unavailable."))?;
        for r in &mut rows {
            if let Some(j) = live.get(&r.id) {
                (r.sent, r.total, r.speed_bps) = j.gauge.now();
                r.phase = Some(j.gauge.word());
            } else if r.status == "ready" {
                r.sent = r.size;
            }
        }
        Ok(rows)
    }
    pub(crate) async fn delete(&self, id: &str) -> NexusResult<Value> {
        let row = self
            .list()?
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| invalid("Transfer not found."))?;
        if row.status == "uploading" {
            return Err(invalid("Cancel the upload first."));
        }
        if row.service == "pixeldrain" && row.status == "ready" {
            let key = self
                .vault
                .get_secret(PIXEL_KEY)?
                .ok_or_else(|| invalid("Reconnect your Pixeldrain account to delete this file."))?;
            let remote = row
                .direct
                .as_deref()
                .and_then(|v| v.strip_prefix("https://pixeldrain.com/api/file/"))
                .ok_or_else(unexpected)?;
            Transport::new()?.delete_pixel(&key, remote).await?;
        }
        self.db.with_conn(|c| {
            c.execute(
                "UPDATE transfers SET status='deleted',share=NULL,direct=NULL,work=NULL WHERE id=?1",
                [id],
            )?;
            Ok(())
        })?;
        Ok(
            json!({"message":if row.service=="litterbox" && row.status=="ready" {"Removed from the list. It stays online until it expires."} else {"Removed."}}),
        )
    }
    pub(crate) fn qr(&self, id: &str) -> NexusResult<Value> {
        let link = self
            .list()?
            .into_iter()
            .find(|r| r.id == id && r.status == "ready")
            .and_then(|r| r.share)
            .ok_or_else(|| invalid("This transfer is not ready."))?;
        let (_, svg, _) = crate::qr::QrStudioManager::render_qr_png_and_svg(
            &link,
            [12, 14, 20, 255],
            [255, 255, 255, 255],
            "rounded",
            320,
            None,
            &Default::default(),
        )?;
        Ok(json!({"svg":svg,"url":link}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn history_recovers_without_contacting_a_provider() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.db")).unwrap();
        db.with_conn(|c|{c.execute_batch("INSERT INTO transfers(id,name,size,service,created_at,status) VALUES('a','a.txt',1,'litterbox','2020-01-01','uploading'); INSERT INTO transfers(id,name,size,service,created_at,status,expires) VALUES('b','b.txt',2,'litterbox','2020-01-01','ready','2020-01-02T00:00:00Z');")?; Ok(())}).unwrap();
        let jobs = Jobs::new(
            db.clone(),
            CredentialVault::new(dir.path()).unwrap(),
            Arc::new(SettingsManager::new(db, dir.path().into())),
            dir.path(),
        )
        .unwrap();
        let rows = jobs.list().unwrap();
        assert!(
            rows.iter()
                .any(|r| r.status == "failed" && !r.again && r.error.as_deref().is_some_and(|e| e.starts_with("NEXUS was closed")))
        );
        assert!(rows.iter().any(|r| r.status == "expired"));
        assert!(jobs.cancel("a").is_err());
        assert!(jobs.qr("b").is_err());
        jobs.delete("a").await.unwrap();
        assert_eq!(jobs.list().unwrap().len(), 1);
    }
    #[test]
    fn fragment_contains_metadata_only_after_the_hash() {
        let r = |direct: &str| Receipt { direct: direct.into(), sha256: "0".repeat(64), expires: None };
        let (cat, litter) = (r("https://files.catbox.moe/a.mp4"), r("https://litter.catbox.moe/a.mp4"));
        let base = "https://example.org/NEXUS/";
        let name = "Città & mare.mp4";
        assert_eq!(share_link(base, Reach::Gone, &cat, name, 420, false), cat.direct);
        // The page of an older version does not know this address.
        assert_eq!(share_link(base, Reach::Old, &litter, name, 420, false), litter.direct);
        for (reach, r) in [(Reach::Old, &cat), (Reach::Now, &litter)] {
            let link = share_link(base, reach, r, name, 420, false);
            let (before, after) = link.split_once('#').unwrap();
            assert_eq!(before, base);
            let pairs = url::form_urlencoded::parse(after.as_bytes()).collect::<HashMap<_, _>>();
            assert_eq!((&*pairs["n"], &*pairs["k"]), (name, "video"));
            assert_eq!(URL_SAFE_NO_PAD.decode(pairs["u"].as_bytes()).unwrap(), r.direct.as_bytes());
        }
        // Of a locked one only the size.
        assert_eq!(share_link(base, Reach::Old, &cat, name, 420, true), cat.direct);
        let link = share_link(base, Reach::Now, &litter, name, 420, true);
        assert!(link.starts_with("https://example.org/NEXUS/open.html#u=") && !link.contains("mare") && !link.contains(&"0".repeat(64)), "{link}");
    }
}
