//! Persistent transfer jobs; live counters and cancellation handles are process-local.
use super::*;
use crate::{db::Database, settings::SettingsManager, tempmail::keyring::CredentialVault};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::params;
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Mutex, time::Instant};
use tokio::sync::oneshot;
use uuid::Uuid;
const PIXEL_KEY: &str = "pixeldrain_api_key";

struct Live {
    sent: Arc<AtomicU64>,
    start: Instant,
    cancel: Option<oneshot::Sender<()>>,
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
}
type Probe = Arc<tokio::sync::Mutex<Option<(String, Instant, bool)>>>;
#[derive(Clone)]
pub(crate) struct Jobs {
    db: Database,
    vault: CredentialVault,
    settings: Arc<SettingsManager>,
    live: Arc<Mutex<HashMap<String, Live>>>,
    probe: Probe,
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
fn share_link(base: &str, online: bool, r: &Receipt, name: &str, size: u64) -> String {
    let fallback = || r.direct.clone();
    // The hosted receiver deliberately supports only the domains in its public
    // contract. Some Litterbox responses use litter.catbox.moe: use them directly.
    if !online
        || Url::parse(&r.direct)
            .ok()
            .and_then(|u| u.host_str().map(String::from))
            .as_deref()
            == Some("litter.catbox.moe")
    {
        return fallback();
    }
    let Ok(mut page) = Url::parse(base) else {
        return fallback();
    };
    let mut fragment = url::form_urlencoded::Serializer::new(String::new());
    fragment
        .append_pair("u", &URL_SAFE_NO_PAD.encode(r.direct.as_bytes()))
        .append_pair("n", name)
        .append_pair("s", &size.to_string())
        .append_pair("h", &r.sha256)
        .append_pair("k", kind(name));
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
    ) -> NexusResult<Self> {
        db.with_conn(|c| { c.execute("UPDATE transfers SET status='failed', error='Interrupted' WHERE status='uploading'",[])?; Ok(()) })?;
        Ok(Self {
            db,
            vault,
            settings,
            live: Default::default(),
            probe: Default::default(),
        })
    }
    async fn page_online(&self, t: &Transport, base: &str) -> bool {
        let mut guard = self.probe.lock().await;
        if let Some((last, at, up)) = &*guard {
            if last == base && at.elapsed() < Duration::from_secs(21600) {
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
        let online = allowed
            && t.http
                .head(base)
                .timeout(Duration::from_secs(5))
                .send()
                .await
                .is_ok_and(|r| r.status().is_success());
        *guard = Some((base.into(), Instant::now(), online));
        online
    }
    pub(crate) async fn status(&self, probe: bool) -> NexusResult<Value> {
        let t = Transport::new()?;
        let base = self.settings.get()?.transfers_share_base;
        Ok(
            json!({"has_key":self.vault.has_secret(PIXEL_KEY), "litterbox_limit":t.litter_limit,"share_online":probe && self.page_online(&t,&base).await}),
        )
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
    pub(crate) async fn send(
        &self,
        path: &Path,
        request: &str,
        expiry: &str,
    ) -> NexusResult<String> {
        // Caller has resolved this path against staging / download directories.
        let file = File::open(path).await?;
        let meta = file.metadata().await?;
        if !meta.is_file() {
            return Err(invalid("Choose a regular file."));
        }
        let size = meta.len();
        let name = crate::given_name(path);
        expiry_hours(expiry)?;
        let t = Transport::new()?;
        let key = self.vault.get_secret(PIXEL_KEY)?;
        let service = Service::select(request, size, t.litter_limit, key.is_some(), &name)?;
        let base = self.settings.get()?.transfers_share_base;
        let id = Uuid::new_v4().to_string();
        self.db.with_conn(|c| { c.execute("INSERT INTO transfers(id,name,size,service,created_at,status) VALUES(?1,?2,?3,?4,?5,'uploading')",params![id,name,size,service.name(),Utc::now().to_rfc3339()])?; Ok(()) })?;
        let (tx, rx) = oneshot::channel();
        let sent = Arc::new(AtomicU64::new(0));
        self.live
            .lock()
            .map_err(|_| invalid("Transfer state is unavailable."))?
            .insert(
                id.clone(),
                Live {
                    start: Instant::now(),
                    sent: sent.clone(),
                    cancel: Some(tx),
                },
            );
        let jobs = self.clone();
        let job_id = id.clone();
        let expiry = expiry.to_owned();
        tokio::spawn(async move {
            let result = tokio::select! {
                _ = rx => Err(NexusError::Cancelled),
                res = crate::error::guarded(t.upload(file,&name,size,service,&expiry,key.as_ref().map(|k| k.as_str()),sent)) => res,
            };
            match result {
                Ok(receipt) => {
                    let share = share_link(
                        &base,
                        jobs.page_online(&t, &base).await,
                        &receipt,
                        &name,
                        size,
                    );
                    let _ = jobs.db.with_conn(|c| { c.execute("UPDATE transfers SET status='ready',sha256=?1,direct=?2,share=?3,expires=?4 WHERE id=?5",params![receipt.sha256,receipt.direct,share,receipt.expires.map(|v| v.to_rfc3339()),job_id])?; Ok(()) });
                }
                Err(e) => {
                    let state = if matches!(e, NexusError::Cancelled) {
                        "cancelled"
                    } else {
                        "failed"
                    };
                    let _ = jobs.db.with_conn(|c| {
                        c.execute(
                            "UPDATE transfers SET status=?1,error=?2 WHERE id=?3",
                            params![state, e.said(), job_id],
                        )?;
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
    pub(crate) fn cancel(&self, id: &str) -> NexusResult<()> {
        let mut live = self
            .live
            .lock()
            .map_err(|_| invalid("Transfer state is unavailable."))?;
        live.get_mut(id)
            .and_then(|j| j.cancel.take())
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
            let mut stmt = c.prepare("SELECT id,name,size,service,created_at,status,error,sha256,direct,share,expires FROM transfers WHERE status!='deleted' ORDER BY created_at DESC")?;
            let result = stmt.query_map([],|r|Ok(Transfer{id:r.get(0)?,name:r.get(1)?,size:r.get(2)?,service:r.get(3)?,created_at:r.get(4)?,status:r.get(5)?,error:r.get(6)?,sha256:r.get(7)?,direct:r.get(8)?,share:r.get(9)?,expires:r.get(10)?,sent:0,speed_bps:None}))?.collect::<Result<Vec<_>,_>>()?;
            Ok(result)
        })?;
        let live = self
            .live
            .lock()
            .map_err(|_| invalid("Transfer state is unavailable."))?;
        for r in &mut rows {
            if let Some(j) = live.get(&r.id) {
                r.sent = j.sent.load(Ordering::Relaxed);
                let secs = j.start.elapsed().as_secs_f64();
                r.speed_bps = (r.sent > 0 && secs > 0.0).then(|| r.sent as f64 / secs);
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
                "UPDATE transfers SET status='deleted',share=NULL,direct=NULL WHERE id=?1",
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
        )
        .unwrap();
        let rows = jobs.list().unwrap();
        assert!(
            rows.iter()
                .any(|r| r.status == "failed" && r.error.as_deref() == Some("Interrupted"))
        );
        assert!(rows.iter().any(|r| r.status == "expired"));
        assert!(jobs.cancel("a").is_err());
        assert!(jobs.qr("b").is_err());
        jobs.delete("a").await.unwrap();
        assert_eq!(jobs.list().unwrap().len(), 1);
    }
    #[test]
    fn fragment_contains_metadata_only_after_the_hash() {
        let r = Receipt {
            direct: "https://files.catbox.moe/a.mp4".into(),
            sha256: "0".repeat(64),
            expires: None,
        };
        let base = "https://example.org/NEXUS/";
        let name = "Città & mare.mp4";
        assert_eq!(share_link(base, false, &r, name, 420), r.direct);
        let link = share_link(base, true, &r, name, 420);
        let (before, after) = link.split_once('#').unwrap();
        assert_eq!(before, base);
        let pairs = url::form_urlencoded::parse(after.as_bytes()).collect::<HashMap<_, _>>();
        assert_eq!(pairs["n"], name);
        assert_eq!(pairs["k"], "video");
        assert_eq!(
            URL_SAFE_NO_PAD.decode(pairs["u"].as_bytes()).unwrap(),
            r.direct.as_bytes()
        );
    }
}
