//! The pages a phone opens after it scanned the code of Transfers › Nearby. What may be seen and what comes in is decided in
//! nexus-core/src/nearby.rs; here are only the answers. Reached through the door of the phones (`phone_guard_layer`), and
//! only below `/n/<token>`: nothing else of NEXUS answers there.
use super::*;
use nexus_core::error::NexusError;
use std::sync::LazyLock;

const CODE: &str = include_str!("nearby.js");
static PAGE: LazyLock<(String, HeaderValue)> = LazyLock::new(|| (include_str!("nearby.html").replace("%CODE%", CODE), HeaderValue::from_str(&nexus_core::nearby::policy(CODE)).expect("plain text")));

fn no(e: &NexusError) -> Response {
    let status = match e {
        NexusError::NotFound(_) => StatusCode::NOT_FOUND,
        NexusError::Validation(_) => StatusCode::BAD_REQUEST,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(json!({ "error": e.said() }))).into_response()
}

pub(super) async fn answer(engine: &NexusEngine, req: Request<Body>, agent: &str) -> Response {
    record_client_activity();
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().trim_start_matches("/n/").trim_end_matches('/').to_string();
    let (token, rest) = path.split_once('/').unwrap_or((&path, ""));
    let query: HashMap<String, String> = Query::try_from_uri(&parts.uri).map(|Query(q)| q).unwrap_or_default();
    let near = &engine.nearby;
    let mut res = if let Err(e) = near.knock(token, agent) {
        // The page itself tells it in words, also when it is opened again later.
        if rest.is_empty() { closed() } else { no(&e) }
    } else {
        match (&parts.method, rest.split_once('/').unwrap_or((rest, ""))) {
            (&Method::GET, ("", "")) => ([(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")), (header::CONTENT_SECURITY_POLICY, PAGE.1.clone())], PAGE.0.as_str()).into_response(),
            (&Method::GET, ("list", "")) => near.list(token).map_or_else(|e| no(&e), |v| Json(v).into_response()),
            (&Method::GET | &Method::HEAD, ("f", id)) => match near.file(token, id) {
                Ok((file, name)) => give(engine, token, Some(id), &file, &name, query.contains_key("save"), &parts.headers, None).await,
                Err(e) => no(&e),
            },
            (&Method::POST, ("pack", "")) => near.pack(token).map_or_else(|e| no(&e), |()| Json(json!({})).into_response()),
            (&Method::GET | &Method::HEAD, ("all.zip", "")) => match near.packed(token) {
                Ok(made) => { let file = made.path.clone(); give(engine, token, None, &file, &made.name.clone(), true, &parts.headers, Some(made)).await }
                Err(e) => no(&e),
            },
            (&Method::POST, ("in", "")) => take(engine, token, query.get("name").map_or("", String::as_str), &parts.headers, body).await,
            (&Method::POST, ("say", "")) => match axum::body::to_bytes(body, nexus_core::nearby::TEXT_MOST).await {
                Ok(b) => near.say(token, &String::from_utf8_lossy(&b)).map_or_else(|e| no(&e), |()| Json(json!({})).into_response()),
                Err(_) => no(&NexusError::Validation("This text is too long. Send it as a file.".into())),
            },
            _ => no(&NexusError::NotFound("There is nothing here.".into())),
        }
    };
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}
fn closed() -> Response {
    phone_page(StatusCode::NOT_FOUND, "This is closed", "On the computer, open Transfers, Nearby, and scan the new code.<br><br>Sul computer apri Transfers, Nearby, e inquadra il nuovo codice.")
}

/// A file, whole or in part: a phone asks for the pieces of a film while it plays. `held` keeps a ZIP alive until it was read.
#[allow(clippy::too_many_arguments)]
async fn give(engine: &NexusEngine, token: &str, id: Option<&str>, path: &Path, name: &str, save: bool, headers: &HeaderMap, held: Option<Arc<nexus_core::nearby::Made>>) -> Response {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let gone = || no(&NexusError::NotFound("This file is not on the computer any more.".into()));
    let Ok(mut file) = tokio::fs::File::open(path).await else { return gone() };
    let Ok(total) = file.metadata().await.map(|m| m.len()) else { return gone() };
    let mime = mime_guess::from_path(name).first_or_octet_stream();
    // Shown in the browser only when it is a picture, a film or a sound: a page or a drawing could run something.
    let shown = !save && matches!(mime.type_().as_str(), "image" | "video" | "audio") && mime.subtype() != "svg";
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|s| parse_byte_range(s, total));
    let (from, to) = range.unwrap_or((0, total.saturating_sub(1)));
    let left = if total == 0 { 0 } else { to - from + 1 };
    if from > 0 && file.seek(std::io::SeekFrom::Start(from)).await.is_err() {
        return gone();
    }
    let (near, token, id) = (engine.nearby.clone(), token.to_string(), id.map(str::to_string));
    let stream = futures_util::stream::unfold((file, left, from, held), move |(mut file, left, at, held)| {
        let (near, token, id) = (near.clone(), token.clone(), id.clone());
        async move {
            if left == 0 {
                return None;
            }
            let mut buf = vec![0u8; left.min(256 * 1024) as usize];
            match file.read(&mut buf).await {
                Ok(0) => None,
                Ok(n) => {
                    buf.truncate(n);
                    record_client_activity();
                    // A picture that is only looked at was not taken.
                    if save {
                        near.given(&token, id.as_deref(), at + n as u64, total);
                    }
                    Some((Ok::<Bytes, std::io::Error>(Bytes::from(buf)), (file, left - n as u64, at + n as u64, held)))
                }
                Err(e) => Some((Err(e), (file, 0, at, held))),
            }
        }
    });
    let mut r = Response::builder()
        .header(header::CONTENT_TYPE, if shown { mime.as_ref() } else { "application/octet-stream" })
        .header(header::CONTENT_DISPOSITION, content_disposition(if shown { "inline" } else { "attachment" }, name))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, left)
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox");
    if range.is_some() {
        r = r.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {from}-{to}/{total}"));
    }
    r.body(Body::from_stream(stream)).unwrap_or_default()
}

/// Something comes in. Written while it arrives; what is cut short leaves nothing behind.
async fn take(engine: &NexusEngine, token: &str, name: &str, headers: &HeaderMap, body: Body) -> Response {
    use tokio::io::AsyncWriteExt;
    let near = &engine.nearby;
    let size = headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()?.parse().ok());
    let mut stream = body.into_data_stream();
    let coming = match near.begin(token, name, size) {
        Ok(c) => c,
        Err(e) => {
            // The phone hears an answer only after it has said everything; a few seconds of it are enough.
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), async { while let Some(Ok(_)) = stream.next().await {} }).await;
            return no(&e);
        }
    };
    let written: Result<(), NexusError> = async {
        let mut file = tokio::fs::File::create(&coming.part).await?;
        let (mut total, mut told) = (0u64, std::time::Instant::now());
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| NexusError::Network("The connection broke before it was here.".into()))?;
            file.write_all(&chunk).await?;
            total += chunk.len() as u64;
            if told.elapsed().as_millis() > 120 {
                record_client_activity();
                near.arrived(token, &coming.id, total)?;
                told = std::time::Instant::now();
            }
        }
        file.flush().await?;
        near.arrived(token, &coming.id, total)
    }
    .await;
    let wrong = written.err().map(|e| e.said());
    if let Some((n, from)) = near.finish(token, &coming, wrong.clone()) {
        let what = if n == 1 { "A file came".to_string() } else { format!("{n} files came") };
        let _ = engine.db.push_notification("success", "transfers", &format!("{what} from {from}"), "They are in the folder of Transfers › Nearby.");
    }
    match wrong {
        None => Json(json!({})).into_response(),
        Some(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}
