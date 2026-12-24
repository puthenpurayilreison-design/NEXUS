//! XMP: the sheet of paper that programs keep inside pictures, PDFs and films. Names, dates, places, the history
//! of every change, and since 2023 also whether a machine made the picture.

use super::found::{Found, Group, Place, Sort, When, key_date};
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};
use std::collections::HashMap;

/// The names every program uses for the same things, whatever short name it gives them.
const NAMES: &[(&str, &str)] = &[
    ("http://purl.org/dc/elements/1.1/", "dc"),
    ("http://purl.org/dc/terms/", "dcterms"),
    ("http://ns.adobe.com/xap/1.0/", "xmp"),
    ("http://ns.adobe.com/xap/1.0/mm/", "xmpMM"),
    ("http://ns.adobe.com/xap/1.0/rights/", "xmpRights"),
    ("http://ns.adobe.com/xap/1.0/sType/ResourceEvent#", "stEvt"),
    ("http://ns.adobe.com/xap/1.0/sType/ResourceRef#", "stRef"),
    ("http://ns.adobe.com/exif/1.0/", "exif"),
    ("http://cipa.jp/exif/1.0/", "exifEX"),
    ("http://ns.adobe.com/exif/1.0/aux/", "aux"),
    ("http://ns.adobe.com/tiff/1.0/", "tiff"),
    ("http://ns.adobe.com/photoshop/1.0/", "photoshop"),
    ("http://ns.adobe.com/camera-raw-settings/1.0/", "crs"),
    ("http://ns.adobe.com/pdf/1.3/", "pdf"),
    ("http://ns.adobe.com/pdfx/1.3/", "pdfx"),
    ("http://www.aiim.org/pdfa/ns/id/", "pdfaid"),
    ("http://ns.adobe.com/xmp/1.0/DynamicMedia/", "xmpDM"),
    ("http://ns.google.com/photos/1.0/camera/", "GCamera"),
    ("http://ns.google.com/photos/1.0/container/", "Container"),
    ("http://ns.google.com/photos/1.0/image/", "GImage"),
    ("http://ns.google.com/photos/1.0/depthmap/", "GDepth"),
    ("http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/", "Iptc4xmpCore"),
    ("http://iptc.org/std/Iptc4xmpExt/2008-02-29/", "Iptc4xmpExt"),
    ("http://ns.useplus.org/ldf/xmp/1.0/", "plus"),
    ("http://ns.apple.com/faceinfo/1.0/", "apple-fi"),
    ("http://www.metadataworkinggroup.com/schemas/regions/", "mwg-rs"),
];

pub struct Prop {
    /// `dc:creator`, `xmpMM:History/stEvt:when`.
    pub path: String,
    pub value: String,
}

/// The sheet as a list. What is not well formed ends the list, and what came before stays.
pub fn props(xml: &str) -> Vec<Prop> {
    let mut r = Reader::from_str(xml.trim_start_matches('\u{feff}'));
    let mut names: HashMap<String, String> = HashMap::new();
    let mut stack: Vec<String> = vec![];
    let mut text = String::new();
    let mut out: Vec<Prop> = vec![];
    let mut put = |stack: &[String], last: Option<&str>, value: &str| {
        let value = value.trim();
        if value.is_empty() || out.len() >= 3000 {
            return;
        }
        // The frame of the sheet says nothing.
        let mut path: Vec<&str> = stack.iter().map(String::as_str).filter(|p| !p.starts_with("rdf:") && !matches!(*p, "x:xmpmeta" | "x:xapmeta") && !p.starts_with("xpacket")).collect();
        path.extend(last);
        if !path.is_empty() {
            out.push(Prop {
                path: path.join("/"),
                value: value.into(),
            });
        }
    };
    let open = |e: &BytesStart<'_>, names: &mut HashMap<String, String>| -> (String, Vec<(String, String)>) {
        let mut attrs = vec![];
        for a in e.attributes().with_checks(false).flatten() {
            let key = AsRef::<str>::as_ref(&a.key).to_string();
            let v = a.normalized_value(quick_xml::XmlVersion::Implicit1_0).map(|v| v.into_owned()).unwrap_or_default();
            if let Some(p) = key.strip_prefix("xmlns:") {
                let good = NAMES.iter().find(|(u, _)| *u == v).map_or(p, |(_, n)| *n);
                names.insert(p.to_string(), good.to_string());
            } else {
                attrs.push((key, v));
            }
        }
        let name = |raw: &str, names: &HashMap<String, String>| match raw.split_once(':') {
            Some((p, n)) => format!("{}:{n}", names.get(p).map_or(p, String::as_str)),
            None => raw.to_string(),
        };
        let tag = name(AsRef::<str>::as_ref(&e.name()), names);
        (tag, attrs.into_iter().map(|(k, v)| (name(&k, names), v)).collect())
    };
    loop {
        match r.read_event() {
            Ok(Event::Start(e)) => {
                let (tag, attrs) = open(&e, &mut names);
                stack.push(tag);
                for (k, v) in attrs.iter().filter(|(k, _)| !k.starts_with("rdf:") && !k.starts_with("xml:") && !matches!(k.as_str(), "x:xmptk" | "x:xaptk" | "about")) {
                    put(&stack, Some(k), v);
                }
                text.clear();
            }
            Ok(Event::Empty(e)) => {
                let (tag, attrs) = open(&e, &mut names);
                stack.push(tag);
                for (k, v) in &attrs {
                    if k == "rdf:resource" {
                        put(&stack, None, v);
                    } else if !k.starts_with("rdf:") && !k.starts_with("xml:") {
                        put(&stack, Some(k), v);
                    }
                }
                stack.pop();
            }
            Ok(Event::Text(t)) => text.push_str(&t.xml10_content()),
            Ok(Event::CData(t)) => text.push_str(&t.xml10_content()),
            Ok(Event::GeneralRef(g)) => text.push_str(&crate::documents::xml_entity(&g)),
            Ok(Event::End(_)) => {
                put(&stack, None, &text);
                text.clear();
                if stack.pop().is_none() {
                    break;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out
}

/// What a property is, by its last name.
pub fn known(path: &str) -> (&'static str, Group, Option<Sort>) {
    use Group::{Camera, Image, Privacy, Technical};
    let last = path.rsplit('/').next().unwrap_or(path);
    let (place, device, author, time, id, words) = (Some(Sort::Location), Some(Sort::Device), Some(Sort::Author), Some(Sort::Time), Some(Sort::Identifier), Some(Sort::Comment));
    if path.starts_with("Iptc4xmpExt:LocationCreated") || path.starts_with("Iptc4xmpExt:LocationShown") {
        return ("Place", Privacy, place);
    }
    if path.starts_with("mwg-rs:") || path.starts_with("apple-fi:") {
        return ("Faces that were marked", Privacy, Some(Sort::Hidden));
    }
    if path.starts_with("crs:") {
        return ("Development settings", Technical, Some(Sort::Software));
    }
    if path.starts_with("xmpMM:History") {
        return ("History of the changes", Privacy, if last.ends_with(":when") { time } else if last.ends_with(":softwareAgent") { Some(Sort::Software) } else { id });
    }
    if ["GCamera:", "Container:", "GImage:", "GDepth:"].iter().any(|p| path.starts_with(p)) {
        return ("Film, depth or second picture inside", Privacy, Some(Sort::Hidden));
    }
    match last {
        "dc:creator" | "tiff:Artist" => ("Author", Privacy, author),
        "dc:publisher" | "dc:contributor" => ("Publisher", Privacy, author),
        "dc:rights" | "xmpRights:Owner" | "xmpRights:UsageTerms" | "photoshop:Credit" | "photoshop:Source" | "photoshop:AuthorsPosition" | "photoshop:CaptionWriter" | "exifEX:CameraOwnerName" | "aux:OwnerName" => ("Author and rights", Privacy, author),
        "dc:title" | "photoshop:Headline" => ("Title", Image, words),
        "dc:description" | "exif:UserComment" | "photoshop:Instructions" => ("Description", Image, words),
        "dc:subject" | "photoshop:SupplementalCategories" | "pdf:Keywords" => ("Keyword", Image, words),
        "xmp:Rating" | "xmp:Label" | "photoshop:Urgency" => ("Rating", Image, words),
        "tiff:Make" => ("Maker", Camera, device),
        "tiff:Model" => ("Model", Camera, device),
        "aux:Lens" | "aux:LensInfo" | "aux:LensID" | "exifEX:LensModel" | "exifEX:LensMake" => ("Lens", Camera, device),
        "aux:SerialNumber" | "aux:LensSerialNumber" | "exifEX:BodySerialNumber" | "exifEX:LensSerialNumber" => ("Serial number", Privacy, id),
        "xmp:CreateDate" | "photoshop:DateCreated" | "exif:DateTimeOriginal" | "exif:DateTimeDigitized" | "xmp:ModifyDate" | "xmp:MetadataDate" | "tiff:DateTime" | "xmpDM:shotDate" => ("Date", Technical, time),
        "xmp:CreatorTool" | "pdf:Producer" | "tiff:Software" | "stEvt:softwareAgent" => ("Software", Technical, Some(Sort::Software)),
        "photoshop:City" | "photoshop:State" | "photoshop:Country" | "Iptc4xmpCore:Location" | "Iptc4xmpCore:CountryCode" => ("Place", Privacy, place),
        "xmpMM:DocumentID" | "xmpMM:InstanceID" | "xmpMM:OriginalDocumentID" | "stRef:documentID" | "stRef:instanceID" | "stRef:originalDocumentID" | "exif:ImageUniqueID" | "photoshop:DocumentAncestors" => ("Number that follows the file", Privacy, id),
        "Iptc4xmpExt:DigitalSourceType" => ("How the picture was made", Image, None),
        "dcterms:provenance" => ("Where its seal is", Privacy, id),
        l if l.starts_with("exif:GPS") => ("Place", Privacy, place),
        l if l.starts_with("exif:") || l.starts_with("exifEX:") || l.starts_with("aux:") => ("Camera detail", Camera, Some(Sort::Camera)),
        l if l.starts_with("Iptc4xmpCore:Ci") => ("Contact", Privacy, author),
        _ => ("Other field", Technical, None),
    }
}

/// A sheet with nothing on it.
pub const EMPTY: &str = "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?><x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"/></x:xmpmeta><?xpacket end=\"w\"?>";

/// A new sheet with what may stay of an old one, or nothing when nothing may. Only plain lines and lists are written
/// again: histories, faces and everything folded into each other goes.
pub fn left(xml: &str, choice: &super::tiff::Choice) -> Option<String> {
    let mut order: Vec<(String, Vec<String>)> = vec![];
    for p in props(xml) {
        let Some((short, _)) = p.path.split_once(':') else { continue };
        // What says that a PDF is made to last, and that a photo has bright colours, is no secret and is needed.
        let needed = matches!(short, "pdfaid" | "hdrgm" | "HDRGainMap");
        let known_name = needed || NAMES.iter().any(|n| n.1 == short);
        let sort = known(&p.path).2;
        let goes = !needed && (p.path.contains('/') || !known_name || sort.map_or(choice.whole(), |s| choice.has(s)));
        if goes {
            continue;
        }
        match order.iter_mut().find(|o| o.0 == p.path) {
            Some(o) => o.1.push(p.value),
            None => order.push((p.path, vec![p.value])),
        }
    }
    if order.is_empty() {
        return None;
    }
    let esc = |s: &str| quick_xml::escape::escape(s).into_owned();
    let mut spaces: Vec<&str> = order.iter().filter_map(|o| o.0.split_once(':')).map(|x| x.0).collect();
    spaces.sort_unstable();
    spaces.dedup();
    let mut out = String::from("<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?><x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\"");
    for s in spaces {
        let url = match s {
            "hdrgm" => "http://ns.adobe.com/hdr-gain-map/1.0/",
            "HDRGainMap" => "http://ns.apple.com/HDRGainMap/1.0/",
            s => NAMES.iter().find(|n| n.1 == s)?.0,
        };
        out.push_str(&format!(" xmlns:{s}=\"{url}\""));
    }
    out.push('>');
    for (path, values) in &order {
        let list = match path.as_str() {
            "dc:creator" => Some("Seq"),
            "dc:subject" => Some("Bag"),
            "dc:title" | "dc:description" | "dc:rights" => Some("Alt"),
            _ if values.len() > 1 => Some("Bag"),
            _ => None,
        };
        let inside = match list {
            None => esc(&values[0]),
            Some(kind) => {
                let items: String = values.iter().map(|v| if kind == "Alt" { format!("<rdf:li xml:lang=\"x-default\">{}</rdf:li>", esc(v)) } else { format!("<rdf:li>{}</rdf:li>", esc(v)) }).collect();
                format!("<rdf:{kind}>{items}</rdf:{kind}>")
            }
        };
        out.push_str(&format!("<{path}>{inside}</{path}>"));
    }
    out.push_str("</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end=\"w\"?>");
    Some(out)
}

/// `44,24.9N`, or `44,24,54N`: the way XMP writes a point.
fn degrees(s: &str) -> Option<f64> {
    let s = s.trim();
    let (body, side) = s.split_at_checked(s.len().checked_sub(1)?)?;
    let sign = match side.to_ascii_uppercase().as_str() {
        "N" | "E" => 1.0,
        "S" | "W" => -1.0,
        _ => return None,
    };
    let p: Vec<f64> = body.split(',').map(|x| x.trim().parse::<f64>().ok()).collect::<Option<_>>()?;
    let v = p.first()? + p.get(1).unwrap_or(&0.0) / 60.0 + p.get(2).unwrap_or(&0.0) / 3600.0;
    v.is_finite().then_some(v * sign)
}

/// The words of the IPTC list for how a picture came to be.
pub fn source_type(url: &str) -> Option<(&'static str, bool)> {
    Some(match url.rsplit('/').next()? {
        "trainedAlgorithmicMedia" => ("Made by a trained model (AI)", true),
        "compositeWithTrainedAlgorithmicMedia" => ("Partly made by a trained model (AI)", true),
        "algorithmicMedia" => ("Made by an algorithm, not trained on pictures", false),
        "digitalCapture" => ("Taken with a digital camera", false),
        "computationalCapture" => ("Taken with a camera that works the picture out", false),
        "negativeFilm" | "positiveFilm" | "print" => ("Scanned from film or paper", false),
        "minorHumanEdits" | "humanEdits" => ("Edited by a person", false),
        "compositeCapture" | "composite" | "compositeSynthetic" => ("Put together from several pictures", false),
        "virtualRecording" | "digitalCreation" | "digitalArt" | "softwareImage" => ("Made on a computer by a person", false),
        "screenCapture" => ("Picture of a screen", false),
        _ => return None,
    })
}

pub fn read(xml: &str, found: &mut Found) -> Vec<Prop> {
    let list = props(xml);
    let of = |p: &str| list.iter().find(|x| x.path == p).map(|x| x.value.as_str());
    for p in &list {
        let (label, group, sort) = known(&p.path);
        let meaning = source_type(&p.value).filter(|_| p.path.ends_with("DigitalSourceType")).map(|(t, _)| t.to_string());
        found.say(format!("xmp.{}", p.path), group, label, &format!("XMP {}", p.path), p.value.clone(), meaning, sort);
    }
    for (p, label) in [("dc:creator", "Creator"), ("tiff:Artist", "Artist"), ("photoshop:Credit", "Credit"), ("dc:rights", "Copyright"), ("aux:OwnerName", "Owner of the camera")] {
        for x in list.iter().filter(|x| x.path == p).take(6) {
            found.author(label, &x.value, &format!("XMP {p}"));
        }
    }
    for (p, label) in [("tiff:Make", "Maker"), ("tiff:Model", "Model"), ("aux:Lens", "Lens"), ("xmp:CreatorTool", "Software")] {
        if let Some(v) = of(p) {
            found.device(label, v, &format!("XMP {p}"));
        }
    }
    for (p, label) in [("Iptc4xmpCore:Location", "Place"), ("photoshop:City", "City"), ("photoshop:State", "Region"), ("photoshop:Country", "Country")] {
        if let Some(v) = of(p) {
            found.place_words(label, v, &format!("XMP {p}"));
        }
    }
    for (p, role) in [("exif:DateTimeOriginal", When::Captured), ("photoshop:DateCreated", When::Captured), ("xmp:CreateDate", When::Created), ("xmp:ModifyDate", When::Modified)] {
        if let Some(d) = of(p).and_then(|v| key_date(role, v, &format!("XMP {p}"))) {
            // What the camera itself wrote comes first.
            if !found.key.dates.iter().any(|x| x.role == role) {
                found.date(d);
            }
        }
    }
    if found.key.place.is_none()
        && let (Some(lat), Some(lon)) = (of("exif:GPSLatitude").and_then(degrees), of("exif:GPSLongitude").and_then(degrees))
        && (lat != 0.0 || lon != 0.0)
        && lat.abs() <= 90.0
        && lon.abs() <= 180.0
    {
        let ratio = |v: &str| v.split_once('/').and_then(|(a, b)| Some(a.parse::<f64>().ok()? / b.parse::<f64>().ok().filter(|b| *b != 0.0)?)).or_else(|| v.parse().ok());
        found.key.place = Some(Place {
            lat,
            lon,
            altitude: of("exif:GPSAltitude").and_then(ratio).map(|a| if of("exif:GPSAltitudeRef") == Some("1") { -a } else { a }),
            direction: of("exif:GPSImgDirection").and_then(ratio),
            direction_ref: None,
            accuracy_m: None,
            at: None,
            source: "XMP".into(),
        });
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;
    const SHEET: &str = r#"<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:q="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:mm="http://ns.adobe.com/xap/1.0/mm/" xmlns:e="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#" xmlns:x4="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
        xmp:CreatorTool="Adobe Photoshop 26.1" xmp:CreateDate="2024-06-01T12:33:21+02:00" exif:GPSLatitude="44,24.9N" exif:GPSLongitude="12,12.06E" x4:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia">
        <q:creator><rdf:Seq><rdf:li>Ada Rossi</rdf:li><rdf:li>Marco &amp; Co</rdf:li></rdf:Seq></q:creator>
        <mm:History><rdf:Seq><rdf:li e:action="saved" e:when="2024-06-02T09:00:00Z" e:softwareAgent="Lightroom"/></rdf:Seq></mm:History>
      </rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>"#;

    #[test]
    fn the_sheet_is_read_whatever_names_it_uses() {
        let p = props(SHEET);
        let of = |k: &str| p.iter().filter(|x| x.path == k).map(|x| x.value.clone()).collect::<Vec<_>>();
        assert_eq!(of("dc:creator"), ["Ada Rossi", "Marco & Co"]);
        assert_eq!(of("xmpMM:History/stEvt:softwareAgent"), ["Lightroom"]);
        let mut f = Found::new("x", "x.jpg", 1, super::super::kind::UNKNOWN, true);
        read(SHEET, &mut f);
        let place = f.key.place.unwrap();
        assert!((place.lat - 44.415).abs() < 1e-9 && (place.lon - 12.201).abs() < 1e-9);
        assert_eq!(f.key.dates[0].zone.as_deref(), Some("+02:00"));
        assert!(f.fields.iter().any(|x| x.meaning.as_deref() == Some("Made by a trained model (AI)")));
    }

    #[test]
    fn what_may_stay_is_written_again_and_read_again() {
        use super::super::tiff::Choice;
        let c = Choice {
            remove: [Sort::Location, Sort::Time].into(),
        };
        let new = left(SHEET, &c).unwrap();
        let p = props(&new);
        assert!(p.iter().any(|x| x.path == "dc:creator" && x.value == "Marco & Co"), "{new}");
        assert!(!p.iter().any(|x| x.path.contains("GPS") || x.path.contains("Date") || x.path.contains("History")), "{new}");
        assert_eq!(left(SHEET, &Choice::all()), None, "nothing in it may stay");
    }

    #[test]
    fn a_torn_sheet_gives_what_is_left_of_it() {
        let torn = &SHEET[..SHEET.find("<mm:History>").unwrap() + 20];
        assert!(props(torn).iter().any(|p| p.value == "Marco & Co"));
        assert!(props("<<<not xml").is_empty());
        assert_eq!(degrees("91.5"), None);
        assert_eq!(degrees(""), None);
    }
}
