//! Pictures. Where a picture comes from is read, never guessed from how it looks: a checked seal, what the program wrote
//! into the file, the invisible mark of the open models, the name, the data of a camera.
//!
//! The look was tried too: statistics of the dots, on 399 pictures of models and 1,455 photos, with models and cameras never
//! seen before (scripts/ai/pictures.py). After one JPEG they found fewer than 5 in 100 with 1 mistake in 100, so NEXUS does
//! not use them and says so.

use super::super::c2pa::Ai;
use super::super::found::Found;
use super::super::xmp::source_type;
use super::{Measured, Result_, Sign, Toward, Verdict, Weight, mark, sign, thousands};
use image::RgbImage;
use regex::Regex;
use std::sync::LazyLock;

/// Names that a program gives to what it makes. Anybody can change a name, and hardly anybody does.
static NAMES: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    [
        ("ChatGPT", r"(?i)^chatgpt[ _]image[ _]"),
        ("DALL·E", r"(?i)^dall[·\-_. ]?e[ _\-]?\d"),
        ("Google Gemini", r"(?i)^gemini[_ ]generated[_ ]image"),
        ("Google AI Studio", r"(?i)^generated[_ ]image[_ ](?:january|february|march|april|may|june|july|august|september|october|november|december)"),
        ("Google ImageFX or Whisk", r"(?i)^(?:image_?fx_|whisk_[0-9a-z]{6,})"),
        ("Bing Image Creator", r"(?i)^_?OIG\d?\.[\w.\-]{6,}"),
        ("Microsoft Copilot", r"(?i)^copilot_\d{8}_\d{6}"),
        ("Midjourney", r"(?i)^[\w.\-]+_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:_\d)?\.(?:png|webp|jpe?g)$"),
        ("Adobe Firefly", r"(?i)^firefly[ _]"),
        ("Leonardo.Ai", r"(?i)^leonardo_[a-z]+_"),
        ("Grok", r"(?i)^grok[-_](?:image|\d)"),
        ("Ideogram", r"(?i)^ideogram[-_ ]"),
        ("ComfyUI", r"(?i)^comfyui[_-]\w*\d{4,5}_?"),
        ("Stable Diffusion web UI", r"^\d{5}-\d{6,10}(?:-.*)?\.(?:png|jpe?g|webp)$"),
    ]
    .into_iter()
    .map(|(n, r)| (n, Regex::new(r).expect("a pattern that was tested")))
    .collect()
});

/// Sizes that the models give, one side after the other, and that cameras and screens do not. Of 3,629 photos none has one of them.
const SIZES: &[(u32, u32)] = &[(1024, 1024), (1024, 1536), (1024, 1792), (832, 1216), (896, 1152), (768, 1344), (832, 1248), (864, 1184), (816, 1456), (928, 1232), (768, 1376), (848, 1264), (896, 1200), (928, 1152), (1536, 2752), (1792, 2400), (1696, 2528), (640, 1536), (672, 1536), (672, 1584)];

/// Measured with `picture_check` on public collections: GPT-4o, Gemini, Stable Diffusion, FLUX, Qwen and others against photos.
const MEASURED: (u32, u32, u32, u32) = (3620, 0, 430, 111);

fn upper(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

pub fn judge(f: &Found, pixels: Option<&RgbImage>) -> Verdict {
    let mut signs: Vec<Sign> = vec![];
    let has = |id: &str| f.fields.iter().any(|x| x.id == id);
    let device = |l: &str| f.key.device.iter().find(|d| d.label == l).map(|d| d.value.clone());

    // 1. The seal: the only thing here that can be checked.
    let mut sure = None;
    if let Some(s) = &f.seal {
        let who = s.signer.clone().unwrap_or_else(|| "somebody without a name".into());
        let with = s.made_with.clone().map(|w| format!(", with {w}")).unwrap_or_default();
        // What could not be checked, and what was found wrong, in the words of the checks.
        let doubts = |only: Option<bool>| s.checks.iter().filter(|c| c.ok == only).map(|c| format!(" {}.", c.text)).collect::<String>();
        let by = if s.checks.first().is_some_and(|c| c.ok == Some(false)) { "It names" } else { "Signed by" };
        let taken = s.steps.iter().any(|x| x.source.as_deref().is_some_and(|t| t.starts_with("Taken with")));
        let what = match s.ai {
            Some(Ai::All) => Some((Toward::Ai, "a trained model made it")),
            Some(Ai::Part) => Some((Toward::Ai, "a trained model made a part of it")),
            None if taken => Some((Toward::People, "it was taken with a camera")),
            None => None,
        };
        match (what, s.whole, s.listed) {
            (Some((to, w)), Some(true), Some(true)) => {
                sure = Some(format!("A seal that was checked says that {w}."));
                signs.push(sign(to, Weight::Proof, &format!("A checked seal says that {w}"), format!("Signed by {who}{with}. The signature, every statement and the picture are as they were signed, and the signer is on the list of the C2PA."), vec![]));
            }
            (Some((to, w)), Some(false), _) => signs.push(sign(to, Weight::Medium, &format!("A broken seal says that {w}"), format!("{by} {who}{with}. The picture, or the seal, was changed after it was signed: somebody can also have moved the seal from another picture."), vec![])),
            (Some((to, w)), ..) => signs.push(sign(to, if to == Toward::Ai { Weight::Strong } else { Weight::Medium }, &format!("A seal says that {w}"), format!("{by} {who}{with}.{}{}", doubts(Some(false)), doubts(None)), vec![])),
            (None, Some(false), _) => signs.push(sign(Toward::Nobody, Weight::Medium, "The seal is broken", format!("{by} {who}{with}. The picture, or the seal, was changed after it was signed."), vec![])),
            (None, ..) => signs.push(sign(Toward::Nobody, Weight::Light, "A seal that does not say how the picture was made", format!("Signed by {who}{with}. It says what was done to the picture, not where it began."), s.steps.iter().take(5).map(|x| x.what.clone()).collect())),
        }
    }

    // 2. The words that the IPTC made for this: Google, Meta, OpenAI, Midjourney and Adobe write them.
    for x in f.fields.iter().filter(|x| x.id.to_ascii_lowercase().ends_with("digitalsourcetype")) {
        match source_type(&x.value) {
            Some((t, true)) => signs.push(sign(Toward::Ai, Weight::Strong, "The file says how it was made", format!("{t}. It is written in the place that the press uses for this ({}). It is not signed: whoever has the file can change it.", x.name), vec![x.value.clone()])),
            Some((t, false)) => signs.push(sign(Toward::People, Weight::Light, "The file says how it was made", format!("{t}. It is not signed: whoever has the file can change it."), vec![x.value.clone()])),
            None => {}
        }
    }

    // 3. The name of the program, written by the program.
    for x in &f.said_ai {
        let asked = matches!(x.source.as_str(), "PNG parameters" | "PNG prompt" | "PNG workflow" | "PNG invokeai_metadata" | "PNG sd-metadata" | "PNG dream" | "PNG sui_image_params");
        signs.push(if asked {
            sign(Toward::Ai, Weight::Strong, "What the program was asked for is still in the file", format!("{} writes the words and the settings it was given into what it makes.", x.label), vec![x.value.chars().take(160).collect()])
        } else {
            sign(Toward::Ai, Weight::Strong, &format!("The file names {}", x.label), format!("It is written in the file ({}).", x.source), vec![x.value.chars().take(160).collect()])
        });
    }

    // 4. The invisible mark.
    if let Some(m) = pixels.and_then(mark::find) {
        signs.push(sign(Toward::Ai, Weight::Strong, "An invisible mark in the picture", format!("{} writes a row of {} signs into everything it draws, thousands of times over. Here {} of them were read right: that does not happen by chance.", m.who, m.of, m.right), vec![]));
    }

    // 5. The name.
    let short = f.name.rsplit(['/', '\\']).next().unwrap_or(&f.name);
    if let Some((who, _)) = NAMES.iter().find(|n| n.1.is_match(short)) {
        signs.push(sign(Toward::Ai, Weight::Medium, &format!("The name is one that {who} gives"), "Anybody can change the name of a file, or give this one to another picture.", vec![short.to_string()]));
    }

    // 6. A camera: its name, and how it was set, moment by moment.
    let model = device("Model").or_else(|| device("Camera")).or_else(|| f.fields.iter().find(|x| x.id == "exif.tiff.0110").map(|x| x.value.clone()));
    let set = ["exif.exif.829a", "exif.exif.829d", "exif.exif.8827", "exif.exif.920a", "exif.exif.9003"].iter().filter(|i| has(i)).count();
    let own = has("exif.exif.927c");
    let raw = matches!(f.kind.id, "cr2" | "nef" | "arw" | "dng" | "orf" | "rw2" | "pef" | "srw" | "raf" | "cr3");
    let camera = model.is_some() && set >= 3;
    if let Some(m) = model.filter(|_| camera) {
        signs.push(sign(
            Toward::People,
            if own || raw { Weight::Medium } else { Weight::Light },
            if raw { "A raw photo" } else if own { "The data of a camera, complete" } else { "The data of a camera" },
            format!("{} How it was set is there{}. No program that makes pictures writes them by itself, but whoever wants to can copy them.", upper(&format!("{m}.")), if own { ", and so are the notes that only its maker writes" } else { "" }),
            vec![],
        ));
    }

    // 7. The size.
    if let Some(p) = pixels
        && !camera
    {
        let (a, b) = (p.width().min(p.height()), p.width().max(p.height()));
        if SIZES.contains(&(a, b)) {
            signs.push(sign(Toward::Ai, Weight::Light, "A size that models give", format!("{} × {}: cameras, phones and screens hardly ever give it. Alone it says little: anybody can cut a picture to it.", p.width(), p.height()), vec![]));
        }
    }

    let most = |to: Toward| signs.iter().filter(|s| s.toward == to).map(|s| s.weight).max();
    let (ai, people) = (most(Toward::Ai), most(Toward::People));
    let result = if sure.is_some() {
        Result_::Verified
    } else if ai >= Some(Weight::Medium) {
        Result_::Ai
    } else if people >= Some(Weight::Medium) && ai.is_none() {
        Result_::People
    } else {
        Result_::Unsure
    };
    let says = match result {
        Result_::Verified => sure.unwrap_or_default(),
        Result_::Ai if people.is_some() => "Something in the file says that a model worked on it, and there is the data of a camera too: a photo that was changed, or data that was copied.".into(),
        Result_::Ai if ai == Some(Weight::Medium) => "There is one sign of a program that makes pictures, and it is not a strong one.".into(),
        Result_::Ai => "The file itself says that a program that makes pictures made it.".into(),
        Result_::People => "It has the data that a camera writes, and nothing that a program that makes pictures leaves.".into(),
        Result_::Unsure => "Nothing in this picture says how it was made. That is so for nearly every picture that went through a chat, a social network or a screenshot: they take these data away.".into(),
    };
    signs.sort_by(|a, b| b.weight.cmp(&a.weight));
    let (people, wrong, models, found) = MEASURED;
    Verdict {
        what: "picture",
        name: f.name.clone(),
        result,
        says,
        signs,
        parts: vec![],
        language: None,
        size: pixels.map_or(0, |p| p.width() as usize * p.height() as usize),
        measured: Some(Measured {
            on: format!("{} pictures by GPT-4o, Gemini, Stable Diffusion, FLUX, Qwen and other models, taken from public collections, and {} photos", thousands(models), thousands(people)),
            people,
            wrong: wrong as f32 / people.max(1) as f32 * 1000.0,
            models,
            found: found as f32 / models.max(1) as f32 * 100.0,
            missed: 0.0,
        }),
        limits: vec![
            "Nothing found does not mean that a person made it: most pictures by models lose their signs on the way.".into(),
            "Marks that companies keep to themselves, like SynthID of Google, can be read only with their own programs.".into(),
            "NEXUS does not judge by the look. It was tried on 1,854 pictures: after one JPEG fewer than 5 pictures by models in 100 were found, with models never seen before. An answer like that would be a guess.".into(),
            "Data in a file that is not signed can be written and deleted by anybody.".into(),
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::look::look;
    use super::*;
    use std::path::Path;

    fn seen(p: &Path, name: &str) -> Option<Verdict> {
        let f = look(p, "x", name, None, &mut |_| true).ok()?;
        let px = image::ImageReader::open(p).ok()?.with_guessed_format().ok()?.decode().ok().map(|i| i.to_rgb8());
        Some(judge(&f, px.as_ref()))
    }

    /// `NEXUS_PICTURES=/folder:/folder cargo test picture_check -- --ignored --nocapture`: how many of a folder get which answer.
    /// Names are left out: collections give their own.
    #[test]
    #[ignore]
    fn picture_check() {
        let Ok(dirs) = std::env::var("NEXUS_PICTURES") else { return };
        for dir in dirs.split(':') {
            let mut all = vec![];
            crate::archives::list(Path::new(dir), Path::new(dir), &mut all).unwrap();
            let mut n = std::collections::BTreeMap::<String, u32>::new();
            for (p, rel, folder) in all {
                let low = rel.to_string_lossy().to_lowercase();
                if folder || !["png", "jpg", "jpeg", "webp"].iter().any(|e| low.ends_with(&format!(".{e}"))) {
                    continue;
                }
                let Some(v) = seen(&p, "a.png") else { continue };
                *n.entry(format!("{:?}", v.result)).or_default() += 1;
                *n.entry("all".into()).or_default() += 1;
                for s in v.signs.iter().filter(|s| s.toward == Toward::Ai) {
                    *n.entry(format!("  {}", s.title)).or_default() += 1;
                }
                if v.result == Result_::Verified || (v.result == Result_::Ai && dir.contains("people")) {
                    println!("{} {:?}", rel.display(), v.signs.first());
                }
            }
            println!("{dir} {n:#?}");
        }
    }

    #[test]
    fn names_that_programs_give_are_known_and_those_of_cameras_are_not() {
        for (n, who) in [
            ("ChatGPT Image 23 dic 2026, 10_32_11.png", Some("ChatGPT")),
            ("DALL·E 2024-01-15 12.30.00 - A cat.webp", Some("DALL·E")),
            ("Gemini_Generated_Image_abc123.png", Some("Google Gemini")),
            ("anna_a_red_house_by_the_sea_0f8fad5b-d9cb-469f-a165-70867728950e_2.png", Some("Midjourney")),
            ("ComfyUI_00012_.png", Some("ComfyUI")),
            ("00012-1234567890.png", Some("Stable Diffusion web UI")),
            ("Firefly A red house 1234.jpg", Some("Adobe Firefly")),
            ("IMG_20261223_101500.jpg", None),
            ("PXL_20261223_101500123.jpg", None),
            ("DSC_0001.JPG", None),
            ("WhatsApp Image 2026-12-23 at 10.15.00.jpeg", None),
            ("0f8fad5b-d9cb-469f-a165-70867728950e.jpg", None),
            ("20261223_101500.jpg", None),
            ("firefly.jpg", None),
            ("gemini.png", None),
            ("Screenshot 2026-12-23 101500.png", None),
        ] {
            assert_eq!(NAMES.iter().find(|x| x.1.is_match(n)).map(|x| x.0), who, "{n}");
        }
    }
}
