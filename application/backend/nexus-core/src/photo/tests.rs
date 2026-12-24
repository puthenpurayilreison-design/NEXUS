use super::*;
use image::Rgba;

/// A sky that gets lighter, with a dark tree and a red house in front.
fn scene(w: u32, h: u32) -> DynamicImage {
    DynamicImage::ImageRgba8(RgbaImage::from_fn(w, h, |x, y| {
        let (u, v) = (x as f32 / w as f32, y as f32 / h as f32);
        if (0.1..0.3).contains(&u) && v > 0.3 { Rgba([20, 34, 22, 255]) } else if (0.6..0.85).contains(&u) && v > 0.5 { Rgba([176, 52, 40, 255]) } else { Rgba([(90.0 + 100.0 * v) as u8, (130.0 + 90.0 * v) as u8, (190.0 + 50.0 * v) as u8, 255]) }
    }))
}
fn mean(i: &RgbaImage) -> [f32; 3] {
    let n = i.pixels().len() as f32;
    let mut s = [0f32; 3];
    for p in i.pixels() { for c in 0..3 { s[c] += p[c] as f32 / n; } }
    s
}
fn farthest(a: &RgbaImage, b: &RgbaImage) -> u8 {
    a.as_raw().iter().zip(b.as_raw()).map(|(a, b)| a.abs_diff(*b)).max().unwrap()
}
fn keep() -> Size { Size::default() }

#[test]
fn nothing_changed_is_the_same_photo() {
    let s = scene(400, 260);
    let o = apply(s.clone(), &Edit::default(), &keep());
    assert!(o.dimensions() == (400, 260) && farthest(&o, &s.to_rgba8()) <= 1, "{}", farthest(&o, &s.to_rgba8()));
    // Turned all the way round and mirrored twice it is the same again.
    let one = apply(s.clone(), &Edit { turn: 1, ..Edit::default() }, &keep());
    assert_eq!(one.dimensions(), (260, 400));
    let back = apply(DynamicImage::ImageRgba8(one), &Edit { turn: 3, ..Edit::default() }, &keep());
    assert!(farthest(&back, &s.to_rgba8()) <= 2);
}

#[test]
fn every_slider_does_what_it_says() {
    let s = scene(240, 160);
    let before = mean(&s.to_rgba8());
    let after = |e: Edit| mean(&apply(s.clone(), &e, &keep()));
    let sum = |m: [f32; 3]| m.iter().sum::<f32>();
    assert!(sum(after(Edit { exposure: 0.4, ..Edit::default() })) > sum(before) + 40.0 && sum(after(Edit { exposure: -0.4, ..Edit::default() })) < sum(before) - 40.0);
    let warm = after(Edit { temperature: 0.8, ..Edit::default() });
    assert!(warm[0] > before[0] + 5.0 && warm[2] < before[2] - 5.0);
    let green = after(Edit { tint: -0.8, ..Edit::default() });
    assert!(green[1] - green[0] > before[1] - before[0] + 6.0 && green[1] - green[2] > before[1] - before[2] + 6.0);
    let grey = after(Edit { saturation: -1.0, ..Edit::default() });
    assert!((grey[0] - grey[2]).abs() < 1.0);
    let bw = apply(s.clone(), &Edit { mono: [0.3, 0.6, 0.1, 1.0], ..Edit::default() }, &keep());
    assert!(bw.pixels().all(|p| p[0].abs_diff(p[1]) <= 1 && p[1].abs_diff(p[2]) <= 1));
    // Shadows lift the tree and leave the sky; highlights the other way round.
    let at = |i: &RgbaImage, x: u32, y: u32| i.get_pixel(x, y)[1] as i32;
    let (plain, up) = (s.to_rgba8(), apply(s.clone(), &Edit { shadows: 1.0, ..Edit::default() }, &keep()));
    assert!(at(&up, 48, 110) > at(&plain, 48, 110) + 12 && (at(&up, 120, 150) - at(&plain, 120, 150)).abs() < 12, "{} {}", at(&up, 48, 110), at(&up, 120, 150));
    let down = apply(s.clone(), &Edit { highlights: -1.0, ..Edit::default() }, &keep());
    assert!(at(&down, 120, 150) < at(&plain, 120, 150) - 12 && (at(&down, 48, 110) - at(&plain, 48, 110)).abs() < 8);
    let corner = apply(s.clone(), &Edit { vignette: -1.0, ..Edit::default() }, &keep());
    assert!(at(&corner, 0, 0) < at(&plain, 0, 0) / 2 && (at(&corner, 120, 80) - at(&plain, 120, 80)).abs() <= 1);
}

/// Lighter stays lighter: no slider, not even at its end, turns light and dark around.
#[test]
fn no_light_is_turned_around() {
    for (h, s, c, w, b) in [(-1.0, 1.0, 1.0, 1.0, -1.0), (1.0, -1.0, -1.0, -1.0, 1.0), (-1.0, 1.0, -1.0, 0.0, 0.0), (1.0, -1.0, 1.0, 0.0, 0.0), (0.0, 0.0, 1.0, 1.0, 1.0)] {
        let e = Edit { highlights: h, shadows: s, contrast: c, whites: w, blacks: b, ..Edit::default() };
        let mut last = -1.0;
        for i in 0..=1000 { let t = tone(&e, i as f32 / 1000.0); assert!(t >= last - 0.002, "{h} {s} {c} at {i}: {t} after {last}"); last = t; }
    }
}

#[test]
fn a_crop_is_where_it_was_drawn() {
    // Four colours, one in each quarter.
    let q = DynamicImage::ImageRgba8(RgbaImage::from_fn(200, 100, |x, y| match (x < 100, y < 50) { (true, true) => Rgba([255, 0, 0, 255]), (false, true) => Rgba([0, 255, 0, 255]), (true, false) => Rgba([0, 0, 255, 255]), _ => Rgba([255, 255, 0, 255]) }));
    let o = cropped(&q.to_rgba8(), &Edit { crop: Some([0.75, 0.25, 0.5, 0.5]), ..Edit::default() });
    assert!(o.dimensions() == (100, 50) && o.pixels().all(|p| p.0 == [0, 255, 0, 255]));
    // After a quarter turn to the right the blue corner is up on the left.
    let t = turned(q.clone(), &Edit { turn: 1, ..Edit::default() });
    assert_eq!((t.dimensions(), t.get_pixel(5, 5).0, t.get_pixel(95, 5).0), ((100, 200), [0, 0, 255, 255], [255, 0, 0, 255]));
    // Straightened by 90 degrees it is the quarter turn itself.
    let s = cropped(&q.to_rgba8(), &Edit { angle: 90.0, crop: Some([0.5, 0.5, 0.3, 0.6]), ..Edit::default() });
    assert_eq!((s.get_pixel(5, 5).0, s.get_pixel(54, 5).0), ([0, 255, 0, 255], [255, 255, 0, 255]));
}

#[test]
fn clear_parts_stay_clear_and_sizes_are_kept() {
    let mut i = scene(300, 200).to_rgba8();
    for p in i.pixels_mut().take(300 * 50) { *p = Rgba([0, 0, 0, 0]); }
    let o = apply(DynamicImage::ImageRgba8(i), &Edit { exposure: 0.5, angle: 3.0, crop: Some([0.5, 0.5, 0.8, 0.8]), ..Edit::default() }, &Size { how: "long".into(), value: 120.0 });
    assert!(o.dimensions() == (120, 80) && o.get_pixel(60, 2)[3] < 30 && o.get_pixel(60, 60)[3] == 255);
    for (how, v, want) in [("width", 90.0, (90, 60)), ("height", 50.0, (75, 50)), ("share", 0.5, (150, 100)), ("long", 5000.0, (300, 200)), ("", 3.0, (300, 200)), ("width", f32::NAN, (300, 200))] {
        assert_eq!(sized(RgbaImage::new(300, 200), &Size { how: how.into(), value: v }).dimensions(), want, "{how}");
    }
}

#[test]
fn a_dark_photo_is_proposed_lighter() {
    // A room with grey walls under a lamp.
    let room = DynamicImage::ImageRgba8(RgbaImage::from_fn(300, 200, |x, y| { let g = (60 + (x + y) / 3) as u8; Rgba([g, g, g, 255]) }));
    let dark = apply(room, &Edit { exposure: -0.6, temperature: 0.4, ..Edit::default() }, &keep());
    let a = auto(&dark);
    assert!(a["exposure"].as_f64().unwrap() > 0.15 && a["temperature"].as_f64().unwrap() < 0.0, "{a}");
    let fine = auto(&scene(300, 200).to_rgba8());
    assert!(fine["exposure"].as_f64().unwrap().abs() < 0.2, "{fine}");
    assert_eq!(auto(&RgbaImage::new(3, 3)), json!({}));
}

#[test]
fn photos_are_opened_and_saved() {
    let d = tempfile::tempdir().unwrap();
    let (src, out) = (d.path().join("mare.jpg"), d.path().join("out"));
    pictures::write_jpeg(&scene(2600, 1400), 92, None, &src).unwrap();
    std::fs::write(d.path().join("rotta.jpg"), b"\xFF\xD8\xFF nope").unwrap();
    let desk = PhotoDesk::default();
    let o = desk.open(&src, d.path()).unwrap();
    assert_eq!((o["width"].as_u64(), o["height"].as_u64(), o["around"]["w"].as_u64(), o["clear"].as_bool()), (Some(2600), Some(1400), Some(320), Some(false)));
    assert_eq!(image::open(o["shown"].as_str().unwrap()).unwrap().dimensions().0, 2048);
    let one = |p: &str, n: &str| One { path: d.path().join(p).to_string_lossy().into_owned(), name: n.into(), edit: Edit { exposure: 0.2, ..Edit::default() } };
    for f in ["jpg", "png", "tiff"] {
        desk.save(Order { items: vec![one("mare.jpg", "mare.jpg"), one("rotta.jpg", "rotta.jpg"), one("mare.jpg", "mare.jpg")], format: f.into(), quality: String::new(), size: Size { how: "long".into(), value: 400.0 }, details: true, pass: false }, out.clone()).unwrap();
        while desk.now().running { std::thread::sleep(std::time::Duration::from_millis(20)); }
        let j = desk.now();
        assert_eq!((j.done, j.failed.len(), j.made.len()), (2, 1, 2), "{:?}", j.failed);
        assert_eq!(image::open(j.made[1]["path"].as_str().unwrap()).unwrap().dimensions(), (400, 215));
    }
    let names: std::collections::BTreeSet<String> = std::fs::read_dir(&out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names.into_iter().collect::<Vec<_>>(), ["mare edited (2).jpg", "mare edited (2).png", "mare edited (2).tif", "mare edited.jpg", "mare edited.png", "mare edited.tif"]);
}

/// How long a photo of 24 megapixels takes: `cargo test … -- --ignored --nocapture how_long`.
#[test]
#[ignore]
fn how_long() {
    let s = scene(6000, 4000);
    for (what, e) in [("light and colour", Edit { exposure: 0.2, shadows: 0.4, vibrance: 0.3, ..Edit::default() }), ("everything", Edit { exposure: 0.2, shadows: 0.4, vibrance: 0.3, clarity: 0.4, sharpen: 0.5, grain: 0.3, vignette: -0.4, angle: 2.0, crop: Some([0.5, 0.5, 0.9, 0.9]), ..Edit::default() })] {
        let t = std::time::Instant::now();
        let o = apply(s.clone(), &e, &keep());
        println!("{what}: {:?} for {:?}", t.elapsed(), o.dimensions());
    }
}
