//! Image Editor › Photo: light, colour, filters and crop of a photo. The page draws the same arithmetic on the graphics card while a slider moves
//! (modules/imgworkshop/photo/gl.ts); here it is done once more on every point of the original and saved. A test in qa/photo.mjs holds the two together.
use crate::error::{NexusError, NexusResult};
use crate::pictures;
use image::{DynamicImage, GenericImageView, RgbaImage, imageops};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// Everything one can change. Light and colour go from -1 to 1, and 0 leaves the photo as it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Edit {
    /// Quarter turns to the right, before everything else, then mirrored.
    pub turn: u8,
    pub flip_x: bool,
    pub flip_y: bool,
    /// Degrees by which the photo is set straight, around the middle of the crop.
    pub angle: f32,
    /// Middle and size of the crop, as shares of the turned photo.
    pub crop: Option<[f32; 4]>,
    pub exposure: f32,
    pub contrast: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub whites: f32,
    pub blacks: f32,
    pub temperature: f32,
    pub tint: f32,
    pub saturation: f32,
    pub vibrance: f32,
    pub clarity: f32,
    pub sharpen: f32,
    pub vignette: f32,
    pub grain: f32,
    pub fade: f32,
    /// How much of red, green and blue makes the grey of a black and white photo, and how much of that grey.
    pub mono: [f32; 4],
    /// A colour for the dark and one for the light parts, and how much of it.
    pub low: [f32; 4],
    pub high: [f32; 4],
}

const LUMA: [f32; 3] = [0.2126, 0.7152, 0.0722];
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn lin(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}
fn cod(l: f32) -> f32 {
    if l <= 0.0031308 { l * 12.92 } else { 1.055 * l.powf(1.0 / 2.4) - 0.055 }
}
/// From here on what would be too bright is bent, not cut.
const KNEE: f32 = 0.6;
fn shoulder(x: f32, most: f32) -> f32 {
    if most <= 1.0 || x <= KNEE { x } else { KNEE + (x - KNEE) / (1.0 + (x - KNEE) * (1.0 / (1.0 - KNEE) - 1.0 / (most - KNEE))) }
}
fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
fn hash(x: i32, y: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(374_761_393).wrapping_add((y as u32).wrapping_mul(668_265_263));
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    h ^= h >> 16;
    (h & 0xFFFF) as f32 / 65535.0
}

/// A curve as four thousand steps with a straight line between two of them: a root for each point of a large photo would take seconds.
struct Curve(Vec<f32>);
const STEPS: usize = 4096;
impl Curve {
    fn of(f: impl Fn(f32) -> f32) -> Self {
        Self((0..=STEPS + 1).map(|i| f((i as f32 / STEPS as f32).min(1.0))).collect())
    }
    #[inline]
    fn at(&self, x: f32) -> f32 {
        let p = x.clamp(0.0, 1.0) * STEPS as f32;
        let i = p as usize;
        self.0[i] + (self.0[i + 1] - self.0[i]) * (p - i as f32)
    }
}

/// What is the same for every point, worked out once.
struct Look<'a> {
    e: &'a Edit,
    /// Light and warmth for red, green and blue.
    first: [Curve; 3],
    /// The brightness around a point: with that light, and after the sliders of the tones.
    around: Curve,
    after: Curve,
}
/// The sliders of the tones, on a brightness from 0 to 1.
fn tone(e: &Edit, mut x: f32) -> f32 {
    let y = 1.0 - x;
    x += e.shadows * (if e.shadows > 0.0 { 1.2 } else { 0.9 }) * x * y * y + e.highlights * (if e.highlights < 0.0 { 1.2 } else { 0.9 }) * x * x * y;
    x += e.contrast * 1.8 * (x - 0.5) * x * (1.0 - x);
    let y = 1.0 - x;
    x + e.whites * 0.22 * x * x * x + e.blacks * 0.22 * y * y * y
}
impl<'a> Look<'a> {
    fn new(e: &'a Edit) -> Self {
        let ev = (e.exposure * 2.5).exp2();
        let raw = [(0.5 * e.temperature).exp2(), (-0.35 * e.tint).exp2(), (-0.5 * e.temperature).exp2()];
        let even = dot(raw, LUMA);
        let gain = [raw[0] / even * ev, raw[1] / even * ev, raw[2] / even * ev];
        let most = cod(gain[0].max(gain[1]).max(gain[2]));
        let around = |x: f32| shoulder(cod(lin(x) * ev), cod(ev));
        Self { e, first: gain.map(|g| Curve::of(|x| shoulder(cod(lin(x) * g), most))), around: Curve::of(around), after: Curve::of(|x| tone(e, around(x))) }
    }
    /// One point: its colour, what is around it (for sharpness), the brightness of its surroundings, and where it is.
    fn point(&self, mut c: [f32; 3], around: [f32; 3], base: f32, uv: (f32, f32), grain: f32) -> [f32; 3] {
        let e = self.e;
        for i in 0..3 {
            c[i] = self.first[i].at(c[i] + e.sharpen * 1.4 * (c[i] - around[i]));
        }
        let l = dot(c, LUMA);
        let to = (self.after.at(base) + (l - self.around.at(base)) * (1.0 + e.clarity * 0.9)).max(0.0);
        let r = ((to + 0.01) / (l + 0.01)).min(4.0);
        c = c.map(|v| v * r);
        let top = c[0].max(c[1]).max(c[2]);
        if top > 1.0 {
            let y = to.min(1.0);
            let k = if top - y > 0.0001 { (1.0 - y) / (top - y) } else { 0.0 };
            c = c.map(|v| y + (v - y) * k);
        }
        let y = dot(c, LUMA);
        let s = c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2]);
        let k = (1.0 + e.saturation + e.vibrance * (1.0 - s)).max(0.0);
        c = c.map(|v| (y + (v - y) * k).clamp(0.0, 1.0));
        if e.mono[3] > 0.0 {
            let g = dot(c, [e.mono[0], e.mono[1], e.mono[2]]).clamp(0.0, 1.0);
            c = c.map(|v| v + (g - v) * e.mono[3]);
        }
        let y = dot(c, LUMA);
        for i in 0..3 {
            c[i] = c[i] * (1.0 - 0.2 * e.fade) + 0.11 * e.fade;
            c[i] += (e.low[i] - 0.5) * e.low[3] * 0.5 * (1.0 - y) * (1.0 - y) + (e.high[i] - 0.5) * e.high[3] * 0.5 * y * y;
        }
        if e.vignette != 0.0 {
            let (px, py) = ((uv.0 - 0.5) * 2.0, (uv.1 - 0.5) * 2.0);
            let w = smooth(0.35, 1.05, (px * px + py * py).sqrt() / std::f32::consts::SQRT_2);
            c = c.map(|v| if e.vignette < 0.0 { v * (1.0 + e.vignette * 0.85 * w) } else { v + (1.0 - v) * e.vignette * 0.7 * w });
        }
        c.map(|v| (v + (grain - 0.5) * e.grain * 0.22 * (1.0 - 0.5 * (2.0 * y - 1.0).abs())).clamp(0.0, 1.0))
    }
}

/// The brightness around each point, that stops at edges (guided filter, He and others 2010), worked out on a small copy: two numbers for each of its
/// points, with which the brightness of a point becomes the one of its surroundings.
pub struct Around {
    pub w: u32,
    pub h: u32,
    pub ab: Vec<[f32; 2]>,
}
const SMALL: u32 = 320;
impl Around {
    fn of(img: &RgbaImage) -> Self {
        let long = img.width().max(img.height());
        let (w, h) = if long > SMALL { ((img.width() * SMALL / long).max(1), (img.height() * SMALL / long).max(1)) } else { img.dimensions() };
        let small = if long > SMALL { imageops::thumbnail(img, w, h) } else { img.clone() };
        let l: Vec<f32> = small.pixels().map(|p| dot([p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0], LUMA)).collect();
        let r = (w.max(h) as usize / 16).max(1);
        let mean = blur(&l, w as usize, h as usize, r);
        let square = blur(&l.iter().map(|v| v * v).collect::<Vec<_>>(), w as usize, h as usize, r);
        let a: Vec<f32> = mean.iter().zip(&square).map(|(m, s)| { let v = (s - m * m).max(0.0); v / (v + 0.01) }).collect();
        let b: Vec<f32> = a.iter().zip(&mean).map(|(a, m)| m * (1.0 - a)).collect();
        let (a, b) = (blur(&a, w as usize, h as usize, r), blur(&b, w as usize, h as usize, r));
        Self { w, h, ab: a.into_iter().zip(b).map(|(a, b)| [a, b]).collect() }
    }
    fn at(&self, u: f32, v: f32) -> [f32; 2] {
        let (x, y) = ((u * self.w as f32 - 0.5).clamp(0.0, self.w as f32 - 1.0), (v * self.h as f32 - 0.5).clamp(0.0, self.h as f32 - 1.0));
        let (x0, y0) = (x as usize, y as usize);
        let (x1, y1) = ((x0 + 1).min(self.w as usize - 1), (y0 + 1).min(self.h as usize - 1));
        let (fx, fy) = (x - x0 as f32, y - y0 as f32);
        let g = |x: usize, y: usize| self.ab[y * self.w as usize + x];
        let (p, q, r, s) = (g(x0, y0), g(x1, y0), g(x0, y1), g(x1, y1));
        [0, 1].map(|i| (p[i] * (1.0 - fx) + q[i] * fx) * (1.0 - fy) + (r[i] * (1.0 - fx) + s[i] * fx) * fy)
    }
}
/// The mean of a square around each point, however large, in the same time.
fn blur(v: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let line = |n: usize, get: &dyn Fn(usize) -> f32, put: &mut dyn FnMut(usize, f32)| {
        let mut sum: f64 = (0..=r.min(n - 1)).map(|i| get(i) as f64).sum();
        let (mut lo, mut hi) = (0usize, r.min(n - 1));
        for i in 0..n {
            put(i, (sum / (hi - lo + 1) as f64) as f32);
            if hi + 1 < n { hi += 1; sum += get(hi) as f64; }
            if i >= r { sum -= get(lo) as f64; lo += 1; }
        }
    };
    let mut a = vec![0.0; w * h];
    for y in 0..h { let row = &v[y * w..(y + 1) * w]; line(w, &|i| row[i], &mut |i, m| a[y * w + i] = m); }
    let mut b = vec![0.0; w * h];
    for x in 0..w { line(h, &|i| a[i * w + x], &mut |i, m| b[i * w + x] = m); }
    b
}

/* ---------------------------------------------------------------- shape */

fn turned(img: DynamicImage, e: &Edit) -> DynamicImage {
    let img = match e.turn % 4 { 1 => img.rotate90(), 2 => img.rotate180(), 3 => img.rotate270(), _ => img };
    let img = if e.flip_x { img.fliph() } else { img };
    if e.flip_y { img.flipv() } else { img }
}
/// The part that stays, straight. `crop` is where it lies in the turned photo.
fn cropped(src: &RgbaImage, e: &Edit) -> RgbaImage {
    let (w, h) = (src.width() as f32, src.height() as f32);
    let c = e.crop.filter(|c| c.iter().all(|v| v.is_finite()) && c[2] > 0.0 && c[3] > 0.0).unwrap_or([0.5, 0.5, 1.0, 1.0]);
    let (cw, ch) = ((c[2].min(1.0) * w).round().max(1.0), (c[3].min(1.0) * h).round().max(1.0));
    let (cx, cy) = (c[0] * w, c[1] * h);
    if e.angle.abs() < 0.01 {
        let (x, y) = ((cx - cw / 2.0).round().clamp(0.0, w - cw), (cy - ch / 2.0).round().clamp(0.0, h - ch));
        return if (cw, ch) == (w, h) { src.clone() } else { imageops::crop_imm(src, x as u32, y as u32, cw as u32, ch as u32).to_image() };
    }
    let (sin, cos) = e.angle.to_radians().sin_cos();
    let mut out = RgbaImage::new(cw as u32, ch as u32);
    rows(&mut out, |x, y| {
        let (dx, dy) = (x as f32 + 0.5 - cw / 2.0, y as f32 + 0.5 - ch / 2.0);
        cubic(src, cx + dx * cos - dy * sin - 0.5, cy + dx * sin + dy * cos - 0.5)
    });
    out
}
/// Between the points of the photo (Catmull-Rom), with the colours weighed by how much of them is there.
fn cubic(src: &RgbaImage, x: f32, y: f32) -> [u8; 4] {
    let w = |t: f32| [((-0.5 * t + 1.0) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1.0, ((-1.5 * t + 2.0) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
    let (x0, y0) = (x.floor(), y.floor());
    let (wx, wy) = (w(x - x0), w(y - y0));
    let (mw, mh) = (src.width() as i64 - 1, src.height() as i64 - 1);
    let (raw, line) = (src.as_raw(), src.width() as usize * 4);
    let at = [0, 1, 2, 3].map(|i| (x0 as i64 + i - 1).clamp(0, mw) as usize * 4);
    let mut sum = [0f32; 4];
    for (j, wy) in wy.iter().enumerate() {
        let row = &raw[(y0 as i64 + j as i64 - 1).clamp(0, mh) as usize * line..][..line];
        for (i, wx) in wx.iter().enumerate() {
            let p = &row[at[i]..at[i] + 4];
            let (k, a) = (wx * wy, p[3] as f32 / 255.0);
            for c in 0..3 { sum[c] += k * a * p[c] as f32; }
            sum[3] += k * a;
        }
    }
    let a = sum[3].clamp(0.0, 1.0);
    let u = |v: f32| (v / a.max(0.001) + 0.5).clamp(0.0, 255.0) as u8;
    [u(sum[0]), u(sum[1]), u(sum[2]), (a * 255.0 + 0.5) as u8]
}
/// Every point of a picture, on all cores.
fn rows(out: &mut RgbaImage, f: impl Fn(u32, u32) -> [u8; 4] + Sync) {
    let (w, h) = out.dimensions();
    let cores = std::thread::available_parallelism().map_or(2, usize::from).clamp(1, 16);
    let step = (h as usize).div_ceil(cores * 4).max(8);
    let work = Mutex::new(out.as_mut().chunks_mut(w as usize * 4 * step).enumerate());
    std::thread::scope(|s| {
        for _ in 0..cores {
            s.spawn(|| loop {
                let Some((n, part)) = work.lock().ok().and_then(|mut w| w.next()) else { return };
                for (r, row) in part.chunks_mut(w as usize * 4).enumerate() {
                    let y = (n * step + r) as u32;
                    for (x, p) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() { *p = f(x as u32, y); }
                }
            });
        }
    });
}

/// How large the result is: the longer side, a width, a height, or a share.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Size {
    pub how: String,
    pub value: f32,
}
fn sized(img: RgbaImage, s: &Size) -> RgbaImage {
    let (w, h) = (img.width() as f32, img.height() as f32);
    let k = match s.how.as_str() {
        "long" => s.value / w.max(h),
        "width" => s.value / w,
        "height" => s.value / h,
        "share" => s.value,
        _ => 1.0,
    };
    // Larger than it is would only invent points.
    if !k.is_finite() || !(0.0001..0.9999).contains(&k) {
        return img;
    }
    imageops::resize(&img, ((w * k).round() as u32).max(1), ((h * k).round() as u32).max(1), imageops::FilterType::Lanczos3)
}

pub fn apply(img: DynamicImage, e: &Edit, size: &Size) -> RgbaImage {
    // The surroundings are those of the whole photo: a crop does not change its light.
    let img = turned(img, e).into_rgba8();
    let src = sized(cropped(&img, e), size);
    let around = Around::of(&img);
    let look = Look::new(e);
    let (w, h) = src.dimensions();
    let c = e.crop.unwrap_or([0.5, 0.5, 1.0, 1.0]);
    let (sin, cos) = e.angle.to_radians().sin_cos();
    let (iw, ih) = (img.width() as f32, img.height() as f32);
    // Sharpness and grain are as large as a point of a photo of 1400 points: they look the same on the screen and in a file of any size.
    let cell = 1400.0 / w.max(h) as f32;
    let ring = [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0), (0.7, 0.7), (-0.7, 0.7), (0.7, -0.7), (-0.7, -0.7)].map(|(x, y): (f32, f32)| (x / cell, y / cell));
    let (raw, line) = (src.as_raw(), w as usize);
    let get = |x: i64, y: i64| -> [f32; 3] { let i = (y.clamp(0, h as i64 - 1) as usize * line + x.clamp(0, w as i64 - 1) as usize) * 4; let p = &raw[i..i + 3]; [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0] };
    let between = |x: f32, y: f32| -> [f32; 3] {
        let (x0, y0, fx, fy) = (x.floor() as i64, y.floor() as i64, x - x.floor(), y - y.floor());
        let (p, q, r, s) = (get(x0, y0), get(x0 + 1, y0), get(x0, y0 + 1), get(x0 + 1, y0 + 1));
        [0, 1, 2].map(|i| (p[i] * (1.0 - fx) + q[i] * fx) * (1.0 - fy) + (r[i] * (1.0 - fx) + s[i] * fx) * fy)
    };
    let mut out = RgbaImage::new(w, h);
    rows(&mut out, |x, y| {
        let (u, v) = ((x as f32 + 0.5) / w as f32, (y as f32 + 0.5) / h as f32);
        let (dx, dy) = ((u - 0.5) * c[2] * iw, (v - 0.5) * c[3] * ih);
        let [a, b] = around.at(c[0] + (dx * cos - dy * sin) / iw, c[1] + (dx * sin + dy * cos) / ih);
        let (xi, yi) = (x as i64, y as i64);
        let p = get(xi, yi);
        let near = if e.sharpen == 0.0 { p } else {
            let mut sum = [0f32; 3];
            for (dx, dy) in ring { let n = if cell < 0.5 { get((x as f32 + dx + 0.5) as i64, (y as f32 + dy + 0.5) as i64) } else { between(x as f32 + dx, y as f32 + dy) }; for i in 0..3 { sum[i] += n[i] / 8.0; } }
            sum
        };
        let grain = if e.grain == 0.0 { 0.5 } else {
            let (gx, gy) = ((x as f32 + 0.5) * cell, (y as f32 + 0.5) * cell);
            let (ix, iy, fx, fy) = (gx.floor() as i32, gy.floor() as i32, gx.fract(), gy.fract());
            (hash(ix, iy) * (1.0 - fx) + hash(ix + 1, iy) * fx) * (1.0 - fy) + (hash(ix, iy + 1) * (1.0 - fx) + hash(ix + 1, iy + 1) * fx) * fy
        };
        let c = look.point(p, near, a * dot(p, LUMA) + b, (u, v), grain);
        // A trace of noise, less than one step: a soft sky keeps no stripes.
        let d = (hash(x as i32 + 7919, y as i32 + 104_729) - 0.5) / 255.0;
        let q = |v: f32| ((v + d).clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        [q(c[0]), q(c[1]), q(c[2]), raw[(y as usize * line + x as usize) * 4 + 3]]
    });
    out
}

/* ---------------------------------------------------------------- what a photo needs */

/// A first proposal, from how the light and the colours are spread.
pub fn auto(img: &RgbaImage) -> Value {
    let small = imageops::thumbnail(img, img.width().min(256), (img.height() * img.width().min(256) / img.width().max(1)).max(1));
    let (mut l, mut sum, mut n) = (vec![], [0f64; 3], 0f64);
    for p in small.pixels().filter(|p| p[3] > 200) {
        let c = [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0];
        l.push(dot(c, LUMA));
        // Only quiet colours say something about the light: a red wall is red.
        let s = c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2]);
        if s < 0.25 && dot(c, LUMA) > 0.15 { for i in 0..3 { sum[i] += lin(c[i]) as f64; } n += 1.0; }
    }
    if l.len() < 16 {
        return json!({});
    }
    l.sort_by(f32::total_cmp);
    let at = |q: f32| l[((l.len() - 1) as f32 * q) as usize];
    let (lo, dark, mid, light, hi) = (at(0.005), at(0.12), at(0.5), at(0.9), at(0.995));
    let r = |v: f32| (v * 100.0).round() / 100.0;
    // Half of the way to an even middle, and never so far that the light parts burn.
    let want = ((lin(0.46) / lin(mid.max(0.02))).log2() * 0.45).clamp(-0.9, 1.1);
    let room = (lin(0.98) / lin(hi.max(0.05))).log2().max(0.0) + 0.55;
    let ev = want.min(room);
    let low = cod(lin(lo) * ev.exp2());
    let (mut temp, mut tint) = (0.0, 0.0);
    if n > l.len() as f64 * 0.12 {
        let m = sum.map(|s| (s / n) as f32);
        temp = ((m[2] / m[0]).log2() * 0.4).clamp(-0.25, 0.25);
        tint = ((m[1] / ((m[0] + m[2]) / 2.0)).log2() * 0.6).clamp(-0.2, 0.2);
    }
    json!({
        "exposure": r(ev / 2.5), "blacks": r((-(low - 0.015) * 3.2).clamp(-0.45, 0.0)), "whites": r(((0.97 - cod(lin(hi) * ev.exp2()).min(1.0)) * 2.2).clamp(0.0, 0.5)),
        "shadows": r(((0.2 - dark) * 1.8).clamp(0.0, 0.45)), "highlights": r(((0.82 - light) * 1.6).clamp(-0.45, 0.0)),
        "contrast": r(((0.62 - (light - dark)) * 0.6).clamp(0.0, 0.3)), "temperature": r(temp), "tint": r(tint), "vibrance": 0.18, "clarity": 0.1
    })
}

/* ---------------------------------------------------------------- the desk */

#[derive(Debug, Clone, Deserialize)]
pub struct One {
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub edit: Edit,
}
#[derive(Debug, Clone, Deserialize)]
pub struct Order {
    pub items: Vec<One>,
    pub format: String,
    #[serde(default)]
    pub quality: String,
    #[serde(default)]
    pub size: Size,
    /// Camera, date and place stay in the new file.
    #[serde(default)]
    pub details: bool,
    /// Only for another tool of NEXUS: nothing is put in the folder of the user.
    #[serde(default)]
    pub pass: bool,
}
#[derive(Debug, Clone, Default, Serialize)]
pub struct Job {
    pub running: bool,
    pub done: usize,
    pub total: usize,
    pub now: String,
    pub made: Vec<Value>,
    pub failed: Vec<(String, String)>,
}
#[derive(Clone, Default)]
pub struct PhotoDesk {
    job: Arc<Mutex<Job>>,
    stop: Arc<AtomicBool>,
}
fn poisoned<T>(_: T) -> NexusError {
    NexusError::Internal("The photo desk is stuck.".into())
}
/// What is shown while one works: larger than most windows, small enough to move at once.
const SHOWN: u32 = 2048;
/// A copy only to look at: written at once, without the search for the smallest file.
fn quick(img: &RgbaImage, to: &Path) -> NexusResult<()> {
    let out = std::io::BufWriter::new(std::fs::File::create(to)?);
    image::codecs::jpeg::JpegEncoder::new_with_quality(out, 95).encode_image(&DynamicImage::ImageRgba8(img.clone()).to_rgb8()).map_err(|e| NexusError::Conversion(e.to_string()))
}

/// A copy that was brought here for the page (`dir` is where they lie) and is of no use any more. Anything else stays where it is.
fn let_go(path: &Path, dir: &Path) {
    if path.parent().is_some_and(|p| p.starts_with(dir)) && !path.components().any(|c| c == std::path::Component::ParentDir) {
        let _ = std::fs::remove_file(path);
    }
}

/// The whole of a picture that no window opens by itself, an iPhone's HEIC or a scan in TIFF, as one that every window shows.
pub fn plain(path: &Path, dir: &Path) -> NexusResult<Value> {
    let pic = pictures::open(path);
    let_go(path, dir);
    let img = pic?.image;
    let scan = path.extension().is_some_and(|e| e.to_string_lossy().to_lowercase().starts_with("tif"));
    let mut out = std::io::Cursor::new(Vec::new());
    let kind = if scan || pictures::has_transparency(&img) {
        use image::codecs::png::{CompressionType, FilterType, PngEncoder};
        DynamicImage::ImageRgba8(img.to_rgba8()).write_with_encoder(PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Adaptive)).map_err(|e| NexusError::Conversion(e.to_string()))?;
        "image/png"
    } else {
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 97).encode_image(&img.to_rgb8()).map_err(|e| NexusError::Conversion(e.to_string()))?;
        "image/jpeg"
    };
    Ok(json!({ "type": kind, "data": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, out.into_inner()) }))
}

impl PhotoDesk {
    /// Opens any photo NEXUS can read, HEIC and TIFF too: a copy to look at, its size, the light around, and a proposal.
    pub fn open(&self, path: &Path, dir: &Path) -> NexusResult<Value> {
        let pic = pictures::open(path).inspect_err(|_| let_go(path, dir))?;
        let (w, h) = pic.image.dimensions();
        if w < 2 || h < 2 {
            let_go(path, dir);
            return Err(NexusError::Validation("This picture is too small to work on.".into()));
        }
        let small = if w.max(h) > SHOWN { pic.image.resize(SHOWN, SHOWN, imageops::FilterType::Triangle) } else { pic.image };
        let eight = small.to_rgba8();
        let clear = eight.pixels().any(|p| p[3] < 255);
        std::fs::create_dir_all(dir)?;
        let to = dir.join(format!("photo_{}.{}", uuid::Uuid::new_v4(), if clear { "png" } else { "jpg" }));
        if clear { pictures::write_png(&DynamicImage::ImageRgba8(eight.clone()), None, false, &to)?; } else { quick(&eight, &to)?; }
        let a = Around::of(&eight);
        // The light around in small numbers: the page puts it on the graphics card.
        let bytes: Vec<u8> = a.ab.iter().flatten().flat_map(|v| v.to_le_bytes()).collect();
        Ok(json!({ "width": w, "height": h, "shown": to, "clear": clear, "around": { "w": a.w, "h": a.h, "data": base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes) }, "auto": auto(&eight), "details": pic.exif.is_some() }))
    }

    pub fn now(&self) -> Job {
        self.job.lock().map(|j| j.clone()).unwrap_or_default()
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    /// Saves one photo or many, one after the other, each on all cores. Nothing is written over.
    pub fn save(&self, order: Order, dir: PathBuf) -> NexusResult<Job> {
        if order.items.is_empty() || order.items.len() > 500 {
            return Err(NexusError::Validation("Choose up to 500 photos.".into()));
        }
        if !["jpg", "png", "webp", "avif", "tiff"].contains(&order.format.as_str()) {
            return Err(NexusError::Validation("Choose JPG, PNG, WebP, AVIF or TIFF.".into()));
        }
        {
            let mut j = self.job.lock().map_err(poisoned)?;
            if j.running {
                return Err(NexusError::Validation("NEXUS is still saving the photos before.".into()));
            }
            *j = Job { running: true, total: order.items.len(), ..Job::default() };
        }
        self.stop.store(false, Ordering::Relaxed);
        let me = self.clone();
        std::thread::spawn(move || {
            for one in &order.items {
                if me.stop.load(Ordering::Relaxed) {
                    break;
                }
                if let Ok(mut j) = me.job.lock() { j.now = one.name.clone(); }
                let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| me.one(one, &order, &dir))).unwrap_or_else(|_| Err(NexusError::Conversion("This photo could not be worked on.".into())));
                if let Ok(mut j) = me.job.lock() {
                    match made { Ok(v) => { j.made.push(v); j.done += 1; } Err(e) => j.failed.push((one.name.clone(), e.to_string())) }
                }
            }
            if let Ok(mut j) = me.job.lock() { j.running = false; j.now.clear(); }
        });
        Ok(self.now())
    }

    fn one(&self, one: &One, order: &Order, dir: &Path) -> NexusResult<Value> {
        let src = Path::new(&one.path);
        let pic = pictures::open(src)?;
        crate::disk::room_for(dir, u64::from(pic.image.width()) * u64::from(pic.image.height()) * 4)?;
        let exif = pic.exif.filter(|_| order.details);
        let out = apply(pic.image, &one.edit, &order.size);
        let (w, h) = out.dimensions();
        std::fs::create_dir_all(dir)?;
        let stem = Path::new(&one.name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let name = crate::names::safe(&format!("{stem} edited.{}", if order.format == "tiff" { "tif" } else { &order.format }), 200).unwrap_or_else(|| format!("Photo edited.{}", order.format));
        let to = crate::names::free(dir, &name);
        // First under another name: a photo that is cut off half way is never taken for a finished one.
        let part = to.with_extension(format!("part.{}", to.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default()));
        let opaque = out.pixels().all(|p| p[3] == 255);
        let img = if opaque { DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(out).to_rgb8()) } else { DynamicImage::ImageRgba8(out) };
        let r = crate::converter::write_picture(&img, exif.as_deref(), &order.format, match (order.format.as_str(), order.quality.as_str()) { ("png", _) => "compact", (_, "") => "high", (_, q) => q }, &part).and_then(|_| Ok(std::fs::rename(&part, &to)?));
        if r.is_err() { let _ = std::fs::remove_file(&part); }
        r?;
        Ok(json!({ "name": to.file_name().map(|n| n.to_string_lossy().into_owned()), "path": to, "width": w, "height": h, "bytes": std::fs::metadata(&to).map(|m| m.len()).unwrap_or(0) }))
    }
}

#[cfg(test)]
mod tests;
