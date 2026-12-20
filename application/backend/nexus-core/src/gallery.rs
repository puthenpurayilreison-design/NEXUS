//! Anonymous post enumeration. Only accept URL messages, never queue messages,
//! cookies, extractor headers or suggested filesystem paths from a post.
use crate::{
    converter::ConverterManager,
    error::{NexusError, NexusResult},
    media::{MediaCollectionItem, MediaFormatOption, MediaMetadata},
    media_jobs,
};
use serde_json::Value;
use std::{path::Path, time::Duration};
use url::Url;
const PRIVATE: &str = "This post is private or needs a login. NEXUS only downloads public posts.";
const MISSING: &str = "Install gallery-dl to read the public album.";
fn within(host: &str, domain: &str) -> bool {
    host == domain
        || host
            .strip_suffix(domain)
            .is_some_and(|prefix| prefix.ends_with('.'))
}
fn plain(u: &Url) -> bool {
    u.scheme() == "https" && u.port().is_none() && u.username().is_empty() && u.password().is_none()
}
pub(crate) fn site(u: &Url) -> Option<&'static str> {
    if !plain(u) {
        return None;
    }
    let h = u.host_str()?;
    let p = u.path();
    [
        ("instagram.com", "Instagram", p.starts_with("/p/")),
        ("pinterest.com", "Pinterest", p.starts_with("/pin/")),
        (
            "reddit.com",
            "Reddit",
            p.contains("/comments/") || p.starts_with("/gallery/"),
        ),
        (
            "tumblr.com",
            "Tumblr",
            p.contains("/post/")
                || p.split('/')
                    .nth(2)
                    .is_some_and(|x| x.parse::<u64>().is_ok()),
        ),
        (
            "imgur.com",
            "Imgur",
            p.starts_with("/a/") || p.starts_with("/gallery/"),
        ),
        ("x.com", "X", p.contains("/status/")),
        ("twitter.com", "X", p.contains("/status/")),
    ]
    .into_iter()
    .find(|(domain, _, post)| *post && within(h, domain))
    .map(|(_, name, _)| name)
}
fn asset(s: &str) -> Option<String> {
    let u = Url::parse(s).ok()?;
    let h = u.host_str()?;
    (plain(&u)
        && [
            "cdninstagram.com",
            "fbcdn.net",
            "pinimg.com",
            "redd.it",
            "redditmedia.com",
            "twimg.com",
            "tumblr.com",
            "imgur.com",
        ]
        .iter()
        .any(|d| within(h, d)))
    .then(|| s.to_owned())
}
fn args() -> [&'static str; 9] {
    [
        "--config-ignore",
        "--no-input",
        "--dump-json",
        "--no-download",
        "--range",
        "1-101",
        "--http-timeout",
        "12",
        "--cache-file",
    ]
}
fn list(raw: &[u8], u: &Url, platform: &str) -> NexusResult<MediaMetadata> {
    let messages: Vec<Value> = serde_json::from_slice(raw)
        .map_err(|_| NexusError::Network("Unreadable album list.".into()))?;
    let mut items = Vec::new();
    let mut title = None;
    for m in messages {
        if m[0] == -1 {
            let e = m[1].to_string().to_lowercase();
            if ["auth", "login", "private", "403", "401"]
                .iter()
                .any(|w| e.contains(*w))
            {
                return Err(NexusError::MediaRestricted(PRIVATE.into()));
            }
            return Err(NexusError::Network("The album could not be read.".into()));
        }
        if m[0] != 3 {
            continue;
        }
        let Some(link) = m[1].as_str().and_then(asset) else {
            continue;
        };
        let fields = &m[2];
        let ext = fields["extension"]
            .as_str()
            .unwrap_or("")
            .to_ascii_lowercase();
        let kind = match ext.as_str() {
            "jpg" | "jpeg" | "webp" | "png" | "gif" | "avif" => "image",
            "mp4" | "webm" | "mov" => "video",
            _ => continue,
        };
        let index = items.len() + 1;
        if index > 100 {
            return Err(NexusError::Validation(
                "This album has more than 100 files. Choose a smaller post.".into(),
            ));
        }
        title = title.or_else(|| {
            fields["title"]
                .as_str()
                .map(|s| s.chars().take(120).collect::<String>())
        });
        let thumb = fields["thumbnail"]
            .as_str()
            .and_then(asset)
            .or_else(|| (kind == "image").then(|| link.clone()));
        items.push(MediaCollectionItem {
            index,
            title: format!("{platform} {index:03}.{ext}"),
            media_url: link,
            media_type: kind.into(),
            thumbnail_url: thumb,
            author: None,
            duration_secs: None,
            requires_ytdlp: false,
        });
    }
    if items.is_empty() {
        return Err(NexusError::Validation(
            "No public photos or videos were found in this post.".into(),
        ));
    }
    Ok(MediaMetadata {
        source_url: u.to_string(),
        platform: platform.into(),
        title: title.filter(|s| !s.is_empty()).unwrap_or_else(|| {
            format!(
                "{} {}",
                platform,
                u.path_segments()
                    .and_then(|p| p.filter(|s| !s.is_empty()).last())
                    .unwrap_or("post")
            )
        }),
        thumbnail_url: items[0].thumbnail_url.clone(),
        is_playlist: true,
        collection_total: Some(items.len()),
        collection_items: items,
        formats: vec![MediaFormatOption {
            id: "gallery-original".into(),
            quality: "Original".into(),
            ..Default::default()
        }],
        ..Default::default()
    })
}
pub(crate) async fn inspect(
    u: &Url,
    platform: &str,
    tool: Option<&Path>,
) -> NexusResult<MediaMetadata> {
    let tool = tool.ok_or_else(|| NexusError::Validation(MISSING.into()))?;
    // A fresh cache prevents reuse of a login session from a system gallery-dl install.
    let tmp = tempfile::tempdir()?;
    let mut cmd = crate::tokio_cmd_no_window(tool);
    cmd.args(args())
        .arg(tmp.path().join("cache.db"))
        .arg("--")
        .arg(u.as_str());
    let out = media_jobs::run_tool(cmd, Duration::from_secs(50))
        .await
        .map_err(|_| NexusError::Network("The album reader stopped or timed out.".into()))?;
    if !out.status.success() {
        let s = String::from_utf8_lossy(&out.stderr).to_lowercase();
        if ["login", "private", "authentication", "401", "403"]
            .iter()
            .any(|w| s.contains(*w))
        {
            return Err(NexusError::MediaRestricted(PRIVATE.into()));
        }
        return Err(NexusError::Network(
            "The album reader could not list this post.".into(),
        ));
    }
    list(&out.stdout, u, platform)
}
pub(crate) fn installed() -> Option<std::path::PathBuf> {
    ConverterManager::find_binary("gallery-dl")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn anonymous_posts_only() {
        let u = Url::parse("https://www.instagram.com/p/abc/").unwrap();
        assert_eq!(site(&u), Some("Instagram"));
        assert!(site(&Url::parse("https://instagram.com.invalid/p/a").unwrap()).is_none());
        assert!(site(&Url::parse("https://user@instagram.com/p/a").unwrap()).is_none());
        assert!(
            inspect(&u, "Instagram", None)
                .await
                .unwrap_err()
                .to_string()
                .contains(MISSING)
        );
        assert!(args().contains(&"--config-ignore"));
        assert!(args().contains(&"--no-download"));
        let r=list(br#"[[2,{}],[6,"https://imgur.com/a/private",{}],[3,"https://i.imgur.com/x.jpg",{"extension":"jpg"}],[3,"https://localhost/x.jpg",{"extension":"jpg"}],[3,"https://i.imgur.com/y.mp4",{"extension":"mp4"}]]"#,&u,"Imgur").unwrap();
        assert_eq!(r.collection_total, Some(2));
        assert_eq!(r.collection_items[1].media_type, "video");
        assert!(
            list(br#"[[-1,{"error":"AuthenticationError"}]]"#, &u, "Imgur")
                .unwrap_err()
                .to_string()
                .contains(PRIVATE)
        );
    }
}
