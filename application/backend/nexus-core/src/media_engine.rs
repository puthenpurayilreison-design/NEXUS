//! r43 - the tools behind the Media Downloader, managed in one place.
//!
//! What was wrong before:
//!   * yt-dlp was installed once and NEVER updated. Platforms change weekly, so
//!     an installation a few months old fails on links that work elsewhere.
//!   * Since yt-dlp 2025.11.12 YouTube needs an external JavaScript runtime
//!     (Deno by default). NEXUS neither detected nor offered it: formats went
//!     missing or downloads ended in HTTP 403 without an explanation.
//!   * Without FFmpeg only the small pre-merged streams are available, and the
//!     interface did not say so.
//!   * The download used one 90 second budget for the whole file, so a slow
//!     connection could never finish it, and nothing checked its integrity.
//!
//! Every component comes from its official release page, is verified against the
//! published SHA-256 list, and lands in NEXUS's own `bin` folder. Nothing is
//! installed system-wide.

use crate::converter::ConverterManager;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::media_jobs::run_tool;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tokio::io::AsyncWriteExt;

/// First release that understands `--js-runtimes`.
const JS_RUNTIME_SINCE: &str = "2025.11.12";
/// A stalled connection, not a slow one, is what should abort a transfer.
const CHUNK_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Component {
    Ytdlp,
    GalleryDl,
    Deno,
    Ffmpeg,
}

impl Component {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "yt-dlp" | "ytdlp" => Some(Self::Ytdlp),
            "gallery-dl" => Some(Self::GalleryDl),
            "deno" => Some(Self::Deno),
            "ffmpeg" => Some(Self::Ffmpeg),
            _ => None,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Ytdlp => "yt-dlp",
            Self::GalleryDl => "gallery-dl",
            Self::Deno => "deno",
            Self::Ffmpeg => "ffmpeg",
        }
    }
}

enum Checksum {
    Published(String),
    Pinned(&'static str),
}

/// Where a component comes from and how it is unpacked.
struct Source {
    url: String,
    /// Published checksum list (`<sha256>  <file>` lines) for the same release.
    checksum: Checksum,
    /// File name inside the checksum list.
    asset: String,
    /// Executables to extract; empty when the asset IS the executable.
    members: Vec<&'static str>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct InstallProgress {
    pub component: String,
    /// downloading | verifying | unpacking
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
}

type VersionCache = HashMap<PathBuf, (SystemTime, Option<String>)>;

#[derive(Clone)]
pub struct MediaEngine {
    logger: StructuredLogger,
    progress: Arc<Mutex<Option<InstallProgress>>>,
    /// One installation at a time: two writers on the same file corrupt it.
    install_lock: Arc<tokio::sync::Mutex<()>>,
    versions: Arc<Mutex<VersionCache>>,
}

pub fn exe_name(base: &str) -> String {
    if cfg!(target_os = "windows") {
        format!("{}.exe", base)
    } else {
        base.to_string()
    }
}

fn managed_dir() -> PathBuf {
    let (data_dir, _) = crate::NexusEngine::resolve_default_data_dir();
    data_dir.join("bin")
}

/// yt-dlp versions are dates (`2026.12.12`, optionally `.HHMMSS`).
pub fn version_age_days(version: &str) -> Option<i64> {
    let mut it = version.trim().split('.');
    let y: i32 = it.next()?.parse().ok()?;
    let m: u32 = it.next()?.parse().ok()?;
    let d: u32 = it.next()?.parse().ok()?;
    let released = chrono::NaiveDate::from_ymd_opt(y, m, d)?;
    Some(
        (chrono::Utc::now().date_naive() - released)
            .num_days()
            .max(0),
    )
}

/// Finds the published hash of `asset` in a `sha256sum` style list.
fn hash_from_sums(list: &str, asset: &str) -> Option<String> {
    list.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
        (file == asset && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

fn source_for(c: Component) -> NexusResult<Source> {
    let arm = cfg!(target_arch = "aarch64");
    Ok(match c {
        Component::GalleryDl => {
            // Last stable mikf/gallery-dl GitHub release with standalone binaries.
            // No SHA256SUMS asset: pin both the tag and GitHub's per-asset digest.
            let (asset, sha) = match (std::env::consts::OS, std::env::consts::ARCH) {
                ("windows", "x86_64") => (
                    "gallery-dl.exe",
                    "aaeae0e65f056efe3ff8a6ea8ffe4d39ccfef712f14ac7ab8bbf04a61ed50202",
                ),
                ("windows", "x86") => (
                    "gallery-dl_x86.exe",
                    "9282020d9942d434bfc4d4da17bdf37336bb4e52414743f683c53b7de1ab66db",
                ),
                ("linux", "x86_64") => (
                    "gallery-dl.bin",
                    "2a3de06d4f92641732384f63ece713e1f0a7aa082c1c080c0c6b90cded44d2cf",
                ),
                _ => {
                    return Err(NexusError::Validation(
                        "Install gallery-dl for your system and put it on PATH.".into(),
                    ));
                }
            };
            Source {
                url: format!(
                    "https://github.com/mikf/gallery-dl/releases/download/v1.31.10/{asset}"
                ),
                checksum: Checksum::Pinned(sha),
                asset: asset.into(),
                members: vec![],
            }
        }
        Component::Ytdlp => {
            let asset = if cfg!(target_os = "windows") {
                if arm {
                    "yt-dlp_arm64.exe"
                } else {
                    "yt-dlp.exe"
                }
            } else if cfg!(target_os = "macos") {
                "yt-dlp_macos"
            } else if arm {
                "yt-dlp_linux_aarch64"
            } else {
                "yt-dlp_linux"
            };
            let base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
            Source {
                url: format!("{base}/{asset}"),
                checksum: Checksum::Published(format!("{base}/SHA2-256SUMS")),
                asset: asset.into(),
                members: vec![],
            }
        }
        Component::Deno => {
            let triple = match (std::env::consts::OS, arm) {
                ("windows", false) => "x86_64-pc-windows-msvc",
                ("windows", true) => "aarch64-pc-windows-msvc",
                ("macos", true) => "aarch64-apple-darwin",
                ("macos", false) => "x86_64-apple-darwin",
                (_, true) => "aarch64-unknown-linux-gnu",
                _ => "x86_64-unknown-linux-gnu",
            };
            let asset = format!("deno-{triple}.zip");
            let base = "https://github.com/denoland/deno/releases/latest/download";
            Source {
                url: format!("{base}/{asset}"),
                checksum: Checksum::Published(format!("{base}/{asset}.sha256sum")),
                asset,
                members: vec!["deno"],
            }
        }
        Component::Ffmpeg => {
            if !cfg!(target_os = "windows") {
                return Err(NexusError::Validation(
                    "Install FFmpeg with your system's package manager (for example: sudo apt install ffmpeg)."
                        .into(),
                ));
            }
            let asset = if arm {
                "ffmpeg-master-latest-winarm64-gpl.zip"
            } else {
                "ffmpeg-master-latest-win64-gpl.zip"
            };
            let base = "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download";
            Source {
                url: format!("{base}/{asset}"),
                checksum: Checksum::Published(format!("{base}/checksums.sha256")),
                asset: asset.into(),
                members: vec!["ffmpeg", "ffprobe"],
            }
        }
    })
}

/// Extracts the wanted executables from a release archive, wherever they sit.
fn unpack_members(archive: &Path, members: &[&str], dest: &Path) -> NexusResult<Vec<PathBuf>> {
    let file = std::fs::File::open(archive)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| {
        NexusError::Internal(format!("The downloaded archive is not readable: {e}"))
    })?;
    let mut done = Vec::new();
    for base in members {
        let wanted = [format!("{base}.exe"), base.to_string()];
        let index = (0..zip.len()).find(|i| {
            zip.by_index(*i)
                .map(|f| {
                    let name = f
                        .name()
                        .map(|n| n.rsplit('/').next().unwrap_or("").to_string())
                        .unwrap_or_default();
                    f.is_file() && wanted.contains(&name)
                })
                .unwrap_or(false)
        });
        let Some(index) = index else {
            return Err(NexusError::Internal(format!(
                "The downloaded archive does not contain {base}."
            )));
        };
        let mut entry = zip
            .by_index(index)
            .map_err(|e| NexusError::Internal(e.to_string()))?;
        let tmp = dest.join(format!("{base}.unpack.tmp"));
        {
            let mut out = std::fs::File::create(&tmp)?;
            std::io::copy(&mut entry, &mut out)?;
            out.sync_all().ok();
        }
        let target = dest.join(exe_name(base));
        commit_executable(&tmp, &target)?;
        done.push(target);
    }
    Ok(done)
}

/// Moves a finished file into place. Windows refuses to overwrite a running
/// executable but allows renaming it, so the old one steps aside first.
fn commit_executable(tmp: &Path, target: &Path) -> NexusResult<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(tmp, std::fs::Permissions::from_mode(0o755))?;
    }
    if target.exists() {
        let aside = target.with_extension("old");
        let _ = std::fs::remove_file(&aside);
        if std::fs::rename(target, &aside).is_ok() {
            if let Err(e) = std::fs::rename(tmp, target) {
                let _ = std::fs::rename(&aside, target);
                return Err(e.into());
            }
            let _ = std::fs::remove_file(&aside);
            return Ok(());
        }
    }
    std::fs::rename(tmp, target)?;
    Ok(())
}

impl MediaEngine {
    pub fn new(logger: StructuredLogger) -> Self {
        Self {
            logger,
            progress: Arc::new(Mutex::new(None)),
            install_lock: Arc::new(tokio::sync::Mutex::new(())),
            versions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn set_progress(&self, p: Option<InstallProgress>) {
        if let Ok(mut g) = self.progress.lock() {
            *g = p;
        }
    }

    pub fn progress(&self) -> Option<InstallProgress> {
        self.progress.lock().ok().and_then(|g| g.clone())
    }

    fn cached_version(&self, path: &Path) -> Option<(SystemTime, Option<String>, bool)> {
        let stamp = std::fs::metadata(path)
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        let cache = self.versions.lock().ok()?;
        Some(match cache.get(path) {
            Some((seen, v)) if *seen == stamp => (stamp, v.clone(), true),
            _ => (stamp, None, false),
        })
    }

    async fn probe_version(&self, path: &Path, arg: &str) -> Option<String> {
        let (stamp, known, _) = self.cached_version(path)?;
        if known.is_some() {
            return known;
        }
        let mut cmd = crate::tokio_cmd_no_window(path);
        cmd.arg(arg);
        let version = match run_tool(cmd, Duration::from_secs(25)).await {
            Ok(o) if o.status.success() => parse_version(&String::from_utf8_lossy(&o.stdout)),
            _ => None,
        };
        if let Ok(mut c) = self.versions.lock() {
            if version.is_some() {
                c.insert(path.to_path_buf(), (stamp, version.clone()));
            } else {
                // Forget the attempt so a later question tries again.
                c.remove(path);
            }
        }
        version
    }

    /// Version of a tool, remembered per file and modification time. Never
    /// blocks: the first question starts the probe in the background, because
    /// the Windows build of yt-dlp needs a second or two to start.
    fn version_of(&self, path: &Path, arg: &'static str) -> Option<String> {
        let (stamp, known, asked) = self.cached_version(path)?;
        if asked {
            return known;
        }
        if let Ok(mut c) = self.versions.lock() {
            c.insert(path.to_path_buf(), (stamp, None));
        }
        if tokio::runtime::Handle::try_current().is_ok() {
            let (me, path) = (self.clone(), path.to_path_buf());
            tokio::spawn(async move {
                me.probe_version(&path, arg).await;
            });
        }
        None
    }

    pub fn status(&self) -> serde_json::Value {
        let ytdlp = ConverterManager::find_binary("yt-dlp");
        let deno = ConverterManager::find_binary("deno");
        let node = if deno.is_none() {
            ConverterManager::find_binary("node")
        } else {
            None
        };
        let ffmpeg = ConverterManager::find_binary("ffmpeg");
        let gallery = ConverterManager::find_binary("gallery-dl");
        let ytdlp_version = ytdlp
            .as_deref()
            .and_then(|p| self.version_of(p, "--version"));
        let ffmpeg_version = ffmpeg
            .as_deref()
            .and_then(|p| self.version_of(p, "-version"));
        let js_version = deno
            .as_deref()
            .or(node.as_deref())
            .and_then(|p| self.version_of(p, "--version"));
        let managed = ytdlp
            .as_deref()
            .map(|p| p.starts_with(managed_dir()))
            .unwrap_or(false);
        serde_json::json!({
            "gallery_available":gallery.is_some(),
            "gallery_installable":source_for(Component::GalleryDl).is_ok(),
            "gallery_version":gallery.as_deref().and_then(|p| self.version_of(p,"--version")),
            "ytdlp_available": ytdlp.is_some(),
            "ytdlp_path": ytdlp.map(|p| p.to_string_lossy().into_owned()),
            "ytdlp_age_days": ytdlp_version.as_deref().and_then(version_age_days),
            "ytdlp_version": ytdlp_version,
            "ytdlp_managed": managed,
            "ffmpeg_available": ffmpeg.is_some(),
            "ffmpeg_version": ffmpeg_version,
            "ffmpeg_installable": cfg!(target_os = "windows"),
            "js_runtime": if deno.is_some() { Some("deno") } else if node.is_some() { Some("node") } else { None },
            "js_runtime_version": js_version,
            "installing": self.progress(),
        })
    }

    /// Arguments every yt-dlp call shares.
    pub async fn common_args(&self, ytdlp: &Path) -> Vec<String> {
        let mut args = vec!["--no-warnings".to_string(), "--ignore-config".to_string()];
        let modern = self
            .probe_version(ytdlp, "--version")
            .await
            .map(|v| v.as_str() >= JS_RUNTIME_SINCE)
            .unwrap_or(false);
        if modern {
            if let Some(deno) = ConverterManager::find_binary("deno") {
                args.push("--js-runtimes".into());
                args.push(format!("deno:{}", deno.to_string_lossy()));
            } else if let Some(node) = ConverterManager::find_binary("node") {
                args.push("--js-runtimes".into());
                args.push(format!("node:{}", node.to_string_lossy()));
            }
        }
        args
    }

    /// Downloads, verifies and installs one component. With `force` an existing
    /// copy is replaced by the latest release (this is what "Update" does).
    pub async fn install(&self, c: Component, force: bool) -> NexusResult<PathBuf> {
        let primary = c.id();
        if !force {
            if let Some(existing) = ConverterManager::find_binary(primary) {
                return Ok(existing);
            }
        }
        let _one_at_a_time = self.install_lock.lock().await;
        // Another caller may have finished the same work while this one waited.
        if !force {
            if let Some(existing) = ConverterManager::find_binary(primary) {
                return Ok(existing);
            }
        }
        let src = source_for(c)?;
        self.logger.info(
            "media",
            &format!("Installing {} from its official release page", c.id()),
        );
        let result = self.fetch_and_install(c, primary, &src).await;
        self.set_progress(None);
        match &result {
            Ok(p) => self
                .logger
                .info("media", &format!("{} installed at {}", c.id(), p.display())),
            Err(e) => self.logger.warn(
                "media",
                &format!("{} could not be installed: {}", c.id(), e),
            ),
        }
        result
    }

    async fn fetch_and_install(
        &self,
        c: Component,
        primary: &str,
        src: &Source,
    ) -> NexusResult<PathBuf> {
        let dir = managed_dir();
        std::fs::create_dir_all(&dir)?;
        let client = crate::http()
            .user_agent("NEXUS-Desktop-Toolbox/1.0")
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| NexusError::Network(e.to_string()))?;

        let expected = match &src.checksum {
            Checksum::Published(u) => {
                let text = client
                    .get(u)
                    .timeout(Duration::from_secs(30))
                    .send()
                    .await?
                    .error_for_status()
                    .map_err(|e| {
                        NexusError::Network(format!(
                            "Checksum list unavailable: {}",
                            crate::error::net(&e)
                        ))
                    })?
                    .text()
                    .await?;
                hash_from_sums(&text, &src.asset).ok_or_else(|| {
                    NexusError::Network(format!(
                        "The release does not publish a checksum for {}.",
                        src.asset
                    ))
                })?
            }
            Checksum::Pinned(sha) => (*sha).to_string(),
        };

        let mut resp = client.get(&src.url).send().await?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "The release server answered HTTP {} for {}.",
                resp.status().as_u16(),
                c.id()
            )));
        }
        let total = resp.content_length();
        let tmp = dir.join(format!("{}.download.tmp", c.id()));
        let mut file = tokio::fs::File::create(&tmp).await?;
        let mut hasher = Sha256::new();
        let mut got: u64 = 0;
        let outcome: NexusResult<()> = async {
            loop {
                let chunk = tokio::time::timeout(CHUNK_TIMEOUT, resp.chunk())
                    .await
                    .map_err(|_| {
                        NexusError::Network("The connection stalled for 30 seconds.".into())
                    })??;
                let Some(chunk) = chunk else { break };
                hasher.update(&chunk);
                file.write_all(&chunk).await?;
                got += chunk.len() as u64;
                self.set_progress(Some(InstallProgress {
                    component: c.id().into(),
                    phase: "downloading".into(),
                    downloaded_bytes: got,
                    total_bytes: total,
                }));
            }
            file.flush().await?;
            file.sync_all().await.ok();
            Ok(())
        }
        .await;
        drop(file);
        if let Err(e) = outcome {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }

        let phase = |name: &str| InstallProgress {
            component: c.id().into(),
            phase: name.into(),
            downloaded_bytes: got,
            total_bytes: total.or(Some(got)),
        };
        self.set_progress(Some(phase("verifying")));
        let actual = hex::encode(hasher.finalize());
        if expected != actual {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(NexusError::Network(format!(
                "{} did not match its published checksum, so it was discarded.",
                c.id()
            )));
        }

        self.set_progress(Some(phase("unpacking")));
        let target = dir.join(exe_name(primary));
        if src.members.is_empty() {
            commit_executable(&tmp, &target)?;
        } else {
            let (archive, out) = (tmp.clone(), dir.clone());
            let members: Vec<&'static str> = src.members.clone();
            let unpacked =
                tokio::task::spawn_blocking(move || unpack_members(&archive, &members, &out)).await;
            let _ = tokio::fs::remove_file(&tmp).await;
            unpacked.map_err(|e| NexusError::Internal(e.to_string()))??;
        }
        Ok(target)
    }
}

/// `yt-dlp --version` prints the bare version, `deno --version` and
/// `ffmpeg -version` print it as a word on the first line.
fn parse_version(out: &str) -> Option<String> {
    let first = out.lines().next()?.trim();
    let word = first.split_whitespace().find(|w| {
        w.trim_start_matches(['v', 'n', 'N', '-'])
            .starts_with(|c: char| c.is_ascii_digit())
    })?;
    let clean = word.trim_start_matches(['v', 'n', 'N', '-']);
    Some(clean.chars().take(24).collect())
}

/// Hash of a file already on disk (used by the tests and by diagnostics).
pub fn sha256_file(path: &Path) -> NexusResult<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn version_strings_are_reduced_to_the_number() {
        assert_eq!(parse_version("2026.12.12\n").as_deref(), Some("2026.12.12"));
        assert_eq!(
            parse_version("deno 2.6.1 (stable, release, x86_64)").as_deref(),
            Some("2.6.1")
        );
        assert_eq!(
            parse_version("ffmpeg version 6.1.1-3ubuntu5 Copyright (c)").as_deref(),
            Some("6.1.1-3ubuntu5")
        );
        assert_eq!(
            parse_version("ffmpeg version n7.1-18-g Copyright").as_deref(),
            Some("7.1-18-g")
        );
        assert_eq!(parse_version("v22.11.0").as_deref(), Some("22.11.0"));
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn age_is_counted_from_the_release_date() {
        let today = chrono::Utc::now().date_naive();
        assert_eq!(
            version_age_days(&today.format("%Y.%m.%d").to_string()),
            Some(0)
        );
        let old = today - chrono::Days::new(45);
        assert_eq!(
            version_age_days(&old.format("%Y.%m.%d.123456").to_string()),
            Some(45)
        );
        assert_eq!(version_age_days("nightly"), None);
    }

    #[test]
    fn checksum_list_lookup_is_exact() {
        let h = "a".repeat(64);
        let g = "B".repeat(64);
        let list = format!("{h}  yt-dlp\n{g} *dist/yt-dlp.exe\nshort  yt-dlp_linux\n");
        assert_eq!(hash_from_sums(&list, "yt-dlp"), Some(h));
        assert_eq!(hash_from_sums(&list, "yt-dlp.exe"), Some("b".repeat(64)));
        assert_eq!(hash_from_sums(&list, "yt-dlp_linux"), None);
        assert_eq!(hash_from_sums(&list, "dlp.exe"), None);
    }

    #[test]
    fn archive_members_are_found_in_nested_folders_and_replace_old_copies() {
        let dir = tempfile::tempdir().unwrap();
        let zip_path = dir.path().join("a.zip");
        let mut w = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        let opts: zip::write::SimpleFileOptions = Default::default();
        for (name, body) in [
            ("build/doc/ffmpeg.txt", "docs"),
            ("build/bin/ffmpeg.exe", "new-ffmpeg"),
            ("build/bin/ffprobe.exe", "new-ffprobe"),
        ] {
            w.start_file(name, opts).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap();
        let target = dir.path().join(exe_name("ffmpeg"));
        std::fs::write(&target, "old").unwrap();
        let out = unpack_members(&zip_path, &["ffmpeg", "ffprobe"], dir.path()).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new-ffmpeg");
        assert!(unpack_members(&zip_path, &["deno"], dir.path()).is_err());
    }

    #[test]
    fn file_hash_matches_a_known_value() {
        let f = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(f.path(), b"abc").unwrap();
        assert_eq!(
            sha256_file(f.path()).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
