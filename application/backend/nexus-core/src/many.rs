//! One file over several connections.
//!
//! Many servers give each connection only a part of their speed, and a far one
//! needs time to get going: several together fill the line. The file is cut into
//! pieces; every connection takes the next one that nobody has. What has arrived is
//! written down next to the file, so pause, a crash or a lost line cost nothing.
//!
//! Nothing here is forced on a server: it must say that it can send parts and keep
//! saying the same file size and version. A server that refuses a second
//! connection is asked with fewer.

use crate::error::{NexusError, NexusResult};
use reqwest::StatusCode;
use reqwest::header::{CONTENT_RANGE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

/// Below this one connection is as fast, and simpler.
pub const WORTH_IT: u64 = 6 * 1024 * 1024;
const CONNECTIONS: usize = 8;
const STALL: Duration = Duration::from_secs(40);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Piece {
    start: u64,
    end: u64, // not included
    at: u64,
    #[serde(skip)]
    taken: bool,
}

/// What is already here, as it is written on the disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Map {
    total: u64,
    version: Option<String>,
    pieces: Vec<Piece>,
}

pub fn map_path(part: &Path) -> PathBuf {
    let mut p = part.as_os_str().to_owned();
    p.push(".map");
    PathBuf::from(p)
}

impl Map {
    pub fn new(total: u64, version: Option<String>) -> Self {
        // Small enough to share out evenly, large enough that asking costs little.
        let size = (total / 64).clamp(1024 * 1024, 24 * 1024 * 1024);
        let pieces = (0..total.div_ceil(size))
            .map(|i| Piece {
                start: i * size,
                end: ((i + 1) * size).min(total),
                at: i * size,
                taken: false,
            })
            .collect();
        Self {
            total,
            version,
            pieces,
        }
    }
    pub fn read(part: &Path) -> Option<Self> {
        let m: Self = serde_json::from_slice(&std::fs::read(map_path(part)).ok()?).ok()?;
        let whole = m.pieces.windows(2).all(|w| w[0].end == w[1].start)
            && m.pieces.first().is_some_and(|p| p.start == 0)
            && m.pieces.last().is_some_and(|p| p.end == m.total)
            && m.pieces.iter().all(|p| p.start <= p.at && p.at <= p.end);
        let there = std::fs::metadata(part).is_ok_and(|f| f.len() == m.total);
        (whole && there).then_some(m)
    }
    pub fn done(&self) -> u64 {
        self.pieces.iter().map(|p| p.at - p.start).sum()
    }
    pub fn total(&self) -> u64 {
        self.total
    }
    fn keep(&self, part: &Path) -> std::io::Result<()> {
        let to = map_path(part);
        let new = to.with_extension("new");
        // Pieces that were divided on the way stand at the end: back in order.
        let mut tidy = self.clone();
        tidy.pieces.sort_by_key(|p| p.start);
        std::fs::write(&new, serde_json::to_vec(&tidy)?)?;
        std::fs::rename(new, to)
    }
}

/// Which version of the file a server is talking about.
pub fn version_of(r: &reqwest::Response) -> Option<String> {
    let get = |h| {
        r.headers()
            .get(h)
            .and_then(|v| v.to_str().ok())
            .map(String::from)
    };
    // A weak mark only says "about the same": not enough to put pieces together.
    get(ETAG)
        .filter(|e| !e.starts_with("W/"))
        .or_else(|| get(LAST_MODIFIED))
}

/// Holds everybody back together when a speed limit is set.
#[derive(Default)]
pub struct Brake {
    pub bytes_per_sec: AtomicU64,
    used: Mutex<Option<(Instant, u64)>>,
}

impl Brake {
    async fn pass(&self, n: u64) {
        let max = self.bytes_per_sec.load(Ordering::Relaxed);
        if max == 0 {
            return;
        }
        let wait = {
            let mut u = self.used.lock().unwrap_or_else(|e| e.into_inner());
            let (since, bytes) = u.get_or_insert((Instant::now(), 0));
            if since.elapsed() > Duration::from_secs(4) {
                (*since, *bytes) = (Instant::now(), 0);
            }
            *bytes += n;
            Duration::from_secs_f64(*bytes as f64 / max as f64).saturating_sub(since.elapsed())
        };
        tokio::time::sleep(wait.min(Duration::from_secs(2))).await;
    }
}

struct Shared {
    client: reqwest::Client,
    url: String,
    part: PathBuf,
    map: Mutex<Map>,
    stop: AtomicBool,
    alive: AtomicUsize,
    trouble: Mutex<Option<String>>,
    brake: Arc<Brake>,
}

impl Shared {
    fn map(&self) -> std::sync::MutexGuard<'_, Map> {
        self.map.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// The next piece nobody has; if none is left, half of the largest one still going.
    fn take(&self, after: Option<u64>) -> Option<usize> {
        let mut m = self.map();
        let free = |p: &Piece| !p.taken && p.at < p.end;
        let i = after
            .and_then(|end| {
                m.pieces
                    .iter()
                    .position(|p| p.start == end && p.at == p.start && free(p))
            })
            .or_else(|| m.pieces.iter().position(free));
        if let Some(i) = i {
            m.pieces[i].taken = true;
            return Some(i);
        }
        let (i, left) = m
            .pieces
            .iter()
            .enumerate()
            .filter(|(_, p)| p.taken)
            .map(|(i, p)| (i, p.end - p.at))
            .max_by_key(|x| x.1)?;
        if left < 2 * 1024 * 1024 {
            return None;
        }
        let end = m.pieces[i].end;
        let cut = end - left / 2;
        m.pieces[i].end = cut;
        m.pieces.push(Piece {
            start: cut,
            end,
            at: cut,
            taken: true,
        });
        Some(m.pieces.len() - 1)
    }
    fn say(&self, text: String) {
        *self.trouble.lock().unwrap_or_else(|e| e.into_inner()) = Some(text);
    }
}

/// A connection that is open, and what it has brought beyond the last piece.
type Open = (reqwest::Response, Option<bytes::Bytes>);

/// One connection: piece after piece until none is left.
async fn connection(s: Arc<Shared>, first: Option<reqwest::Response>) {
    struct Gone(Arc<Shared>);
    impl Drop for Gone {
        fn drop(&mut self) {
            self.0.alive.fetch_sub(1, Ordering::SeqCst);
        }
    }
    let _gone = Gone(s.clone());
    let mut open: Option<Open> = first.map(|r| (r, None));
    let mut end_before = open.as_ref().map(|_| 0);
    let mut tries = 0;
    let mut file = match tokio::fs::OpenOptions::new()
        .write(true)
        .open(&s.part)
        .await
    {
        Ok(f) => f,
        Err(e) => return s.say(e.to_string()),
    };
    while !s.stop.load(Ordering::Relaxed) {
        let here = end_before.take();
        let Some(i) = s.take(here) else { return };
        // The open connection stands at `here`; for any other place a new one is needed.
        if here != Some(s.map().pieces[i].at) {
            open = None;
        }
        let r = piece(&s, i, &mut open, &mut file).await;
        {
            let mut m = s.map();
            m.pieces[i].taken = false;
            if r.is_ok() {
                end_before = open.is_some().then_some(m.pieces[i].end);
                tries = 0;
                continue;
            }
        }
        open = None;
        let Err(why) = r else { continue };
        let refused = why.starts_with('#');
        s.say(why.trim_start_matches('#').to_string());
        tries += 1;
        // Too many connections for this server: this one goes, the others finish the work.
        if (refused && s.alive.load(Ordering::SeqCst) > 1) || tries > 5 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(300 * (1 << tries.min(5)))).await;
    }
}

async fn piece(
    s: &Shared,
    i: usize,
    open: &mut Option<Open>,
    file: &mut tokio::fs::File,
) -> Result<(), String> {
    let (at, version, total) = {
        let m = s.map();
        (m.pieces[i].at, m.version.clone(), m.total)
    };
    let (mut resp, mut rest) = match open.take() {
        // The connection that is open already has just come to this place.
        Some(r) => r,
        None => {
            let mut q = s.client.get(&s.url).header(RANGE, format!("bytes={at}-"));
            if let Some(v) = version {
                q = q.header(IF_RANGE, v);
            }
            let r = tokio::time::timeout(STALL, q.send())
                .await
                .map_err(|_| "The server did not answer.".to_string())?
                .map_err(|e| format!("The server did not answer: {}", crate::error::net(&e)))?;
            if r.status() != StatusCode::PARTIAL_CONTENT {
                return Err(match r.status() {
                    StatusCode::OK => "#The file on the server has changed.".into(),
                    c => format!("#Server returned HTTP {c}"),
                });
            }
            let says = r
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_string();
            if !says.starts_with(&format!("bytes {at}-"))
                || !(says.ends_with(&format!("/{total}")) || says.ends_with("/*"))
            {
                return Err("#The server sent another part than it was asked for.".into());
            }
            (r, None)
        }
    };
    file.seek(std::io::SeekFrom::Start(at))
        .await
        .map_err(|e| e.to_string())?;
    let mut at = at;
    loop {
        if s.stop.load(Ordering::Relaxed) {
            return Ok(());
        }
        let data = match rest.take() {
            Some(d) => Some(d),
            None => tokio::time::timeout(STALL, resp.chunk())
                .await
                .map_err(|_| "No data arrived for a while.".to_string())?
                .map_err(|e| format!("Transfer interrupted: {}", crate::error::net(&e)))?,
        };
        let Some(data) = data else {
            return Err("Transfer interrupted: the server hung up.".into());
        };
        // Somebody may have taken the second half of this piece in the meantime.
        let end = s.map().pieces[i].end;
        let n = (end.saturating_sub(at) as usize).min(data.len());
        file.write_all(&data[..n])
            .await
            .map_err(|e| NexusError::from(e).said())?;
        file.flush().await.map_err(|e| NexusError::from(e).said())?;
        at += n as u64;
        let finished = {
            let mut m = s.map();
            // Its end may have been moved while this was written.
            let end = m.pieces[i].end;
            m.pieces[i].at = at.min(end);
            at >= end
        };
        s.brake.pass(n as u64).await;
        if finished {
            // The stream goes on where this piece ends, perhaps with the first bytes of the next.
            *open = Some((resp, (n < data.len()).then(|| data.slice(n..))));
            return Ok(());
        }
    }
}

pub enum End {
    Complete,
    Stopped,
}

/// Runs until the file is whole, `asked_to_stop` says so, or nobody gets any further.
/// `tell` gets the bytes that are here, about seven times a second.
pub async fn fetch(
    client: reqwest::Client,
    url: &str,
    part: &Path,
    map: Map,
    first: Option<reqwest::Response>,
    brake: Arc<Brake>,
    mut asked_to_stop: impl FnMut() -> bool,
    mut tell: impl FnMut(u64),
) -> NexusResult<End> {
    let total = map.total;
    {
        let f = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(part)?;
        f.set_len(total)?;
    }
    map.keep(part)?;
    let s = Arc::new(Shared {
        client,
        url: url.to_string(),
        part: part.to_path_buf(),
        map: Mutex::new(map),
        stop: AtomicBool::new(false),
        alive: AtomicUsize::new(0),
        trouble: Mutex::new(None),
        brake,
    });
    let mut team = tokio::task::JoinSet::new();
    let add = |first: Option<reqwest::Response>, team: &mut tokio::task::JoinSet<()>| {
        s.alive.fetch_add(1, Ordering::SeqCst);
        team.spawn(connection(s.clone(), first));
    };
    add(first, &mut team);
    let begun = Instant::now();
    let mut kept = Instant::now();
    let mut count = 1;
    let mut tick = tokio::time::interval(Duration::from_millis(140));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        let nobody = tokio::select! {
            _ = tick.tick() => false,
            r = team.join_next() => r.is_none(),
        };
        let got = s.map().done();
        // They join one after the other: a server that is in trouble is not stormed.
        let refused = s.alive.load(Ordering::SeqCst) < count;
        if count < CONNECTIONS
            && !refused
            && begun.elapsed() > Duration::from_millis(90 * count as u64)
            && got < total
        {
            add(None, &mut team);
            count += 1;
        }
        tell(got.min(total));
        let whole = got >= total;
        let stop = !whole && asked_to_stop();
        if whole || stop || nobody {
            s.stop.store(true, Ordering::Relaxed);
            while team.join_next().await.is_some() {}
            if whole {
                let _ = std::fs::remove_file(map_path(part));
                tell(total);
                return Ok(End::Complete);
            }
            s.map().keep(part)?;
            if stop {
                return Ok(End::Stopped);
            }
            let why = s.trouble.lock().unwrap_or_else(|e| e.into_inner()).take();
            return Err(NexusError::Network(format!(
                "{} Resume continues from here.",
                why.unwrap_or_else(|| "The transfer stopped.".into())
            )));
        }
        if kept.elapsed() > Duration::from_secs(2) {
            kept = Instant::now();
            // First the data, then the note that says it is there.
            let now = s.map().clone();
            let p = part.to_path_buf();
            let _ = tokio::task::spawn_blocking(move || {
                std::fs::File::open(&p)
                    .and_then(|f| f.sync_data())
                    .and_then(|_| now.keep(&p))
            })
            .await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_map_covers_the_file_and_nothing_else() {
        for total in [WORTH_IT, WORTH_IT + 1, 700_000_001, 9_999_999_999] {
            let m = Map::new(total, None);
            assert_eq!(m.pieces[0].start, 0);
            assert_eq!(m.pieces.last().unwrap().end, total);
            assert!(m.pieces.windows(2).all(|w| w[0].end == w[1].start));
            assert_eq!(m.done(), 0);
        }
    }
}
