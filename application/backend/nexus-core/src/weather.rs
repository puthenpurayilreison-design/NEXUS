//! The weather of a place you choose, for Home. From Open-Meteo (open-meteo.com, CC BY 4.0): no account and no
//! key. It is asked only when a weather widget has a city, and only the coordinates of that city are sent,
//! never where this computer is.

use crate::error::{NexusError, NexusResult};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Asked again after this long. The forecast itself changes about once an hour.
const FRESH: Duration = Duration::from_secs(20 * 60);
/// Without a connection the last answer is still shown for this long, with its age.
const OLD: Duration = Duration::from_secs(12 * 3600);

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Place {
    pub name: String,
    pub region: String,
    pub country: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Clone)]
pub struct Weather {
    forecast: String,
    search: String,
    kept: Arc<Mutex<HashMap<(i64, i64), (Instant, Value)>>>,
}

fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or("").chars().take(80).collect()
}

impl Default for Weather {
    fn default() -> Self {
        Self::new()
    }
}

impl Weather {
    pub fn new() -> Self {
        // The tests of the page answer in place of Open-Meteo. Never in the program that is given out.
        let base = |real: &str| {
            std::env::var("NEXUS_WEATHER_API")
                .ok()
                .filter(|_| cfg!(debug_assertions))
                .unwrap_or_else(|| real.into())
        };
        Self {
            forecast: base("https://api.open-meteo.com/v1"),
            search: base("https://geocoding-api.open-meteo.com/v1"),
            kept: Arc::default(),
        }
    }

    async fn ask(&self, url: String, query: &[(&str, String)]) -> NexusResult<Value> {
        let away = |m: &str| NexusError::Network(m.into());
        let r = crate::http_client()
            .get(url)
            .query(query)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .map_err(|_| away("The weather service cannot be reached. Check the connection."))?;
        if r.status().as_u16() == 429 {
            return Err(away("The weather service asks to wait a little."));
        }
        if !r.status().is_success() {
            return Err(away("The weather service did not answer as expected."));
        }
        let body = r
            .bytes()
            .await
            .map_err(|_| away("The answer of the weather service was cut short."))?;
        if body.len() > 1024 * 1024 {
            return Err(away("The weather service did not answer as expected."));
        }
        serde_json::from_slice(&body)
            .map_err(|_| away("The weather service did not answer as expected."))
    }

    /// Places with this name.
    pub async fn find(&self, name: &str, language: &str) -> NexusResult<Vec<Place>> {
        let name = name.trim();
        if name.chars().count() < 2 {
            return Ok(vec![]);
        }
        let language: String = language
            .chars()
            .take_while(char::is_ascii_alphabetic)
            .take(3)
            .collect();
        let v = self
            .ask(
                format!("{}/search", self.search),
                &[
                    ("name", name.chars().take(80).collect()),
                    ("count", "8".into()),
                    (
                        "language",
                        if language.is_empty() {
                            "en".into()
                        } else {
                            language
                        },
                    ),
                    ("format", "json".into()),
                ],
            )
            .await?;
        Ok(places(&v))
    }

    /// Now, the next hours and the next days there.
    pub async fn at(&self, lat: f64, lon: f64) -> NexusResult<Value> {
        if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
            return Err(NexusError::Validation(
                "This place is not on the map.".into(),
            ));
        }
        let key = ((lat * 100.0).round() as i64, (lon * 100.0).round() as i64);
        let had = self.kept.lock().ok().and_then(|k| k.get(&key).cloned());
        if let Some((when, v)) = &had
            && when.elapsed() < FRESH
        {
            return Ok(aged(v, *when));
        }
        let asked = self
            .ask(
                format!("{}/forecast", self.forecast),
                &[
                    ("latitude", format!("{lat:.2}")),
                    ("longitude", format!("{lon:.2}")),
                    ("current", "temperature_2m,apparent_temperature,relative_humidity_2m,is_day,precipitation,weather_code,wind_speed_10m".into()),
                    ("hourly", "temperature_2m,weather_code,precipitation_probability,is_day".into()),
                    ("daily", "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max".into()),
                    ("timezone", "auto".into()),
                    ("forecast_days", "7".into()),
                ],
            )
            .await
            .and_then(|v| {
                sorted(&v).ok_or_else(|| {
                    NexusError::Network("The weather service did not answer as expected.".into())
                })
            });
        match asked {
            Ok(v) => {
                let now = Instant::now();
                if let Ok(mut k) = self.kept.lock() {
                    k.retain(|_, (t, _)| t.elapsed() < OLD);
                    k.insert(key, (now, v.clone()));
                }
                Ok(aged(&v, now))
            }
            // Better the weather of an hour ago, said so, than nothing.
            Err(e) => match had {
                Some((when, v)) if when.elapsed() < OLD => Ok(aged(&v, when)),
                _ => Err(e),
            },
        }
    }
}

fn aged(v: &Value, when: Instant) -> Value {
    let mut v = v.clone();
    v["age_s"] = json!(when.elapsed().as_secs());
    v
}

fn places(v: &Value) -> Vec<Place> {
    v["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            Some(Place {
                name: Some(text(r, "name")).filter(|n| !n.is_empty())?,
                region: text(r, "admin1"),
                country: text(r, "country"),
                lat: r["latitude"].as_f64()?,
                lon: r["longitude"].as_f64()?,
            })
        })
        .collect()
}

/// Only what is shown, in lists that belong together; `None` when the answer is another one.
fn sorted(v: &Value) -> Option<Value> {
    let now = &v["current"];
    now["temperature_2m"].as_f64()?;
    let (h, d) = (&v["hourly"], &v["daily"]);
    let time = now["time"].as_str()?;
    let hours: Vec<&Value> = h["time"].as_array()?.iter().collect();
    // From the hour that is running.
    let from = hours
        .iter()
        .rposition(|t| t.as_str().is_some_and(|t| t <= time))
        .unwrap_or(0);
    let hourly: Vec<Value> = (from..hours.len().min(from + 24))
        .map(|i| {
            json!({
                "time": h["time"][i], "temp": h["temperature_2m"][i], "code": h["weather_code"][i],
                "rain": h["precipitation_probability"][i], "day": h["is_day"][i].as_i64() != Some(0),
            })
        })
        .collect();
    let daily: Vec<Value> = (0..d["time"].as_array()?.len())
        .map(|i| {
            json!({
                "date": d["time"][i], "code": d["weather_code"][i], "max": d["temperature_2m_max"][i],
                "min": d["temperature_2m_min"][i], "rain": d["precipitation_probability_max"][i],
                "sunrise": d["sunrise"][i], "sunset": d["sunset"][i],
            })
        })
        .collect();
    Some(json!({
        "time": time, "zone": v["timezone"], "temp": now["temperature_2m"], "feels": now["apparent_temperature"],
        "humidity": now["relative_humidity_2m"], "wind": now["wind_speed_10m"], "code": now["weather_code"],
        "day": now["is_day"].as_i64() != Some(0), "hours": hourly, "days": daily,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_without_a_name_or_a_point_is_left_out() {
        let v = json!({ "results": [
            { "name": "Ravenna", "admin1": "Emilia-Romagna", "country": "Italia", "latitude": 44.41, "longitude": 12.2 },
            { "name": "", "latitude": 1.0, "longitude": 1.0 }, { "name": "Nowhere" } ] });
        let p = places(&v);
        assert_eq!(p.len(), 1);
        assert_eq!((p[0].region.as_str(), p[0].lat), ("Emilia-Romagna", 44.41));
        assert!(places(&json!({})).is_empty());
    }

    #[test]
    fn the_hours_begin_with_the_one_that_is_running() {
        let hours: Vec<String> = (0..48)
            .map(|h| format!("2026-12-{:02}T{:02}:00", 24 + h / 24, h % 24))
            .collect();
        let v = json!({
            "timezone": "Europe/Rome",
            "current": { "time": "2026-12-24T09:45", "temperature_2m": 6.4, "apparent_temperature": 3.9, "relative_humidity_2m": 88, "is_day": 1, "weather_code": 45, "wind_speed_10m": 7.2 },
            "hourly": { "time": hours, "temperature_2m": (0..48).collect::<Vec<_>>(), "weather_code": vec![3; 48], "precipitation_probability": vec![10; 48], "is_day": vec![0; 48] },
            "daily": { "time": ["2026-12-24"], "weather_code": [61], "temperature_2m_max": [9.1], "temperature_2m_min": [2.2], "sunrise": ["2026-12-24T07:47"], "sunset": ["2026-12-24T16:34"], "precipitation_probability_max": [70] },
        });
        let s = sorted(&v).unwrap();
        assert_eq!(s["hours"][0]["time"], "2026-12-24T09:00");
        assert_eq!(s["hours"].as_array().unwrap().len(), 24);
        assert_eq!(
            (s["days"][0]["max"].as_f64(), s["day"].as_bool()),
            (Some(9.1), Some(true))
        );
        assert!(sorted(&json!({ "error": true, "reason": "no" })).is_none());
    }
}
