//! Sealed provenance (C2PA, "Content Credentials"): who signed the picture, with what it was made, and whether it
//! is still the picture that was signed. The seal is really checked: the signature over the claim, the prints of
//! every statement, the print of the picture, and whether the signer is on the list of the C2PA.
//!
//! What a good seal proves: these statements were signed by this signer and nothing was changed since.
//! What it does not prove: that the statements are true.

use super::cbor::{self, Cbor};
use super::parts::{self, be32};
use serde::Serialize;
use sha2::{Digest, Sha256, Sha384, Sha512};
use std::ops::Range;

/// The official list of signers (c2pa-org/conformance-public, trust-list), as it was in December 2026.
const LIST: &str = include_str!("c2pa_signers.txt");
/// The first list, used until 2025 (contentauth/verify-site): most of the pictures around were signed by those on it.
/// Those who sign the others, and the prints of single signers.
const BEFORE: (&str, &str) = (include_str!("c2pa_signers_before.txt"), include_str!("c2pa_signers_single.txt"));

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Seal {
    /// `true`: nothing was changed since it was signed. `false`: something was. `None`: it could not be checked.
    pub whole: Option<bool>,
    /// The signer is on the list of the C2PA.
    pub listed: Option<bool>,
    pub signer: Option<String>,
    pub signed_at: Option<String>,
    /// The program that made the claim.
    pub made_with: Option<String>,
    pub title: Option<String>,
    /// What was done, in order.
    pub steps: Vec<Step>,
    /// A step says that a trained model made the picture, or a part of it.
    pub ai: Option<Ai>,
    /// Pictures it was made from.
    pub from: Vec<String>,
    /// How each check ended, in words.
    pub checks: Vec<Check>,
    pub manifests: usize,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Step {
    pub what: String,
    pub with: Option<String>,
    pub when: Option<String>,
    pub source: Option<String>,
}
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Ai {
    All,
    Part,
}
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Check {
    pub ok: Option<bool>,
    pub text: String,
}

/// A box of the seal with its name and what is in it.
struct Node {
    label: String,
    /// Without the eight bytes of its head: this is what prints are made of.
    body: Range<usize>,
    children: Vec<Node>,
    /// The first box in it that is not its description, by kind.
    content: Option<([u8; 4], Range<usize>)>,
}
fn tree(b: &[u8], r: Range<usize>, deep: u8) -> Vec<Node> {
    if deep > 8 {
        return vec![];
    }
    parts::boxes(b, r)
        .into_iter()
        .filter(|x| &x.name == b"jumb")
        .filter_map(|x| {
            let inner = parts::boxes(b, x.data.clone());
            let d = inner.first().filter(|d| &d.name == b"jumd")?.data.clone();
            // Sixteen bytes of kind, one of switches, then the name.
            let label = if b.get(d.start + 16)? & 2 != 0 {
                let rest = b.get(d.start + 17..d.end)?;
                String::from_utf8_lossy(&rest[..rest.iter().position(|c| *c == 0)?]).into_owned()
            } else {
                String::new()
            };
            Some(Node {
                label,
                body: x.data.clone(),
                content: inner.iter().skip(1).find(|c| &c.name != b"jumb").map(|c| (c.name, c.data.clone())),
                children: tree(b, inner.first()?.whole.end..x.data.end, deep + 1),
            })
        })
        .collect()
}

/// Where the seal lies in a file, and the seal put together.
pub fn find(b: &[u8]) -> Option<Vec<u8>> {
    if let Some(j) = parts::jpeg(b) {
        // Pieces of 64 KB, in order; each repeats the head of the box after its number.
        let mut list: Vec<(u16, usize, &[u8])> = vec![];
        for s in j.head.iter().filter(|s| s.marker == 0xEB) {
            let d = &b[s.data.clone()];
            if d.len() > 16 && &d[..2] == b"JP" {
                list.push((u16::from_be_bytes([d[2], d[3]]), be32(d, 4)?, &d[8..]));
            }
        }
        let first = list.iter().find(|(_, z, d)| *z == 1 && &d[4..8] == b"jumb").map(|x| x.0)?;
        list.retain(|x| x.0 == first);
        list.sort_by_key(|x| x.1);
        let mut out: Vec<u8> = vec![];
        for (_, z, d) in list {
            out.extend_from_slice(if z == 1 { d } else { d.get(8..)? });
        }
        return Some(out);
    }
    if let Some((c, _)) = parts::png(b) {
        return c.iter().find(|c| &c.name == b"caBX").map(|c| b[c.data.clone()].to_vec());
    }
    if let Some(c) = parts::riff(b) {
        return c.iter().find(|c| &c.name == b"C2PA").map(|c| b[c.data.clone()].to_vec());
    }
    // HEIC, AVIF, MP4: a box of its own, `uuid` with a fixed number, then its purpose.
    const BOX: [u8; 16] = [0xD8, 0xFE, 0xC3, 0xD6, 0x1B, 0x0E, 0x48, 0x3C, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7E, 0xC4, 0x81];
    parts::boxes(b, 0..b.len()).iter().filter(|x| &x.name == b"uuid").find_map(|x| {
        let d = &b[x.data.clone()];
        if d.get(..16)? != BOX {
            return None;
        }
        let rest = d.get(20..)?;
        let end = rest.iter().position(|c| *c == 0)?;
        (&rest[..end] == b"manifest").then(|| rest.get(end + 9..).map(<[u8]>::to_vec))?
    })
}

fn print(alg: &str, pieces: &[&[u8]]) -> Option<Vec<u8>> {
    macro_rules! run {
        ($h:ty) => {{
            let mut h = <$h>::new();
            pieces.iter().for_each(|p| h.update(p));
            Some(h.finalize().to_vec())
        }};
    }
    match alg {
        "sha256" => run!(Sha256),
        "sha384" => run!(Sha384),
        "sha512" => run!(Sha512),
        _ => None,
    }
}

/* ---------------------------------------------------------------- the certificate */

/// One value of DER: its kind, where what is in it lies, and where it ends.
fn der(b: &[u8], i: usize) -> Option<(u8, Range<usize>, usize)> {
    let tag = *b.get(i)?;
    let l = *b.get(i + 1)? as usize;
    let (from, len) = if l < 128 {
        (i + 2, l)
    } else {
        let n = l & 127;
        if n == 0 || n > 4 {
            return None;
        }
        (i + 2 + n, b.get(i + 2..i + 2 + n)?.iter().fold(0usize, |a, x| a << 8 | *x as usize))
    };
    let to = from.checked_add(len).filter(|t| *t <= b.len())?;
    Some((tag, from..to, to))
}
fn inside(b: &[u8], r: Range<usize>) -> Vec<(u8, Range<usize>, Range<usize>)> {
    let mut out = vec![];
    let mut i = r.start;
    while i < r.end {
        let Some((t, d, to)) = der(b, i) else { break };
        out.push((t, d, i..to));
        i = to;
    }
    out
}
struct Cert {
    /// The public key as `ring` wants it.
    key: Vec<u8>,
    name: Option<String>,
    firm: Option<String>,
    from: Option<String>,
}
fn cert(c: &[u8]) -> Option<Cert> {
    let outer = der(c, 0)?.1;
    let tbs = der(c, outer.start)?.1;
    let mut p = inside(c, tbs);
    if p.first()?.0 == 0xA0 {
        p.remove(0);
    }
    // Number, algorithm, who issued it, how long it is good, whose it is, the key.
    let (valid, subject, spki) = (p.get(3)?, p.get(4)?, p.get(5)?);
    let of = |oid: &[u8]| {
        inside(c, subject.1.clone()).into_iter().find_map(|set| {
            let seq = inside(c, set.1).into_iter().next()?;
            let kv = inside(c, seq.1);
            (&c[kv.first()?.1.clone()] == oid).then(|| String::from_utf8_lossy(&c[kv.get(1)?.1.clone()]).into_owned().into())?
        })
    };
    let bits = inside(c, spki.1.clone()).into_iter().find(|x| x.0 == 3)?.1;
    let day = inside(c, valid.1.clone()).into_iter().next().map(|x| String::from_utf8_lossy(&c[x.1]).into_owned());
    Some(Cert {
        key: c.get(bits.start + 1..bits.end)?.to_vec(),
        name: of(&[0x55, 4, 3]),
        firm: of(&[0x55, 4, 10]),
        from: day,
    })
}
/// `240601103321Z` or `20240601103321Z`, as seconds.
fn seconds(t: &str) -> Option<u64> {
    let t = t.trim_end_matches('Z');
    let t = if t.len() == 12 { format!("20{t}") } else { t.to_string() };
    chrono::NaiveDateTime::parse_from_str(&t, "%Y%m%d%H%M%S").ok()?.and_utc().timestamp().try_into().ok()
}

fn signed(alg: i128, key: &[u8], data: &[u8], sig: &[u8]) -> Option<bool> {
    use ring::signature as s;
    let how: &dyn s::VerificationAlgorithm = match alg {
        -7 => &s::ECDSA_P256_SHA256_FIXED,
        -35 => &s::ECDSA_P384_SHA384_FIXED,
        -8 => &s::ED25519,
        -37 => &s::RSA_PSS_2048_8192_SHA256,
        -38 => &s::RSA_PSS_2048_8192_SHA384,
        -39 => &s::RSA_PSS_2048_8192_SHA512,
        _ => return None,
    };
    Some(s::UnparsedPublicKey::new(how, key).verify(data, sig).is_ok())
}

/// RSA keys that are only good for the PSS kind of signature: the C2PA allows them, the web does not use them.
#[derive(Debug)]
struct Pss(rustls::pki_types::AlgorithmIdentifier, &'static ring::signature::RsaParameters);
impl rustls::pki_types::SignatureVerificationAlgorithm for Pss {
    fn verify_signature(&self, key: &[u8], message: &[u8], signature: &[u8]) -> Result<(), rustls::pki_types::InvalidSignature> {
        ring::signature::UnparsedPublicKey::new(self.1, key).verify(message, signature).map_err(|_| rustls::pki_types::InvalidSignature)
    }
    fn public_key_alg_id(&self) -> rustls::pki_types::AlgorithmIdentifier {
        self.0
    }
    fn signature_alg_id(&self) -> rustls::pki_types::AlgorithmIdentifier {
        self.0
    }
}

/// Is there a way from this certificate to one of the list? Looked at on the day it became good: that it has run
/// out since does not make what it signed wrong.
fn listed(chain: &[Vec<u8>], pem: &str, day: Option<u64>) -> Option<bool> {
    use rustls::pki_types::{CertificateDer, UnixTime, alg_id};
    static PSS: [Pss; 3] = [Pss(alg_id::RSA_PSS_SHA256, &ring::signature::RSA_PSS_2048_8192_SHA256), Pss(alg_id::RSA_PSS_SHA384, &ring::signature::RSA_PSS_2048_8192_SHA384), Pss(alg_id::RSA_PSS_SHA512, &ring::signature::RSA_PSS_2048_8192_SHA512)];
    let mut ways = webpki::ALL_VERIFICATION_ALGS.to_vec();
    ways.extend(PSS.iter().map(|p| p as &dyn rustls::pki_types::SignatureVerificationAlgorithm));
    let roots: Vec<Vec<u8>> = pem
        .split("-----BEGIN CERTIFICATE-----")
        .skip(1)
        .filter_map(|p| {
            use base64::Engine;
            let body: String = p.split("-----END").next()?.chars().filter(|c| !c.is_whitespace()).collect();
            base64::engine::general_purpose::STANDARD.decode(body).ok()
        })
        .collect();
    let roots: Vec<CertificateDer<'_>> = roots.iter().map(|r| CertificateDer::from(r.as_slice())).collect();
    let anchors: Vec<_> = roots.iter().filter_map(|r| webpki::anchor_from_trusted_cert(r).ok()).collect();
    let leaf = CertificateDer::from(chain.first()?.as_slice());
    let between: Vec<CertificateDer<'_>> = chain[1..].iter().map(|c| CertificateDer::from(c.as_slice())).collect();
    let end = webpki::EndEntityCert::try_from(&leaf).ok()?;
    let at = UnixTime::since_unix_epoch(std::time::Duration::from_secs(day? + 3600));
    // For signing mail, for signing documents, or made for this.
    const USES: [&[u8]; 3] = [&[0x2B, 6, 1, 5, 5, 7, 3, 4], &[0x2B, 6, 1, 5, 5, 7, 3, 36], &[0x2B, 6, 1, 4, 1, 0x83, 0xE8, 0x5E, 2, 1]];
    let mut unknown = false;
    for u in USES {
        // The signer must have one of these uses; those above it may leave it unsaid.
        if !chain[0].windows(u.len() + 2).any(|w| w[0] == 6 && w[1] as usize == u.len() && &w[2..] == u) {
            continue;
        }
        match end.verify_for_usage(&ways, &anchors, &between, at, webpki::KeyUsage::required_if_present(u), None, None) {
            Ok(_) => return Some(true),
            // A kind of signature that cannot be checked here is not a wrong one.
            Err(webpki::Error::UnsupportedSignatureAlgorithmContext(_) | webpki::Error::UnsupportedSignatureAlgorithmForPublicKeyContext(_)) => unknown = true,
            Err(_) => {}
        }
    }
    if unknown { None } else { Some(false) }
}

/* ---------------------------------------------------------------- putting it together */

fn words(action: &str) -> &str {
    match action.trim_start_matches("c2pa.") {
        "created" => "Created",
        "opened" => "Opened",
        "placed" => "Another picture was put in",
        "edited" | "drawing" | "filtered" => "Edited",
        "edited.metadata" => "Data about it was changed",
        "color_adjustments" => "Colours changed",
        "cropped" => "Cropped",
        "resized" | "resized.proportional" => "Resized",
        "orientation" => "Turned",
        "converted" | "transcoded" | "repackaged" => "Saved in another format",
        "removed" => "Something was taken out",
        "published" => "Published",
        "watermarked" | "watermarked.bound" | "watermarked.unbound" => "Marked with a hidden watermark",
        "unknown" => "Something this program cannot name",
        o => o,
    }
}
fn agent(v: Option<&Cbor>) -> Option<String> {
    let v = v?;
    v.text().map(str::to_string).or_else(|| Some([v.get("name")?.text()?, v.get("version").and_then(Cbor::text).unwrap_or("")].join(" ").trim().to_string()))
}

pub fn read(file: &[u8]) -> Option<Seal> {
    read_with(file, LIST)
}
fn read_with(file: &[u8], list: &str) -> Option<Seal> {
    let s = find(file)?;
    let store = tree(&s, 0..s.len(), 0);
    let all = &store.first()?.children;
    // The last one is the one that counts; the others are those of the pictures it was made from.
    let m = all.last()?;
    let part = |n: &str| m.children.iter().find(|c| c.label == n || c.label.starts_with(&format!("{n}.v")));
    let claim_at = part("c2pa.claim")?.content.as_ref()?.1.clone();
    let claim = cbor::read(&s[claim_at.clone()])?;
    let said = part("c2pa.assertions");
    let mut checks: Vec<Check> = vec![];
    let mut add = |ok: Option<bool>, good: &str, wrong: &str, unknown: &str| {
        checks.push(Check {
            ok,
            text: match ok {
                Some(true) => good,
                Some(false) => wrong,
                None => unknown,
            }
            .into(),
        });
        ok
    };

    // 1. The signature over the claim.
    let sig = part("c2pa.signature").and_then(|n| cbor::read(&s[n.content.as_ref()?.1.clone()]));
    let mut chain: Vec<Vec<u8>> = vec![];
    let mut signed_at = None;
    let sig_ok = sig.as_ref().and_then(|v| {
        let l = v.list()?;
        let (head, open, sig) = (l.first()?.bytes()?, l.get(1)?, l.get(3)?.bytes()?);
        let inner = cbor::read(head)?;
        let certs = inner.at(33).or_else(|| inner.get("x5chain")).or_else(|| open.at(33)).or_else(|| open.get("x5chain"))?;
        chain = match certs {
            Cbor::Bytes(b) => vec![b.clone()],
            c => c.list()?.iter().filter_map(|x| x.bytes().map(<[u8]>::to_vec)).collect(),
        };
        // The stamp of a clock that was trusted, with the time written in it in plain letters.
        for k in ["sigTst2", "sigTst"] {
            let stamp = open.get(k).and_then(|t| t.get("tstTokens")).and_then(Cbor::list).and_then(|t| t.first()?.get("val")?.bytes());
            signed_at = signed_at.take().or_else(|| stamp.and_then(stamp_time));
        }
        let mut data = vec![0x84];
        cbor::write_bytes(&mut data, 3, b"Signature1");
        cbor::write_bytes(&mut data, 2, head);
        cbor::write_bytes(&mut data, 2, b"");
        cbor::write_bytes(&mut data, 2, &s[claim_at.clone()]);
        signed(inner.at(1)?.int()?, &cert(chain.first()?)?.key, &data, sig)
    });
    add(sig_ok, "The signature is right", "The signature does not belong to what was signed", "The signature is of a kind NEXUS cannot check");

    // 2. The print of every statement the claim speaks of.
    let alg = claim.get("alg").and_then(Cbor::text).unwrap_or("sha256");
    let mut prints: Option<bool> = Some(true);
    let mut hard: Option<&Node> = None;
    for a in ["assertions", "created_assertions", "gathered_assertions"].iter().filter_map(|k| claim.get(k)?.list()).flatten() {
        let (Some(url), Some(hash)) = (a.get("url").and_then(Cbor::text), a.get("hash").and_then(Cbor::bytes)) else { continue };
        let label = url.rsplit('/').next().unwrap_or(url);
        let node = said.and_then(|s| s.children.iter().find(|c| c.label == label));
        let same = match node {
            Some(n) => print(a.get("alg").and_then(Cbor::text).unwrap_or(alg), &[&s[n.body.clone()]]).map(|p| p == hash),
            None => Some(false),
        };
        if label.starts_with("c2pa.hash.") {
            hard = node.or(hard);
        }
        prints = match (prints, same) {
            (Some(false), _) | (_, Some(false)) => Some(false),
            (None, _) | (_, None) => None,
            _ => Some(true),
        };
    }
    add(prints, "Every statement is as it was signed", "A statement was changed after it was signed", "Some statements cannot be checked");

    // 3. The print of the picture itself, without the place of the seal.
    let same = hard.and_then(|n| {
        let h = cbor::read(&s[n.content.as_ref()?.1.clone()])?;
        if n.label.starts_with("c2pa.hash.boxes") || n.label.starts_with("c2pa.hash.bmff") {
            return None;
        }
        let mut gaps: Vec<(usize, usize)> = h.get("exclusions").and_then(Cbor::list).unwrap_or(&[]).iter().filter_map(|e| Some((usize::try_from(e.get("start")?.int()?).ok()?, usize::try_from(e.get("length")?.int()?).ok()?))).collect();
        gaps.sort_unstable();
        let mut pieces = vec![];
        let mut i = 0;
        for (from, len) in gaps {
            if from < i || from.checked_add(len)? > file.len() {
                return Some(false);
            }
            pieces.push(&file[i..from]);
            i = from + len;
        }
        pieces.push(&file[i..]);
        Some(print(h.get("alg").and_then(Cbor::text).unwrap_or(alg), &pieces)? == h.get("hash")?.bytes()?)
    });
    add(same, "The picture is the one that was signed", "The picture was changed after it was signed", "Whether the picture was changed cannot be checked for this kind of seal");

    // 4. Who signed it.
    let leaf = chain.first().and_then(|c| cert(c));
    let on = listed(&chain, list, leaf.as_ref().and_then(|c| seconds(c.from.as_deref()?)));
    let before = on != Some(true) && list == LIST && {
        let day = leaf.as_ref().and_then(|c| seconds(c.from.as_deref()?));
        chain.first().is_some_and(|c| BEFORE.1.contains(&hex::encode(sha2::Sha256::digest(c)))) || listed(&chain, BEFORE.0, day) == Some(true)
    };
    // Anybody can put the papers of a known signer next to a signature that is not theirs.
    let forged = sig_ok == Some(false);
    let on = if forged { None } else if before { Some(true) } else { on };
    add(
        on,
        if before { "The signer is on the first list of the C2PA, used until 2025" } else { "The signer is on the list of the C2PA" },
        "The signer is not on the list of the C2PA: the name can be anything",
        if forged { "Who signed it cannot be known: the signature is not of the one it names" } else { "Whether the signer is on the list of the C2PA cannot be checked" },
    );

    let whole = match (sig_ok, prints, same) {
        (Some(false), ..) | (_, Some(false), _) | (_, _, Some(false)) => Some(false),
        (Some(true), Some(true), Some(true)) => Some(true),
        _ => None,
    };

    let Past {
        steps,
        ai,
        from,
        broken,
    } = past(&s, all, m, 0);
    if broken {
        checks.push(Check {
            ok: Some(false),
            text: "The seal of a picture it was made from was changed afterwards: what it says is left out".into(),
        });
    }
    let info = claim.get("claim_generator_info").map(|v| v.list().and_then(<[Cbor]>::first).unwrap_or(v));
    Some(Seal {
        whole,
        listed: on,
        signer: leaf.and_then(|c| match (c.name, c.firm) {
            (Some(n), Some(f)) if n != f => Some(format!("{n} ({f})")),
            (n, f) => n.or(f),
        }),
        signed_at,
        made_with: agent(info).or_else(|| claim.get("claim_generator").and_then(Cbor::text).map(|t| t.split(' ').next().unwrap_or(t).replace(['_', '/'], " "))),
        title: claim.get("dc:title").and_then(Cbor::text).map(str::to_string),
        steps,
        ai,
        from,
        checks,
        manifests: all.len(),
    })
}

/// What was done to a picture, before and after this seal.
#[derive(Default)]
struct Past {
    steps: Vec<Step>,
    ai: Option<Ai>,
    from: Vec<String>,
    broken: bool,
}
/// A picture can be signed again and again: ChatGPT, for one, puts the seal of the model inside its own. What the inner
/// one says holds, when it is the very one that the outer one signed over.
fn past(s: &[u8], all: &[Node], m: &Node, deep: u8) -> Past {
    let mut out = Past::default();
    let mut own = vec![];
    let mut others: Vec<(bool, Past)> = vec![];
    let said: Vec<(&str, Cbor)> = m.children.iter().find(|c| c.label == "c2pa.assertions").map(|a| a.children.iter().filter_map(|n| Some((n.label.as_str(), cbor::read(&s[n.content.as_ref()?.1.clone()])?))).collect()).unwrap_or_default();
    let pictures = said.iter().filter(|x| x.0.starts_with("c2pa.ingredient") && x.1.get("relationship").and_then(Cbor::text) != Some("inputTo")).count();
    for (label, c) in &said {
        if label.starts_with("c2pa.actions") {
            for a in c.get("actions").and_then(Cbor::list).unwrap_or(&[]) {
                let source = a.get("digitalSourceType").or_else(|| a.get("parameters").and_then(|p| p.get("digitalSourceType"))).and_then(Cbor::text);
                let is = source.and_then(super::xmp::source_type);
                if is.is_some_and(|x| x.1) {
                    let whole = source.is_some_and(|s| s.ends_with("/trainedAlgorithmicMedia")) && a.get("action").and_then(Cbor::text) == Some("c2pa.created");
                    out.ai = Some(if whole || out.ai == Some(Ai::All) { Ai::All } else { Ai::Part });
                }
                own.push(Step {
                    what: words(a.get("action").and_then(Cbor::text).unwrap_or("c2pa.unknown")).to_string(),
                    with: agent(a.get("softwareAgent")),
                    when: a.get("when").and_then(Cbor::text).map(str::to_string),
                    source: is.map(|x| x.0.to_string()),
                });
            }
        } else if label.starts_with("c2pa.ingredient") {
            out.from.extend(c.get("dc:title").or_else(|| c.get("title")).and_then(Cbor::text).map(str::to_string));
            let way = c.get("relationship").and_then(Cbor::text).unwrap_or("");
            let Some((url, link)) = ["activeManifest", "c2pa_manifest"].iter().find_map(|k| Some((c.get(k)?.get("url")?.text()?, c.get(k)?))) else { continue };
            let Some(inner) = all.iter().find(|n| Some(n.label.as_str()) == url.rsplit('/').next()) else { continue };
            // Something given to a model as an example is not what the picture was before.
            if deep > 6 || way == "inputTo" || std::ptr::eq(inner, m) {
                continue;
            }
            let print = print(link.get("alg").and_then(Cbor::text).unwrap_or("sha256"), &[&s[inner.body.clone()]]);
            if print.is_some_and(|p| Some(p.as_slice()) != link.get("hash").and_then(Cbor::bytes)) {
                out.broken = true;
                continue;
            }
            others.push((way == "parentOf" || pictures == 1, past(s, all, inner, deep + 1)));
        }
    }
    for (before, p) in others {
        out.broken |= p.broken;
        if before {
            out.steps.extend(p.steps);
            out.ai = p.ai.filter(|a| *a == Ai::All).or(out.ai).or(p.ai);
        } else if p.ai.is_some() {
            out.ai = out.ai.or(Some(Ai::Part));
        }
    }
    out.steps.extend(own);
    out.steps.truncate(60);
    out
}

/// The time in a stamp (RFC 3161) is the only one written as `20240601103321Z`.
fn stamp_time(b: &[u8]) -> Option<String> {
    b.windows(17).find_map(|w| {
        // Kind "generalized time", fifteen letters long.
        if w[0] != 0x18 || w[1] != 15 || w[16] != b'Z' || !w[2..16].iter().all(u8::is_ascii_digit) {
            return None;
        }
        let t = std::str::from_utf8(&w[2..16]).ok()?;
        chrono::NaiveDateTime::parse_from_str(t, "%Y%m%d%H%M%S").ok().map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const TEST_LIST: &str = include_str!("../../tests/seals/test_signers.txt");
    fn seal(name: &str, list: &str) -> Option<Seal> {
        read_with(&std::fs::read(format!("{}/tests/seals/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap(), list)
    }

    /// The pictures are those the official library is tested with (contentauth/c2pa-rs, Apache-2.0 or MIT).
    #[test]
    fn a_right_seal_is_right_and_says_who_and_how() {
        let s = seal("CA.jpg", TEST_LIST).unwrap();
        assert_eq!((s.whole, s.listed), (Some(true), Some(true)), "{:?}", s.checks);
        assert!(s.signer.as_deref().unwrap().contains("C2PA"), "{:?}", s.signer);
        assert!(s.steps.iter().any(|x| x.what == "Opened"));
        assert!(!s.from.is_empty());
        // The same picture, with the real list: the signer of the tests is nobody.
        assert_eq!(seal("CA.jpg", LIST).unwrap().listed, Some(false));
    }

    #[test]
    fn a_changed_picture_and_a_wrong_signature_are_found() {
        let x = seal("XCA.jpg", TEST_LIST).unwrap();
        assert_eq!(x.whole, Some(false));
        assert_eq!((x.checks[0].ok, x.checks[2].ok), (Some(true), Some(false)), "{:?}", x.checks);
        let e = seal("E-sig-CA.jpg", TEST_LIST).unwrap();
        assert_eq!((e.whole, e.checks[0].ok), (Some(false), Some(false)), "{:?}", e.checks);
        // The papers in it are those of a known signer, but the signature is not theirs.
        assert!(e.listed.is_none() && e.checks.iter().any(|c| c.text.contains("cannot be known")), "{:?}", e.checks);
        assert!(seal("no_manifest.jpg", TEST_LIST).is_none());
        // One letter of the picture, changed here.
        let mut b = std::fs::read(format!("{}/tests/seals/CA.jpg", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let n = b.len() - 400;
        b[n] ^= 1;
        assert_eq!(read_with(&b, TEST_LIST).unwrap().whole, Some(false));
    }

    /// The seal of a picture of ChatGPT, without the picture: the model signs first, then ChatGPT signs over its seal.
    #[test]
    fn what_the_inner_seal_says_holds_unless_it_was_changed() {
        let raw = std::fs::read(format!("{}/tests/seals/chatgpt.c2pa", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let png = |seal: &[u8]| {
            let mut b = b"\x89PNG\r\n\x1a\n".to_vec();
            for (name, d) in [(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0][..]), (b"caBX", seal), (b"IDAT", &[]), (b"IEND", &[])] {
                b.extend((d.len() as u32).to_be_bytes());
                b.extend(name);
                b.extend(d);
                b.extend([0; 4]);
            }
            b
        };
        let s = read(&png(&raw)).unwrap();
        assert_eq!((s.ai, s.manifests), (Some(Ai::All), 2));
        assert!(s.steps.first().is_some_and(|x| x.what == "Created" && x.source.as_deref().is_some_and(|t| t.contains("trained model"))), "{:?}", s.steps);
        assert!(s.signer.as_deref().unwrap().contains("OpenAI") && s.listed == Some(true), "{:?}", s.checks);
        // This is not the picture it belongs to.
        assert_eq!(s.whole, Some(false));
        // One letter of the inner seal, changed: what it says is not believed any more.
        let mut other = raw.clone();
        let at = raw.windows(23).position(|w| w == b"trainedAlgorithmicMedia").unwrap();
        other[at] = b'T';
        let s = read(&png(&other)).unwrap();
        assert!(s.ai.is_none() && s.steps.is_empty() && s.checks.iter().any(|c| c.text.contains("changed afterwards")), "{:?}", s.checks);
    }

    /// `NEXUS_SEALS=/dir cargo test show_all -- --nocapture --ignored`: what is read from every picture of a folder.
    #[test]
    #[ignore]
    fn show_all() {
        let Ok(dir) = std::env::var("NEXUS_SEALS") else { return };
        for f in std::fs::read_dir(dir).unwrap().flatten() {
            let b = std::fs::read(f.path()).unwrap();
            let s = read_with(&b, TEST_LIST);
            println!("== {} {:?}", f.file_name().to_string_lossy(), s.as_ref().map(|s| (s.whole, s.listed, &s.signer, &s.signed_at, &s.made_with, s.ai, s.manifests)));
            if let Some(s) = s {
                s.checks.iter().for_each(|c| println!("   {:?} {}", c.ok, c.text));
                s.steps.iter().for_each(|c| println!("   - {c:?}"));
                println!("   from {:?}", s.from);
            }
        }
    }

    #[test]
    fn a_torn_seal_breaks_nothing() {
        let b = std::fs::read(format!("{}/tests/seals/CA.jpg", env!("CARGO_MANIFEST_DIR"))).unwrap();
        for cut in [40, 900, 5000, 20_000, 60_000, 120_000] {
            let _ = read_with(&b[..cut], TEST_LIST);
        }
        let s = find(&b).unwrap();
        for i in (0..s.len()).step_by(997) {
            let mut t = s.clone();
            t[i] ^= 0x5A;
            let _ = tree(&t, 0..t.len(), 0);
        }
    }
}
