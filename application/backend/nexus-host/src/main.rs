//! The NEXUS program: starts the engine, serves the page and its addresses on
//! 127.0.0.1, and on Windows opens the window (`win32_webview.rs`).

#![deny(warnings)]
#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

#[cfg(target_os = "windows")]
mod win32_around;
#[cfg(target_os = "windows")]
mod win32_webview;
mod nearby;

use axum::middleware::{self, Next};
use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{
        ConnectInfo, DefaultBodyLimit, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode, Uri, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures_util::StreamExt;
use nexus_core::{
    NexusEngine,
    ai::{AiPullModelRequest, AiStreamChatRequest},
    downloader::EnqueueDownloadRequest,
    live::{LiveProxyPayload, ProxyFetchResult},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tower_http::{
    cors::{AllowOrigin, Any, CorsLayer},
    services::{ServeDir, ServeFile},
};

static CLIENT_CONNECTED: AtomicBool = AtomicBool::new(false);
static LAST_HEARTBEAT_MS: AtomicI64 = AtomicI64::new(0);
static ACTIVE_WS_CLIENTS: AtomicUsize = AtomicUsize::new(0);
/// On its way out: a film is put together, the media engine stops. Who opens NEXUS now waits for it to be gone.
static CLOSING: AtomicBool = AtomicBool::new(false);

/// The next thing that happened. When too many came at once the oldest are lost, and the ones after them still count.
async fn next_event(from: &mut tokio::sync::broadcast::Receiver<Value>) -> Value {
    use tokio::sync::broadcast::error::RecvError;
    loop {
        match from.recv().await {
            Ok(v) => return v,
            Err(RecvError::Lagged(_)) => {}
            Err(RecvError::Closed) => std::future::pending().await,
        }
    }
}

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
    // The messages of public numbers were told to nobody: only the mail was passed on.
    let mut tempnumber_rx = engine.tempnumber.subscribe_events();
    let mut around_rx = engine.around.subscribe();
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
                evt = next_event(&mut tempmail_rx) => {
                    if socket.send(Message::Text(evt.to_string().into())).await.is_err() {
                        break;
                    }
                }
                evt = next_event(&mut tempnumber_rx) => {
                    if socket.send(Message::Text(evt.to_string().into())).await.is_err() {
                        break;
                    }
                }
                evt = next_event(&mut around_rx) => {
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

/// What only the window around the page can do. Everything else is the
/// engine's business and answers `None` here.
async fn window_command(engine: &NexusEngine, cmd: &str, args: &Value) -> Option<nexus_core::error::NexusResult<Value>> {
    use nexus_core::error::NexusError;
    let text = |k: &str| {
        args.get(k)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    Some(match cmd {
        "window_info" => {
            #[cfg(target_os = "windows")]
            let (zoom, picks) = (win32_webview::zoom(), win32_webview::zoom().is_some());
            #[cfg(not(target_os = "windows"))]
            let (zoom, picks) = (None::<u32>, folder_program().is_some());
            // `around`: what only the window of Windows can do outside the page (keys, Send to, the clipboard, games).
            let around = cfg!(target_os = "windows") && zoom.is_some() || cfg!(debug_assertions) && std::env::var_os("NEXUS_AROUND_TEST").is_some();
            Ok(json!({ "native": zoom.is_some(), "zoom": zoom, "can_pick_folder": picks, "around": around }))
        }
        "window_pick_folder" => {
            let (title, start) = (text("title"), text("start"));
            let picked = tokio::task::spawn_blocking(move || pick_folder(&title, &start)).await;
            match picked {
                Ok(Ok(path)) => {
                    // Virus Total looks at the folder where it lies, so it has to be allowed in.
                    if let Some(p) = path.as_ref().filter(|_| args["give"].as_bool() == Some(true)) {
                        engine.given.allow(Path::new(p));
                    }
                    Ok(json!({ "path": path }))
                }
                Ok(Err(e)) => Err(NexusError::Validation(e)),
                Err(e) => Err(NexusError::Internal(e.to_string())),
            }
        }
        #[cfg(target_os = "windows")]
        "window_zoom" => {
            win32_webview::set_zoom(
                args.get("percent").and_then(|v| v.as_u64()).unwrap_or(100) as u32
            );
            Ok(json!({ "ok": true }))
        }
        #[cfg(target_os = "windows")]
        "window_colours" => {
            let rgb = |k: &str| {
                u32::from_str_radix(text(k).trim_start_matches('#'), 16).unwrap_or(0) & 0xFF_FFFF
            };
            win32_webview::set_colours(
                args.get("dark").and_then(|v| v.as_bool()).unwrap_or(true),
                rgb("bar"),
                rgb("text"),
            );
            Ok(json!({ "ok": true }))
        }
        #[cfg(target_os = "windows")]
        "window_act" => {
            win32_webview::act(&text("what"));
            Ok(json!({ "ok": true }))
        }
        #[cfg(not(target_os = "windows"))]
        "window_zoom" | "window_colours" | "window_act" => Ok(json!({ "ok": false })),
        // Tried at the window first: keys that another program has are not kept.
        "window_keys" => window_keys(engine, &text("keys")).await,
        "window_send_to" => {
            let on = args.get("on").and_then(|v| v.as_bool()).unwrap_or(true);
            match send_to(on) {
                Ok(()) => engine.settings.change(&json!({ "send_to": on })).and_then(|s| Ok(serde_json::to_value(s)?)),
                Err(e) => Err(NexusError::Validation(e)),
            }
        }
        // NEXUS closes and comes back by itself: a copy is put in place while nothing is open.
        "window_restart" => start_again(engine).map(|()| json!({ "ok": true })).map_err(NexusError::Internal),
        _ => return None,
    })
}

async fn window_keys(engine: &NexusEngine, said: &str) -> nexus_core::error::NexusResult<Value> {
    use nexus_core::error::NexusError;
    let keys = nexus_core::hotkey::tidy(said).ok_or_else(|| {
        NexusError::Validation("These keys belong to the program in front. Use two of Ctrl, Alt, Shift and Windows with another key.".into())
    })?;
    #[cfg(target_os = "windows")]
    {
        let want = nexus_core::hotkey::parse(&keys);
        let ours = tokio::task::spawn_blocking(move || win32_webview::set_keys(want)).await.ok().flatten();
        if ours != Some(true) {
            // What worked before works again.
            let before = engine.settings.get()?.hotkey;
            let _ = tokio::task::spawn_blocking(move || win32_webview::set_keys(nexus_core::hotkey::parse(&before))).await;
            return Err(NexusError::Validation(format!("Another program has {keys}. Choose other keys.")));
        }
    }
    #[cfg(not(target_os = "windows"))]
    if !keys.is_empty() && !cfg!(debug_assertions) {
        return Err(NexusError::Validation("This works in the Windows app.".into()));
    }
    Ok(serde_json::to_value(engine.settings.change(&json!({ "hotkey": keys }))?)?)
}

#[cfg(target_os = "windows")]
fn send_to(on: bool) -> Result<(), String> {
    win32_around::set_send_to(on)
}
#[cfg(not(target_os = "windows"))]
fn send_to(_on: bool) -> Result<(), String> {
    if cfg!(debug_assertions) { Ok(()) } else { Err("This works in the Windows app.".into()) }
}

/// The same program again, which waits until this one has gone.
fn start_again(engine: &NexusEngine) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut next = nexus_core::std_cmd_no_window(exe);
    next.args(["--after", &std::process::id().to_string()]);
    next.spawn().map_err(|e| format!("NEXUS could not start itself again ({e}). Close it and open it."))?;
    let engine = engine.clone();
    tokio::spawn(async move {
        // The page has its answer first.
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        #[cfg(target_os = "windows")]
        if win32_webview::quit() {
            return; // the window closes everything on its way out
        }
        CLOSING.store(true, Ordering::SeqCst);
        engine.shutdown().await;
        std::process::exit(0);
    });
    Ok(())
}

/// "--after 1234": started again by a NEXUS that is still closing.
fn wait_for_the_other(args: &[String]) {
    let Some(pid) = args.iter().position(|a| a == "--after").and_then(|i| args.get(i + 1)).and_then(|p| p.parse::<u32>().ok()) else { return };
    #[cfg(target_os = "windows")]
    win32_around::wait_for(pid);
    #[cfg(not(target_os = "windows"))]
    for _ in 0..300 {
        // One that has ended and that nobody has asked about yet still has a number.
        let gone = std::fs::read_to_string(format!("/proc/{pid}/stat")).map_or(true, |s| s.rsplit_once(')').is_some_and(|(_, r)| r.trim_start().starts_with('Z')));
        if gone {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

#[cfg(target_os = "windows")]
fn pick_folder(title: &str, start: &str) -> Result<Option<String>, String> {
    win32_webview::pick_folder(title, start)
}

/// The folder window of the desktop, where one is installed.
#[cfg(not(target_os = "windows"))]
fn folder_program() -> Option<&'static str> {
    if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
        return None;
    }
    let path = std::env::var_os("PATH")?;
    ["zenity", "kdialog"]
        .into_iter()
        .find(|p| std::env::split_paths(&path).any(|d| d.join(p).is_file()))
}

#[cfg(not(target_os = "windows"))]
fn pick_folder(title: &str, start: &str) -> Result<Option<String>, String> {
    let program =
        folder_program().ok_or("This desktop has no folder window. Type the path instead.")?;
    let mut cmd = std::process::Command::new(program);
    if program == "zenity" {
        cmd.args(["--file-selection", "--directory", "--title", title]);
        if Path::new(start).is_dir() {
            cmd.arg(format!("--filename={}/", start.trim_end_matches('/')));
        }
    } else {
        cmd.args(["--title", title, "--getexistingdirectory", start]);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok((out.status.success() && !path.is_empty()).then_some(path))
}

/// What stays with the person at the computer, whatever phone is paired: who may come in, the computer around the window (its
/// clipboard, its menus, files given from Explorer), and all of NEXUS in one file.
fn only_here(cmd: &str) -> bool {
    ["phone_", "window_", "clipboard_", "given_take", "given_inside", "copies_", "virus_", "page_memory", "open_system_page"].iter().any(|p| cmd.starts_with(p)) && cmd != "window_info"
}

async fn handle_rpc(
    State(engine): State<NexusEngine>,
    phone: Option<axum::Extension<ViaPhone>>,
    Json(req): Json<RpcEnvelope>,
) -> impl IntoResponse {
    record_client_activity();
    let answer = if phone.is_some() && only_here(&req.cmd) {
        Err(nexus_core::error::NexusError::Validation(
            "This is done on the computer itself.".into(),
        ))
    } else {
        match window_command(&engine, &req.cmd, &req.args).await {
            Some(a) => a,
            // A mistake in one command is told like any other error: the page gets an answer and
            // the rest of the engine goes on.
            None => {
                let run = std::panic::AssertUnwindSafe(engine.dispatch(&req.cmd, req.args));
                match futures_util::FutureExt::catch_unwind(run).await {
                    Ok(a) => a,
                    Err(_) => {
                        engine.logger.error(
                            "engine",
                            &format!("`{}` stopped with an internal error", req.cmd),
                        );
                        Err(nexus_core::error::NexusError::Internal(
                            "Something went wrong inside NEXUS. Nothing else was touched; try again.".into(),
                        ))
                    }
                }
            }
        }
    };
    match answer {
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
        ..Default::default()
    }) {
        Ok(item) => (StatusCode::OK, Json(json!({ "ok": true, "item": item }))),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": e.to_payload() })),
        ),
    }
}

#[derive(Debug, Deserialize)]
struct CaptureQuery {
    #[serde(default)]
    url: String,
}

/// `/capture?url=<address>`: the bookmark button. A request sent by the page
/// itself, as before, is stopped by the rules of that page or of the browser;
/// opening an address is not. The link only waits in NEXUS for the person.
async fn handle_capture(
    State(engine): State<NexusEngine>,
    headers: HeaderMap,
    Query(q): Query<CaptureQuery>,
) -> Response {
    // A picture, a frame or a script of another page is not a person clicking.
    let dest = headers
        .get("sec-fetch-dest")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("document");
    if dest != "document" {
        return StatusCode::FORBIDDEN.into_response();
    }
    let (status, title, text, go_on) = match engine.offer_link(&q.url) {
        Ok(link) => {
            let enc: String = url_component(&link);
            (
                StatusCode::OK,
                "The link is in NEXUS",
                "Choose there what to save. You can close this page.",
                format!("<a href=\"/?capture={enc}\">NEXUS is not open? Go on here</a>"),
            )
        }
        Err(_) => (
            StatusCode::BAD_REQUEST,
            "This page has no link to send",
            "Open the page with the video or the file, then press the button again.",
            String::new(),
        ),
    };
    let page = words_page(title, text, &go_on);
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header(
            "content-security-policy",
            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        )
        .header("x-content-type-options", "nosniff")
        .body(Body::from(page))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn url_component(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Keeps a file name readable: only what a file system refuses is replaced, and `%`, which ffmpeg
/// reads as a number to count with. Room is left for the number put in front of it.
fn upload_file_name(raw: &str) -> String {
    nexus_core::names::safe(raw, 180)
        .unwrap_or_else(|| "upload.bin".into())
        .replace('%', "_")
}

/// Writes the body to disk while it arrives. It used to be collected in memory
/// first, which capped files at 512 MB and needed as much free RAM.
async fn handle_binary_upload(
    State(engine): State<NexusEngine>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    use tokio::io::AsyncWriteExt;
    record_client_activity();
    let fail = |message: String| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": { "code": "IO_ERROR", "message": message } })),
        )
            .into_response()
    };
    // "The disk is full", not "os error 28".
    let plain = |e: std::io::Error| nexus_core::error::NexusError::from(e).said();
    let raw_name = params
        .get("filename")
        .map(String::as_str)
        .unwrap_or("upload.bin");
    let safe_name = upload_file_name(raw_name);
    let staged_dir = engine.data_dir.join("Staging");
    if let Err(e) = std::fs::create_dir_all(&staged_dir) {
        return fail(plain(e));
    }
    // Before the copy, not after an hour of it.
    let coming = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .unwrap_or(0);
    if let Err(e) = nexus_core::disk::room_for(&staged_dir, coming) {
        // The page hears an answer only after it has said everything.
        let mut rest = body.into_data_stream();
        while let Some(Ok(_)) = rest.next().await {}
        return fail(e.said());
    }
    static UPLOAD_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = UPLOAD_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let unique_prefix = format!("{:016x}_{:04x}", nanos as u64, seq & 0xffff);
    let target = staged_dir.join(format!("{}_{}", unique_prefix, safe_name));

    let written: Result<u64, String> = async {
        let mut file = tokio::fs::File::create(&target).await.map_err(plain)?;
        let mut stream = body.into_data_stream();
        let mut total = 0u64;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("The upload was interrupted: {e}"))?;
            total += chunk.len() as u64;
            file.write_all(&chunk).await.map_err(plain)?;
        }
        file.flush().await.map_err(plain)?;
        Ok(total)
    }
    .await;
    match written {
        Ok(size) => Json(json!({
            "ok": true,
            "data": {
                "staged_path": target.to_string_lossy(),
                "size_bytes": size,
                "filename": safe_name,
                "original_filename": raw_name,
            }
        }))
        .into_response(),
        Err(e) => {
            let _ = tokio::fs::remove_file(&target).await;
            fail(e)
        }
    }
}

/// Parses a single HTTP `Range: bytes=...` spec into an inclusive
/// (start, end) pair clamped to `total`. Handles `bytes=a-b`, open-ended
/// `bytes=a-` and suffix `bytes=-n`. Multi-range specs are not supported
/// (the caller falls back to the full 200 response, which browsers accept).
fn parse_byte_range(spec: &str, total: u64) -> Option<(u64, u64)> {
    let rest = spec.trim().strip_prefix("bytes=")?;
    let first = rest.split(',').next()?.trim();
    if let Some(suffix) = first.strip_prefix('-') {
        let n: u64 = suffix.trim().parse().ok()?;
        if n == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(n);
        return Some((start, total - 1));
    }
    let mut parts = first.splitn(2, '-');
    let start: u64 = parts.next()?.trim().parse().ok()?;
    let end = match parts.next() {
        Some(e) if !e.trim().is_empty() => e.trim().parse::<u64>().ok()?,
        _ => total.saturating_sub(1),
    };
    if total == 0 || start >= total || start > end {
        return None;
    }
    Some((start, end.min(total - 1)))
}

/// r35: same-origin HLS proxy. Fetches upstream server-side with the shared
/// SSRF guard and rewrites manifest URIs so every child request loops back
/// through this endpoint (CSP `connect-src 'self'` stays untouched).
#[derive(Deserialize)]
struct LiveProxyQuery {
    url: Option<String>,
    ch: Option<String>,
}

async fn handle_live_hls(
    State(engine): State<NexusEngine>,
    Query(q): Query<LiveProxyQuery>,
) -> Response {
    let result = if let Some(ch) = q.ch.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        engine.live.proxy_fetch_channel(ch).await
    } else if let Some(u) = q.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        engine.live.proxy_fetch(u).await
    } else {
        Err(nexus_core::error::NexusError::Validation(
            "Missing 'ch' or 'url' parameter.".into(),
        ))
    };
    match result {
        Err(nexus_core::error::NexusError::Validation(msg)) => {
            (StatusCode::BAD_REQUEST, msg).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, format!("Live proxy error: {e}")).into_response(),
        Ok(ProxyFetchResult {
            payload,
            content_type,
        }) => {
            let ct = HeaderValue::from_str(&content_type)
                .unwrap_or(HeaderValue::from_static("application/octet-stream"));
            match payload {
                LiveProxyPayload::Manifest { body } => (
                    [
                        (header::CONTENT_TYPE, ct),
                        (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
                        (
                            HeaderName::from_static("x-nexus-stream-type"),
                            HeaderValue::from_static("hls"),
                        ),
                    ],
                    body,
                )
                    .into_response(),
                LiveProxyPayload::Direct { mut resp, peeked } => {
                    let upstream_status = resp.status();
                    if !upstream_status.is_success() {
                        // Propagate the honest upstream status so the player can
                        // classify auth-expiry / not-found instead of guessing.
                        let mut body = peeked;
                        while body.len() < 256 * 1024 {
                            match resp.chunk().await {
                                Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                                Ok(None) | Err(_) => break,
                            }
                        }
                        {
                            let mut res = (
                                [
                                    (header::CONTENT_TYPE, ct),
                                    (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
                                    (
                                        HeaderName::from_static("x-nexus-stream-type"),
                                        HeaderValue::from_static("upstream-error"),
                                    ),
                                ],
                                body,
                            )
                                .into_response();
                            *res.status_mut() = StatusCode::from_u16(upstream_status.as_u16())
                                .unwrap_or(StatusCode::BAD_GATEWAY);
                            res
                        }
                    } else {
                        let upstream = resp.bytes_stream().map(|r| r.map_err(axum::Error::new));
                        let first = futures_util::stream::once(async move {
                            Ok::<Bytes, axum::Error>(Bytes::from(peeked))
                        });
                        (
                            [
                                (header::CONTENT_TYPE, ct),
                                (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
                                (
                                    HeaderName::from_static("x-nexus-stream-type"),
                                    HeaderValue::from_static("direct"),
                                ),
                            ],
                            Body::from_stream(first.chain(upstream)),
                        )
                            .into_response()
                    }
                }
            }
        }
    }
}

/// A channel in the one form every browser plays, made by FFmpeg while it is watched. It ends with the page that asked.
async fn handle_live_play(State(engine): State<NexusEngine>, Query(q): Query<LiveProxyQuery>) -> Response {
    use tokio::io::AsyncReadExt;
    let ch = q.ch.as_deref().map(str::trim).unwrap_or("");
    let mut child = match engine.recorder.play(ch).await {
        Ok(c) => c,
        Err(e) => return (StatusCode::BAD_GATEWAY, e.said()).into_response(),
    };
    let Some(out) = child.stdout.take() else { return StatusCode::BAD_GATEWAY.into_response() };
    // The child travels with the stream: when the page goes away both are dropped, and FFmpeg stops.
    let stream = futures_util::stream::unfold((child, out), |(child, mut out)| async move {
        let mut buf = vec![0u8; 64 * 1024];
        match out.read(&mut buf).await {
            Ok(0) | Err(_) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok::<Bytes, std::io::Error>(Bytes::from(buf)), (child, out)))
            }
        }
    });
    ([(header::CONTENT_TYPE, "video/mp4"), (header::CACHE_CONTROL, "no-store")], Body::from_stream(stream)).into_response()
}

/// r35: same-origin logo proxy with bounded cache + image-only enforcement.
async fn handle_live_logo(
    State(engine): State<NexusEngine>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let Some(url) = params
        .get("url")
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return (StatusCode::BAD_REQUEST, "Missing url parameter.").into_response();
    };
    match engine.live.logo_fetch(url).await {
        Ok((ct, bytes, cached)) => (
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_str(&ct)
                        .unwrap_or(HeaderValue::from_static("application/octet-stream")),
                ),
                (
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=86400"),
                ),
                (
                    HeaderName::from_static("x-nexus-logo-cache"),
                    HeaderValue::from_static(if cached { "hit" } else { "miss" }),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(nexus_core::error::NexusError::Validation(msg)) => {
            (StatusCode::NOT_FOUND, msg).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, format!("Logo fetch failed: {e}")).into_response(),
    }
}

/// `filename=` for old clients plus `filename*=` (RFC 5987) with the real name:
/// accents used to be replaced by underscores in every saved file.
fn content_disposition(kind: &str, name: &str) -> String {
    let ascii: String = name
        .chars()
        .map(|c| match c {
            '"' | '\\' => '_',
            c if c.is_ascii() && !c.is_ascii_control() => c,
            _ => '_',
        })
        .collect();
    let mut out = format!("{kind}; filename=\"{ascii}\"");
    if ascii != name {
        out.push_str("; filename*=UTF-8''");
        for b in name.bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn file_body(file: tokio::fs::File, len: u64) -> Body {
    use tokio::io::AsyncReadExt;
    let stream = futures_util::stream::unfold((file, len), |(mut file, left)| async move {
        if left == 0 {
            return None;
        }
        let mut buf = vec![0u8; left.min(256 * 1024) as usize];
        match file.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((
                    Ok::<Bytes, std::io::Error>(Bytes::from(buf)),
                    (file, left - n as u64),
                ))
            }
            Err(e) => Some((Err(e), (file, 0))),
        }
    });
    Body::from_stream(stream)
}

async fn handle_file_download(
    State(engine): State<NexusEngine>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    use tokio::io::AsyncSeekExt;
    let Some(raw_path) = params.get("path") else {
        return (StatusCode::BAD_REQUEST, "Missing path parameter").into_response();
    };
    // One rule for every command and for this route. The list kept here had
    // never learned about the media folder, so on Windows (C:\Nexus-Videos)
    // no downloaded video could be previewed or saved from the window.
    let canonical = match engine.validate_permitted_path(Path::new(raw_path)) {
        Ok(p) => p,
        Err(nexus_core::error::NexusError::NotFound(_)) => {
            return (StatusCode::NOT_FOUND, "File not found").into_response();
        }
        Err(_) => {
            return (
                StatusCode::FORBIDDEN,
                "File outside permitted NEXUS directories",
            )
                .into_response();
        }
    };
    let Ok(mut file) = tokio::fs::File::open(&canonical).await else {
        return (StatusCode::NOT_FOUND, "Unable to read file").into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return (StatusCode::NOT_FOUND, "Unable to read file").into_response();
    };
    if !meta.is_file() {
        return (StatusCode::NOT_FOUND, "Not a file").into_response();
    }
    let total = meta.len();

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
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "download.bin".into());
    // Security: NEVER allow inline browser rendering of untrusted email attachments!
    let inline = !is_tempmail_attachment && params.get("inline").map(|v| v == "1").unwrap_or(false);
    let disp = content_disposition(if inline { "inline" } else { "attachment" }, &filename);
    let stamp = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let etag = format!("\"{total:x}-{stamp:x}\"");

    let base = Response::builder()
        .header(header::CONTENT_TYPE, mime_str)
        .header(header::CONTENT_DISPOSITION, disp)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag.as_str())
        .header(header::CACHE_CONTROL, "private, no-cache")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox");

    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    if range.is_none()
        && headers
            .get(header::IF_NONE_MATCH)
            .and_then(|v| v.to_str().ok())
            == Some(etag.as_str())
    {
        return base
            .status(StatusCode::NOT_MODIFIED)
            .body(Body::empty())
            .unwrap();
    }
    // HTTP Range support (r28): browser media elements scrub via byte-range
    // requests. Without 206 responses every seek resets playback to 0.
    if let Some((start, end)) = range.and_then(|s| parse_byte_range(s, total)) {
        let len = end - start + 1;
        if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
            return (StatusCode::INTERNAL_SERVER_ERROR, "Unable to read file").into_response();
        }
        return base
            .status(StatusCode::PARTIAL_CONTENT)
            .header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{total}"),
            )
            .header(header::CONTENT_LENGTH, len)
            .body(file_body(file, len))
            .unwrap();
    }
    base.status(StatusCode::OK)
        .header(header::CONTENT_LENGTH, total)
        .body(file_body(file, total))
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

    // A page of the version before asks for a piece that is not there any more: say so. With the
    // start page in its place the browser would try to run HTML.
    if req_path.starts_with("/assets/") {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from("This part belongs to another version of NEXUS."))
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

// ═══════════════════════════════════════════════════════════════════════════
// NEX-6 r24 — Security hardening (anti-bot / anti-XSS / anti-framing)
//   1. Hardened security headers on every response (CSP with per-build
//      sha256 allowlist for the theme-boot inline script — no unsafe-inline
//      for scripts; frame-ancestors permits only self + sandbox preview).
//   2. CSRF guard: cross-origin state changes (POST with untrusted Origin) 403.
//   3. Per-IP fixed-window rate limiting on /api/* (anti brute-force).
// Flagship-safe: transport-level only; crypto/primitives in nexus-core untouched.
// ═══════════════════════════════════════════════════════════════════════════
const NEXUS_CSP: &str = env!("NEXUS_CSP");

const RPC_RATE_PER_MIN: u32 = 3000;
const API_RATE_PER_MIN: u32 = 6000;

async fn security_headers_layer(req: Request<Body>, next: Next) -> Response {
    // The code runner sets its own CSP (see the file).
    let is_sandbox_page = req.uri().path() == "/sandbox.html";
    let mut res = next.run(req).await;
    let mut is_html = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.starts_with("text/html"))
        .unwrap_or(false);
    // /sandbox.html governs its own (permissive, null-origin) CSP via meta —
    // a header CSP here would combine/intersect with it and break the runner.
    if is_sandbox_page {
        is_html = false;
    }
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        header::HeaderName::from_static("permissions-policy"),
        // The QR scanner needs the webcam; `camera=()` switched it off for
        // NEXUS itself as well.
        HeaderValue::from_static("camera=(self), microphone=(), geolocation=(), payment=()"),
    );
    headers.insert(
        header::HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin-allow-popups"),
    );
    if is_html {
        if let Ok(csp) = HeaderValue::from_str(NEXUS_CSP) {
            headers.insert(header::CONTENT_SECURITY_POLICY, csp);
        }
    }
    res
}

// ═══════════════════════════════════════════════════════════════════════════
// Use from a phone. Off by default (Settings › Phone). When on, a second door
// opens on the Wi-Fi; it lets in only phones paired with a one-time QR code
// (`nexus-core/src/phone.rs`). The door for this computer stays as it was.
// ═══════════════════════════════════════════════════════════════════════════

/// Marks a request that came in through the phone door.
#[derive(Clone, Copy)]
struct ViaPhone;

const PHONE_COOKIE: &str = "nexus_phone";

/// A page of a few words, for a browser or a phone outside the window of NEXUS. It says who is speaking, with the mark of
/// `nearby.html`, and follows the light or the dark of that device.
fn words_page(title: &str, text: &str, more: &str) -> String {
    format!(
        r##"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>{title}</title><style>:root{{--bg:#eef2f8;--ink:#0f172a;--soft:#526077;--go:#0a63e8}}@media(prefers-color-scheme:dark){{:root{{--bg:#090d16;--ink:#f2f5fb;--soft:#a5b0c5;--go:#7cc0ff}}}}body{{margin:0;min-height:100vh;min-height:100svh;box-sizing:border-box;padding:24px;display:grid;place-items:center;font:17px/1.45 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;text-align:center;color:var(--ink);background:var(--bg)}}main{{max-width:360px;text-wrap:balance}}svg{{width:64px;height:64px}}h1{{margin:14px 0 8px;font-size:23px;line-height:1.2;letter-spacing:-.01em}}p{{margin:0;color:var(--soft)}}a{{display:inline-block;margin-top:14px;padding:8px;color:var(--go)}}</style></head><body><main><svg viewBox="0 0 44 44" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#38bdf8"/><stop offset="1" stop-color="#4f46e5"/></linearGradient></defs><rect width="44" height="44" rx="13" fill="url(#g)"/><path d="M14 31V13l16 18V13" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg><h1>{title}</h1><p>{text}</p>{more}</main></body></html>"##
    )
}

fn phone_page(status: StatusCode, title: &str, text: &str) -> Response {
    let html = words_page(title, text, "");
    (
        status,
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        html,
    )
        .into_response()
}

async fn phone_guard_layer(
    State(engine): State<NexusEngine>,
    mut req: Request<Body>,
    next: Next,
) -> Response {
    let path = req.uri().path().to_string();
    // Transfers › Nearby: a door of its own, opened by its own code, that leads to the files put there and to nothing else.
    if path.starts_with("/n/") {
        let agent = req.headers().get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        return nearby::answer(&engine, req, &agent).await;
    }
    if !engine.phone.is_open() {
        return phone_page(
            StatusCode::SERVICE_UNAVAILABLE,
            "NEXUS is not open to phones",
            "On the computer, open Settings, Phone, and switch it on.",
        );
    }
    // Read before any await: a body is not shared between threads, so no borrow of it may live on.
    let head = |h: &HeaderMap, name: HeaderName| {
        h.get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string()
    };
    let (agent, cookies) = (
        head(req.headers(), header::USER_AGENT),
        head(req.headers(), header::COOKIE),
    );
    if path == "/pair" {
        let code = req
            .uri()
            .query()
            .and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("code=")))
            .unwrap_or("")
            .to_string();
        return match engine.phone.pair(&code, &agent) {
            Some(key) => Response::builder()
                .status(StatusCode::SEE_OTHER)
                .header(header::LOCATION, "/")
                .header(header::CACHE_CONTROL, "no-store")
                .header(
                    header::SET_COOKIE,
                    format!(
                        "{PHONE_COOKIE}={key}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict"
                    ),
                )
                .body(Body::empty())
                .unwrap_or_default(),
            None => phone_page(
                StatusCode::FORBIDDEN,
                "This code no longer works",
                "Codes work once and for ten minutes. On the computer, open Settings, Phone, and scan the new code.",
            ),
        };
    }
    let key = cookies
        .split(';')
        .find_map(|c| {
            c.trim()
                .strip_prefix(&format!("{PHONE_COOKIE}="))
                .map(str::to_string)
        })
        .unwrap_or_default();
    if !engine.phone.allows(&key) {
        return if path.starts_with("/api/") {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "error": "PHONE_NOT_PAIRED" })),
            )
                .into_response()
        } else {
            phone_page(
                StatusCode::UNAUTHORIZED,
                "Pair this phone first",
                "On the computer, open NEXUS, Settings, Phone. Switch it on and scan the code with the camera of this phone.",
            )
        };
    }
    req.extensions_mut().insert(ViaPhone);
    next.run(req).await
}

/// The address of this computer on the local network: the one used to reach
/// the internet. Connecting a UDP socket sends nothing.
fn lan_address() -> Option<IpAddr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    s.local_addr()
        .ok()
        .map(|a| a.ip())
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

/// Opens and closes the door to the Wi-Fi: for paired phones while the setting is on, for Transfers › Nearby while its code is shown.
fn watch_phone_door(engine: NexusEngine, app: Router) {
    tokio::spawn(async move {
        let first: u16 = std::env::var("NEXUS_PHONE_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4777);
        let mut open: Option<(tokio::task::JoinHandle<()>, tokio::sync::oneshot::Sender<()>, u16)> = None;
        // What was told last: (port, addresses). The network can change while the door is open.
        let mut told: Option<(u16, Vec<IpAddr>)> = None;
        loop {
            let (phones, near) = (engine.settings.get().map(|s| s.phone_access).unwrap_or(false), engine.nearby.is_open());
            if open.as_ref().is_some_and(|(h, ..)| h.is_finished()) {
                (open, told) = (None, None);
            }
            if phones || near {
                let mut problem = None;
                if open.is_none() {
                    for port in first..first.saturating_add(10) {
                        let Ok(listener) = tokio::net::TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], port))).await else { continue };
                        let service = app.clone().into_make_service_with_connect_info::<SocketAddr>();
                        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
                        let serving = tokio::spawn(async move {
                            let _ = axum::serve(listener, service)
                                .with_graceful_shutdown(async {
                                    let _ = stopped.await;
                                })
                                .await;
                        });
                        open = Some((serving, stop, port));
                        break;
                    }
                    if open.is_none() {
                        problem = Some(format!("Ports {first} to {} are all in use by other programs.", first + 9));
                    }
                }
                let hosts = nexus_core::nearby::addresses(lan_address());
                if problem.is_none() && hosts.is_empty() {
                    problem = Some("This computer is not connected to a network.".into());
                }
                let now = open.as_ref().map(|(_, _, port)| (*port, hosts.clone())).filter(|_| problem.is_none());
                // Each side hears only its own: a code that is shown does not open NEXUS to phones, and the other way round.
                if phones && (now != told || !engine.phone.is_open()) {
                    engine.phone.set_address(now.as_ref().map(|(port, hosts)| format!("http://{}:{port}", hosts[0])), problem.clone());
                } else if !phones && engine.phone.is_open() {
                    engine.phone.set_address(None, None);
                }
                engine.nearby.set_door(now.as_ref().map(|(port, _)| *port), hosts, problem);
                told = now;
            } else {
                // Refused at once by the guard; idle connections are closed, and
                // anything still running after three seconds is stopped.
                engine.phone.set_address(None, None);
                engine.nearby.set_door(None, vec![], None);
                told = None;
                if let Some((h, stop, _)) = open.take() {
                    let _ = stop.send(());
                    tokio::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                        h.abort();
                    });
                }
            }
            // The addresses are asked for only while it is open, and then not often.
            tokio::time::sleep(std::time::Duration::from_millis(if told.is_some() { 1500 } else { 400 })).await;
        }
    });
}

#[derive(Clone)]
struct ClientGuardState {
    windows: Arc<Mutex<HashMap<IpAddr, (std::time::Instant, u32, u32)>>>,
}

/// Why a request must not be served, or `None` when it is fine.
fn refusal(
    method: &Method,
    path: &str,
    headers: &HeaderMap,
    via_phone: bool,
) -> Option<&'static str> {
    let text = |name: HeaderName| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string()
    };
    // DNS rebinding: a hostile page can point its own domain at 127.0.0.1. The
    // browser then treats NEXUS as that page's origin, so the name matters.
    let host = text(header::HOST);
    // A paired phone reaches NEXUS by the computer's address on the Wi-Fi.
    let phone_host = via_phone
        && host_of(&host)
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok();
    if !is_permitted_host(&host) && !phone_host {
        return Some("FORBIDDEN_HOST");
    }
    if !path.starts_with("/api/") {
        return None;
    }
    let origin = text(header::ORIGIN);
    let known_origin =
        origin_host_matches(&host, &origin) || is_permitted_cors_origin(&origin, path);
    // CSRF, and the presence socket: it is a GET that CORS does not cover.
    let sensitive = *method == Method::POST || path == "/api/ws";
    if sensitive && !origin.is_empty() && !known_origin {
        return Some("FORBIDDEN_ORIGIN");
    }
    // Reads started by another site, for example <img src=".../api/file">.
    if text(HeaderName::from_static("sec-fetch-site")) == "cross-site" && !known_origin {
        return Some("FORBIDDEN_SITE");
    }
    None
}

async fn client_guard_layer(
    State(state): State<ClientGuardState>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let via_phone = req.extensions().get::<ViaPhone>().is_some();
    if let Some(why) = refusal(req.method(), req.uri().path(), req.headers(), via_phone) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": why })),
        )
            .into_response();
    }
    // Per-IP fixed-window rate limit (60s), global + stricter on /api/rpc.
    // NB: tutta la manipolazione della mappa avviene in una fn sincrona —
    // la MutexGuard non vive mai attraverso un punto await (Send-bound).
    let ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip())
        .unwrap_or(IpAddr::from([0, 0, 0, 0]));
    let is_rpc = req.uri().path().starts_with("/api/rpc");
    let over = {
        let mut windows = state.windows.lock().unwrap_or_else(|p| p.into_inner());
        rate_check(&mut windows, ip, is_rpc)
    };
    if over {
        let mut res = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "ok": false, "error": "RATE_LIMITED", "retry_after_s": 20 })),
        )
            .into_response();
        res.headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static("20"));
        return res;
    }
    next.run(req).await
}

fn rate_check(
    windows: &mut HashMap<IpAddr, (std::time::Instant, u32, u32)>,
    ip: IpAddr,
    is_rpc: bool,
) -> bool {
    let now = std::time::Instant::now();
    let entry = windows.entry(ip).or_insert((now, 0u32, 0u32));
    if now.duration_since(entry.0) >= std::time::Duration::from_secs(60) {
        *entry = (now, 0, 0);
    }
    entry.1 = entry.1.saturating_add(1);
    if is_rpc {
        entry.2 = entry.2.saturating_add(1);
    }
    let over = if is_rpc {
        entry.2 > RPC_RATE_PER_MIN
    } else {
        entry.1 > API_RATE_PER_MIN
    };
    if windows.len() > 8192 {
        windows.retain(|_, (start, _, _)| {
            now.duration_since(*start) < std::time::Duration::from_secs(120)
        });
    }
    over
}

fn origin_host_matches(host_hdr: &str, origin: &str) -> bool {
    let origin_host = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .unwrap_or("")
        .split('/')
        .next()
        .unwrap_or("");
    !origin_host.is_empty() && origin_host.eq_ignore_ascii_case(host_hdr.trim())
}

/// Whether the page may go there inside the window; everything else opens in the browser of the user. The address is compared to
/// its end: `http://127.0.0.1:4173@other.site` and `http://127.0.0.1:41730` begin like NEXUS and are somebody else.
#[cfg(any(target_os = "windows", test))]
fn is_internal_app_uri(uri: &str, local_port: u16) -> bool {
    let lower = uri.trim().to_ascii_lowercase();
    ["about:", "blob:", "data:", "javascript:"].iter().any(|own| lower.starts_with(own))
        || ["127.0.0.1", "localhost"].iter().any(|host| {
            lower
                .strip_prefix(&format!("http://{host}:{local_port}"))
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
        })
}

#[cfg(target_os = "windows")]
fn has_active_background_work(engine: &NexusEngine) -> bool {
    engine.is_working()
}

/// What the window hears and what it has to do: the keys that open it, files from another NEXUS, a game that covers it, the
/// minute before the computer goes off.
#[cfg(target_os = "windows")]
fn tie_window(engine: &NexusEngine) {
    let (given, around) = (engine.given.clone(), engine.around.clone());
    win32_webview::on_heard(move |h| match h {
        win32_webview::Heard::Called { front } => { let _ = around.send(json!({ "type": "around", "event": "called", "front": front })); }
        win32_webview::Heard::Files(paths) => { given.add(paths); }
    });
    let e = engine.clone();
    tokio::spawn(async move {
        let (mut keys, mut menu) = (None::<String>, None::<bool>);
        let mut tick = tokio::time::interval(std::time::Duration::from_millis(1500));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            let window = win32_webview::handle();
            if window == 0 {
                continue;
            }
            e.play.set_window(window);
            win32_webview::covered(e.play.covers());
            let Ok(s) = e.settings.get() else { continue };
            // Also when they were changed from a phone, or put back to the start.
            if keys.as_ref() != Some(&s.hotkey) {
                let want = nexus_core::hotkey::parse(&s.hotkey);
                let _ = tokio::task::spawn_blocking(move || win32_webview::set_keys(want)).await;
                keys = Some(s.hotkey.clone());
            }
            if menu != Some(s.send_to) && !e.portable_mode {
                menu = Some(s.send_to);
                if let Err(why) = win32_around::set_send_to(s.send_to) {
                    e.logger.warn("window", &why);
                }
            }
        }
    });
    let mut said = engine.around.subscribe();
    tokio::spawn(async move {
        loop {
            let v = next_event(&mut said).await;
            if v["event"] == "power" && v["power"]["phase"] == "soon" {
                let what = match v["power"]["then"].as_str() { Some("off") => "turns off", Some("hibernate") => "hibernates", _ => "goes to sleep" };
                win32_webview::tell("Everything is finished", &format!("The computer {what} in one minute. Move the mouse to stop the clock, or open NEXUS to say no."));
            }
        }
    });
}

/// Who answers at a port of this computer.
#[cfg(target_os = "windows")]
enum There {
    /// Nobody, another program, or a NEXUS of another version, which has just been stopped.
    Nobody,
    /// This same NEXUS.
    Open,
    /// This same NEXUS, on its way out.
    Closing,
}

/// The port of a NEXUS that already works for this person, when this one has nothing to do. Two of them would work on the same files,
/// so one that was opened with a click too many, or while the one before is still closing, waits until that is ready or gone.
#[cfg(target_os = "windows")]
async fn another_nexus(usual: u16) -> Option<u16> {
    let mut without_window = 0;
    for _ in 0..60 {
        let window = win32_webview::port_of_running();
        // A port that nobody has is not asked: Windows would let it wait for an answer.
        let taken = window.is_some() || std::net::TcpListener::bind(("127.0.0.1", usual)).is_err();
        let there = if taken { who_is_there(window.unwrap_or(usual)).await } else { There::Nobody };
        match there {
            There::Open if window.is_some() => return window,
            There::Open => {
                // It opens its window right now, or it lives in the browser: two seconds tell.
                without_window += 1;
                if without_window > 8 {
                    return Some(usual);
                }
            }
            There::Closing => {}
            There::Nobody if win32_around::only_one() => return None,
            There::Nobody => {}
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    None
}

#[cfg(target_os = "windows")]
async fn who_is_there(port: u16) -> There {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(Ok(mut stream)) = tokio::time::timeout(
        std::time::Duration::from_millis(350),
        tokio::net::TcpStream::connect(addr),
    )
    .await
    else {
        return There::Nobody;
    };

    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        port
    );
    if stream.write_all(req.as_bytes()).await.is_err() {
        return There::Nobody;
    }
    let mut buf = Vec::with_capacity(512);
    let _ = tokio::time::timeout(
        std::time::Duration::from_millis(350),
        stream.read_to_end(&mut buf),
    )
    .await;
    let body = String::from_utf8_lossy(&buf);
    if body.contains(NEXUS_BUILD_STAMP) {
        return if body.contains("\"closing\"") { There::Closing } else { There::Open };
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
    There::Nobody
}

/// NEXUS has no console on Windows: a start that fails says why in a window of the system, instead
/// of nothing at all.
fn cannot_start(why: &str) -> ! {
    let (dir, _) = NexusEngine::resolve_default_data_dir();
    let said = format!("{why}\n\nNEXUS keeps its files in:\n{}", dir.display());
    eprintln!("NEXUS cannot start. {said}");
    #[cfg(target_os = "windows")]
    if std::env::var("NEXUS_HEADLESS").ok().as_deref() != Some("1") {
        win32_webview::say("NEXUS cannot start", &said);
    }
    std::process::exit(1)
}

#[tokio::main]
async fn main() {
    let words: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    let start_minimized_arg = words.iter().any(|a| a == "--minimized");
    wait_for_the_other(&words);
    // "Send to" and files let go on the icon: they come after the name of the program.
    let handed = nexus_core::given::from_words(std::env::args_os().skip(1));
    let preferred_port: u16 = std::env::var("NEXUS_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4173);

    // Single-instance check on Windows: only reuse an already-running NEXUS server if its
    // embedded build stamp matches this binary; otherwise spin up the updated host cleanly.
    #[cfg(target_os = "windows")]
    {
        let headless = std::env::var("NEXUS_HEADLESS").ok().as_deref() == Some("1");
        let there = if headless || std::env::var("NEXUS_PORT").is_ok() { None } else { another_nexus(preferred_port).await };
        if let Some(port) = there {
            if !handed.is_empty() {
                if !win32_webview::hand_files(&handed) {
                    win32_webview::say("NEXUS did not take the files", "Open NEXUS and drop them into its window.");
                }
                return;
            }
            if !start_minimized_arg && !win32_webview::focus_existing_nexus_window() {
                let ui_url = format!(
                    "http://127.0.0.1:{}/?v={}",
                    port, NEXUS_BUILD_STAMP
                );
                win32_webview::open_url_in_default_browser(&ui_url);
            }
            return;
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = start_minimized_arg;

    let engine = match NexusEngine::init_default() {
        Ok(e) => e,
        Err(e) => cannot_start(&e.said()),
    };
    let data_dir = engine.data_dir.clone();
    if !handed.is_empty() {
        let given = engine.given.clone();
        std::thread::spawn(move || given.add(handed));
    }
    #[cfg(target_os = "windows")]
    let lifecycle_engine = engine.clone();
    let stop_engine = engine.clone();
    let recorder = engine.recorder.clone();

    // While a window is open the history goes on, whatever page it shows.
    let sampler = engine.clone();
    tokio::spawn(async move {
        let every = std::time::Duration::from_secs(2);
        let mut tick = tokio::time::interval(every);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            if ACTIVE_WS_CLIENTS.load(Ordering::SeqCst) == 0 {
                continue;
            }
            #[cfg(target_os = "windows")]
            if win32_webview::out_of_sight() {
                continue;
            }
            let a = sampler.analyzer.clone();
            let _ = tokio::task::spawn_blocking(move || a.sample_if_idle(every * 3 / 4)).await;
        }
    });

    // The button in the taskbar fills while something works, also with the window minimised.
    #[cfg(target_os = "windows")]
    {
        let worker = engine.clone();
        tokio::spawn(async move {
            use nexus_core::activity::{Overall, overall};
            use win32_webview::Work;
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(1));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tick.tick().await;
                if !has_active_background_work(&worker) {
                    win32_webview::show_work(Work::None);
                    continue;
                }
                let e = worker.clone();
                let now = tokio::task::spawn_blocking(move || e.activity().map(|l| overall(&l)));
                let k = |p: f64| (p.clamp(0.0, 100.0) * 10.0) as u16;
                win32_webview::show_work(match now.await {
                    Ok(Ok(Overall::Share(p))) => Work::Share(k(p)),
                    Ok(Ok(Overall::Paused(p))) => Work::Paused(k(p)),
                    Ok(Ok(Overall::Going)) => Work::Going,
                    // An AI that writes is in no list: it shows on its own page.
                    _ => Work::None,
                });
            }
        });
    }

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, req| {
            origin
                .to_str()
                .map(|o| is_permitted_cors_origin(o, req.uri.path()))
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
        .route("/capture", get(handle_capture))
        .route("/api/file", get(handle_file_download))
        .route("/api/live/hls", get(handle_live_hls))
        .route("/api/live/play", get(handle_live_play))
        .route("/api/live/logo", get(handle_live_logo))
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
                    "status": if CLOSING.load(Ordering::SeqCst) { "closing" } else { "ok" },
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
    .layer(middleware::from_fn(security_headers_layer))
    .layer(middleware::from_fn_with_state(
        ClientGuardState {
            windows: Arc::new(Mutex::new(HashMap::new())),
        },
        client_guard_layer,
    ))
    .with_state(engine.clone());

    // The same app behind the phone door, which lets only paired phones in.
    watch_phone_door(
        engine.clone(),
        app.clone()
            .layer(middleware::from_fn_with_state(engine, phone_guard_layer)),
    );

    let default_host = bind_host();

    let listener =
        match tokio::net::TcpListener::bind(SocketAddr::from((default_host, preferred_port))).await
        {
            Ok(l) => l,
            Err(_) => {
                match tokio::net::TcpListener::bind(SocketAddr::from((default_host, 0))).await {
                    Ok(l) => l,
                    Err(e) => cannot_start(&format!(
                        "This computer gives NEXUS no local address to show its window ({e})."
                    )),
                }
            }
        };

    let bound_addr = listener.local_addr().expect("bound addr");
    println!("NEXUS Host listening on http://{}", bound_addr);
    // FFmpeg asks NEXUS itself for the channels it films and shows.
    nexus_core::live_record::set_home(bound_addr.port());
    recorder.wake();

    #[cfg(target_os = "windows")]
    {
        let headless = std::env::var("NEXUS_HEADLESS").ok().as_deref() == Some("1");
        if !headless {
            let local_port = bound_addr.port();
            let ui_url = format!("http://127.0.0.1:{}/?v={}", local_port, NEXUS_BUILD_STAMP);
            let ui_data_dir = data_dir.clone();
            let win_engine = lifecycle_engine.clone();
            tie_window(&lifecycle_engine);
            let native_fallback_mode = std::sync::Arc::new(AtomicBool::new(false));
            let fallback_flag_ui = native_fallback_mode.clone();

            let runtime = tokio::runtime::Handle::current();
            let _ = std::thread::Builder::new()
                .name("nexus-native-window".into())
                .stack_size(4 * 1024 * 1024)
                .spawn(move || {
                    let asked = win_engine.clone();
                    let stays = move || {
                        if asked
                            .settings
                            .get()
                            .map(|s| s.minimize_to_tray)
                            .unwrap_or(false)
                        {
                            win32_webview::Stay::Always
                        } else if has_active_background_work(&asked) {
                            win32_webview::Stay::Working
                        } else {
                            win32_webview::Stay::No
                        }
                    };
                    if !win32_webview::run_native_desktop_window(
                        &ui_url,
                        local_port,
                        &ui_data_dir,
                        start_minimized_arg,
                        Box::new(stays),
                    ) {
                        fallback_flag_ui.store(true, Ordering::SeqCst);
                        return;
                    }
                    // The window is gone for good: the media engine is a
                    // program of its own and goes with it.
                    CLOSING.store(true, Ordering::SeqCst);
                    runtime.block_on(win_engine.shutdown());
                    std::process::exit(0);
                });

            // Without the WebView2 runtime the page lives in the browser. NEXUS
            // ends when nobody has looked at it for a while.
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
                        CLOSING.store(true, Ordering::SeqCst);
                        lifecycle_engine.shutdown().await;
                        std::process::exit(0);
                    }
                }
            });
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = &data_dir;

    // Ctrl+C or a stop request: the media engine is a separate program and has
    // to be stopped together with NEXUS.
    let server = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    );
    tokio::select! {
        r = async { server.await } => r.expect("Server error"),
        _ = stop_requested() => stop_engine.shutdown().await,
    }
}

async fn stop_requested() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = term.recv() => {}
                _ = tokio::signal::ctrl_c() => {}
            }
            return;
        }
    }
    if tokio::signal::ctrl_c().await.is_err() {
        // No console to listen to (the normal case of the Windows window).
        std::future::pending::<()>().await;
    }
}

/// Extra hosts for people who preview NEXUS from a remote workspace, for
/// example `NEXUS_ALLOWED_HOSTS=.e2b.app`. Empty in every normal installation.
fn extra_hosts() -> &'static [String] {
    static HOSTS: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    HOSTS.get_or_init(|| parse_hosts(&std::env::var("NEXUS_ALLOWED_HOSTS").unwrap_or_default()))
}

fn parse_hosts(list: &str) -> Vec<String> {
    list.split(',')
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| !h.is_empty())
        .collect()
}

/// `.e2b.app` matches its subdomains, `pc.lan` only itself.
fn host_in(list: &[String], host: &str) -> bool {
    list.iter().any(|h| {
        if h.starts_with('.') {
            host.ends_with(h.as_str()) && host.len() > h.len()
        } else {
            host == h
        }
    })
}

fn host_of(authority: &str) -> String {
    let a = authority.trim().to_ascii_lowercase();
    if a.starts_with('[') {
        a.split(']')
            .next()
            .map(|h| format!("{h}]"))
            .unwrap_or_default()
    } else {
        a.split(':').next().unwrap_or("").to_string()
    }
}

fn is_loopback_name(host: &str) -> bool {
    matches!(
        host,
        "127.0.0.1" | "localhost" | "[::1]"
    )
}

fn is_permitted_host(host_hdr: &str) -> bool {
    let host = host_of(host_hdr);
    // HTTP/1.0 tools send none; a browser always does.
    host.is_empty()
        || is_loopback_name(&host)
        || host_in(extra_hosts(), &host)
        // Reachable from the network only when the owner asked for it, and then
        // by address: a rebinding attack needs a name.
        || (bind_host() != IpAddr::from([127, 0, 0, 1])
            && host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok())
}

/// NEXUS has no login, so it answers this computer only. `NEXUS_BIND=0.0.0.0`
/// opens it to the network on purpose. The Linux build used to do that always.
fn bind_host() -> IpAddr {
    std::env::var("NEXUS_BIND")
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(IpAddr::from([127, 0, 0, 1]))
}

fn is_permitted_cors_origin(origin: &str, path: &str) -> bool {
    let lower = origin.trim().to_ascii_lowercase();
    if lower.starts_with("chrome-extension://") || lower.starts_with("moz-extension://") {
        // An extension may hand over a link. Every other command stays closed:
        // any installed extension could use it, not only a NEXUS one.
        return matches!(path, "/api/browser-capture" | "/api/health");
    }
    let Some(rest) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    else {
        return false;
    };
    let host = host_of(rest.split('/').next().unwrap_or(""));
    is_loopback_name(&host) || host_in(extra_hosts(), &host)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cors_origin_predicate_allows_local_and_blocks_external_sites() {
        let ok = |o: &str| is_permitted_cors_origin(o, "/api/rpc");
        assert!(ok("http://127.0.0.1:4173"));
        assert!(ok("http://localhost:5173"));
        assert!(ok("http://[::1]:4173"));
        assert!(!ok("tauri://localhost"), "the window of before 1.0.0.81");
        assert!(!ok("https://evil.example"));
        assert!(!ok("http://127.0.0.1.evil.example"));
        assert!(!ok("null"));
        assert!(
            !ok("https://4173-sandbox.e2b.app"),
            "remote previews are opt-in"
        );
    }

    #[test]
    fn only_nexus_stays_in_its_window() {
        for ours in ["http://127.0.0.1:4173", "http://127.0.0.1:4173/", "http://LOCALHOST:4173/#live", "http://127.0.0.1:4173?x", "about:blank", "blob:http://127.0.0.1:4173/1", " http://localhost:4173/api/file?x=1"] {
            assert!(is_internal_app_uri(ours, 4173), "{ours}");
        }
        for other in ["http://127.0.0.1:4173@other.site/", "http://127.0.0.1:41730/", "http://127.0.0.1:4173.other.site/", "http://127.0.0.1/", "https://127.0.0.1:4173/", "https://example.com/?u=http://127.0.0.1:4173/", "http://localhost:4174/", "file:///C:/Windows/win.ini", ""] {
            assert!(!is_internal_app_uri(other, 4173), "{other}");
        }
    }

    #[test]
    fn extensions_may_only_hand_over_links() {
        for o in [
            "chrome-extension://abcdefghijklmnop",
            "moz-extension://1234",
        ] {
            assert!(is_permitted_cors_origin(o, "/api/browser-capture"));
            assert!(!is_permitted_cors_origin(o, "/api/rpc"));
            assert!(!is_permitted_cors_origin(o, "/api/ws"));
        }
    }

    #[test]
    fn host_names_are_checked() {
        assert!(is_permitted_host("127.0.0.1:4173"));
        assert!(is_permitted_host("localhost:4173"));
        assert!(is_permitted_host("[::1]:4173"));
        assert!(is_permitted_host(""));
        assert!(!is_permitted_host("rebind.evil.example:4173"));
        assert!(!is_permitted_host("192.168.1.20:4173"));
        let list = parse_hosts(" .e2b.app , PC.lan,, ");
        assert!(host_in(&list, "4173-x.e2b.app"));
        assert!(host_in(&list, "pc.lan"));
        assert!(!host_in(&list, "e2b.app.evil.example"));
        assert!(!host_in(&list, "other.lan"));
        assert!(!host_in(&list, ".e2b.app"));
    }

    #[test]
    fn other_sites_cannot_read_or_write() {
        let ask = |method: Method, path: &str, h: &[(&'static str, &str)]| {
            let mut m = HeaderMap::new();
            for (k, v) in h {
                m.insert(*k, HeaderValue::from_str(v).unwrap());
            }
            refusal(&method, path, &m, false)
        };
        let me = ("host", "127.0.0.1:4173");
        assert_eq!(
            ask(
                Method::POST,
                "/api/rpc",
                &[me, ("origin", "http://127.0.0.1:4173")]
            ),
            None
        );
        assert_eq!(
            ask(Method::POST, "/api/rpc", &[me]),
            None,
            "local tools send no origin"
        );
        assert_eq!(
            ask(
                Method::POST,
                "/api/rpc",
                &[me, ("origin", "https://evil.example")]
            ),
            Some("FORBIDDEN_ORIGIN")
        );
        assert_eq!(
            ask(
                Method::GET,
                "/api/ws",
                &[me, ("origin", "https://evil.example")]
            ),
            Some("FORBIDDEN_ORIGIN")
        );
        assert_eq!(
            ask(
                Method::GET,
                "/api/file",
                &[me, ("sec-fetch-site", "cross-site")]
            ),
            Some("FORBIDDEN_SITE")
        );
        assert_eq!(
            ask(
                Method::GET,
                "/api/file",
                &[me, ("sec-fetch-site", "same-origin")]
            ),
            None
        );
        assert_eq!(
            ask(Method::GET, "/", &[("host", "rebind.example:4173")]),
            Some("FORBIDDEN_HOST")
        );
        // A link on a web page may open NEXUS itself.
        assert_eq!(
            ask(Method::GET, "/", &[me, ("sec-fetch-site", "cross-site")]),
            None
        );
        assert_eq!(
            ask(
                Method::POST,
                "/api/browser-capture",
                &[
                    me,
                    ("origin", "chrome-extension://abc"),
                    ("sec-fetch-site", "cross-site")
                ]
            ),
            None
        );
    }

    #[test]
    fn saved_files_keep_their_name() {
        assert_eq!(
            content_disposition("attachment", "a b.mp4"),
            "attachment; filename=\"a b.mp4\""
        );
        assert_eq!(
            content_disposition("inline", "perché.mp4"),
            "inline; filename=\"perch_.mp4\"; filename*=UTF-8''perch%C3%A9.mp4"
        );
        assert!(!content_disposition("inline", "a\"\r\nX: y.txt").contains('\n'));
        assert_eq!(
            upload_file_name("Foto estate (2).jpg"),
            "Foto estate (2).jpg"
        );
        assert_eq!(upload_file_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(upload_file_name("  ..  "), "upload.bin");
        assert_eq!(upload_file_name("a:b?.txt "), "a_b_.txt");
        assert!(upload_file_name(&format!("{}.mp4", "x".repeat(400))).ends_with(".mp4"));
        assert!(upload_file_name(&"🙂".repeat(400)).len() <= 180);
        assert_eq!(upload_file_name("100% 🙂.png"), "100_ 🙂.png");
    }

    #[test]
    fn byte_ranges_are_clamped() {
        assert_eq!(parse_byte_range("bytes=0-", 10), Some((0, 9)));
        assert_eq!(parse_byte_range("bytes=2-4", 10), Some((2, 4)));
        assert_eq!(parse_byte_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(parse_byte_range("bytes=5-500", 10), Some((5, 9)));
        assert_eq!(parse_byte_range("bytes=10-", 10), None);
        assert_eq!(parse_byte_range("bytes=0-", 0), None);
    }
}
