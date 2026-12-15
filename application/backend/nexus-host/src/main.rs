#![deny(warnings)]
#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

#[cfg(target_os = "windows")]
mod win32_webview;

use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Query, State,
    },
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use nexus_core::{
    ai::{AiPullModelRequest, AiStreamChatRequest},
    downloader::EnqueueDownloadRequest,
    NexusEngine,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use tower_http::{
    cors::{AllowOrigin, Any, CorsLayer},
    services::{ServeDir, ServeFile},
};

static CLIENT_CONNECTED: AtomicBool = AtomicBool::new(false);
static LAST_HEARTBEAT_MS: AtomicI64 = AtomicI64::new(0);
static ACTIVE_WS_CLIENTS: AtomicUsize = AtomicUsize::new(0);

struct WsPresenceGuard;
impl WsPresenceGuard {
    fn new() -> Self {
        ACTIVE_WS_CLIENTS.fetch_add(1, Ordering::SeqCst);
        record_client_activity();
        Self
    }
}
impl Drop for WsPresenceGuard {
    fn drop(&mut self) {
        ACTIVE_WS_CLIENTS.fetch_sub(1, Ordering::SeqCst);
        record_client_activity();
    }
}

async fn handle_ws_presence(
    State(engine): State<NexusEngine>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let mut tempmail_rx = engine.tempmail.subscribe_events();
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let _guard = WsPresenceGuard::new();
        let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(20));
        loop {
            tokio::select! {
                _ = ping_interval.tick() => {
                    record_client_activity();
                    if socket.send(Message::Text("{\"type\":\"keepalive\"}".into())).await.is_err() {
                        break;
                    }
                }
                Ok(evt) = tempmail_rx.recv() => {
                    if socket.send(Message::Text(evt.to_string().into())).await.is_err() {
                        break;
                    }
                }
                msg = socket.recv() => {
                    match msg {
                        Some(Ok(_)) => record_client_activity(),
                        _ => break,
                    }
                }
            }
        }
    })
}

fn record_client_activity() {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    LAST_HEARTBEAT_MS.store(now_ms, Ordering::Relaxed);
    CLIENT_CONNECTED.store(true, Ordering::Relaxed);
}

include!(concat!(env!("OUT_DIR"), "/embedded_assets.rs"));

#[derive(Deserialize)]
struct RpcEnvelope {
    cmd: String,
    #[serde(default)]
    args: Value,
}

#[derive(Serialize)]
struct RpcResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<nexus_core::error::ApiErrorPayload>,
}

async fn handle_rpc(
    State(engine): State<NexusEngine>,
    Json(req): Json<RpcEnvelope>,
) -> impl IntoResponse {
    record_client_activity();
    match engine.dispatch(&req.cmd, req.args).await {
        Ok(data) => (
            StatusCode::OK,
            Json(RpcResponse {
                ok: true,
                data: Some(data),
                error: None,
            }),
        ),
        Err(err) => (
            StatusCode::OK,
            Json(RpcResponse {
                ok: false,
                data: None,
                error: Some(err.to_payload()),
            }),
        ),
    }
}

async fn handle_ai_chat_stream(
    State(engine): State<NexusEngine>,
    Json(req): Json<AiStreamChatRequest>,
) -> Response {
    record_client_activity();
    match engine.ai.start_chat_stream(req).await {
        Ok(rx) => {
            let byte_stream = futures_util::stream::unfold(rx, |mut rx| async move {
                let line = rx.recv().await?;
                record_client_activity();
                Some((Ok::<Bytes, std::convert::Infallible>(Bytes::from(line)), rx))
            });
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-cache, no-transform")
                .header("X-Accel-Buffering", "no")
                .body(Body::from_stream(byte_stream))
                .unwrap()
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "error": err.to_payload(),
            })),
        )
            .into_response(),
    }
}

async fn handle_ai_pull_stream(
    State(engine): State<NexusEngine>,
    Json(req): Json<AiPullModelRequest>,
) -> Response {
    record_client_activity();
    match engine.ai.start_pull_stream(req).await {
        Ok(rx) => {
            let byte_stream = futures_util::stream::unfold(rx, |mut rx| async move {
                let line = rx.recv().await?;
                record_client_activity();
                Some((Ok::<Bytes, std::convert::Infallible>(Bytes::from(line)), rx))
            });
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
                .header(header::CACHE_CONTROL, "no-cache, no-transform")
                .header("X-Accel-Buffering", "no")
                .body(Body::from_stream(byte_stream))
                .unwrap()
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "ok": false,
                "error": err.to_payload(),
            })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct BrowserCapturePayload {
    url: String,
    filename: Option<String>,
}

async fn handle_browser_capture(
    State(engine): State<NexusEngine>,
    Json(payload): Json<BrowserCapturePayload>,
) -> impl IntoResponse {
    match engine.downloader.enqueue(EnqueueDownloadRequest {
        url: payload.url,
        filename: payload.filename,
        category: None,
        destination_dir: None,
        scheduled_at: None,
    }) {
        Ok(item) => (StatusCode::OK, Json(json!({ "ok": true, "item": item }))),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": e.to_payload() })),
        ),
    }
}

async fn handle_binary_upload(
    State(engine): State<NexusEngine>,
    Query(params): Query<HashMap<String, String>>,
    bytes: Bytes,
) -> impl IntoResponse {
    record_client_activity();
    let raw_name = params
        .get("filename")
        .map(|s| s.as_str())
        .unwrap_or("upload.bin");
    let cleaned: String = raw_name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim();
    let safe_name = if trimmed.is_empty() {
        "upload.bin".to_string()
    } else {
        trimmed.to_string()
    };
    let staged_dir = engine.data_dir.join("Staging");
    if let Err(e) = std::fs::create_dir_all(&staged_dir) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": { "code": "IO_ERROR", "message": e.to_string() } })),
        );
    }
    static UPLOAD_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = UPLOAD_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let unique_prefix = format!("{:016x}_{:04x}", nanos as u64, seq & 0xffff);
    let target = staged_dir.join(format!("{}_{}", unique_prefix, safe_name));
    if let Err(e) = tokio::fs::write(&target, &bytes).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": { "code": "IO_ERROR", "message": e.to_string() } })),
        );
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "data": {
                "staged_path": target.to_string_lossy(),
                "size_bytes": bytes.len(),
                "filename": safe_name,
                "original_filename": raw_name,
            }
        })),
    )
}

async fn handle_file_download(
    State(engine): State<NexusEngine>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let Some(raw_path) = params.get("path") else {
        return (StatusCode::BAD_REQUEST, "Missing path parameter").into_response();
    };
    let Ok(canonical) = std::fs::canonicalize(raw_path) else {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    };

    // Never serve internal SQLite database or cryptographic keyring files over HTTP
    if let Some(fname) = canonical.file_name().and_then(|n| n.to_str()) {
        let lower_name = fname.to_ascii_lowercase();
        if lower_name.starts_with("nexus.db")
            || lower_name.starts_with("tempmail_master")
            || lower_name.starts_with("tempmail.keyring")
            || lower_name.starts_with("vault.nexus")
        {
            return (StatusCode::FORBIDDEN, "Access denied").into_response();
        }
    }

    let settings = match engine.settings.get() {
        Ok(s) => s,
        Err(_) => return (StatusCode::INTERNAL_SERVER_ERROR, "Settings error").into_response(),
    };

    let allowed_roots: Vec<PathBuf> = [
        engine.data_dir.clone(),
        PathBuf::from(&settings.download_dir),
        PathBuf::from(&settings.conversion_output_dir),
        PathBuf::from(&settings.backup_dir),
    ]
    .into_iter()
    .filter_map(|p| {
        let _ = std::fs::create_dir_all(&p);
        std::fs::canonicalize(p).ok()
    })
    .collect();

    if !allowed_roots.iter().any(|root| canonical.starts_with(root)) {
        return (
            StatusCode::FORBIDDEN,
            "File outside permitted NEXUS directories",
        )
            .into_response();
    }

    let Ok(bytes) = tokio::fs::read(&canonical).await else {
        return (StatusCode::NOT_FOUND, "Unable to read file").into_response();
    };

    let is_tempmail_attachment = canonical
        .components()
        .any(|c| c.as_os_str().to_string_lossy() == "TempMailAttachments");

    let mime_str = if is_tempmail_attachment {
        "application/octet-stream".to_string()
    } else {
        mime_guess::from_path(&canonical)
            .first_or_octet_stream()
            .as_ref()
            .to_string()
    };
    let filename = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download.bin");
    let ascii_safe: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii() && c != '"' && c != '\\' && !c.is_ascii_control() {
                c
            } else {
                '_'
            }
        })
        .collect();
    // Security: NEVER allow inline browser rendering of untrusted email attachments!
    let inline = !is_tempmail_attachment
        && params.get("inline").map(|v| v == "1").unwrap_or(false);
    let disp = if inline {
        format!("inline; filename=\"{}\"", ascii_safe)
    } else {
        format!("attachment; filename=\"{}\"", ascii_safe)
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_str)
        .header(header::CONTENT_DISPOSITION, disp)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .body(Body::from(bytes))
        .unwrap()
}

const NEXUS_BUILD_STAMP: &str = EMBEDDED_BUILD_STAMP;

async fn serve_embedded_asset(uri: Uri) -> Response {
    let req_path = match uri.path() {
        "" | "/" => "/index.html",
        other => other,
    };

    if let Some((_, mime, bytes)) = EMBEDDED_ASSETS.iter().find(|(r, _, _)| *r == req_path) {
        let cache_policy = if req_path.starts_with("/assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-store, no-cache, must-revalidate, max-age=0"
        };
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, *mime)
            .header(header::CACHE_CONTROL, cache_policy)
            .header(header::PRAGMA, "no-cache")
            .body(Body::from(*bytes))
            .unwrap();
    }

    // SPA fallback to embedded index.html
    if let Some((_, mime, bytes)) = EMBEDDED_ASSETS.iter().find(|(r, _, _)| *r == "/index.html") {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, *mime)
            .header(
                header::CACHE_CONTROL,
                "no-store, no-cache, must-revalidate, max-age=0",
            )
            .header(header::PRAGMA, "no-cache")
            .body(Body::from(*bytes))
            .unwrap();
    }

    (StatusCode::NOT_FOUND, "UI bundle not found").into_response()
}

fn resolve_web_bundle_dir() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("NEXUS_WEB_DIR") {
        let p = PathBuf::from(custom);
        if p.join("index.html").exists() {
            return Some(p);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn has_active_background_work(engine: &NexusEngine) -> bool {
    engine.downloader.active_count() > 0
        || engine.media.active_count() > 0
        || engine.converter.active_count() > 0
        || engine.compressor.active_count() > 0
        || engine.cleaner.is_busy()
        || engine.ai.active_count() > 0
}

#[cfg(target_os = "windows")]
async fn check_existing_nexus_instance(port: u16) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(Ok(mut stream)) = tokio::time::timeout(
        std::time::Duration::from_millis(350),
        tokio::net::TcpStream::connect(addr),
    )
    .await
    else {
        return false;
    };

    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        port
    );
    if stream.write_all(req.as_bytes()).await.is_err() {
        return false;
    }
    let mut buf = Vec::with_capacity(512);
    let _ = tokio::time::timeout(
        std::time::Duration::from_millis(350),
        stream.read_to_end(&mut buf),
    )
    .await;
    let body = String::from_utf8_lossy(&buf);
    if body.contains(NEXUS_BUILD_STAMP) {
        return true;
    }
    // An older NEXUS build is still listening on `port` — retire older NEXUS.exe PIDs cleanly
    // (excluding our own PID) so this updated build takes over seamlessly.
    if body.contains("\"service\":\"NEXUS\"") {
        let my_pid = std::process::id();
        let _ = nexus_core::std_cmd_no_window("powershell")
            .args([
                "-NoProfile",
                "-Command",
                &format!(
                    "Get-Process NEXUS -ErrorAction SilentlyContinue | Where-Object {{ $_.Id -ne {} }} | Stop-Process -Force -ErrorAction SilentlyContinue",
                    my_pid
                ),
            ])
            .status();
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    false
}

#[tokio::main]
async fn main() {
    let start_minimized_arg = std::env::args().any(|a| a == "--minimized");
    let preferred_port: u16 = std::env::var("NEXUS_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4173);

    // Single-instance check on Windows: only reuse an already-running NEXUS server if its
    // embedded build stamp matches this binary; otherwise spin up the updated host cleanly.
    #[cfg(target_os = "windows")]
    {
        let headless = std::env::var("NEXUS_HEADLESS").ok().as_deref() == Some("1");
        if !headless
            && std::env::var("NEXUS_PORT").is_err()
            && check_existing_nexus_instance(preferred_port).await
        {
            if !start_minimized_arg && !win32_webview::focus_existing_nexus_window() {
                let ui_url = format!(
                    "http://127.0.0.1:{}/?v={}",
                    preferred_port, NEXUS_BUILD_STAMP
                );
                win32_webview::open_url_in_default_browser(&ui_url);
            }
            return;
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = start_minimized_arg;

    let engine = NexusEngine::init_default().expect("Failed to initialize NEXUS Engine");
    let data_dir = engine.data_dir.clone();
    let lifecycle_engine = engine.clone();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _req| {
            origin
                .to_str()
                .map(is_permitted_cors_origin)
                .unwrap_or(false)
        }))
        .allow_methods(Any)
        .allow_headers(Any);

    let base_router = Router::new()
        .route("/api/rpc", post(handle_rpc))
        .route("/api/ai/chat/stream", post(handle_ai_chat_stream))
        .route("/api/ai/pull/stream", post(handle_ai_pull_stream))
        .route("/api/upload", post(handle_binary_upload))
        .route("/api/ws", get(handle_ws_presence))
        .route("/api/browser-capture", post(handle_browser_capture))
        .route("/api/file", get(handle_file_download))
        .route(
            "/api/heartbeat",
            post(|| async {
                record_client_activity();
                Json(json!({ "ok": true }))
            })
            .get(|| async {
                record_client_activity();
                Json(json!({ "ok": true }))
            }),
        )
        .route(
            "/api/health",
            get(|| async {
                Json(json!({
                    "status": "ok",
                    "service": "NEXUS",
                    "build": NEXUS_BUILD_STAMP
                }))
            }),
        );

    let app = if let Some(web_dir) = resolve_web_bundle_dir() {
        let index_file = Path::new(&web_dir).join("index.html");
        let index_for_root = index_file.clone();
        let index_for_html = index_file.clone();
        let serve_fresh_index = |path: PathBuf| async move {
            match tokio::fs::read(&path).await {
                Ok(bytes) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                    .header(
                        header::CACHE_CONTROL,
                        "no-store, no-cache, must-revalidate, max-age=0",
                    )
                    .header(header::PRAGMA, "no-cache")
                    .body(Body::from(bytes))
                    .unwrap(),
                Err(_) => (StatusCode::NOT_FOUND, "index.html not found").into_response(),
            }
        };
        let static_service = ServeDir::new(&web_dir).not_found_service(ServeFile::new(index_file));
        base_router
            .route("/", get(move || serve_fresh_index(index_for_root.clone())))
            .route(
                "/index.html",
                get(move || serve_fresh_index(index_for_html.clone())),
            )
            .fallback_service(static_service)
    } else {
        base_router.fallback(serve_embedded_asset)
    }
    .layer(DefaultBodyLimit::max(512 * 1024 * 1024))
    .layer(cors)
    .with_state(engine);

    #[cfg(target_os = "windows")]
    let default_host = [127, 0, 0, 1];
    #[cfg(not(target_os = "windows"))]
    let default_host = [0, 0, 0, 0];

    let listener =
        match tokio::net::TcpListener::bind(SocketAddr::from((default_host, preferred_port))).await
        {
            Ok(l) => l,
            Err(_) => tokio::net::TcpListener::bind(SocketAddr::from((default_host, 0)))
                .await
                .expect("Failed to bind local TCP port"),
        };

    let bound_addr = listener.local_addr().expect("bound addr");
    println!("NEXUS Host listening on http://{}", bound_addr);

    #[cfg(target_os = "windows")]
    {
        let headless = std::env::var("NEXUS_HEADLESS").ok().as_deref() == Some("1");
        if !headless {
            let local_port = bound_addr.port();
            let ui_url = format!(
                "http://127.0.0.1:{}/?v={}",
                local_port, NEXUS_BUILD_STAMP
            );
            let ui_data_dir = data_dir.clone();
            let win_engine = lifecycle_engine.clone();
            let native_fallback_mode = std::sync::Arc::new(AtomicBool::new(false));
            let fallback_flag_ui = native_fallback_mode.clone();

            let _ = std::thread::Builder::new()
                .name("nexus-native-window".into())
                .stack_size(4 * 1024 * 1024)
                .spawn(move || {
                    let ran_native = win32_webview::run_native_desktop_window(
                        &ui_url,
                        local_port,
                        &ui_data_dir,
                        start_minimized_arg,
                    );
                    if !ran_native {
                        fallback_flag_ui.store(true, Ordering::SeqCst);
                        return;
                    }
                    // Native desktop window was closed by the user:
                    // finish any in-flight background transfer/conversion cleanly unless minimize_to_tray is enabled.
                    let keep_in_bg = win_engine
                        .settings
                        .get()
                        .map(|s| s.minimize_to_tray)
                        .unwrap_or(false);
                    if keep_in_bg {
                        return;
                    }
                    while has_active_background_work(&win_engine) {
                        std::thread::sleep(std::time::Duration::from_secs(2));
                    }
                    std::process::exit(0);
                });

            // Fallback browser lifecycle (used only if native WebView2 fell back to OS default browser
            // or minimize_to_tray was enabled):
            tokio::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(5));
                loop {
                    interval.tick().await;
                    if !native_fallback_mode.load(Ordering::Relaxed) {
                        continue;
                    }
                    if !CLIENT_CONNECTED.load(Ordering::Relaxed) {
                        continue;
                    }
                    if ACTIVE_WS_CLIENTS.load(Ordering::SeqCst) > 0 {
                        record_client_activity();
                        continue;
                    }
                    let last_ms = LAST_HEARTBEAT_MS.load(Ordering::Relaxed);
                    let now_ms = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    let idle_ms = now_ms.saturating_sub(last_ms);
                    let keep_in_bg = lifecycle_engine
                        .settings
                        .get()
                        .map(|s| s.minimize_to_tray)
                        .unwrap_or(false);
                    if idle_ms > 75_000
                        && !keep_in_bg
                        && !has_active_background_work(&lifecycle_engine)
                    {
                        std::process::exit(0);
                    }
                }
            });
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = (&data_dir, &lifecycle_engine);

    axum::serve(listener, app).await.expect("Server error");
}

fn is_permitted_cors_origin(origin: &str) -> bool {
    let lower = origin.trim().to_ascii_lowercase();
    if lower == "tauri://localhost"
        || lower == "http://tauri.localhost"
        || lower == "https://tauri.localhost"
        || lower.starts_with("chrome-extension://")
        || lower.starts_with("moz-extension://")
    {
        return true;
    }
    let Some(rest) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    let host = if authority.starts_with('[') {
        authority
            .split(']')
            .next()
            .map(|h| format!("{}]", h))
            .unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or("").to_string()
    };
    host == "127.0.0.1" || host == "localhost" || host == "[::1]" || host.ends_with(".e2b.app")
}

#[cfg(test)]
mod tests {
    use super::is_permitted_cors_origin;

    #[test]
    fn cors_origin_predicate_allows_local_and_blocks_external_sites() {
        assert!(is_permitted_cors_origin("http://127.0.0.1:4173"));
        assert!(is_permitted_cors_origin("http://localhost:5173"));
        assert!(is_permitted_cors_origin("http://[::1]:4173"));
        assert!(is_permitted_cors_origin("tauri://localhost"));
        assert!(is_permitted_cors_origin("https://4173-sandbox.e2b.app"));
        assert!(is_permitted_cors_origin(
            "chrome-extension://abcdefghijklmnop"
        ));
        assert!(!is_permitted_cors_origin("https://evil.example"));
        assert!(!is_permitted_cors_origin("http://127.0.0.1.evil.example"));
        assert!(!is_permitted_cors_origin("null"));
    }
}
