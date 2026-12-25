//! r43 - everything NEXUS is working on right now, in one list.
//!
//! The Home page and the activity indicator used to know about the Download
//! Manager only: a video being saved, a conversion or a compression was
//! invisible unless its own page was open.

use crate::NexusEngine;
use crate::error::NexusResult;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize)]
pub struct ActivityItem {
    pub id: String,
    /// media | downloads | converter | compressor | cleaner
    pub module: &'static str,
    pub title: String,
    /// running | waiting | paused
    pub status: &'static str,
    pub phase: Option<String>,
    /// `None` when nothing measures this step. It is never estimated.
    pub progress_pct: Option<f64>,
    pub speed_bps: Option<f64>,
    pub eta_secs: Option<u64>,
    pub cover_path: Option<String>,
    pub thumbnail_url: Option<String>,
    pub started_at: String,
    pub can_cancel: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SettledItem {
    pub id: String,
    pub module: &'static str,
    pub title: String,
    /// completed | failed | cancelled | removed
    pub status: String,
    pub error: Option<String>,
}

/// All the work of this moment in one figure, for the button in the taskbar.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Overall {
    Nothing,
    /// Something runs and nothing measures it.
    Going,
    /// Percent, of what is measured.
    Share(f64),
    Paused(f64),
}

pub fn overall(items: &[ActivityItem]) -> Overall {
    let mean = |status: &str| {
        let of: Vec<_> = items.iter().filter(|i| i.status == status).collect();
        let known: Vec<f64> = of.iter().filter_map(|i| i.progress_pct).collect();
        let share = (!known.is_empty()).then(|| known.iter().sum::<f64>() / known.len() as f64);
        (!of.is_empty(), share)
    };
    match (mean("running"), mean("paused")) {
        ((true, Some(p)), _) => Overall::Share(p),
        ((true, None), _) => Overall::Going,
        (_, (true, p)) => Overall::Paused(p.unwrap_or(100.0)),
        _ if items.iter().any(|i| i.status == "waiting") => Overall::Going,
        _ => Overall::Nothing,
    }
}

impl NexusEngine {
    /// A file is on its way to a link: closing NEXUS now would cut it off.
    pub fn is_sending(&self) -> bool {
        self.transfers.has_live_jobs()
    }

    pub fn activity(&self) -> NexusResult<Vec<ActivityItem>> {
        let mut out = Vec::new();

        if self.transfers.has_live_jobs() {
            for r in self
                .transfers
                .list()?
                .into_iter()
                .filter(|r| r.status == "uploading")
            {
                out.push(ActivityItem {
                    id: r.id,
                    module: "transfers",
                    title: r.name,
                    status: if r.phase == Some("line") { "waiting" } else { "running" },
                    phase: r.phase.map(str::to_string),
                    progress_pct: (r.total > 0).then(|| 100.0 * r.sent.min(r.total) as f64 / r.total as f64),
                    speed_bps: r.speed_bps,
                    eta_secs: r.speed_bps.filter(|v| *v > 0.).map(|v| (r.total.saturating_sub(r.sent) as f64 / v).ceil() as u64),
                    started_at: r.created_at,
                    can_cancel: true,
                    ..Default::default()
                });
            }
        }
        for (id, title, progress_pct) in self.nearby.moving() {
            out.push(ActivityItem { id, module: "transfers", title, status: "running", phase: Some("arriving".into()), progress_pct, ..Default::default() });
        }
        for e in self.media.active_entries()? {
            let waiting = e.status == "queued";
            let phase = e.phase.clone().unwrap_or_default();
            let measured =
                (matches!(phase.as_str(), "downloading" | "paused") && e.total_bytes.is_some()) || (phase == "smoothing" && e.progress_pct > 0.0);
            out.push(ActivityItem {
                id: e.id,
                module: "media",
                title: e.title,
                status: match (waiting, phase.as_str()) {
                    (true, _) => "waiting",
                    (_, "paused") => "paused",
                    _ => "running",
                },
                phase: Some(phase).filter(|p| !p.is_empty()),
                progress_pct: measured.then_some(e.progress_pct),
                speed_bps: e.speed_bps,
                eta_secs: e.eta_secs,
                cover_path: e.cover_path,
                thumbnail_url: e.thumbnail_url,
                started_at: e.created_at,
                can_cancel: true,
            });
        }

        for r in self.recorder.running() {
            let now = chrono::Utc::now();
            let span = r.ends_at.map(|e| (now - r.starts_at, e - r.starts_at, e - now));
            out.push(ActivityItem {
                id: r.id,
                module: "live",
                title: r.title.map_or(r.channel.clone(), |t| format!("{}: {t}", r.channel)),
                status: "running",
                phase: Some(if r.state == crate::live_record::State::Joining { "finalizing" } else { "recording" }.into()),
                progress_pct: span.filter(|_| r.state == crate::live_record::State::Recording).map(|(gone, all, _)| (gone.num_seconds() as f64 / all.num_seconds().max(1) as f64 * 100.0).clamp(0.0, 100.0)),
                eta_secs: span.map(|(_, _, left)| left.num_seconds().max(0) as u64),
                started_at: r.starts_at.to_rfc3339(),
                can_cancel: true,
                ..Default::default()
            });
        }

        for (id, title, share, since) in self.study.making() {
            out.push(ActivityItem {
                id,
                module: "ai",
                title,
                status: "running",
                phase: Some("asking".into()),
                progress_pct: Some(share * 100.0),
                started_at: since,
                can_cancel: true,
                ..Default::default()
            });
        }

        // Steps that belong to a media job are already part of its row.
        let owned = self.media.owned_job_ids();

        for d in self.downloader.overview()?.items {
            let status = match d.status.as_str() {
                "downloading" => "running",
                "queued" => "waiting",
                // The line broke: it goes on by itself.
                "scheduled" if d.waiting => "waiting",
                // A paused download is the user's decision, not work in progress.
                _ => continue,
            };
            if owned.contains(&d.id) {
                continue;
            }
            let total = d.total_bytes.filter(|t| *t > 0);
            out.push(ActivityItem {
                id: d.id,
                module: "downloads",
                title: d.filename,
                status,
                phase: Some(
                    if status == "running" {
                        "downloading"
                    } else if d.waiting {
                        "line"
                    } else {
                        "waiting"
                    }
                    .into(),
                ),
                progress_pct: total
                    .map(|t| (d.downloaded_bytes as f64 / t as f64 * 100.0).clamp(0.0, 99.9)),
                speed_bps: Some(d.speed_bps as f64).filter(|s| *s > 0.0),
                eta_secs: d.eta_secs.filter(|s| *s > 0),
                started_at: d.created_at,
                can_cancel: true,
                ..Default::default()
            });
        }

        for j in self.converter.list_jobs()? {
            let status = match j.status.as_str() {
                "converting" => "running",
                "queued" => "waiting",
                _ => continue,
            };
            if owned.contains(&j.id) {
                continue;
            }
            out.push(ActivityItem {
                id: j.id,
                module: "converter",
                title: format!("{} to {}", j.source_name, j.target_format.to_uppercase()),
                status,
                phase: Some(
                    if status == "running" {
                        "converting"
                    } else {
                        "waiting"
                    }
                    .into(),
                ),
                progress_pct: Some(j.progress_pct).filter(|p| status == "running" && *p > 0.0),
                started_at: j.created_at,
                can_cancel: true,
                ..Default::default()
            });
        }

        for j in self.compressor.list_jobs()? {
            let status = match j.status.as_str() {
                "compressing" => "running",
                "queued" => "waiting",
                _ => continue,
            };
            out.push(ActivityItem {
                id: j.id,
                module: "compressor",
                title: j.source_name,
                status,
                phase: Some(
                    if status == "running" {
                        "compressing"
                    } else {
                        "waiting"
                    }
                    .into(),
                ),
                progress_pct: Some(j.progress_pct).filter(|p| status == "running" && *p > 0.0),
                started_at: j.created_at,
                can_cancel: true,
                ..Default::default()
            });
        }

        let scan = self.cleaner.scan_progress();
        if scan.scanning {
            out.push(ActivityItem {
                id: "cleaner-scan".into(),
                module: "cleaner",
                title: "Storage scan".into(),
                status: "running",
                phase: Some("scanning".into()),
                ..Default::default()
            });
        }
        let clean = self.cleaner.execute_progress();
        if clean.running {
            out.push(ActivityItem {
                id: "cleaner-run".into(),
                module: "cleaner",
                title: "Cleanup".into(),
                status: "running",
                phase: Some("cleaning".into()),
                progress_pct: (clean.total_items > 0).then_some(clean.percent as f64),
                ..Default::default()
            });
        }
        Ok(out)
    }

    /// How the jobs a client was following have ended. Rows that are still
    /// running are left out.
    pub fn settled(&self, ids: &[String]) -> NexusResult<Vec<SettledItem>> {
        const SOURCES: [(&str, &str); 7] = [
            (
                "live",
                "SELECT COALESCE(json_extract(data_json, '$.title'), json_extract(data_json, '$.channel')), CASE json_extract(data_json, '$.state') WHEN 'done' THEN 'completed' ELSE json_extract(data_json, '$.state') END, json_extract(data_json, '$.note') FROM live_recordings WHERE id = ?1",
            ),
            (
                "ai",
                "SELECT title, CASE state WHEN 'ready' THEN 'completed' WHEN 'stopped' THEN CASE WHEN said IS NULL THEN 'cancelled' ELSE 'failed' END ELSE state END, said FROM study_sets WHERE id = ?1",
            ),
            (
                "transfers",
                "SELECT name, CASE status WHEN 'ready' THEN 'completed' ELSE status END, error FROM transfers WHERE id=?1",
            ),
            (
                "media",
                "SELECT title, status, error_msg FROM media_history WHERE id = ?1",
            ),
            (
                "downloads",
                "SELECT filename, status, error_msg FROM downloads WHERE id = ?1",
            ),
            (
                "converter",
                "SELECT source_name, status, error_msg FROM conversions WHERE id = ?1",
            ),
            (
                "compressor",
                "SELECT source_name, status, error_msg FROM compression_jobs WHERE id = ?1",
            ),
        ];
        self.db.with_conn(|c| {
            let mut out = Vec::new();
            for id in ids.iter().take(64) {
                let mut found = false;
                for (module, sql) in SOURCES {
                    let row: Option<(String, String, Option<String>)> = c
                        .prepare_cached(sql)?
                        .query_row(params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                        .optional()?;
                    let Some((title, status, error)) = row else {
                        continue;
                    };
                    found = true;
                    if matches!(status.as_str(), "completed" | "failed" | "cancelled") {
                        out.push(SettledItem {
                            id: id.clone(),
                            module,
                            title,
                            status,
                            error,
                        });
                    }
                    break;
                }
                if !found {
                    out.push(SettledItem {
                        id: id.clone(),
                        module: "media",
                        title: String::new(),
                        status: "removed".into(),
                        error: None,
                    });
                }
            }
            Ok(out)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_figure_for_all_the_work() {
        let one = |status, pct| ActivityItem {
            status,
            progress_pct: pct,
            ..Default::default()
        };
        assert_eq!(overall(&[]), Overall::Nothing);
        assert_eq!(overall(&[one("running", None)]), Overall::Going);
        assert_eq!(overall(&[one("waiting", None)]), Overall::Going);
        // The mean of what is measured; what waits is not counted as zero, or the bar would jump back.
        assert_eq!(
            overall(&[
                one("running", Some(20.0)),
                one("running", Some(60.0)),
                one("running", None),
                one("waiting", None)
            ]),
            Overall::Share(40.0)
        );
        assert_eq!(overall(&[one("paused", Some(35.0))]), Overall::Paused(35.0));
        assert_eq!(
            overall(&[one("paused", Some(35.0)), one("running", Some(5.0))]),
            Overall::Share(5.0)
        );
    }

    #[tokio::test]
    async fn activity_lists_running_work_once_and_reports_how_it_ended() {
        let dir = tempfile::tempdir().unwrap();
        let eng = NexusEngine::init_at(dir.path(), false).unwrap();
        assert!(eng.activity().unwrap().is_empty());
        eng.db
            .with_conn(|c| {
                c.execute_batch(
                    "INSERT INTO downloads (id, url, filename, destination_dir, final_path, category, total_bytes, downloaded_bytes, status, speed_bps, eta_secs, resumable, created_at)
                       VALUES ('d1','http://x/a','a.zip','/tmp','/tmp/a.zip','Archives',200,50,'downloading',10,15,0,'2026-01-01T00:00:00Z'),
                              ('d2','http://x/b','b.zip','/tmp','/tmp/b.zip','Archives',NULL,50,'downloading',10,NULL,0,'2026-01-01T00:00:01Z'),
                              ('d3','http://x/c','c.zip','/tmp','/tmp/c.zip','Archives',10,10,'completed',0,0,0,'2026-01-01T00:00:02Z');",
                )?;
                Ok(())
            })
            .unwrap();
        let a = eng.activity().unwrap();
        assert_eq!(a.len(), 2);
        let first = a.iter().find(|i| i.id == "d1").unwrap();
        assert_eq!(first.progress_pct, Some(25.0));
        let unknown = a.iter().find(|i| i.id == "d2").unwrap();
        assert_eq!(
            unknown.progress_pct, None,
            "an unknown length has no percentage"
        );

        let s = eng
            .settled(&["d1".into(), "d3".into(), "gone".into()])
            .unwrap();
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].status, "completed");
        assert_eq!(s[1].status, "removed");
    }
}
