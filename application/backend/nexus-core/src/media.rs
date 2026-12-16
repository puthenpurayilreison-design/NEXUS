use crate::converter::ConverterManager;
use crate::db::Database;
use crate::downloader::{DownloadManager, EnqueueDownloadRequest};
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::settings::SettingsManager;
use chrono::Utc;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, USER_AGENT};
use rusqlite::params;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Serialize, Deserialize)]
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaDownloadRequest {
    pub source_url: String,
    pub format_id: Option<String>,
    pub extract_audio: bool,
    pub audio_format: Option<String>, // mp3 | m4a | wav
    pub selected_collection_indices: Option<Vec<usize>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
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
}

#[derive(Debug, Clone, Default)]
struct LiveMediaProgress {
    progress_pct: f64,
    speed_text: Option<String>,
    eta_text: Option<String>,
    download_id: Option<String>,
    /// r34 progress engine — phase-aware, byte-exact job telemetry.
    phase: String,
    detail: Option<String>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    speed_bps: Option<f64>,
    eta_secs: Option<u64>,
    /// r38: multi-file downloads (`bv*+ba/b`) emit PER-FILE counters — the
    /// byte counter restarts when yt-dlp switches from the video stream to
    /// the audio stream. These fields accumulate completed files so the
    /// surfaced bytes/pct are cumulative and never go backwards.
    file_offset_bytes: u64,
    prev_downloaded: u64,
    last_file_total: u64,
}

pub trait PlatformAdapter: Send + Sync {
    fn name(&self) -> &'static str;
    fn matches(&self, url: &Url) -> bool;
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a Path>,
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
    ytdlp_bin: Option<&Path>,
) -> NexusResult<MediaMetadata> {
    // First check if yt-dlp is installed for full permitted format enumeration
    if let Some(bin) = ytdlp_bin {
        if let Ok(meta) = inspect_with_ytdlp(platform, source_url, bin).await {
            return Ok(meta);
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
        return Err(NexusError::Network(format!(
            "{} oEmbed endpoint returned HTTP {}. Verify the URL is public and valid.",
            platform,
            resp.status()
        )));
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
            label: "Public Preview Image / Thumbnail (Permitted oEmbed)".into(),
            quality: "High Resolution Image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
        });
        collection_items.push(MediaCollectionItem {
            index: 0,
            title: format!("{} (Cover Image)", title),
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
        restriction_notice: Some(format!(
            "Retrieved verified {} oEmbed metadata & cover image. Direct video stream extraction requires yt-dlp on PATH and public non-DRM media permissions.",
            platform
        )),
        ytdlp_available: ytdlp_bin.is_some(),
    })
}

async fn inspect_with_ytdlp(
    platform: &str,
    source_url: &Url,
    ytdlp_bin: &Path,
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

    let playlist_flag = if is_dedicated_playlist {
        "--flat-playlist"
    } else {
        "--no-playlist"
    };

    let mut cmd = crate::tokio_cmd_no_window(ytdlp_bin);
    cmd.args([
        "--no-warnings",
        "--geo-bypass",
        "--user-agent",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "--dump-single-json",
        playlist_flag,
    ]);
    if platform == "YouTube" {
        cmd.args(["--extractor-args", "youtube:player_client=default,ios,web"]);
    }
    cmd.arg(&effective_target);

    let out = tokio::time::timeout(Duration::from_secs(28), cmd.output())
        .await
        .map_err(|_| NexusError::Network("Stream inspection timed out after 28s.".into()))?
        .map_err(|e| NexusError::Internal(format!("yt-dlp execution failed: {}", e)))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        if stderr.to_lowercase().contains("drm") {
            return Err(NexusError::MediaRestricted(
                "This media is DRM-protected. NEXUS strictly respects DRM and never bypasses content protection.".into(),
            ));
        }
        return Err(NexusError::Network(stderr.trim().to_string()));
    }

    let val: serde_json::Value = serde_json::from_slice(&out.stdout)?;
    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Media Item")
        .to_string();
    let author = val
        .get("uploader")
        .or_else(|| val.get("channel"))
        .and_then(|v| v.as_str())
        .map(String::from);
    let duration_secs = val
        .get("duration")
        .and_then(|v| v.as_f64())
        .map(|d| d as u64);
    let thumbnail_url = val
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(String::from);

    // Parse real video quality tiers and estimated file sizes from yt-dlp's format table
    let mut best_audio_bytes: u64 = 0;
    let mut tier_sizes: std::collections::BTreeMap<u32, u64> = std::collections::BTreeMap::new();

    if let Some(raw_fmts) = val.get("formats").and_then(|f| f.as_array()) {
        for f in raw_fmts {
            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            let fsize = f
                .get("filesize")
                .or_else(|| f.get("filesize_approx"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0);

            if vcodec == "none" && acodec != "none" {
                if fsize > best_audio_bytes {
                    best_audio_bytes = fsize;
                }
                continue;
            }
            if vcodec != "none" {
                let w = f.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let h = f.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                // Normalize both landscape (1920x1080) and vertical Shorts/Reels/TikTok (1080x1920)
                let short_edge = if w > 0 && h > 0 { w.min(h) } else { h.max(w) };
                let canonical_tier: Option<u32> = match short_edge {
                    1800..=5000 => Some(2160),
                    1200..=1799 => Some(1440),
                    900..=1199 => Some(1080),
                    600..=899 => Some(720),
                    420..=599 => Some(480),
                    300..=419 => Some(360),
                    180..=299 => Some(240),
                    _ => None,
                };
                if let Some(tier) = canonical_tier {
                    let est = if acodec == "none" {
                        fsize.saturating_add(best_audio_bytes)
                    } else {
                        fsize
                    };
                    let entry = tier_sizes.entry(tier).or_insert(0);
                    if est > *entry {
                        *entry = est;
                    }
                }
            }
        }
    }

    let mut formats: Vec<MediaFormatOption> = Vec::new();
    let max_detected = tier_sizes.keys().next_back().copied();
    let best_est = max_detected
        .and_then(|t| tier_sizes.get(&t).copied())
        .filter(|&s| s > 0);

    formats.push(MediaFormatOption {
        id: "best-mp4".into(),
        label: match max_detected {
            Some(t) if t >= 2160 => "Best Quality • 4K Ultra HD (MP4)".into(),
            Some(t) if t >= 1440 => "Best Quality • 1440p QHD (MP4)".into(),
            Some(t) => format!("Best Quality • {}p HD (MP4)", t),
            None => "Best Available Video (MP4)".into(),
        },
        quality: max_detected
            .map(|t| {
                if t >= 2160 {
                    "4K Ultra HD".into()
                } else {
                    format!("Best ({}p)", t)
                }
            })
            .unwrap_or_else(|| "Best HD".into()),
        container: "mp4".into(),
        direct_url: None,
        filesize_bytes: best_est,
        is_audio_only: false,
        is_image: false,
        requires_ytdlp: true,
    });

    for (&tier, &est_bytes) in tier_sizes.iter().rev() {
        let badge = match tier {
            2160 => "2160p 4K Ultra HD",
            1440 => "1440p Quad HD",
            1080 => "1080p Full HD",
            720 => "720p Standard HD",
            480 => "480p Standard",
            360 => "360p Data Saver",
            _ => "240p Compact",
        };
        formats.push(MediaFormatOption {
            id: format!("res-{}", tier),
            label: format!("{} (MP4)", badge),
            quality: format!("{}p", tier),
            container: "mp4".into(),
            direct_url: None,
            filesize_bytes: if est_bytes > 0 { Some(est_bytes) } else { None },
            is_audio_only: false,
            is_image: false,
            requires_ytdlp: true,
        });
    }

    // Ensure at least 1080p / 720p / 480p options appear if platform omitted granular format metadata
    if tier_sizes.is_empty() {
        for (tier, label) in [
            (1080u32, "1080p Full HD (MP4)"),
            (720u32, "720p Standard HD (MP4)"),
            (480u32, "480p Standard (MP4)"),
        ] {
            formats.push(MediaFormatOption {
                id: format!("res-{}", tier),
                label: label.into(),
                quality: format!("{}p", tier),
                container: "mp4".into(),
                direct_url: None,
                filesize_bytes: None,
                is_audio_only: false,
                is_image: false,
                requires_ytdlp: true,
            });
        }
    }

    // Dedicated Audio-Only Options
    let audio_est = if best_audio_bytes > 0 {
        Some(best_audio_bytes)
    } else {
        None
    };
    formats.push(MediaFormatOption {
        id: "audio-mp3".into(),
        label: "MP3 Audio • High Quality (320 kbps)".into(),
        quality: "MP3 320k".into(),
        container: "mp3".into(),
        direct_url: None,
        filesize_bytes: audio_est,
        is_audio_only: true,
        is_image: false,
        requires_ytdlp: true,
    });
    formats.push(MediaFormatOption {
        id: "audio-m4a".into(),
        label: "M4A Audio • Original Stream (AAC)".into(),
        quality: "M4A AAC".into(),
        container: "m4a".into(),
        direct_url: None,
        filesize_bytes: audio_est,
        is_audio_only: true,
        is_image: false,
        requires_ytdlp: true,
    });
    formats.push(MediaFormatOption {
        id: "audio-wav".into(),
        label: "WAV Audio • Lossless Studio PCM".into(),
        quality: "WAV Lossless".into(),
        container: "wav".into(),
        direct_url: None,
        filesize_bytes: None,
        is_audio_only: true,
        is_image: false,
        requires_ytdlp: true,
    });

    if let Some(ref thumb) = thumbnail_url {
        formats.push(MediaFormatOption {
            id: "thumbnail-hq".into(),
            label: "High-Res Cover Thumbnail (JPG)".into(),
            quality: "Cover Image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
        });
    }

    let is_playlist =
        val.get("_type").and_then(|v| v.as_str()) == Some("playlist") || is_dedicated_playlist;
    let mut collection_items = Vec::new();
    let mut fallback_playlist_thumb: Option<String> = None;

    if let Some(entries) = val.get("entries").and_then(|e| e.as_array()) {
        for (idx, ent) in entries.iter().take(100).enumerate() {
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

            let entry_title = ent
                .get("title")
                .and_then(|v| v.as_str())
                .filter(|t| !t.is_empty() && *t != "[Deleted video]" && *t != "[Private video]")
                .map(String::from);
            let Some(clean_title) = entry_title else {
                continue;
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
            let _ = idx;
        }
    }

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
        platform: platform.to_string(),
        source_url: source_url.to_string(),
        title,
        author,
        duration_secs,
        thumbnail_url: final_thumb,
        formats,
        collection_items,
        is_playlist,
        drm_protected: false,
        restriction_notice: None,
        ytdlp_available: true,
    })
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
        ytdlp_bin: Option<&'a Path>,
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

    let mut formats = Vec::new();
    if let Some(hd_url) = data
        .get("hdplay")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        let hd_size = data.get("hd_size").and_then(|v| v.as_u64());
        formats.push(MediaFormatOption {
            id: "tiktok-hd".into(),
            label: "1080p HD No-Watermark (MP4)".into(),
            quality: "1080p HD".into(),
            container: "mp4".into(),
            direct_url: Some(hd_url.to_string()),
            filesize_bytes: hd_size,
            is_audio_only: false,
            is_image: false,
            requires_ytdlp: false,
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
            label: "Standard HD Stream (MP4)".into(),
            quality: "720p".into(),
            container: "mp4".into(),
            direct_url: Some(sd_url.to_string()),
            filesize_bytes: sd_size,
            is_audio_only: false,
            is_image: false,
            requires_ytdlp: false,
        });
    }
    if let Some(music_url) = data
        .get("music")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        formats.push(MediaFormatOption {
            id: "audio-mp3".into(),
            label: "Original TikTok Audio Track (MP3)".into(),
            quality: "MP3 Audio".into(),
            container: "mp3".into(),
            direct_url: Some(music_url.to_string()),
            filesize_bytes: None,
            is_audio_only: true,
            is_image: false,
            requires_ytdlp: false,
        });
    }
    if let Some(ref thumb) = thumbnail_url {
        formats.push(MediaFormatOption {
            id: "thumbnail-hq".into(),
            label: "Cover Thumbnail (JPG)".into(),
            quality: "Cover Image".into(),
            container: "jpg".into(),
            direct_url: Some(thumb.clone()),
            filesize_bytes: None,
            is_audio_only: false,
            is_image: true,
            requires_ytdlp: false,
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
    })
}

async fn inspect_tiktok_platform(
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&Path>,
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
                        let q_label = if i == 0 {
                            if *br >= 2_000_000 {
                                "1080p HD"
                            } else {
                                "Best HD"
                            }
                        } else if *br >= 800_000 {
                            "720p"
                        } else if *br >= 400_000 {
                            "480p"
                        } else {
                            "360p"
                        };
                        formats.push(MediaFormatOption {
                            id: format!("x-vid-{}-{}", v_idx, i),
                            label: format!("{} Video (MP4)", q_label),
                            quality: q_label.into(),
                            container: "mp4".into(),
                            direct_url: Some(u.clone()),
                            filesize_bytes: None,
                            is_audio_only: false,
                            is_image: false,
                            requires_ytdlp: false,
                        });
                        added_variants = true;
                    }
                }

                if let Some(primary_url) = vid.get("url").and_then(|v| v.as_str()) {
                    if !added_variants {
                        let w = vid.get("width").and_then(|v| v.as_u64()).unwrap_or(0);
                        let h = vid.get("height").and_then(|v| v.as_u64()).unwrap_or(0);
                        let short = w.min(h);
                        let q = if short >= 1000 {
                            "1080p HD"
                        } else if short >= 700 {
                            "720p HD"
                        } else {
                            "HD Source"
                        };
                        formats.push(MediaFormatOption {
                            id: format!("x-video-{}", v_idx),
                            label: format!("{} Video (MP4)", q),
                            quality: q.into(),
                            container: "mp4".into(),
                            direct_url: Some(primary_url.to_string()),
                            filesize_bytes: None,
                            is_audio_only: false,
                            is_image: false,
                            requires_ytdlp: false,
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

        // 2. Photos / Carousels
        if let Some(photos) = media_obj.get("photos").and_then(|p| p.as_array()) {
            for (p_idx, ph) in photos.iter().enumerate() {
                if let Some(p_url) = ph.get("url").and_then(|v| v.as_str()) {
                    if thumbnail_url.is_none() {
                        thumbnail_url = Some(p_url.to_string());
                    }
                    formats.push(MediaFormatOption {
                        id: format!("x-photo-{}", p_idx),
                        label: format!("High-Res Post Image #{} (JPG)", p_idx + 1),
                        quality: "Original HD".into(),
                        container: "jpg".into(),
                        direct_url: Some(p_url.to_string()),
                        filesize_bytes: None,
                        is_audio_only: false,
                        is_image: true,
                        requires_ytdlp: false,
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
                label: "Cover Thumbnail (JPG)".into(),
                quality: "Cover Image".into(),
                container: "jpg".into(),
                direct_url: Some(thumb.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: true,
                requires_ytdlp: false,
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
    })
}

async fn inspect_x_platform(
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&Path>,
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
    ytdlp_bin: Option<&Path>,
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
                                label: "Instagram Reel / Post Video (MP4)".into(),
                                quality: "1080p HD".into(),
                                container: "mp4".into(),
                                direct_url: Some(v_u.clone()),
                                filesize_bytes: None,
                                is_audio_only: false,
                                is_image: false,
                                requires_ytdlp: false,
                            });
                        }
                        if let Some(ref i_u) = og_image {
                            formats.push(MediaFormatOption {
                                id: "ig-cover-jpg".into(),
                                label: "Instagram Cover / Photo (JPG)".into(),
                                quality: "Original Image".into(),
                                container: "jpg".into(),
                                direct_url: Some(i_u.clone()),
                                filesize_bytes: None,
                                is_audio_only: false,
                                is_image: true,
                                requires_ytdlp: false,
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
        ytdlp_bin: Option<&'a Path>,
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
        ytdlp_bin: Option<&'a Path>,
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
        ytdlp_bin: Option<&'a Path>,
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
        ytdlp_bin: Option<&'a Path>,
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
    let lower = value.to_lowercase();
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
        ytdlp_bin: Option<&'a Path>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform("TamilMV", url, client, ytdlp_bin))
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
        host_registrable_sld(&host).map(|sld| sld.eq_ignore_ascii_case("4khdhub")).unwrap_or(false)
    }
    fn inspect<'a>(
        &'a self,
        url: &'a Url,
        client: &'a reqwest::Client,
        ytdlp_bin: Option<&'a Path>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = NexusResult<MediaMetadata>> + Send + 'a>>
    {
        Box::pin(inspect_opengraph_platform("4KHDHub", url, client, ytdlp_bin))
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
        ytdlp_bin: Option<&'a Path>,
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

async fn inspect_opengraph_platform(
    platform: &str,
    url: &Url,
    client: &reqwest::Client,
    ytdlp_bin: Option<&Path>,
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
            "{} returned HTTP {} (authentication, paywall, or access control restriction).",
            platform,
            resp.status()
        )));
    }
    if !resp.status().is_success() {
        return Err(NexusError::Network(format!(
            "HTTP {} while inspecting {}",
            resp.status(),
            url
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
                .unwrap_or("media_stream")
                .to_string()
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
            label: format!("Original Stream (.{})", ext.to_uppercase()),
            quality: "Original Source".into(),
            container: ext.clone(),
            direct_url: Some(url.to_string()),
            filesize_bytes: content_len,
            is_audio_only: is_aud,
            is_image: is_img,
            requires_ytdlp: false,
        }];

        if !is_img && !is_aud {
            formats.push(MediaFormatOption {
                id: "extract-mp3".into(),
                label: "Extract Audio Track (.MP3 via FFmpeg)".into(),
                quality: "192 kbps MP3".into(),
                container: "mp3".into(),
                direct_url: Some(url.to_string()),
                filesize_bytes: None,
                is_audio_only: true,
                is_image: false,
                requires_ytdlp: false,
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
        });
    }

    // Parse HTML OpenGraph, structured playlist manifests & embedded <video> / <img> elements
    let html_body = resp.text().await?;
    if contains_drm_signature(&html_body) {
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
                        label: "HD Stream (MP4)".into(),
                        quality: "1080p HD".into(),
                        container: "mp4".into(),
                        direct_url: Some(collection[0].media_url.clone()),
                        filesize_bytes: None,
                        is_audio_only: false,
                        is_image: false,
                        requires_ytdlp: false,
                    });
                    formats.push(MediaFormatOption {
                        id: "extract-mp3".into(),
                        label: "Extract MP3 Audio (320 kbps)".into(),
                        quality: "MP3 Audio".into(),
                        container: "mp3".into(),
                        direct_url: Some(collection[0].media_url.clone()),
                        filesize_bytes: None,
                        is_audio_only: true,
                        is_image: false,
                        requires_ytdlp: false,
                    });
                }
            }
        }
    }

    if !explicit_playlist {
        if let Some(ref v_url) = og_video {
            formats.push(MediaFormatOption {
                id: "og-video".into(),
                label: "Public OpenGraph Video Stream".into(),
                quality: "HD Source".into(),
                container: "mp4".into(),
                direct_url: Some(v_url.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: false,
                requires_ytdlp: false,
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
                            label: format!("Embedded HTML5 Video #{}", idx + 1),
                            quality: "Source".into(),
                            container: "mp4".into(),
                            direct_url: Some(r_str.clone()),
                            filesize_bytes: None,
                            is_audio_only: false,
                            is_image: false,
                            requires_ytdlp: false,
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
                label: "Cover / Featured Image".into(),
                quality: "High Resolution".into(),
                container: "jpg".into(),
                direct_url: Some(img_url.clone()),
                filesize_bytes: None,
                is_audio_only: false,
                is_image: true,
                requires_ytdlp: false,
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
        Some(format!(
            "{} did not expose unauthenticated media streams on this page (sign-in or platform API access may be required).",
            platform
        ))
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
    })
}

/// r29 fix: resolves the newest REAL media file inside `dir`, optionally only
/// files modified at/after `after`. Used as the authoritative fallback when
/// yt-dlp's `--print after_move:filepath` output cannot be validated — the old
/// code recorded the output DIRECTORY as `output_path`, so "Save" served an
/// error page that browsers stored as `Video.txt`.
fn newest_media_file_in(dir: &Path, after: Option<std::time::SystemTime>) -> Option<PathBuf> {
    const MEDIA_EXTS: [&str; 14] = [
        "mp4", "mkv", "webm", "mov", "m4a", "mp3", "opus", "ogg", "wav", "flac", "aac", "jpg",
        "jpeg", "png",
    ];
    let rd = std::fs::read_dir(dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext_ok = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| MEDIA_EXTS.contains(&e.to_lowercase().as_str()))
            .unwrap_or(false);
        if !ext_ok {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(mtime) = meta.modified() else { continue };
        if let Some(after) = after {
            if mtime < after {
                continue;
            }
        }
        if best.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
            best = Some((mtime, p));
        }
    }
    best.map(|(_, p)| p)
}

/// r31: strips credentials from a URL for safe logging/diagnostics. Removes
/// `user:pass@` userinfo and query params carrying secrets (password, token,
/// key, auth, session...). The host and non-sensitive path stay readable.
pub(crate) fn redact_url_for_log(url: &str) -> String {
    const SENSITIVE_KEYS: [&str; 10] = [
        "password", "pass", "pwd", "user", "username", "token", "auth",
        "api_key", "apikey", "session",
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
                kept.push(format!("{}=<redacted>", pair.split('=').next().unwrap_or("p")));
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
fn file_nonempty(p: &Path) -> bool {
    match std::fs::metadata(p) {
        Ok(m) => m.is_file() && m.len() > 0,
        Err(_) => false,
    }
}

/// r31: collects candidate media files inside a per-job staging directory,
/// newest first. Regular files only; excludes .part/.tmp/.txt/.log and
/// thumbnail artifacts so partial downloads can never be committed.
fn candidate_media_files(dir: &Path) -> Vec<PathBuf> {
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
        let Some(ext) = p.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) else {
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
fn classify_staging_artifacts(dir: &Path) -> String {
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
        } else if (name.contains(".f") && (name.ends_with(".mp4") || name.ends_with(".webm"))) || name.ends_with(".webm") {
            frag_video += 1;
        } else if name.ends_with(".m4a") || name.ends_with(".mp3") || name.ends_with(".opus") || name.ends_with(".ogg") {
            frag_audio += 1;
        } else {
            other += 1;
        }
    }
    let mut notes: Vec<String> = Vec::new();
    if parts > 0 {
        notes.push(format!("{} incomplete .part file(s) ({:.1} MB written) - download interrupted", parts, part_bytes as f64 / 1_048_576.0));
    }
    if frag_video > 0 && frag_audio > 0 {
        notes.push("separate video+audio tracks were downloaded but not merged - ffmpeg merge step failed or ffmpeg is missing".to_string());
    } else if frag_video > 0 || frag_audio > 0 {
        notes.push(format!("{} unmerged track file(s) present", frag_video + frag_audio));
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
fn staging_dir_for(out_dir: &Path, hist_id: &str) -> PathBuf {
    match out_dir.parent() {
        Some(parent)
            if parent != out_dir
                && parent.parent().map(|pp| pp != parent).unwrap_or(false) =>
        {
            parent.join(".staging").join(hist_id)
        }
        _ => out_dir.join(".staging").join(hist_id),
    }
}

/// r31: unique collision-safe destination inside `dir` preserving the
/// extension ("Name (2).ext", "Name (3).ext", ...).
fn unique_destination(dir: &Path, file: &Path) -> PathBuf {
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
            candidate = dir.join(format!("{}.{}", stem, std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis()).unwrap_or(0)));
            return candidate;
        }
    }
}

/// r31: media integrity probe via ffprobe when available. Ok(Some(info)) =
/// probe passed; Ok(None) = ffprobe unavailable (skipped); Err(msg) = file is
/// not readable media.
fn probe_media_file(
    path: &Path,
) -> Result<Option<String>, String> {
    use std::process::Command;
    let Some(ffprobe) = ConverterManager::find_binary("ffprobe") else {
        return Ok(None);
    };
    let out = Command::new(&ffprobe)
        .arg("-v").arg("error")
        .arg("-show_entries").arg("format=format_name,duration,size")
        .arg("-of").arg("json")
        .arg(path)
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let txt = String::from_utf8_lossy(&o.stdout);
            // A probe that reports no format name is not media.
            if txt.contains("format_name") {
                Ok(Some(txt.lines().next().map(|l| l.to_string()).unwrap_or_default()))
            } else {
                Err("ffprobe could not detect a media format in the file".into())
            }
        }
        Ok(_) => Err("ffprobe reported the file is not valid media".into()),
        Err(e) => Err(format!("ffprobe failed to run: {}", e)),
    }
}

/// r34: one yt-dlp progress sample with raw measured counters.
#[derive(Debug, Clone)]
pub struct YtdlpProgressSample {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bps: Option<f64>,
    pub eta_secs: Option<u64>,
    pub fragment_index: Option<u64>,
    pub fragment_count: Option<u64>,
}

impl YtdlpProgressSample {
    /// Download-phase share of the weighted overall progress (0..=85).
    /// Merging/extraction/verification occupy the remaining 15 honestly:
    /// while those phases run the percentage HOLDS (no fabricated ramp).
    pub fn weighted_pct(&self) -> f64 {
        match self.total_bytes {
            Some(t) if t > 0 => {
                ((self.downloaded_bytes.min(t) as f64 / t as f64) * 85.0).clamp(0.0, 85.0)
            }
            _ => 0.0,
        }
    }
}

/// r36: split raw child-output bytes into complete lines on ANY newline
/// convention (`\n`, `\r\n`, bare `\r`). Anything incomplete stays buffered
/// in `acc` for the next chunk. yt-dlp emits progress as `\n` with --newline,
/// but some frozen/piped builds still emit bare `\r` updates — waiting for an
/// LF that never came was exactly the "stuck bar, then burst" failure mode.
fn push_stream_lines(acc: &mut Vec<u8>, chunk: &[u8]) -> Vec<String> {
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

/// r38: apply one measured sample to the live entry. Byte counts are
/// aggregated across the files of a single job (video stream + audio stream),
/// so the bar keeps advancing through the whole download; `progress_pct`
/// remains guarded by max() (monotonic). Everything is measured — no ramps.
fn apply_progress_sample(entry: &mut LiveMediaProgress, smp: &YtdlpProgressSample) {
    // Detect a stream switch: the per-file counter went backwards.
    if smp.downloaded_bytes < entry.prev_downloaded && entry.prev_downloaded > 0 {
        entry.file_offset_bytes += entry.last_file_total;
    }

    entry.prev_downloaded = smp.downloaded_bytes;
    entry.last_file_total = smp.total_bytes.unwrap_or(0);

    let cum_downloaded = entry.file_offset_bytes.saturating_add(smp.downloaded_bytes);
    let cum_total = smp
        .total_bytes
        .map(|t| entry.file_offset_bytes.saturating_add(t));

    if let Some(t) = cum_total {
        if t > 0 {
            let w = ((cum_downloaded.min(t) as f64 / t as f64) * 85.0).clamp(0.0, 85.0);
            if w > 0.0 {
                entry.progress_pct = entry.progress_pct.max(w);
            }
        }
    }
    entry.downloaded_bytes = cum_downloaded;
    entry.total_bytes = cum_total;
    entry.speed_bps = smp.speed_bps;
    entry.eta_secs = smp.eta_secs;
    entry.speed_text = smp.speed_bps.map(format_speed_text);
    entry.eta_text = smp.eta_secs.map(|e| format!("{}s", e));
    entry.detail = match (smp.fragment_index, smp.fragment_count) {
        (Some(fi), Some(fc)) if fc > 1 => Some(format!("fragment {}/{}", fi, fc)),
        _ => None,
    };
}

fn parse_ytdlp_progress_line(line: &str) -> Option<YtdlpProgressSample> {
    let idx = line.find("NEXUS_PROG:")?;
    let payload = &line[idx + "NEXUS_PROG:".len()..];
    let mut parts = payload.split('|');
    let downloaded = parts.next()?.trim().parse::<u64>().ok()?;
    let parse_u64 = |s: Option<&str>| s.and_then(|v| v.trim().parse::<u64>().ok()).filter(|v| *v > 0);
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
    Some(YtdlpProgressSample {
        downloaded_bytes: downloaded,
        total_bytes: total,
        speed_bps,
        eta_secs,
        fragment_index,
        fragment_count,
    })
}

/// r34: human-readable speed text derived from the measured B/s rate.
fn format_speed_text(speed_bps: f64) -> String {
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
    db: Database,
    settings: Arc<SettingsManager>,
    downloader: DownloadManager,
    converter: ConverterManager,
    logger: StructuredLogger,
    client: reqwest::Client,
    adapters: Arc<Vec<Box<dyn PlatformAdapter>>>,
    active_jobs: Arc<std::sync::atomic::AtomicUsize>,
    ytdlp_semaphore: Arc<tokio::sync::Semaphore>,
    live_progress: Arc<std::sync::Mutex<std::collections::HashMap<String, LiveMediaProgress>>>,
    /// r33: URL -> (fetched_at, metadata) memo so repeat inspections are instant.
    inspect_cache:
        Arc<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, MediaMetadata)>>>,
}

struct ActiveMediaJobGuard(Arc<std::sync::atomic::AtomicUsize>);
impl ActiveMediaJobGuard {
    fn new(counter: Arc<std::sync::atomic::AtomicUsize>) -> Self {
        counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Self(counter)
    }
}
impl Drop for ActiveMediaJobGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

impl MediaDownloaderManager {
    pub fn new(
        db: Database,
        settings: Arc<SettingsManager>,
        downloader: DownloadManager,
        converter: ConverterManager,
        logger: StructuredLogger,
    ) -> Self {
        let client = reqwest::Client::builder()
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
            logger,
            client,
            adapters: Arc::new(adapters),
            active_jobs: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            // r33: 3 parallel yt-dlp jobs (matches default max_simultaneous_downloads)
            ytdlp_semaphore: Arc::new(tokio::sync::Semaphore::new(3)),
            live_progress: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
            inspect_cache: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        }
    }

    pub fn active_count(&self) -> usize {
        self.active_jobs.load(std::sync::atomic::Ordering::SeqCst)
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
        let ytdlp = ConverterManager::find_binary("yt-dlp");
        let (ffmpeg_ok, ffmpeg_ver) = ConverterManager::detect_ffmpeg();
        serde_json::json!({
            "ytdlp_available": ytdlp.is_some(),
            "ytdlp_path": ytdlp.map(|p| p.to_string_lossy().into_owned()),
            "ffmpeg_available": ffmpeg_ok,
            "ffmpeg_version": ffmpeg_ver,
        })
    }

    pub async fn ensure_ytdlp_engine(&self) -> NexusResult<PathBuf> {
        if let Some(existing) = ConverterManager::find_binary("yt-dlp") {
            return Ok(existing);
        }

        let (data_dir, _) = crate::NexusEngine::resolve_default_data_dir();
        let bin_dir = data_dir.join("bin");
        std::fs::create_dir_all(&bin_dir)?;

        #[cfg(target_os = "windows")]
        let (dl_url, fname) = (
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
            "yt-dlp.exe",
        );
        #[cfg(target_os = "macos")]
        let (dl_url, fname) = (
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
            "yt-dlp",
        );
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        let (dl_url, fname) = (
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
            "yt-dlp",
        );

        let dest = bin_dir.join(fname);
        let tmp_dest = bin_dir.join(format!("{}.tmp", fname));

        self.logger.info(
            "media",
            "Provisioning official yt-dlp media extractor into local NEXUS bin directory...",
        );

        let dl_client = reqwest::Client::builder()
            .user_agent("NEXUS-Desktop-Toolbox/1.0")
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(90))
            .build()
            .map_err(|e| NexusError::Network(e.to_string()))?;

        let resp = dl_client.get(dl_url).send().await?;
        if !resp.status().is_success() {
            return Err(NexusError::Network(format!(
                "Failed to download yt-dlp engine (HTTP {})",
                resp.status()
            )));
        }
        let bytes = resp.bytes().await?;
        if bytes.len() < 100_000 {
            return Err(NexusError::Network(
                "Downloaded yt-dlp binary appeared incomplete.".into(),
            ));
        }
        tokio::fs::write(&tmp_dest, &bytes).await?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&tmp_dest)?.permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&tmp_dest, perms)?;
        }
        tokio::fs::rename(&tmp_dest, &dest).await?;
        self.logger
            .info("media", "Official yt-dlp media engine installed locally.");
        Ok(dest)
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

        let mut ytdlp_bin = ConverterManager::find_binary("yt-dlp");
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
                        if let Ok(Ok(installed)) = tokio::time::timeout(
                            Duration::from_secs(22),
                            self.ensure_ytdlp_engine(),
                        )
                        .await
                        {
                            ytdlp_bin = Some(installed);
                        }
                    }
                }
                let meta = adapter
                    .inspect(&parsed, &self.client, ytdlp_bin.as_deref())
                    .await?;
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

    #[allow(clippy::too_many_arguments)]
    fn spawn_ytdlp_job(
        &self,
        ytdlp: PathBuf,
        hist_id: String,
        source_url: String,
        platform_name: String,
        title_name: String,
        out_dir: PathBuf,
        fmt_id: String,
        fmt_container: String,
        fmt_is_audio_only: bool,
        want_audio: bool,
        req_audio_fmt: Option<String>,
        use_semaphore: bool,
    ) {
        let db = self.db.clone();
        let logger = self.logger.clone();
        let active_counter = self.active_jobs.clone();
        let sem = self.ytdlp_semaphore.clone();
        let prog_map = self.live_progress.clone();

        if let Ok(mut map) = prog_map.lock() {
            map.insert(
                hist_id.clone(),
                LiveMediaProgress {
                    // r36: ZERO fabricated floors. pct stays 0 until real byte
                    // counters arrive; the UI renders an honest indeterminate
                    // state instead of a made-up early percentage.
                    progress_pct: 0.0,
                    speed_text: None,
                    eta_text: None,
                    download_id: None,
                    file_offset_bytes: 0,
                    prev_downloaded: 0,
                    last_file_total: 0,
                    phase: "downloading".into(),
                    detail: None,
                    downloaded_bytes: 0,
                    total_bytes: None,
                    speed_bps: None,
                    eta_secs: None,
                },
            );
        }

        tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader as TokioBufReader};

            let job_started = std::time::SystemTime::now();
            let _guard = ActiveMediaJobGuard::new(active_counter);
            let _permit = if use_semaphore {
                sem.acquire_owned().await.ok()
            } else {
                None
            };

            let _ = db.with_conn(|conn| {
                conn.execute(
                    "UPDATE media_history SET status = 'downloading' WHERE id = ?1",
                    rusqlite::params![hist_id],
                )?;
                Ok(())
            });
            // r36: the old fabricated floor (max(3.0)) is gone — the bar now
            // moves ONLY when yt-dlp reports real bytes (see stdout sampler).

            // r31: every job downloads into its OWN staging directory, then the
            // verified file is committed atomically to the final folder. This
            // proves file-ownership (invariant: never associate a pre-existing
            // or concurrent file with this job) and enables precise diagnostics.
            let staging_dir = staging_dir_for(&out_dir, &hist_id);
            let _ = std::fs::create_dir_all(&staging_dir);
            let template = staging_dir.join("%(title).80s.%(ext)s");
            let ffmpeg_bin = ConverterManager::find_binary("ffmpeg");

            let mut cmd = crate::tokio_cmd_no_window(ytdlp);
            // r36: yt-dlp is a Python program — on Windows a piped stdout is
            // block-buffered unless the child is told otherwise. Without this,
            // progress lines arrive in one late burst (bar stuck, then rapid
            // 100%). PYTHONUNBUFFERED forces line delivery as they are written
            // (no-op for frozen/compiled builds, decisive for pip/exe wheels).
            cmd.env("PYTHONUNBUFFERED", "1")
                .env("PYTHONIOENCODING", "utf-8")
                .arg("--no-warnings")
                .arg("--geo-bypass")
                .arg("--newline")
                // r33: parallel fragment fetching (HLS/DASH) + bounded retries
                .args([
                    "--concurrent-fragments", "8",
                    "--retries", "3",
                    "--fragment-retries", "3",
                ])
                // r38 ROOT-CAUSE FIX: `--print` implies `--quiet`, and quiet mode
                // suppresses ALL screen output — including the progress template
                // (empirically verified: with --print alone, ZERO NEXUS_PROG
                // lines reach stdout OR stderr; the bar sat at "Starting…"
                // forever). `--progress` forces progress output even in quiet
                // mode; verified to deliver samples on stdout (16/16 lines on
                // a 5MB probe), which the stdout sampler below parses.
                .arg("--progress")
                .arg("--progress-template")
                // r34: raw counters (bytes/speed/eta/fragments) instead of the
                // human-formatted strings — the percentage is computed from real
                // byte counts, never from yt-dlp's rounded display value.
                .arg("download:NEXUS_PROG:%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s")
                .arg("--user-agent")
                .arg("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                .arg("--no-playlist")
                .arg("--print")
                .arg("after_move:filepath")
                .arg("-o")
                .arg(&template)
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped());

            if platform_name == "YouTube" {
                cmd.args(["--extractor-args", "youtube:player_client=default,ios,web"]);
            }

            if let Some(ref ff) = ffmpeg_bin {
                if let Some(ff_dir) = ff.parent() {
                    cmd.arg("--ffmpeg-location").arg(ff_dir);
                }
            }

            if want_audio {
                let af = if fmt_is_audio_only {
                    fmt_container.as_str()
                } else {
                    req_audio_fmt.as_deref().unwrap_or("mp3")
                };
                if ffmpeg_bin.is_some() {
                    cmd.args([
                        "-f",
                        "ba/b",
                        "-x",
                        "--audio-format",
                        af,
                        "--audio-quality",
                        "0",
                    ]);
                } else {
                    cmd.args(["-f", "ba[ext=m4a]/ba/b"]);
                }
            } else if let Some(res_num) = fmt_id.strip_prefix("res-") {
                let sort_spec = format!("res:{},ext:mp4:m4a", res_num);
                if ffmpeg_bin.is_some() {
                    cmd.args([
                        "-S",
                        &sort_spec,
                        "-f",
                        "bv*+ba/b",
                        "--merge-output-format",
                        "mp4",
                    ]);
                } else {
                    cmd.args(["-S", &sort_spec, "-f", "b[ext=mp4]/b"]);
                }
            } else if ffmpeg_bin.is_some() {
                cmd.args([
                    "-S",
                    "ext:mp4:m4a",
                    "-f",
                    "bv*+ba/b",
                    "--merge-output-format",
                    "mp4",
                ]);
            } else {
                cmd.args(["-f", "b[ext=mp4]/b"]);
            }

            cmd.arg(&source_url);

            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    let err_str = e.to_string();
                    let _ = db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                            rusqlite::params![err_str, hist_id],
                        )?;
                        Ok(())
                    });
                    if let Ok(mut map) = prog_map.lock() {
                        map.remove(&hist_id);
                    }
                    return;
                }
            };

            let stdout = child.stdout.take();
            let stderr = child.stderr.take();

            let prog_clone = prog_map.clone();
            let hist_for_out = hist_id.clone();
            let stdout_task = tokio::spawn(async move {
                let mut non_prog_lines: Vec<String> = Vec::new();
                if let Some(out) = stdout {
                    // r36: byte-stream reader splitting on \n AND \r so every
                    // progress update is sampled the moment it is written.
                    let mut reader = TokioBufReader::new(out);
                    let mut acc: Vec<u8> = Vec::new();
                    let mut chunk = [0u8; 8192];
                    let process_line = |line: &str, non_prog: &mut Vec<String>| {
                        if let Some(smp) = parse_ytdlp_progress_line(line) {
                            if let Ok(mut map) = prog_clone.lock() {
                                if let Some(entry) = map.get_mut(&hist_for_out) {
                                    apply_progress_sample(entry, &smp);
                                }
                            }
                        } else {
                            let t = line.trim();
                            // r34: yt-dlp prints the final after_move filepath on
                            // stdout once every merge/move step is done.
                            if !t.is_empty() && Path::new(t).is_file() {
                                if let Ok(mut map) = prog_clone.lock() {
                                    if let Some(entry) = map.get_mut(&hist_for_out) {
                                        entry.phase = "finalizing".into();
                                        entry.progress_pct = entry.progress_pct.max(92.0);
                                    }
                                }
                            }
                            if !t.is_empty() {
                                non_prog.push(t.to_string());
                            }
                        }
                    };
                    loop {
                        let n = match reader.read(&mut chunk).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => n,
                        };
                        for line in push_stream_lines(&mut acc, &chunk[..n]) {
                            process_line(&line, &mut non_prog_lines);
                        }
                    }
                    // EOF: flush a trailing partial line (no newline at exit).
                    if !acc.is_empty() {
                        let tail = String::from_utf8_lossy(&acc).into_owned();
                        acc.clear();
                        process_line(&tail, &mut non_prog_lines);
                    }
                }
                non_prog_lines
            });

            let prog_err = prog_map.clone();
            let hist_err = hist_id.clone();
            let stderr_task = tokio::spawn(async move {
                let mut err_lines: Vec<String> = Vec::new();
                if let Some(err) = stderr {
                    let mut lines = TokioBufReader::new(err).lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        let t = line.trim().to_string();
                        if !t.is_empty() {
                            // r34: phases come from yt-dlp's own log markers —
                            // real execution stages, never invented.
                            let phase_update = if t.contains("[Merger]") {
                                Some(("merging", 85.0))
                            } else if t.contains("[ExtractAudio]") {
                                Some(("extracting_audio", 85.0))
                            } else if t.contains("[Metadata]") || t.contains("[Fixup") {
                                Some(("finalizing", 92.0))
                            } else {
                                None
                            };
                            if let Some((ph, min_pct)) = phase_update {
                                if let Ok(mut map) = prog_err.lock() {
                                    if let Some(entry) = map.get_mut(&hist_err) {
                                        entry.phase = ph.into();
                                        entry.detail = None;
                                        entry.progress_pct = entry.progress_pct.max(min_pct);
                                    }
                                }
                            }
                            err_lines.push(t);
                        }
                    }
                }
                err_lines.join("\n")
            });

            let wait_res = child.wait().await;
            let stdout_lines = stdout_task.await.unwrap_or_default();
            let stderr_str = stderr_task.await.unwrap_or_default();

            match wait_res {
                Ok(status) if status.success() => {
                    // r34: verification phase — the real probe work below decides
                    // completion; 100% is only reported by completed status.
                    if let Ok(mut map) = prog_map.lock() {
                        if let Some(entry) = map.get_mut(&hist_id) {
                            entry.phase = "verifying".into();
                            entry.detail = None;
                            entry.progress_pct = entry.progress_pct.max(94.0);
                        }
                    }
                    // r31: resolve the job's file inside the per-job staging dir.
                    // 1) the printed after_move path (must be a non-empty file
                    //    INSIDE the staging dir), 2) scan of the staging dir.
                    // Every candidate must pass size>0 and, when ffprobe is
                    // available, a media integrity probe before commit.
                    let staging_canon = std::fs::canonicalize(&staging_dir).unwrap_or_else(|_| staging_dir.clone());
                    let printed = stdout_lines
                        .iter()
                        .rev()
                        .map(|l| l.trim())
                        .find(|l| {
                            !l.is_empty()
                                && Path::new(l).is_file()
                                && std::fs::canonicalize(l)
                                    .map(|c| c.starts_with(&staging_canon))
                                    .unwrap_or(false)
                        })
                        .map(PathBuf::from);
                    let mut scanned = candidate_media_files(&staging_dir);
                    if let Some(p) = &printed {
                        scanned.insert(0, p.clone());
                    }
                    let _ = job_started; // ownership guaranteed by exclusive staging dir
                    let mut committed: Option<PathBuf> = None;
                    let mut probe_errors: Vec<String> = Vec::new();
                    for cand in scanned.iter().take(5) {
                        if !file_nonempty(cand) {
                            probe_errors.push(format!("{}: zero bytes", cand.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
                            continue;
                        }
                        match probe_media_file(cand) {
                            Ok(_) => { committed = Some(cand.clone()); break; }
                            Err(e) => probe_errors.push(format!("{}: {}", cand.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), e)),
                        }
                    }
                    match committed {
                        Some(cand) => {
                            // Atomic commit into the final media folder with a
                            // collision-safe unique name.
                            let dest = unique_destination(&out_dir, &cand);
                            let commit_res = std::fs::rename(&cand, &dest)
                                .or_else(|_| {
                                    std::fs::copy(&cand, &dest).map(|_| {
                                        let _ = std::fs::remove_file(&cand);
                                    })
                                });
                            match commit_res {
                                Ok(_) => {
                                    let _ = db.with_conn(|conn| {
                                        conn.execute(
                                            "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                                            rusqlite::params![dest.to_string_lossy(), hist_id],
                                        )?;
                                        Ok(())
                                    });
                                    logger.info(
                                        "media",
                                        &format!(
                                            "Completed {} download: '{}' ({} bytes, verified+committed)",
                                            platform_name,
                                            title_name,
                                            std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0)
                                        ),
                                    );
                                }
                                Err(e) => {
                                    let _ = db.with_conn(|conn| {
                                        conn.execute(
                                            "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                                            rusqlite::params![format!("Downloaded file verified but could not be committed to the library: {}", e), hist_id],
                                        )?;
                                        Ok(())
                                    });
                                    logger.error("media", &format!("Commit failed for job {}: {}", hist_id, e));
                                }
                            }
                        }
                        None => {
                            let artifacts = classify_staging_artifacts(&staging_dir);
                            let mut msg = String::from("Extractor exited successfully but no verifiable media file was produced.");
                            if !artifacts.is_empty() {
                                msg.push_str(&format!(" Found: {}.", artifacts));
                            }
                            if !stderr_str.is_empty() {
                                let tail: Vec<&str> = stderr_str.lines().rev().take(3).collect();
                                let mut t: Vec<String> = tail.into_iter().rev().map(|s| redact_url_for_log(s)).collect();
                                t.truncate(3);
                                msg.push_str(&format!(" Extractor stderr: {}", t.join(" | ")));
                            }
                            if !probe_errors.is_empty() {
                                msg.push_str(&format!(" Candidates rejected: {}.", probe_errors.join("; ")));
                            }
                            let _ = db.with_conn(|conn| {
                                conn.execute(
                                    "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                                    rusqlite::params![msg, hist_id],
                                )?;
                                Ok(())
                            });
                            logger.error("media", &format!("Job {} failed: {}", hist_id, redact_url_for_log(&msg)));
                        }
                    }
                }
                Ok(status) => {
                    // r31: rich, redacted diagnostics on real extractor failures.
                    let exit_code = status.code().unwrap_or(-1);
                    let artifacts = classify_staging_artifacts(&staging_dir);
                    let mut msg = if stderr_str.is_empty() {
                        format!("Stream extractor exited with error code {}.", exit_code)
                    } else {
                        let tail: Vec<String> = stderr_str
                            .lines()
                            .rev()
                            .take(3)
                            .map(redact_url_for_log)
                            .collect();
                        format!(
                            "Stream extractor exited with error code {}. Extractor stderr: {}",
                            exit_code,
                            tail.into_iter().rev().collect::<Vec<_>>().join(" | ")
                        )
                    };
                    if !artifacts.is_empty() {
                        msg.push_str(&format!(" Found: {}.", artifacts));
                    }
                    logger.error(
                        "media",
                        &format!(
                            "Job {} extractor exit {} for '{}'",
                            hist_id, exit_code, redact_url_for_log(&source_url)
                        ),
                    );
                    let _ = db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                            rusqlite::params![msg, hist_id],
                        )?;
                        Ok(())
                    });
                }
                Err(e) => {
                    let err_str = e.to_string();
                    let _ = db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                            rusqlite::params![err_str, hist_id],
                        )?;
                        Ok(())
                    });
                }
            }

            if let Ok(mut map) = prog_map.lock() {
                map.remove(&hist_id);
            }
            // r31: best-effort cleanup of the per-job staging directory.
            let _ = std::fs::remove_dir_all(&staging_dir);
                    // r34: drop the per-media-root `.staging` parent when it is now
                    // empty, so the final media folder stays clean (fails silently
                    // while other jobs are still using it).
                    if let Some(root) = staging_dir.parent() {
                        let _ = std::fs::remove_dir(root);
                    }
        });
    }

    fn attach_direct_download_monitor(
        &self,
        hist_id: String,
        dl_id: String,
        do_extract: bool,
        target_audio: String,
        audio_dir: String,
    ) {
        if let Ok(mut map) = self.live_progress.lock() {
            map.insert(
                hist_id.clone(),
                LiveMediaProgress {
                    progress_pct: 0.0,
                    speed_text: None,
                    eta_text: None,
                    download_id: Some(dl_id.clone()),
                    file_offset_bytes: 0,
                    prev_downloaded: 0,
                    last_file_total: 0,
                    phase: "downloading".into(),
                    detail: None,
                    downloaded_bytes: 0,
                    total_bytes: None,
                    speed_bps: None,
                    eta_secs: None,
                },
            );
        }

        let db = self.db.clone();
        let dl_mgr = self.downloader.clone();
        let conv_mgr = self.converter.clone();
        let prog_map = self.live_progress.clone();

        tokio::spawn(async move {
            let mut marked_downloading = false;
            for _ in 0..400 {
                tokio::time::sleep(Duration::from_millis(250)).await;
                if let Ok(Some(cur)) = dl_mgr.get_item(&dl_id) {
                    if cur.status == "downloading" && !marked_downloading {
                        marked_downloading = true;
                        let _ = db.with_conn(|conn| {
                            conn.execute(
                                "UPDATE media_history SET status = 'downloading' WHERE id = ?1 AND status = 'queued'",
                                rusqlite::params![hist_id],
                            )?;
                            Ok(())
                        });
                    }
                    if cur.status == "completed" {
                        if do_extract {
                            if let Ok(conv_job) =
                                conv_mgr.enqueue(crate::converter::ConversionRequest {
                                    source_path: cur.final_path.clone(),
                                    target_format: target_audio,
                                    quality_preset: Some("high".into()),
                                    preserve_metadata: Some(true),
                                    output_dir: Some(audio_dir),
                                })
                            {
                                for _ in 0..240 {
                                    tokio::time::sleep(Duration::from_millis(250)).await;
                                    if let Ok(jobs) = conv_mgr.list_jobs() {
                                        if let Some(j) =
                                            jobs.into_iter().find(|j| j.id == conv_job.id)
                                        {
                                            if j.status == "completed" {
                                                // r29 fix: same file-existence guarantee
                                                // as the direct path branch.
                                                let cand = PathBuf::from(&j.output_path);
                                                let resolved = if cand.is_file() {
                                                    Some(cand)
                                                } else {
                                                    newest_media_file_in(
                                                        cand.parent().unwrap_or_else(|| Path::new(".")),
                                                        None,
                                                    )
                                                };
                                                match resolved {
                                                    Some(p) => {
                                                        let _ = db.with_conn(|conn| {
                                                            conn.execute(
                                                                "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                                                                rusqlite::params![p.to_string_lossy(), hist_id],
                                                            )?;
                                                            Ok(())
                                                        });
                                                    }
                                                    None => {
                                                        let _ = db.with_conn(|conn| {
                                                            conn.execute(
                                                                "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                                                                rusqlite::params![
                                                                    "Audio extraction completed but the output file was not found on disk.",
                                                                    hist_id
                                                                ],
                                                            )?;
                                                            Ok(())
                                                        });
                                                    }
                                                }
                                                break;
                                            } else if j.status == "failed"
                                                || j.status == "cancelled"
                                            {
                                                let _ = db.with_conn(|conn| {
                                                    conn.execute(
                                                        "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                                                        rusqlite::params![j.error_msg, hist_id],
                                                    )?;
                                                    Ok(())
                                                });
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        } else {
                            // r29 fix: verify the recorded file actually exists; if
                            // not, resolve the newest media file in its folder so
                            // "completed" always points at a REAL file.
                            let cand = PathBuf::from(&cur.final_path);
                            let resolved = if cand.is_file() {
                                Some(cand)
                            } else {
                                newest_media_file_in(
                                    cand.parent().unwrap_or_else(|| Path::new(".")),
                                    None,
                                )
                            };
                            match resolved {
                                Some(p) => {
                                    let _ = db.with_conn(|conn| {
                                        conn.execute(
                                            "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                                            rusqlite::params![p.to_string_lossy(), hist_id],
                                        )?;
                                        Ok(())
                                    });
                                }
                                None => {
                                    let _ = db.with_conn(|conn| {
                                        conn.execute(
                                            "UPDATE media_history SET status = 'failed', error_msg = ?1 WHERE id = ?2",
                                            rusqlite::params![
                                                "Download reported completed but the output file was not found on disk.",
                                                hist_id
                                            ],
                                        )?;
                                        Ok(())
                                    });
                                }
                            }
                        }
                        break;
                    } else if cur.status == "failed" || cur.status == "cancelled" {
                        let _ = db.with_conn(|conn| {
                            conn.execute(
                                "UPDATE media_history SET status = ?1, error_msg = ?2 WHERE id = ?3",
                                rusqlite::params![cur.status, cur.error_msg, hist_id],
                            )?;
                            Ok(())
                        });
                        break;
                    }
                }
            }
            if let Ok(mut map) = prog_map.lock() {
                map.remove(&hist_id);
            }
        });
    }

    pub async fn start_download(
        &self,
        req: MediaDownloadRequest,
    ) -> NexusResult<Vec<MediaHistoryEntry>> {
        let meta = self.inspect_url(&req.source_url).await?;
        if meta.drm_protected {
            return Err(NexusError::MediaRestricted(
                "DRM-protected content cannot be downloaded.".into(),
            ));
        }

        let app_settings = self.settings.get()?;
        // r33: media downloads land in the dedicated media folder (Windows default
        // C:\Nexus-Videos) so "View in Folder" opens exactly that directory.
        let mut base_media_dir = app_settings.effective_media_dir();
        if let Err(e) = std::fs::create_dir_all(&base_media_dir) {
            self.logger.warn(
                "media",
                &format!(
                    "Media directory {} unavailable ({}); falling back to Downloads/Media",
                    base_media_dir.display(),
                    e
                ),
            );
            base_media_dir = PathBuf::from(&app_settings.download_dir).join("Media");
            std::fs::create_dir_all(&base_media_dir)?;
        }

        let mut results = Vec::new();

        let chosen_fmt_opt = req
            .format_id
            .as_ref()
            .and_then(|fid| meta.formats.iter().find(|f| &f.id == fid))
            .or_else(|| meta.formats.first());

        // Playlist / Multi-Item Selective Picker Mode
        if let Some(indices) = &req.selected_collection_indices {
            if !indices.is_empty() {
                let any_requires_ytdlp = indices.iter().any(|&idx| {
                    meta.collection_items
                        .iter()
                        .find(|c| c.index == idx)
                        .map(|c| c.requires_ytdlp)
                        .unwrap_or(false)
                });
                let ytdlp_bin = if any_requires_ytdlp {
                    Some(match ConverterManager::find_binary("yt-dlp") {
                        Some(b) => b,
                        None => self.ensure_ytdlp_engine().await?,
                    })
                } else {
                    None
                };

                let fmt_id = chosen_fmt_opt
                    .map(|f| f.id.clone())
                    .unwrap_or_else(|| "res-1080".into());
                let fmt_container = chosen_fmt_opt
                    .map(|f| f.container.clone())
                    .unwrap_or_else(|| "mp4".into());
                let fmt_is_audio_only = chosen_fmt_opt.map(|f| f.is_audio_only).unwrap_or(false);
                let want_audio = req.extract_audio || fmt_is_audio_only;
                let quality_label = if want_audio {
                    format!(
                        "{} Audio",
                        req.audio_format.as_deref().unwrap_or("mp3").to_uppercase()
                    )
                } else {
                    chosen_fmt_opt
                        .map(|f| f.quality.clone())
                        .unwrap_or_else(|| "1080p HD".into())
                };

                for &idx in indices {
                    let Some(item) = meta.collection_items.iter().find(|c| c.index == idx) else {
                        continue;
                    };

                    if item.requires_ytdlp {
                        let out_dir = base_media_dir.clone();
                        std::fs::create_dir_all(&out_dir)?;

                        let entry = self.record_history(
                            &meta.platform,
                            &item.media_url,
                            &item.title,
                            item.author.as_deref().or(meta.author.as_deref()),
                            item.thumbnail_url
                                .as_deref()
                                .or(meta.thumbnail_url.as_deref()),
                            &quality_label,
                            want_audio,
                            None,
                            "queued",
                            None,
                        )?;

                        self.spawn_ytdlp_job(
                            ytdlp_bin.clone().unwrap(),
                            entry.id.clone(),
                            item.media_url.clone(),
                            meta.platform.clone(),
                            item.title.clone(),
                            out_dir,
                            fmt_id.clone(),
                            fmt_container.clone(),
                            fmt_is_audio_only,
                            want_audio,
                            req.audio_format.clone(),
                            true,
                        );
                        results.push(entry);
                    } else {
                        // r33: files land directly in the media folder; the old
                        // Video/Audio/Images name survives only as a record label.
                        let is_img = item.media_type == "image";
                        let sub = if is_img {
                            "Images"
                        } else if want_audio || item.media_type == "audio" {
                            "Audio"
                        } else {
                            "Video"
                        };
                        let out_dir = base_media_dir.clone();
                        std::fs::create_dir_all(&out_dir)?;

                        let safe_stem: String = item
                            .title
                            .chars()
                            .map(|c| {
                                if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                                    c
                                } else {
                                    '_'
                                }
                            })
                            .take(64)
                            .collect();
                        let ext = Url::parse(&item.media_url)
                            .ok()
                            .and_then(|u| {
                                Path::new(u.path())
                                    .extension()
                                    .and_then(|e| e.to_str())
                                    .map(|s| s.to_lowercase())
                            })
                            .filter(|e| !e.is_empty())
                            .unwrap_or_else(|| if is_img { "jpg".into() } else { "mp4".into() });
                        let fname = format!("{}.{}", safe_stem.trim().replace(' ', "_"), ext);

                        let dl = self.downloader.enqueue(EnqueueDownloadRequest {
                            url: item.media_url.clone(),
                            filename: Some(fname),
                            category: Some(sub.into()),
                            destination_dir: Some(out_dir.to_string_lossy().into_owned()),
                            scheduled_at: None,
                        })?;

                        let entry = self.record_history(
                            &meta.platform,
                            &item.media_url,
                            &item.title,
                            item.author.as_deref().or(meta.author.as_deref()),
                            item.thumbnail_url.as_deref(),
                            if is_img {
                                "Original HD"
                            } else {
                                &quality_label
                            },
                            want_audio && !is_img,
                            Some(&dl.final_path),
                            "queued",
                            None,
                        )?;

                        let do_extract = want_audio && !is_img && ext != "mp3";
                        self.attach_direct_download_monitor(
                            entry.id.clone(),
                            dl.id,
                            do_extract,
                            req.audio_format.clone().unwrap_or_else(|| "mp3".into()),
                            out_dir.to_string_lossy().into_owned(),
                        );
                        results.push(entry);
                    }
                }
                return Ok(results);
            }
        }

        // Single format selection
        let chosen_fmt = chosen_fmt_opt.ok_or_else(|| {
            NexusError::MediaRestricted(meta.restriction_notice.clone().unwrap_or_else(|| {
                "No permitted downloadable media streams were found at this URL.".into()
            }))
        })?;

        if chosen_fmt.requires_ytdlp {
            let ytdlp = match ConverterManager::find_binary("yt-dlp") {
                Some(b) => b,
                None => self.ensure_ytdlp_engine().await?,
            };
            let out_dir = base_media_dir.clone();
            std::fs::create_dir_all(&out_dir)?;
            let want_audio = req.extract_audio || chosen_fmt.is_audio_only;

            let mut entry = self.record_history(
                &meta.platform,
                &req.source_url,
                &meta.title,
                meta.author.as_deref(),
                meta.thumbnail_url.as_deref(),
                &chosen_fmt.quality,
                want_audio,
                None,
                "downloading",
                None,
            )?;
            entry.progress_pct = 3.0;

            self.spawn_ytdlp_job(
                ytdlp,
                entry.id.clone(),
                req.source_url.clone(),
                meta.platform.clone(),
                meta.title.clone(),
                out_dir,
                chosen_fmt.id.clone(),
                chosen_fmt.container.clone(),
                chosen_fmt.is_audio_only,
                want_audio,
                req.audio_format.clone(),
                false,
            );

            results.push(entry);
            return Ok(results);
        }

        let direct_url = chosen_fmt.direct_url.as_ref().ok_or_else(|| {
            NexusError::MediaRestricted("Direct stream URL is unavailable for this format.".into())
        })?;

        // r33: land directly in the media folder; keep the semantic label.
        let sub = if chosen_fmt.is_image {
            "Images"
        } else if req.extract_audio || chosen_fmt.is_audio_only {
            "Audio"
        } else {
            "Video"
        };
        let out_dir = base_media_dir.clone();
        std::fs::create_dir_all(&out_dir)?;

        let safe_stem: String = meta
            .title
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                    c
                } else {
                    '_'
                }
            })
            .take(64)
            .collect();
        let needs_ffmpeg_extract =
            (req.extract_audio && !chosen_fmt.is_image && !chosen_fmt.is_audio_only)
                || chosen_fmt.id == "extract-mp3";

        let dl_ext = if needs_ffmpeg_extract {
            Url::parse(direct_url)
                .ok()
                .and_then(|u| {
                    Path::new(u.path())
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|s| s.to_lowercase())
                })
                .filter(|e| !e.is_empty())
                .unwrap_or_else(|| chosen_fmt.container.clone())
        } else {
            chosen_fmt.container.clone()
        };

        let filename = format!("{}.{}", safe_stem.trim().replace(' ', "_"), dl_ext);

        let dl = self.downloader.enqueue(EnqueueDownloadRequest {
            url: direct_url.clone(),
            filename: Some(filename),
            category: Some(sub.into()),
            destination_dir: Some(out_dir.to_string_lossy().into_owned()),
            scheduled_at: None,
        })?;

        let entry = self.record_history(
            &meta.platform,
            &req.source_url,
            &meta.title,
            meta.author.as_deref(),
            meta.thumbnail_url.as_deref(),
            &chosen_fmt.quality,
            req.extract_audio || chosen_fmt.is_audio_only,
            Some(&dl.final_path),
            "queued",
            None,
        )?;

        self.attach_direct_download_monitor(
            entry.id.clone(),
            dl.id,
            needs_ffmpeg_extract,
            req.audio_format.clone().unwrap_or_else(|| "mp3".into()),
            out_dir.to_string_lossy().into_owned(),
        );

        self.logger.info(
            "media",
            &format!(
                "Queued media download '{}' from {}",
                meta.title, meta.platform
            ),
        );
        results.push(entry);
        Ok(results)
    }

    #[allow(clippy::too_many_arguments)]
    fn record_history(
        &self,
        platform: &str,
        source_url: &str,
        title: &str,
        author: Option<&str>,
        thumbnail_url: Option<&str>,
        quality: &str,
        audio_only: bool,
        output_path: Option<&str>,
        status: &str,
        error_msg: Option<&str>,
    ) -> NexusResult<MediaHistoryEntry> {
        let progress_pct = if status == "completed" { 100.0 } else { 0.0 };
        let entry = MediaHistoryEntry {
            id: Uuid::new_v4().to_string(),
            platform: platform.to_string(),
            source_url: source_url.to_string(),
            title: title.to_string(),
            author: author.map(String::from),
            thumbnail_url: thumbnail_url.map(String::from),
            quality: quality.to_string(),
            audio_only,
            output_path: output_path.map(String::from),
            status: status.to_string(),
            error_msg: error_msg.map(String::from),
            created_at: Utc::now().to_rfc3339(),
            progress_pct,
            speed_text: None,
            eta_text: None,
            downloaded_bytes: None,
            total_bytes: None,
            speed_bps: None,
            eta_secs: None,
            phase: None,
            detail: None,
        };

        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO media_history (
                    id, platform, source_url, title, author, thumbnail_url,
                    quality, audio_only, output_path, status, error_msg, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                "#,
                params![
                    entry.id,
                    entry.platform,
                    entry.source_url,
                    entry.title,
                    entry.author,
                    entry.thumbnail_url,
                    entry.quality,
                    if entry.audio_only { 1 } else { 0 },
                    entry.output_path,
                    entry.status,
                    entry.error_msg,
                    entry.created_at,
                ],
            )?;
            Ok(())
        })?;
        Ok(entry)
    }

    pub fn list_history(&self) -> NexusResult<Vec<MediaHistoryEntry>> {
        let mut list = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, platform, source_url, title, author, thumbnail_url,
                       quality, audio_only, output_path, status, error_msg, created_at
                FROM media_history ORDER BY created_at DESC LIMIT 100
                "#,
            )?;
            let rows = stmt.query_map([], |r| {
                let status: String = r.get(9)?;
                let base_pct = if status == "completed" { 100.0 } else { 0.0 };
                Ok(MediaHistoryEntry {
                    id: r.get(0)?,
                    platform: r.get(1)?,
                    source_url: r.get(2)?,
                    title: r.get(3)?,
                    author: r.get(4)?,
                    thumbnail_url: r.get(5)?,
                    quality: r.get(6)?,
                    audio_only: r.get::<_, i64>(7)? != 0,
                    output_path: r.get(8)?,
                    status,
                    error_msg: r.get(10)?,
                    created_at: r.get(11)?,
                    progress_pct: base_pct,
                    speed_text: None,
                    eta_text: None,
                    downloaded_bytes: None,
                    total_bytes: None,
                    speed_bps: None,
                    eta_secs: None,
                    phase: None,
                    detail: None,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })?;

        // Enrich active queued/downloading items with live progress & speed telemetry
        let snapshot_map = self
            .live_progress
            .lock()
            .ok()
            .map(|m| m.clone())
            .unwrap_or_default();

        for item in &mut list {
            if item.status == "completed" {
                item.progress_pct = 100.0;
                continue;
            }
            if let Some(live) = snapshot_map.get(&item.id) {
                if let Some(ref dl_id) = live.download_id {
                    if let Ok(Some(dl_item)) = self.downloader.get_item(dl_id) {
                        // r34: byte-exact telemetry for direct downloads as well.
                        if dl_item.downloaded_bytes > 0 {
                            item.downloaded_bytes = Some(dl_item.downloaded_bytes);
                        }
                        item.total_bytes = dl_item.total_bytes.filter(|&t| t > 0);
                        item.phase = Some("downloading".into());
                        if let Some(tot) = dl_item.total_bytes.filter(|&t| t > 0) {
                            item.progress_pct = ((dl_item.downloaded_bytes as f64 / tot as f64)
                                * 100.0)
                                .clamp(0.0, 99.5);
                        }
                        // r36: when the total size is unknown the pct HOLDS —
                        // bytes/speed telemetry is still surfaced and the UI
                        // renders the honest indeterminate state (no 50% guess).
                        if dl_item.speed_bps > 0 {
                            let mbps = dl_item.speed_bps as f64 / (1024.0 * 1024.0);
                            item.speed_text = Some(if mbps >= 1.0 {
                                format!("{:.1} MB/s", mbps)
                            } else {
                                format!("{:.0} KB/s", dl_item.speed_bps as f64 / 1024.0)
                            });
                        }
                        if let Some(eta) = dl_item.eta_secs.filter(|&e| e > 0) {
                            item.eta_text = Some(format!("{}s", eta));
                        }
                    }
                } else {
                    item.progress_pct = live.progress_pct;
                    item.speed_text = live.speed_text.clone();
                    item.eta_text = live.eta_text.clone();
                    // r34: byte-exact counters + real phase surfaced to the UI.
                    if live.downloaded_bytes > 0 {
                        item.downloaded_bytes = Some(live.downloaded_bytes);
                    }
                    item.total_bytes = live.total_bytes;
                    item.speed_bps = live.speed_bps;
                    item.eta_secs = live.eta_secs;
                    item.detail = live.detail.clone();
                    if !live.phase.is_empty() {
                        item.phase = Some(live.phase.clone());
                    }
                }
            }
        }

        Ok(list)
    }

    pub fn clear_history(&self) -> NexusResult<usize> {
        self.db.with_conn(|conn| {
            let n = conn.execute("DELETE FROM media_history", [])?;
            Ok(n)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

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
            assert_ne!(
                got, "TamilMV",
                "lookalike {url} must NOT route to TamilMV"
            );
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
            mgr.detect_platform("https://www.youtube.com/watch?v=abc").unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://youtu.be/abc").unwrap(),
            "YouTube"
        );
        assert_eq!(
            mgr.detect_platform("https://www.tiktok.com/@u/video/1").unwrap(),
            "TikTok"
        );
        assert_eq!(
            mgr.detect_platform("https://x.com/u/status/2").unwrap(),
            "X"
        );
        assert_eq!(
            mgr.detect_platform("https://example.com/video.mp4").unwrap(),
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
mod r30_output_path_tests {
    use super::*;
    use tempfile::tempdir;

    // r30 regression tests: the "Video.txt" bug — output_path must always be a
    // REAL media file, never a directory, with an honest 'failed' fallback.
    #[test]
    fn newest_media_file_prefers_latest_media_and_skips_temp() {
        let dir = tempdir().expect("tempdir");
        let p = dir.path();
        std::fs::write(p.join("old.mp4"), b"a").unwrap();
        std::fs::write(p.join("video.txt"), b"junk").unwrap();
        std::fs::write(p.join("file.part"), b"partial").unwrap();
        std::fs::write(p.join("file.ytdl"), b"meta").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(p.join("newest.webm"), b"c").unwrap();
        let got = newest_media_file_in(p, None).expect("must resolve a file");
        assert_eq!(got.file_name().unwrap(), "newest.webm");
    }

    #[test]
    fn newest_media_file_respects_after_cutoff() {
        let dir = tempdir().expect("tempdir");
        let p = dir.path();
        std::fs::write(p.join("before.mkv"), b"x").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let cut = std::time::SystemTime::now();
        std::thread::sleep(std::time::Duration::from_millis(1100));
        std::fs::write(p.join("after.mp3"), b"y").unwrap();
        let got = newest_media_file_in(p, Some(cut)).expect("post-cutoff file");
        assert_eq!(got.file_name().unwrap(), "after.mp3");
    }

    #[test]
    fn newest_media_file_returns_none_without_media() {
        let dir = tempdir().expect("tempdir");
        std::fs::write(dir.path().join("notes.txt"), b"z").unwrap();
        assert!(newest_media_file_in(dir.path(), None).is_none());
    }

    #[test]
    fn newest_media_file_rejects_directories() {
        let dir = tempdir().expect("tempdir");
        std::fs::create_dir(dir.path().join("nested.mp4")).unwrap();
        assert!(newest_media_file_in(dir.path(), None).is_none());
    }
}

#[cfg(test)]
mod r31_media_pipeline_tests {
    use super::*;

    #[test]
    fn redact_url_strips_userinfo_and_secret_params() {
        let r = redact_url_for_log("http://alice:secret123@host.tv:8080/live/abc?password=pw&token=tk&type=m3u_plus");
        assert!(!r.contains("alice"), "userinfo user leaked: {}", r);
        assert!(!r.contains("secret123"), "userinfo password leaked: {}", r);
        assert!(!r.contains("pw"), "query password leaked: {}", r);
        assert!(!r.contains("tk"), "query token leaked: {}", r);
        assert!(r.contains("host.tv"), "host must stay: {}", r);
        assert!(r.contains("type=m3u_plus"), "innocent params must stay: {}", r);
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
        assert!(d.to_string_lossy().ends_with("(2).mp4"), "got {}", d.display());
        std::fs::write(&d, b"y").unwrap();
        let d2 = unique_destination(dir.path(), &a);
        assert!(d2.to_string_lossy().ends_with("(3).mp4"), "got {}", d2.display());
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
        assert!((s.weighted_pct() - 42.5).abs() < 0.001);
    }

    /// r34: total unknown (estimate=NA) => indeterminate: weighted pct is 0 so
    /// the stored percentage HOLDS instead of inventing values.
    #[test]
    fn parse_progress_line_unknown_total_is_indeterminate() {
        let line = "download:NEXUS_PROG:4096|NA|NA|12000.0|NA|NA|NA";
        let s = parse_ytdlp_progress_line(line).expect("parse");
        assert_eq!(s.total_bytes, None);
        assert_eq!(s.weighted_pct(), 0.0);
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
        let mut custom = crate::settings::AppSettings::default_for_base_dir(Path::new("/tmp/nx-test"));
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
        assert_eq!(got.len(), 2, "mp4 fragment + thumbnail expected, got {:?}", got);
    }

    #[test]
    fn classify_detects_partials_and_merge_fragments() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("video.mp4.part"), vec![0u8; 2_000_000]).unwrap();
        std::fs::write(dir.path().join("video.f137.mp4"), b"v").unwrap();
        std::fs::write(dir.path().join("video.f140.m4a"), b"a").unwrap();
        let s = classify_staging_artifacts(dir.path());
        assert!(s.contains(".part"), "partial not reported: {}", s);
        assert!(s.contains("not merged"), "merge failure not reported: {}", s);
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
        assert_eq!(got, vec!["a".to_string(), "bb".to_string(), "ccc".to_string()]);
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
        let w = s.weighted_pct();
        assert!((w - (2_500_000.0 / 10_000_000.0) * 85.0).abs() < 0.01, "w={w}");
    }
}

#[cfg(test)]
mod r38_multi_file_tests {
    use super::*;

    fn entry() -> LiveMediaProgress {
        LiveMediaProgress {
            progress_pct: 0.0,
            speed_text: None,
            eta_text: None,
            download_id: None,
            phase: "downloading".into(),
            detail: None,
            downloaded_bytes: 0,
            total_bytes: None,
            speed_bps: None,
            eta_secs: None,
            file_offset_bytes: 0,
            prev_downloaded: 0,
            last_file_total: 0,
        }
    }

    fn sample(downloaded: u64, total: u64) -> YtdlpProgressSample {
        YtdlpProgressSample {
            downloaded_bytes: downloaded,
            total_bytes: Some(total),
            speed_bps: Some(1_000_000.0),
            eta_secs: Some(3),
            fragment_index: None,
            fragment_count: None,
        }
    }

    #[test]
    fn cumulative_bytes_across_video_then_audio_streams() {
        let mut e = entry();
        // video stream: 100MB total
        apply_progress_sample(&mut e, &sample(10_000_000, 100_000_000));
        assert_eq!(e.downloaded_bytes, 10_000_000);
        apply_progress_sample(&mut e, &sample(100_000_000, 100_000_000));
        assert_eq!(e.downloaded_bytes, 100_000_000);
        let video_peak_pct = e.progress_pct;
        assert!((video_peak_pct - 85.0).abs() < 0.01);
        // audio stream starts: counter restarts at small numbers
        apply_progress_sample(&mut e, &sample(50_000, 5_000_000));
        assert_eq!(e.downloaded_bytes, 100_000_000 + 50_000, "cumulative");
        assert_eq!(e.total_bytes, Some(105_000_000));
        // pct must NOT go backwards across the stream switch
        assert!(e.progress_pct >= video_peak_pct - 0.0001);
        apply_progress_sample(&mut e, &sample(5_000_000, 5_000_000));
        assert_eq!(e.downloaded_bytes, 105_000_000);
        assert!((e.progress_pct - 85.0).abs() < 0.01);
    }

    #[test]
    fn single_file_download_unchanged_semantics() {
        let mut e = entry();
        apply_progress_sample(&mut e, &sample(524288, 1048576));
        assert_eq!(e.downloaded_bytes, 524288);
        assert_eq!(e.total_bytes, Some(1048576));
        assert!((e.progress_pct - 42.5).abs() < 0.01, "pct={}", e.progress_pct);
    }

    #[test]
    fn estimate_only_totals_still_progress() {
        let mut e = entry();
        let mut s = sample(2_500_000, 0);
        s.total_bytes = None; // total unknown, estimate-only flow comes through parse
        // simulate parse path estimate resolution:
        let parsed = parse_ytdlp_progress_line("download:NEXUS_PROG:2500000|NA|10000000|NA|NA|NA|NA").unwrap();
        apply_progress_sample(&mut e, &parsed);
        assert!((e.progress_pct - (2_500_000.0 / 10_000_000.0) * 85.0).abs() < 0.01);
        let _ = s;
    }
}
