//! What goes into a code: a date for the calendar, a ready message, a bank transfer. Each is written the way phones and the apps
//! of banks read it, and refused with a reason when they could not.
use crate::error::{NexusError, NexusResult};
use chrono::{Duration, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

fn no<T>(m: impl Into<String>) -> NexusResult<T> {
    Err(NexusError::Validation(m.into()))
}
/// What it holds, and what it is called in the list.
type Made = NexusResult<(String, String)>;

/// A date for the calendar of the phone (iCalendar, RFC 5545). The hours are those of the place: who scans a poster in Ravenna
/// means the clock of Ravenna, so no time zone is written.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Event {
    pub title: String,
    /// `2026-12-24T18:00`, or only the day.
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub place: String,
    pub note: String,
}
impl Event {
    pub fn write(&self) -> Made {
        let title = self.title.trim();
        if title.is_empty() {
            return no("What happens? Write a title.");
        }
        let day = |t: &str| NaiveDate::parse_from_str(t.get(..10).unwrap_or(t), "%Y-%m-%d").ok();
        let time = |t: &str| ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S"].iter().find_map(|f| NaiveDateTime::parse_from_str(t.trim(), f).ok());
        let when = if self.all_day {
            let Some(from) = day(self.start.trim()) else { return no("When is it? Choose the day.") };
            let last = day(self.end.trim()).unwrap_or(from);
            if last < from {
                return no("It ends before it begins.");
            }
            // The day after the last one, as calendars count.
            format!("DTSTART;VALUE=DATE:{}\nDTEND;VALUE=DATE:{}\n", from.format("%Y%m%d"), (last + Duration::days(1)).format("%Y%m%d"))
        } else {
            let Some(from) = time(&self.start) else { return no("When does it begin? Choose the day and the hour.") };
            let end = match time(&self.end) {
                Some(e) if e < from => return no("It ends before it begins."),
                Some(e) => format!("DTEND:{}\n", e.format("%Y%m%dT%H%M%S")),
                None => String::new(),
            };
            format!("DTSTART:{}\n{end}", from.format("%Y%m%dT%H%M%S"))
        };
        let line = |name: &str, v: &str| if v.trim().is_empty() { String::new() } else { format!("{name}:{}\n", ical(v.trim())) };
        let body = format!("BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:{}\n{when}{}{}END:VEVENT\nEND:VCALENDAR", ical(title), line("LOCATION", &self.place), line("DESCRIPTION", &self.note));
        Ok((body, title.to_string()))
    }
}
fn ical(t: &str) -> String {
    t.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace("\r\n", "\\n").replace('\n', "\\n")
}

/// A message with its words ready: a text message, or WhatsApp.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Message {
    pub to: String,
    pub text: String,
}
impl Message {
    pub fn sms(&self) -> Made {
        let to: String = self.to.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect();
        if to.chars().filter(char::is_ascii_digit).count() < 3 {
            return no("Write the number it goes to.");
        }
        Ok((format!("SMSTO:{to}:{}", self.text.trim()), self.to.trim().to_string()))
    }
    pub fn whatsapp(&self) -> Made {
        let raw = self.to.trim();
        let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
        // Its address wants the number as it is dialled from abroad.
        let number = if raw.starts_with('+') { digits.clone() } else if let Some(n) = digits.strip_prefix("00") { n.to_string() } else { String::new() };
        if !(8..=15).contains(&number.len()) {
            return no("Write the number with its country in front: +39 333 1234567.");
        }
        let text = self.text.trim();
        Ok((format!("https://wa.me/{number}{}{}", if text.is_empty() { "" } else { "?text=" }, super::url_encode_simple(text)), raw.to_string()))
    }
}

/// A bank transfer in euro (EPC069-12, "SEPA Credit Transfer" code): the app of the bank fills in the form, the person confirms it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Pay {
    pub name: String,
    pub iban: String,
    pub bic: String,
    pub amount: String,
    pub reason: String,
}
/// How long the IBAN of each country is where such a transfer arrives.
const SEPA: &str = "AD24 AL28 AT20 BE16 BG22 CH21 CY28 CZ24 DE22 DK18 EE20 ES24 FI18 FR27 GB22 GI23 GR27 HR21 HU28 IE22 IS26 IT27 LI21 LT20 LU20 LV21 MC27 MD24 ME22 MK19 MT31 NL18 NO15 PL28 PT25 RO24 RS22 SE24 SI19 SK24 SM27 VA22";
/// The remainder that says whether a letter or a number is wrong: 1 when all is well (ISO 7064).
fn check(t: &str) -> Option<u32> {
    let (head, body) = (t.get(..4)?, t.get(4..)?);
    body.chars().chain(head.chars()).try_fold(0u32, |n, c| {
        let v = c.to_digit(36)?;
        Some(if v < 10 { (n * 10 + v) % 97 } else { (n * 100 + v) % 97 })
    })
}
pub fn iban(raw: &str) -> NexusResult<String> {
    let t: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_uppercase();
    if t.is_empty() {
        return no("Write the IBAN of who gets the money.");
    }
    let Some(long) = t.get(..2).and_then(|c| SEPA.split(' ').find(|s| s.starts_with(c))).and_then(|s| s[2..].parse::<usize>().ok()) else {
        return no("An IBAN begins with the letters of a country, like IT or DE. Outside Europe this code does not work.");
    };
    if t.len() != long || !t.chars().all(|c| c.is_ascii_alphanumeric()) {
        return no(format!("An IBAN from {} has {long} letters and numbers. This one has {}.", &t[..2], t.chars().count()));
    }
    if check(&t) != Some(1) {
        return no("This IBAN has a mistake: a letter or a number is wrong or in the wrong place.");
    }
    Ok(t)
}
/// "12,5", "1.234,50" and "1,234.50" are all amounts people write.
fn cents(raw: &str) -> Option<u64> {
    let t: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '€').collect();
    let at = t.rfind([',', '.']).filter(|i| (1..=2).contains(&(t.len() - i - 1)));
    let (whole, part) = at.map_or((t.as_str(), ""), |i| (&t[..i], &t[i + 1..]));
    let whole: String = whole.chars().filter(|c| !matches!(c, ',' | '.' | '\'')).collect();
    let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    if whole.is_empty() && part.is_empty() || !digits(&whole) || !digits(part) || whole.len() > 9 {
        return None;
    }
    Some(format!("0{whole}").parse::<u64>().ok()? * 100 + format!("{part:0<2}").parse::<u64>().ok()?)
}
impl Pay {
    pub fn write(&self) -> Made {
        let name = self.name.split_whitespace().collect::<Vec<_>>().join(" ");
        if name.is_empty() {
            return no("Who gets the money? Write the name as the bank knows it.");
        }
        if name.chars().count() > 70 {
            return no("The name may have 70 letters.");
        }
        let iban = iban(&self.iban)?;
        let bic: String = self.bic.split_whitespace().collect::<String>().to_uppercase();
        if !bic.is_empty() && !(matches!(bic.len(), 8 | 11) && bic.chars().all(|c| c.is_ascii_alphanumeric())) {
            return no("A BIC has 8 or 11 letters and numbers. It can be left out.");
        }
        let amount = if self.amount.trim().is_empty() {
            String::new()
        } else {
            match cents(&self.amount) {
                Some(0) => return no("The amount is zero. Leave it out, and who pays writes it."),
                Some(c) => format!("EUR{}.{:02}", c / 100, c % 100),
                None => return no("This is not an amount in euro. Write it like 12,50."),
            }
        };
        let reason = self.reason.split_whitespace().collect::<Vec<_>>().join(" ");
        // A reference with its own check number has a line of its own: "RF18 5390 0754 7034".
        let flat: String = reason.chars().filter(|c| *c != ' ').collect::<String>().to_uppercase();
        let formal = flat.starts_with("RF") && (5..=25).contains(&flat.len()) && check(&flat) == Some(1);
        if !formal && reason.chars().count() > 140 {
            return no("The reason may have 140 letters.");
        }
        let lines = ["BCD", "002", "1", "SCT", &bic, &name, &iban, &amount, "", if formal { &flat } else { "" }, if formal { "" } else { &reason }];
        let all = lines.join("\n").trim_end().to_string();
        if all.len() > 331 {
            return no("This is more than a bank app reads. Shorten the reason.");
        }
        Ok((all, if amount.is_empty() { name } else { format!("{name}, {} €", &amount[3..]) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_date_for_the_calendar() {
        let e = Event { title: "Cena, da Anna; porta il dolce".into(), start: "2026-12-24T20:00".into(), end: "2026-12-24T23:30".into(), place: "Via Roma 1, Ravenna".into(), note: "Citofono\nConti".into(), all_day: false };
        let (t, label) = e.write().unwrap();
        assert_eq!(t, "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Cena\\, da Anna\\; porta il dolce\nDTSTART:20261224T200000\nDTEND:20261224T233000\nLOCATION:Via Roma 1\\, Ravenna\nDESCRIPTION:Citofono\\nConti\nEND:VEVENT\nEND:VCALENDAR");
        assert_eq!(label, "Cena, da Anna; porta il dolce");
        let days = Event { title: "Gita".into(), start: "2026-12-31".into(), end: "2027-01-02".into(), all_day: true, ..Default::default() };
        assert!(days.write().unwrap().0.contains("DTSTART;VALUE=DATE:20261231\nDTEND;VALUE=DATE:20270103\n"));
        for bad in [Event { title: "x".into(), start: "2026-12-24T20:00".into(), end: "2026-12-24T19:00".into(), ..Default::default() }, Event { title: "x".into(), ..Default::default() }, Event { start: "2026-12-24T20:00".into(), ..Default::default() }] {
            assert!(bad.write().is_err());
        }
    }

    #[test]
    fn a_message_ready_to_go() {
        let m = |to: &str, text: &str| Message { to: to.into(), text: text.into() };
        assert_eq!(m("+39 333 123-4567", "Arrivo: alle 8").sms().unwrap().0, "SMSTO:+393331234567:Arrivo: alle 8");
        assert_eq!(m("+39 333 1234567", "Ciao, sono qui").whatsapp().unwrap().0, "https://wa.me/393331234567?text=Ciao%2C%20sono%20qui");
        assert_eq!(m("0039 3331234567", "").whatsapp().unwrap().0, "https://wa.me/393331234567");
        // Without its country nobody knows whose number it is.
        assert!(m("333 1234567", "x").whatsapp().is_err() && m("ab", "x").sms().is_err());
    }

    #[test]
    fn a_transfer_the_bank_understands() {
        // Examples published by the registries, not anybody's account.
        let p = |iban: &str, amount: &str, reason: &str| Pay { name: "Associazione Porto".into(), iban: iban.into(), amount: amount.into(), reason: reason.into(), bic: String::new() }.write();
        let (t, label) = p("IT60 X054 2811 1010 0000 0123 456", "1.234,5", "Quota gita 1E").unwrap();
        assert_eq!(t, "BCD\n002\n1\nSCT\n\nAssociazione Porto\nIT60X0542811101000000123456\nEUR1234.50\n\n\nQuota gita 1E");
        assert_eq!(label, "Associazione Porto, 1234.50 €");
        assert_eq!(p("DE89370400440532013000", "", "").unwrap().0, "BCD\n002\n1\nSCT\n\nAssociazione Porto\nDE89370400440532013000");
        assert!(p("DE89370400440532013000", "3", "RF18 5390 0754 7034").unwrap().0.ends_with("EUR3.00\n\nRF18539007547034"));
        for (i, a) in [("IT60X0542811101000000123457", "1"), ("IT60X054281110100000012345", "1"), ("US12345678901234", "1"), ("", "1"), ("DE89370400440532013000", "0"), ("DE89370400440532013000", "tre"), ("DE89370400440532013000", "1e5")] {
            assert!(p(i, a, "").is_err(), "{i} {a}");
        }
        assert_eq!(["12", "12,5", "12.50", "1.234,50", "1,234.50", "1'234.50 €", "0,01", ",5", "1.234"].map(cents), [Some(1200), Some(1250), Some(1250), Some(123450), Some(123450), Some(123450), Some(1), Some(50), Some(123400)]);
    }
}
