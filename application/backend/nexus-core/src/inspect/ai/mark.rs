//! The invisible mark that the open picture models write into what they draw (the `invisible-watermark` way: Stable
//! Diffusion 1 and 2, SDXL, FLUX, InvokeAI). It lies in the blue of the picture, thousands of times over. It survives a
//! copy, not a smaller size or a strong JPEG: when it is there it says a lot, when it is not it says nothing.

use image::RgbImage;

pub struct Mark {
    pub who: &'static str,
    /// How many of its bits were read right, of how many.
    pub right: usize,
    pub of: usize,
}

fn bits(b: &[u8]) -> Vec<bool> {
    b.iter().flat_map(|x| (0..8).rev().map(move |i| x >> i & 1 == 1)).collect()
}
fn number(n: u64, len: u32) -> Vec<bool> {
    (0..len).rev().map(|i| n >> i & 1 == 1).collect()
}
fn known() -> Vec<(&'static str, Vec<bool>)> {
    vec![
        ("Stable Diffusion XL", number(0b1011_0011_1110_1100_1001_0000_0111_1011_1011_0001_1001_1110, 48)),
        // Written by a program that forgets the two zeros in front.
        ("FLUX", number(0b10_1010_1111_1110_1000_0111_1001_1100_1111_0101_0010_1110, 46)),
        ("FLUX", number(0b10_1010_1111_1110_1000_0111_1001_1100_1111_0101_0010_1110, 48)),
        ("Stable Diffusion 1", bits(b"StableDiffusionV1")),
        ("Stable Diffusion 2", bits(b"SDV2")),
        ("InvokeAI", bits(b"InvokeAI")),
    ]
}

/// One bit for every eight dots by eight, from the top left: is the largest number of the block in the upper half of its step?
fn scores(p: &RgbImage) -> Vec<bool> {
    const STEP: f32 = 36.0;
    let (w, h) = ((p.width() / 4 * 4) as usize, (p.height() / 4 * 4) as usize);
    let raw = p.as_raw();
    let row = p.width() as usize * 3;
    // The blue of the picture as OpenCV works it out, rounded to whole numbers as it does.
    let u = |x: usize, y: usize| -> f32 {
        let i = y * row + x * 3;
        let (r, g, b) = (i32::from(raw[i]), i32::from(raw[i + 1]), i32::from(raw[i + 2]));
        let l = (r * 4899 + g * 9617 + b * 1868 + 8192) >> 14;
        (((b - l) * 8061 + (128 << 14) + 8192) >> 14).clamp(0, 255) as f32
    };
    let (cw, ch) = (w / 2, h / 2);
    let mut out = Vec::with_capacity(cw / 4 * (ch / 4));
    let mut line = vec![0f32; cw * 4];
    for by in 0..ch / 4 {
        for y in 0..4 {
            for x in 0..cw {
                let (px, py) = (x * 2, (by * 4 + y) * 2);
                line[y * cw + x] = (u(px, py) + u(px + 1, py) + u(px, py + 1) + u(px + 1, py + 1)) / 2.0;
            }
        }
        for bx in 0..cw / 4 {
            let mut best = 0f32;
            for y in 0..4 {
                for x in 0..4 {
                    let v = line[y * cw + bx * 4 + x].abs();
                    if (x, y) != (0, 0) && v > best {
                        best = v;
                    }
                }
            }
            out.push(best % STEP > STEP / 2.0);
        }
    }
    out
}

pub fn find(p: &RgbImage) -> Option<Mark> {
    // In a small picture each bit is written too few times to be sure.
    if p.width() < 256 || p.height() < 256 {
        return None;
    }
    let s = scores(p);
    let mut best: Option<Mark> = None;
    for (who, want) in known() {
        let n = want.len();
        let (mut up, mut all) = (vec![0u32; n], vec![0u32; n]);
        for (i, b) in s.iter().enumerate() {
            up[i % n] += u32::from(*b);
            all[i % n] += 1;
        }
        let right = (0..n).filter(|i| (up[*i] * 2 > all[*i]) == want[*i]).count();
        // Wrong by chance less than once in a hundred million pictures; the short one has to be read without a mistake.
        let least = match n {
            32 => 32,
            46 | 48 => n - 2,
            n => n - n / 12,
        };
        if right >= least && best.as_ref().is_none_or(|b| right * b.of > b.right * n) {
            best = Some(Mark {
                who,
                right,
                of: n,
            });
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `NEXUS_PICTURES=/folder cargo test mark_folder -- --ignored --nocapture`: what is found in a folder of pictures.
    #[test]
    #[ignore]
    fn mark_folder() {
        let Ok(dir) = std::env::var("NEXUS_PICTURES") else { return };
        let mut all = vec![];
        crate::archives::list(std::path::Path::new(&dir), std::path::Path::new(&dir), &mut all).unwrap();
        let (mut n, mut k) = (0, 0);
        for (p, rel, folder) in all {
            if folder {
                continue;
            }
            let Some(i) = image::ImageReader::open(&p).ok().and_then(|r| r.with_guessed_format().ok()).and_then(|r| r.decode().ok()) else { continue };
            n += 1;
            if let Some(m) = find(&i.to_rgb8()) {
                k += 1;
                println!("{} {} {}/{}", rel.display(), m.who, m.right, m.of);
            }
        }
        println!("pictures {n}, marked {k}");
    }

    /// The other way round, as the models do it, on a picture of our own.
    fn write(p: &mut RgbImage, want: &[bool]) {
        // Into the blue only: every block of eight by eight becomes flat enough to carry its bit.
        let (bw, bh) = (p.width() / 8, p.height() / 8);
        for by in 0..bh {
            for bx in 0..bw {
                let b = want[((by * bw + bx) as usize) % want.len()];
                // A step is thirty-six; the mark sits a quarter or three quarters into it, and the number is twice the blue.
                let u = if b { 252.0 + 27.0 } else { 252.0 + 9.0 } / 2.0 - 128.0;
                for y in 0..8 {
                    for x in 0..8 {
                        let l = 120.0 + ((bx * 7 + by * 3) % 20) as f32;
                        let blue = l + u / 0.492;
                        let red = l;
                        let green = (l - 0.299 * red - 0.114 * blue) / 0.587;
                        p.put_pixel(bx * 8 + x, by * 8 + y, image::Rgb([red.round() as u8, green.round() as u8, blue.round() as u8]));
                    }
                }
            }
        }
    }

    #[test]
    fn a_mark_is_read_and_a_plain_picture_has_none() {
        for (who, want) in known() {
            let mut p = RgbImage::new(512, 512);
            write(&mut p, &want);
            let m = find(&p).unwrap_or_else(|| panic!("{who} was not read"));
            assert_eq!((m.who, m.right, m.of), (who, want.len(), want.len()));
        }
        let plain = RgbImage::from_fn(640, 480, |x, y| image::Rgb([(x / 3) as u8, (y / 2) as u8, ((x * y) % 251) as u8]));
        assert!(find(&plain).is_none());
        assert!(find(&RgbImage::new(600, 600)).is_none() && find(&RgbImage::new(100, 100)).is_none());
    }
}
