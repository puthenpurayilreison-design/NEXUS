//! Defense-in-Depth HTML5 AST Email Sanitizer & Remote Tracker Blocker.
//!
//! Parses untrusted email HTML using `scraper::Html` (`html5ever`) and serializes
//! a clean allowlisted HTML document from scratch:
//! - Strips `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<input>`,
//!   `<svg>`, `<math>`, `<meta>`, `<base>`, `<link>`, `<style>`, `<video>`, `<audio>`.
//! - Purges all `on*` event attributes, `srcdoc`, `formaction`, and dangerous CSS.
//! - Rejects `javascript:`, `data:`, `vbscript:`, `file:`, and `blob:` schemes.
//! - Blocks all external remote images & 1x1 tracking pixels by default while
//!   producing a secondary user-opt-in `images_allowed` view (with 1x1 invisible
//!   tracking pixels still stripped!).

use crate::tempmail::models::EmailSecurityReport;
use ego_tree::NodeRef;
use scraper::{Html, Node};
use url::Url;

pub struct SanitizedEmailViews {
    pub html_blocked: String,
    pub html_images_allowed: String,
    pub derived_plain_text: String,
    pub anchor_pairs: Vec<(String, String)>,
    pub report: EmailSecurityReport,
}

const FORBIDDEN_SUBTREE_TAGS: &[&str] = &[
    "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input",
    "button", "select", "textarea", "option", "meta", "link", "base", "svg", "math", "noscript",
    "template", "portal", "canvas", "audio", "video", "source", "track", "head", "title",
];

const ALLOWED_TAGS: &[&str] = &[
    "div",
    "span",
    "p",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "code",
    "pre",
    "blockquote",
    "ul",
    "ol",
    "li",
    "dl",
    "dt",
    "dd",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "caption",
    "colgroup",
    "col",
    "a",
    "img",
    "section",
    "article",
    "header",
    "footer",
    "main",
    "aside",
    "small",
    "sub",
    "sup",
    "mark",
    "center",
    "font",
];

pub fn validate_safe_external_url(raw: &str) -> Option<(Url, bool)> {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let parsed = Url::parse(&cleaned).ok()?;
    match parsed.scheme() {
        "https" => Some((parsed, false)),
        "http" => Some((parsed, true)),
        _ => None,
    }
}

pub fn is_private_or_loopback_host(host: &str) -> bool {
    let h = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if h.is_empty()
        || h == "localhost"
        || h.ends_with(".localhost")
        || h.ends_with(".local")
        || h.ends_with(".internal")
    {
        return true;
    }
    if let Ok(ip) = h.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64
            }
            std::net::IpAddr::V6(v6) => {
                if let Some(mapped) = v6.to_ipv4_mapped() {
                    mapped.is_loopback()
                        || mapped.is_private()
                        || mapped.is_link_local()
                        || mapped.is_unspecified()
                } else {
                    v6.is_loopback()
                        || v6.is_unspecified()
                        || (v6.segments()[0] & 0xfe00) == 0xfc00
                        || (v6.segments()[0] & 0xffc0) == 0xfe80
                }
            }
        };
    }
    false
}

pub fn is_dangerous_url_scheme(raw: &str) -> bool {
    let normalized: String = raw
        .chars()
        .filter(|c| !c.is_control() && !c.is_ascii_whitespace())
        .collect::<String>()
        .to_ascii_lowercase();
    normalized.starts_with("javascript:")
        || normalized.starts_with("vbscript:")
        || normalized.starts_with("data:")
        || normalized.starts_with("file:")
        || normalized.starts_with("blob:")
        || normalized.starts_with("ms-")
}

pub fn sanitize_email_html(raw_html: &str) -> SanitizedEmailViews {
    let trimmed = raw_html.trim();
    if trimmed.is_empty() {
        return SanitizedEmailViews {
            html_blocked: String::new(),
            html_images_allowed: String::new(),
            derived_plain_text: String::new(),
            anchor_pairs: Vec::new(),
            report: EmailSecurityReport::default(),
        };
    }

    let doc = Html::parse_document(trimmed);
    let mut report = EmailSecurityReport {
        had_html: true,
        ..Default::default()
    };
    let mut out_blocked = String::with_capacity(trimmed.len().min(65_536));
    let mut out_allowed = String::with_capacity(trimmed.len().min(65_536));
    let mut plain_text = String::with_capacity(trimmed.len().min(16_384));
    let mut anchors: Vec<(String, String)> = Vec::new();

    for child in doc.tree.root().children() {
        serialize_clean_node(
            child,
            &mut out_blocked,
            &mut out_allowed,
            &mut plain_text,
            &mut anchors,
            &mut report,
        );
    }

    SanitizedEmailViews {
        html_blocked: out_blocked,
        html_images_allowed: out_allowed,
        derived_plain_text: normalize_plain_whitespace(&plain_text),
        anchor_pairs: anchors,
        report,
    }
}

fn serialize_clean_node(
    node: NodeRef<Node>,
    out_blocked: &mut String,
    out_allowed: &mut String,
    plain_text: &mut String,
    anchors: &mut Vec<(String, String)>,
    report: &mut EmailSecurityReport,
) {
    match node.value() {
        Node::Text(txt) => {
            let escaped = escape_html(&txt.text);
            out_blocked.push_str(&escaped);
            out_allowed.push_str(&escaped);
            plain_text.push_str(&txt.text);
        }
        Node::Element(el) => {
            let tag = el.name().to_ascii_lowercase();

            if tag == "script" {
                report.stripped_scripts_count += 1;
                return;
            }
            if matches!(
                tag.as_str(),
                "iframe" | "frame" | "frameset" | "object" | "embed" | "applet" | "form" | "svg"
            ) {
                report.stripped_forms_and_frames_count += 1;
                return;
            }
            if FORBIDDEN_SUBTREE_TAGS.contains(&tag.as_str()) {
                return;
            }

            // Count & drop any event handler attributes across every element
            for (attr_name, attr_val) in el.attrs() {
                let aname = attr_name.to_ascii_lowercase();
                if aname.starts_with("on") || aname == "srcdoc" || aname == "formaction" {
                    report.stripped_event_handlers_count += 1;
                } else if matches!(aname.as_str(), "href" | "src" | "action" | "background")
                    && is_dangerous_url_scheme(attr_val)
                {
                    report.blocked_dangerous_urls_count += 1;
                }
            }

            // Parts the sender keeps out of sight: the preview line of the list, the copy for phones.
            // Shown, they put a stray sentence on top or the whole mail twice.
            if el.attr("style").is_some_and(is_hidden) || el.attr("hidden").is_some() {
                return;
            }

            // Unwrap unknown structural wrappers (`<html>`, `<body>`, custom tags) while keeping safe text children
            if !ALLOWED_TAGS.contains(&tag.as_str()) {
                // The colours of the whole mail stand on its body: without them, white words
                // written for a dark page would lie on a white one.
                let sheet = if tag == "body" {
                    body_colours(el)
                } else {
                    String::new()
                };
                if !sheet.is_empty() {
                    let open = format!("<div style=\"{}\">", escape_attr(&sheet));
                    out_blocked.push_str(&open);
                    out_allowed.push_str(&open);
                }
                for child in node.children() {
                    serialize_clean_node(
                        child,
                        out_blocked,
                        out_allowed,
                        plain_text,
                        anchors,
                        report,
                    );
                }
                if !sheet.is_empty() {
                    out_blocked.push_str("</div>");
                    out_allowed.push_str("</div>");
                }
                return;
            }

            if tag == "br" {
                out_blocked.push_str("<br>");
                out_allowed.push_str("<br>");
                plain_text.push('\n');
                return;
            }
            if tag == "hr" {
                out_blocked.push_str("<hr>");
                out_allowed.push_str("<hr>");
                plain_text.push_str("\n---\n");
                return;
            }

            if tag == "img" {
                handle_img_element(el, out_blocked, out_allowed, report);
                return;
            }

            let is_block = matches!(
                tag.as_str(),
                "div"
                    | "p"
                    | "h1"
                    | "h2"
                    | "h3"
                    | "h4"
                    | "h5"
                    | "h6"
                    | "li"
                    | "tr"
                    | "blockquote"
                    | "pre"
                    | "section"
                    | "article"
                    | "header"
                    | "footer"
            );
            if is_block {
                plain_text.push('\n');
            }

            let attrs_str = build_safe_attributes(&tag, el, anchors);
            let open_tag = if attrs_str.is_empty() {
                format!("<{}>", tag)
            } else {
                format!("<{} {}>", tag, attrs_str)
            };
            out_blocked.push_str(&open_tag);
            out_allowed.push_str(&open_tag);

            let anchor_start_len = plain_text.len();
            for child in node.children() {
                serialize_clean_node(child, out_blocked, out_allowed, plain_text, anchors, report);
            }
            if tag == "a" {
                if let Some(href) = el.attr("href") {
                    if let Some((url, _)) = validate_safe_external_url(href) {
                        let label = plain_text[anchor_start_len..].trim().to_string();
                        anchors.push((url.to_string(), label));
                    }
                }
            }
            if tag == "td" || tag == "th" {
                plain_text.push(' ');
            }
            if is_block {
                plain_text.push('\n');
            }

            let close_tag = format!("</{}>", tag);
            out_blocked.push_str(&close_tag);
            out_allowed.push_str(&close_tag);
        }
        _ => {
            for child in node.children() {
                serialize_clean_node(child, out_blocked, out_allowed, plain_text, anchors, report);
            }
        }
    }
}

fn handle_img_element(
    el: &scraper::node::Element,
    out_blocked: &mut String,
    out_allowed: &mut String,
    report: &mut EmailSecurityReport,
) {
    let Some(src_raw) = el.attr("src") else {
        return;
    };
    let Some((url, _)) = validate_safe_external_url(src_raw) else {
        return;
    };
    let host_str = url.host_str().unwrap_or("");
    if is_private_or_loopback_host(host_str) {
        // Never allow untrusted email images to probe localhost, LAN routers, or link-local metadata
        report.blocked_dangerous_urls_count += 1;
        report.blocked_remote_images_count += 1;
        return;
    }

    let alt = el.attr("alt").unwrap_or("Remote image").trim();
    let width_attr = el.attr("width").and_then(parse_px_dim);
    let height_attr = el.attr("height").and_then(parse_px_dim);
    let style_raw = el.attr("style").unwrap_or("").to_ascii_lowercase();
    let url_lower = url.as_str().to_ascii_lowercase();

    let is_tiny_pixel = matches!(width_attr, Some(0..=2))
        || matches!(height_attr, Some(0..=2))
        || style_raw.contains("display:none")
        || style_raw.contains("display: none")
        || style_raw.contains("visibility:hidden")
        || style_raw.contains("opacity:0")
        || style_raw.contains("width:1px")
        || style_raw.contains("width: 1px")
        || style_raw.contains("height:1px")
        || style_raw.contains("height: 1px")
        || url_lower.contains("/pixel")
        || url_lower.contains("/beacon")
        || url_lower.contains("/open?")
        || url_lower.contains("/track/open")
        || url_lower.contains("wf/open");

    if is_tiny_pixel {
        report.blocked_trackers_count += 1;
        report.blocked_remote_images_count += 1;
        // Strip invisible tracking pixels in BOTH default and user-loaded image views
        return;
    }

    report.blocked_remote_images_count += 1;
    let host = url.host_str().unwrap_or("external host");
    out_blocked.push_str(&format!(
        "<span class=\"nexus-blocked-img\" title=\"Blocked external image from {}\">[External image blocked: {}]</span>",
        escape_attr(host),
        escape_html(if alt.is_empty() { host } else { alt })
    ));

    let mut allowed_tag = format!(
        "<img src=\"{}\" alt=\"{}\" loading=\"lazy\" referrerpolicy=\"no-referrer\"",
        escape_attr(url.as_str()),
        escape_attr(alt)
    );
    if let Some(w) = width_attr {
        if w > 2 && w <= 1200 {
            allowed_tag.push_str(&format!(" width=\"{}\"", w));
        }
    }
    allowed_tag.push_str(" style=\"max-width:100%;height:auto;\">");
    out_allowed.push_str(&allowed_tag);
}

fn build_safe_attributes(
    tag: &str,
    el: &scraper::node::Element,
    _anchors: &mut Vec<(String, String)>,
) -> String {
    let mut parts = Vec::new();

    if tag == "a" {
        if let Some(href) = el.attr("href") {
            if let Some((url, _)) = validate_safe_external_url(href) {
                let host = url.host_str().unwrap_or("");
                parts.push(format!("href=\"{}\"", escape_attr(url.as_str())));
                parts.push(format!(
                    "title=\"Opens external domain: {}\"",
                    escape_attr(host)
                ));
                parts.push("rel=\"noopener noreferrer\"".to_string());
                parts.push("target=\"_blank\"".to_string());
            }
        }
    }

    for (attr_name, attr_val) in el.attrs() {
        let aname = attr_name.to_ascii_lowercase();
        match aname.as_str() {
            "colspan" | "rowspan" => {
                if let Ok(n) = attr_val.trim().parse::<u16>() {
                    if (1..=32).contains(&n) {
                        parts.push(format!("{}=\"{}\"", aname, n));
                    }
                }
            }
            "align" | "valign" => {
                let v = attr_val.trim().to_ascii_lowercase();
                if matches!(
                    v.as_str(),
                    "left" | "center" | "right" | "top" | "middle" | "bottom"
                ) {
                    parts.push(format!("{}=\"{}\"", aname, v));
                }
            }
            "bgcolor" => {
                if is_safe_css_value(attr_val) && attr_val.len() <= 24 {
                    parts.push(format!("bgcolor=\"{}\"", escape_attr(attr_val.trim())));
                }
            }
            "style" => {
                let clean_style = sanitize_inline_style(attr_val);
                if !clean_style.is_empty() {
                    parts.push(format!("style=\"{}\"", escape_attr(&clean_style)));
                }
            }
            _ => {}
        }
    }

    parts.join(" ")
}

fn is_hidden(style: &str) -> bool {
    style.split(';').any(|d| {
        let d: String = d
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .to_ascii_lowercase();
        let d = d.trim_end_matches("!important");
        d == "display:none" || d == "visibility:hidden"
    })
}

/// `<body bgcolor text style>` as the style of a box.
fn body_colours(el: &scraper::node::Element) -> String {
    let mut kept: Vec<String> = Vec::new();
    for (attr, prop) in [("bgcolor", "background-color"), ("text", "color")] {
        if let Some(v) = el.attr(attr).map(str::trim) {
            if v.len() <= 24 && is_safe_css_value(v) {
                kept.push(format!("{prop}:{v}"));
            }
        }
    }
    let style = sanitize_inline_style(el.attr("style").unwrap_or(""));
    kept.extend(
        style
            .split(';')
            .filter(|d| d.starts_with("color:") || d.starts_with("background-color:"))
            .map(str::to_string),
    );
    if kept.is_empty() {
        return String::new();
    }
    kept.push("padding:12px".into());
    kept.join(";")
}

/// The colour in `background: #0b63ce url(…) no-repeat`. Most buttons in mails are written this
/// way: dropped as a whole, the white word on them was left on white.
fn colour_of_background(v: &str) -> Option<String> {
    let v = v.trim();
    let low = v.to_ascii_lowercase();
    if let Some(at) = low.find("rgb") {
        let end = v[at..].find(')')? + at + 1;
        return Some(v[at..end].to_string());
    }
    v.split_whitespace()
        .find(|w| {
            let hex = w.strip_prefix('#');
            hex.is_some_and(|h| {
                matches!(h.len(), 3 | 4 | 6 | 8) && h.chars().all(|c| c.is_ascii_hexdigit())
            }) || (w.len() <= 20
                && w.chars().all(|c| c.is_ascii_alphabetic())
                && !matches!(
                    w.to_ascii_lowercase().as_str(),
                    "none"
                        | "repeat"
                        | "scroll"
                        | "fixed"
                        | "center"
                        | "top"
                        | "bottom"
                        | "left"
                        | "right"
                        | "cover"
                        | "contain"
                        | "inherit"
                        | "initial"
                        | "important"
                ))
        })
        .map(str::to_string)
}

fn sanitize_inline_style(raw: &str) -> String {
    const SAFE_PROPS: &[&str] = &[
        "color",
        "background-color",
        "font-size",
        "font-weight",
        "font-style",
        "text-align",
        "text-decoration",
        "line-height",
        "letter-spacing",
        "padding",
        "padding-top",
        "padding-right",
        "padding-bottom",
        "padding-left",
        "margin",
        "margin-top",
        "margin-right",
        "margin-bottom",
        "margin-left",
        "border",
        "border-top",
        "border-right",
        "border-bottom",
        "border-left",
        "border-radius",
        "border-collapse",
        "width",
        "max-width",
    ];
    let mut kept = Vec::new();
    for decl in raw.split(';') {
        let Some((prop, val)) = decl.split_once(':') else {
            continue;
        };
        let mut p = prop.trim().to_ascii_lowercase();
        let mut v = val.trim();
        let colour;
        if p == "background" {
            let Some(c) = colour_of_background(v) else {
                continue;
            };
            colour = c;
            v = &colour;
            p = "background-color".into();
        }
        if SAFE_PROPS.contains(&p.as_str()) && is_safe_css_value(v) {
            kept.push(format!("{}:{}", p, v));
        }
    }
    kept.join(";")
}

fn is_safe_css_value(val: &str) -> bool {
    if val.is_empty() || val.len() > 120 {
        return false;
    }
    let lower = val.to_ascii_lowercase();
    if lower.contains("url(")
        || lower.contains("expression(")
        || lower.contains("javascript:")
        || lower.contains("vbscript:")
        || lower.contains("data:")
        || lower.contains("@import")
        || lower.contains("-moz-binding")
        || lower.contains("behavior")
        || lower.contains('\\')
    {
        return false;
    }
    val.chars().all(|c| {
        c.is_ascii_alphanumeric()
            || matches!(c, ' ' | '#' | '%' | '.' | ',' | '-' | '(' | ')' | '!')
    })
}

fn parse_px_dim(s: &str) -> Option<u32> {
    let trimmed = s.trim().trim_end_matches("px").trim();
    trimmed.parse::<u32>().ok()
}

pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

pub fn escape_attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn normalize_plain_whitespace(s: &str) -> String {
    let mut lines = Vec::new();
    let mut blank_streak = 0usize;
    for line in s.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            blank_streak += 1;
            if blank_streak <= 1 && !lines.is_empty() {
                lines.push(String::new());
            }
        } else {
            blank_streak = 0;
            lines.push(trimmed.to_string());
        }
    }
    lines.join("\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mail_keeps_the_colours_it_was_made_with() {
        let look = |html: &str| sanitize_email_html(html).html_blocked;
        let button = look(
            r##"<a href="https://a.example/ok" style="background:#1a73e8 none;color:#fff;padding:9px">Verify</a>"##,
        );
        assert!(
            button.contains("background-color:#1a73e8") && button.contains("color:#fff"),
            "{button}"
        );
        let soft =
            look(r#"<p style="background: rgba(1, 2, 3, .5) url(https://t.example/x.png)">a</p>"#);
        assert!(
            soft.contains("background-color:rgba(1, 2, 3, .5)"),
            "{soft}"
        );
        for quiet in [
            "background:none",
            "background: url(https://t.example/x.png) no-repeat",
            "background:url(javascript:alert(1)) center",
        ] {
            let out = look(&format!(r#"<p style="{quiet}">a</p>"#));
            assert!(!out.contains("background") && !out.contains("url"), "{out}");
        }
        // White on black, said once for the whole mail.
        let dark = look(
            r##"<html><body bgcolor="#111111" style="color:#ffffff;position:fixed"><p>Ciao</p></body></html>"##,
        );
        assert!(
            dark.contains(
                r#"<div style="background-color:#111111;color:#ffffff;padding:12px"><p>Ciao</p></div>"#
            ),
            "{dark}"
        );
        assert!(!dark.contains("position"));
        assert!(!look("<body><p>Ciao</p></body>").contains("<div"));
    }

    #[test]
    fn what_the_sender_hides_stays_hidden() {
        let v = sanitize_email_html(
            r#"<div style="display: none !important; font-size:1px">Preview line</div><p hidden>x9x</p><p style="color:#333;display:block">Your code</p>"#,
        );
        assert!(!v.html_blocked.contains("Preview") && !v.html_blocked.contains("x9x"));
        assert!(!v.html_images_allowed.contains("Preview"));
        assert!(v.html_blocked.contains("Your code"));
    }
}
