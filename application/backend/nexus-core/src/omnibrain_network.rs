//! Purely local network arithmetic and POSIX mode translation. Never probes a host.
use crate::omnibrain_tools::OmniToolOutput;
use regex::Regex;
use serde_json::{json, Value};
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::OnceLock,
    time::Instant,
};

pub(crate) fn query(prompt: &str) -> Option<(&'static str, &str)> {
    static CIDR: OnceLock<Regex> = OnceLock::new();
    static MODE: OnceLock<Regex> = OnceLock::new();
    let q = prompt.trim();
    if let Some(c)=CIDR.get_or_init(||Regex::new(r"^(?i:(?:(?:calculate|calcola)\s+)?(?:CIDR|subnet|sottorete)(?:\s+(?:for|di))?)(?:\s*:\s+|\s+)([a-fA-F0-9:.]+/\d{1,3})[?]?$" ).unwrap()).captures(q){return Some(("subnet",c.get(1)?.as_str()));}
    let c=MODE.get_or_init(||Regex::new(r"^(?i:(?:unix permissions|permessi unix|chmod))\s*:?\s*([0-7]{3,4}|[-rwxstST]{9})[?]?$" ).unwrap()).captures(q)?;
    Some(("unix_mode", c.get(1)?.as_str()))
}
fn subnet(input: &str) -> Option<Value> {
    let (ip, bits) = input.split_once('/')?;
    let prefix: u32 = bits.parse().ok()?;
    match ip.parse::<IpAddr>().ok()? {
        IpAddr::V4(addr) if prefix <= 32 => {
            let mask = u32::MAX.checked_shl(32 - prefix).unwrap_or(0);
            let n = u32::from(addr) & mask;
            let count = 1u64 << (32 - prefix);
            Some(
                json!({"network":format!("{}/{prefix}",Ipv4Addr::from(n)),"mask":Ipv4Addr::from(mask).to_string(),"broadcast":if prefix<31{Some(Ipv4Addr::from(n|!mask).to_string())}else{None},"addresses":count.to_string(),"hosts":if prefix<31{count-2}else{count},"source":"RFC 4632 (2006), RFC 3021 (2000); /31 assumes a point-to-point link"}),
            )
        }
        IpAddr::V6(addr) if prefix <= 128 => {
            let mask = u128::MAX.checked_shl(128 - prefix).unwrap_or(0);
            let n = u128::from(addr) & mask;
            let count = 1u128
                .checked_shl(128 - prefix)
                .map(|v| v.to_string())
                .unwrap_or_else(|| "340282366920938463463374607431768211456".into());
            Some(
                json!({"network":format!("{}/{prefix}",Ipv6Addr::from(n)),"mask":Ipv6Addr::from(mask).to_string(),"broadcast":null,"addresses":count,"hosts":null,"source":"RFC 4291 (2006): IPv6 has no broadcast addresses"}),
            )
        }
        _ => None,
    }
}
fn symbols(mode: u16) -> String {
    let mut s = String::with_capacity(9);
    for i in 0..3 {
        let group = (mode >> (6 - 3 * i)) & 7;
        let special = (mode >> (11 - i)) & 1 != 0;
        s.push(if group & 4 != 0 { 'r' } else { '-' });
        s.push(if group & 2 != 0 { 'w' } else { '-' });
        s.push(match (special, group & 1 != 0, i) {
            (false, true, _) => 'x',
            (false, false, _) => '-',
            (true, true, 2) => 't',
            (true, false, 2) => 'T',
            (true, true, _) => 's',
            _ => 'S',
        });
    }
    s
}
fn mode(input: &str) -> Option<Value> {
    let n = if input.len() <= 4 {
        u16::from_str_radix(input, 8).ok()?
    } else {
        if input.len() != 9 || !input.is_ascii() {
            return None;
        }
        let mut n = 0u16;
        for (i, ch) in input.bytes().enumerate() {
            let bit = 8 - i;
            match (i % 3, ch) {
                (_, b'-') => (),
                (0, b'r') | (1, b'w') | (2, b'x') => n |= 1 << bit,
                (2, b's' | b'S') if i < 8 => {
                    n |= 1 << (11 - i / 3);
                    if ch == b's' {
                        n |= 1 << bit;
                    }
                }
                (2, b't' | b'T') if i == 8 => {
                    n |= 1 << 9;
                    if ch == b't' {
                        n |= 1;
                    }
                }
                _ => return None,
            }
        }
        n
    };
    Some(
        json!({"octal":format!("{n:04o}"),"symbolic":symbols(n),"source":"POSIX.1-2024, chmod: file mode bits (not ACLs)"}),
    )
}
pub(crate) fn run(prompt: &str) -> Option<OmniToolOutput> {
    let t = Instant::now();
    let (tool, arg) = query(prompt)?;
    let value = match tool {
        "subnet" => subnet(arg),
        _ => mode(arg),
    };
    let valid = value.is_some();
    let data = value.unwrap_or(Value::Null);
    let text = |key: &str| data[key].as_str().unwrap_or("—");
    let it =
        prompt.to_lowercase().contains("sottorete") || prompt.to_lowercase().contains("permessi");
    let msg = if !valid {
        if it {
            "Indirizzo, prefisso o permessi non validi."
        } else {
            "Invalid address, prefix or permissions."
        }
        .to_string()
    } else if tool == "unix_mode" {
        format!("`{}` ↔ `{}`", text("octal"), text("symbolic"))
    } else {
        format!(
            "{}: **{}**\n\n{}: `{}` · Broadcast: `{}` · {}: {}{}",
            if it { "Rete" } else { "Network" },
            text("network"),
            if it { "Maschera" } else { "Mask" },
            text("mask"),
            text("broadcast"),
            if it { "Indirizzi" } else { "Addresses" },
            text("addresses"),
            data["hosts"]
                .as_u64()
                .map(|h| format!(" · Hosts: {h}"))
                .unwrap_or_default()
        )
    };
    let block = if valid {
        format!("{msg}\n\n{}", text("source"))
    } else {
        msg.clone()
    };
    Some(OmniToolOutput {
        tool: tool.into(),
        title: if tool == "subnet" {
            "CIDR"
        } else {
            "Unix permissions"
        }
        .into(),
        ok: valid,
        verified: valid,
        duration_ms: t.elapsed().as_secs_f64() * 1000.,
        summary: msg,
        markdown_block: block,
        structured: data,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn posix_roundtrip() {
        for n in 0..=0o7777 {
            let x = symbols(n);
            assert_eq!(mode(&x).unwrap()["octal"], format!("{n:04o}"));
        }
        assert!(mode("xrwxrwxrw").is_none());
    }
    #[test]
    fn cidr_boundaries() {
        assert!(subnet("192.0.2.1/33").is_none());
        assert!(subnet("::/129").is_none());
        assert_eq!(
            subnet("::/0").unwrap()["addresses"],
            "340282366920938463463374607431768211456"
        );
        assert_eq!(subnet("127.0.0.1/0").unwrap()["addresses"], "4294967296");
    }
    #[test]
    fn exam() {
        let cases: Vec<Value> =
            serde_json::from_str(include_str!("../../../../qa/ai_exam/questions.json")).unwrap();
        let mut n = 0;
        for row in cases.iter().filter(|r| r["field"] == "networking") {
            let q = row["question"].as_str().unwrap();
            assert!(crate::omnibrain_router::classify_task(q, &[]).can_execute_deterministically);
            let out = run(q).unwrap();
            assert!(out.verified);
            for (k, v) in row["expected"].as_object().unwrap() {
                assert_eq!(&out.structured[k], v, "{q} {k}");
            }
            n += 1;
        }
        assert!(n >= 12);
        println!("networking: {n}/{n}");
    }
}
