//! Streaming file delivery to Litterbox and Pixeldrain; no credentials in transfer records.
//! Litterbox tools.php: multipart reqtype=fileupload, time and fileToUpload.
//! Pixeldrain official api_file.md/api_user.md: GET /user, PUT /file/{name} (raw
//! body), DELETE /file/{id}. A retention policy is not a guaranteed expiry date.
pub(crate) mod jobs;
pub(crate) mod parcel;
use crate::error::{NexusError, NexusResult};
use chrono::{DateTime, Utc};
use futures_util::stream;
use reqwest::{Client, Response, multipart};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{fs::File, io::AsyncReadExt};
use url::Url;

const GIB: u64 = 1024 * 1024 * 1024;
const CHUNK: usize = 128 * 1024;
const LITTER: &str = "https://litterbox.catbox.moe/resources/internals/api.php";
const PIXEL: &str = "https://pixeldrain.com/api";
fn invalid(s: &str) -> NexusError {
    NexusError::Validation(s.into())
}
fn unavailable() -> NexusError {
    NexusError::Network("The file service did not respond. Try again later.".into())
}
fn unexpected() -> NexusError {
    NexusError::Network("The file service sent an answer NEXUS cannot read.".into())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Service {
    Litterbox,
    Pixeldrain,
}
impl Service {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Litterbox => "litterbox",
            Self::Pixeldrain => "pixeldrain",
        }
    }
    /// Litterbox asks for no programs and no Word files. What is inside a parcel counts too: the wish is about the
    /// content, not about the name on the outside.
    fn refused<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
        names.into_iter().find(|n| {
            let ext = Path::new(n).extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            matches!(ext.as_str(), "exe" | "scr" | "cpl" | "doc" | "docx" | "docm" | "jar" | "html" | "htm" | "svg" | "lnk" | "bat" | "cmd" | "msi")
        })
    }
    pub(crate) fn select<'a>(request: &str, size: u64, litter_limit: u64, has_key: bool, names: impl IntoIterator<Item = &'a str>) -> NexusResult<Self> {
        if size == 0 {
            return Err(invalid("Choose a file that is not empty."));
        }
        const OTHERWISE: &str = "Add a Pixeldrain key in Settings › Accounts, or hand it over nearby, on the same Wi-Fi.";
        let (large, refused) = (size > litter_limit, Self::refused(names));
        match request {
            "auto" | "litterbox" if !large && refused.is_none() => Ok(Self::Litterbox),
            "auto" | "pixeldrain" if has_key => Ok(Self::Pixeldrain),
            "pixeldrain" => Err(invalid("Add a Pixeldrain key in Settings › Accounts to send this file.")),
            "auto" | "litterbox" => Err(invalid(&match refused {
                Some(n) if !large => format!("Litterbox does not take programs and Word files ({n}). {}", if has_key { "Choose Pixeldrain instead." } else { OTHERWISE }),
                _ => format!("This is more than Litterbox takes ({}). {}", crate::downloader::human_bytes(litter_limit), if has_key { "Choose Pixeldrain instead." } else { OTHERWISE }),
            })),
            _ => Err(invalid("Choose Automatic, Litterbox or Pixeldrain.")),
        }
    }
}
fn endpoint(var: &str, official: &str) -> NexusResult<Url> {
    match std::env::var(var) {
        Err(_) => Ok(Url::parse(official).expect("static provider URL")),
        Ok(test) => Url::parse(&test)
            .ok()
            .filter(|u| {
                u.scheme() == "http"
                    && matches!(u.host_str(), Some("127.0.0.1" | "[::1]"))
                    && u.username().is_empty()
                    && u.password().is_none()
                    && u.query().is_none()
                    && u.fragment().is_none()
            })
            .ok_or_else(|| invalid("The transfer test endpoint must be a loopback URL.")),
    }
}
#[derive(Clone)]
pub(crate) struct Transport {
    http: Client,
    litter: Url,
    pixel: Url,
    pub(crate) litter_limit: u64,
}
pub(crate) struct Receipt {
    pub(crate) direct: String,
    pub(crate) sha256: String,
    pub(crate) expires: Option<DateTime<Utc>>,
}
#[derive(Deserialize)]
struct PixelInfo {
    id: String,
    size: u64,
    hash_sha256: Option<String>,
    delete_after_date: Option<DateTime<Utc>>,
}

async fn response_bytes(mut response: Response) -> NexusResult<Vec<u8>> {
    match response.status().as_u16() {
        200..=299 => {}
        401 | 403 => {
            return Err(invalid(
                "The service refused access. Check the account and API key.",
            ));
        }
        413 => return Err(invalid("The file exceeds this account’s upload limit.")),
        429 => return Err(invalid("Too many requests. Try again later.")),
        _ => return Err(unavailable()),
    }
    let mut data = Vec::new();
    while let Some(part) = response.chunk().await.map_err(|_| unavailable())? {
        if data.len() + part.len() > 64 * 1024 {
            return Err(unexpected());
        }
        data.extend_from_slice(&part);
    }
    Ok(data)
}
fn file_id(id: &str) -> NexusResult<&str> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        Err(unexpected())
    } else {
        Ok(id)
    }
}
fn expiry_hours(expiry: &str) -> NexusResult<i64> {
    match expiry {
        "1h" => Ok(1),
        "12h" => Ok(12),
        "24h" => Ok(24),
        "72h" => Ok(72),
        _ => Err(invalid("Choose 1, 12, 24 or 72 hours.")),
    }
}
fn litter_link(raw: &[u8]) -> NexusResult<String> {
    let url = Url::parse(std::str::from_utf8(raw).map_err(|_| unexpected())?.trim())
        .map_err(|_| unexpected())?;
    let name = url.path().trim_start_matches('/');
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some("litterbox.catbox.moe" | "files.catbox.moe" | "litter.catbox.moe")
        )
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
        || name.is_empty()
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err(unexpected());
    }
    Ok(url.into())
}
impl Transport {
    pub(crate) fn new() -> NexusResult<Self> {
        let litter = endpoint("NEXUS_LITTERBOX_URL", LITTER)?;
        // Only a local fixture may lower the threshold, never a production server.
        let litter_limit = if litter.scheme() == "http" {
            std::env::var("NEXUS_TEST_LITTER_LIMIT")
                .ok()
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(GIB)
                .min(GIB)
        } else {
            GIB
        };
        Ok(Self {
            http: crate::http()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(20))
                .build()?,
            litter,
            pixel: endpoint("NEXUS_PIXELDRAIN_URL", PIXEL)?,
            litter_limit,
        })
    }
    fn pixel_url(&self, path: &[&str]) -> Url {
        let mut url = self.pixel.clone();
        url.path_segments_mut()
            .expect("http URL")
            .pop_if_empty()
            .extend(path.iter().copied());
        url
    }
    pub(crate) async fn pixel_limit(&self, key: &str) -> NexusResult<Option<u64>> {
        let res = self
            .http
            .get(self.pixel_url(&["user"]))
            .basic_auth("", Some(key))
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| unavailable())?;
        let account: serde_json::Value =
            serde_json::from_slice(&response_bytes(res).await?).map_err(|_| unexpected())?;
        if !account["username"].is_string() {
            return Err(unexpected());
        }
        if account["can_upload"].as_bool() == Some(false) {
            return Err(invalid("Verify your email in Pixeldrain before uploading."));
        }
        match account["subscription"]["file_size_limit"].as_i64() {
            Some(-1) => Ok(None),
            Some(n) if n > 0 => Ok(Some(n as u64)),
            _ => Err(unexpected()),
        }
    }
    pub(crate) async fn delete_pixel(&self, key: &str, id: &str) -> NexusResult<()> {
        let res = self
            .http
            .delete(self.pixel_url(&["file", file_id(id)?]))
            .basic_auth("", Some(key))
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| unavailable())?;
        let ack: serde_json::Value =
            serde_json::from_slice(&response_bytes(res).await?).map_err(|_| unexpected())?;
        if ack["success"].as_bool() == Some(true) {
            Ok(())
        } else {
            Err(unexpected())
        }
    }
    /// Does the link open? Asked once it is there, so that nobody gets one that leads nowhere. Only a clear no counts:
    /// a service may refuse to answer a program and still serve everybody else.
    async fn opens(&self, direct: &str) -> bool {
        if self.litter.scheme() == "http" {
            return true; // the stand-in of the tests has no such address
        }
        for wait in [0, 2, 5] {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            match self.http.head(direct).timeout(Duration::from_secs(12)).send().await {
                Ok(r) if matches!(r.status().as_u16(), 404 | 410) => {}
                _ => return true,
            }
        }
        false
    }
    // Dropping this future drops the request and the open file. Only a bounded
    // chunk is read per poll; the counter tracks bytes supplied to the HTTP body.
    pub(crate) async fn upload(
        &self,
        file: File,
        name: &str,
        size: u64,
        service: Service,
        expiry: &str,
        key: Option<&str>,
        sent: Arc<AtomicU64>,
    ) -> NexusResult<Receipt> {
        let hours = expiry_hours(expiry)?;
        if let Some(k) = key.filter(|_| service == Service::Pixeldrain) {
            if self.pixel_limit(k).await?.is_some_and(|max| size > max) {
                return Err(invalid("This file exceeds your Pixeldrain plan limit."));
            }
        }
        // Its fingerprint is taken while it goes out: a large file is read once.
        let (hash, short) = (Arc::new(std::sync::Mutex::new(Sha256::new())), Arc::new(AtomicBool::new(false)));
        let body = reqwest::Body::wrap_stream(stream::try_unfold(
            (file, sent.clone(), size, hash.clone(), short.clone()),
            |(mut f, progress, left, hash, short)| async move {
                if left == 0 {
                    return Ok::<_, std::io::Error>(None);
                }
                let mut buf = vec![0; left.min(CHUNK as u64) as usize];
                let n = f.read(&mut buf).await?;
                if n == 0 {
                    short.store(true, Ordering::SeqCst);
                    return Err(std::io::ErrorKind::UnexpectedEof.into());
                }
                buf.truncate(n);
                if let Ok(mut h) = hash.lock() {
                    h.update(&buf);
                }
                progress.fetch_add(n as u64, Ordering::Relaxed);
                Ok(Some((bytes::Bytes::from(buf), (f, progress, left - n as u64, hash, short))))
            },
        ));
        let req = match service {
            Service::Litterbox => self.http.post(self.litter.clone()).multipart(
                multipart::Form::new()
                    .text("reqtype", "fileupload")
                    .text("time", expiry.to_owned())
                    .part(
                        "fileToUpload",
                        multipart::Part::stream_with_length(body, size).file_name(name.to_owned()),
                    ),
            ),
            Service::Pixeldrain => self
                .http
                .put(self.pixel_url(&["file", name]))
                .basic_auth("", key)
                .header("content-length", size)
                .body(body),
        };
        let answer = req.send().await.map_err(|_| if short.load(Ordering::SeqCst) { invalid("The file changed while it was sent. Choose it again.") } else { unavailable() })?;
        let data = response_bytes(answer).await?;
        if sent.load(Ordering::Relaxed) != size {
            return Err(unexpected());
        }
        let sha256 = hash.lock().map(|h| hex::encode(h.clone().finalize())).map_err(|_| unexpected())?;
        let (direct, expires) = match service {
            Service::Litterbox => (
                litter_link(&data)?,
                Some(Utc::now() + chrono::Duration::hours(hours)),
            ),
            Service::Pixeldrain => {
                let info: PixelInfo = serde_json::from_slice(&data).map_err(|_| unexpected())?;
                if info.size != size || info.hash_sha256.as_ref().is_some_and(|v| v != &sha256) {
                    return Err(unexpected());
                }
                (
                    format!("https://pixeldrain.com/api/file/{}", file_id(&info.id)?),
                    info.delete_after_date.filter(|d| d.timestamp() > 0),
                )
            }
        };
        if !self.opens(&direct).await {
            return Err(NexusError::Network("The service took the file, but its link does not open. Try again later.".into()));
        }
        Ok(Receipt {
            direct,
            sha256,
            expires,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        body::Bytes,
        extract::OriginalUri,
        http::{HeaderMap, Method, StatusCode},
        response::{IntoResponse, Response},
        routing::any,
    };
    use serde_json::json;

    #[test]
    fn service_selection_and_strict_receipts() {
        assert_eq!(Service::select("auto", GIB, GIB, false, ["a.mp4"]).unwrap(), Service::Litterbox);
        assert_eq!(Service::select("auto", 3 * GIB, GIB, true, ["a.mp4"]).unwrap(), Service::Pixeldrain);
        assert!(Service::select("auto", GIB + 1, GIB, false, ["a.mp4"]).is_err());
        assert!(Service::select("litterbox", GIB + 1, GIB, true, ["a.mp4"]).is_err());
        assert!(Service::select("auto", 21, GIB, false, ["a.EXE"]).is_err());
        // Also inside a parcel; and with a key it goes where it is welcome.
        assert!(Service::select("auto", 21, GIB, false, ["a.txt", "Relazione.docx"]).unwrap_err().said().contains("Relazione.docx"));
        assert_eq!(Service::select("auto", 21, GIB, true, ["a.txt", "Relazione.docx"]).unwrap(), Service::Pixeldrain);
        assert!(Service::select("litterbox", 21, GIB, true, ["Relazione.docx"]).is_err());
        assert!(expiry_hours("2h").is_err());
        for bad in [
            "https://files.catbox.moe.bad.test/x",
            "http://files.catbox.moe/x",
            "https://files.catbox.moe:8443/x",
            "https://user@files.catbox.moe/x",
            "not a link",
        ] {
            assert!(litter_link(bad.as_bytes()).is_err());
        }
        assert!(file_id("../user").is_err());
    }
    async fn provider(
        method: Method,
        OriginalUri(uri): OriginalUri,
        headers: HeaderMap,
        bytes: Bytes,
    ) -> Response {
        if uri.path() == "/litter" {
            let raw = std::str::from_utf8(&bytes).unwrap();
            for required in [
                "name=\"fileToUpload\"",
                "name=\"time\"",
                "24h",
                "fileupload",
                "hello",
            ] {
                assert!(raw.contains(required));
            }
            assert!(headers.get("authorization").is_none());
            return "https://files.catbox.moe/abc.txt".into_response();
        }
        if headers.get("authorization").and_then(|h| h.to_str().ok()) != Some("Basic OmtleQ==") {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        match (method.as_str(),uri.path()) {
            ("GET","/api/user") => Json(json!({"username":"test","can_upload":true,"subscription":{"file_size_limit":5000000000u64}})).into_response(),
            ("PUT","/api/file/hello%20world.txt") => { assert_eq!(bytes.as_ref(),b"hello"); Json(json!({"id":"test123","size":5,"delete_after_date":"0001-01-01T00:00:00Z"})).into_response() }
            ("DELETE","/api/file/test123") => Json(json!({"success":true})).into_response(),
            _ => StatusCode::NOT_FOUND.into_response(),
        }
    }
    #[tokio::test]
    async fn real_http_bodies_and_confirmed_delete() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, Router::new().fallback(any(provider)))
                .await
                .unwrap();
        });
        let mut t = Transport::new().unwrap();
        t.pixel = Url::parse(&format!("{base}/api")).unwrap();
        t.litter = Url::parse(&format!("{base}/litter")).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hello world.txt");
        std::fs::write(&path, b"hello").unwrap();
        for service in [Service::Litterbox, Service::Pixeldrain] {
            let progress = Arc::new(AtomicU64::new(0));
            let receipt = t
                .upload(
                    File::open(&path).await.unwrap(),
                    "hello world.txt",
                    5,
                    service,
                    "24h",
                    Some("key"),
                    progress.clone(),
                )
                .await
                .unwrap();
            assert_eq!(
                receipt.sha256,
                "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
            );
            assert_eq!(progress.load(Ordering::Relaxed), 5);
            assert_eq!(receipt.expires.is_some(), service == Service::Litterbox);
            assert!(receipt.direct.starts_with("https://"));
        }
        assert!(t.pixel_limit("wrong").await.is_err());
        t.delete_pixel("key", "test123").await.unwrap();
        server.abort();
    }
}
