//! Virus Total › Windows Defender, asked to look at one place and to touch nothing (`-DisableRemediation`). Its answer counts only
//! when it names what it found: the number it ends with is 2 both for a virus and for a look that went wrong.

use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub enum Said {
    Clean,
    /// What it is called, and the file it was found in.
    Found(Vec<(String, String)>),
    /// Another antivirus does the work, or it is switched off.
    Off,
    /// It did not come to an end.
    Failed(String),
}

fn program() -> Option<PathBuf> {
    #[cfg(any(debug_assertions, test))]
    if let Some(p) = std::env::var_os("NEXUS_DEFENDER_TEST") {
        return Some(p.into());
    }
    if !cfg!(windows) {
        return None;
    }
    // The newest lies in a folder with its number; the one in Program Files is the one Windows came with.
    let base = PathBuf::from(std::env::var_os("ProgramData")?).join(r"Microsoft\Windows Defender\Platform");
    let number = |p: &Path| -> Vec<u32> { p.file_name().unwrap_or_default().to_string_lossy().split(['.', '-']).map(|n| n.parse().unwrap_or(0)).collect() };
    let mut all: Vec<PathBuf> = std::fs::read_dir(base).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join("MpCmdRun.exe").is_file()).collect();
    all.sort_by_key(|p| number(p));
    all.pop().map(|p| p.join("MpCmdRun.exe")).or_else(|| Some(PathBuf::from(std::env::var_os("ProgramFiles")?).join(r"Windows Defender\MpCmdRun.exe")).filter(|p| p.is_file()))
}
pub fn there() -> bool {
    program().is_some()
}

/// "Threat : Virus:DOS/EICAR_Test_File", then "Resources", then lines like "file : C:\a.zip->b.exe".
fn read(text: &str) -> Vec<(String, String)> {
    let (mut out, mut name) = (Vec::new(), String::new());
    for l in text.lines() {
        let Some((k, v)) = l.split_once(':').map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim())) else { continue };
        match k.as_str() {
            "threat" if !v.is_empty() => {
                if !name.is_empty() && out.last().is_none_or(|(n, _): &(String, String)| *n != name) {
                    out.push((name.clone(), String::new()));
                }
                name = v.to_string();
            }
            "file" | "containerfile" if !name.is_empty() && !v.is_empty() => out.push((name.clone(), v.split("->").next().unwrap_or(v).to_string())),
            _ => {}
        }
    }
    if !name.is_empty() && out.last().is_none_or(|(n, _)| *n != name) {
        out.push((name, String::new()));
    }
    out.dedup();
    out
}
fn judge(code: Option<i32>, text: &str) -> Said {
    let found = read(text);
    let low = text.to_ascii_lowercase();
    if !found.is_empty() {
        Said::Found(found)
    } else if code == Some(0) {
        Said::Clean
    } else if ["0x800106ba", "0x80070422", "0x800704ec", "0x80004004"].iter().any(|e| low.contains(e)) {
        Said::Off
    } else {
        Said::Failed("Windows Defender did not finish its look".into())
    }
}

pub async fn ask(path: &Path, patience: Duration) -> Said {
    let Some(exe) = program() else { return Said::Off };
    let mut c = crate::tokio_cmd_no_window(exe);
    c.args(["-Scan", "-ScanType", "3", "-DisableRemediation", "-File"]).arg(crate::given::plain(path)).kill_on_drop(true);
    match tokio::time::timeout(patience, c.output()).await {
        Ok(Ok(o)) => judge(o.status.code(), &String::from_utf8_lossy(&o.stdout)),
        Ok(Err(_)) => Said::Off,
        Err(_) => Said::Failed("Windows Defender was still looking after a long while, so NEXUS went on".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn its_answer_is_read() {
        let t = "Scan starting...\r\nScan finished.\r\nScanning C:\\x found 1 threats.\r\n\r\n<===========LIST OF DETECTED THREATS==========>\r\n----------------------------- Threat information ------------------------------\r\nThreat                  : Virus:DOS/EICAR_Test_File\r\nResources               : 2 total\r\n    file                : C:\\x\\a.zip->b.com\r\n    file                : C:\\x\\c.com\r\n-------------------------------------------------------------------------------\r\n";
        assert_eq!(judge(Some(2), t), Said::Found(vec![("Virus:DOS/EICAR_Test_File".into(), "C:\\x\\a.zip".into()), ("Virus:DOS/EICAR_Test_File".into(), "C:\\x\\c.com".into())]));
        assert_eq!(judge(Some(0), "Scan starting...\nScan finished.\nScanning C:\\x found no threats."), Said::Clean);
        assert!(matches!(judge(Some(2), "CmdTool: Failed with hr = 0x80508023."), Said::Failed(_)), "a 2 alone is no virus");
        assert_eq!(judge(Some(2), "CmdTool: Failed with hr = 0x800106ba. Check C:\\...\\MpCmdRun.log"), Said::Off);
    }
}
