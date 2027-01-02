//! Virus Total › who is believed. An alarm that is wrong does harm: the next one is not read. So red is only what somebody has
//! recognised, or what cannot be anything else; what is merely unusual is told in the file and raises nothing.
//!
//! Of the seventy engines of VirusTotal many are one engine under several names, and many names are no finding but a guess
//! ("generic", "suspicious", "!ml"). One maker counts once, a guess counts less than a name, and a few voices among seventy
//! are a false alarm until somebody else says the same.

use super::online::Opinion;
use super::signs::Weight;
use super::threat::{self, Threat};
use super::trust::Seal;
use super::{Level, Row};

/// The makers whose word counts, each with everybody who sells the same engine.
const MAKERS: &[(&str, &[&str])] = &[
    ("Bitdefender", &["bitdefender", "gdata", "emsisoft", "alyac", "microworld-escan", "arcabit", "vipre", "ctx", "fireeye", "trellix", "ad-aware", "max", "bitdefendertheta"]),
    ("Microsoft", &["microsoft"]),
    ("Kaspersky", &["kaspersky", "zonealarm"]),
    ("ESET", &["eset-nod32"]),
    ("Avast", &["avast", "avg", "avast-mobile"]),
    ("Avira", &["avira", "f-secure", "withsecure"]),
    ("Sophos", &["sophos"]),
    ("Symantec", &["symantec"]),
    ("Trend Micro", &["trendmicro", "trendmicro-housecall"]),
    ("McAfee", &["mcafee", "mcafeed", "skyhigh", "mcafee-gw-edition"]),
    ("Malwarebytes", &["malwarebytes"]),
    ("Fortinet", &["fortinet"]),
    ("Dr.Web", &["drweb"]),
    ("AhnLab", &["ahnlab-v3"]),
];
fn maker(engine: &str) -> Option<&'static str> {
    let e = engine.trim().to_lowercase();
    MAKERS.iter().find(|(_, all)| all.contains(&e.as_str())).map(|(m, _)| *m)
}
/// The kind, for what is red or unwanted: what most makers say, then Windows Defender, then what NEXUS saw itself.
pub fn threat(r: &Row) -> Option<Threat> {
    if r.level < Level::Watch {
        return None;
    }
    let by_vt = || r.virustotal.as_ref().and_then(|v| {
        let word = word(v);
        matches!(word, Word::Bad | Word::Miner | Word::Unwanted).then(|| threat::of_names(v.names.iter().filter(|(e, _)| maker(e).is_some()).map(|(_, n)| n.as_str())).unwrap_or(Threat::Trojan))
    });
    let by_defender = || r.defender.as_deref().filter(|n| !n.to_lowercase().contains("!ml")).map(|n| threat::of_name(n).unwrap_or(Threat::Trojan));
    by_vt().or_else(by_defender).or_else(|| r.signs.iter().filter(|s| s.weight == Weight::Bad).find_map(|s| s.threat)).or((r.level == Level::Danger).then_some(Threat::Trojan))
}
/// Signed and untouched, looked at by many, known to the user, or a file that cannot do anything by itself.
pub fn safe(r: &Row) -> bool {
    r.level == Level::Quiet && (r.trusted || matches!(r.seal, Some(Seal::Good { .. })) || r.virustotal.as_ref().is_some_and(|v| matches!(word(v), Word::None | Word::Few)) || !r.acts && r.size > 0 && r.signs.is_empty())
}

/// It was not recognised, it only looks like something.
fn guess(name: &str) -> bool {
    let n = name.to_lowercase();
    n.trim().is_empty() || ["!ml", "heur", "generic", "gen:variant", ".gen", "-gen", "suspicious", "machinelearn", "ml.attribute", "ml pua", "ml/pe", ".ml.", "malware.ai", "aidetect", "ml.score", "filerep", "confidence", "malicious", "unsafe"].iter().any(|w| n.contains(w))
}
/// Not a virus: something many do not want, such as advertising, a crack or a tool that can be misused.
fn unwanted(name: &str) -> bool {
    let n = name.to_lowercase();
    ["pua", "pup.", "pup/", "pup:", "riskware", "risktool", "adware", "hacktool", "hktl", "unwanted", "not-a-virus", "potentially", "keygen", "crack", "program:", "softwarebundler", "applicunwnt"].iter().any(|w| n.contains(w))
}
fn miner(name: &str) -> bool {
    let n = name.to_lowercase();
    ["miner", "xmrig", "coinmin"].iter().any(|w| n.contains(w))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Word {
    /// Nobody has looked at it enough to say.
    Silent,
    None,
    /// Some say so, too few or only guessing.
    Few,
    Unwanted,
    Bad,
    Miner,
}
pub fn word(o: &Opinion) -> Word {
    if o.state != "known" || o.of == 0 {
        return Word::Silent;
    }
    let hits = o.bad + o.odd;
    let mut said: Vec<(&str, bool, bool, bool)> = vec![];
    for (engine, name) in &o.names {
        let Some(m) = maker(engine) else { continue };
        let new = (m, !guess(name), unwanted(name) && !miner(name), miner(name));
        match said.iter_mut().find(|s| s.0 == m) {
            Some(s) => { s.1 |= new.1; s.2 |= new.2; s.3 |= new.3; }
            None => said.push(new),
        }
    }
    let (all, sure) = (said.len(), said.iter().filter(|s| s.1).count());
    if said.iter().filter(|s| s.3).count() >= 3 {
        Word::Miner
    } else if all >= 3 && said.iter().filter(|s| s.2).count() * 2 > all {
        Word::Unwanted
    } else if sure >= 3 || all >= 6 || hits >= 25 {
        Word::Bad
    } else if hits > 0 {
        Word::Few
    } else if o.of >= 40 {
        Word::None
    } else {
        Word::Silent
    }
}

/// How bad it is, and in one sentence why.
pub fn judge(r: &Row) -> (Level, String) {
    if r.trusted {
        return (Level::Quiet, "You said that you trust it".into());
    }
    let word = r.virustotal.as_ref().map_or(Word::Silent, word);
    let signed = matches!(r.seal, Some(Seal::Good { .. }));
    let cleared = signed || matches!(word, Word::None | Word::Few);
    let danger = |why: &str| (Level::Danger, why.to_string());
    let unsure = |why: &str| (Level::Watch, why.to_string());
    match word {
        Word::Bad => return danger("Several antiviruses of different makers have recognised it"),
        Word::Miner => return danger("Several antiviruses of different makers say that it mines coins"),
        Word::Unwanted => return unsure("Not a virus. Many antiviruses do not want it, because it shows advertising or can be misused"),
        _ => {}
    }
    if r.signs.iter().any(|s| s.weight == Weight::Bad && s.sure) {
        return danger("There is no doubt about this one");
    }
    if let Some(name) = &r.defender {
        if unwanted(name) && !miner(name) {
            return unsure("Not a virus. Windows Defender does not want it, because it shows advertising or can be misused");
        }
        if !guess(name) {
            return danger("Windows Defender has recognised it");
        }
        // "!ml" is a model that guesses. With somebody else against it, it is the false alarm everybody knows.
        return if cleared { (Level::Quiet, "Windows Defender is only guessing, and nobody else agrees: a false alarm".into()) } else { unsure("Windows Defender is only guessing, which is often wrong. Ask VirusTotal before you open it") };
    }
    if r.listed.as_ref().is_some_and(|l| l.state == "bad") && !cleared {
        return danger("It is in a public list of known bad files");
    }
    if r.signs.iter().any(|s| s.weight == Weight::Bad) && !cleared {
        return danger("What NEXUS saw in it has no honest explanation");
    }
    if !r.wrong.is_empty() {
        return (Level::Unread, r.wrong.clone());
    }
    let known = r.listed.as_ref().is_some_and(|l| l.state == "known");
    if r.signs.iter().filter(|s| s.weight == Weight::Odd).count() >= 2 && !cleared && !known {
        return unsure("Two things about it are unusual, and nobody knows the file yet");
    }
    (Level::Quiet, match word {
        Word::Few => "So few out of seventy, and only guesses or one maker: a false alarm".into(),
        Word::None => "None of the antiviruses of VirusTotal found anything".into(),
        _ if signed => "Signed by somebody Windows trusts, and not changed since".into(),
        _ => String::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{blank, signs::sign};
    use std::path::Path;

    fn vt(of: u32, names: &[(&str, &str)]) -> Option<Opinion> {
        Some(Opinion { state: "known".into(), bad: names.len() as u32, of, names: names.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(), ..Opinion::default() })
    }
    fn row() -> Row {
        blank("a.exe".into(), Path::new("/a.exe"), "")
    }
    fn says(r: &Row) -> Level {
        judge(r).0
    }

    #[test]
    fn false_alarms_everybody_has_seen_raise_nothing() {
        // One engine under eight names is one voice.
        let one = [("BitDefender", "Gen:Variant.Lazy.365837"), ("GData", "Gen:Variant.Lazy.365837"), ("Emsisoft", "Gen:Variant.Lazy.365837 (B)"), ("ALYac", "Gen:Variant.Lazy.365837"), ("MicroWorld-eScan", "Gen:Variant.Lazy.365837"), ("Arcabit", "Trojan.Lazy.D5950D"), ("VIPRE", "Gen:Variant.Lazy.365837"), ("CTX", "exe.trojan.lazy")];
        assert_eq!(says(&Row { virustotal: vt(72, &one), ..row() }), Level::Quiet);
        // Guesses of several.
        let guesses = [("Microsoft", "Trojan:Win32/Wacatac.B!ml"), ("SecureAge", "Malicious"), ("Bkav", "W64.AIDetectMalware"), ("MaxSecure", "Trojan.Malware.300983.susgen"), ("Avast", "Win64:Malware-gen"), ("AVG", "Win64:Malware-gen")];
        assert_eq!(says(&Row { virustotal: vt(71, &guesses), ..row() }), Level::Quiet);
        // Defender guesses, and VirusTotal or a seal says no.
        let ml = Some("Trojan:Win32/Wacatac.B!ml".to_string());
        assert_eq!(says(&Row { defender: ml.clone(), virustotal: vt(70, &[]), ..row() }), Level::Quiet);
        assert_eq!(says(&Row { defender: ml.clone(), seal: Some(Seal::Good { by: "X".into() }), ..row() }), Level::Quiet);
        assert_eq!(says(&Row { defender: ml, ..row() }), Level::Watch, "alone it is a question, not an alarm");
        // Unusual once is nothing; unusual twice is a question, until somebody knows it.
        let odd = |n: usize| (0..n).map(|i| sign(Weight::Odd, format!("{i}"))).collect::<Vec<_>>();
        assert_eq!(says(&Row { signs: odd(1), ..row() }), Level::Quiet);
        assert_eq!(says(&Row { signs: odd(2), ..row() }), Level::Watch);
        assert_eq!(says(&Row { signs: odd(3), virustotal: vt(70, &[]), ..row() }), Level::Quiet);
        assert_eq!(says(&Row { signs: odd(3), listed: Some(super::super::Listed { state: "known".into(), ..Default::default() }), ..row() }), Level::Quiet);
        assert_eq!(says(&Row { trusted: true, signs: vec![sign(Weight::Bad, "x")], ..row() }), Level::Quiet);
    }
    #[test]
    fn real_finds_stay_red() {
        let real = [("Microsoft", "Trojan:Win32/AgentTesla.RPX"), ("Kaspersky", "HEUR:Trojan-PSW.MSIL.Agensla.gen"), ("ESET-NOD32", "a variant of MSIL/Spy.Agent.AES"), ("Sophos", "Troj/Tesla-CQA")];
        assert_eq!(says(&Row { virustotal: vt(71, &real), seal: Some(Seal::Good { by: "Stolen".into() }), ..row() }), Level::Danger, "also with a stolen seal");
        assert_eq!(says(&Row { defender: Some("Trojan:Win32/AgentTesla.RPX".into()), virustotal: vt(70, &[]), ..row() }), Level::Danger);
        assert_eq!(says(&Row { signs: vec![sign(Weight::Bad, "x")], ..row() }), Level::Danger);
        let mine = [("Microsoft", "PUA:Win32/CoinMiner"), ("Kaspersky", "not-a-virus:RiskTool.Win64.XMRigMiner.a"), ("ESET-NOD32", "Win64/CoinMiner.Potentially Unwanted"), ("Avast", "Win64:CoinminerX-gen [Trj]")];
        assert_eq!(says(&Row { virustotal: vt(70, &mine), ..row() }), Level::Danger);
        let crack = [("Microsoft", "HackTool:Win32/Keygen"), ("Kaspersky", "not-a-virus:HackTool"), ("ESET-NOD32", "Win32/Keygen.AA potentially unsafe"), ("Sophos", "Generic Patcher (PUA)")];
        assert_eq!(says(&Row { virustotal: vt(70, &crack), ..row() }), Level::Watch);
    }
}
