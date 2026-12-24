use super::*;
use axum::{Router, body::Body, extract::Query, response::IntoResponse, routing::{get, post}};
use std::collections::HashMap;

/// The clock of Windows wakes who sleeps up to 16 ms late: what was not let through meanwhile is made up for, or the line would be a slower one.
const LATE: Duration = Duration::from_millis(40);
/// A line that lets through so many bytes in a second, however many share it.
#[derive(Clone)]
struct Pipe(Arc<tokio::sync::Mutex<Instant>>, f64);
impl Pipe {
    fn of(mbps: f64) -> Self { Self(Arc::new(tokio::sync::Mutex::new(Instant::now())), mbps * 1e6 / 8.0) }
    async fn pass(&self, n: usize) {
        let until = { let mut free = self.0.lock().await; *free = (*free).max(Instant::now() - LATE) + Duration::from_secs_f64(n as f64 / self.1); *free };
        tokio::time::sleep_until(until.into()).await;
    }
}
async fn line(down: f64, up: f64, away: u64) -> String {
    let (d, u) = (Pipe::of(down), Pipe::of(up));
    let app = Router::new()
        .route("/__down", get(move |Query(q): Query<HashMap<String, u64>>| async move {
            let n = q["bytes"];
            if n == 0 { tokio::time::sleep(Duration::from_millis(away)).await; return ([("server-timing", "cfRequestDuration;dur=4.0"), ("cf-ray", "9f1a2b3c4d5e6f70-MXP")], "").into_response(); }
            Body::from_stream(futures_util::stream::unfold((0u64, d), move |(at, d)| async move { if at >= n { return None; } let k = 16_384.min(n - at) as usize; d.pass(k).await; Some((Ok::<_, std::io::Error>(vec![7u8; k]), (at + k as u64, d))) })).into_response()
        }))
        .route("/__up", post(move |b: Body| async move { let mut s = b.into_data_stream(); while let Some(Ok(c)) = s.next().await { u.pass(c.len()).await; } "ok" }));
    // Small buffers: a computer talking to itself would take megabytes at once, and call that speed.
    let s = tokio::net::TcpSocket::new_v4().unwrap();
    s.set_recv_buffer_size(32 * 1024).unwrap();
    s.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let l = s.listen(64).unwrap();
    let at = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    at
}
fn desk(base: String) -> (NetSpeed, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let mut n = NetSpeed::new(Database::open(&d.path().join("t.db")).unwrap()).unwrap();
    n.base = Some(base);
    (n, d)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_line_is_measured_as_fast_as_it_is() {
    let (n, _d) = desk(line(80.0, 24.0, 22).await);
    let quick = Plan { pings: 6, lanes: 4, piece: 2 * MB, most: 100 * MB, time: Duration::from_millis(2600), warm: Duration::from_millis(900) };
    let r = n.whole([quick, quick], false).await.unwrap();
    println!("{r:?}");
    assert!((r.down - 80.0).abs() < 12.0, "down {}", r.down);
    assert!((r.up - 24.0).abs() < 6.0, "up {}", r.up);
    // Twenty-two on the way, less the four the server says it thought about it.
    assert!((16.0..34.0).contains(&r.ping), "ping {}", r.ping);
    assert!(r.busy.is_some_and(|b| b >= 16.0) && r.jitter < 12.0 && r.place == "MXP" && r.bytes > 20 * MB);
    assert!(r.down_curve.len() > 10 && r.down_curve.len() <= 40 && r.up_curve.len() <= 40);
    let l = n.now();
    assert!(l.down.len() > 15 && l.up.len() > 15 && l.down.iter().chain(&l.up).all(|v| *v < 400.0), "{l:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn it_stops_keeps_its_runs_and_says_what_is_wrong() {
    let (n, _d) = desk(line(400.0, 400.0, 1).await);
    n.start(true).unwrap();
    assert!(n.start(true).unwrap().running, "one at a time");
    for _ in 0..200 { if !n.now().running { break; } tokio::time::sleep(Duration::from_millis(100)).await; }
    let run = n.now().run.expect("a result");
    // The light one keeps its promise of twenty megabytes, but for what was on its way when it ended.
    assert!(run.light && run.bytes <= 21 * MB && run.down > 40.0 && run.up > 40.0, "{run:?}");
    assert_eq!(n.runs().unwrap(), vec![run.clone()]);
    n.start(false).unwrap();
    tokio::time::sleep(Duration::from_millis(700)).await;
    n.rpc("netspeed_stop", &json!({})).unwrap();
    for _ in 0..60 { if !n.now().running { break; } tokio::time::sleep(Duration::from_millis(50)).await; }
    let s = n.now();
    assert!(!s.running && s.run.is_none() && s.error.is_none() && n.runs().unwrap().len() == 1, "{s:?}");
    n.rpc("netspeed_forget", &json!({ "id": run.id })).unwrap();
    assert!(n.runs().unwrap().is_empty());
    let (off, _e) = desk("http://127.0.0.1:9".into());
    off.start(false).unwrap();
    for _ in 0..100 { if !off.now().running { break; } tokio::time::sleep(Duration::from_millis(100)).await; }
    assert!(off.now().error.is_some_and(|e| e.starts_with("The test could not go on:")));
}

#[test]
fn only_the_steady_part_counts() {
    // Slow for a second, then ten megabytes a second.
    let marks: Vec<(f64, u64)> = (0..=40).map(|i| { let t = f64::from(i) / 10.0; (t, if t <= 1.0 { (t * 1e6) as u64 } else { 1_000_000 + ((t - 1.0) * 1e7) as u64 }) }).collect();
    assert!((average(&marks, 1.0) - 80.0).abs() < 0.5);
    assert!((average(&marks[..12], 5.0) - 22.4).abs() < 0.5, "a short one keeps its second half: {}", average(&marks[..12], 5.0));
    assert_eq!((average(&[], 1.0), average(&[(0.0, 0)], 1.0)), (0.0, 0.0));
    // The last look came just after the one before: that is no time to measure in.
    assert!((average(&[(0.0, 0), (0.1, 5_000_000), (0.2, 10_000_000), (0.225, 11_250_000)], 0.5) - 400.0).abs() < 0.5);
    let mut h = header::HeaderMap::new();
    h.insert("server-timing", "cfL4;desc=\"?\", cfRequestDuration;dur=12.99, x;dur=9".parse().unwrap());
    assert_eq!(thought(&h), 12.99);
    h.insert("cf-ray", "abc-Mxp".parse().unwrap());
    assert_eq!(place(&h), None);
}
