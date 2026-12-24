//! NX COUNT: dates from elsewhere, and out again. In come the calendar file of phones, Google and Outlook (iCalendar, RFC 5545), the
//! birthdays in a list of contacts (vCard), and tables with a column of dates. What is read is only shown: the person chooses what
//! to count. Out goes a calendar file, so that the phone reminds them too when NEXUS is closed.
use super::when::{self, Repeat};
use super::{MORNING_MS, Plan, Stop};
use chrono::{DateTime, Datelike, Days, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike, Utc, Weekday};
use chrono_tz::{OffsetComponents, Tz};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};

/// More dates than this are not a calendar one reads.
const MOST: usize = 30_000;
const MORNING: i64 = MORNING_MS / 60_000;

/// A date that was found, ready to be counted to.
#[derive(Debug, Clone, Serialize)]
pub struct Found {
    pub plan: Plan,
    /// When it comes next, or when it was the last time.
    pub date: String,
    pub at_ms: i64,
    pub past: bool,
    /// One like it is already in NX COUNT.
    pub already: bool,
    /// It comes back in a way NX COUNT does not count by itself (every second week, the first Monday): only the next one is taken.
    pub own_rule: bool,
    #[serde(skip)]
    pub uid: String,
}
#[derive(Debug, Default, Serialize)]
pub struct Read {
    /// What the calendar calls itself.
    pub name: Option<String>,
    pub found: Vec<Found>,
    /// Entries without a date, cancelled ones, and what could not be understood.
    pub skipped: usize,
    /// Time zones that are not known: their hours are read on the clock of this computer.
    pub strange: BTreeSet<String>,
    /// calendar | contacts | table
    pub kind: &'static str,
}

/* ------------------------------------------------------------------ lines */

struct Line {
    name: String,
    params: Vec<(String, String)>,
    value: String,
}
impl Line {
    fn param(&self, name: &str) -> Option<&str> {
        self.params.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    /// The value as people read it.
    fn text(&self) -> String {
        let v = if self.params.iter().any(|(k, v)| v.eq_ignore_ascii_case("quoted-printable") || k == "QUOTED-PRINTABLE") {
            crate::documents::decode(&crate::tempmail::mime::decode_quoted_printable(self.value.as_bytes()))
        } else {
            self.value.clone()
        };
        let mut out = String::with_capacity(v.len());
        let mut c = v.chars();
        while let Some(x) = c.next() {
            match x {
                '\\' => match c.next() {
                    Some('n' | 'N') => out.push('\n'),
                    Some(o) => out.push(o),
                    None => {}
                },
                '\r' => {}
                x => out.push(x),
            }
        }
        out.trim().to_string()
    }
}

/// Long lines are folded, also in the middle of a letter: they are joined before the letters are read.
fn joined(bytes: &[u8]) -> Vec<u8> {
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let n = if bytes[i..].starts_with(b"\r\n") { 2 } else { usize::from(bytes[i] == b'\n') };
        if n > 0 && matches!(bytes.get(i + n), Some(b' ' | b'\t')) {
            i += n + 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

fn lines(bytes: &[u8]) -> Vec<Line> {
    let text = crate::documents::decode(&joined(bytes));
    let mut raw: Vec<String> = Vec::new();
    let mut open = false;
    for l in text.lines() {
        // Old phones write names as quoted-printable; such a line goes on after a "=" at its end.
        if open && let Some(last) = raw.last_mut() {
            last.pop();
            last.push_str(l);
        } else {
            raw.push(l.to_string());
        }
        open = l.ends_with('=') && raw.last().is_some_and(|x| x.split(':').next().is_some_and(|h| h.to_ascii_uppercase().contains("QUOTED-PRINTABLE")));
    }
    raw.iter().filter_map(|l| line(l)).collect()
}
fn line(l: &str) -> Option<Line> {
    let mut quoted = false;
    let at = l.char_indices().find(|(_, c)| {
        if *c == '"' {
            quoted = !quoted;
        }
        *c == ':' && !quoted
    })?;
    let (head, value) = (&l[..at.0], l[at.0 + 1..].to_string());
    let mut parts = Vec::new();
    let (mut one, mut quoted) = (String::new(), false);
    for c in head.chars() {
        match c {
            '"' => quoted = !quoted,
            ';' if !quoted => parts.push(std::mem::take(&mut one)),
            c => one.push(c),
        }
    }
    parts.push(one);
    let mut parts = parts.into_iter();
    let name = parts.next()?.trim().to_ascii_uppercase();
    // Contacts of Apple put a group in front: item1.X-ABDATE.
    let name = name.rsplit('.').next().unwrap_or("").to_string();
    let params = parts.map(|p| p.split_once('=').map_or((p.trim().to_ascii_uppercase(), String::new()), |(k, v)| (k.trim().to_ascii_uppercase(), v.trim().to_string()))).collect();
    (!name.is_empty()).then_some(Line { name, params, value })
}

/* ------------------------------------------------------------------- when */

#[derive(Debug, Clone, Copy, PartialEq)]
struct When {
    date: NaiveDate,
    time: Option<NaiveTime>,
    zone: Option<Tz>,
}
impl When {
    fn at(&self) -> Option<i64> {
        when::at(self.zone, self.date, self.time)
    }
}
/// The names Windows and Outlook give to time zones.
const WINDOWS: &str = "W. Europe=Europe/Berlin;Romance=Europe/Paris;Central Europe=Europe/Budapest;Central European=Europe/Warsaw;GMT=Europe/London;Greenwich=Atlantic/Reykjavik;E. Europe=Europe/Chisinau;FLE=Europe/Kyiv;GTB=Europe/Bucharest;Turkey=Europe/Istanbul;Russian=Europe/Moscow;Belarus=Europe/Minsk;Eastern=America/New_York;Central=America/Chicago;Mountain=America/Denver;Pacific=America/Los_Angeles;Alaskan=America/Anchorage;Hawaiian=Pacific/Honolulu;Atlantic=America/Halifax;Central America=America/Guatemala;SA Pacific=America/Bogota;SA Western=America/La_Paz;SA Eastern=America/Cayenne;E. South America=America/Sao_Paulo;Argentina=America/Buenos_Aires;Pacific SA=America/Santiago;India=Asia/Kolkata;Sri Lanka=Asia/Colombo;Pakistan=Asia/Karachi;Bangladesh=Asia/Dhaka;Nepal=Asia/Kathmandu;China=Asia/Shanghai;Taipei=Asia/Taipei;Tokyo=Asia/Tokyo;Korea=Asia/Seoul;Singapore=Asia/Singapore;SE Asia=Asia/Bangkok;Arabian=Asia/Dubai;Arab=Asia/Riyadh;Arabic=Asia/Baghdad;Iran=Asia/Tehran;Israel=Asia/Jerusalem;Middle East=Asia/Beirut;Jordan=Asia/Amman;Egypt=Africa/Cairo;Morocco=Africa/Casablanca;South Africa=Africa/Johannesburg;W. Central Africa=Africa/Lagos;E. Africa=Africa/Nairobi;AUS Eastern=Australia/Sydney;E. Australia=Australia/Brisbane;Cen. Australia=Australia/Adelaide;W. Australia=Australia/Perth;New Zealand=Pacific/Auckland";
fn zone_of(name: &str) -> Option<Tz> {
    let n = name.trim();
    if let Ok(z) = n.parse() {
        return Some(z);
    }
    if let Some(w) = n.strip_suffix(" Standard Time").or_else(|| n.strip_suffix(" Daylight Time")) {
        return WINDOWS.split(';').find_map(|p| p.split_once('=').filter(|(k, _)| k.eq_ignore_ascii_case(w)).and_then(|(_, v)| v.parse().ok()));
    }
    // "/freeassociation.sourceforge.net/Europe/Rome"
    let parts: Vec<&str> = n.split('/').filter(|p| !p.is_empty()).collect();
    (2..=3).filter(|k| parts.len() > *k).find_map(|k| parts[parts.len() - k..].join("/").parse().ok())
}
/// Whether a clock there always shows what the clock here shows.
fn as_here(z: Tz, d: NaiveDate) -> bool {
    let noon = NaiveTime::from_hms_opt(12, 0, 0);
    [Some(d), NaiveDate::from_ymd_opt(d.year(), 1, 10), NaiveDate::from_ymd_opt(d.year(), 7, 10)].into_iter().flatten().all(|x| when::at(Some(z), x, noon) == when::at(None, x, noon))
}
fn stamp(v: &str) -> Option<(NaiveDate, Option<NaiveTime>, bool)> {
    let v = v.trim();
    if let Ok(d) = NaiveDate::parse_from_str(v, "%Y%m%d") {
        return Some((d, None, false));
    }
    let (v, utc) = v.strip_suffix(['Z', 'z']).map_or((v, false), |x| (x, true));
    let t = ["%Y%m%dT%H%M%S", "%Y%m%dT%H%M"].iter().find_map(|f| NaiveDateTime::parse_from_str(v, f).ok())?;
    Some((t.date(), Some(t.time()), utc))
}
fn moment(l: &Line, strange: &mut BTreeSet<String>) -> Option<When> {
    let (date, time, utc) = stamp(l.value.split(',').next()?)?;
    if !(1000..=9000).contains(&date.year()) {
        return None;
    }
    let Some(t) = time else { return Some(When { date, time: None, zone: None }) };
    if utc {
        let here = Utc.from_utc_datetime(&date.and_time(t)).with_timezone(&Local).naive_local();
        return Some(When { date: here.date(), time: Some(here.time()), zone: None });
    }
    let zone = l.param("TZID").filter(|z| !z.is_empty()).and_then(|z| {
        let found = zone_of(z);
        if found.is_none() {
            strange.insert(z.chars().take(60).collect());
        }
        found
    });
    Some(When { date, time, zone: zone.filter(|z| !as_here(*z, date)) })
}
/// "-PT1H30M", "P1D", "-P1W" in minutes.
fn minutes(v: &str) -> Option<i64> {
    let v = v.trim();
    let (v, sign) = v.strip_prefix('-').map_or((v.trim_start_matches('+'), 1), |x| (x, -1));
    let mut n = 0i64;
    let mut all = 0i64;
    let mut after_t = false;
    for c in v.strip_prefix('P')?.chars() {
        match c {
            'T' => after_t = true,
            '0'..='9' => n = n.checked_mul(10)?.checked_add(i64::from(c as u8 - b'0'))?,
            _ => {
                let k = match (c, after_t) {
                    ('W', _) => 10_080,
                    ('D', _) => 1440,
                    ('H', true) => 60,
                    ('M', true) => 1,
                    ('S', true) => 0,
                    _ => return None,
                };
                all = all.checked_add(n.checked_mul(k)?)?;
                n = 0;
            }
        }
    }
    Some(sign * all)
}

/* ------------------------------------------------------- how it comes back */

#[derive(Debug, Clone, Copy, PartialEq)]
enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}
#[derive(Debug, Clone)]
struct Rule {
    freq: Freq,
    every: u32,
    count: Option<u32>,
    until: Option<NaiveDate>,
    months: Vec<u32>,
    days: Vec<i32>,
    /// 0: every one of them; 1: the first of the month; -1: the last.
    weekdays: Vec<(i32, Weekday)>,
    places: Vec<i32>,
    week_from: Weekday,
}
fn weekday(t: &str) -> Option<Weekday> {
    Some(match t {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return None,
    })
}
const WEEK: [Weekday; 7] = [Weekday::Mon, Weekday::Tue, Weekday::Wed, Weekday::Thu, Weekday::Fri, Weekday::Sat, Weekday::Sun];
impl Rule {
    /// Nothing when a part of it is not understood: half a rule would give wrong dates.
    fn parse(t: &str) -> Option<Self> {
        let mut r = Self { freq: Freq::Daily, every: 1, count: None, until: None, months: vec![], days: vec![], weekdays: vec![], places: vec![], week_from: Weekday::Mon };
        let mut known = false;
        for p in t.trim().split(';').filter(|p| !p.is_empty()) {
            let (k, v) = p.split_once('=')?;
            let numbers = || v.split(',').map(|x| x.trim().parse::<i32>().ok()).collect::<Option<Vec<_>>>();
            match k.trim().to_ascii_uppercase().as_str() {
                "FREQ" => {
                    known = true;
                    r.freq = match v.trim().to_ascii_uppercase().as_str() {
                        "DAILY" => Freq::Daily,
                        "WEEKLY" => Freq::Weekly,
                        "MONTHLY" => Freq::Monthly,
                        "YEARLY" => Freq::Yearly,
                        _ => return None,
                    }
                }
                "INTERVAL" => r.every = v.trim().parse().ok().filter(|n| (1..=1000).contains(n))?,
                "COUNT" => r.count = Some(v.trim().parse().ok().filter(|n| *n > 0)?),
                "UNTIL" => {
                    let (d, t, utc) = stamp(v)?;
                    r.until = Some(if utc { Utc.from_utc_datetime(&d.and_time(t?)).with_timezone(&Local).date_naive() } else { d });
                }
                "BYMONTH" => r.months = numbers()?.into_iter().map(|n| u32::try_from(n).ok().filter(|n| (1..=12).contains(n))).collect::<Option<_>>()?,
                "BYMONTHDAY" => r.days = numbers()?,
                "BYSETPOS" => r.places = numbers()?,
                "WKST" => r.week_from = weekday(v.trim())?,
                "BYDAY" => {
                    r.weekdays = v
                        .split(',')
                        .map(|x| {
                            let x = x.trim().to_ascii_uppercase();
                            let (n, d) = x.split_at_checked(x.len().checked_sub(2)?)?;
                            Some((if n.is_empty() { 0 } else { n.trim_start_matches('+').parse().ok()? }, weekday(d)?))
                        })
                        .collect::<Option<_>>()?
                }
                _ => return None,
            }
        }
        // "The 20th Monday of the year" and the like.
        (known && !(r.freq == Freq::Yearly && r.months.is_empty() && !r.weekdays.is_empty())).then_some(r)
    }

    fn fits(&self, d: NaiveDate) -> bool {
        let last = last_of(d.year(), d.month());
        let nth = |n: i32| match n {
            0 => true,
            n if n > 0 => (d.day0() / 7) as i32 + 1 == n,
            n => ((last - d.day()) / 7) as i32 + 1 == -n,
        };
        (self.days.is_empty() || self.days.iter().any(|n| if *n > 0 { *n == d.day() as i32 } else { last as i32 + n + 1 == d.day() as i32 }))
            && (self.weekdays.is_empty() || self.weekdays.iter().any(|(n, w)| *w == d.weekday() && (self.freq == Freq::Daily || self.freq == Freq::Weekly || nth(*n))))
            && (self.months.is_empty() || self.months.contains(&d.month()))
    }
    /// Every time it comes, from the first on, until `take` has seen enough.
    fn each(&self, first: NaiveDate, mut take: impl FnMut(NaiveDate) -> bool) {
        let mut left = self.count.unwrap_or(u32::MAX);
        for k in 0..40_000u32 {
            let step = k * self.every;
            let month = |y: i32, m: u32| (1..=last_of(y, m)).filter_map(move |d| NaiveDate::from_ymd_opt(y, m, d));
            let own = self.days.is_empty() && self.weekdays.is_empty();
            let mut set: Vec<NaiveDate> = match self.freq {
                Freq::Daily => first.checked_add_days(Days::new(step.into())).into_iter().filter(|d| self.fits(*d)).collect(),
                Freq::Weekly => {
                    let back = first.weekday().days_since(self.week_from);
                    let Some(from) = first.checked_sub_days(Days::new(back.into())).and_then(|d| d.checked_add_days(Days::new(u64::from(step) * 7))) else { return };
                    from.iter_days().take(7).filter(|d| if self.weekdays.is_empty() { d.weekday() == first.weekday() && self.fits(*d) } else { self.fits(*d) }).collect()
                }
                Freq::Monthly => {
                    let n = first.year() * 12 + first.month0() as i32 + step as i32;
                    month(n.div_euclid(12), n.rem_euclid(12) as u32 + 1).filter(|d| self.fits(*d) && (!own || d.day() == first.day())).collect()
                }
                Freq::Yearly => {
                    let y = first.year() + step as i32;
                    let months = if self.months.is_empty() { vec![first.month()] } else { let mut m = self.months.clone(); m.sort_unstable(); m };
                    months.into_iter().flat_map(|m| month(y, m)).filter(|d| self.fits(*d) && (!own || d.day() == first.day())).collect()
                }
            };
            if !self.places.is_empty() {
                let n = set.len() as i32;
                set = self.places.iter().filter_map(|p| set.get(usize::try_from(if *p > 0 { p - 1 } else { n + p }).ok()?).copied()).collect();
                set.sort_unstable();
                set.dedup();
            }
            for d in set {
                if d < first {
                    continue;
                }
                if left == 0 || self.until.is_some_and(|u| d > u) || d.year() > first.year() + 400 || !take(d) {
                    return;
                }
                left -= 1;
            }
            if self.until.is_some_and(|u| first.checked_add_days(Days::new(u64::from(step) * match self.freq { Freq::Daily => 1, Freq::Weekly => 7, Freq::Monthly => 28, Freq::Yearly => 365 })).is_none_or(|d| d > u.checked_add_days(Days::new(400)).unwrap_or(u))) {
                return;
            }
        }
    }
    /// The way NX COUNT comes back, when it is the same.
    fn plain(&self, first: NaiveDate) -> Option<&'static str> {
        let only = |v: &[i32], x: u32| v.is_empty() || v == [x as i32];
        let days: Vec<Weekday> = WEEK.into_iter().filter(|w| self.weekdays.iter().any(|(n, d)| *n == 0 && d == w)).collect();
        let named = days.len() == self.weekdays.len();
        if self.every != 1 {
            return None;
        }
        match self.freq {
            Freq::Daily | Freq::Weekly if self.places.is_empty() && self.days.is_empty() && self.months.is_empty() && named => match days.as_slice() {
                [] => Some(if self.freq == Freq::Daily { "daily" } else { "weekly" }),
                d if d.len() == 7 => Some("daily"),
                d if d == &WEEK[..5] && first.weekday().num_days_from_monday() < 5 => Some("week5"),
                d if d == &WEEK[..6] && first.weekday() != Weekday::Sun => Some("week6"),
                [d] if *d == first.weekday() => Some("weekly"),
                _ => None,
            },
            // The last days of a month as NX COUNT itself writes them.
            Freq::Monthly if self.months.is_empty() && self.weekdays.is_empty() => {
                let last: Vec<i32> = (28..=first.day() as i32).collect();
                ((self.places.is_empty() && only(&self.days, first.day()) && first.day() <= 28) || (self.places == [-1] && first.day() > 28 && self.days == last)).then_some("monthly")
            }
            Freq::Yearly if self.weekdays.is_empty() && (self.months.is_empty() || self.months == [first.month()]) => {
                ((self.places.is_empty() && only(&self.days, first.day())) || (self.places == [-1] && self.days == [28, 29] && first.day() == 29)).then_some("yearly")
            }
            _ => None,
        }
    }
}
fn last_of(y: i32, m: u32) -> u32 {
    let (y, m) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    NaiveDate::from_ymd_opt(y, m, 1).and_then(|d| d.pred_opt()).map_or(28, |d| d.day())
}

/* ------------------------------------------------------------ calendars in */

#[derive(Default)]
struct Entry {
    uid: String,
    title: String,
    place: String,
    note: String,
    kinds: String,
    start: Option<When>,
    end: Option<When>,
    lasts: Option<i64>,
    rule: Option<String>,
    without: Vec<NaiveDate>,
    /// It takes the place of the one that would have come on this day.
    instead: Option<NaiveDate>,
    off: bool,
    bells: Vec<i64>,
}

pub fn calendar(bytes: &[u8], now: i64) -> Read {
    let mut out = Read { kind: "calendar", ..Default::default() };
    let mut all: Vec<Entry> = Vec::new();
    let mut open: Vec<String> = Vec::new();
    let mut e = Entry::default();
    for l in lines(bytes) {
        match l.name.as_str() {
            "BEGIN" => {
                let what = l.value.trim().to_ascii_uppercase();
                if what == "VEVENT" {
                    e = Entry::default();
                }
                open.push(what);
                continue;
            }
            "END" => {
                if open.pop().as_deref() == Some("VEVENT") {
                    if e.start.is_none() || e.off || all.len() >= MOST {
                        // A single one that was called off is missing in its row.
                        if let (true, Some(d)) = (e.off, e.instead) {
                            all.push(Entry { instead: Some(d), off: true, ..std::mem::take(&mut e) });
                        }
                        out.skipped += 1;
                    } else {
                        all.push(std::mem::take(&mut e));
                    }
                }
                continue;
            }
            "X-WR-CALNAME" | "NAME" if open.last().map(String::as_str) == Some("VCALENDAR") => {
                out.name = Some(l.text().chars().take(80).collect()).filter(|t: &String| !t.is_empty());
                continue;
            }
            _ => {}
        }
        match open.last().map(String::as_str) {
            Some("VEVENT") => match l.name.as_str() {
                "UID" => e.uid = l.value.trim().to_string(),
                "SUMMARY" => e.title = l.text(),
                "LOCATION" => e.place = l.text(),
                "DESCRIPTION" => e.note = plain(&l.text()),
                "CATEGORIES" => e.kinds = l.text().to_ascii_uppercase(),
                "DTSTART" => e.start = moment(&l, &mut out.strange),
                "DTEND" => e.end = moment(&l, &mut out.strange),
                "DURATION" => e.lasts = minutes(&l.value),
                "RRULE" => e.rule = Some(l.value.clone()),
                "EXDATE" => e.without.extend(l.value.split(',').filter_map(|v| moment(&Line { name: String::new(), params: l.params.clone(), value: v.into() }, &mut out.strange)).map(|w| w.date)),
                "RECURRENCE-ID" => e.instead = moment(&l, &mut out.strange).map(|w| w.date),
                "STATUS" => e.off = l.value.trim().eq_ignore_ascii_case("CANCELLED"),
                _ => {}
            },
            Some("VALARM") if open.len() > 1 && open[open.len() - 2] == "VEVENT" && l.name == "TRIGGER" && l.param("RELATED").is_none_or(|r| r.eq_ignore_ascii_case("START")) => e.bells.extend(minutes(&l.value)),
            _ => {}
        }
    }
    // One that was moved is not in the row any more on its old day.
    let mut moved: HashMap<String, Vec<NaiveDate>> = HashMap::new();
    for x in all.iter().filter(|x| !x.uid.is_empty()) {
        if let Some(d) = x.instead {
            moved.entry(x.uid.clone()).or_default().push(d);
        }
    }
    let mut at: HashMap<(String, Option<NaiveDate>), usize> = HashMap::new();
    for mut x in all.into_iter().filter(|x| !x.off) {
        if x.instead.is_none()
            && let Some(m) = moved.get(&x.uid)
        {
            x.without.extend(m);
        }
        let key = (x.uid.clone(), x.instead);
        let Some(f) = entry(x, now) else {
            out.skipped += 1;
            continue;
        };
        // Changed ones are often written again below: the last word counts.
        match at.get(&key).filter(|_| !key.0.is_empty()) {
            Some(i) => out.found[*i] = f,
            None => {
                at.insert(key, out.found.len());
                out.found.push(f);
            }
        }
    }
    out
}

/// Descriptions of Outlook and Google may be small web pages.
fn plain(t: &str) -> String {
    if !(t.contains("</") || t.contains("<br") || t.contains("&nbsp;")) {
        return t.chars().take(4000).collect();
    }
    let page = scraper::Html::parse_fragment(&t.chars().take(60_000).collect::<String>());
    crate::inspect::extract::file::page_text(page.root_element()).trim().chars().take(4000).collect()
}

fn entry(e: Entry, now: i64) -> Option<Found> {
    let start = e.start?;
    let mut plan = Plan {
        title: Some(e.title.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|t| !t.is_empty()).unwrap_or_else(|| "Untitled".into()).chars().take(120).collect(),
        category: if e.kinds.contains("BIRTHDAY") { "birthday" } else if e.kinds.contains("ANNIVERSARY") { "anniversary" } else { "personal" }.into(),
        date: start.date.to_string(),
        time: start.time.map(|t| format!("{:02}:{:02}", t.hour(), t.minute())),
        zone: start.zone.map(|z| z.name().to_string()),
        repeat: "none".into(),
        place: e.place.split('\n').map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(", ").chars().take(120).collect(),
        note: e.note.trim().to_string(),
        reminders: bells(&e.bells, start.time.is_none()),
        ..Default::default()
    };
    let hour = |d: NaiveDate| When { date: d, ..start };
    let mut own_rule = false;
    if let Some(r) = &e.rule {
        let r = Rule::parse(r);
        let gone: BTreeSet<NaiveDate> = e.without.iter().copied().collect();
        // Days that are left out only matter while they are still to come.
        let whole = !gone.iter().any(|d| hour(*d).at().is_some_and(|t| t > now));
        match r.as_ref().and_then(|r| r.plain(start.date).filter(|_| whole).map(|p| (r, p))) {
            Some((r, back)) => {
                plan.repeat = back.into();
                if r.until.is_some() || r.count.is_some() {
                    let mut last = start.date;
                    r.each(start.date, |d| {
                        last = d;
                        true
                    });
                    plan.ends = Some(last.to_string());
                }
            }
            None => {
                own_rule = true;
                if let Some(r) = &r {
                    let mut best = None;
                    r.each(start.date, |d| {
                        if gone.contains(&d) {
                            return true;
                        }
                        best = Some(d);
                        !hour(d).at().is_some_and(|t| t > now)
                    });
                    plan.date = best?.to_string();
                }
            }
        }
    } else {
        // The last day of something that takes several.
        let end = e.end.or_else(|| {
            let m = e.lasts?;
            let to = start.date.and_time(start.time.unwrap_or_default()).checked_add_signed(chrono::TimeDelta::minutes(m))?;
            Some(When { date: to.date(), time: start.time.map(|_| to.time()), zone: start.zone })
        });
        if let Some(end) = end {
            let day = if end.time.is_none() { end.date.pred_opt()? } else { end.date };
            let long = match end.time {
                None => day > start.date,
                Some(_) => matches!((start.at(), end.at()), (Some(a), Some(b)) if b - a >= 24 * 3_600_000),
            };
            if long {
                plan.stops.push(Stop { title: if end.time.is_none() { "Last day" } else { "Ends" }.into(), date: day.to_string(), time: end.time.map(|t| format!("{:02}:{:02}", t.hour(), t.minute())) });
            }
        }
    }
    found(plan, now, own_rule, e.uid)
}
/// Minutes before the moment. A whole day is announced at nine in the morning here, and calendars count from midnight.
fn bells(given: &[i64], day: bool) -> Vec<i64> {
    if given.is_empty() {
        return vec![0, 1440];
    }
    let mut out: Vec<i64> = given.iter().map(|m| (if day { MORNING - m } else { -m }).max(0)).filter(|m| *m <= 60 * 24 * 366).collect();
    out.sort_unstable();
    out.dedup();
    out.truncate(8);
    out
}

fn found(plan: Plan, now: i64, own_rule: bool, uid: String) -> Option<Found> {
    let next = super::coming(&plan, now)?;
    Some(Found { date: next.date.to_string(), at_ms: next.at, past: next.until <= now, already: false, own_rule, uid, plan })
}

/* ------------------------------------------------------------- contacts in */

/// The birthdays, and the days people married, in a list of contacts.
pub fn contacts(bytes: &[u8], now: i64) -> Read {
    let mut out = Read { kind: "contacts", ..Default::default() };
    let (mut name, mut parts, mut nick, mut born, mut wed) = (String::new(), String::new(), String::new(), None, None);
    for l in lines(bytes) {
        match l.name.as_str() {
            "BEGIN" => (name, parts, nick, born, wed) = Default::default(),
            "FN" => name = l.text(),
            // Family; given; middle; title; what follows.
            "N" => {
                let p: Vec<String> = l.text().split(';').map(|x| x.trim().to_string()).collect();
                let get = |i: usize| p.get(i).map_or("", String::as_str);
                parts = [get(1), get(0)].join(" ").trim().to_string();
            }
            "NICKNAME" | "ORG" if nick.is_empty() => nick = l.text().split(';').next().unwrap_or("").to_string(),
            "BDAY" => born = birth(&l),
            "ANNIVERSARY" | "X-ANNIVERSARY" => wed = birth(&l),
            "END" => {
                let who = [&name, &parts, &nick].into_iter().find(|t| !t.trim().is_empty()).cloned();
                if let Some(who) = who.filter(|_| born.is_some() || wed.is_some()) {
                    for (day, category) in [(born, "birthday"), (wed, "anniversary")] {
                        let Some((date, year)) = day else { continue };
                        let plan = Plan {
                            title: who.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect(),
                            category: category.into(),
                            date: date.to_string(),
                            repeat: "yearly".into(),
                            born: (year && category == "birthday").then(|| date.to_string()),
                            reminders: vec![0, 1440],
                            ..Default::default()
                        };
                        if out.found.len() < MOST {
                            out.found.extend(found(plan, now, false, String::new()));
                        }
                    }
                } else {
                    out.skipped += 1;
                }
                (born, wed) = (None, None);
            }
            _ => {}
        }
    }
    out
}
/// The day, and whether its year is known. Phones write "--0512" or the year 1604 for "I do not know".
fn birth(l: &Line) -> Option<(NaiveDate, bool)> {
    let v = l.value.trim();
    let digits: String = v.split(['T', ' ']).next()?.chars().filter(char::is_ascii_digit).collect();
    let hidden = l.param("X-APPLE-OMIT-YEAR");
    if v.starts_with("--") {
        // 2024 was a leap year: the 29th of February is a birthday too.
        return NaiveDate::parse_from_str(&format!("2024{digits}"), "%Y%m%d").ok().map(|d| (d, false));
    }
    let d = NaiveDate::parse_from_str(digits.get(..8)?, "%Y%m%d").ok()?;
    let known = d.year() > 1604 && hidden.is_none_or(|y| y != d.year().to_string());
    Some(if known { (d, true) } else { (d.with_year(2024).unwrap_or(d), false) })
}

/* ---------------------------------------------------------------- tables in */

/// "24/12/2026", "2026-12-24", "24.12.26", "24 dicembre 2026", with an hour after it or not.
fn written(t: &str, month_first: bool) -> Option<(NaiveDate, Option<NaiveTime>, bool)> {
    let t = t.trim().to_lowercase();
    if t.len() > 60 || t.is_empty() {
        return None;
    }
    const MONTHS: [&[&str]; 12] = [&["jan", "gen"], &["feb"], &["mar"], &["apr"], &["may", "mag"], &["jun", "giu"], &["jul", "lug"], &["aug", "ago"], &["sep", "set"], &["oct", "ott", "okt"], &["nov"], &["dec", "dic", "dez"]];
    let words: Vec<&str> = t.split([' ', ',', 't', '/', '-', '.', '\u{a0}']).filter(|w| !w.is_empty()).collect();
    let time = t.split([' ', 't', ',']).find_map(|w| {
        let (h, m) = w.split_once(':')?;
        NaiveTime::from_hms_opt(h.parse().ok()?, m.get(..2)?.parse().ok()?, 0)
    });
    let day = t.split([' ', ',']).next()?;
    let day = day.split('t').next().unwrap_or(day);
    let n: Vec<u32> = day.split(['/', '-', '.']).filter(|p| !p.is_empty()).map(|p| p.parse().ok()).collect::<Option<_>>().unwrap_or_default();
    let year = |y: u32| if y < 100 { 2000 + y as i32 } else { y as i32 };
    if let [a, b, c] = n[..] {
        let d = if a > 31 { NaiveDate::from_ymd_opt(a as i32, b, c) } else if month_first { NaiveDate::from_ymd_opt(year(c), a, b) } else { NaiveDate::from_ymd_opt(year(c), b, a) }?;
        return (1000..=9000).contains(&d.year()).then_some((d, time, true));
    }
    // 24 dicembre 2026, December 24 2026, 24-dic-26
    let at = words.iter().position(|w| w.len() >= 3 && w.chars().all(char::is_alphabetic) && MONTHS.iter().any(|m| m.iter().any(|x| w.starts_with(x))))?;
    let m = MONTHS.iter().position(|m| m.iter().any(|x| words[at].starts_with(x)))? as u32 + 1;
    let number = |w: &str| w.trim_end_matches(|c: char| c.is_alphabetic() || c == '°').parse::<u32>().ok();
    let d = at.checked_sub(1).and_then(|i| number(words[i])).filter(|d| (1..=31).contains(d)).or_else(|| words.get(at + 1).and_then(|w| number(w)).filter(|d| (1..=31).contains(d)))?;
    let y = words[at + 1..].iter().filter_map(|w| number(w)).find(|y| *y > 999 || (*y != d && *y > 12));
    let date = NaiveDate::from_ymd_opt(y.map_or(2024, year), m, d)?;
    Some((date, time, y.is_some()))
}

/// A list of names with a day beside each: a class list, a timetable of exams.
pub fn table(rows: &[Vec<String>], now: i64) -> Read {
    let mut out = Read { kind: "table", ..Default::default() };
    let wide = rows.iter().map(Vec::len).max().unwrap_or(0);
    let cell = |r: usize, c: usize| rows[r].get(c).map_or("", String::as_str);
    // In a column where a 13 or more comes second, the month comes first.
    let split = |t: &str| t.split(['/', '-', '.', ' ']).take(2).map(|p| p.parse::<u32>().ok()).collect::<Option<Vec<_>>>().filter(|v| v.len() == 2);
    let month_first = |c: usize| (0..rows.len()).filter_map(|r| split(cell(r, c))).any(|v| v[0] <= 12 && (13..=31).contains(&v[1])) && !(0..rows.len()).filter_map(|r| split(cell(r, c))).any(|v| (13..=31).contains(&v[0]) && v[1] <= 12);
    let good = |c: usize| (0..rows.len()).filter(|r| written(cell(*r, c), month_first(c)).is_some()).count();
    let Some(day) = (0..wide).max_by_key(|c| (good(*c), wide - c)).filter(|c| good(*c) > 0) else { return out };
    let first = month_first(day);
    let head = written(cell(0, day), first).is_none();
    let title = |c: usize| if head { cell(0, c).to_lowercase() } else { String::new() };
    let has = |c: usize, words: &[&str]| words.iter().any(|w| title(c).contains(w));
    let time = (0..wide).find(|c| *c != day && (usize::from(head)..rows.len()).any(|r| cell(r, *c).split_once(':').is_some_and(|(h, m)| h.len() <= 2 && h.parse::<u8>().is_ok() && m.len() >= 2)));
    let called: Vec<usize> = (0..wide).filter(|c| *c != day && Some(*c) != time).collect();
    let text = |c: &usize| (usize::from(head)..rows.len()).filter(|r| cell(*r, *c).chars().any(char::is_alphabetic)).count();
    let Some(name) = called.iter().copied().find(|c| has(*c, &["nome", "name", "evento", "event", "titolo", "title", "materia", "subject", "what"])).or_else(|| called.iter().copied().max_by_key(|c| (text(c), wide - c)).filter(|c| text(c) > 0)) else {
        out.skipped = rows.len();
        return out;
    };
    // First name and last name in two columns.
    let more = called.iter().copied().find(|c| *c != name && has(*c, &["cognome", "surname", "last name", "family"]));
    let place = called.iter().copied().find(|c| has(*c, &["luogo", "place", "dove", "where", "location", "aula", "room", "sede"]));
    let births = has(day, &["nascita", "birth", "compleanno", "nato", "bday"]) || (0..wide).any(|c| has(c, &["compleann"]));
    let today = DateTime::from_timestamp_millis(now).map_or(NaiveDate::MIN, |d| d.with_timezone(&Local).date_naive());
    for r in usize::from(head)..rows.len() {
        let Some((date, hour, year)) = written(cell(r, day), first) else {
            out.skipped += 1;
            continue;
        };
        let what = [Some(name), more].into_iter().flatten().map(|c| cell(r, c).trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" ");
        if what.is_empty() || out.found.len() >= MOST {
            out.skipped += 1;
            continue;
        }
        let hour = time.and_then(|c| written(&format!("2024-01-01 {}", cell(r, c)), false)).and_then(|w| w.1).or(hour).filter(|_| !births);
        // A day without a year is the next one that comes.
        let date = if year || births { date } else { (0..=8).filter_map(|n| date.with_year(today.year() + n)).find(|d| *d >= today).unwrap_or(date) };
        let plan = Plan {
            title: what.chars().take(120).collect(),
            category: if births { "birthday" } else { "personal" }.into(),
            date: date.to_string(),
            time: hour.map(|t| format!("{:02}:{:02}", t.hour(), t.minute())),
            repeat: if births { "yearly" } else { "none" }.into(),
            born: (births && year).then(|| date.to_string()),
            place: place.map_or(String::new(), |c| cell(r, c).chars().take(120).collect()),
            reminders: vec![0, 1440],
            ..Default::default()
        };
        match found(plan, now, false, String::new()) {
            Some(f) => out.found.push(f),
            None => out.skipped += 1,
        }
    }
    out
}

/* ----------------------------------------------------------- calendars out */

/// Lines of at most 75 bytes, never cut inside a letter.
fn put(out: &mut String, l: &str) {
    let mut long = 0;
    for c in l.chars() {
        if long + c.len_utf8() > 74 {
            out.push_str("\r\n ");
            long = 1;
        }
        out.push(c);
        long += c.len_utf8();
    }
    out.push_str("\r\n");
}
fn safe(t: &str) -> String {
    t.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace("\r\n", "\\n").replace(['\n', '\r'], "\\n")
}
const DAY: &str = "%Y%m%d";
const FULL: &str = "%Y%m%dT%H%M%S";

/// How a place moves its clocks in the years from `from` on, as a calendar has to be told.
fn clocks(z: Tz, from: i32) -> String {
    let offset = |t: i64| {
        let o = z.offset_from_utc_datetime(&DateTime::from_timestamp(t, 0).unwrap_or_default().naive_utc());
        ((o.base_utc_offset() + o.dst_offset()).num_seconds(), !o.dst_offset().is_zero(), o.to_string())
    };
    let day = |y: i32| NaiveDate::from_ymd_opt(y, 1, 1).map_or(0, |d| d.and_time(NaiveTime::MIN).and_utc().timestamp());
    let sign = |s: i64| format!("{}{:02}{:02}", if s < 0 { '-' } else { '+' }, s.abs() / 3600, s.abs() % 3600 / 60);
    let (a, b) = (day(from - 1), day(from + 12));
    let mut out = format!("BEGIN:VTIMEZONE\r\nTZID:{}\r\n", z.name());
    let part = |out: &mut String, summer: bool, before: i64, after: i64, name: &str, at: &[i64]| {
        let kind = if summer { "DAYLIGHT" } else { "STANDARD" };
        out.push_str(&format!("BEGIN:{kind}\r\n"));
        for (i, t) in at.iter().enumerate() {
            let t = DateTime::from_timestamp(t + before, 0).unwrap_or_default().naive_utc().format(FULL);
            out.push_str(&format!("{}:{t}\r\n", if i == 0 { "DTSTART" } else { "RDATE" }));
        }
        out.push_str(&format!("TZOFFSETFROM:{}\r\nTZOFFSETTO:{}\r\nTZNAME:{name}\r\nEND:{kind}\r\n", sign(before), sign(after)));
    };
    let first = offset(a);
    part(&mut out, first.1, first.0, first.0, &first.2, &[a]);
    // The same change comes back every year: one part, with all its days.
    let mut changes: Vec<((bool, i64, i64, String), Vec<i64>)> = Vec::new();
    let (mut t, mut was) = (a, first);
    while t < b {
        let next = t + 86_400;
        let now = offset(next);
        if (now.0, now.1) != (was.0, was.1) {
            let (mut lo, mut hi) = (t, next);
            while hi - lo > 1 {
                let m = (lo + hi) / 2;
                if (offset(m).0, offset(m).1) == (was.0, was.1) { lo = m } else { hi = m }
            }
            let key = (now.1, was.0, now.0, now.2.clone());
            match changes.iter_mut().find(|(k, _)| *k == key) {
                Some((_, v)) => v.push(hi),
                None => changes.push((key, vec![hi])),
            }
        }
        was = now;
        t = next;
    }
    for ((summer, before, after, name), at) in &changes {
        part(&mut out, *summer, *before, *after, name, at);
    }
    out.push_str("END:VTIMEZONE\r\n");
    out
}

/// One of the countdowns, with what makes it the same one the next time it is read.
pub struct Out<'a> {
    pub id: &'a str,
    pub plan: &'a Plan,
}
/// A calendar file with these countdowns, their reminders and the other dates that belong to them.
pub fn write(list: &[Out<'_>], now: DateTime<Utc>) -> String {
    let mut body = String::new();
    let mut zones: Vec<(Tz, i32)> = Vec::new();
    for o in list {
        let p = o.plan;
        let (Ok(date), Ok(back)) = (when::date(&p.date), Repeat::parse(&p.repeat)) else { continue };
        let time = p.time.as_deref().and_then(|t| when::time(t).ok());
        let zone = p.zone.as_deref().filter(|_| time.is_some()).and_then(|z| when::zone(z).ok());
        let ends = p.ends.as_deref().and_then(|d| when::date(d).ok());
        let mut one = |uid: String, title: &str, date: NaiveDate, time: Option<NaiveTime>, whole: bool| {
            put(&mut body, "BEGIN:VEVENT");
            put(&mut body, &format!("UID:{uid}@nx-count.nexus"));
            put(&mut body, &format!("DTSTAMP:{}Z", now.format(FULL)));
            let repeated = whole && back != Repeat::None;
            match (time, zone) {
                (None, _) => {
                    put(&mut body, &format!("DTSTART;VALUE=DATE:{}", date.format(DAY)));
                    put(&mut body, &format!("DTEND;VALUE=DATE:{}", date.succ_opt().unwrap_or(date).format(DAY)));
                    // Nobody is busy because it is a birthday.
                    put(&mut body, "TRANSP:TRANSPARENT");
                }
                (Some(t), Some(z)) if repeated => {
                    if !zones.iter().any(|(k, _)| *k == z) {
                        zones.push((z, date.year()));
                    }
                    put(&mut body, &format!("DTSTART;TZID={}:{}", z.name(), date.and_time(t).format(FULL)));
                }
                (Some(t), Some(z)) => {
                    let at = when::at(Some(z), date, Some(t)).and_then(DateTime::from_timestamp_millis).unwrap_or_default();
                    put(&mut body, &format!("DTSTART:{}Z", at.format(FULL)));
                }
                // The clock of whoever looks at it, as in NX COUNT.
                (Some(t), None) => put(&mut body, &format!("DTSTART:{}", date.and_time(t).format(FULL))),
            }
            if repeated {
                let day = date.day();
                let mut r = match back {
                    Repeat::Daily => "FREQ=DAILY".to_string(),
                    Repeat::Week5 => "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into(),
                    Repeat::Week6 => "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA".into(),
                    Repeat::Weekly => "FREQ=WEEKLY".into(),
                    // The 31st is the last day of a shorter month, and does not skip it.
                    Repeat::Monthly if day > 28 => format!("FREQ=MONTHLY;BYMONTHDAY={};BYSETPOS=-1", (28..=day).map(|d| d.to_string()).collect::<Vec<_>>().join(",")),
                    Repeat::Monthly => "FREQ=MONTHLY".into(),
                    Repeat::Yearly if (date.month(), day) == (2, 29) => "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1".into(),
                    Repeat::Yearly => "FREQ=YEARLY".into(),
                    Repeat::None => String::new(),
                };
                if let Some(e) = ends {
                    r.push_str(&match (time, zone) {
                        (None, _) => format!(";UNTIL={}", e.format(DAY)),
                        (Some(_), None) => format!(";UNTIL={}T235959", e.format(DAY)),
                        (Some(_), Some(z)) => format!(";UNTIL={}Z", when::at(Some(z), e, NaiveTime::from_hms_opt(23, 59, 59)).and_then(DateTime::from_timestamp_millis).unwrap_or_default().format(FULL)),
                    });
                }
                put(&mut body, &format!("RRULE:{r}"));
            }
            put(&mut body, &format!("SUMMARY:{}", safe(title)));
            if whole {
                if !p.place.is_empty() {
                    put(&mut body, &format!("LOCATION:{}", safe(&p.place)));
                }
                if !p.note.is_empty() {
                    put(&mut body, &format!("DESCRIPTION:{}", safe(&p.note)));
                }
                put(&mut body, &format!("CATEGORIES:{}", p.category.to_uppercase()));
                for m in &p.reminders {
                    let m = m - if time.is_none() { MORNING } else { 0 };
                    let (sign, m) = (if m > 0 { "-" } else { "" }, m.abs());
                    let (d, h, min) = (m / 1440, m % 1440 / 60, m % 60);
                    let t = [(h, 'H'), (min, 'M')].iter().filter(|(n, _)| *n > 0).map(|(n, k)| format!("{n}{k}")).collect::<String>();
                    let text = match (d, t.is_empty()) {
                        (0, true) => "PT0S".to_string(),
                        (0, false) => format!("{sign}PT{t}"),
                        (d, true) => format!("{sign}P{d}D"),
                        (d, false) => format!("{sign}P{d}DT{t}"),
                    };
                    for l in ["BEGIN:VALARM", "ACTION:DISPLAY"] {
                        put(&mut body, l);
                    }
                    put(&mut body, &format!("DESCRIPTION:{}", safe(title)));
                    put(&mut body, &format!("TRIGGER:{text}"));
                    put(&mut body, "END:VALARM");
                }
            }
            put(&mut body, "END:VEVENT");
        };
        one(o.id.to_string(), &p.title, date, time, true);
        for (i, s) in p.stops.iter().enumerate() {
            if let Ok(d) = when::date(&s.date) {
                let name = [p.title.as_str(), s.title.as_str()].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(": ");
                one(format!("{}-{}", o.id, i + 1), &name, d, s.time.as_deref().and_then(|t| when::time(t).ok()), false);
            }
        }
    }
    let mut out = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//NEXUS//NX COUNT//EN\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:NX COUNT\r\n");
    zones.iter().for_each(|(z, y)| out.push_str(&clocks(*z, *y)));
    out.push_str(&body);
    out.push_str("END:VCALENDAR\r\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }
    const NOW: &str = "2026-12-24T12:00:00Z";
    fn read(t: &str) -> Read {
        calendar(t.replace('\n', "\r\n").as_bytes(), ms(NOW))
    }
    fn event(body: &str) -> Found {
        let mut r = read(&format!("BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:1\nSUMMARY:X\n{body}\nEND:VEVENT\nEND:VCALENDAR\n"));
        assert_eq!(r.found.len(), 1, "{body}");
        r.found.remove(0)
    }

    #[test]
    fn a_calendar_as_google_writes_it() {
        let r = read("BEGIN:VCALENDAR
PRODID:-//Google Inc//Google Calendar 70.9054//EN
VERSION:2.0
X-WR-CALNAME:Scuola\\, classe 1E
X-WR-TIMEZONE:Europe/Rome
BEGIN:VTIMEZONE
TZID:Europe/Rome
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:gita
DTSTART;VALUE=DATE:20270412
DTEND;VALUE=DATE:20270417
SUMMARY:Gita a Praga
LOCATION:Praga\\, Cechia
DESCRIPTION:<b>Portare</b> il passaporto<br>e la giacca &amp\\; le scarpe
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-P1DT15H
DESCRIPTION:x
END:VALARM
BEGIN:VALARM
ACTION:EMAIL
TRIGGER:-P6DT15H
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:lezione
DTSTART;TZID=Asia/Tokyo:20260914T090000
DTEND;TZID=Asia/Tokyo:20260914T100000
RRULE:FREQ=WEEKLY;UNTIL=20270604T215959Z;BYDAY=MO
SUMMARY:Lezione con Kenji\\; storia molto lunga del Giappone dalle origini fino ai gior
 ni nostri
END:VEVENT
BEGIN:VEVENT
UID:annullata
DTSTART:20270101T100000Z
STATUS:CANCELLED
SUMMARY:Non c'è più
END:VEVENT
BEGIN:VEVENT
UID:vecchia
DTSTART:20250101T100000Z
SUMMARY:Passata
END:VEVENT
END:VCALENDAR
");
        assert_eq!((r.name.as_deref(), r.skipped, r.found.len()), (Some("Scuola, classe 1E"), 1, 3));
        let g = &r.found[0];
        assert_eq!((g.plan.title.as_str(), g.plan.date.as_str(), g.plan.time.as_deref(), g.plan.place.as_str()), ("Gita a Praga", "2027-04-12", None, "Praga, Cechia"));
        assert_eq!((g.plan.stops[0].title.as_str(), g.plan.stops[0].date.as_str()), ("Last day", "2027-04-16"));
        assert!(g.plan.note.contains("Portare") && g.plan.note.contains("giacca & le scarpe") && !g.plan.note.contains('<'), "{}", g.plan.note);
        // The day before at nine, and six days... as the phone has them.
        assert_eq!(g.plan.reminders, [1440 + 1440, 7 * 1440]);
        let l = &r.found[1];
        assert_eq!((l.plan.repeat.as_str(), l.plan.ends.as_deref(), l.plan.zone.as_deref(), l.plan.time.as_deref()), ("weekly", Some("2027-05-31"), Some("Asia/Tokyo"), Some("09:00")));
        assert_eq!((l.date.as_str(), l.own_rule), ("2026-12-28", false));
        assert!(l.plan.title.ends_with("fino ai giorni nostri"), "{}", l.plan.title);
        assert!(r.found[2].past);
    }

    #[test]
    fn a_letter_cut_in_two_and_names_of_outlook() {
        let mut b = b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;TZID=\"W. Europe Standard Time\":20270610T183000\r\nSUMMARY:Citt".to_vec();
        let a = "à".as_bytes();
        b.push(a[0]);
        b.extend(b"\r\n ");
        b.push(a[1]);
        b.extend(b" aperta\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Casa di Anna:20270610T183000\r\nSUMMARY:Y\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=/freeassociation.sourceforge.net/America/New_York:20270610T183000\r\nSUMMARY:Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
        let r = calendar(&b, ms(NOW));
        assert_eq!(r.found[0].plan.title, "Città aperta");
        assert_eq!(r.found[0].at_ms, ms("2027-06-10T18:30:00+02:00"));
        assert_eq!(r.found[2].at_ms, ms("2027-06-10T18:30:00-04:00"));
        assert_eq!(r.strange.iter().collect::<Vec<_>>(), ["Casa di Anna"]);
    }

    #[test]
    fn rows_that_nx_count_has_and_rows_it_does_not() {
        let same = |rule: &str, back: &str| {
            let f = event(&format!("DTSTART;VALUE=DATE:20260907\nRRULE:{rule}"));
            assert_eq!((f.plan.repeat.as_str(), f.own_rule), (back, false), "{rule}");
        };
        same("FREQ=DAILY", "daily");
        same("FREQ=WEEKLY;BYDAY=MO", "weekly");
        same("FREQ=WEEKLY;WKST=SU;BYDAY=MO,TU,WE,TH,FR", "week5");
        same("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR,SA", "week6");
        same("FREQ=MONTHLY;BYMONTHDAY=7", "monthly");
        same("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=7;INTERVAL=1", "yearly");
        let next = |start: &str, rule: &str, day: &str| {
            let f = event(&format!("DTSTART;VALUE=DATE:{start}\nRRULE:{rule}"));
            assert_eq!((f.plan.repeat.as_str(), f.own_rule, f.date.as_str()), ("none", true, day), "{rule}");
        };
        next("20260907", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2026-12-28");
        next("20260907", "FREQ=WEEKLY;BYDAY=MO,TH", "2026-12-28");
        next("20260907", "FREQ=MONTHLY;BYDAY=1MO", "2027-01-04");
        next("20260925", "FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25");
        next("20260131", "FREQ=MONTHLY", "2026-12-31");
        next("20261031", "FREQ=MONTHLY;INTERVAL=4", "2027-10-31");
        next("20221124", "FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "2027-11-25");
        next("20260907", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-12-31");
        // Something nobody can count is taken as the date it begins on.
        let f = event("DTSTART;VALUE=DATE:20270907\nRRULE:FREQ=HOURLY");
        assert_eq!((f.plan.repeat.as_str(), f.own_rule, f.date.as_str()), ("none", true, "2027-09-07"));
        // Over after three times.
        let f = event("DTSTART;VALUE=DATE:20270105\nRRULE:FREQ=WEEKLY;COUNT=3");
        assert_eq!((f.plan.repeat.as_str(), f.plan.ends.as_deref()), ("weekly", Some("2027-01-19")));
        assert!(event("DTSTART;VALUE=DATE:20260105\nRRULE:FREQ=WEEKLY;COUNT=3").past);
    }

    #[test]
    fn a_day_left_out_and_one_that_was_moved() {
        let r = read("BEGIN:VCALENDAR
BEGIN:VEVENT
UID:a
DTSTART:20261005T100000
RRULE:FREQ=WEEKLY
EXDATE:20261228T100000,20270104T100000
SUMMARY:Corso
END:VEVENT
BEGIN:VEVENT
UID:a
RECURRENCE-ID:20270111T100000
DTSTART:20270113T150000
SUMMARY:Corso (spostato)
END:VEVENT
END:VCALENDAR
");
        assert_eq!(r.found.iter().map(|f| (f.plan.title.as_str(), f.date.as_str())).collect::<Vec<_>>(), [("Corso", "2027-01-18"), ("Corso (spostato)", "2027-01-13")]);
    }

    #[test]
    fn birthdays_of_a_phone() {
        let r = contacts("BEGIN:VCARD\r\nVERSION:3.0\r\nN:Conti;Anna;;;\r\nFN:Anna Conti\r\nBDAY:1990-05-12\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:4.0\r\nFN:Luca\r\nBDAY:--0229\r\nANNIVERSARY:20150620\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Pell=C3=A8;Ren=C3=A9=\r\n;;;\r\nBDAY:19881203\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Zia\r\nBDAY;X-APPLE-OMIT-YEAR=1604:1604-08-15\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Senza\r\nEND:VCARD\r\n".as_bytes(), ms(NOW));
        let l: Vec<_> = r.found.iter().map(|f| (f.plan.title.as_str(), f.plan.category.as_str(), f.date.as_str(), f.plan.born.as_deref())).collect();
        assert_eq!(l, [("Anna Conti", "birthday", "2027-05-12", Some("1990-05-12")), ("Luca", "birthday", "2027-02-28", None), ("Luca", "anniversary", "2027-06-20", None), ("René Pellè", "birthday", "2027-12-03", Some("1988-12-03")), ("Zia", "birthday", "2027-08-15", None)]);
        assert_eq!(r.skipped, 1);
    }

    #[test]
    fn a_table_with_days() {
        let t = |rows: &[&[&str]]| table(&rows.iter().map(|r| r.iter().map(|c| c.to_string()).collect()).collect::<Vec<_>>(), ms(NOW));
        let r = t(&[&["Nome", "Cognome", "Data di nascita"], &["Anna", "Conti", "12/05/2010"], &["Luca", "Neri", "3.11.2010"], &["Marta", "Blu", ""]]);
        assert_eq!(r.found.iter().map(|f| (f.plan.title.as_str(), f.plan.born.as_deref(), f.plan.repeat.as_str())).collect::<Vec<_>>(), [("Anna Conti", Some("2010-05-12"), "yearly"), ("Luca Neri", Some("2010-11-03"), "yearly")]);
        assert_eq!(r.skipped, 1);
        let r = t(&[&["Data", "Materia", "Ora", "Aula"], &["14/01/2027", "Verifica di storia", "10:15", "B12"], &["5 febbraio", "Diritto", "", ""], &["2027-03-02T00:00:00", "Inglese", "8:05", ""]]);
        assert_eq!(r.found.iter().map(|f| (f.plan.title.as_str(), f.plan.date.as_str(), f.plan.time.as_deref(), f.plan.place.as_str())).collect::<Vec<_>>(), [("Verifica di storia", "2027-01-14", Some("10:15"), "B12"), ("Diritto", "2027-02-05", None, ""), ("Inglese", "2027-03-02", Some("08:05"), "")]);
        // American: the month first, because there is a 25 in the second place.
        let r = t(&[&["12/25/2026", "Christmas"], &["01/02/2027", "Second of January"]]);
        assert_eq!(r.found.iter().map(|f| f.plan.date.as_str()).collect::<Vec<_>>(), ["2026-12-25", "2027-01-02"]);
        assert!(t(&[&["a", "b"], &["c", "d"]]).found.is_empty());
    }

    #[test]
    fn what_is_written_is_read_again_the_same() {
        let plan = |t: &str, date: &str, time: Option<&str>, zone: Option<&str>, repeat: &str, ends: Option<&str>, reminders: &[i64]| Plan {
            title: t.into(),
            category: "personal".into(),
            date: date.into(),
            time: time.map(Into::into),
            zone: zone.map(Into::into),
            repeat: repeat.into(),
            ends: ends.map(Into::into),
            reminders: reminders.to_vec(),
            note: "Riga uno\nriga due; con, segni \\ e un testo abbastanza lungo da dover essere spezzato: perché no? 🎉🎉🎉".into(),
            place: "Via Roma, 1".into(),
            ..Default::default()
        };
        let all = [
            plan("Un giorno solo", "2027-02-10", None, None, "none", None, &[0, 1440]),
            plan("Con l'ora", "2027-02-10", Some("18:30"), None, "none", None, &[0, 60, 90, 10_080]),
            plan("Ogni mattina", "2026-09-14", Some("07:45"), None, "week6", Some("2027-06-05"), &[]),
            plan("A Tokyo", "2027-03-01", Some("09:00"), Some("Asia/Tokyo"), "none", None, &[0]),
            plan("New York, ogni settimana", "2026-10-06", Some("20:00"), Some("America/New_York"), "weekly", Some("2027-05-25"), &[0]),
            plan("Fine mese", "2026-08-31", None, None, "monthly", None, &[0]),
            plan("Bisestile", "2024-02-29", None, None, "yearly", None, &[0]),
        ];
        let out = write(&all.iter().enumerate().map(|(i, p)| Out { id: ["a", "b", "c", "d", "e", "f", "g"][i], plan: p }).collect::<Vec<_>>(), DateTime::parse_from_rfc3339(NOW).unwrap().to_utc());
        assert!(out.split("\r\n").all(|l| l.len() <= 75), "lines are short");
        let r = calendar(out.as_bytes(), ms(NOW));
        assert_eq!((r.found.len(), r.skipped, r.name.as_deref()), (all.len(), 0, Some("NX COUNT")));
        for (f, p) in r.found.iter().zip(&all) {
            let c = super::super::coming(p, ms(NOW)).unwrap();
            assert_eq!((f.plan.title.as_str(), f.at_ms, f.own_rule), (p.title.as_str(), c.at, false));
            assert_eq!((&f.plan.repeat, &f.plan.note, &f.plan.place), (&p.repeat, &p.note, &p.place));
            // The end is the last day it comes, whatever day was written.
            if let Some(e) = &p.ends {
                assert!(f.plan.ends.as_ref().unwrap() <= e, "{}", p.title);
            }
            if !p.reminders.is_empty() {
                assert_eq!(f.plan.reminders, p.reminders, "{}", p.title);
            }
        }
    }

    /// Thousands of rules with the days another program found: `python3 qa/rules.py > file`, then NEXUS_RULES=file.
    #[test]
    fn the_same_days_as_another_program() {
        let Ok(f) = std::env::var("NEXUS_RULES") else { return };
        let list: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(f).unwrap()).unwrap();
        let mut wrong = 0;
        for x in &list {
            let (start, rule) = (when::date(x["start"].as_str().unwrap()).unwrap(), x["rule"].as_str().unwrap());
            let want: Vec<String> = serde_json::from_value(x["days"].clone()).unwrap();
            let r = Rule::parse(rule).unwrap_or_else(|| panic!("{rule}"));
            let mut got = Vec::new();
            r.each(start, |d| {
                got.push(d.to_string());
                got.len() < 40
            });
            if got != want {
                wrong += 1;
                if wrong <= 5 {
                    println!("{start} {rule}\n  here  {:?}\n  there {:?}", &got[..got.len().min(8)], &want[..want.len().min(8)]);
                }
            }
            // And the way NX COUNT counts them, where it says that it is the same.
            if let Some(p) = r.plain(start) {
                let back = Repeat::parse(p).unwrap();
                let ours: Vec<String> = (0..want.len() as u32).filter_map(|n| when::nth(start, back, n)).map(|d| d.to_string()).collect();
                if ours != want && !(p == "yearly" && start.day() == 29) {
                    wrong += 1;
                    println!("not {p}: {start} {rule}\n  {:?}\n  {:?}", &ours[..ours.len().min(6)], &want[..want.len().min(6)]);
                }
            }
        }
        println!("{} rules, {wrong} different", list.len());
        assert_eq!(wrong, 0);
    }
}
