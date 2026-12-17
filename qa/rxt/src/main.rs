use rxing::{common::{HybridBinarizer, GlobalHistogramBinarizer}, multi::{qrcode::QRCodeMultiReader, MultipleBarcodeReader}, BinaryBitmap, DecodeHints, Luma8LuminanceSource, Reader};
use std::time::Instant;
fn main() {
    for f in std::env::args().skip(1) {
        let img = image::open(&f).unwrap();
        for side in [2400u32, 1400, 900, 560] {
            let long = img.width().max(img.height());
            if side != 2400 && side >= long { continue; }
            let l = if long > side { img.resize(side, side, image::imageops::FilterType::Triangle) } else { img.clone() }.to_luma8();
            println!("{f} {}x{}", l.width(), l.height());
            let raw = l.as_raw();
            let hints = DecodeHints { TryHarder: Some(true), AlsoInverted: Some(true), ..Default::default() };
            let t = Instant::now();
            let mut b = BinaryBitmap::new(HybridBinarizer::new(Luma8LuminanceSource::new(raw.clone(), l.width(), l.height()).unwrap()));
            let out = QRCodeMultiReader::default().decode_multiple_with_hints(&mut b, &hints).map(|v| v.iter().map(|x| x.getText().to_string()).collect::<Vec<_>>());
            println!("   multi  {:?} {:?}", t.elapsed(), out.map_err(|e| e.to_string()));
            let t = Instant::now();
            let mut b = BinaryBitmap::new(HybridBinarizer::new(Luma8LuminanceSource::new(raw.clone(), l.width(), l.height()).unwrap()));
            let out = rxing::qrcode::cpp_port::QrReader.decode_with_hints(&mut b, &hints).map(|x| x.getText().to_string());
            println!("   cpp    {:?} {:?}", t.elapsed(), out.map_err(|e| e.to_string()));
            let t = Instant::now();
            let mut b = BinaryBitmap::new(GlobalHistogramBinarizer::new(Luma8LuminanceSource::new(raw.clone(), l.width(), l.height()).unwrap()));
            let out = rxing::qrcode::QRCodeReader.decode_with_hints(&mut b, &hints).map(|x| x.getText().to_string());
            println!("   global {:?} {:?}", t.elapsed(), out.map_err(|e| e.to_string()));
            let t = Instant::now();
            let mut p = rqrr::PreparedImage::prepare(l.clone());
            let q: Vec<_> = p.detect_grids().iter().filter_map(|g| g.decode().ok().map(|d| d.1)).collect();
            println!("   rqrr   {:?} {:?}", t.elapsed(), q);
        }
    }
}
