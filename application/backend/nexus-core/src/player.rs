//! A film that is opened from NEXUS in VLC.
//!
//! VLC gives the pictures to the video unit of the graphics card. On computers with two cards (a small one in the
//! processor and a large one) that is where it stumbles, with files that every other program plays. Opened from here it
//! is told to use the processor, which plays such a film without effort, and to read a little ahead. Only for this film:
//! nothing of VLC's own settings is changed. Any other program is opened as always.

use std::path::{Path, PathBuf};

const HOW: [&str; 3] = ["--no-one-instance", "--avcodec-hw=none", "--file-caching=1500"];

fn is_film(path: &Path) -> bool {
    path.extension().is_some_and(|e| matches!(e.to_string_lossy().to_lowercase().as_str(), "mp4" | "mkv" | "webm" | "mov" | "avi" | "m4v" | "ts"))
}

/// VLC, when it is the program that this computer opens such a film with.
#[cfg(target_os = "windows")]
fn chosen(path: &Path) -> Option<PathBuf> {
    use crate::analyzer::win32_ffi::query_reg_value as read;
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    let id = read(&format!("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.{ext}\\UserChoice"), "ProgId")?;
    if !id.to_lowercase().contains("vlc") {
        return None;
    }
    ["HKLM\\SOFTWARE\\VideoLAN\\VLC", "HKLM\\SOFTWARE\\WOW6432Node\\VideoLAN\\VLC", "HKCU\\SOFTWARE\\VideoLAN\\VLC"]
        .iter()
        .filter_map(|k| read(k, "InstallDir"))
        .map(|d| PathBuf::from(d).join("vlc.exe"))
        .find(|p| p.is_file())
}

#[cfg(not(target_os = "windows"))]
fn chosen(path: &Path) -> Option<PathBuf> {
    let kind = if path.extension()?.to_string_lossy().eq_ignore_ascii_case("mkv") { "video/x-matroska" } else { "video/mp4" };
    let out = std::process::Command::new("xdg-mime").args(["query", "default", kind]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).to_lowercase().contains("vlc").then(|| PathBuf::from("vlc"))
}

fn words(path: &Path) -> Vec<std::ffi::OsString> {
    // Windows' own long form of a path is one that VLC takes for an address.
    let plain = path.to_string_lossy();
    let plain = plain.strip_prefix(r"\\?\").filter(|p| !p.starts_with("UNC\\")).map(PathBuf::from).unwrap_or_else(|| path.to_path_buf());
    HOW.iter().map(Into::into).chain(std::iter::once(plain.into_os_string())).collect()
}

/// `false`: it was not for VLC, or VLC did not start.
pub fn open(path: &Path) -> bool {
    is_film(path) && chosen(path).is_some_and(|vlc| crate::std_cmd_no_window(vlc).args(words(path)).spawn().is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_films_and_with_a_path_that_vlc_reads() {
        assert!(is_film(Path::new("/a/b.MP4")) && !is_film(Path::new("/a/b.mp3")) && !is_film(Path::new("/a/b")));
        let w = words(Path::new(r"\\?\C:\Films\a b.mp4"));
        assert_eq!(w.last().unwrap().to_string_lossy(), r"C:\Films\a b.mp4");
        assert_eq!(words(Path::new(r"\\?\UNC\pc\a.mp4")).last().unwrap().to_string_lossy(), r"\\?\UNC\pc\a.mp4");
        assert!(w.iter().any(|x| x == "--avcodec-hw=none"));
    }
}
