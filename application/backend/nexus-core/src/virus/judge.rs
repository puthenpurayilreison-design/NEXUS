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

/// Makers who sell one engine under several names, and how each name begins on VirusTotal.
const MAKERS: &[(&str, &[&str])] = &[
    ("Bitdefender", &["bitdefender", "gdata", "emsisoft", "alyac", "microworld", "arcabit", "vipre", "ctx", "fireeye", "trellix (hx", "trellix (fireeye", "ad-aware", "max"]),
    ("Microsoft", &["microsoft"]),
    ("Kaspersky", &["kaspersky"]),
    ("ESET", &["eset"]),
    ("Avast", &["avast", "avg"]),
    ("Avira", &["avira", "f-secure", "withsecure"]),
    ("Sophos", &["sophos", "zonealarm"]),
    ("Symantec", &["symantec"]),
    ("Trend Micro", &["trendmicro"]),
    ("McAfee", &["mcafee", "skyhigh", "trellix"]),
    ("Malwarebytes", &["malwarebytes"]),
    ("Fortinet", &["fortinet"]),
    ("Dr.Web", &["drweb"]),
    ("AhnLab", &["ahnlab"]),
];
/// Everybody else has a maker of its own. These are careful enough that a name from them says something.
const CAREFUL: &[(&str, &[&str])] = &[
    ("K7", &["k7"]), ("QuickHeal", &["cat-quickheal", "quickheal"]), ("Rising", &["rising"]), ("Varist", &["varist", "cyren", "f-prot"]), ("Ikarus", &["ikarus"]), ("Tencent", &["tencent"]), ("Huorong", &["huorong"]),
    ("Panda", &["panda"]), ("ClamAV", &["clamav"]), ("Xcitium", &["xcitium", "comodo"]), ("VBA32", &["vba32"]), ("NANO", &["nano-antivirus"]), ("ViRobot", &["virobot"]), ("Google", &["google"]), ("Antiy", &["antiy"]),
];
/// Who speaks: the name of the maker, and how much its word weighs (3 great, 2 careful, 1 quick to cry).
fn maker(engine: &str) -> (String, u32) {
    let e = engine.trim().to_lowercase();
    let of = |list: &[(&str, &[&str])]| list.iter().find(|(_, all)| all.iter().any(|a| if *a == "max" || *a == "ctx" { e == *a } else { e.starts_with(a) })).map(|(m, _)| m.to_string());
    of(MAKERS).map(|m| (m, 3)).or_else(|| of(CAREFUL).map(|m| (m, 2))).unwrap_or((e, 1))
}
/// The kind, for what is red or unwanted: what most makers say, then Windows Defender, then what NEXUS saw itself.
pub fn threat(r: &Row) -> Option<Threat> {
    if r.level < Level::Watch {
        return None;
    }
    let by_vt = |o: &Opinion| {
        let word = word(o);
        matches!(word, Word::Bad | Word::Miner | Word::Unwanted).then(|| threat::of_names(o.names.iter().filter(|(e, _)| maker(e).1 > 1).map(|(_, n)| n.as_str())).unwrap_or(Threat::Trojan))
    };
    let by_defender = || r.defender.as_deref().filter(|n| !n.to_lowercase().contains("!ml")).map(|n| threat::of_name(n).unwrap_or(Threat::Trojan));
    r.virustotal.as_ref().and_then(by_vt)
        .or_else(|| inner(r).and_then(|(_, o, _)| by_vt(o)))
        .or_else(by_defender)
        .or_else(|| r.signs.iter().filter(|s| s.weight == Weight::Bad).find_map(|s| s.threat))
        .or((r.level == Level::Danger).then_some(Threat::Trojan))
}
/// Somebody vouches for it: the user, a good signature, seventy antiviruses that had the time to know it, or NEXUS itself where
/// nothing in it can do anything. A few voices against it are enough to say no more than "looks safe".
pub fn safe(r: &Row) -> bool {
    let calm = !r.signs.iter().any(|s| s.weight > Weight::Note);
    let asked = r.virustotal.as_ref().map_or(Word::Silent, word);
    r.level == Level::Quiet
        && (r.trusted
            || matches!(r.seal, Some(Seal::Good { .. }))
            || calm && asked == Word::None && r.defender.is_none() && !r.virustotal.as_ref().is_some_and(|v| v.fresh)
            || asked != Word::Few && r.defender.is_none() && r.size > 0 && r.signs.is_empty() && (!r.acts || r.inside.as_ref().is_some_and(|i| i.whole && !i.runs && i.things.is_empty())))
}

/// It was not recognised, it only looks like something.
fn guess(name: &str) -> bool {
    let n = name.to_lowercase();
    n.trim().is_empty() || ["!ml", "heur", "generic", "gen:variant", ".gen", "-gen", "suspicious", "machinelearn", "ml.attribute", "ml pua", "ml/pe", ".ml.", "malware.ai", "aidetect", "ml.score", "filerep", "confidence", "malicious", "unsafe", "detected", "susgen"].iter().any(|w| n.contains(w))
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
    /// A few say so, and they guess or are quick to cry.
    Few,
    /// More than a few, and not enough to be sure: no "safe" and no alarm.
    Some,
    Unwanted,
    Bad,
    Miner,
}
struct Voice { who: String, rank: u32, name: String, sure: bool, unwanted: bool, miner: bool }
/// Each maker once. Two that write the very same long name repeat each other.
fn voices(o: &Opinion) -> Vec<Voice> {
    let mut said: Vec<Voice> = vec![];
    for (engine, name) in &o.names {
        let (who, rank) = maker(engine);
        let (sure, miner) = (!guess(name), miner(name));
        let v = Voice { who, rank, name: name.trim().to_lowercase(), sure, unwanted: unwanted(name) && !miner, miner };
        match said.iter_mut().find(|s| s.who == v.who || v.sure && v.rank < 3 && v.name.len() >= 12 && s.name == v.name) {
            Some(s) => { s.sure |= v.sure; s.unwanted |= v.unwanted; s.miner |= v.miner; s.rank = s.rank.max(v.rank); }
            None => said.push(v),
        }
    }
    said
}
pub fn word(o: &Opinion) -> Word {
    if o.state != "known" || o.of == 0 {
        return Word::Silent;
    }
    let (hits, said) = (o.bad + o.odd, voices(o));
    let count = |f: &dyn Fn(&&Voice) -> bool| said.iter().filter(f).count();
    let great = count(&|v| v.rank == 3);
    let sure = count(&|v| v.rank == 3 && v.sure);
    let named = count(&|v| v.rank > 1 && v.sure);
    // A name from a great maker weighs four, one from a careful maker three; a guess half, and who is quick to cry one.
    let weight: u32 = said.iter().map(|v| match (v.rank, v.sure) { (3, true) => 4, (3, false) => 2, (2, true) => 3, _ => 1 }).sum();
    let (firm, soft) = (count(&|v| v.rank > 1 && v.sure && !v.unwanted), count(&|v| v.rank > 1 && v.unwanted));
    if count(&|v| v.rank > 1 && v.miner) >= 3 {
        Word::Miner
    } else if soft >= 2 && soft > firm && firm < 3 {
        Word::Unwanted
    } else if sure >= 3 || great >= 6 || sure >= 1 && named >= 4 || weight >= 16 || hits >= 25 {
        Word::Bad
    } else if named >= 2 || weight >= 8 || hits >= 10 || hits >= 3 && hits * 5 >= o.of {
        Word::Some
    } else if hits > 0 {
        Word::Few
    } else if o.of >= 40 {
        Word::None
    } else {
        Word::Silent
    }
}

/// The worst word about something that lies inside.
fn inner(r: &Row) -> Option<(&str, &Opinion, Word)> {
    let rank = |w: &Word| match w { Word::Bad | Word::Miner => 3, Word::Unwanted => 2, Word::Some => 1, _ => 0 };
    let short = |n: &'_ str| n.rfind('/').map_or(0, |i| i + 1);
    r.inside.iter().flat_map(|i| &i.things).filter_map(|t| t.virustotal.as_ref().map(|o| (&t.name[short(&t.name)..], o, word(o)))).filter(|x| rank(&x.2) > 0).max_by_key(|x| rank(&x.2))
}

/// How bad it is, and in one sentence why.
pub fn judge(r: &Row) -> (Level, String) {
    if r.trusted {
        return (Level::Quiet, "You said that you trust it".into());
    }
    let word = r.virustotal.as_ref().map_or(Word::Silent, word);
    let signed = matches!(r.seal, Some(Seal::Good { .. }));
    // Only who found nothing at all clears something up. A few who did find something never do.
    let cleared = signed || word == Word::None;
    let danger = |why: &str| (Level::Danger, why.to_string());
    let unsure = |why: &str| (Level::Watch, why.to_string());
    match word {
        Word::Bad => return danger("Several antiviruses of different makers have recognised it"),
        Word::Miner => return danger("Several antiviruses of different makers say that it mines coins"),
        _ => {}
    }
    let inside = inner(r);
    if let Some((name, _, Word::Bad | Word::Miner)) = inside {
        return (Level::Danger, format!("Inside is {name}, which several antiviruses of different makers have recognised"));
    }
    if r.signs.iter().any(|s| s.weight == Weight::Bad && s.sure) {
        return danger("There is no doubt about this one");
    }
    if let Some(name) = r.defender.as_ref().filter(|n| !guess(n) && (!unwanted(n) || miner(n))) {
        return (Level::Danger, format!("Windows Defender has recognised it: {name}"));
    }
    let bad = r.signs.iter().any(|s| s.weight == Weight::Bad);
    if bad && !cleared {
        return danger("What NEXUS saw in it has no honest explanation");
    }
    if word == Word::Unwanted || matches!(inside, Some((_, _, Word::Unwanted))) {
        return unsure("Not a virus. Many antiviruses do not want it, because it shows advertising or can be misused");
    }
    if let Some(name) = &r.defender {
        if unwanted(name) && !miner(name) {
            return unsure("Not a virus. Windows Defender does not want it, because it shows advertising or can be misused");
        }
        if !cleared && !matches!(word, Word::Few) {
            return unsure("Windows Defender is only guessing, which is often wrong. Ask VirusTotal before you open it");
        }
    }
    if word == Word::Some {
        return unsure("Some antiviruses of different makers speak against it, too many for a false alarm and too few to be sure. Do not open it unless you know who made it");
    }
    if let Some((name, _, _)) = inside {
        return (Level::Watch, format!("Inside is {name}, and some antiviruses speak against it. Do not open it unless you know who made it"));
    }
    if r.listed.as_ref().is_some_and(|l| l.state == "bad") && !cleared {
        return danger("It is in a public list of known bad files");
    }
    if !r.wrong.is_empty() {
        return (Level::Unread, r.wrong.clone());
    }
    // Nobody who finds nothing in something locked has looked into it.
    if !signed && r.signs.iter().any(|s| s.hides && s.weight > Weight::Note) {
        return unsure("Nobody can look into it as it is, so nobody can say that it is clean");
    }
    if bad && !signed {
        return unsure("It hides what it is, and no antivirus knows it yet. Do not open it unless you know who made it");
    }
    let known = r.listed.as_ref().is_some_and(|l| l.state == "known");
    if r.signs.iter().filter(|s| s.weight == Weight::Odd).count() >= 2 && !cleared && !known {
        return unsure("Two things about it are unusual, and nobody knows the file yet");
    }
    (Level::Quiet, match word {
        _ if r.defender.is_some() => "Windows Defender is only guessing, and hardly anybody agrees: as a rule a false alarm".into(),
        Word::Few => "A few of seventy speak against it, and they only guess: as a rule a false alarm. If you do not know who made it, leave it closed".into(),
        Word::None if r.virustotal.as_ref().is_some_and(|v| v.fresh) => "None of the antiviruses found anything, but the file was brand new when they looked. Ask again in some days".into(),
        Word::None => "None of the antiviruses of VirusTotal found anything".into(),
        _ if signed => "Signed by somebody Windows trusts, and not changed since".into(),
        _ if r.acts && r.virustotal.is_none() => "NEXUS found nothing, but VirusTotal has not been asked".into(),
        _ if r.acts => "NEXUS found nothing, but nobody else knows this file".into(),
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
