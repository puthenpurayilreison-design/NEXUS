//! NX COUNT: from a date on paper to a moment in time. Time zones, summer time, and dates that
//! come back every week, month or year. Always reckoned from the first date, never from the last
//! result, so the 31st stays the 31st and no error adds up.

use crate::error::{NexusError, NexusResult};
use chrono::{DateTime, Datelike, Days, Local, LocalResult, Months, NaiveDate, NaiveTime, TimeDelta, TimeZone};
use chrono_tz::Tz;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Repeat {
    None,
    Weekly,
    Monthly,
    Yearly,
}

impl Repeat {
    pub fn parse(s: &str) -> NexusResult<Self> {
        Ok(match s {
            "" | "none" => Self::None,
            "weekly" => Self::Weekly,
            "monthly" => Self::Monthly,
            "yearly" => Self::Yearly,
            _ => return Err(NexusError::Validation("This kind of repetition is not known.".into())),
        })
    }
}

pub fn date(s: &str) -> NexusResult<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .ok()
        .filter(|d| (1000..=9000).contains(&d.year()))
        .ok_or_else(|| NexusError::Validation("This date does not exist.".into()))
}

pub fn time(s: &str) -> NexusResult<NaiveTime> {
    NaiveTime::parse_from_str(s, "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(s, "%H:%M:%S"))
        .map_err(|_| NexusError::Validation("This time does not exist.".into()))
}

pub fn zone(s: &str) -> NexusResult<Tz> {
    s.parse().map_err(|_| NexusError::Validation("This time zone is not known.".into()))
}

/// The n-th time a date comes, 0 being the first. The 29th of February falls on the 28th in the
/// years without it; the 31st on the last day of a shorter month.
pub fn nth(first: NaiveDate, repeat: Repeat, n: u32) -> Option<NaiveDate> {
    match repeat {
        Repeat::None => (n == 0).then_some(first),
        Repeat::Weekly => first.checked_add_days(Days::new(u64::from(n) * 7)),
        Repeat::Monthly => first.checked_add_months(Months::new(n)),
        Repeat::Yearly => first.checked_add_months(Months::new(n.checked_mul(12)?)),
    }
}

/// Milliseconds since 1970 of a local date and time. An hour that summer time skips begins when
/// the clock has moved; one that comes twice is the first of the two.
fn moment<Z: TimeZone>(z: &Z, d: NaiveDate, t: NaiveTime) -> Option<i64> {
    let mut at = d.and_time(t);
    for _ in 0..=8 {
        match z.from_local_datetime(&at) {
            LocalResult::Single(x) | LocalResult::Ambiguous(x, _) => return Some(x.timestamp_millis()),
            LocalResult::None => at += TimeDelta::minutes(30) - TimeDelta::minutes(i64::from(chrono::Timelike::minute(&at)) % 30),
        }
    }
    None
}

pub fn at(zone: Option<Tz>, d: NaiveDate, t: Option<NaiveTime>) -> Option<i64> {
    let t = t.unwrap_or(NaiveTime::MIN);
    match zone {
        Some(z) => moment(&z, d, t),
        None => moment(&Local, d, t),
    }
}

/// One coming of a date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Coming {
    pub n: u32,
    pub date: NaiveDate,
    pub at: i64,
    /// Until here it is "now": the whole day where no hour was given, otherwise an hour.
    pub until: i64,
}

const HOUR_MS: i64 = 3_600_000;

fn coming(first: NaiveDate, t: Option<NaiveTime>, zone: Option<Tz>, repeat: Repeat, n: u32) -> Option<Coming> {
    let date = nth(first, repeat, n)?;
    let start = at(zone, date, t)?;
    let until = match t {
        Some(_) => start + HOUR_MS,
        None => at(zone, date.succ_opt()?, None)?,
    };
    Some(Coming { n, date, at: start, until })
}

/// The one to count to: the first that is not over. Without repetition, always the only one.
pub fn next(first: NaiveDate, t: Option<NaiveTime>, zone: Option<Tz>, repeat: Repeat, now_ms: i64) -> Option<Coming> {
    if repeat == Repeat::None {
        return coming(first, t, zone, repeat, 0);
    }
    let today = DateTime::from_timestamp_millis(now_ms)?.date_naive();
    let days = (today - first).num_days().max(0);
    // A little before the right one, then step by step.
    let guess = match repeat {
        Repeat::Weekly => days / 7,
        Repeat::Monthly => days / 31,
        _ => days / 366,
    };
    let mut n = u32::try_from((guess - 2).max(0)).ok()?;
    for _ in 0..600 {
        let c = coming(first, t, zone, repeat, n)?;
        if c.until > now_ms {
            return Some(c);
        }
        n += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }
    fn d(s: &str) -> NaiveDate {
        date(s).unwrap()
    }
    const ROME: Option<Tz> = Some(chrono_tz::Europe::Rome);

    #[test]
    fn impossible_dates_times_and_zones_are_refused() {
        for bad in ["2027-02-29", "2027-13-01", "2027-04-31", "", "soon", "0099-01-01"] {
            assert!(date(bad).is_err(), "{bad}");
        }
        assert!(date("2028-02-29").is_ok());
        assert!(time("24:00").is_err() && time("7").is_err() && time("23:59").is_ok());
        assert!(zone("Europe/Roma").is_err() && zone("Europe/Rome").is_ok());
        assert!(Repeat::parse("daily").is_err());
    }

    #[test]
    fn the_same_hour_is_another_moment_in_summer_and_in_another_place() {
        let t = Some(time("12:00").unwrap());
        assert_eq!(at(ROME, d("2027-01-10"), t), Some(ms("2027-01-10T12:00:00+01:00")));
        assert_eq!(at(ROME, d("2027-07-10"), t), Some(ms("2027-07-10T12:00:00+02:00")));
        assert_eq!(at(Some(chrono_tz::Asia::Tokyo), d("2027-07-10"), t), Some(ms("2027-07-10T12:00:00+09:00")));
    }

    #[test]
    fn hours_that_summer_time_skips_or_doubles() {
        // 28 March 2027: at 02:00 the clock goes to 03:00. 31 October: at 03:00 back to 02:00.
        let half = Some(time("02:30").unwrap());
        assert_eq!(at(ROME, d("2027-03-28"), half), Some(ms("2027-03-28T03:00:00+02:00")));
        assert_eq!(at(ROME, d("2027-10-31"), half), Some(ms("2027-10-31T02:30:00+02:00")));
        // A place where midnight itself is skipped.
        assert!(at(Some(chrono_tz::Asia::Beirut), d("2027-03-28"), None).is_some());
    }

    #[test]
    fn a_day_without_an_hour_lasts_the_day_even_when_it_has_23_hours() {
        let c = next(d("2027-03-28"), None, ROME, Repeat::None, 0).unwrap();
        assert_eq!(c.at, ms("2027-03-28T00:00:00+01:00"));
        assert_eq!(c.until - c.at, 23 * HOUR_MS);
    }

    #[test]
    fn the_29th_of_february_and_the_31st_do_not_wander() {
        let leap = d("2024-02-29");
        assert_eq!(nth(leap, Repeat::Yearly, 1), Some(d("2025-02-28")));
        assert_eq!(nth(leap, Repeat::Yearly, 4), Some(d("2028-02-29")), "back on the 29th");
        let end = d("2027-01-31");
        assert_eq!(nth(end, Repeat::Monthly, 1), Some(d("2027-02-28")));
        assert_eq!(nth(end, Repeat::Monthly, 2), Some(d("2027-03-31")), "back on the 31st");
        assert_eq!(nth(d("2027-12-31"), Repeat::Monthly, 2), Some(d("2028-02-29")));
    }

    #[test]
    fn the_next_one_changes_only_when_the_day_is_over() {
        let born = d("1998-12-22");
        let on = |now: &str| next(born, None, ROME, Repeat::Yearly, ms(now)).unwrap();
        assert_eq!(on("2026-12-21T23:59:59+01:00").n, 28);
        assert_eq!(on("2026-12-22T15:00:00+01:00").n, 28, "all day long it is today");
        let after = on("2026-12-23T00:00:00+01:00");
        assert_eq!((after.n, after.date), (29, d("2027-12-22")));
    }

    #[test]
    fn weekly_monthly_and_very_old_dates() {
        let t = Some(time("18:00").unwrap());
        let c = next(d("2026-12-01"), t, ROME, Repeat::Weekly, ms("2026-12-22T19:30:00+01:00")).unwrap();
        assert_eq!(c.date, d("2026-12-29"));
        let c = next(d("2026-12-01"), t, ROME, Repeat::Weekly, ms("2026-12-22T18:30:00+01:00")).unwrap();
        assert_eq!(c.date, d("2026-12-22"), "an hour long it is now");
        assert_eq!(next(d("1031-05-04"), None, ROME, Repeat::Yearly, ms("2026-12-22T00:00:00Z")).unwrap().date, d("2027-05-04"));
        assert_eq!(next(d("1931-05-31"), None, ROME, Repeat::Monthly, ms("2027-02-10T00:00:00Z")).unwrap().date, d("2027-02-28"));
        // A first date still to come is not skipped.
        assert_eq!(next(d("2030-05-04"), None, ROME, Repeat::Yearly, ms("2026-12-22T00:00:00Z")).unwrap().n, 0);
    }

    #[test]
    fn a_date_that_is_past_stays_what_it_is() {
        let c = next(d("2020-01-01"), None, ROME, Repeat::None, ms("2026-12-22T00:00:00Z")).unwrap();
        assert_eq!(c.date, d("2020-01-01"));
    }
}
