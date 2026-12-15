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
}

#[derive(Debug, Clone, Default)]
struct LiveMediaProgress {
    progress_pct: f64,
    speed_text: Option<String>,
    eta_text: Option<String>,
    download_id: Option<String>,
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
    // For Instagram & Facebook (not generic localhost/direct test pages), try yt-dlp first when available
    if matches!(platform, "Instagram" | "Facebook") {
        if let Some(bin) = ytdlp_bin {
            if let Ok(meta) = inspect_with_ytdlp(platform, url, bin).await {
                return Ok(meta);
            }
        }
    }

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

    // Direct binary video / audio / image URL!
    if content_type.starts_with("video/")
        || content_type.starts_with("audio/")
        || content_type.starts_with("image/")
        || matches!(
            Path::new(url.path())
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase()
                .as_str(),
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
    {
        let fname = url
            .path_segments()
            .and_then(|mut s| s.next_back())
            .filter(|s| !s.is_empty())
            .unwrap_or("media_stream")
            .to_string();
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

fn parse_ytdlp_progress_line(line: &str) -> Option<(f64, Option<String>, Option<String>)> {
    let idx = line.find("NEXUS_PROG:")?;
    let payload = &line[idx + "NEXUS_PROG:".len()..];
    let mut parts = payload.split('|');
    let pct_raw = parts.next()?.trim().trim_end_matches('%').trim();
    let pct = pct_raw.parse::<f64>().ok()?.clamp(0.0, 100.0);
    let speed = parts
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "NA" && s != "Unknown");
    let eta = parts
        .next()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "NA" && s != "Unknown");
    Some((pct, speed, eta))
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
            ytdlp_semaphore: Arc::new(tokio::sync::Semaphore::new(2)),
            live_progress: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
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
                return adapter
                    .inspect(&parsed, &self.client, ytdlp_bin.as_deref())
                    .await;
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
                    progress_pct: if use_semaphore { 0.0 } else { 2.0 },
                    speed_text: None,
                    eta_text: None,
                    download_id: None,
                },
            );
        }

        tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, BufReader as TokioBufReader};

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
            if let Ok(mut map) = prog_map.lock() {
                if let Some(st) = map.get_mut(&hist_id) {
                    st.progress_pct = st.progress_pct.max(3.0);
                }
            }

            let template = out_dir.join("%(title).80s.%(ext)s");
            let ffmpeg_bin = ConverterManager::find_binary("ffmpeg");

            let mut cmd = crate::tokio_cmd_no_window(ytdlp);
            cmd.arg("--no-warnings")
                .arg("--geo-bypass")
                .arg("--newline")
                .arg("--progress-template")
                .arg("download:NEXUS_PROG:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s")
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
                    let mut lines = TokioBufReader::new(out).lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        if let Some((pct, spd, eta)) = parse_ytdlp_progress_line(&line) {
                            if let Ok(mut map) = prog_clone.lock() {
                                if let Some(entry) = map.get_mut(&hist_for_out) {
                                    entry.progress_pct = pct;
                                    if spd.is_some() {
                                        entry.speed_text = spd;
                                    }
                                    if eta.is_some() {
                                        entry.eta_text = eta;
                                    }
                                }
                            }
                        } else if !line.trim().is_empty() {
                            non_prog_lines.push(line.trim().to_string());
                        }
                    }
                }
                non_prog_lines
            });

            let stderr_task = tokio::spawn(async move {
                let mut err_lines: Vec<String> = Vec::new();
                if let Some(err) = stderr {
                    let mut lines = TokioBufReader::new(err).lines();
                    while let Ok(Some(line)) = lines.next_line().await {
                        if !line.trim().is_empty() {
                            err_lines.push(line.trim().to_string());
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
                    let printed_path = stdout_lines
                        .iter()
                        .rev()
                        .find(|l| Path::new(l.as_str()).exists())
                        .cloned()
                        .unwrap_or_else(|| out_dir.to_string_lossy().into_owned());

                    let _ = db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                            rusqlite::params![printed_path, hist_id],
                        )?;
                        Ok(())
                    });
                    logger.info(
                        "media",
                        &format!("Completed {} download: '{}'", platform_name, title_name),
                    );
                }
                Ok(_) => {
                    let msg = if stderr_str.is_empty() {
                        "Stream extractor exited with an error.".into()
                    } else {
                        stderr_str
                    };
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
                                                let _ = db.with_conn(|conn| {
                                                    conn.execute(
                                                        "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                                                        rusqlite::params![j.output_path, hist_id],
                                                    )?;
                                                    Ok(())
                                                });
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
                            let _ = db.with_conn(|conn| {
                                conn.execute(
                                    "UPDATE media_history SET status = 'completed', output_path = ?1 WHERE id = ?2",
                                    rusqlite::params![cur.final_path, hist_id],
                                )?;
                                Ok(())
                            });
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
        let base_media_dir = PathBuf::from(&app_settings.download_dir).join("Media");
        std::fs::create_dir_all(&base_media_dir)?;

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
                        let sub = if want_audio { "Audio" } else { "Video" };
                        let out_dir = base_media_dir.join(sub);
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
                        let is_img = item.media_type == "image";
                        let sub = if is_img {
                            "Images"
                        } else if want_audio || item.media_type == "audio" {
                            "Audio"
                        } else {
                            "Video"
                        };
                        let out_dir = base_media_dir.join(sub);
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
            let sub = if req.extract_audio || chosen_fmt.is_audio_only {
                "Audio"
            } else {
                "Video"
            };
            let out_dir = base_media_dir.join(sub);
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

        let sub = if chosen_fmt.is_image {
            "Images"
        } else if req.extract_audio || chosen_fmt.is_audio_only {
            "Audio"
        } else {
            "Video"
        };
        let out_dir = base_media_dir.join(sub);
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
                        if let Some(tot) = dl_item.total_bytes.filter(|&t| t > 0) {
                            item.progress_pct = ((dl_item.downloaded_bytes as f64 / tot as f64)
                                * 100.0)
                                .clamp(0.0, 99.5);
                        } else if dl_item.downloaded_bytes > 0 {
                            item.progress_pct = 50.0;
                        }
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
