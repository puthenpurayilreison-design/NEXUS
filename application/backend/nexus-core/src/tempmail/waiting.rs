//! Somebody waits for a mail: the engine looks by itself, whatever page or program is in front.
//!
//! An address is made here and used on a site, so nobody looks at Temp Mail at just the moment when the mail arrives. Every
//! address that was made, copied or opened in the last half hour is looked at: often at first, then less, and after half an hour
//! without news not at all. A look of the page counts too: the service is never asked twice for the same.
use super::TempMailEngine;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const LIVES: Duration = Duration::from_secs(30 * 60);
const fn s(n: u64) -> Duration {
    Duration::from_secs(n)
}

#[derive(Debug, Clone, Copy)]
struct Seat {
    since: Instant,
    looked: Option<Instant>,
    fails: u32,
    busy: bool,
}
#[derive(Clone, Default)]
pub struct Watch {
    seats: Arc<Mutex<HashMap<String, Seat>>>,
    wake: Arc<tokio::sync::Notify>,
}

/// How long until the next look at an address that somebody has been waiting at for `age`.
fn pause(age: Duration, pushed: bool, fails: u32) -> Duration {
    let n = if pushed { s(25) } else if age < s(180) { s(5) } else if age < s(600) { s(10) } else { s(30) };
    (n * 2u32.pow(fails.min(4))).min(s(90))
}

impl Watch {
    fn with<T>(&self, f: impl FnOnce(&mut HashMap<String, Seat>) -> T) -> T {
        f(&mut self.seats.lock().unwrap_or_else(|p| p.into_inner()))
    }
    /// Somebody waits at this address from now on.
    pub fn sit(&self, id: &str) {
        self.with(|m| {
            let e = m.entry(id.to_string()).or_insert(Seat { since: Instant::now(), looked: None, fails: 0, busy: false });
            (e.since, e.fails) = (Instant::now(), 0);
        });
        self.wake.notify_one();
    }
    pub fn leave(&self, id: &str) {
        self.with(|m| m.remove(id));
    }
    pub fn looked(&self, id: &str, well: bool) {
        self.with(|m| {
            if let Some(e) = m.get_mut(id) {
                *e = Seat { looked: Some(Instant::now()), fails: if well { 0 } else { e.fails + 1 }, busy: false, ..*e };
            }
        });
    }
    /// How many addresses are looked at now.
    pub fn count(&self) -> usize {
        self.with(|m| m.values().filter(|e| e.since.elapsed() < LIVES).count())
    }
    /// Who is due, and how long the others can wait. Nobody left: nothing.
    fn due(&self, now: Instant, pushed: Option<&str>) -> (Vec<String>, Option<Duration>) {
        self.with(|m| {
            m.retain(|_, e| now.duration_since(e.since) < LIVES);
            let (mut due, mut wait) = (Vec::new(), None::<Duration>);
            for (id, e) in m.iter_mut().filter(|(_, e)| !e.busy) {
                let every = pause(now.duration_since(e.since), pushed == Some(id), e.fails);
                let left = e.looked.map_or(Duration::ZERO, |t| every.saturating_sub(now.duration_since(t)));
                if left.is_zero() {
                    e.busy = true;
                    due.push(id.clone());
                } else {
                    wait = Some(wait.map_or(left, |w| w.min(left)));
                }
            }
            // While one is being asked its answer says when to go on; until then a second is soon enough.
            (due, if m.is_empty() { None } else { Some(wait.unwrap_or(s(1)).max(Duration::from_millis(250))) })
        })
    }
}

impl TempMailEngine {
    pub(super) fn spawn_watch(&self) {
        let me = self.clone();
        // One that was made just before NEXUS was closed is still waited for.
        if let Ok(all) = self.list_mailboxes() {
            let young = chrono::Utc::now() - chrono::TimeDelta::minutes(30);
            for m in all.iter().filter(|m| m.status != "expired" && chrono::DateTime::parse_from_rfc3339(&m.created_at).is_ok_and(|t| t > young)) {
                self.watch.sit(&m.id);
            }
        }
        tokio::spawn(async move {
            loop {
                let pushed = me.pushed_mailbox();
                let (due, wait) = me.watch.due(Instant::now(), pushed.as_deref());
                for id in due {
                    let me = me.clone();
                    tokio::spawn(async move {
                        if crate::online::state().line == crate::online::Line::No {
                            // Nobody is asked while nothing leads out; it is not the fault of the service.
                            me.watch.looked(&id, true);
                        } else if let Err(crate::error::NexusError::Auth(_) | crate::error::NexusError::NotFound(_)) = me.sync_mailbox(&id).await {
                            me.watch.leave(&id);
                        }
                    });
                }
                match wait {
                    Some(w) => tokio::select! { () = tokio::time::sleep(w) => {}, () = me.watch.wake.notified() => {} },
                    None => me.watch.wake.notified().await,
                }
            }
        });
    }
    /// The address whose service calls by itself when something arrives.
    fn pushed_mailbox(&self) -> Option<String> {
        self.realtime_worker.lock().unwrap_or_else(|p| p.into_inner()).as_ref().map(|h| h.mailbox_id.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn often_at_first_then_less_and_then_not_at_all() {
        let w = Watch::default();
        w.sit("a");
        let t = Instant::now();
        assert_eq!(w.due(t, None).0, ["a"]);
        assert!(w.due(t, None).0.is_empty(), "nobody is asked twice at once");
        w.looked("a", true);
        let (due, wait) = w.due(Instant::now(), None);
        assert!(due.is_empty() && wait.unwrap() > s(4) && wait.unwrap() <= s(5));
        assert_eq!(w.due(t + s(6), None).0, ["a"]);
        w.looked("a", true);
        // After four minutes ten seconds pass, after twenty half a minute, after half an hour nobody waits any more.
        assert!(w.due(t + s(9), None).0.is_empty() == (pause(s(9), false, 0) > s(9)));
        assert_eq!((pause(s(240), false, 0), pause(s(1200), false, 0), pause(s(10), true, 0)), (s(10), s(30), s(25)));
        assert_eq!(w.count(), 1);
        assert_eq!(w.due(t + s(1801), None), (vec![], None));
        assert_eq!(w.count(), 0);
    }

    #[test]
    fn a_service_that_does_not_answer_is_asked_less() {
        assert_eq!((0..7).map(|n| pause(s(1), false, n).as_secs()).collect::<Vec<_>>(), [5, 10, 20, 40, 80, 80, 80]);
        let w = Watch::default();
        w.sit("a");
        w.due(Instant::now(), None);
        w.looked("a", false);
        w.looked("a", false);
        assert!(w.due(Instant::now(), None).1.unwrap() > s(18));
        // Somebody copies the address again: at once.
        w.sit("a");
        assert!(w.due(Instant::now() + s(5), None).0 == ["a"]);
        w.leave("a");
        assert_eq!(w.due(Instant::now(), None).1, None);
    }
}
