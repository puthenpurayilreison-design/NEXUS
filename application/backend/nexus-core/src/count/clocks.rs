//! How far a clock is from UTC, with what countries decided after the time zones of chrono-tz were printed (IANA 2025b): taken from
//! IANA 2026f. When chrono-tz brings newer ones, the last test here fails and says that this file can go.

use chrono::{DateTime, LocalResult, NaiveDateTime, TimeZone};
use chrono_tz::{OffsetComponents, Tz};

/// From this second of 1970 up to that one the clocks of these places are so many seconds from UTC, under this name.
const SINCE: &[(&[&str], i64, i64, i32, &str)] = &[
    // Morocco stays with UTC since 20 September 2026.
    (&["Africa/Casablanca", "Africa/El_Aaiun"], 1_789_866_000, i64::MAX, 0, "+00"),
    // The west and the middle of Canada keep the hour of summer since 1 November 2026.
    (&["America/Vancouver", "Canada/Pacific"], 1_793_523_600, i64::MAX, -25_200, "MST"),
    (&["America/Edmonton", "America/Inuvik", "America/Yellowknife", "Canada/Mountain"], 1_793_520_000, i64::MAX, -21_600, "CST"),
    (&["America/Winnipeg", "America/Rainy_River", "Canada/Central"], 1_793_516_400, i64::MAX, -18_000, "EST"),
    // Cuba did not go back for the winter of 2026.
    (&["America/Havana", "Cuba"], 1_793_509_200, 1_805_000_400, -14_400, "CDT"),
];
/// Moldova moves its clocks in the same second as the rest of Europe since 2022: like its neighbour.
const LIKE_BUCHAREST: &[&str] = &["Europe/Chisinau", "Europe/Tiraspol"];
const FROM_2022: i64 = 1_640_995_200;

pub struct Clock {
    pub secs: i64,
    pub summer: bool,
    pub name: String,
}

fn changed(z: Tz) -> bool {
    SINCE.iter().any(|s| s.0.contains(&z.name())) || LIKE_BUCHAREST.contains(&z.name())
}

/// The clock there at one second since 1970.
pub fn at(z: Tz, t: i64) -> Clock {
    if let Some(s) = SINCE.iter().find(|s| s.0.contains(&z.name()) && (s.1..s.2).contains(&t)) {
        return Clock { secs: i64::from(s.3), summer: false, name: s.4.into() };
    }
    let z = if t >= FROM_2022 && LIKE_BUCHAREST.contains(&z.name()) { chrono_tz::Europe::Bucharest } else { z };
    let o = z.offset_from_utc_datetime(&DateTime::from_timestamp(t, 0).unwrap_or_default().naive_utc());
    Clock { secs: (o.base_utc_offset() + o.dst_offset()).num_seconds(), summer: !o.dst_offset().is_zero(), name: o.to_string() }
}

/// The second when the clock there shows this. Of an hour that comes twice the first; nothing for an hour that is skipped.
pub fn shows(z: Tz, local: &NaiveDateTime) -> Option<i64> {
    if !changed(z) {
        return match z.from_local_datetime(local) {
            LocalResult::Single(x) | LocalResult::Ambiguous(x, _) => Some(x.timestamp()),
            LocalResult::None => None,
        };
    }
    let l = local.and_utc().timestamp();
    // The clock of the day before and of the day after: between them there is one change at most.
    let mut may: Vec<i64> = [l - 93_600, l + 93_600].iter().map(|t| l - at(z, *t).secs).filter(|t| l - at(z, *t).secs == *t).collect();
    may.sort_unstable();
    may.first().copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn there(zone: &str, local: &str) -> Option<String> {
        let z: Tz = zone.parse().unwrap();
        shows(z, &NaiveDateTime::parse_from_str(local, "%Y-%m-%d %H:%M").unwrap()).map(|t| DateTime::from_timestamp(t, 0).unwrap().format("%Y-%m-%d %H:%M").to_string())
    }

    /// Every line was reckoned by Python with tzdata 2026f.
    #[test]
    fn what_was_decided_since() {
        for (zone, local, utc) in [
            ("Africa/Casablanca", "2026-07-01 12:00", Some("2026-07-01 11:00")),
            ("Africa/Casablanca", "2026-09-20 01:30", Some("2026-09-20 00:30")), // comes twice: the first
            ("Africa/Casablanca", "2026-12-25 12:00", Some("2026-12-25 12:00")),
            ("Africa/Casablanca", "2031-07-01 12:00", Some("2031-07-01 12:00")),
            ("America/Vancouver", "2026-07-01 12:00", Some("2026-07-01 19:00")),
            ("America/Vancouver", "2026-12-25 12:00", Some("2026-12-25 19:00")),
            ("America/Vancouver", "2027-03-14 02:30", Some("2027-03-14 09:30")), // no hour is skipped any more
            ("America/Edmonton", "2027-01-10 08:00", Some("2027-01-10 14:00")),
            ("America/Winnipeg", "2027-01-10 08:00", Some("2027-01-10 13:00")),
            ("America/Havana", "2026-12-25 12:00", Some("2026-12-25 16:00")),
            ("America/Havana", "2027-12-25 12:00", Some("2027-12-25 17:00")),
            ("Europe/Chisinau", "2027-03-28 02:30", Some("2027-03-28 00:30")),
            ("Europe/Chisinau", "2027-03-28 03:30", None),
            ("Europe/Chisinau", "2027-07-01 12:00", Some("2027-07-01 09:00")),
            // Places where nothing changed go the old way.
            ("Europe/Rome", "2027-03-28 02:30", None),
            ("Europe/Rome", "2027-10-31 02:30", Some("2027-10-31 00:30")),
            ("America/Toronto", "2026-12-25 12:00", Some("2026-12-25 17:00")),
        ] {
            assert_eq!(there(zone, local).as_deref(), utc, "{zone} {local}");
        }
    }

    #[test]
    fn newer_time_zones_make_this_file_unnecessary() {
        assert_eq!(chrono_tz::IANA_TZDB_VERSION, "2025b", "chrono-tz has newer time zones: compare them with SINCE and take out what it knows");
    }
}
