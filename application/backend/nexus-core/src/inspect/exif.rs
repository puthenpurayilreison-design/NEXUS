//! What the camera wrote (EXIF), put into words. Read with `kamadak-exif`; the cleaner writes with code of its
//! own (tiff.rs), so what it leaves behind is always checked by somebody else.

use super::found::{Found, Group, KeyDate, Place, Sort, When, ZoneFrom, key_date, moment, plain};
use exif::{Context, Exif, Field as Raw, In, Tag, Value};

/// How a tag is called on the page, where it belongs, and what it tells about you.
fn known(tag: Tag, first: bool) -> Option<(&'static str, Group, Option<Sort>)> {
    use Group::{Camera, Image, Privacy, Technical};
    let (camera, device, author, time, place, id) = (Some(Sort::Camera), Some(Sort::Device), Some(Sort::Author), Some(Sort::Time), Some(Sort::Location), Some(Sort::Identifier));
    if tag.context() == Context::Gps {
        return Some((
            match tag.number() {
                1 => "Latitude, north or south",
                2 => "Latitude",
                3 => "Longitude, east or west",
                4 => "Longitude",
                5 => "Altitude, above or below the sea",
                6 => "Altitude",
                7 => "Time of the satellites",
                8 => "Satellites used",
                12 => "Unit of the speed",
                13 => "Speed",
                14 => "Kind of course",
                15 => "Course",
                16 => "Kind of direction",
                17 => "Direction of the camera",
                18 => "Map datum",
                19..=26 => "Destination",
                27 => "How the place was found",
                28 => "Name of the area",
                29 => "Date of the satellites",
                31 => "Precision of the place",
                _ => "Place, other detail",
            },
            Privacy,
            place,
        ));
    }
    Some(match tag {
        Tag::Make => ("Maker", Camera, device),
        Tag::Model => ("Model", Camera, device),
        Tag::LensMake => ("Maker of the lens", Camera, device),
        Tag::LensModel => ("Lens", Camera, device),
        Tag::LensSpecification => ("Range of the lens", Camera, camera),
        Tag::BodySerialNumber => ("Serial number of the camera", Privacy, id),
        Tag::LensSerialNumber => ("Serial number of the lens", Privacy, id),
        Tag::ImageUniqueID => ("Unique number of the picture", Privacy, id),
        Tag::CameraOwnerName => ("Owner of the camera", Privacy, author),
        Tag::Artist => ("Artist", Privacy, author),
        Tag::Copyright => ("Copyright", Privacy, author),
        Tag::Software => ("Software", Technical, Some(Sort::Software)),
        Tag::DateTime => ("Changed", Camera, time),
        Tag::DateTimeOriginal => ("Taken", Camera, time),
        Tag::DateTimeDigitized => ("Digitized", Camera, time),
        Tag::OffsetTime | Tag::OffsetTimeOriginal | Tag::OffsetTimeDigitized => ("Time zone", Camera, time),
        Tag::SubSecTime | Tag::SubSecTimeOriginal | Tag::SubSecTimeDigitized => ("Fraction of the second", Camera, time),
        Tag::PhotographicSensitivity | Tag::ISOSpeed | Tag::StandardOutputSensitivity | Tag::RecommendedExposureIndex => ("ISO", Camera, camera),
        Tag::FNumber => ("Aperture", Camera, camera),
        Tag::ExposureTime => ("Shutter speed", Camera, camera),
        Tag::FocalLength => ("Focal length", Camera, camera),
        Tag::FocalLengthIn35mmFilm => ("Focal length, as on 35 mm film", Camera, camera),
        Tag::ExposureBiasValue => ("Exposure correction", Camera, camera),
        Tag::ExposureProgram => ("Exposure program", Camera, camera),
        Tag::ExposureMode => ("Exposure mode", Camera, camera),
        Tag::MeteringMode => ("Metering", Camera, camera),
        Tag::Flash => ("Flash", Camera, camera),
        Tag::WhiteBalance => ("White balance", Camera, camera),
        Tag::LightSource => ("Light", Camera, camera),
        Tag::SceneCaptureType => ("Scene", Camera, camera),
        Tag::DigitalZoomRatio => ("Digital zoom", Camera, camera),
        Tag::SubjectDistance | Tag::SubjectDistanceRange => ("Distance of the subject", Camera, camera),
        Tag::SubjectArea | Tag::SubjectLocation => ("Where the subject is", Camera, camera),
        Tag::ApertureValue | Tag::MaxApertureValue | Tag::ShutterSpeedValue | Tag::BrightnessValue => ("Exposure, as measured", Camera, camera),
        Tag::Contrast | Tag::Saturation | Tag::Sharpness | Tag::GainControl | Tag::CustomRendered | Tag::SensingMethod | Tag::FileSource | Tag::SceneType | Tag::CompositeImage => ("How the camera worked", Camera, camera),
        Tag::ImageDescription => ("Description", Image, Some(Sort::Comment)),
        Tag::UserComment => ("Comment", Image, Some(Sort::Comment)),
        Tag::Orientation => ("Orientation", Image, None),
        Tag::ColorSpace => ("Colour space", Image, None),
        Tag::PixelXDimension | Tag::ImageWidth => ("Width", Image, None),
        Tag::PixelYDimension | Tag::ImageLength => ("Height", Image, None),
        Tag::XResolution | Tag::YResolution | Tag::ResolutionUnit => ("Print resolution", Image, None),
        Tag::MakerNote => ("Notes of the maker", Privacy, Some(Sort::Hidden)),
        Tag::RelatedSoundFile => ("Sound that belongs to it", Privacy, Some(Sort::Hidden)),
        Tag::ExifVersion | Tag::FlashpixVersion | Tag::ComponentsConfiguration | Tag::CompressedBitsPerPixel | Tag::YCbCrPositioning | Tag::InteroperabilityIndex | Tag::InteroperabilityVersion | Tag::Compression => ("Technical detail", Technical, None),
        _ if !first => return None,
        // Tags of the system: the name of the computer, and what Windows keeps for itself.
        t if t.context() == Context::Tiff => match t.number() {
            0x013C => ("Name of the computer", Privacy, id),
            0x9C9B => ("Title (Windows)", Image, Some(Sort::Comment)),
            0x9C9C => ("Comment (Windows)", Image, Some(Sort::Comment)),
            0x9C9D => ("Author (Windows)", Privacy, author),
            0x9C9E => ("Keywords (Windows)", Image, Some(Sort::Comment)),
            0x9C9F => ("Subject (Windows)", Image, Some(Sort::Comment)),
            0xC614 => ("Model (DNG)", Camera, device),
            0xC615 => ("Model, in the language of its country (DNG)", Camera, device),
            0xC62F => ("Serial number of the camera", Privacy, id),
            0xC630 => ("Range of the lens (DNG)", Camera, camera),
            0xC65D => ("Unique number of the raw photo", Privacy, id),
            0xC68B => ("Name of the original raw file", Privacy, id),
            0xC71B => ("Preview made on", Camera, time),
            0xC716..=0xC71A => ("Program that made the preview", Technical, Some(Sort::Software)),
            0xC634 => ("Private data of the camera (DNG)", Privacy, Some(Sort::Hidden)),
            // Some cameras write the words of the photo into the list of the picture.
            0x9003 | 0x9004 => ("Taken", Camera, time),
            0xA430..=0xA435 => ("Camera and lens", Privacy, id),
            _ => return None,
        },
        _ => return None,
    })
}

/// What a tag tells about you, for the cleaner. `Err` for a tag nobody here knows.
pub fn sort_of(context: Context, number: u16) -> Result<Option<Sort>, ()> {
    known(Tag(context, number), true).map(|x| x.2).ok_or(())
}

/// Words that Windows keeps as UTF-16 in a field of bytes.
fn wide(v: &Value) -> Option<String> {
    let Value::Byte(b) = v else { return None };
    let u: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect();
    Some(String::from_utf16_lossy(&u))
}
/// The comment has the name of its alphabet in front.
fn comment(v: &Value) -> Option<String> {
    let Value::Undefined(b, _) = v else { return None };
    let (head, rest) = b.split_at_checked(8)?;
    Some(match head {
        b"UNICODE\0" => {
            let le = rest.starts_with(&[0xFF, 0xFE]) || rest.get(1) == Some(&0);
            let u: Vec<u16> = rest.chunks_exact(2).map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) }).filter(|c| *c != 0xFEFF).collect();
            String::from_utf16_lossy(&u)
        }
        _ => crate::documents::decode(rest),
    })
}
/// Text as it was meant: most cameras write UTF-8 into fields made for ASCII.
fn ascii(v: &Value) -> Option<String> {
    let Value::Ascii(list) = v else { return None };
    Some(list.iter().map(|b| crate::documents::decode(b)).collect::<Vec<_>>().join(", "))
}

pub fn parse(data: Vec<u8>) -> Option<(Exif, bool)> {
    let mut r = exif::Reader::new();
    r.continue_on_error(true);
    let mut broken = false;
    r.read_raw(data)
        .or_else(|e| e.distill_partial_result(|errors| broken = !errors.is_empty()))
        .ok()
        .map(|x| (x, broken))
}

fn text(e: &Exif, tag: Tag) -> Option<String> {
    let f = e.get_field(tag, In::PRIMARY)?;
    let t = ascii(&f.value).unwrap_or_else(|| f.display_value().to_string());
    Some(plain(&t)).filter(|t| !t.is_empty())
}
/// Numbers, whichever way the camera wrote them: some phones write a place with signs, which the rules do not foresee.
fn numbers(v: &Value) -> Vec<Option<f64>> {
    let div = |n: f64, d: f64| (d != 0.0).then(|| n / d);
    match v {
        Value::Rational(v) => v.iter().map(|r| div(f64::from(r.num), f64::from(r.denom))).collect(),
        Value::SRational(v) => v.iter().map(|r| div(f64::from(r.num), f64::from(r.denom))).collect(),
        Value::Float(v) => v.iter().map(|x| Some(f64::from(*x))).collect(),
        Value::Double(v) => v.iter().map(|x| Some(*x)).collect(),
        Value::Short(v) => v.iter().map(|x| Some(f64::from(*x))).collect(),
        Value::Long(v) => v.iter().map(|x| Some(f64::from(*x))).collect(),
        Value::SLong(v) => v.iter().map(|x| Some(f64::from(*x))).collect(),
        _ => vec![],
    }
}
fn number(e: &Exif, tag: Tag) -> Option<f64> {
    numbers(&e.get_field(tag, In::PRIMARY)?.value).first().copied().flatten()
}
fn degrees(f: &Raw) -> Option<f64> {
    let v = numbers(&f.value);
    let part = |i: usize| v.get(i).copied().unwrap_or(Some(0.0));
    v.first()?;
    Some(part(0)? + part(1)? / 60.0 + part(2)? / 3600.0)
}

/// The point, only when it is a real one: a camera without a signal writes zeros.
pub fn place(e: &Exif) -> Option<Place> {
    let sign = |tag, minus: &str| text(e, tag).map(|t| if t.to_ascii_uppercase().starts_with(minus) { -1.0 } else { 1.0 }).unwrap_or(1.0);
    let lat = degrees(e.get_field(Tag::GPSLatitude, In::PRIMARY)?)? * sign(Tag::GPSLatitudeRef, "S");
    let lon = degrees(e.get_field(Tag::GPSLongitude, In::PRIMARY)?)? * sign(Tag::GPSLongitudeRef, "W");
    if !lat.is_finite() || !lon.is_finite() || lat.abs() > 90.0 || lon.abs() > 180.0 || (lat == 0.0 && lon == 0.0) {
        return None;
    }
    let below = matches!(e.get_field(Tag::GPSAltitudeRef, In::PRIMARY).map(|f| &f.value), Some(Value::Byte(b)) if b.first() == Some(&1));
    Some(Place {
        lat,
        lon,
        altitude: number(e, Tag::GPSAltitude).map(|a| if below { -a } else { a }),
        direction: number(e, Tag::GPSImgDirection).filter(|d| (0.0..=360.0).contains(d)),
        direction_ref: text(e, Tag::GPSImgDirectionRef).map(|r| if r.to_ascii_uppercase().starts_with('M') { "magnetic north".into() } else { "true north".into() }),
        accuracy_m: number(e, Tag::GPSHPositioningError),
        at: satellites(e).map(|t| t.format("%Y-%m-%dT%H:%M:%S").to_string()),
        source: "EXIF GPS".into(),
    })
}

/// The time of the satellites is always the one of Greenwich.
fn satellites(e: &Exif) -> Option<chrono::NaiveDateTime> {
    let (day, _) = moment(&text(e, Tag::GPSDateStamp)?)?;
    let v = numbers(&e.get_field(Tag::GPSTimeStamp, In::PRIMARY)?.value);
    let (h, m, s) = ((*v.first()?)?, (*v.get(1)?)?, (*v.get(2)?)?);
    if h >= 24.0 || m >= 60.0 {
        return None;
    }
    chrono::NaiveDate::parse_from_str(day.get(..10)?, "%Y-%m-%d").ok()?.and_hms_opt(h as u32, m as u32, (s as u32).min(59))
}

/// The zone from the difference between the clock of the camera and the satellites: real zones are whole quarters of an hour.
fn worked_out(taken: &str, sat: chrono::NaiveDateTime) -> Option<String> {
    let t = chrono::NaiveDateTime::parse_from_str(taken, "%Y-%m-%dT%H:%M:%S").ok()?;
    let min = (t - sat).num_seconds() as f64 / 60.0;
    let quarter = (min / 15.0).round() * 15.0;
    // The place can be some minutes older than the photo: more than six, and it would be a guess.
    if (min - quarter).abs() > 6.0 || !(-720.0..=840.0).contains(&quarter) {
        return None;
    }
    let q = quarter as i64;
    Some(format!("{}{:02}:{:02}", if q < 0 { '-' } else { '+' }, q.abs() / 60, q.abs() % 60))
}

/// Everything in one block of EXIF. `from` is where it was, for the names of the sources.
pub fn read(data: Vec<u8>, found: &mut Found) -> Option<Exif> {
    let size = data.len();
    let Some((e, broken)) = parse(data) else {
        found.note("warn", "The data of the camera (EXIF) is there, but damaged: it cannot be read.");
        return None;
    };
    if broken {
        found.note("info", "Part of the data of the camera (EXIF) is damaged. What could be read is shown.");
    }
    let mut thumb = false;
    for f in e.fields() {
        let first = f.ifd_num == In::PRIMARY;
        if !first {
            thumb |= f.tag == Tag::JPEGInterchangeFormat || f.tag == Tag::Compression;
            continue;
        }
        let (label, group, sort) = known(f.tag, first).unwrap_or(("Other field", Group::Technical, None));
        let name = match f.tag.description() {
            Some(_) => format!("EXIF {} (0x{:04X})", f.tag, f.tag.number()),
            None => format!("EXIF 0x{:04X}", f.tag.number()),
        };
        let raw = match (&f.tag, &f.value) {
            (&Tag::MakerNote, Value::Undefined(b, _)) => super::found::bytes_text(b.len() as u64),
            (&Tag::UserComment, v) => comment(v).unwrap_or_default(),
            (t, v) if t.context() == Context::Tiff && (0x9C9B..=0x9C9F).contains(&t.number()) => wide(v).unwrap_or_default(),
            // Blocks of their own, read elsewhere: XMP, IPTC, Photoshop, ICC.
            (t, Value::Byte(b) | Value::Undefined(b, _)) if t.context() == Context::Tiff && b.len() > 64 => super::found::bytes_text(b.len() as u64),
            (_, v) => ascii(v).unwrap_or_else(|| cut_list(&f.display_value().to_string())),
        };
        let meaning = (f.tag != Tag::MakerNote && !matches!(f.value, Value::Ascii(_))).then(|| cut_list(&f.display_value().with_unit(&e).to_string()));
        found.say(format!("exif.{}.{:04x}", ctx(f.tag), f.tag.number()), group, label, &name, raw, meaning, sort);
    }
    if thumb {
        found.add("exif.thumbnail", Group::Privacy, "Small picture inside", "EXIF IFD1", "A second, small copy of the photo", Some(Sort::Thumbnail));
    }
    found.add("exif.size", Group::Technical, "Size of the camera data", "EXIF", super::found::bytes_text(size as u64), None);

    let (make, model) = (text(&e, Tag::Make), text(&e, Tag::Model));
    for (label, v, tag) in [("Maker", &make, "EXIF Make"), ("Model", &model, "EXIF Model")] {
        if let Some(v) = v {
            found.device(label, v, tag);
        }
    }
    for (label, tag, source) in [("Lens", Tag::LensModel, "EXIF LensModel"), ("Software", Tag::Software, "EXIF Software")] {
        if let Some(v) = text(&e, tag) {
            found.device(label, &v, source);
        }
    }
    for (label, tag, source) in [("Photographer", Tag::Artist, "EXIF Artist"), ("Owner of the camera", Tag::CameraOwnerName, "EXIF CameraOwnerName"), ("Copyright", Tag::Copyright, "EXIF Copyright")] {
        if let Some(v) = text(&e, tag) {
            found.author(label, &v, source);
        }
    }

    let sat = satellites(&e);
    for (role, tag, zone, source) in [
        (When::Captured, Tag::DateTimeOriginal, Tag::OffsetTimeOriginal, "EXIF DateTimeOriginal"),
        (When::Digitized, Tag::DateTimeDigitized, Tag::OffsetTimeDigitized, "EXIF DateTimeDigitized"),
        (When::Modified, Tag::DateTime, Tag::OffsetTime, "EXIF DateTime"),
    ] {
        let Some(mut d) = text(&e, tag).and_then(|t| key_date(role, &t, source)) else { continue };
        if let Some((_, Some(z))) = text(&e, zone).and_then(|z| moment(&format!("2000-01-01T00:00:00{z}"))) {
            d.zone = Some(z);
            d.zone_from = ZoneFrom::Written;
        } else if role == When::Captured
            && let Some(z) = sat.and_then(|s| worked_out(&d.at, s))
        {
            d.zone = Some(z);
            d.zone_from = ZoneFrom::Worked;
        }
        found.date(d);
    }
    if let Some(s) = sat {
        found.date(KeyDate {
            role: When::Gps,
            at: s.format("%Y-%m-%dT%H:%M:%S").to_string(),
            zone: Some("+00:00".into()),
            zone_from: ZoneFrom::Utc,
            source: "EXIF GPS".into(),
        });
    }
    if let Some(p) = place(&e) {
        found.key.place.get_or_insert(p);
    } else if e.get_field(Tag::GPSLatitude, In::PRIMARY).is_some() {
        found.note("info", "There is a place in the camera data, but it is empty or not a real point. Cameras without a signal write that.");
    }
    Some(e)
}

fn ctx(t: Tag) -> &'static str {
    match t.context() {
        Context::Tiff => "tiff",
        Context::Exif => "exif",
        Context::Gps => "gps",
        _ => "interop",
    }
}

/// Tables of the camera can have thousands of numbers.
fn cut_list(s: &str) -> String {
    if s.len() <= 300 {
        return s.trim_matches('"').to_string();
    }
    let n = s.split(',').count();
    let head: String = s.chars().take(120).collect();
    format!("{}… ({n} values)", head.trim_start_matches('"'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_zone_is_worked_out_only_when_it_can_be() {
        let sat = chrono::NaiveDate::from_ymd_opt(2024, 6, 1).unwrap().and_hms_opt(10, 33, 5).unwrap();
        assert_eq!(worked_out("2024-06-01T12:33:21", sat).as_deref(), Some("+02:00"));
        assert_eq!(worked_out("2024-06-01T16:03:21", sat).as_deref(), Some("+05:30"));
        assert_eq!(worked_out("2024-06-01T03:36:21", sat).as_deref(), Some("-07:00"));
        assert_eq!(worked_out("2024-06-01T12:41:00", sat), None, "eight minutes off is not a zone");
        assert_eq!(worked_out("2024-06-03T12:33:21", sat), None, "another day is another place");
    }
}
