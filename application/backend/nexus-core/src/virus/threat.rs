//! Virus Total › what kind of thing it is, in the words of the antiviruses. Every maker writes names in its own way
//! ("Trojan-PSW.Win32…", "MSIL/Spy.Agent…", "Ransom:Win32/…"); here they become one of twenty kinds a person can understand.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Threat {
    Ransomware, Miner, Keylogger, Stealer, Rat, Bootkit, Rootkit, Wiper, Worm, Bot, Scareware, Macro, Dropper, Downloader, Spyware, Backdoor, Adware, Unwanted, Virus, Trojan,
}
use Threat::*;

/// From the most telling word to the least: "Trojan-Ransom" is ransomware, not one more trojan.
const WORDS: &[(Threat, &[&str])] = &[
    (Ransomware, &["ransom", "filecoder", "cryptolocker", "lockbit", "wannacry", "wcry", "wanacry", "cryptor.", "crypren", "filelocker"]),
    (Wiper, &["wiper", "killdisk", "killmbr", "diskwriter", "petwrap", "filewip", "destructor"]),
    (Bootkit, &["bootkit", "blacklotus", "tdl4", "boot/", "dos/alureon", "mbrlock"]),
    (Rootkit, &["rootkit", "rtkit", "rkit", "necurs", "zeroaccess", "tdss"]),
    (Miner, &["miner", "xmrig", "coinmin"]),
    (Keylogger, &["keylog", "hawkeye", "snakelogger"]),
    (Stealer, &["stealer", "stealc", "-psw", "psw.", "psw:", "pws:", "pws.", "pwstealer", "redline", "lumma", "vidar", "raccoon", "agenttesla", "agensla", "formbook", "azorult", "passview", "tspy"]),
    (Rat, &["asyncrat", "remcos", "njrat", "bladabindi", "quasar", "xworm", "dcrat", "nanocore", "darkcomet", "netwire", "remoteadmin", "rat.", "rat/", "!rat", "rat!", ".rat"]),
    (Macro, &["o97m", "w97m", "x97m", "xf97", "vba/", "vba.", "macro", "msoffice"]),
    (Scareware, &["fakeav", "fakealert", "rogue", "scareware", "hoax", "fraudtool", "fakescan", "winwebsec"]),
    (Bot, &["mirai", "ircbot", "botnet", "ddos", "emotet", "qakbot", "qbot", "gafgyt", "phorpiex", "trickbot", "zbot", "bot.", "bot!"]),
    (Worm, &["worm", "conficker", "kido", "autorun", "brontok", "ramnit.lnk"]),
    (Dropper, &["dropper", "trojandropper", "-dropper", "drpr", "drop."]),
    (Downloader, &["downloader", "dloader", "dldr", "dwnldr", "downldr", "upatre", "smokeloader", "loader."]),
    (Backdoor, &["backdoor", "bkdr", "back.", "cobaltstrike", "meterpreter", "cobalt"]),
    (Spyware, &["spyware", "trojanspy", "trojan-spy", "spy.", "spy/", "/spy", "pegasus"]),
    (Adware, &["adware", "not-a-virus:adware", "browsemodifier", "browsermodifier", "addrop", "adload"]),
    (Unwanted, &["pua", "pup.", "pup/", "pup:", "riskware", "risktool", "hacktool", "hktl", "unwanted", "not-a-virus", "potentially", "keygen", "crack", "program:", "softwarebundler", "applicunwnt"]),
    (Virus, &["virus:", "virut", "sality", "parite", "neshta", "ramnit", "expiro", "virlock", "floxif", "jeefo", "w32.cih", "polip", "infector"]),
    (Trojan, &["trojan", "troj", "tr/", "trj", "malware", "gen:variant"]),
];
pub fn of_name(name: &str) -> Option<Threat> {
    let n = name.to_lowercase();
    WORDS.iter().find(|(_, w)| w.iter().any(|x| n.contains(x))).map(|(t, _)| *t)
}
/// What most of them say. "Trojan" says little, so it counts only when nobody says more.
pub fn of_names<'a>(names: impl Iterator<Item = &'a str>) -> Option<Threat> {
    let mut votes: Vec<(Threat, usize)> = vec![];
    for t in names.filter_map(of_name) {
        match votes.iter_mut().find(|(x, _)| *x == t) {
            Some(v) => v.1 += 1,
            None => votes.push((t, 1)),
        }
    }
    votes.sort_by(|a, b| (a.0 == Trojan).cmp(&(b.0 == Trojan)).then(b.1.cmp(&a.1)).then(a.0.cmp(&b.0)));
    votes.first().map(|(t, _)| *t)
}
