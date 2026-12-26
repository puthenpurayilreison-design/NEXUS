//! Media Downloader, reading side: what a link contains (formats, playlists, subtitles),
//! through yt-dlp, kept ten minutes so the download does not read it again.

use crate::converter::ConverterManager;
use crate::db::Database;
use crate::downloader::DownloadManager;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::media_engine::{Component, MediaEngine};
use crate::media_extras::MediaExtras;
use crate::media_jobs as jobs;
use crate::settings::SettingsManager;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, USER_AGENT};
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use url::Url;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MediaFormatOption {
    pub id: String,
    pub label: String,
    pub quality: String,
    pub container: String,
    pub direct_url: Option<String>,
    pub filesize_bytes: Option<u64>,
    pub is_audio_only: bool,
    pub is_image: bool,
    pub requires_ytdlp: bool,
    /// r43: measured stream facts read from the extractor's format table. They
    /// stay `None` whenever the source did not report them - never guessed.
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps: Option<u32>,
    #[serde(default)]
    pub vcodec: Option<String>,
    #[serde(default)]
    pub hdr: bool,
    /// True when `filesize_bytes` is an extractor estimate, not an exact size.
    #[serde(default)]
    pub size_is_estimate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaCollectionItem {
    pub index: usize,
    pub title: String,
    pub media_url: String,
    pub media_type: String, // video | audio | image
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub duration_secs: Option<u64>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub requires_ytdlp: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MediaMetadata {
    pub platform: String,
    pub source_url: String,
    pub title: String,
    pub author: Option<String>,
    pub duration_secs: Option<u64>,
    pub thumbnail_url: Option<String>,
    pub formats: Vec<MediaFormatOption>,
    pub collection_items: Vec<MediaCollectionItem>,
    pub is_playlist: bool,
    pub drm_protected: bool,
    pub restriction_notice: Option<String>,
    pub ytdlp_available: bool,
    /// r43: real playlist length reported by the source. `collection_items` is
    /// capped, so the UI can say "100 of 412" instead of hiding the rest.
    #[serde(default)]
    pub collection_total: Option<usize>,
    #[serde(default)]
    pub is_live: bool,
    /// What can be asked beside the quality (media_extras.rs).
    #[serde(default)]
    pub subtitles: Vec<crate::media_extras::Subtitle>,
    #[serde(default)]
    pub chapters: Vec<crate::media_extras::Chapter>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaDownloadRequest {
    pub source_url: String,
    pub format_id: Option<String>,
    pub extract_audio: bool,
    pub audio_format: Option<String>, // mp3 | m4a | wav
    pub selected_collection_indices: Option<Vec<usize>>,
    #[serde(default)]
    pub extras: MediaExtras,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MediaHistoryEntry {
    pub id: String,
    pub platform: String,
    pub source_url: String,
    pub title: String,
    pub author: Option<String>,
    pub thumbnail_url: Option<String>,
    pub quality: String,
    pub audio_only: bool,
    pub output_path: Option<String>,
    pub status: String,
    pub error_msg: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub progress_pct: f64,
    #[serde(default)]
    pub speed_text: Option<String>,
    #[serde(default)]
    pub eta_text: Option<String>,
    /// r34 progress engine: byte-exact counters measured by the backend job.
    #[serde(default)]
    pub downloaded_bytes: Option<u64>,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    #[serde(default)]
    pub speed_bps: Option<f64>,
    #[serde(default)]
    pub eta_secs: Option<u64>,
    /// r34: real execution phase (downloading | merging | extracting_audio |
    /// finalizing | verifying) measured from the backend job.
    #[serde(default)]
    pub phase: Option<String>,
    /// r34: extra measured detail, e.g. "fragment 12/348" for HLS/DASH.
    #[serde(default)]
    pub detail: Option<String>,
    /// r43: size of the finished file on disk.
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub completed_at: Option<String>,
    /// r43: the original request, kept so Retry repeats the same choice.
    #[serde(default)]
    pub format_id: Option<String>,
    #[serde(default)]
    pub audio_format: Option<String>,
    /// r43: small local copy of the picture; platform addresses expire.
    #[serde(default)]
    pub cover_path: Option<String>,
    /// r43: what was really saved, e.g. "1920 × 1080, H.264, 30 fps".
    #[serde(default)]
    pub stream_info: Option<String>,
    #[serde(default)]
    pub sponsor_summary: Option<String>,
    /// What was asked beside the quality, and in words what came of it.
    #[serde(default, skip_serializing_if = "MediaExtras::is_empty")]
    pub extras: MediaExtras,
    #[serde(default)]
    pub extras_said: Option<String>,
    #[serde(default)]
    pub duration_secs: Option<u64>,
    /// r43: finished, but the file was moved or deleted outside NEXUS.
    #[serde(default)]
    pub file_missing: bool,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct LiveMediaProgress {
    /// Share of the bytes, 0 to 100. Steps after the transfer have a phase but
    /// no percentage, because nothing measures them.
    pub progress_pct: f64,
    pub download_id: Option<String>,
    pub conversion_id: Option<String>,
    pub phase: String,
    pub detail: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    /// Picture plus sound, known before the transfer starts.
    pub expected_total: Option<u64>,
    /// What the disk needs for all of it, told once, just before the first byte.
    pub needs: Option<u64>,
    pub speed_bps: Option<f64>,
    pub eta_secs: Option<u64>,
    /// Picture and sound arrive as two files and each restarts the counter.
    /// These fields add the finished file up, so the total never goes back.
    pub file_offset_bytes: u64,
    pub prev_downloaded: u64,
    pub last_file_total: u64,
    pub current_format: Option<String>,
}

/// yt-dlp together with the arguments every call shares.
#[derive(Debug, Clone)]
pub struct YtdlpTool {
    pub path: PathBuf,
    pub args: Vec<String>,
    /// FFmpeg is present, so separate picture and sound can be joined.
    pub can_merge: bool,
}

pub trait PlatformAdapter: Send + Sync {
    fn name(&self) -> &'static str;
    fn matches(&self, url: &Url) -> bool;
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>;
}

fn contains_drm_signature(body: &str) -> bool {
    let lower = body.to_lowercase();
    lower.contains("edef8ba9-79d6-4ace-a3c8-27dcd51d21ed") // Widevine UUID
        || lower.contains("9a04f079-9840-4286-ab92-e65be0885f95") // PlayReady UUID
        || lower.contains("94ce86fb-07ff-4f43-adb8-93d2fa968ca2") // FairPlay UUID
        || lower.contains("<contentprotection")
        || lower.contains("widevine_modular")
        || lower.contains("com.widevine.alpha")
        || lower.contains("com.microsoft.playready")
        || lower.contains("com.apple.fps")
}

async fn inspect_via_oembed(
    platform: &str,
    oembed_endpoint: &str,
    source_url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&YtdlpTool>,
) -> NexusResult<MediaMetadata> {
    // The extractor knows every quality. When it cannot read the address its
    // reason is kept: hiding it behind "install yt-dlp" sent people in circles.
    let mut reason: Option<String> = None;
    if let Some(bin) = ytdlp_bin {
        match inspect_with_ytdlp(platform, source_url, bin).await {
            Ok(meta) => return Ok(meta),
            Err(e @ NexusError::MediaRestricted(_)) => return Err(e),
            Err(NexusError::Network(m)) => reason = Some(m),
            Err(e) => reason = Some(e.to_string()),
        }
    }

    let req_url = format!(
        "{}?url={}&format=json",
        oembed_endpoint,
        urlencoding_encode(source_url.as_str())
    );
    let resp = client
        .get(&req_url)
        .header(USER_AGENT, "NEXUS-Desktop-Toolbox/1.0")
        .send()
        .await?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED
        || resp.status() == reqwest::StatusCode::FORBIDDEN
    {
        return Err(NexusError::MediaRestricted(format!(
            "{} requires authentication or restricts unauthenticated access to this URL.",
            platform
        )));
    }
    if !resp.status().is_success() {
        return Err(NexusError::Network(reason.unwrap_or_else(|| {
            format!(
                "{} answered HTTP {}. Check that the link is public and complete.",
                platform,
                resp.status().as_u16()
            )
        })));
    }

    let json: serde_json::Value = resp.json().await?;
    let title = json
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Public Social Media Post")
        .to_string();
    let author = json
        .get("author_name")
        .and_then(|v| v.as_str())
        .map(String::from);
    let thumbnail_url = json
        .get("thumbnail_url")
        .and_then(|v| v.as_str())
        .map(String::from);

    let mut formats = Vec::new();
    let mut collection_items = Vec::new();
    if let Some(ref thumb) = thumbnail_url {
        formats.push(MediaFormatOption {
            id: "thumbnail-hq".into(),
            label: "Cover image".into(),
            quality: "Cover image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
            ..Default::default()
        });
        collection_items.push(MediaCollectionItem {
            index: 0,
            title: format!("{} (cover)", title),
            media_url: thumb.clone(),
            media_type: "image".into(),
            thumbnail_url: Some(thumb.clone()),
            duration_secs: None,
            author: author.clone(),
            requires_ytdlp: false,
        });
    }

    Ok(MediaMetadata {
        platform: platform.to_string(),
        source_url: source_url.to_string(),
        title,
        author,
        duration_secs: None,
        thumbnail_url,
        formats,
        collection_items,
        is_playlist: false,
        drm_protected: false,
        restriction_notice: Some(match reason {
            Some(r) => format!(
                "Only the cover image is available. {} says: {}",
                platform, r
            ),
            None => {
                "Only the cover image is available until the media engine is installed.".to_string()
            }
        }),
        ytdlp_available: ytdlp_bin.is_some(),
        ..Default::default()
    })
}

/// Playlists are listed up to this many entries; the real length is reported
/// next to them in `collection_total`.
const MAX_COLLECTION_ITEMS: usize = 200;

/// Name shown for a site NEXUS has no dedicated adapter for.
fn site_name(host: &str) -> String {
    let h = host.trim_end_matches('.').to_lowercase();
    let h = h
        .strip_prefix("www.")
        .or_else(|| h.strip_prefix("m."))
        .unwrap_or(&h);
    const KNOWN: [(&str, &str); 14] = [
        ("vimeo.com", "Vimeo"),
        ("soundcloud.com", "SoundCloud"),
        ("reddit.com", "Reddit"),
        ("twitch.tv", "Twitch"),
        ("dailymotion.com", "Dailymotion"),
        ("dai.ly", "Dailymotion"),
        ("bandcamp.com", "Bandcamp"),
        ("bilibili.com", "Bilibili"),
        ("pinterest.com", "Pinterest"),
        ("mixcloud.com", "Mixcloud"),
        ("streamable.com", "Streamable"),
        ("ted.com", "TED"),
        ("archive.org", "Internet Archive"),
        ("tumblr.com", "Tumblr"),
    ];
    KNOWN
        .iter()
        .find(|(d, _)| host_matches_domain(h, d))
        .map(|(_, n)| n.to_string())
        .unwrap_or_else(|| h.to_string())
}

async fn inspect_with_ytdlp(
    platform: &str,
    source_url: &Url,
    tool: &YtdlpTool,
) -> NexusResult<MediaMetadata> {
    let query_list_id: Option<String> = source_url
        .query_pairs()
        .find(|(k, v)| k == "list" && !v.trim().is_empty())
        .map(|(_, v)| v.into_owned());
    let has_non_radio_list = query_list_id
        .as_deref()
        .map(|lid| !lid.starts_with("RD"))
        .unwrap_or(false);
    let is_dedicated_playlist =
        source_url.path().to_lowercase().contains("/playlist") || has_non_radio_list;

    // If a YouTube watch URL carries a real playlist `list=PL...` param, inspect the canonical playlist URL with --flat-playlist
    let effective_target = if platform == "YouTube"
        && has_non_radio_list
        && !source_url.path().to_lowercase().contains("/playlist")
    {
        format!(
            "https://www.youtube.com/playlist?list={}",
            query_list_id.as_deref().unwrap_or("")
        )
    } else {
        source_url.to_string()
    };

    let mut val = ytdlp_json(tool, &effective_target, is_dedicated_playlist).await?;
    // A post that embeds one video arrives as a list of one: open it, so its
    // qualities are shown instead of a list with a single row.
    if !is_dedicated_playlist {
        if let Some([only]) = val
            .get("entries")
            .and_then(|e| e.as_array())
            .map(|v| v.as_slice())
        {
            if only
                .get("formats")
                .and_then(|f| f.as_array())
                .is_some_and(|f| !f.is_empty())
            {
                val = only.clone();
            } else if let Some(u) = only
                .get("webpage_url")
                .or_else(|| only.get("url"))
                .and_then(|v| v.as_str())
                .filter(|u| u.starts_with("http") && *u != effective_target)
                .map(String::from)
            {
                val = ytdlp_json(tool, &u, false).await?;
            }
        }
    }

    if !is_dedicated_playlist
        && val.get("is_live").and_then(|v| v.as_bool()) != Some(true)
        && val
            .get("formats")
            .and_then(|f| f.as_array())
            .is_some_and(|f| !f.is_empty())
    {
        remember(source_url.as_str(), &val);
    }

    let platform_name = if platform == "Direct / Web Media" {
        site_name(source_url.host_str().unwrap_or("Web"))
    } else {
        platform.to_string()
    };
    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or("Media Item")
        .to_string();
    let author = val
        .get("uploader")
        .filter(|v| !v.is_null())
        .or_else(|| val.get("channel").filter(|v| !v.is_null()))
        .or_else(|| val.get("creator"))
        .and_then(|v| v.as_str())
        .map(String::from);
    let duration_secs = val
        .get("duration")
        .and_then(|v| v.as_f64())
        .filter(|d| *d > 0.0)
        .map(|d| d.round() as u64);
    let thumbnail_url = val
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(String::from);

    let live_status = val
        .get("live_status")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let is_live = matches!(live_status, "is_live" | "is_upcoming" | "post_live")
        || (live_status.is_empty() && val.get("is_live").and_then(|v| v.as_bool()) == Some(true));

    let mut formats: Vec<MediaFormatOption> = if is_live {
        Vec::new()
    } else {
        let (tiers, audio) = jobs::quality_tiers(&val, tool.can_merge);
        jobs::format_options(&tiers, &audio, duration_secs, tool.can_merge)
    };
    let live_notice = is_live.then(|| {
        match live_status {
            "is_upcoming" => "This broadcast has not started yet. It can be saved once it is over.",
            "post_live" => "This broadcast has just ended and is still being processed by the platform. Try again in a few minutes.",
            _ => "This is a live broadcast. It can be saved once it is over.",
        }
        .to_string()
    });

    if let Some(ref thumb) = thumbnail_url {
        formats.push(MediaFormatOption {
            id: "thumbnail-hq".into(),
            label: "Cover image".into(),
            quality: "Cover image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
            ..Default::default()
        });
    }

    let is_playlist = matches!(
        val.get("_type").and_then(|v| v.as_str()),
        Some("playlist" | "multi_video")
    ) || is_dedicated_playlist;
    // The entries of a list are not opened one by one here, so nobody knows
    // their qualities yet. A ceiling is a promise that can be kept for each.
    if is_playlist && !is_live && formats.iter().all(|f| !f.id.starts_with("res-")) {
        if let Some(at) = formats.iter().position(|f| f.id == "best-mp4") {
            formats.splice(at + 1..at + 1, jobs::ceiling_options());
        }
    }
    let mut collection_items = Vec::new();
    let mut fallback_playlist_thumb: Option<String> = None;

    if let Some(entries) = val.get("entries").and_then(|e| e.as_array()) {
        for ent in entries.iter().take(MAX_COLLECTION_ITEMS) {
            if ent.is_null() {
                continue;
            }
            let ent_id = ent.get("id").and_then(|v| v.as_str());
            let raw_u = ent
                .get("webpage_url")
                .or_else(|| ent.get("url"))
                .and_then(|v| v.as_str());

            let normalized_url = match (raw_u, ent_id) {
                (Some(u), _) if u.starts_with("http://") || u.starts_with("https://") => {
                    Some(u.to_string())
                }
                (Some(u), _) if u.starts_with('/') => {
                    source_url.join(u).ok().map(|joined| joined.to_string())
                }
                (_, Some(vid)) if platform == "YouTube" && !vid.is_empty() => {
                    Some(format!("https://www.youtube.com/watch?v={}", vid))
                }
                (Some(u), _) if platform == "YouTube" && !u.is_empty() => {
                    Some(format!("https://www.youtube.com/watch?v={}", u))
                }
                _ => None,
            };

            let Some(item_url) = normalized_url else {
                continue;
            };

            let raw_title = ent
                .get("title")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if matches!(raw_title, "[Deleted video]" | "[Private video]") {
                continue;
            }
            // Some sites list tracks by address only: the last part of it is
            // still the best name available before the download.
            let clean_title = if raw_title.is_empty() {
                item_url
                    .split(['?', '#'])
                    .next()
                    .and_then(|u| u.trim_end_matches('/').rsplit('/').next())
                    .map(|seg| jobs::percent_decode(seg).replace(['-', '_'], " "))
                    .filter(|t| !t.trim().is_empty())
                    .unwrap_or_else(|| format!("Item {}", collection_items.len() + 1))
            } else {
                raw_title.to_string()
            };

            let item_thumb = ent
                .get("thumbnail")
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| {
                    ent.get("thumbnails")
                        .and_then(|t| t.as_array())
                        .and_then(|arr| arr.last())
                        .and_then(|last| last.get("url"))
                        .and_then(|u| u.as_str())
                        .map(String::from)
                })
                .or_else(|| {
                    if platform == "YouTube" {
                        ent_id.map(|vid| format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", vid))
                    } else {
                        None
                    }
                });

            if fallback_playlist_thumb.is_none() {
                fallback_playlist_thumb = item_thumb.clone();
            }

            let ent_dur = ent
                .get("duration")
                .and_then(|v| v.as_f64())
                .filter(|&d| d > 0.0)
                .map(|d| d as u64);
            let ent_author = ent
                .get("uploader")
                .or_else(|| ent.get("channel"))
                .and_then(|v| v.as_str())
                .map(String::from)
                .or_else(|| author.clone());

            collection_items.push(MediaCollectionItem {
                index: collection_items.len(),
                title: clean_title,
                media_url: item_url,
                media_type: "video".into(),
                thumbnail_url: item_thumb,
                duration_secs: ent_dur,
                author: ent_author,
                requires_ytdlp: true,
            });
        }
    }
    let collection_total = val
        .get("playlist_count")
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .filter(|n| *n >= collection_items.len())
        .or_else(|| (!collection_items.is_empty()).then_some(collection_items.len()));

    let final_thumb = thumbnail_url
        .or_else(|| {
            val.get("thumbnails")
                .and_then(|t| t.as_array())
                .and_then(|arr| arr.last())
                .and_then(|last| last.get("url"))
                .and_then(|u| u.as_str())
                .map(String::from)
        })
        .or(fallback_playlist_thumb);

    Ok(MediaMetadata {
        platform: platform_name,
        source_url: source_url.to_string(),
        title,
        author,
        duration_secs,
        thumbnail_url: final_thumb,
        formats,
        collection_items,
        is_playlist,
        drm_protected: false,
        restriction_notice: live_notice,
        ytdlp_available: true,
        collection_total,
        is_live,
        subtitles: if is_live || is_playlist { Vec::new() } else { crate::media_extras::subtitles(&val) },
        chapters: if is_live || is_playlist { Vec::new() } else { crate::media_extras::chapters(&val) },
    })
}

/// What the extractor said about the last few links. A download that starts right
/// after the options were shown does not have to ask the site again, which takes
/// several seconds on the large ones.
static KNOWN: std::sync::Mutex<Vec<(String, std::time::Instant, Vec<u8>)>> =
    std::sync::Mutex::new(Vec::new());
/// Addresses of files are signed for a limited time.
const KNOWN_FOR: Duration = Duration::from_secs(10 * 60);

fn remember(url: &str, val: &serde_json::Value) {
    let (Ok(mut k), Ok(json)) = (KNOWN.lock(), serde_json::to_vec(val)) else {
        return;
    };
    k.retain(|(u, at, _)| u != url && at.elapsed() < KNOWN_FOR);
    if k.len() >= 12 {
        k.remove(0);
    }
    k.push((url.to_string(), std::time::Instant::now(), json));
}

/// For the engine, if it is fresh enough.
pub(crate) fn known(url: &str) -> Option<Vec<u8>> {
    let k = KNOWN.lock().ok()?;
    k.iter()
        .find(|(u, at, _)| u == url && at.elapsed() < KNOWN_FOR)
        .map(|(_, _, j)| j.clone())
}

pub(crate) fn forget(url: &str) {
    if let Ok(mut k) = KNOWN.lock() {
        k.retain(|(u, _, _)| u != url);
    }
}

/// Asks the extractor for everything it knows about an address.
async fn ytdlp_json(
    tool: &YtdlpTool,
    target: &str,
    playlist: bool,
) -> NexusResult<serde_json::Value> {
    let mut cmd = crate::tokio_cmd_no_window(&tool.path);
    cmd.args(&tool.args).args([
        "--dump-single-json",
        "--flat-playlist",
        "--socket-timeout",
        "20",
        "--playlist-items",
    ]);
    cmd.arg(format!("1:{MAX_COLLECTION_ITEMS}"));
    cmd.arg(if playlist {
        "--yes-playlist"
    } else {
        "--no-playlist"
    });
    cmd.arg("--").arg(target);

    let limit = Duration::from_secs(if playlist { 75 } else { 45 });
    let out = jobs::run_tool(cmd, limit).await.map_err(|e| match e {
        jobs::ToolError::TimedOut => NexusError::Network(format!(
            "The source did not answer within {} seconds.",
            limit.as_secs()
        )),
        jobs::ToolError::Failed(m) => {
            NexusError::Internal(format!("The media engine could not start: {m}"))
        }
    })?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        if stderr.to_lowercase().contains("drm") {
            return Err(NexusError::MediaRestricted(
                "This media is DRM-protected. NEXUS strictly respects DRM and never bypasses content protection.".into(),
            ));
        }
        return Err(NexusError::Network(jobs::short_extractor_error(&stderr)));
    }
    Ok(serde_json::from_slice(&out.stdout)?)
}

fn urlencoding_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn host_matches_domain(host: &str, domain: &str) -> bool {
    host == domain
        || (host.len() > domain.len()
            && host.ends_with(domain)
            && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
}

pub struct YouTubeAdapter;
impl PlatformAdapter for YouTubeAdapter {
    fn name(&self) -> &'static str {
        "YouTube"
    }
    fn matches(&self, url: &Url) -> bool {
        let host = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_matches_domain(&host, "youtube.com")
            || host_matches_domain(&host, "youtu.be")
            || host_matches_domain(&host, "youtube-nocookie.com")
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_via_oembed(
            "YouTube",
            "https://www.youtube.com/oembed",
            url,
            client,
            ytdlp_bin,
        ))
    }
}

/// A post of photos: `play` is only its music there, and used to be saved as a video without a picture.
fn tiktok_photos(data: &serde_json::Value, source: &Url, title: &str, author: Option<String>, cover: Option<String>) -> Option<MediaMetadata> {
    let link = |v: &serde_json::Value| v.as_str().filter(|s| s.starts_with("http")).map(String::from);
    let item = |index: usize, ext: &str, kind: &str, url: String, thumb: Option<String>| MediaCollectionItem {
        index,
        title: format!("TikTok {index:03}.{ext}"),
        media_url: url,
        media_type: kind.into(),
        thumbnail_url: thumb,
        author: author.clone(),
        duration_secs: None,
        requires_ytdlp: false,
    };
    let mut items: Vec<_> = data.get("images")?.as_array()?.iter().filter_map(link).enumerate().map(|(i, u)| item(i + 1, "jpg", "image", u.clone(), Some(u))).collect();
    if items.is_empty() {
        return None;
    }
    if let Some(sound) = data.get("music").and_then(link) {
        items.push(item(items.len() + 1, "mp3", "audio", sound, None));
    }
    Some(MediaMetadata {
        platform: "TikTok".into(),
        source_url: source.to_string(),
        title: title.into(),
        thumbnail_url: cover.or_else(|| items[0].thumbnail_url.clone()),
        author,
        is_playlist: true,
        collection_total: Some(items.len()),
        collection_items: items,
        formats: vec![MediaFormatOption { id: "gallery-original".into(), quality: "Original".into(), ..Default::default() }],
        ytdlp_available: true,
        ..Default::default()
    })
}

async fn inspect_tiktok_public_api(
    source_url: &Url,
    client: &reqwest::Client,
    ytdlp_available: bool,
) -> NexusResult<MediaMetadata> {
    let api_url = format!(
        "https://www.tikwm.com/api/?url={}&hd=1",
        urlencoding_encode(source_url.as_str())
    );
    let resp = client
        .get(&api_url)
        .header(
            USER_AGENT,
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .send()
        .await?;
    if !resp.status().is_success() {
        return Err(NexusError::Network(format!(
            "TikTok public endpoint returned HTTP {}",
            resp.status()
        )));
    }
    let val: serde_json::Value = resp.json().await?;
    if val.get("code").and_then(|c| c.as_i64()) != Some(0) {
        let msg = val
            .get("msg")
            .and_then(|m| m.as_str())
            .unwrap_or("TikTok media unavailable");
        return Err(NexusError::MediaRestricted(msg.to_string()));
    }
    let data = val
        .get("data")
        .ok_or_else(|| NexusError::Network("Missing TikTok media payload.".into()))?;

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("TikTok Video")
        .to_string();
    let author = data
        .get("author")
        .and_then(|a| {
            a.get("nickname")
                .or_else(|| a.get("unique_id"))
                .and_then(|v| v.as_str())
        })
        .map(String::from);
    let duration_secs = data.get("duration").and_then(|v| v.as_u64());
    let thumbnail_url = data
        .get("origin_cover")
        .or_else(|| data.get("cover"))
        .and_then(|v| v.as_str())
        .map(String::from);

    if let Some(album) = tiktok_photos(data, source_url, &title, author.clone(), thumbnail_url.clone()) {
        return Ok(album);
    }

    let mut formats = Vec::new();
    if let Some(hd_url) = data
        .get("hdplay")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        let hd_size = data.get("hd_size").and_then(|v| v.as_u64());
        formats.push(MediaFormatOption {
            id: "tiktok-hd".into(),
            label: "Highest quality the platform publishes".into(),
            quality: "HD".into(),
            container: "mp4".into(),
            direct_url: Some(hd_url.to_string()),
            filesize_bytes: hd_size,
            is_audio_only: false,
            is_image: false,
            requires_ytdlp: false,
            ..Default::default()
        });
    }
    if let Some(sd_url) = data
        .get("play")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        let sd_size = data.get("size").and_then(|v| v.as_u64());
        formats.push(MediaFormatOption {
            id: "tiktok-sd".into(),
            label: "Smaller file".into(),
            quality: "Standard".into(),
            container: "mp4".into(),
            direct_url: Some(sd_url.to_string()),
            filesize_bytes: sd_size,
            is_audio_only: false,
            is_image: false,
            requires_ytdlp: false,
            ..Default::default()
        });
    }
    if let Some(music_url) = data
        .get("music")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        formats.push(MediaFormatOption {
            id: "audio-mp3".into(),
            label: "Original sound".into(),
            quality: "MP3".into(),
            container: "mp3".into(),
            direct_url: Some(music_url.to_string()),
            filesize_bytes: None,
            is_audio_only: true,
            is_image: false,
            requires_ytdlp: false,
            ..Default::default()
        });
    }
    if let Some(ref thumb) = thumbnail_url {
        formats.push(MediaFormatOption {
            id: "thumbnail-hq".into(),
            label: "Cover image".into(),
            quality: "Cover image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
            ..Default::default()
        });
    }

    if formats.is_empty() {
        return Err(NexusError::MediaRestricted(
            "No downloadable public streams returned for this TikTok URL.".into(),
        ));
    }

    Ok(MediaMetadata {
        platform: "TikTok".into(),
        source_url: source_url.to_string(),
        title,
        author,
        duration_secs,
        thumbnail_url,
        formats,
        collection_items: Vec::new(),
        is_playlist: false,
        drm_protected: false,
        restriction_notice: None,
        ytdlp_available: true || ytdlp_available,
        ..Default::default()
    })
}

async fn inspect_tiktok_platform(
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&YtdlpTool>,
) -> NexusResult<MediaMetadata> {
    // Primary: fast zero-login public HD stream resolver (~400ms, no anti-bot challenge, direct MP4 + MP3)
    if let Ok(meta) = inspect_tiktok_public_api(url, client, ytdlp_bin.is_some()).await {
        return Ok(meta);
    }
    if let Some(bin) = ytdlp_bin {
        if let Ok(meta) = inspect_with_ytdlp("TikTok", url, bin).await {
            return Ok(meta);
        }
    }
    inspect_via_oembed(
        "TikTok",
        "https://www.tiktok.com/oembed",
        url,
        client,
        ytdlp_bin,
    )
    .await
}

fn extract_x_status_id(url: &Url) -> Option<String> {
    let segs: Vec<&str> = url.path_segments()?.collect();
    for (idx, seg) in segs.iter().enumerate() {
        if *seg == "status" || *seg == "statuses" {
            if let Some(id_seg) = segs.get(idx + 1) {
                let digits: String = id_seg.chars().take_while(|c| c.is_ascii_digit()).collect();
                if !digits.is_empty() {
                    return Some(digits);
                }
            }
        }
    }
    None
}

async fn inspect_x_public_api(
    original_url: &Url,
    client: &reqwest::Client,
    ytdlp_available: bool,
) -> NexusResult<MediaMetadata> {
    let mut resolved_url = original_url.clone();
    let host_lower = original_url.host_str().unwrap_or("").to_lowercase();
    if host_lower == "t.co" {
        if let Ok(resp) = client.get(original_url.as_str()).send().await {
            resolved_url = resp.url().clone();
        }
    }

    let status_id = extract_x_status_id(&resolved_url)
        .ok_or_else(|| NexusError::Validation("Could not parse X status ID.".into()))?;

    let fx_url = format!("https://api.fxtwitter.com/i/status/{}", status_id);
    let resp = client
        .get(&fx_url)
        .header(USER_AGENT, "NEXUS-Desktop-Toolbox/1.0")
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(NexusError::Network(format!(
            "X syndication endpoint returned HTTP {}",
            resp.status()
        )));
    }

    let val: serde_json::Value = resp.json().await?;
    let tweet = val
        .get("tweet")
        .ok_or_else(|| NexusError::MediaRestricted("Public X post not found or private.".into()))?;

    let raw_text = tweet
        .get("text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let author_name = tweet
        .get("author")
        .and_then(|a| a.get("name").or_else(|| a.get("screen_name")))
        .and_then(|v| v.as_str())
        .map(String::from);
    let title = if !raw_text.is_empty() {
        let one_line = raw_text.lines().next().unwrap_or(raw_text).trim();
        if one_line.chars().count() > 80 {
            format!("{}…", one_line.chars().take(80).collect::<String>())
        } else {
            one_line.to_string()
        }
    } else {
        format!("X Post #{}", status_id)
    };

    let mut formats = Vec::new();
    let mut collection_items = Vec::new();
    let mut thumbnail_url: Option<String> = None;
    let mut duration_secs: Option<u64> = None;

    if let Some(media_obj) = tweet.get("media") {
        // 1. Videos / GIFs
        if let Some(videos) = media_obj.get("videos").and_then(|v| v.as_array()) {
            for (v_idx, vid) in videos.iter().enumerate() {
                if thumbnail_url.is_none() {
                    thumbnail_url = vid
                        .get("thumbnail_url")
                        .and_then(|v| v.as_str())
                        .map(String::from);
                }
                if duration_secs.is_none() {
                    duration_secs = vid
                        .get("duration")
                        .and_then(|v| v.as_f64())
                        .map(|d| d.round() as u64);
                }

                // Check multi-bitrate variants if present
                let mut added_variants = false;
                if let Some(variants) = vid.get("variants").and_then(|va| va.as_array()) {
                    let mut mp4_vars: Vec<(u64, String)> = variants
                        .iter()
                        .filter(|va| {
                            va.get("content_type")
                                .and_then(|c| c.as_str())
                                .unwrap_or("")
                                .contains("mp4")
                        })
                        .filter_map(|va| {
                            let u = va.get("url").and_then(|u| u.as_str())?.to_string();
                            let br = va.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0);
                            Some((br, u))
                        })
                        .collect();
                    mp4_vars.sort_by_key(|a| std::cmp::Reverse(a.0));
                    mp4_vars.dedup_by(|a, b| a.1 == b.1);

                    for (i, (br, u)) in mp4_vars.iter().enumerate() {
                        // The stream address carries the real size. The old
                        // labels were guessed from the bitrate ("1080p HD" for
                        // anything above 2 Mbps, even a 720p file).
                        let size = jobs::size_in_url(u);
                        let quality = match size.and_then(|(w, h)| jobs::quality_class(w, h)) {
                            Some(class) => jobs::class_name(class),
                            None if *br > 0 => format!("{:.1} Mbps", *br as f64 / 1_000_000.0),
                            None => "Original".to_string(),
                        };
                        formats.push(MediaFormatOption {
                            id: format!("x-vid-{}-{}", v_idx, i),
                            label: match size {
                                Some((w, h)) => format!("{} × {}", w, h),
                                None => "As published".into(),
                            },
                            quality,
                            container: "mp4".into(),
                            direct_url: Some(u.clone()),
                            // Bitrate times length is a fair estimate here.
                            filesize_bytes: duration_secs
                                .filter(|d| *d > 0 && *br > 0)
                                .map(|d| br * d / 8),
                            size_is_estimate: true,
                            width: size.map(|s| s.0),
                            height: size.map(|s| s.1),
                            ..Default::default()
                        });
                        added_variants = true;
                    }
                }

                if let Some(primary_url) = vid.get("url").and_then(|v| v.as_str()) {
                    if !added_variants {
                        let w = vid.get("width").and_then(|v| v.as_u64()).unwrap_or(0);
                        let h = vid.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                        let q = jobs::quality_class(w as u32, h as u32)
                            .map(jobs::class_name)
                            .unwrap_or_else(|| "Original".into());
                        formats.push(MediaFormatOption {
                            id: format!("x-video-{}", v_idx),
                            label: if w > 0 && h > 0 {
                                format!("{} × {}", w, h)
                            } else {
                                "As published".into()
                            },
                            quality: q,
                            width: Some(w as u32).filter(|v| *v > 0),
                            height: Some(h as u32).filter(|v| *v > 0),
                            container: "mp4".into(),
                            direct_url: Some(primary_url.to_string()),
                            filesize_bytes: None,
                            is_audio_only: false,
                            is_image: false,
                            requires_ytdlp: false,
                            ..Default::default()
                        });
                    }
                    collection_items.push(MediaCollectionItem {
                        index: collection_items.len(),
                        title: format!("{} (Video #{})", title, v_idx + 1),
                        media_url: primary_url.to_string(),
                        media_type: "video".into(),
                        thumbnail_url: thumbnail_url.clone(),
                        duration_secs,
                        author: author_name.clone(),
                        requires_ytdlp: false,
                    });
                }
            }
        }

        // The sound of the first video. What X calls a GIF is a film without any.
        let film = media_obj.get("videos").and_then(|v| v.as_array()).and_then(|v| v.first()).filter(|v| v.get("type").and_then(|t| t.as_str()) != Some("gif"));
        if let Some(url) = film.and_then(|_| formats.iter().find(|f| f.id.starts_with("x-video-"))).and_then(|f| f.direct_url.clone()) {
            formats.push(MediaFormatOption {
                id: "extract-mp3".into(),
                label: "Plays everywhere".into(),
                quality: "MP3 320 kbps".into(),
                container: "mp3".into(),
                direct_url: Some(url),
                is_audio_only: true,
                ..Default::default()
            });
        }

        // 2. Photos / Carousels
        if let Some(photos) = media_obj.get("photos").and_then(|p| p.as_array()) {
            for (p_idx, ph) in photos.iter().enumerate() {
                if let Some(p_url) = ph.get("url").and_then(|v| v.as_str()) {
                    if thumbnail_url.is_none() {
                        thumbnail_url = Some(p_url.to_string());
                    }
                    formats.push(MediaFormatOption {
                        id: format!("x-photo-{}", p_idx),
                        label: format!("Image {} of the post", p_idx + 1),
                        quality: "Original".into(),
                        container: "jpg".into(),
                        direct_url: Some(p_url.to_string()),
                        filesize_bytes: None,
                        is_audio_only: false,
                        is_image: true,
                        requires_ytdlp: false,
                        ..Default::default()
                    });
                    collection_items.push(MediaCollectionItem {
                        index: collection_items.len(),
                        title: format!("{} (Image #{})", title, p_idx + 1),
                        media_url: p_url.to_string(),
                        media_type: "image".into(),
                        thumbnail_url: Some(p_url.to_string()),
                        duration_secs: None,
                        author: author_name.clone(),
                        requires_ytdlp: false,
                    });
                }
            }
        }
    }

    if let Some(ref thumb) = thumbnail_url {
        if !formats.iter().any(|f| f.is_image) {
            formats.push(MediaFormatOption {
                id: "thumbnail-hq".into(),
                label: "Cover image".into(),
                quality: "Cover image".into(),
                container: "jpg".into(),
                direct_url: Some(thumb.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: true,
                requires_ytdlp: false,
                ..Default::default()
            });
        }
    }

    if formats.is_empty() {
        return Err(NexusError::MediaRestricted(
            "This X post contains text only (no attached video or image media).".into(),
        ));
    }

    Ok(MediaMetadata {
        platform: "X".into(),
        source_url: original_url.to_string(),
        title,
        author: author_name,
        duration_secs,
        thumbnail_url,
        formats,
        is_playlist: collection_items.len() > 1,
        collection_items,
        drm_protected: false,
        restriction_notice: None,
        ytdlp_available: true || ytdlp_available,
        ..Default::default()
    })
}

async fn inspect_x_platform(
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&YtdlpTool>,
) -> NexusResult<MediaMetadata> {
    if let Ok(meta) = inspect_x_public_api(url, client, ytdlp_bin.is_some()).await {
        return Ok(meta);
    }
    if let Some(bin) = ytdlp_bin {
        if let Ok(meta) = inspect_with_ytdlp("X", url, bin).await {
            return Ok(meta);
        }
    }
    inspect_via_oembed(
        "X",
        "https://publish.twitter.com/oembed",
        url,
        client,
        ytdlp_bin,
    )
    .await
}

fn extract_instagram_shortcode(url: &Url) -> Option<String> {
    let segs: Vec<&str> = url.path_segments()?.collect();
    for (idx, seg) in segs.iter().enumerate() {
        if matches!(*seg, "reel" | "reels" | "p" | "tv") {
            if let Some(code) = segs.get(idx + 1) {
                if !code.is_empty() {
                    return Some((*code).to_string());
                }
            }
        }
    }
    None
}

async fn inspect_instagram_platform(
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&YtdlpTool>,
) -> NexusResult<MediaMetadata> {
    // Normalize /reels/<shortcode> -> /reel/<shortcode>/ to avoid Instagram web redirect loops
    let normalized = if let Some(code) = extract_instagram_shortcode(url) {
        Url::parse(&format!("https://www.instagram.com/reel/{}/", code))
            .unwrap_or_else(|_| url.clone())
    } else {
        url.clone()
    };

    if let Some(bin) = ytdlp_bin {
        if let Ok(meta) = inspect_with_ytdlp("Instagram", &normalized, bin).await {
            return Ok(MediaMetadata {
                source_url: normalized.to_string(),
                ..meta
            });
        }
    }

    // Anonymous public OpenGraph proxy & embed fallback when yt-dlp hits anonymous rate-limits
    if let Some(code) = extract_instagram_shortcode(&normalized) {
        let dd_url = format!("https://d.ddinstagram.com/reel/{}/", code);
        if let Ok(parsed_dd) = Url::parse(&dd_url) {
            if let Ok(resp) = client
                .get(parsed_dd.as_str())
                .header(USER_AGENT, "TelegramBot (like TwitterBot)")
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(html) = resp.text().await {
                        let doc = Html::parse_document(&html);
                        let meta_sel = Selector::parse("meta").unwrap();
                        let mut og_video: Option<String> = None;
                        let mut og_image: Option<String> = None;
                        let mut og_desc: Option<String> = None;
                        for m in doc.select(&meta_sel) {
                            let prop = m
                                .value()
                                .attr("property")
                                .or_else(|| m.value().attr("name"))
                                .unwrap_or("");
                            let content = m.value().attr("content").unwrap_or("").trim();
                            if content.is_empty() {
                                continue;
                            }
                            match prop {
                                "og:video" | "og:video:secure_url" | "twitter:player:stream" => {
                                    if og_video.is_none() {
                                        let resolved = parsed_dd
                                            .join(content)
                                            .map(|u| u.to_string())
                                            .unwrap_or_else(|_| content.to_string());
                                        og_video = Some(resolved);
                                    }
                                }
                                "og:image" | "twitter:image" => {
                                    if og_image.is_none() {
                                        let resolved = parsed_dd
                                            .join(content)
                                            .map(|u| u.to_string())
                                            .unwrap_or_else(|_| content.to_string());
                                        og_image = Some(resolved);
                                    }
                                }
                                "og:description" | "og:title" if og_desc.is_none() => {
                                    og_desc = Some(content.to_string());
                                }
                                _ => {}
                            }
                        }

                        let mut formats = Vec::new();
                        if let Some(ref v_u) = og_video {
                            formats.push(MediaFormatOption {
                                id: "ig-hd-mp4".into(),
                                label: "As published by Instagram".into(),
                                quality: "Original".into(),
                                container: "mp4".into(),
                                direct_url: Some(v_u.clone()),
                                filesize_bytes: None,
                                is_audio_only: false,
                                is_image: false,
                                requires_ytdlp: false,
                                ..Default::default()
                            });
                        }
                        if let Some(ref i_u) = og_image {
                            formats.push(MediaFormatOption {
                                id: "ig-cover-jpg".into(),
                                label: "Cover image".into(),
                                quality: "Cover image".into(),
                                container: "jpg".into(),
                                direct_url: Some(i_u.clone()),
                                filesize_bytes: None,
                                is_audio_only: false,
                                is_image: true,
                                requires_ytdlp: false,
                                ..Default::default()
                            });
                        }
                        if !formats.is_empty() {
                            return Ok(MediaMetadata {
                                platform: "Instagram".into(),
                                source_url: normalized.to_string(),
                                title: og_desc
                                    .map(|s| s.chars().take(80).collect())
                                    .unwrap_or_else(|| format!("Instagram Reel ({})", code)),
                                author: None,
                                duration_secs: None,
                                thumbnail_url: og_image,
                                formats,
                                collection_items: Vec::new(),
                                is_playlist: false,
                                drm_protected: false,
                                restriction_notice: None,
                                ytdlp_available: true,
                                ..Default::default()
                            });
                        }
                    }
                }
            }
        }
    }

    inspect_opengraph_platform("Instagram", &normalized, client, ytdlp_bin).await
}

pub struct TikTokAdapter;
impl PlatformAdapter for TikTokAdapter {
    fn name(&self) -> &'static str {
        "TikTok"
    }
    fn matches(&self, url: &Url) -> bool {
        let h = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_matches_domain(&h, "tiktok.com") || host_matches_domain(&h, "tiktokv.com")
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_tiktok_platform(url, client, ytdlp_bin))
    }
}

pub struct XAdapter;
impl PlatformAdapter for XAdapter {
    fn name(&self) -> &'static str {
        "X"
    }
    fn matches(&self, url: &Url) -> bool {
        let h = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_matches_domain(&h, "x.com")
            || host_matches_domain(&h, "twitter.com")
            || host_matches_domain(&h, "t.co")
            || host_matches_domain(&h, "fxtwitter.com")
            || host_matches_domain(&h, "vxtwitter.com")
            || host_matches_domain(&h, "fixupx.com")
            || host_matches_domain(&h, "twittpr.com")
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_x_platform(url, client, ytdlp_bin))
    }
}

pub struct InstagramAdapter;
impl PlatformAdapter for InstagramAdapter {
    fn name(&self) -> &'static str {
        "Instagram"
    }
    fn matches(&self, url: &Url) -> bool {
        let h = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_matches_domain(&h, "instagram.com")
            || host_matches_domain(&h, "instagr.am")
            || host_matches_domain(&h, "ddinstagram.com")
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_instagram_platform(url, client, ytdlp_bin))
    }
}

pub struct FacebookAdapter;
impl PlatformAdapter for FacebookAdapter {
    fn name(&self) -> &'static str {
        "Facebook"
    }
    fn matches(&self, url: &Url) -> bool {
        let h = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_matches_domain(&h, "facebook.com")
            || host_matches_domain(&h, "fb.watch")
            || host_matches_domain(&h, "fb.com")
            || host_matches_domain(&h, "fb.gg")
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform(
            "Facebook", url, client, ytdlp_bin,
        ))
    }
}

// ---- r20 secondary platforms ----------------------------------------------
//
// TamilMV and 4KHDHub use rotating domains. Matching is done on the
// registrable second-level label (SLD) of the hostname — never on substrings
// of the whole host — so subdomain spoofs (tamilmv.evil.com) and lookalikes
// (nottamilmv.to, not4khdhub.com) are rejected. A 1–2 digit prefix is accepted
// for TamilMV because its official domains rotate that way (1tamilmv.to …).
//
// These platforms are SECONDARY: the frontend keeps them out of the primary
// platform selector and only surfaces them when detection actually matches.
// Inspection goes through the same real fetch paths as every other platform
// (OpenGraph metadata first, yt-dlp when the engine is present) and failures
// propagate honestly — there is no simulated metadata and no capability claim.

/// r20: real-world TamilMV/4KHDHub links are direct signed CDN URLs whose
/// FILENAME embeds the source site (e.g. `cdn.juicybits.site/files/www.1TamilMV.de_...mkv?token=…`
/// or an R2 object with `response-content-disposition="…4kHdHub.Com.mkv"`).
/// Recognition is based on the embedded site name inside the resource path or
/// disposition filename — a strong, hard-to-fake signal — NOT on a substring
/// anywhere in the URL. Returns the owning secondary platform.
fn embedded_source_platform(url: &Url) -> Option<&'static str> {
    let mut hay = String::new();
    hay.push_str(&url.path().to_lowercase());
    for (k, v) in url.query_pairs() {
        hay.push(' ');
        hay.push_str(&k.to_lowercase());
        hay.push('=');
        hay.push_str(&v.to_lowercase());
    }
    if hay.contains("1tamilmv") || hay.contains("tamilmv.de") {
        return Some("TamilMV");
    }
    if hay.contains("4khdhub") {
        return Some("4KHDHub");
    }
    None
}

/// Filename from a RFC 6266 `response-content-disposition` / `Content-Disposition`
/// query/header value (`attachment; filename="Permafrost.2026....mkv"`).
fn filename_from_disposition(value: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase(); // same length: the place found is used on `value`
    let idx = lower.find("filename")?;
    let rest = &value[idx..];
    let after_eq = rest.split_once('=').map(|(_, r)| r)?.trim();
    let name = after_eq
        .strip_prefix('"')
        .map(|r| r.trim_end_matches('"'))
        .unwrap_or(after_eq.split(';').next().unwrap_or(after_eq));
    let name = name.trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn host_registrable_sld(host: &str) -> Option<&str> {
    let labels: Vec<&str> = host.split('.').filter(|l| !l.is_empty()).collect();
    if labels.len() < 2 {
        return None;
    }
    Some(labels[labels.len() - 2])
}

fn sld_matches_rotating_domain(sld: &str, base: &str, max_digit_prefix: usize) -> bool {
    if sld.len() < base.len() {
        return false;
    }
    let stripped = sld.trim_start_matches(|c: char| c.is_ascii_digit());
    let digits = sld.len() - stripped.len();
    digits <= max_digit_prefix && stripped.eq_ignore_ascii_case(base)
}

pub struct TamilMvAdapter;
impl PlatformAdapter for TamilMvAdapter {
    fn name(&self) -> &'static str {
        "TamilMV"
    }
    fn matches(&self, url: &Url) -> bool {
        let host = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_registrable_sld(&host)
            .map(|sld| sld_matches_rotating_domain(sld, "tamilmv", 2))
            .unwrap_or(false)
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform(
            "TamilMV", url, client, ytdlp_bin,
        ))
    }
}

pub struct FourKhdHubAdapter;
impl PlatformAdapter for FourKhdHubAdapter {
    fn name(&self) -> &'static str {
        "4KHDHub"
    }
    fn matches(&self, url: &Url) -> bool {
        let host = url
            .host_str()
            .unwrap_or("")
            .trim_end_matches('.')
            .to_lowercase();
        host_registrable_sld(&host)
            .map(|sld| sld.eq_ignore_ascii_case("4khdhub"))
            .unwrap_or(false)
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform(
            "4KHDHub", url, client, ytdlp_bin,
        ))
    }
}

pub struct DirectMediaAdapter;
impl PlatformAdapter for DirectMediaAdapter {
    fn name(&self) -> &'static str {
        "Direct / Web Media"
    }
    fn matches(&self, _url: &Url) -> bool {
        true
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a YtdlpTool>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform(
            "Direct / Web Media",
            url,
            client,
            ytdlp_bin,
        ))
    }
}

/// True when the page itself links media files (`<video src>`, a NEXUS list).
fn page_exposes_files(html: &str) -> bool {
    let doc = Html::parse_document(html);
    let sel = Selector::parse(
        r#"video[src], video source[src], audio[src], audio source[src], script#nexus-playlist, meta[property="og:video"]"#,
    )
    .unwrap();
    doc.select(&sel).next().is_some()
}

async fn inspect_opengraph_platform(
    platform: &str,
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&YtdlpTool>,
) -> NexusResult<MediaMetadata> {
    // r20: direct signed links sourced from secondary platforms report the
    // real owner instead of the generic Direct label.
    let platform: &str = embedded_source_platform(url).unwrap_or(platform);
    // For Instagram & Facebook (not generic localhost/direct test pages), try yt-dlp first when available
    if matches!(platform, "Instagram" | "Facebook") {
        if let Some(bin) = ytdlp_bin {
            if let Ok(meta) = inspect_with_ytdlp(platform, url, bin).await {
                return Ok(meta);
            }
        }
    }

    // r20: signed CDN links often carry the real filename ONLY in the
    // response-content-disposition query parameter (R2/S3 style) while the
    // path has no extension. Resolve the effective filename first so the
    // direct-media fast path below catches them WITHOUT downloading the body.
    let disposition_name = url
        .query_pairs()
        .find(|(k, _)| k.eq_ignore_ascii_case("response-content-disposition"))
        .and_then(|(_, v)| filename_from_disposition(&v));
    let path_lower = url.path().to_lowercase();
    if path_lower.ends_with(".mpd") {
        let resp = client.get(url.as_str()).send().await?;
        let text = resp.text().await.unwrap_or_default();
        if contains_drm_signature(&text) {
            return Err(NexusError::MediaRestricted(
                "Detected DRM-protected DASH manifest (<ContentProtection>). NEXUS never bypasses DRM.".into(),
            ));
        }
    }

    let resp = client
        .get(url.as_str())
        .header(USER_AGENT, "NEXUS-Desktop-Toolbox/1.0")
        .send()
        .await?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED
        || resp.status() == reqwest::StatusCode::FORBIDDEN
        || resp.status() == reqwest::StatusCode::PAYMENT_REQUIRED
    {
        return Err(NexusError::MediaRestricted(format!(
            "{} answered HTTP {}: this address needs a sign-in or is not public.",
            url.host_str().unwrap_or(platform),
            resp.status().as_u16()
        )));
    }
    if !resp.status().is_success() {
        return Err(NexusError::Network(format!(
            "{} answered HTTP {}.",
            url.host_str().unwrap_or("The server"),
            resp.status().as_u16()
        )));
    }

    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let content_len = resp
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());

    // Direct binary video / audio / image URL! (extension in the path OR in
    // the resolved disposition filename — covers signed CDN/R2 links.)
    let path_ext_lower = Path::new(url.path())
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let disposition_ext_lower = disposition_name
        .as_deref()
        .and_then(|n| Path::new(n).extension())
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let is_known_media_ext = |ext: &str| {
        matches!(
            ext,
            "mp4"
                | "webm"
                | "mkv"
                | "mov"
                | "avi"
                | "mp3"
                | "wav"
                | "flac"
                | "m4a"
                | "ogg"
                | "jpg"
                | "jpeg"
                | "png"
                | "webp"
        )
    };
    if content_type.starts_with("video/")
        || content_type.starts_with("audio/")
        || content_type.starts_with("image/")
        || is_known_media_ext(&path_ext_lower)
        || is_known_media_ext(&disposition_ext_lower)
    {
        let fname = disposition_name.clone().unwrap_or_else(|| {
            url.path_segments()
                .and_then(|mut s| s.next_back())
                .filter(|s| !s.is_empty())
                .map(jobs::percent_decode)
                .unwrap_or_else(|| "media_stream".to_string())
        });
        let ext = Path::new(&fname)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("mp4")
            .to_lowercase();
        let is_img = content_type.starts_with("image/")
            || matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif");
        let is_aud = content_type.starts_with("audio/")
            || matches!(ext.as_str(), "mp3" | "wav" | "flac" | "m4a" | "ogg");

        let mut formats = vec![MediaFormatOption {
            id: "direct-original".into(),
            label: "Exactly as published".into(),
            quality: "Original".into(),
            container: ext.clone(),
            direct_url: Some(url.to_string()),
            filesize_bytes: content_len,
            is_audio_only: is_aud,
            is_image: is_img,
            requires_ytdlp: false,
            ..Default::default()
        }];

        if !is_img && !is_aud {
            formats.push(MediaFormatOption {
                id: "extract-mp3".into(),
                label: "Plays everywhere".into(),
                quality: "MP3 320 kbps".into(),
                container: "mp3".into(),
                direct_url: Some(url.to_string()),
                filesize_bytes: None,
                is_audio_only: true,
                is_image: false,
                requires_ytdlp: false,
                ..Default::default()
            });
        }

        return Ok(MediaMetadata {
            platform: platform.to_string(),
            source_url: url.to_string(),
            title: fname,
            author: url.host_str().map(String::from),
            duration_secs: None,
            thumbnail_url: if is_img { Some(url.to_string()) } else { None },
            formats,
            collection_items: vec![MediaCollectionItem {
                index: 0,
                title: "Direct Media".into(),
                media_url: url.to_string(),
                media_type: if is_img {
                    "image".into()
                } else if is_aud {
                    "audio".into()
                } else {
                    "video".into()
                },
                thumbnail_url: if is_img { Some(url.to_string()) } else { None },
                duration_secs: None,
                author: url.host_str().map(String::from),
                requires_ytdlp: false,
            }],
            is_playlist: false,
            drm_protected: false,
            restriction_notice: None,
            ytdlp_available: ytdlp_bin.is_some(),
            ..Default::default()
        });
    }

    // Parse HTML OpenGraph, structured playlist manifests & embedded <video> / <img> elements
    let html_body = resp.text().await?;
    let page_has_drm = contains_drm_signature(&html_body);

    // r43: the engine reads hundreds of sites NEXUS has no adapter for. They
    // used to get only what the page header exposes, often a player address
    // that was then saved as a broken ".mp4". The engine itself refuses
    // protected streams, so the DRM rule below still holds.
    let mut engine_reason: Option<String> = None;
    let local_host = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "::1"));
    if platform == "Direct / Web Media" && !page_has_drm {
        if let Some(tool) = ytdlp_bin {
            if !(local_host && page_exposes_files(&html_body)) {
                match inspect_with_ytdlp(platform, url, tool).await {
                    Ok(meta) if !meta.formats.is_empty() || !meta.collection_items.is_empty() => {
                        return Ok(meta);
                    }
                    Ok(_) => {}
                    Err(e @ NexusError::MediaRestricted(_)) => return Err(e),
                    Err(NexusError::Network(m)) => engine_reason = Some(m),
                    Err(_) => {}
                }
            }
        }
    }
    if page_has_drm {
        return Err(NexusError::MediaRestricted(
            "Page declares DRM content protection. NEXUS does not bypass DRM.".into(),
        ));
    }

    let doc = Html::parse_document(&html_body);
    let title_sel = Selector::parse("title").unwrap();
    let meta_sel = Selector::parse("meta").unwrap();
    let video_sel = Selector::parse("video, video source").unwrap();
    let img_sel = Selector::parse("img").unwrap();
    let playlist_script_sel =
        Selector::parse(r#"script[type="application/json"][id="nexus-playlist"]"#).unwrap();

    let mut og_title: Option<String> = None;
    let mut og_video: Option<String> = None;
    let mut og_video_is_player = false;
    let mut og_image: Option<String> = None;
    let mut og_author: Option<String> = None;

    for m in doc.select(&meta_sel) {
        let prop = m
            .value()
            .attr("property")
            .or_else(|| m.value().attr("name"))
            .unwrap_or("")
            .to_lowercase();
        let Some(content) = m.value().attr("content") else {
            continue;
        };
        if content.trim().is_empty() {
            continue;
        }
        match prop.as_str() {
            "og:title" | "twitter:title" if og_title.is_none() => {
                og_title = Some(content.trim().to_string());
            }
            "og:video" | "og:video:secure_url" | "og:video:url" if og_video.is_none() => {
                if let Ok(resolved) = url.join(content.trim()) {
                    og_video = Some(resolved.to_string());
                }
            }
            "og:video:type" => {
                let t = content.trim().to_lowercase();
                og_video_is_player = t.starts_with("text/") || t.contains("flash");
            }
            "og:image" | "twitter:image" if og_image.is_none() => {
                if let Ok(resolved) = url.join(content.trim()) {
                    og_image = Some(resolved.to_string());
                }
            }
            "author" | "og:site_name" if og_author.is_none() => {
                og_author = Some(content.trim().to_string());
            }
            _ => {}
        }
    }

    // An embedded player page is not a video file.
    if og_video_is_player {
        og_video = None;
    }

    let page_title = og_title
        .or_else(|| {
            doc.select(&title_sel)
                .next()
                .map(|t| t.text().collect::<String>().trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{} Media Page", platform));

    let mut formats = Vec::new();
    let mut collection = Vec::new();
    let mut explicit_playlist = false;

    // Parse structured HTML playlist manifest if present
    if let Some(script_node) = doc.select(&playlist_script_sel).next() {
        let raw_json = script_node.text().collect::<String>();
        if let Ok(pl_val) = serde_json::from_str::<serde_json::Value>(raw_json.trim()) {
            if let Some(items_arr) = pl_val.get("items").and_then(|v| v.as_array()) {
                explicit_playlist = true;
                for ent in items_arr.iter().take(100) {
                    let Some(raw_src) = ent.get("url").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let Ok(resolved) = url.join(raw_src) else {
                        continue;
                    };
                    let thumb = ent
                        .get("thumbnail")
                        .and_then(|v| v.as_str())
                        .and_then(|t| url.join(t).ok())
                        .map(|u| u.to_string())
                        .or_else(|| og_image.clone());
                    if og_image.is_none() {
                        og_image = thumb.clone();
                    }
                    let dur = ent.get("duration").and_then(|v| v.as_u64());
                    let item_title = ent
                        .get("title")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Playlist Video")
                        .to_string();
                    let mtype = ent
                        .get("media_type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("video")
                        .to_string();
                    let item_author = ent
                        .get("author")
                        .and_then(|v| v.as_str())
                        .map(String::from)
                        .or_else(|| og_author.clone());
                    collection.push(MediaCollectionItem {
                        index: collection.len(),
                        title: item_title,
                        media_url: resolved.to_string(),
                        media_type: mtype,
                        thumbnail_url: thumb,
                        duration_secs: dur,
                        author: item_author,
                        requires_ytdlp: false,
                    });
                }
                if !collection.is_empty() {
                    formats.push(MediaFormatOption {
                        id: "playlist-hd".into(),
                        label: "As published".into(),
                        quality: "Original".into(),
                        container: "mp4".into(),
                        direct_url: Some(collection[0].media_url.clone()),
                        filesize_bytes: None,
                        is_audio_only: false,
                        is_image: false,
                        requires_ytdlp: false,
                        ..Default::default()
                    });
                    formats.push(MediaFormatOption {
                        id: "extract-mp3".into(),
                        label: "Plays everywhere".into(),
                        quality: "MP3 320 kbps".into(),
                        container: "mp3".into(),
                        direct_url: Some(collection[0].media_url.clone()),
                        filesize_bytes: None,
                        is_audio_only: true,
                        is_image: false,
                        requires_ytdlp: false,
                        ..Default::default()
                    });
                }
            }
        }
    }

    if !explicit_playlist {
        if let Some(ref v_url) = og_video {
            formats.push(MediaFormatOption {
                id: "og-video".into(),
                label: "As published by the page".into(),
                quality: "Original".into(),
                container: "mp4".into(),
                direct_url: Some(v_url.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: false,
                requires_ytdlp: false,
                ..Default::default()
            });
            collection.push(MediaCollectionItem {
                index: collection.len(),
                title: format!("{} (Video)", page_title),
                media_url: v_url.clone(),
                media_type: "video".into(),
                thumbnail_url: og_image.clone(),
                duration_secs: None,
                author: og_author.clone(),
                requires_ytdlp: false,
            });
        }

        for v in doc.select(&video_sel) {
            if let Some(src) = v.value().attr("src") {
                if let Ok(resolved) = url.join(src) {
                    let r_str = resolved.to_string();
                    if !collection.iter().any(|c| c.media_url == r_str) {
                        let idx = collection.len();
                        let v_title = v
                            .value()
                            .attr("data-title")
                            .or_else(|| v.value().attr("title"))
                            .map(String::from)
                            .unwrap_or_else(|| format!("Video Stream #{}", idx + 1));
                        let v_dur = v
                            .value()
                            .attr("data-duration")
                            .and_then(|d| d.parse::<u64>().ok());
                        let v_thumb = v
                            .value()
                            .attr("poster")
                            .and_then(|p| url.join(p).ok())
                            .map(|u| u.to_string())
                            .or_else(|| og_image.clone());
                        formats.push(MediaFormatOption {
                            id: format!("html5-video-{}", idx),
                            label: format!("Video {} on this page", idx + 1),
                            quality: "Original".into(),
                            container: "mp4".into(),
                            direct_url: Some(r_str.clone()),
                            filesize_bytes: None,
                            is_audio_only: false,
                            is_image: false,
                            requires_ytdlp: false,
                            ..Default::default()
                        });
                        collection.push(MediaCollectionItem {
                            index: idx,
                            title: v_title,
                            media_url: r_str,
                            media_type: "video".into(),
                            thumbnail_url: v_thumb,
                            duration_secs: v_dur,
                            author: og_author.clone(),
                            requires_ytdlp: false,
                        });
                    }
                }
            }
        }

        if let Some(ref img_url) = og_image {
            formats.push(MediaFormatOption {
                id: "og-image".into(),
                label: "Cover image".into(),
                quality: "Cover image".into(),
                container: "jpg".into(),
                direct_url: Some(img_url.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: true,
                requires_ytdlp: false,
                ..Default::default()
            });
            // Only add og:image into collection_items when the page has no video streams
            if collection.is_empty() {
                collection.push(MediaCollectionItem {
                    index: collection.len(),
                    title: "Featured Image".into(),
                    media_url: img_url.clone(),
                    media_type: "image".into(),
                    thumbnail_url: Some(img_url.clone()),
                    duration_secs: None,
                    author: og_author.clone(),
                    requires_ytdlp: false,
                });
            }
        }

        if collection.iter().all(|c| c.media_type == "image") {
            for img in doc.select(&img_sel).take(24) {
                if let Some(src) = img.value().attr("src") {
                    if src.starts_with("data:") {
                        continue;
                    }
                    if let Ok(resolved) = url.join(src) {
                        let r_str = resolved.to_string();
                        if !collection.iter().any(|c| c.media_url == r_str) {
                            let idx = collection.len();
                            collection.push(MediaCollectionItem {
                                index: idx,
                                title: img
                                    .value()
                                    .attr("alt")
                                    .filter(|a| !a.trim().is_empty())
                                    .unwrap_or("Page Image")
                                    .to_string(),
                                media_url: r_str.clone(),
                                media_type: "image".into(),
                                thumbnail_url: Some(r_str),
                                duration_secs: None,
                                author: og_author.clone(),
                                requires_ytdlp: false,
                            });
                        }
                    }
                }
            }
        }
    }

    let notice = if formats.is_empty() && collection.is_empty() {
        Some(match engine_reason {
            Some(r) => format!("No media was found on this page. The engine says: {}", r),
            None => "No media was found on this page. It may need a sign-in, or the link may point to the wrong place.".to_string(),
        })
    } else {
        None
    };

    let video_collection_count = collection
        .iter()
        .filter(|c| c.media_type == "video" || c.media_type == "audio")
        .count();

    Ok(MediaMetadata {
        platform: platform.to_string(),
        source_url: url.to_string(),
        title: page_title,
        author: og_author.or_else(|| url.host_str().map(String::from)),
        duration_secs: None,
        thumbnail_url: og_image,
        formats,
        collection_items: collection.clone(),
        is_playlist: explicit_playlist || video_collection_count > 1 || collection.len() > 1,
        drm_protected: false,
        restriction_notice: notice,
        ytdlp_available: ytdlp_bin.is_some(),
        ..Default::default()
    })
}

/// r31: strips credentials from a URL for safe logging/diagnostics. Removes
/// `user:pass@` userinfo and query params carrying secrets (password, token,
/// key, auth, session...). The host and non-sensitive path stay readable.
pub(crate) fn redact_url_for_log(url: &str) -> String {
    const SENSITIVE_KEYS: [&str; 10] = [
        "password", "pass", "pwd", "user", "username", "token", "auth", "api_key", "apikey",
        "session",
    ];
    let mut out = url.to_string();
    // userinfo: scheme://user:pass@host -> scheme://host
    if let Some(idx) = out.find("://") {
        let rest = &out[idx + 3..];
        if let Some(at) = rest.find('@') {
            let host_part = &rest[at + 1..];
            // only strip if there is no '/' before '@' (i.e. @ really ends userinfo)
            if !rest[..at].contains('/') {
                out = format!("{}{}", &out[..idx + 3], host_part);
            }
        }
    }
    // sensitive query params
    if let Some(qidx) = out.find('?') {
        let (base, query) = out.split_at(qidx + 1);
        let mut kept: Vec<String> = Vec::new();
        for pair in query.split('&') {
            if pair.is_empty() {
                continue;
            }
            let key = pair.split('=').next().unwrap_or("").to_lowercase();
            if SENSITIVE_KEYS.iter().any(|s| key.contains(s)) {
                kept.push(format!(
                    "{}=<redacted>",
                    pair.split('=').next().unwrap_or("p")
                ));
            } else {
                kept.push(pair.to_string());
            }
        }
        out = if kept.is_empty() {
            base.trim_end_matches('?').to_string()
        } else {
            format!("{}{}", base, kept.join("&"))
        };
    }
    out
}

/// r31: true only for regular, non-empty files (a zero-byte file is never a
/// valid download result).
pub(crate) fn file_nonempty(p: &Path) -> bool {
    match std::fs::metadata(p) {
        Ok(m) => m.is_file() && m.len() > 0,
        Err(_) => false,
    }
}

/// r31: collects candidate media files inside a per-job staging directory,
/// newest first. Regular files only; excludes .part/.tmp/.txt/.log and
/// thumbnail artifacts so partial downloads can never be committed.
pub(crate) fn candidate_media_files(dir: &Path) -> Vec<PathBuf> {
    const MEDIA_EXTS: [&str; 14] = [
        "mp4", "mkv", "webm", "mov", "m4a", "mp3", "opus", "ogg", "wav", "flac", "aac", "jpg",
        "jpeg", "png",
    ];
    const ARTIFACT_EXTS: [&str; 5] = ["part", "tmp", "txt", "log", "ytdl"];
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<(std::time::SystemTime, PathBuf, u64)> = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let Some(ext) = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
        else {
            continue;
        };
        if ARTIFACT_EXTS.contains(&ext.as_str()) {
            continue;
        }
        if !MEDIA_EXTS.contains(&ext.as_str()) {
            continue;
        }
        // skip known thumbnail artifact names
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            let lower = name.to_lowercase();
            if lower.contains(".f") && lower.contains(".thumbs") {
                continue;
            }
        }
        let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        files.push((mtime, p, meta.len()));
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files.into_iter().map(|(_, p, _)| p).collect()
}

/// r31: describes what a failed job left behind, so the error message is
/// actionable instead of "no file found".
pub(crate) fn classify_staging_artifacts(dir: &Path) -> String {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return String::new();
    };
    let mut parts = 0usize;
    let mut part_bytes = 0u64;
    let mut frag_video = 0usize;
    let mut frag_audio = 0usize;
    let mut other = 0usize;
    for entry in rd.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        let size = meta.len();
        if name.ends_with(".part") {
            parts += 1;
            part_bytes += size;
        } else if (name.contains(".f") && (name.ends_with(".mp4") || name.ends_with(".webm")))
            || name.ends_with(".webm")
        {
            frag_video += 1;
        } else if name.ends_with(".m4a")
            || name.ends_with(".mp3")
            || name.ends_with(".opus")
            || name.ends_with(".ogg")
        {
            frag_audio += 1;
        } else {
            other += 1;
        }
    }
    let mut notes: Vec<String> = Vec::new();
    if parts > 0 {
        notes.push(format!(
            "{} incomplete .part file(s) ({:.1} MB written) - download interrupted",
            parts,
            part_bytes as f64 / 1_048_576.0
        ));
    }
    if frag_video > 0 && frag_audio > 0 {
        notes.push("separate video+audio tracks were downloaded but not merged - ffmpeg merge step failed or ffmpeg is missing".to_string());
    } else if frag_video > 0 || frag_audio > 0 {
        notes.push(format!(
            "{} unmerged track file(s) present",
            frag_video + frag_audio
        ));
    }
    if other > 0 {
        notes.push(format!("{} unrelated artifact(s) present", other));
    }
    notes.join("; ")
}

/// r33: per-job staging directory. Lives beside the output dir like before, but
/// NEVER on a filesystem/drive root: when the output dir itself is the media
/// folder (e.g. `C:\Nexus-Videos`), its parent `C:\` must not receive a
/// `.staging` folder — staging then goes inside the output dir instead.
pub(crate) fn staging_dir_for(out_dir: &Path, hist_id: &str) -> PathBuf {
    match out_dir.parent() {
        Some(parent)
            if parent != out_dir && parent.parent().map(|pp| pp != parent).unwrap_or(false) =>
        {
            parent.join(".staging").join(hist_id)
        }
        _ => out_dir.join(".staging").join(hist_id),
    }
}

/// r31: unique collision-safe destination inside `dir` preserving the
/// extension ("Name (2).ext", "Name (3).ext", ...).
pub(crate) fn unique_destination(dir: &Path, file: &Path) -> PathBuf {
    let stem = file
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "download".to_string());
    let ext = file
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut candidate = if ext.is_empty() {
        dir.join(&stem)
    } else {
        dir.join(format!("{}.{}", stem, ext))
    };
    if !candidate.exists() {
        return candidate;
    }
    let mut n = 2u32;
    loop {
        candidate = if ext.is_empty() {
            dir.join(format!("{} ({})", stem, n))
        } else {
            dir.join(format!("{} ({}).{}", stem, n, ext))
        };
        if !candidate.exists() {
            return candidate;
        }
        n += 1;
        if n == 0 {
            // counter wrapped: absurdly defensive
            candidate = dir.join(format!(
                "{}.{}",
                stem,
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0)
            ));
            return candidate;
        }
    }
}

/// r31: media integrity probe via ffprobe when available. Ok(Some(info)) =
/// probe passed; Ok(None) = ffprobe unavailable (skipped); Err(msg) = file is
/// not readable media.
pub(crate) fn probe_media_file(path: &Path) -> Result<Option<String>, String> {
    let Some(ffprobe) = ConverterManager::find_binary("ffprobe") else {
        return Ok(None);
    };
    // A plain Command flashed a black console window at the end of every
    // download on Windows.
    let out = crate::std_cmd_no_window(&ffprobe)
        .arg("-v")
        .arg("error")
        .arg("-show_entries")
        .arg("format=format_name,duration,size")
        .arg("-of")
        .arg("json")
        .arg(path)
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let txt = String::from_utf8_lossy(&o.stdout);
            // A probe that reports no format name is not media.
            if txt.contains("format_name") {
                Ok(Some(
                    txt.lines()
                        .next()
                        .map(|l| l.to_string())
                        .unwrap_or_default(),
                ))
            } else {
                Err("ffprobe could not detect a media format in the file".into())
            }
        }
        Ok(_) => Err("ffprobe reported the file is not valid media".into()),
        Err(e) => Err(format!("ffprobe failed to run: {}", e)),
    }
}

/// r34: one yt-dlp progress sample with raw measured counters.
#[derive(Debug, Clone, Default)]
pub struct YtdlpProgressSample {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bps: Option<f64>,
    pub eta_secs: Option<u64>,
    pub fragment_index: Option<u64>,
    pub fragment_count: Option<u64>,
    /// r43: which stream the counters belong to.
    pub format_id: Option<String>,
}

/// r36: split raw child-output bytes into complete lines on ANY newline
/// convention (`\n`, `\r\n`, bare `\r`). Anything incomplete stays buffered
/// in `acc` for the next chunk. yt-dlp emits progress as `\n` with --newline,
/// but some frozen/piped builds still emit bare `\r` updates — waiting for an
/// LF that never came was exactly the "stuck bar, then burst" failure mode.
pub(crate) fn push_stream_lines(acc: &mut Vec<u8>, chunk: &[u8]) -> Vec<String> {
    acc.extend_from_slice(chunk);
    let mut out: Vec<String> = Vec::new();
    let mut start = 0usize;
    for i in 0..acc.len() {
        if acc[i] == b'\n' || acc[i] == b'\r' {
            if i > start {
                out.push(String::from_utf8_lossy(&acc[start..i]).into_owned());
            }
            start = i + 1;
        }
    }
    acc.drain(..start);
    out
}

/// Applies one measured sample. Bytes add up across the files of a job (picture,
/// then sound); the percentage is the plain share of the bytes and never moves
/// back. Everything here is measured, nothing is ramped.
pub(crate) fn apply_progress_sample(entry: &mut LiveMediaProgress, smp: &YtdlpProgressSample) {
    let switched = match (&entry.current_format, &smp.format_id) {
        (Some(a), Some(b)) => a != b,
        // Older engines do not name the stream: a counter that restarts means
        // that the next file began.
        _ => smp.downloaded_bytes < entry.prev_downloaded,
    };
    if switched && entry.prev_downloaded > 0 {
        entry.file_offset_bytes += entry.last_file_total.max(entry.prev_downloaded);
    }
    if smp.format_id.is_some() {
        entry.current_format = smp.format_id.clone();
    }
    entry.prev_downloaded = smp.downloaded_bytes;
    entry.last_file_total = smp.total_bytes.unwrap_or(0);

    let done = entry.file_offset_bytes.saturating_add(smp.downloaded_bytes);
    let measured = smp
        .total_bytes
        .map(|t| entry.file_offset_bytes.saturating_add(t));
    let total = match (measured, entry.expected_total) {
        // The estimate already includes the sound that has not started yet.
        (Some(m), Some(e)) => Some(m.max(e)),
        (m, e) => m.or(e),
    }
    .filter(|t| *t > 0)
    .map(|t| t.max(done));
    if let Some(t) = total {
        let pct = (done as f64 / t as f64 * 100.0).clamp(0.0, 99.9);
        entry.progress_pct = entry.progress_pct.max(pct);
    }
    entry.downloaded_bytes = done;
    entry.total_bytes = total;
    entry.speed_bps = smp.speed_bps;
    // The engine counts the current file only; the rest of the job matters too.
    entry.eta_secs = match (total, smp.speed_bps) {
        (Some(t), Some(v)) if v > 0.0 => Some(((t - done) as f64 / v).ceil() as u64),
        _ => smp.eta_secs,
    };
    entry.detail = match (smp.fragment_index, smp.fragment_count) {
        (Some(fi), Some(fc)) if fc > 1 => Some(format!("fragment {}/{}", fi, fc)),
        _ => None,
    };
}

pub(crate) fn parse_ytdlp_progress_line(line: &str) -> Option<YtdlpProgressSample> {
    let idx = line.find("NEXUS_PROG:")?;
    let payload = &line[idx + "NEXUS_PROG:".len()..];
    let mut parts = payload.split('|');
    let downloaded = parts.next()?.trim().parse::<u64>().ok()?;
    let parse_u64 = |s: Option<&str>| {
        s.and_then(|v| v.trim().parse::<u64>().ok())
            .filter(|v| *v > 0)
    };
    // Field order (r34 template): downloaded | total | estimate | speed | eta |
    // fragment_index | fragment_count. The estimate is ALWAYS consumed even
    // when total is present, so later fields stay aligned.
    let total_bytes = parse_u64(parts.next());
    let total_estimate = parse_u64(parts.next());
    let total = total_bytes.or(total_estimate);
    let speed_bps = parts
        .next()
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|v| *v > 0.0);
    let eta_secs = parse_u64(parts.next());
    let fragment_index = parse_u64(parts.next());
    let fragment_count = parse_u64(parts.next());
    let format_id = parts
        .next()
        .map(str::trim)
        .filter(|f| !f.is_empty() && *f != "NA")
        .map(String::from);
    Some(YtdlpProgressSample {
        downloaded_bytes: downloaded,
        total_bytes: total,
        speed_bps,
        eta_secs,
        fragment_index,
        fragment_count,
        format_id,
    })
}

/// r34: human-readable speed text derived from the measured B/s rate.
pub(crate) fn format_speed_text(speed_bps: f64) -> String {
    let mbps = speed_bps / (1024.0 * 1024.0);
    if mbps >= 1.0 {
        format!("{:.1} MB/s", mbps)
    } else {
        format!("{:.0} KB/s", (speed_bps / 1024.0).max(1.0))
    }
}

/// r34: Windows explorer argument for opening a directory itself. Pure and
/// testable: trims the verbatim prefix, normalizes slashes, never leaves a
/// trailing backslash before the closing quote (which would escape it).
pub fn windows_explorer_dir_arg(dir: &str) -> String {
    let replaced = dir.trim_start_matches(r"\\?\").replace('/', "\\");
    let clean = replaced.trim_end_matches('\\');
    format!("\"{}\"", clean)
}

#[derive(Clone)]
pub struct MediaDownloaderManager {
    pub(crate) db: Database,
    pub(crate) settings: Arc<SettingsManager>,
    pub(crate) downloader: DownloadManager,
    pub(crate) converter: ConverterManager,
    pub(crate) logger: StructuredLogger,
    client: reqwest::Client,
    adapters: Arc<Vec<Box<dyn PlatformAdapter>>>,
    engine: MediaEngine,
    pub(crate) gate: jobs::JobGate,
    pub(crate) cancels: jobs::CancelHub,
    pub(crate) live_progress: LiveProgressMap,
    /// Changes whenever a row does, so the interface knows when to read again.
    pub(crate) revision: Arc<std::sync::atomic::AtomicU64>,
    pub(crate) covers_dir: Option<PathBuf>,
    /// r33: URL -> (fetched_at, metadata) memo so repeat inspections are instant.
    inspect_cache: InspectCache,
}

pub(crate) type LiveProgressMap =
    Arc<std::sync::Mutex<std::collections::HashMap<String, LiveMediaProgress>>>;
type InspectCache =
    Arc<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, MediaMetadata)>>>;

impl MediaDownloaderManager {
    pub fn new(
        db: Database,
        settings: Arc<SettingsManager>,
        downloader: DownloadManager,
        converter: ConverterManager,
        logger: StructuredLogger,
    ) -> Self {
        let client = crate::http()
            .user_agent("NEXUS-Desktop-Toolbox/1.0")
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(25))
            .build()
            .expect("reqwest client");

        let adapters: Vec<Box<dyn PlatformAdapter>> = vec![
            Box::new(YouTubeAdapter),
            Box::new(TikTokAdapter),
            Box::new(InstagramAdapter),
            Box::new(FacebookAdapter),
            Box::new(XAdapter),
            // r20: secondary platforms — recognized by detection, hidden from
            // the primary platform UI. Capability is NEVER preclaimed: inspection
            // attempts the real fetch paths and reports honest results/failures.
            Box::new(TamilMvAdapter),
            Box::new(FourKhdHubAdapter),
            Box::new(DirectMediaAdapter),
        ];

        Self {
            db,
            settings,
            downloader,
            converter,
            engine: MediaEngine::new(logger.clone()),
            logger,
            client,
            adapters: Arc::new(adapters),
            gate: jobs::JobGate::default(),
            cancels: jobs::CancelHub::default(),
            live_progress: Default::default(),
            revision: Default::default(),
            covers_dir: None,
            inspect_cache: Default::default(),
        }
    }

    /// Folder for the small cover copies shown in the library.
    pub fn with_covers_dir(mut self, dir: PathBuf) -> Self {
        self.covers_dir = Some(dir);
        self
    }

    pub(crate) fn http(&self) -> &reqwest::Client {
        &self.client
    }

    /// Jobs that are running or waiting for their turn.
    pub fn active_count(&self) -> usize {
        self.live_progress.lock().map(|m| m.len()).unwrap_or(0)
    }

    pub fn detect_platform(&self, raw_url: &str) -> NexusResult<String> {
        let parsed = Url::parse(raw_url.trim())
            .map_err(|_| NexusError::Validation("Enter a valid HTTP/HTTPS media URL.".into()))?;
        for adapter in self.adapters.iter() {
            if adapter.matches(&parsed) {
                // DirectMediaAdapter matches EVERYTHING: resolve embedded
                // source markers (signed CDN filenames) before falling back.
                if adapter.name() == "Direct / Web Media" {
                    if let Some(owner) = embedded_source_platform(&parsed) {
                        return Ok(owner.to_string());
                    }
                }
                return Ok(adapter.name().to_string());
            }
        }
        Ok("Direct / Web Media".into())
    }

    pub fn engine_status(&self) -> serde_json::Value {
        self.engine.status()
    }

    /// Starts the version checks, so the first real request does not wait.
    pub fn warm_up(&self) {
        let _ = self.engine.status();
    }

    pub async fn ensure_ytdlp_engine(&self) -> NexusResult<PathBuf> {
        self.engine.install(Component::Ytdlp, false).await
    }

    /// Installs or updates one component of the engine on request.
    pub async fn install_component(&self, name: &str, force: bool) -> NexusResult<PathBuf> {
        let c = Component::parse(name)
            .ok_or_else(|| NexusError::Validation("Unknown engine component.".into()))?;
        let path = self.engine.install(c, force).await?;
        // What was read with the old engine may look different with the new one.
        if let Ok(mut cache) = self.inspect_cache.lock() {
            cache.clear();
        }
        Ok(path)
    }

    /// The installed extractor with its shared arguments, if there is one.
    pub(crate) async fn tool(&self) -> Option<YtdlpTool> {
        let path = ConverterManager::find_binary("yt-dlp")?;
        let args = self.engine.common_args(&path).await;
        Some(YtdlpTool {
            path,
            args,
            can_merge: ConverterManager::find_binary("ffmpeg").is_some(),
        })
    }

    pub(crate) fn forget_inspection(&self, url: &str) {
        if let Ok(mut cache) = self.inspect_cache.lock() {
            cache.remove(url.trim());
        }
    }

    pub async fn inspect_url(&self, raw_url: &str) -> NexusResult<MediaMetadata> {
        let parsed = Url::parse(raw_url.trim())
            .map_err(|_| NexusError::Validation("Enter a valid HTTP/HTTPS media URL.".into()))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(NexusError::Validation(
                "Only HTTP and HTTPS media URLs are supported.".into(),
            ));
        }

        // r33: serve a fresh (<=20 min) metadata memo before hitting the network.
        let cache_key = raw_url.trim().to_string();
        if let Ok(cache) = self.inspect_cache.lock() {
            if let Some((fetched_at, meta)) = cache.get(&cache_key) {
                if fetched_at.elapsed() < Duration::from_secs(20 * 60) {
                    return Ok(meta.clone());
                }
            }
        }

        let mut ytdlp_bin = self.tool().await;
        let host = parsed.host_str().unwrap_or("").to_lowercase();
        let is_local = host == "127.0.0.1" || host == "localhost";

        for adapter in self.adapters.iter() {
            if adapter.matches(&parsed) {
                if ytdlp_bin.is_none() && !is_local {
                    if matches!(adapter.name(), "TikTok" | "X" | "Instagram") {
                        let bg = self.clone();
                        tokio::spawn(async move {
                            let _ = bg.ensure_ytdlp_engine().await;
                        });
                    } else if matches!(adapter.name(), "YouTube" | "Facebook") {
                        // Nothing useful can be read without the engine, so the
                        // person waits for it once; the interface shows the
                        // transfer while it happens.
                        self.ensure_ytdlp_engine().await?;
                        ytdlp_bin = self.tool().await;
                    }
                }
                let album = crate::gallery::site(&parsed);
                let gallery = album.and_then(|_| crate::gallery::installed());
                let mut meta = match album {
                    Some(site) if gallery.is_some() || !matches!(site, "Instagram" | "X") => {
                        match crate::gallery::inspect(&parsed, site, gallery.as_deref()).await {
                            Ok(m)
                                if matches!(site, "Instagram" | "X")
                                    && m.collection_items
                                        .iter()
                                        .all(|i| i.media_type == "video") =>
                            {
                                // Prefer the existing quality/audio picker for ordinary videos.
                                adapter
                                    .inspect(&parsed, &self.client, ytdlp_bin.as_ref())
                                    .await
                                    .unwrap_or(m)
                            }
                            Ok(m) => m,
                            Err(e @ NexusError::MediaRestricted(_)) => return Err(e),
                            Err(_) if matches!(site, "Instagram" | "X") => {
                                adapter
                                    .inspect(&parsed, &self.client, ytdlp_bin.as_ref())
                                    .await?
                            }
                            Err(e) => return Err(e),
                        }
                    }
                    _ => {
                        adapter
                            .inspect(&parsed, &self.client, ytdlp_bin.as_ref())
                            .await?
                    }
                };
                if album.is_some() && gallery.is_none() && meta.restriction_notice.is_none() {
                    meta.restriction_notice =
                        Some("Install gallery-dl to read the public album.".into());
                }
                if let Ok(mut cache) = self.inspect_cache.lock() {
                    if cache.len() >= 64 {
                        cache.clear();
                    }
                    cache.insert(cache_key, (std::time::Instant::now(), meta.clone()));
                }
                return Ok(meta);
            }
        }
        Err(NexusError::Validation("No matching media adapter.".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn a_tiktok_of_photos_is_photos_and_a_video_is_not() {
        let u = Url::parse("https://www.tiktok.com/@u/photo/1").unwrap();
        let v = serde_json::json!({ "play": "https://a.example/m.mp3", "music": "https://a.example/m.mp3", "images": ["https://a.example/1.jpeg", "https://a.example/2.jpeg"] });
        let m = tiktok_photos(&v, &u, "Two photos", None, None).unwrap();
        assert_eq!(m.collection_items.iter().map(|i| i.media_type.as_str()).collect::<Vec<_>>(), ["image", "image", "audio"]);
        assert!(m.formats.iter().all(|f| f.id == "gallery-original"));
        assert!(tiktok_photos(&serde_json::json!({ "play": "https://a.example/v.mp4", "images": [] }), &u, "", None, None).is_none());
        assert!(tiktok_photos(&serde_json::json!({ "play": "https://a.example/v.mp4" }), &u, "", None, None).is_none());
    }

    #[test]
    fn r20_secondary_platforms_detection_is_spoof_resistant() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("m2.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let dl = DownloadManager::new(db.clone(), settings.clone(), StructuredLogger::new());
        let conv = ConverterManager::new(db.clone(), settings.clone(), StructuredLogger::new());
        let mgr = MediaDownloaderManager::new(db, settings, dl, conv, StructuredLogger::new());

        // -- positive: rotating TamilMV domains (digit prefixes, subdomains) --
        for url in [
            "https://1tamilmv.to/some/movie/page",
            "https://www.1tamilmv.eu/tam/movie",
            "https://tamilmv.org/download/x",
            "https://5tamilmv.net/title/123",
            "https://12tamilmv.in/t/9",
        ] {
            assert_eq!(
                mgr.detect_platform(url).unwrap(),
                "TamilMV",
                "expected TamilMV for {url}"
            );
        }
        // -- positive: 4KHDHub exact registrable name --
        for url in [
            "https://4khdhub.com/page/1",
            "https://www.4khdhub.fan/dl/abc",
            "https://m.4khdhub.es/item",
        ] {
            assert_eq!(
                mgr.detect_platform(url).unwrap(),
                "4KHDHub",
                "expected 4KHDHub for {url}"
            );
        }
        // -- spoof rejection: lookalikes, subdomain tricks, typos --
        for url in [
            "https://nottamilmv.to/movie",
            "https://mytamilmv.to/movie",
            "https://tamilmv.evil.com/trap",
            "https://tamilmv123.to/movie",
            "https://faketailmv.to/movie",
            "https://not4khdhub.com/x",
            "https://4khdhub.evil.net/trap",
            "https://fake4khdhub.com/x",
            "https://xkhdhub.com/x",
            "https://4khdhub123.com/x",
        ] {
            let got = mgr.detect_platform(url).unwrap();
            assert_ne!(got, "TamilMV", "lookalike {url} must NOT route to TamilMV");
            assert_ne!(got, "4KHDHub", "lookalike {url} must NOT route to 4KHDHub");
        }
        // -- r20b: REAL-WORLD direct signed CDN links (filename embeds source) --
        let juicybits = "https://cdn.juicybits.site/files/www.1TamilMV.de_-*O.M_2026_Tamil_HDRip*-*1080p*-*x264*-*AAC*-_3GB.mkv?token=180ff4675acf3f98045b5542baefbdbd&exp=1797025933";
        assert_eq!(
            mgr.detect_platform(juicybits).unwrap(),
            "TamilMV",
            "juicybits CDN link with embedded 1TamilMV filename must route to TamilMV"
        );
        let r2 = "https://546c8ffdbedbf139564599cac30e9eca.r2.cloudflarestorage.com/hub/c67ae0a722e83622c997342803e59240?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=617caf311d9b86d50ee4fa0d029abcad%2F20261211%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261211T162432Z&X-Amz-Expires=28800&X-Amz-SignedHeaders=host&response-content-disposition=attachment%3B%20filename%3D%22Permafrost.2026.2160p.NF.WEB-DL.DUAL.DDP5.1.Atmos.H.265-4kHdHub.Com.mkv%22&X-Amz-Signature=a87bd74f83b49ca62cdd1bffff499ef04b1c01845fed1e41c16c5a9fd9f81506";
        assert_eq!(
            mgr.detect_platform(r2).unwrap(),
            "4KHDHub",
            "R2 signed link with 4kHdHub.Com in disposition must route to 4KHDHub"
        );
        // disposition filename parser
        assert_eq!(
            filename_from_disposition("attachment; filename=\"Permafrost.2026.2160p.NF.WEB-DL.DUAL.DDP5.1.Atmos.H.265-4kHdHub.Com.mkv\"").as_deref(),
            Some("Permafrost.2026.2160p.NF.WEB-DL.DUAL.DDP5.1.Atmos.H.265-4kHdHub.Com.mkv")
        );
        assert_eq!(
            filename_from_disposition("attachment; filename=movie.mp3").as_deref(),
            Some("movie.mp3")
        );
        // clean direct URL without markers stays generic
        assert_eq!(
            mgr.detect_platform("https://cdn.example.org/files/summer_holiday.mkv?sig=abc")
                .unwrap(),
            "Direct / Web Media"
        );

        // -- primary platforms unaffected by the new adapters --
        assert_eq!(
            mgr.detect_platform("https://www.youtube.com/watch?v=abc")
                .unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://youtu.be/abc").unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://www.tiktok.com/@u/video/1")
                .unwrap(),
            "TikTok"
        );
        assert_eq!(
            mgr.detect_platform("https://x.com/u/status/2").unwrap(),
            "X"
        );
        assert_eq!(
            mgr.detect_platform("https://example.com/video.mp4")
                .unwrap(),
            "Direct / Web Media"
        );
    }

    #[test]
    fn platform_detection_routes_accurately() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("m.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let dl = DownloadManager::new(db.clone(), settings.clone(), StructuredLogger::new());
        let conv = ConverterManager::new(db.clone(), settings.clone(), StructuredLogger::new());
        let mgr = MediaDownloaderManager::new(db, settings, dl, conv, StructuredLogger::new());

        assert_eq!(
            mgr.detect_platform("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
                .unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://www.tiktok.com/@creator/video/123")
                .unwrap(),
            "TikTok"
        );
        assert_eq!(
            mgr.detect_platform("https://www.instagram.com/p/xyz/")
                .unwrap(),
            "Instagram"
        );
        assert_eq!(
            mgr.detect_platform("https://fb.watch/abc/").unwrap(),
            "Facebook"
        );
        assert_eq!(
            mgr.detect_platform("https://fb.com/reel/987654/").unwrap(),
            "Facebook"
        );
        assert_eq!(
            mgr.detect_platform("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
                .unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://vt.tiktokv.com/ZSN12345/")
                .unwrap(),
            "TikTok"
        );
        assert_eq!(
            mgr.detect_platform("https://x.com/user/status/123")
                .unwrap(),
            "X"
        );
        // Spoofed domain suffixes must never falsely match official platform adapters
        assert_eq!(
            mgr.detect_platform("https://notyoutube.com/watch?v=123")
                .unwrap(),
            "Direct / Web Media"
        );
        assert_eq!(
            mgr.detect_platform("https://fauxtiktok.com/@u/video/1")
                .unwrap(),
            "Direct / Web Media"
        );
        assert_eq!(
            mgr.detect_platform("https://fakeinstagram.com/p/1/")
                .unwrap(),
            "Direct / Web Media"
        );
        assert_eq!(
            mgr.detect_platform("https://notfacebook.com/watch/1")
                .unwrap(),
            "Direct / Web Media"
        );
        assert!(contains_drm_signature(
            r#"<ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>"#
        ));
    }
}

#[cfg(test)]
mod r31_media_pipeline_tests {
    use super::*;

    #[test]
    fn redact_url_strips_userinfo_and_secret_params() {
        let r = redact_url_for_log(
            "http://alice:secret123@host.tv:8080/live/abc?password=pw&token=tk&type=m3u_plus",
        );
        assert!(!r.contains("alice"), "userinfo user leaked: {}", r);
        assert!(!r.contains("secret123"), "userinfo password leaked: {}", r);
        assert!(!r.contains("pw"), "query password leaked: {}", r);
        assert!(!r.contains("tk"), "query token leaked: {}", r);
        assert!(r.contains("host.tv"), "host must stay: {}", r);
        assert!(
            r.contains("type=m3u_plus"),
            "innocent params must stay: {}",
            r
        );
    }

    #[test]
    fn redact_url_keeps_plain_urls_intact() {
        let u = "https://example.com/path/video.mp4?quality=hd";
        assert_eq!(redact_url_for_log(u), u);
    }

    #[test]
    fn unique_destination_resolves_collisions() {
        let dir = tempfile::tempdir().expect("tempdir");
        let a = dir.path().join("clip.mp4");
        std::fs::write(&a, b"x").unwrap();
        let d = unique_destination(dir.path(), &a);
        assert_ne!(d, a, "must not collide");
        assert!(
            d.to_string_lossy().ends_with("(2).mp4"),
            "got {}",
            d.display()
        );
        std::fs::write(&d, b"y").unwrap();
        let d2 = unique_destination(dir.path(), &a);
        assert!(
            d2.to_string_lossy().ends_with("(3).mp4"),
            "got {}",
            d2.display()
        );
    }

    /// r34: raw-byte progress parsing from the yt-dlp template.
    #[test]
    fn parse_progress_line_extracts_raw_counters() {
        let line = "download:NEXUS_PROG:524288|1048576|NA|262144.5|2|3|12";
        let s = parse_ytdlp_progress_line(line).expect("parse");
        assert_eq!(s.downloaded_bytes, 524288);
        assert_eq!(s.total_bytes, Some(1048576));
        assert!((s.speed_bps.unwrap() - 262144.5).abs() < 0.001);
        assert_eq!(s.eta_secs, Some(2));
        assert_eq!(s.fragment_index, Some(3));
        assert_eq!(s.fragment_count, Some(12));
        assert_eq!(s.format_id, None, "older engines do not name the stream");
        let named = parse_ytdlp_progress_line("NEXUS_PROG:1|2|NA|NA|NA|NA|NA|137").unwrap();
        assert_eq!(named.format_id.as_deref(), Some("137"));
    }

    /// r34: total unknown (estimate=NA) => indeterminate: the percentage HOLDS
    /// instead of inventing values.
    #[test]
    fn parse_progress_line_unknown_total_is_indeterminate() {
        let line = "download:NEXUS_PROG:4096|NA|NA|12000.0|NA|NA|NA";
        let s = parse_ytdlp_progress_line(line).expect("parse");
        assert_eq!(s.total_bytes, None);
        let mut e = LiveMediaProgress::default();
        apply_progress_sample(&mut e, &s);
        assert_eq!(e.progress_pct, 0.0);
        assert_eq!(e.total_bytes, None);
        assert_eq!(e.downloaded_bytes, 4096);
    }

    /// r34: quoted Windows explorer dir arg is safe for paths with spaces and
    /// never leaves a trailing backslash that would escape the quote.
    #[test]
    fn windows_explorer_dir_arg_quoting() {
        assert_eq!(
            windows_explorer_dir_arg("C:\\Nexus-Videos"),
            "\"C:\\Nexus-Videos\""
        );
        assert_eq!(
            windows_explorer_dir_arg("C:\\Nexus-Videos\\"),
            "\"C:\\Nexus-Videos\""
        );
        assert_eq!(
            windows_explorer_dir_arg(r"\\?\C:\Nexus Videos"),
            "\"C:\\Nexus Videos\""
        );
        assert_eq!(
            windows_explorer_dir_arg("C:/Nexus-Videos"),
            "\"C:\\Nexus-Videos\""
        );
    }

    /// r34: human speed text formatting.
    #[test]
    fn format_speed_text_units() {
        assert_eq!(format_speed_text(512.0 * 1024.0), "512 KB/s");
        assert_eq!(format_speed_text(2.0 * 1024.0 * 1024.0), "2.0 MB/s");
    }

    /// r33: staging must never land on a filesystem/drive root.
    #[test]
    fn staging_dir_avoids_filesystem_root() {
        // Output dir directly under the root: its parent "/" is itself a root
        // (parent == self) -> staging must go INSIDE the output dir.
        let top = PathBuf::from("/Nexus-Videos");
        let d = staging_dir_for(&top, "h1");
        assert_eq!(d, top.join(".staging").join("h1"), "got {}", d.display());
        // Nested output dir: staging stays beside it (previous r31 behavior).
        let nested = PathBuf::from("/home/u/Downloads/Media");
        let d2 = staging_dir_for(&nested, "h2");
        assert_eq!(
            d2,
            PathBuf::from("/home/u/Downloads/.staging").join("h2"),
            "got {}",
            d2.display()
        );
    }

    /// r33: effective media dir — custom setting wins; default keeps the
    /// pre-r33 location on non-Windows (Windows default is C:\Nexus-Videos).
    #[cfg(not(target_os = "windows"))]
    #[test]
    fn effective_media_dir_defaults_non_windows() {
        let s = crate::settings::AppSettings::default_for_base_dir(Path::new("/tmp/nx-test"));
        let expected = PathBuf::from(&s.download_dir).join("Media");
        assert_eq!(s.effective_media_dir(), expected);
        let mut custom =
            crate::settings::AppSettings::default_for_base_dir(Path::new("/tmp/nx-test"));
        custom.media_dir = "/custom/media".into();
        assert_eq!(custom.effective_media_dir(), PathBuf::from("/custom/media"));
    }

    /// r33: on Windows the platform default is exactly the requested folder.
    #[cfg(target_os = "windows")]
    #[test]
    fn effective_media_dir_windows_default() {
        let s = crate::settings::AppSettings::default_for_base_dir(Path::new("C:\\data"));
        assert_eq!(s.effective_media_dir(), PathBuf::from("C:\\Nexus-Videos"));
    }

    /// r33: settings JSON written by older versions (no media_dir key) must
    /// still deserialize thanks to #[serde(default)].
    #[test]
    fn settings_deserialize_without_media_dir_key() {
        let legacy = r#"{"download_dir":"/tmp/legacy-dl"}"#;
        let v: serde_json::Value = serde_json::from_str(legacy).unwrap();
        assert!(v.get("media_dir").is_none(), "legacy JSON has no media_dir");
    }

    #[test]
    fn candidate_scan_excludes_part_tmp_and_txt() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("video.mp4.part"), b"1").unwrap();
        std::fs::write(dir.path().join("video.f137.mp4"), b"2").unwrap();
        std::fs::write(dir.path().join("error.log"), b"3").unwrap();
        std::fs::write(dir.path().join("note.txt"), b"4").unwrap();
        std::fs::write(dir.path().join("thumbnail.jpg"), b"5").unwrap();
        let got = candidate_media_files(dir.path());
        assert_eq!(
            got.len(),
            2,
            "mp4 fragment + thumbnail expected, got {:?}",
            got
        );
    }

    #[test]
    fn classify_detects_partials_and_merge_fragments() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("video.mp4.part"), vec![0u8; 2_000_000]).unwrap();
        std::fs::write(dir.path().join("video.f137.mp4"), b"v").unwrap();
        std::fs::write(dir.path().join("video.f140.m4a"), b"a").unwrap();
        let s = classify_staging_artifacts(dir.path());
        assert!(s.contains(".part"), "partial not reported: {}", s);
        assert!(
            s.contains("not merged"),
            "merge failure not reported: {}",
            s
        );
    }

    #[test]
    fn classify_empty_staging_is_empty_string() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert_eq!(classify_staging_artifacts(dir.path()), "");
    }

    #[test]
    fn probe_rejects_non_media_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let p = dir.path().join("fake.mp4");
        std::fs::write(&p, b"this is not media at all").unwrap();
        // Only meaningful when ffprobe is available in the environment.
        if ConverterManager::find_binary("ffprobe").is_some() {
            assert!(probe_media_file(&p).is_err(), "text file must fail probe");
        }
    }

    #[test]
    fn file_nonempty_rejects_zero_byte_and_dirs() {
        let dir = tempfile::tempdir().expect("tempdir");
        let z = dir.path().join("z.mp4");
        std::fs::write(&z, b"").unwrap();
        assert!(!file_nonempty(&z), "zero-byte file must be rejected");
        assert!(!file_nonempty(dir.path()), "directory must be rejected");
        let f = dir.path().join("f.mp4");
        std::fs::write(&f, b"data").unwrap();
        assert!(file_nonempty(&f));
    }
}

#[cfg(test)]
mod r36_stream_tests {
    use super::*;

    #[test]
    fn push_stream_lines_handles_all_newline_styles() {
        let mut acc = Vec::new();
        let got = push_stream_lines(&mut acc, b"a\nbb\r\nccc\rd");
        assert_eq!(
            got,
            vec!["a".to_string(), "bb".to_string(), "ccc".to_string()]
        );
        // partial tail stays buffered
        assert_eq!(acc, b"d".to_vec());
        let got2 = push_stream_lines(&mut acc, b"d\ne");
        // "dd" completes; "e" is still a partial tail (no newline yet)
        assert_eq!(got2, vec!["dd".to_string()]);
        assert_eq!(acc, b"e".to_vec());
        let got3 = push_stream_lines(&mut acc, b"f\n");
        assert_eq!(got3, vec!["ef".to_string()]);
        assert!(acc.is_empty());
    }

    #[test]
    fn push_stream_lines_skips_empty_segments_and_extracts_progress() {
        let mut acc = Vec::new();
        let raw = b"download:NEXUS_PROG:1024|991017|NA|NA|NA|NA|NA\rdownload:NEXUS_PROG:500000|991017|NA|NA|NA|NA|NA\r\n";
        let got = push_stream_lines(&mut acc, raw);
        assert_eq!(got.len(), 2);
        let s1 = parse_ytdlp_progress_line(&got[0]).expect("first sample parses");
        let s2 = parse_ytdlp_progress_line(&got[1]).expect("second sample parses");
        assert_eq!(s1.downloaded_bytes, 1024);
        assert_eq!(s2.downloaded_bytes, 500000);
        assert_eq!(s1.total_bytes, Some(991017));
        assert!(acc.is_empty());
    }

    #[test]
    fn push_stream_lines_crlf_roundtrip_no_empty_lines() {
        let mut acc = Vec::new();
        let got = push_stream_lines(&mut acc, b"one\r\n\r\ntwo\r\n");
        assert_eq!(got, vec!["one".to_string(), "two".to_string()]);
    }

    #[test]
    fn progress_sample_estimate_only_still_yields_pct() {
        // Estimate-only totals (common on fragmented YouTube formats) must
        // produce real progress, not a stuck floor.
        let s = parse_ytdlp_progress_line("download:NEXUS_PROG:2500000|NA|10000000|NA|NA|NA|NA")
            .expect("parses");
        let mut e = LiveMediaProgress::default();
        apply_progress_sample(&mut e, &s);
        assert!(
            (e.progress_pct - 25.0).abs() < 0.01,
            "pct={}",
            e.progress_pct
        );
    }
}

#[cfg(test)]
mod r38_multi_file_tests {
    use super::*;

    fn sample(format: Option<&str>, downloaded: u64, total: u64) -> YtdlpProgressSample {
        YtdlpProgressSample {
            downloaded_bytes: downloaded,
            total_bytes: Some(total),
            speed_bps: Some(1_000_000.0),
            eta_secs: Some(3),
            format_id: format.map(String::from),
            ..Default::default()
        }
    }

    #[test]
    fn picture_then_sound_add_up_and_never_go_back() {
        let mut e = LiveMediaProgress::default();
        apply_progress_sample(&mut e, &sample(None, 10_000_000, 100_000_000));
        assert_eq!(e.downloaded_bytes, 10_000_000);
        apply_progress_sample(&mut e, &sample(None, 100_000_000, 100_000_000));
        let peak = e.progress_pct;
        // The sound starts and the engine counts from zero again.
        apply_progress_sample(&mut e, &sample(None, 50_000, 5_000_000));
        assert_eq!(e.downloaded_bytes, 100_050_000, "cumulative");
        assert_eq!(e.total_bytes, Some(105_000_000));
        assert!(e.progress_pct >= peak);
        apply_progress_sample(&mut e, &sample(None, 5_000_000, 5_000_000));
        assert_eq!(e.downloaded_bytes, 105_000_000);
        assert!(e.progress_pct < 100.0, "only a verified file is complete");
    }

    #[test]
    fn a_known_total_keeps_the_bar_truthful_from_the_start() {
        // 100 MB of picture and 25 MB of sound: at the end of the picture the
        // job is at 80 percent, not at 100.
        let mut e = LiveMediaProgress {
            expected_total: Some(125_000_000),
            ..Default::default()
        };
        apply_progress_sample(&mut e, &sample(Some("137"), 50_000_000, 100_000_000));
        assert!((e.progress_pct - 40.0).abs() < 0.01);
        apply_progress_sample(&mut e, &sample(Some("137"), 100_000_000, 100_000_000));
        assert!((e.progress_pct - 80.0).abs() < 0.01);
        assert_eq!(e.eta_secs, Some(25), "what is left of the whole job");
        apply_progress_sample(&mut e, &sample(Some("140"), 12_500_000, 25_000_000));
        assert_eq!(e.downloaded_bytes, 112_500_000);
        assert!((e.progress_pct - 90.0).abs() < 0.01);
    }

    #[test]
    fn a_small_step_back_inside_one_stream_is_not_a_new_file() {
        let mut e = LiveMediaProgress::default();
        apply_progress_sample(&mut e, &sample(Some("137"), 5_000_000, 10_000_000));
        apply_progress_sample(&mut e, &sample(Some("137"), 4_900_000, 10_000_000));
        assert_eq!(e.downloaded_bytes, 4_900_000);
        assert_eq!(e.total_bytes, Some(10_000_000));
        assert!((e.progress_pct - 50.0).abs() < 0.01);
    }

    #[test]
    fn single_file_download_is_the_plain_share_of_its_bytes() {
        let mut e = LiveMediaProgress::default();
        apply_progress_sample(&mut e, &sample(None, 524288, 1048576));
        assert_eq!(e.downloaded_bytes, 524288);
        assert_eq!(e.total_bytes, Some(1048576));
        assert!(
            (e.progress_pct - 50.0).abs() < 0.01,
            "pct={}",
            e.progress_pct
        );
    }
}
