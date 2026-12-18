//! User-controlled yt-dlp chapter marking or removal, restricted to YouTube video jobs.
use crate::{
    db::Database,
    error::{NexusError, NexusResult},
};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    Off,
    Mark,
    Remove,
}
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Choice {
    pub mode: Mode,
    pub categories: Vec<String>,
}
impl Default for Choice {
    fn default() -> Self {
        Self {
            mode: Mode::Mark,
            categories: ["sponsor", "selfpromo", "interaction"]
                .map(String::from)
                .into(),
        }
    }
}
impl Choice {
    pub(crate) fn get(db: &Database) -> NexusResult<Self> {
        let raw: Option<String> = db.with_conn(|c| {
            Ok(c.query_row(
                "SELECT value_json FROM settings WHERE key='media_sponsorblock'",
                [],
                |r| r.get(0),
            )
            .optional()?)
        })?;
        match raw {
            Some(s) => Ok(serde_json::from_str(&s)?),
            None => Ok(Self::default()),
        }
    }
    pub(crate) fn save(&self, db: &Database, ffmpeg: bool) -> NexusResult<()> {
        if self.mode == Mode::Remove && !ffmpeg {
            return Err(NexusError::Validation(
                "Install FFmpeg to remove segments.".into(),
            ));
        }
        if self.categories.is_empty()
            || self.categories.len() > 5
            || self.categories.iter().any(|c| {
                !matches!(
                    c.as_str(),
                    "sponsor" | "selfpromo" | "interaction" | "intro" | "outro"
                )
            })
        {
            return Err(NexusError::Validation(
                "Choose at least one supported category.".into(),
            ));
        }
        let raw = serde_json::to_string(self)?;
        db.with_conn(|c|{c.execute("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES('media_sponsorblock',?1,?2)",params![raw,chrono::Utc::now().to_rfc3339()])?;Ok(())})
    }
    // yt-dlp README, SponsorBlock Options. No user-controlled command switches.
    pub(crate) fn args(&self, platform: &str, audio: bool, ffmpeg: bool) -> Vec<String> {
        if !platform.eq_ignore_ascii_case("youtube") || audio || self.mode == Mode::Off || !ffmpeg {
            return vec![];
        }
        let mut args = vec![
            if self.mode == Mode::Remove {
                "--sponsorblock-remove"
            } else {
                "--sponsorblock-mark"
            }
            .into(),
            self.categories.join(","),
            "--embed-chapters".into(),
        ];
        if self.mode == Mode::Remove {
            args.extend(
                [
                    "--print",
                    "before_dl:NEXUS_SB_ORIGINAL:%(duration)j",
                    "--print",
                    "after_move:NEXUS_SB_CHAPTERS:%(sponsorblock_chapters)j",
                    "--print",
                    "after_move:NEXUS_SB_FINAL:%(duration)j",
                ]
                .map(String::from),
            );
        }
        args
    }
    pub(crate) fn summary(
        &self,
        chapters: Option<&Value>,
        original: Option<f64>,
        finished: Option<f64>,
    ) -> Option<String> {
        if self.mode != Mode::Remove {
            return None;
        }
        let mut ranges: Vec<(f64, f64)> = chapters?
            .as_array()?
            .iter()
            .filter_map(|c| {
                if !self
                    .categories
                    .iter()
                    .any(|x| Some(x.as_str()) == c["category"].as_str())
                {
                    return None;
                }
                let a = c["start_time"].as_f64()?;
                let b = c["end_time"].as_f64()?;
                (a >= 0.0 && b > a).then_some((a, b))
            })
            .collect();
        let count = ranges.len();
        if count == 0 {
            return None;
        }
        ranges.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut end = 0f64;
        let mut sum = 0f64;
        for (a, b) in ranges {
            sum += (b - a.max(end)).max(0.);
            end = end.max(b);
        }
        // Only say "removed" if the output duration independently agrees with
        // the union of the selected intervals; overlapping segments count once in time.
        let delta = original? - finished?;
        if delta <= 0. || (delta - sum).abs() > 1.0 {
            return None;
        }
        let seconds = delta.round() as u64;
        Some(format!(
            "{count} segment{} removed · {}:{:02} saved",
            if count == 1 { "" } else { "s" },
            seconds / 60,
            seconds % 60
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn choices_are_persisted_and_scoped_to_video() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("m.db")).unwrap();
        let mut c = Choice::get(&db).unwrap();
        assert_eq!(c.args("YouTube", false, true)[0], "--sponsorblock-mark");
        c.mode = Mode::Remove;
        assert!(c.save(&db, false).is_err());
        c.save(&db, true).unwrap();
        assert_eq!(
            Choice::get(&db).unwrap().args("YouTube", false, true)[0],
            "--sponsorblock-remove"
        );
        for (p, a, f) in [
            ("YouTube", true, true),
            ("Facebook", false, true),
            ("YouTube", false, false),
        ] {
            assert!(c.args(p, a, f).is_empty());
        }
        c.mode = Mode::Off;
        assert!(c.args("youtube", false, true).is_empty());
    }
    #[test]
    fn only_reports_confirmed_cuts() {
        let c = Choice {
            mode: Mode::Remove,
            ..Default::default()
        };
        let v = json!([{"category":"sponsor","start_time":0,"end_time":100},{"category":"interaction","start_time":95,"end_time":102},{"category":"intro","start_time":200,"end_time":240}]);
        assert_eq!(
            c.summary(Some(&v), Some(302.), Some(200.)).as_deref(),
            Some("2 segments removed · 1:42 saved")
        );
        assert!(c.summary(Some(&v), Some(302.), Some(302.)).is_none());
        assert!(c.summary(None, None, None).is_none());
    }
}
