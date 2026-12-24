use super::*;

fn page(flags: u8, used: u8, errors: u64) -> Vec<u8> {
    let mut l = vec![0u8; 512];
    l[0] = flags;
    l[1..3].copy_from_slice(&314u16.to_le_bytes()); // 41 degrees
    (l[3], l[4], l[5]) = (100, 10, used);
    l[48..56].copy_from_slice(&24_000_000u64.to_le_bytes());
    l[128..136].copy_from_slice(&1240u64.to_le_bytes());
    l[160..168].copy_from_slice(&errors.to_le_bytes());
    l
}
fn read(log: &[u8]) -> Drive {
    let mut d = Drive { verdict: "unknown", ..Drive::default() };
    nvme(log, &mut d);
    d
}

#[test]
fn a_drive_tells_how_it_is() {
    let d = read(&page(0, 3, 0));
    assert_eq!((d.verdict, d.left_pct, d.celsius, d.hours, d.errors), ("good", Some(97), Some(41), Some(1240), Some(0)));
    assert_eq!(d.written_bytes, Some(12_288_000_000_000));
    let d = read(&page(0, 92, 1));
    assert_eq!((d.verdict, d.why.len()), ("watch", 2), "{:?}", d.why);
    assert_eq!(read(&page(0, 255, 0)).left_pct, Some(0), "one may use it beyond its promised life");
    let d = read(&page(0b1101, 50, 0));
    assert_eq!((d.verdict, d.why.len()), ("bad", 3), "{:?}", d.why);
    assert_eq!(read(&page(0b0010, 1, 0)).verdict, "watch", "heat passes");
    assert_eq!((read(&[0; 512]).verdict, read(&page(0, 1, 0)[..100]).verdict), ("unknown", "unknown"), "an empty page says nothing");
}

#[test]
fn a_drive_and_a_battery_say_who_they_are() {
    let mut a = vec![0u8; 200];
    for (at, v) in [(12usize, 0u32), (16, 60), (28, 17)] { a[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
    a[60..60 + 24].copy_from_slice(b"KINGSTON SNV2S1000G    \0");
    assert_eq!(named(&a), ("KINGSTON SNV2S1000G".into(), 17));
    a[12..16].copy_from_slice(&100u32.to_le_bytes());
    a[100..108].copy_from_slice(b"WDC     ");
    assert_eq!(named(&a).0, "WDC KINGSTON SNV2S1000G");
    assert_eq!(named(&[0; 8]), (String::new(), 0));
    let page = |can: u32, new: u32, now: u32, cycles: u32| -> Vec<u8> { [can, 1, 0, new, now, 0, 0, 0, cycles].iter().flat_map(|n| n.to_le_bytes()).collect() };
    let b = battery(&page(0x8000_0000, 60_000, 52_140, 214)).unwrap();
    assert_eq!((b.health_pct, b.cycles, b.now_mwh), (Some(86.9), Some(214), Some(52_140)));
    assert_eq!(battery(&page(0x8000_0000, 60_000, 61_000, 0)).map(|b| (b.health_pct, b.cycles)), Some((Some(100.0), None)), "a new one often holds more than it says");
    assert_eq!(battery(&page(0xC000_0000, 100, 80, 0)).map(|b| (b.health_pct, b.now_mwh)), Some((Some(80.0), None)), "shares are not watt hours");
    assert!(battery(&page(0xA000_0000, 1, 1, 0)).is_none() && battery(&[1, 2]).is_none(), "nor is a UPS the battery of a laptop");
    println!("{:?}", super::read());
}
