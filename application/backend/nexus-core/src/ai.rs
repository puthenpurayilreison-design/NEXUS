//! NEXUS AI: talks to Ollama, keeps the conversations, streams the answers, gives the
//! thinking its own room and stops it when it goes in circles.

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::omnibrain_policy::{
    PolicyInput, compute_policy, goes_in_circles, num_predict_for, numbered_tasks,
    repeats_endlessly, think_budget_for,
};
use crate::omnibrain_router::{
    OmniSecondaryProvider, REDACTED_SECRET_MASK, classify_task, epistemic_protocol_for_category,
    list_memories, load_recent_model_perf, record_routing_telemetry, select_optimal_route,
    select_pruned_message_indices,
};
use crate::code_audit::run_code_tools_on_prompt;
use crate::omnibrain_tools::{
    OmniToolOutput, run_base64_tool, run_binary_ascii_tool,
    run_datetime_tool, run_day_after_tool,
    run_document_and_file_tools, run_hardware_sensor_tool, run_hex_converter_tool,
    run_json_validator_tool, run_statistics_analyzer_tool, run_text_comparison_tool,
    run_bytes_tool, run_web_research_tool, run_word_tool,
    run_workspace_search_tool,
};
use crate::omnibrain_verifier::{
    run_contradiction_and_claim_auditor, verify_and_reconcile_response,
};
use crate::settings::SettingsManager;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use chrono::{Local, Utc};
use futures_util::StreamExt;
use image::ImageFormat;
use regex::Regex;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use tokio::task::AbortHandle;
use uuid::Uuid;

pub const DEFAULT_OLLAMA_URL: &str = "http://localhost:11434";
const AI_CONFIG_SETTINGS_KEY: &str = "ai_runtime_config";
const MAX_TEXT_ATTACHMENT_CHARS: usize = 64_000;
const MAX_IMAGE_INPUT_BYTES: usize = 20 * 1024 * 1024;
const MAX_IMAGE_DIMENSION_PX: u32 = 1600;

fn default_routing_mode() -> String {
    "auto".to_string()
}
fn default_detail_level() -> String {
    "standard".to_string()
}
fn default_true_flag() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiRuntimeConfig {
    pub endpoint_url: String,
    pub selected_model: String,
    pub temperature: f64,
    pub num_ctx: u32,
    pub keep_alive: String,
    pub thinking_enabled: bool,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default = "default_routing_mode")]
    pub routing_mode: String,
    #[serde(default = "default_detail_level")]
    pub detail_level: String,
    #[serde(default = "default_true_flag")]
    pub memory_enabled: bool,
    #[serde(default = "default_true_flag")]
    pub verification_enabled: bool,
    #[serde(default)]
    pub fallback_providers: Vec<OmniSecondaryProvider>,
}

impl Default for AiRuntimeConfig {
    fn default() -> Self {
        Self {
            endpoint_url: DEFAULT_OLLAMA_URL.to_string(),
            selected_model: String::new(),
            temperature: 0.6,
            num_ctx: 16_384,
            keep_alive: "10m".to_string(),
            thinking_enabled: true,
            system_prompt: String::new(),
            routing_mode: "auto".to_string(),
            detail_level: "standard".to_string(),
            memory_enabled: true,
            verification_enabled: true,
            fallback_providers: Vec::new(),
        }
    }
}

impl AiRuntimeConfig {
    pub fn normalized(mut self) -> NexusResult<Self> {
        let trimmed_url = self.endpoint_url.trim().trim_end_matches('/').to_string();
        let final_url = if trimmed_url.is_empty() {
            DEFAULT_OLLAMA_URL.to_string()
        } else {
            trimmed_url
        };

        let parsed = url::Url::parse(&final_url).map_err(|_| {
            NexusError::Validation(
                "Write the address of Ollama with http:// or https:// in front, for example http://localhost:11434."
                    .into(),
            )
        })?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(NexusError::Validation(
                "Write the address of Ollama with http:// or https:// in front, for example http://localhost:11434.".into(),
            ));
        }
        self.endpoint_url = final_url;

        if !self.temperature.is_finite() || !(0.0..=2.0).contains(&self.temperature) {
            return Err(NexusError::Validation(
                "Temperature must be between 0.0 and 2.0.".into(),
            ));
        }
        self.temperature = (self.temperature * 100.0).round() / 100.0;

        if !(512..=131_072).contains(&self.num_ctx) {
            return Err(NexusError::Validation(
                "Context length (num_ctx) must be between 512 and 131072 tokens.".into(),
            ));
        }

        let ka = self.keep_alive.trim().to_string();
        if !is_valid_keep_alive(&ka) {
            return Err(NexusError::Validation(
                "Keep-alive must be '0', '-1', or a valid duration such as '5m', '10m', '30m', or '1h'."
                    .into(),
            ));
        }
        self.keep_alive = ka;
        self.selected_model = self.selected_model.trim().to_string();
        if self.system_prompt.len() > 16_000 {
            return Err(NexusError::Validation(
                "System prompt cannot exceed 16,000 characters.".into(),
            ));
        }
        let rm = self.routing_mode.trim().to_ascii_lowercase();
        self.routing_mode = if rm == "manual" {
            "manual".into()
        } else {
            "auto".into()
        };
        let dl = self.detail_level.trim().to_ascii_lowercase();
        self.detail_level = match dl.as_str() {
            "concise" => "concise".into(),
            "detailed" => "detailed".into(),
            _ => "standard".into(),
        };
        for p in &mut self.fallback_providers {
            p.base_url = p.base_url.trim().trim_end_matches('/').to_string();
            p.default_model = p.default_model.trim().to_string();
            p.name = p.name.trim().to_string();
            if p.id.trim().is_empty() {
                p.id = Uuid::new_v4().to_string();
            }
        }
        Ok(self)
    }
}

fn is_valid_keep_alive(val: &str) -> bool {
    if val == "0" || val == "-1" {
        return true;
    }
    if val.len() < 2 || val.len() > 12 {
        return false;
    }
    // The unit is one letter; anything longer there is not a time.
    let Some((num_part, unit)) = val.split_at_checked(val.len().saturating_sub(1)) else {
        return false;
    };
    matches!(unit, "s" | "m" | "h") && num_part.parse::<u32>().map(|n| n <= 720).unwrap_or(false)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiModelCapabilities {
    pub supports_text: bool,
    pub supports_vision: bool,
    pub supports_thinking: bool,
    pub supports_tools: bool,
    pub raw_capabilities: Vec<String>,
    pub inspected_via_show: bool,
}

impl Default for AiModelCapabilities {
    fn default() -> Self {
        Self {
            supports_text: true,
            supports_vision: false,
            supports_thinking: false,
            supports_tools: false,
            raw_capabilities: Vec::new(),
            inspected_via_show: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiModelInfo {
    pub name: String,
    pub digest: String,
    pub size_bytes: u64,
    pub parameter_size: String,
    pub quantization_level: String,
    pub family: String,
    pub families: Vec<String>,
    pub context_length: Option<u64>,
    pub capabilities: AiModelCapabilities,
    pub loaded: bool,
    pub vram_bytes: Option<u64>,
    pub expires_at: Option<String>,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OllamaConnectionStatus {
    /// "ready" | "no_qwen35_models" | "ollama_not_installed" | "service_not_running" | "endpoint_unreachable"
    pub state: String,
    pub connected: bool,
    pub endpoint_url: String,
    pub ollama_version: Option<String>,
    pub ollama_binary_detected: bool,
    pub total_installed_models: usize,
    pub models: Vec<AiModelInfo>,
    pub selected_model: String,
    pub message: String,
    pub hint: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AiAttachment {
    pub id: String,
    /// "image" | "file"
    pub kind: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: u64,
    /// Path inside NEXUS AI-Attachments directory for vision images (avoids bloating SQLite)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stored_path: Option<String>,
    /// Compact preview thumbnail data URL for UI rendering
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview_data_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// Extracted UTF-8 text content for supported document/code files
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extracted_text: Option<String>,
    #[serde(default)]
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub char_count: Option<usize>,
    /// MD5, SHA-1 and SHA-256 of the file as it was given.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub prints: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiGenerationStats {
    pub tokens_per_sec: Option<f64>,
    pub eval_count: Option<u64>,
    pub prompt_eval_count: Option<u64>,
    pub total_duration_ms: Option<u64>,
    pub load_duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiChatMessage {
    pub id: String,
    pub conversation_id: String,
    pub seq: i64,
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
    pub thinking: String,
    pub model: String,
    pub attachments: Vec<AiAttachment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<AiGenerationStats>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<Value>,
    /// "completed" | "generating" | "cancelled" | "error" | "interrupted"
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_msg: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConversationSummary {
    pub id: String,
    pub title: String,
    pub model: String,
    pub pinned: bool,
    pub message_count: usize,
    pub preview: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConversationDetail {
    pub id: String,
    pub title: String,
    pub model: String,
    pub system_prompt: String,
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
    pub messages: Vec<AiChatMessage>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiStreamChatRequest {
    #[serde(default)]
    pub stream_id: Option<String>,
    #[serde(default)]
    pub conversation_id: Option<String>,
    /// "send" | "regenerate" | "continue" | "edit"
    #[serde(default = "default_chat_action")]
    pub action: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub attachments: Vec<AiAttachment>,
    #[serde(default)]
    pub target_message_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub num_ctx: Option<u32>,
    #[serde(default)]
    pub keep_alive: Option<String>,
    #[serde(default)]
    pub thinking_enabled: Option<bool>,
    #[serde(default)]
    pub system_prompt: Option<String>,
    #[serde(default)]
    pub routing_mode: Option<String>,
    #[serde(default)]
    pub detail_level: Option<String>,
}

fn default_chat_action() -> String {
    "send".to_string()
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiPullModelRequest {
    #[serde(default)]
    pub stream_id: Option<String>,
    pub model: String,
    /// Explicit user confirmation flag — pull is NEVER allowed without confirmed == true
    #[serde(default)]
    pub confirmed: bool,
}

/// Strictly identifies whether a model identifier represents a Qwen 3.5 variant.
///
/// Examples that match:
/// - `huihui_ai/qwen3.5-abliterated:9b`
/// - `qwen3.5:9b`, `qwen3.5:4b`, `qwen3.5:27b`, `qwen3.5:latest`
/// - `qwen-3.5:9b`, `qwen_3.5:9b`, `qwen3_5-coder:7b`
/// - `hf.co/unsloth/Qwen3.5-9B-GGUF:Q4_K_M`
/// - `bartowski/Qwen_Qwen3.5-9B-Instruct-GGUF:Q4_K_M`
///
/// Examples strictly rejected:
/// - `qwen:7b`, `qwen2:7b`, `qwen2.5:7b`, `qwen2.5-coder:7b`, `qwen2.5vl:7b`
/// - `qwen3:8b`, `qwen3-coder:30b`, `qwen3-vl:8b`
/// - `qwen3.6:27b`, `qwq:32b`, `llama3.2:3b`, `mistral:7b`, `deepseek-r1:8b`
pub fn is_qwen_3_5_identifier(text: &str) -> bool {
    static QWEN35_RE: OnceLock<Regex> = OnceLock::new();
    let re = QWEN35_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[^a-z0-9])qwen[\s._/-]*3[._-]5(?:[^0-9]|$)")
            .expect("valid qwen35 regex")
    });
    re.is_match(text.trim())
}

fn is_qwen_3_5_from_show_payload(show_json: &Value) -> bool {
    if let Some(mf) = show_json.get("modelfile").and_then(|v| v.as_str()) {
        for line in mf.lines() {
            let trimmed = line.trim();
            // `get`: a licence in the same file can have any letters at that place.
            if trimmed
                .get(..5)
                .is_some_and(|h| h.eq_ignore_ascii_case("FROM "))
                && is_qwen_3_5_identifier(&trimmed[5..])
            {
                return true;
            }
        }
    }

    if let Some(details) = show_json.get("details") {
        if let Some(parent) = details.get("parent_model").and_then(|v| v.as_str()) {
            if is_qwen_3_5_identifier(parent) {
                return true;
            }
        }
        if let Some(fam) = details.get("family").and_then(|v| v.as_str()) {
            if fam.eq_ignore_ascii_case("qwen35") || is_qwen_3_5_identifier(fam) {
                return true;
            }
        }
        if let Some(fams) = details.get("families").and_then(|v| v.as_array()) {
            for f in fams.iter().filter_map(|x| x.as_str()) {
                if f.eq_ignore_ascii_case("qwen35") || is_qwen_3_5_identifier(f) {
                    return true;
                }
            }
        }
    }

    if let Some(info) = show_json.get("model_info").and_then(|v| v.as_object()) {
        for key in [
            "general.basename",
            "general.name",
            "general.architecture",
            "general.finetune",
        ] {
            if let Some(val) = info.get(key).and_then(|v| v.as_str()) {
                if val.eq_ignore_ascii_case("qwen35") || is_qwen_3_5_identifier(val) {
                    return true;
                }
            }
        }
        if info
            .keys()
            .any(|k| k.to_ascii_lowercase().starts_with("qwen35."))
        {
            return true;
        }
    }

    false
}

fn parse_show_capabilities_and_context(show_json: &Value) -> (AiModelCapabilities, Option<u64>) {
    let mut raw_caps: Vec<String> = Vec::new();
    let mut has_explicit_caps = false;

    if let Some(arr) = show_json.get("capabilities").and_then(|v| v.as_array()) {
        has_explicit_caps = true;
        for item in arr.iter().filter_map(|x| x.as_str()) {
            raw_caps.push(item.to_ascii_lowercase());
        }
    }

    let template = show_json
        .get("template")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let template_low = template.to_ascii_lowercase();

    let has_projector = show_json
        .get("projector_info")
        .and_then(|v| v.as_object())
        .map(|o| !o.is_empty())
        .unwrap_or(false);

    let mut has_vision_model_info = false;
    let mut detected_ctx: Option<u64> = None;

    if let Some(info) = show_json.get("model_info").and_then(|v| v.as_object()) {
        for (k, v) in info {
            let k_low = k.to_ascii_lowercase();
            if k_low.contains(".vision.") || k_low.starts_with("clip.") {
                has_vision_model_info = true;
            }
            if k_low.ends_with(".context_length") {
                if let Some(n) = v.as_u64() {
                    detected_ctx = Some(n);
                }
            }
        }
    }

    let mut has_vision_family = false;
    if let Some(fams) = show_json
        .get("details")
        .and_then(|d| d.get("families"))
        .and_then(|v| v.as_array())
    {
        for f in fams.iter().filter_map(|x| x.as_str()) {
            let fl = f.to_ascii_lowercase();
            if fl.contains("clip") || fl.contains("vl") || fl.contains("vision") || fl == "mllama" {
                has_vision_family = true;
            }
        }
    }

    let template_has_vision = template_low.contains("vision_start")
        || template_low.contains("image_pad")
        || template_low.contains(".images");

    let template_has_thinking = template_low.contains("<think>")
        || template_low.contains("</think>")
        || template.contains(".Thinking");

    let template_has_tools = template.contains(".Tools") || template_low.contains("<tool_call>");

    let embedding_only = raw_caps.iter().any(|c| c == "embedding")
        && !raw_caps.iter().any(|c| c == "completion" || c == "chat");

    let supports_text = !embedding_only;

    let supports_vision = if has_explicit_caps {
        raw_caps.iter().any(|c| c == "vision") || has_projector || has_vision_model_info
    } else {
        has_projector || has_vision_model_info || has_vision_family || template_has_vision
    };

    let supports_thinking = if has_explicit_caps {
        raw_caps.iter().any(|c| c == "thinking") || template_has_thinking
    } else {
        template_has_thinking
    };

    let supports_tools = if has_explicit_caps {
        raw_caps.iter().any(|c| c == "tools") || template_has_tools
    } else {
        template_has_tools
    };

    (
        AiModelCapabilities {
            supports_text,
            supports_vision,
            supports_thinking,
            supports_tools,
            raw_capabilities: raw_caps,
            inspected_via_show: true,
        },
        detected_ctx,
    )
}

/// Stateful streaming parser that cleanly separates inline `<think>...</think>` reasoning
/// blocks from assistant answer tokens, even when tag boundaries split across network chunks.
#[derive(Default)]
pub struct ThinkTagStreamSplitter {
    in_think: bool,
    pending: String,
    saw_any_content: bool,
}

impl ThinkTagStreamSplitter {
    pub fn push(&mut self, piece: &str) -> (String, String) {
        if piece.is_empty() {
            return (String::new(), String::new());
        }
        self.pending.push_str(piece);
        let mut out_think = String::new();
        let mut out_answer = String::new();

        loop {
            if self.pending.is_empty() {
                break;
            }
            if !self.in_think {
                // Only treat `<think>` at the start of the response or inline as reasoning tag
                if let Some(idx) = self.pending.find("<think>") {
                    if idx > 0 {
                        out_answer.push_str(&self.pending[..idx]);
                        self.saw_any_content = true;
                    }
                    self.pending.drain(..idx + "<think>".len());
                    self.in_think = true;
                    continue;
                }

                // Hold back trailing partial `<think>` prefix (e.g. "<", "<th", "<thin")
                let hold = trailing_tag_prefix_len(&self.pending, "<think>");
                let safe_end = self.pending.len().saturating_sub(hold);
                if safe_end > 0 {
                    out_answer.push_str(&self.pending[..safe_end]);
                    self.saw_any_content = true;
                    self.pending.drain(..safe_end);
                }
                break;
            } else {
                if let Some(idx) = self.pending.find("</think>") {
                    if idx > 0 {
                        out_think.push_str(&self.pending[..idx]);
                    }
                    self.pending.drain(..idx + "</think>".len());
                    self.in_think = false;
                    // Trim a single leading newline immediately after </think> so the answer starts cleanly
                    if self.pending.starts_with("\r\n") {
                        self.pending.drain(..2);
                    } else if self.pending.starts_with('\n') {
                        self.pending.drain(..1);
                    }
                    continue;
                }

                let hold = trailing_tag_prefix_len(&self.pending, "</think>");
                let safe_end = self.pending.len().saturating_sub(hold);
                if safe_end > 0 {
                    out_think.push_str(&self.pending[..safe_end]);
                    self.pending.drain(..safe_end);
                }
                break;
            }
        }

        (out_think, out_answer)
    }

    pub fn finish(&mut self) -> (String, String) {
        if self.pending.is_empty() {
            return (String::new(), String::new());
        }
        let leftover = std::mem::take(&mut self.pending);
        if self.in_think {
            (leftover, String::new())
        } else {
            (String::new(), leftover)
        }
    }
}

fn trailing_tag_prefix_len(buf: &str, tag: &str) -> usize {
    let max_check = tag.len().saturating_sub(1).min(buf.len());
    for len in (1..=max_check).rev() {
        if buf.is_char_boundary(buf.len() - len) && tag.starts_with(&buf[buf.len() - len..]) {
            return len;
        }
    }
    0
}

fn detect_ollama_binary_installed() -> bool {
    let path_var = std::env::var_os("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path_var) {
        if dir.join("ollama").is_file() || dir.join("ollama.exe").is_file() {
            return true;
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let p = PathBuf::from(local_app)
                .join("Programs")
                .join("Ollama")
                .join("ollama.exe");
            if p.is_file() {
                return true;
            }
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            let p = PathBuf::from(pf).join("Ollama").join("ollama.exe");
            if p.is_file() {
                return true;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        for p in [
            "/usr/local/bin/ollama",
            "/usr/bin/ollama",
            "/opt/homebrew/bin/ollama",
        ] {
            if Path::new(p).is_file() {
                return true;
            }
        }
    }

    false
}

fn is_localhost_endpoint(endpoint_url: &str) -> bool {
    url::Url::parse(endpoint_url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .map(|h| h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]")
        .unwrap_or(false)
}

fn friendly_ollama_error(raw: &str, endpoint_url: &str, model: &str) -> String {
    let low = raw.to_ascii_lowercase();
    if low.contains("connection refused")
        || low.contains("connect error")
        || low.contains("actively refused")
    {
        if is_localhost_endpoint(endpoint_url) {
            return format!(
                "Ollama is not running on {}. Launch the Ollama app or run `ollama serve`, then retry.",
                endpoint_url
            );
        }
        return format!(
            "Could not reach Ollama at {}. Verify the endpoint URL and ensure the server is running.",
            endpoint_url
        );
    }
    if low.contains("timed out") || low.contains("timeout") {
        return format!(
            "Ollama took too long to load or run '{model}'. Close other programs, or choose a smaller model."
        );
    }
    if low.contains("out of memory")
        || low.contains("cuda error")
        || low.contains("unable to allocate")
        || low.contains("more system memory")
        || low.contains("vram")
    {
        return format!(
            "There is not enough memory to load '{}'. Close other programs, or choose a smaller model. (Ollama: {})",
            model,
            raw.chars().take(160).collect::<String>()
        );
    }
    if low.contains("model") && (low.contains("not found") || low.contains("no such")) {
        return format!(
            "'{model}' is not in Ollama any more. Choose another model."
        );
    }
    raw.to_string()
}

#[derive(Clone)]
struct CachedShowEntry {
    capabilities: AiModelCapabilities,
    context_length: Option<u64>,
    is_qwen35: bool,
}

struct ActiveStreamDropGuard {
    stream_id: String,
    active_streams: Arc<Mutex<HashMap<String, AbortHandle>>>,
    active_count: Arc<AtomicUsize>,
}

impl Drop for ActiveStreamDropGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.active_streams.lock() {
            if let Some(handle) = map.remove(&self.stream_id) {
                handle.abort();
            }
        }
        self.active_count.fetch_sub(1, Ordering::SeqCst);
    }
}

/// About 160 letters around the first word that was looked for, and where the words are in them.
fn excerpt(content: &str, words: &[String]) -> Option<(String, Vec<(usize, usize)>)> {
    // Without the signs of Markdown: `|---|` says nothing.
    let flat: Vec<char> = content
        .split_whitespace()
        .map(|w| w.trim_matches(['*', '`', '#', '|', '>']))
        .filter(|w| !w.is_empty() && !w.chars().all(|c| matches!(c, '-' | ':' | '|')))
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !matches!(c, '*' | '`'))
        .collect();
    // One letter stays one letter, so that the places are the same in both.
    let low: Vec<char> = flat.iter().map(|c| crate::study::fold(&c.to_string()).chars().next().unwrap_or(' ')).collect();
    let find = |w: &[char], from: usize| (from..=low.len().checked_sub(w.len())?).find(|i| low[*i..*i + w.len()] == *w);
    let words: Vec<Vec<char>> = words.iter().map(|w| w.chars().collect()).collect();
    let mut first = usize::MAX;
    for w in &words {
        first = first.min(find(w, 0)?);
    }
    let from = first.saturating_sub(48);
    // Not in the middle of a word.
    let from = if from == 0 { 0 } else { (from..first).find(|i| flat[*i] == ' ').map_or(first, |i| i + 1) };
    let to = (from + 170).min(flat.len());
    let mut marks: Vec<(usize, usize)> = vec![];
    for w in &words {
        let mut at = from;
        while let Some(i) = find(w, at).filter(|i| i + w.len() <= to) {
            marks.push((i - from, i - from + w.len()));
            at = i + w.len();
        }
    }
    marks.sort_unstable();
    marks.dedup_by(|b, a| b.0 < a.1);
    let more = usize::from(from > 0);
    let line = format!("{}{}{}", if from > 0 { "…" } else { "" }, flat[from..to].iter().collect::<String>(), if to < flat.len() { "…" } else { "" });
    Some((line, marks.into_iter().map(|(a, b)| (a + more, b + more)).collect()))
}

/// A conversation as a Word file, a PDF or plain text with signs (Markdown), without the thoughts of the model.
pub fn save_conversation(conv: &AiConversationDetail, format: &str, dir: &Path) -> NexusResult<Value> {
    if !["docx", "pdf", "md"].contains(&format) {
        return Err(NexusError::Validation("Save it as Word, PDF or text.".into()));
    }
    let day = |s: &str| chrono::DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&chrono::Local).format("%d/%m/%Y, %H:%M").to_string()).unwrap_or_default();
    let mut text = format!("# {}\n\n{}\n\n", conv.title, day(&conv.created_at));
    for m in conv.messages.iter().filter(|m| m.role != "system" && !(m.content.trim().is_empty() && m.attachments.is_empty())) {
        let who = if m.role == "user" { "You".to_string() } else { m.model.rsplit([':', '/']).next().filter(|s| s.len() > 3).map_or("NEXUS AI".into(), |_| format!("NEXUS AI ({})", m.model.trim_start_matches("api:"))) };
        text += &format!("---\n\n**{who}**\n\n");
        for a in &m.attachments {
            text += &format!("- {}\n", a.filename);
        }
        text += &format!("\n{}\n\n", m.content.trim());
    }
    std::fs::create_dir_all(dir)?;
    let to = crate::names::free(dir, &format!("{}.{format}", crate::names::safe(&conv.title, 80).unwrap_or_else(|| "Conversation".into())));
    let note = crate::pages::save(&conv.title, &text, format, &to)?;
    Ok(serde_json::json!({ "path": to, "note": note }))
}

#[derive(Clone)]
pub struct AiManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    data_dir: PathBuf,
    http_no_proxy: reqwest::Client,
    show_cache: Arc<Mutex<HashMap<String, CachedShowEntry>>>,
    active_streams: Arc<Mutex<HashMap<String, AbortHandle>>>,
    active_count: Arc<AtomicUsize>,
    /// The AI services of NEXUS Multibrain: their models can answer in the chat too.
    services: Arc<std::sync::OnceLock<crate::services::Services>>,
}

impl AiManager {
    /// Your own AI services (My AIs): their models can answer in NEXUS AI.
    pub fn set_services(&self, services: crate::services::Services) {
        let _ = self.services.set(services);
    }

    pub fn new(
        db: Database,
        settings: Arc<SettingsManager>,
        logger: StructuredLogger,
        data_dir: PathBuf,
    ) -> Self {
        let _ = std::fs::create_dir_all(data_dir.join("AI-Attachments"));
        let http_no_proxy = crate::http()
            .no_proxy()
            .connect_timeout(Duration::from_secs(4))
            .build()
            .unwrap_or_else(|_| crate::http_client());

        Self {
            db,
            settings,
            logger,
            data_dir,
            http_no_proxy,
            show_cache: Arc::new(Mutex::new(HashMap::new())),
            active_streams: Arc::new(Mutex::new(HashMap::new())),
            active_count: Arc::new(AtomicUsize::new(0)),
            services: Arc::new(std::sync::OnceLock::new()),
        }
    }

    pub fn active_count(&self) -> usize {
        self.active_count.load(Ordering::SeqCst)
    }

    fn get_config_raw(&self) -> NexusResult<AiRuntimeConfig> {
        let json_opt: Option<String> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT value_json FROM settings WHERE key = ?1")?;
            stmt.query_row(params![AI_CONFIG_SETTINGS_KEY], |r| r.get::<_, String>(0))
                .optional()
                .map_err(Into::into)
        })?;

        match json_opt {
            Some(raw) => match serde_json::from_str::<AiRuntimeConfig>(&raw) {
                Ok(cfg) => cfg.normalized().or_else(|_| Ok(AiRuntimeConfig::default())),
                Err(_) => Ok(AiRuntimeConfig::default()),
            },
            None => {
                let def = AiRuntimeConfig::default();
                let raw_def = serde_json::to_string(&def)?;
                let now = Utc::now().to_rfc3339();
                self.db.with_conn(|conn| {
                    conn.execute(
                        "INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)",
                        params![AI_CONFIG_SETTINGS_KEY, raw_def, now],
                    )?;
                    Ok(())
                })?;
                Ok(def)
            }
        }
    }

    pub fn get_config(&self) -> NexusResult<AiRuntimeConfig> {
        let mut cfg = self.get_config_raw()?;
        cfg.fallback_providers = cfg
            .fallback_providers
            .into_iter()
            .map(|p| p.redacted())
            .collect();
        Ok(cfg)
    }

    pub fn save_config(&self, cfg: &AiRuntimeConfig) -> NexusResult<AiRuntimeConfig> {
        let existing = self.get_config_raw().unwrap_or_default();
        let mut merged = cfg.clone();
        // Preserve unmasked API keys when UI submits REDACTED_SECRET_MASK
        for p in &mut merged.fallback_providers {
            if p.api_key == REDACTED_SECRET_MASK {
                if let Some(prev) = existing.fallback_providers.iter().find(|x| x.id == p.id) {
                    p.api_key = prev.api_key.clone();
                } else {
                    p.api_key.clear();
                }
            }
        }
        let clean = merged.normalized()?;
        let raw = serde_json::to_string(&clean)?;
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO settings (key, value_json, updated_at)
                VALUES (?1, ?2, ?3)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                "#,
                params![AI_CONFIG_SETTINGS_KEY, raw, now],
            )?;
            Ok(())
        })?;
        let mut redacted_out = clean;
        redacted_out.fallback_providers = redacted_out
            .fallback_providers
            .into_iter()
            .map(|p| p.redacted())
            .collect();
        Ok(redacted_out)
    }

    /// Probes Ollama health, version, running VRAM state (`/api/ps`), installed tags (`/api/tags`),
    /// strictly filters for Qwen 3.5 models, and inspects each eligible model via `POST /api/show`.
    /// NEVER initiates any automatic model download.
    pub async fn status_and_models(
        &self,
        endpoint_override: Option<&str>,
    ) -> NexusResult<OllamaConnectionStatus> {
        let mut cfg = self.get_config()?;
        let endpoint = endpoint_override
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| cfg.endpoint_url.clone());

        let binary_present = detect_ollama_binary_installed();

        let version_resp = self
            .http_no_proxy
            .get(format!("{}/api/version", endpoint))
            .timeout(Duration::from_secs(4))
            .send()
            .await;

        let ollama_version = match version_resp {
            Ok(resp) if resp.status().is_success() => resp
                .json::<Value>()
                .await
                .ok()
                .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(String::from)),
            Ok(resp) => {
                return Ok(OllamaConnectionStatus {
                    state: "endpoint_unreachable".into(),
                    connected: false,
                    endpoint_url: endpoint.clone(),
                    ollama_version: None,
                    ollama_binary_detected: binary_present,
                    total_installed_models: 0,
                    models: Vec::new(),
                    selected_model: cfg.selected_model,
                    message: format!("Ollama endpoint returned HTTP {}.", resp.status()),
                    hint: "Verify that the configured URL points to an active Ollama server (default http://localhost:11434).".into(),
                });
            }
            Err(_) => {
                let is_local = is_localhost_endpoint(&endpoint);
                let (state, msg, hint) = if is_local && !binary_present {
                    (
                        "ollama_not_installed",
                        "Ollama was not detected on this system.",
                        "Install Ollama from ollama.com (or start `ollama serve` if installed in a custom directory), then click Retry Connection.",
                    )
                } else if is_local {
                    (
                        "service_not_running",
                        "Ollama is installed, but the local service is not responding on port 11434.",
                        "Open the Ollama desktop app or run `ollama serve` in your terminal, then click Retry Connection.",
                    )
                } else {
                    (
                        "endpoint_unreachable",
                        "Could not connect to the configured Ollama endpoint.",
                        "Check that the Ollama server is running, reachable on your network, and configured at the right host and port.",
                    )
                };
                return Ok(OllamaConnectionStatus {
                    state: state.into(),
                    connected: false,
                    endpoint_url: endpoint,
                    ollama_version: None,
                    ollama_binary_detected: binary_present,
                    total_installed_models: 0,
                    models: Vec::new(),
                    selected_model: cfg.selected_model,
                    message: msg.into(),
                    hint: hint.into(),
                });
            }
        };

        // Fetch /api/tags and /api/ps concurrently
        let tags_fut = self
            .http_no_proxy
            .get(format!("{}/api/tags", endpoint))
            .timeout(Duration::from_secs(6))
            .send();
        let ps_fut = self
            .http_no_proxy
            .get(format!("{}/api/ps", endpoint))
            .timeout(Duration::from_secs(4))
            .send();

        let (tags_res, ps_res) = tokio::join!(tags_fut, ps_fut);

        let tags_json: Value = match tags_res {
            Ok(r) if r.status().is_success() => r.json().await.map_err(|e| {
                NexusError::Network(format!("Ollama did not say which models it has: {}.", crate::error::net(&e)))
            })?,
            Ok(r) => {
                return Err(NexusError::Network(format!(
                    "Ollama did not say which models it has (HTTP {}).",
                    r.status()
                )));
            }
            Err(e) => {
                return Err(NexusError::Network(friendly_ollama_error(
                    &crate::error::whole(&e),
                    &endpoint,
                    "",
                )));
            }
        };

        let mut running_map: HashMap<String, (Option<u64>, Option<String>)> = HashMap::new();
        if let Ok(ps_resp) = ps_res {
            if ps_resp.status().is_success() {
                if let Ok(ps_json) = ps_resp.json::<Value>().await {
                    if let Some(arr) = ps_json.get("models").and_then(|v| v.as_array()) {
                        for m in arr {
                            let m_name = m
                                .get("name")
                                .or_else(|| m.get("model"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            if !m_name.is_empty() {
                                let vram = m.get("size_vram").and_then(|v| v.as_u64());
                                let exp = m
                                    .get("expires_at")
                                    .and_then(|v| v.as_str())
                                    .map(String::from);
                                running_map.insert(m_name, (vram, exp));
                            }
                        }
                    }
                }
            }
        }

        let raw_models = tags_json
            .get("models")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let total_installed = raw_models.len();

        let mut eligible: Vec<AiModelInfo> = Vec::new();

        for m in &raw_models {
            let name = m
                .get("name")
                .or_else(|| m.get("model"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if name.is_empty() {
                continue;
            }
            let digest = m
                .get("digest")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let size_bytes = m.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            let modified_at = m
                .get("modified_at")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let details = m.get("details").cloned().unwrap_or(Value::Null);
            let parameter_size = details
                .get("parameter_size")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let quantization_level = details
                .get("quantization_level")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let family = details
                .get("family")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let families: Vec<String> = details
                .get("families")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            let parent_model = details
                .get("parent_model")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let name_matches = is_qwen_3_5_identifier(&name)
                || is_qwen_3_5_identifier(parent_model)
                || family.eq_ignore_ascii_case("qwen35")
                || families.iter().any(|f| f.eq_ignore_ascii_case("qwen35"));

            // Also inspect custom local aliases via /api/show when family isn't obviously non-Qwen
            let may_be_custom_alias = !name_matches
                && (family.is_empty() || family.to_ascii_lowercase().starts_with("qwen"))
                && !name.to_ascii_lowercase().starts_with("qwen2")
                && !name.to_ascii_lowercase().starts_with("qwen3:")
                && !name.to_ascii_lowercase().starts_with("qwen3-")
                && !name.to_ascii_lowercase().starts_with("qwen3.6");

            if !name_matches && !may_be_custom_alias {
                continue;
            }

            let inspected = self.inspect_show_cached(&endpoint, &name, &digest).await;

            let confirmed_qwen35 =
                name_matches || inspected.as_ref().map(|c| c.is_qwen35).unwrap_or(false);

            if !confirmed_qwen35 {
                continue;
            }

            let (caps, ctx_len) = match inspected {
                Some(c) => (c.capabilities, c.context_length),
                None => (AiModelCapabilities::default(), None),
            };

            let (loaded, vram_bytes, expires_at) = match running_map.get(&name) {
                Some((vram, exp)) => (true, *vram, exp.clone()),
                None => (false, None, None),
            };

            eligible.push(AiModelInfo {
                name,
                digest,
                size_bytes,
                parameter_size,
                quantization_level,
                family,
                families,
                context_length: ctx_len,
                capabilities: caps,
                loaded,
                vram_bytes,
                expires_at,
                modified_at,
            });
        }

        // Stable ordering: prefer huihui_ai/qwen3.5* and qwen3.5:9b first, then alphabetical
        eligible.sort_by(|a, b| {
            let rank = |n: &str| -> u8 {
                let low = n.to_ascii_lowercase();
                if low == "huihui_ai/qwen3.5-abliterated:9b" {
                    0
                } else if low.starts_with("huihui_ai/qwen3.5") {
                    1
                } else if low == "qwen3.5:9b" {
                    2
                } else {
                    3
                }
            };
            rank(&a.name)
                .cmp(&rank(&b.name))
                .then_with(|| a.name.cmp(&b.name))
        });

        // Resolve active selected model without ever auto-downloading
        let mut active_selected = cfg.selected_model.clone();
        // A model of your own AI services stays chosen: it is not on this computer by design.
        if !eligible.is_empty() && !active_selected.starts_with("api:") {
            let exact_exists = eligible.iter().any(|m| m.name == active_selected);
            if !exact_exists {
                active_selected = eligible[0].name.clone();
                if endpoint_override.is_none() && cfg.selected_model != active_selected {
                    cfg.selected_model = active_selected.clone();
                    let _ = self.save_config(&cfg);
                }
            }
        }

        if eligible.is_empty() {
            let other_note = if total_installed > 0 {
                format!(
                    "Ollama is open and has {total_installed} model{}, but none of them is a Qwen 3.5.",
                    if total_installed == 1 { "" } else { "s" }
                )
            } else {
                "Ollama is open, but it has no model yet.".to_string()
            };
            return Ok(OllamaConnectionStatus {
                state: "no_qwen35_models".into(),
                connected: true,
                endpoint_url: endpoint,
                ollama_version,
                ollama_binary_detected: binary_present,
                total_installed_models: total_installed,
                models: Vec::new(),
                selected_model: String::new(),
                message: other_note,
                hint: "NEXUS AI works with the Qwen 3.5 models, and downloads one only when you ask for it.".into(),
            });
        }

        Ok(OllamaConnectionStatus {
            state: "ready".into(),
            connected: true,
            endpoint_url: endpoint,
            ollama_version,
            ollama_binary_detected: binary_present,
            total_installed_models: total_installed,
            models: eligible.clone(),
            selected_model: active_selected.clone(),
            message: format!(
                "Connected to Ollama • {} Qwen 3.5 model{} ready",
                eligible.len(),
                if eligible.len() == 1 { "" } else { "s" }
            ),
            hint: String::new(),
        })
    }

    async fn inspect_show_cached(
        &self,
        endpoint: &str,
        model_name: &str,
        digest: &str,
    ) -> Option<CachedShowEntry> {
        let cache_key = format!("{}|{}|{}", endpoint, model_name, digest);
        if let Ok(guard) = self.show_cache.lock() {
            if let Some(found) = guard.get(&cache_key) {
                return Some(found.clone());
            }
        }

        let resp = self
            .http_no_proxy
            .post(format!("{}/api/show", endpoint))
            .json(&json!({ "model": model_name }))
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            return None;
        }
        let show_json = resp.json::<Value>().await.ok()?;
        let (capabilities, context_length) = parse_show_capabilities_and_context(&show_json);
        let is_qwen35 =
            is_qwen_3_5_identifier(model_name) || is_qwen_3_5_from_show_payload(&show_json);

        let entry = CachedShowEntry {
            capabilities,
            context_length,
            is_qwen35,
        };
        if let Ok(mut guard) = self.show_cache.lock() {
            guard.insert(cache_key, entry.clone());
        }
        Some(entry)
    }

    pub async fn inspect_model(&self, model_name: &str) -> NexusResult<Value> {
        let name = model_name.trim();
        if name.is_empty() {
            return Err(NexusError::Validation("Model name is required.".into()));
        }
        let cfg = self.get_config()?;
        let resp = self
            .http_no_proxy
            .post(format!("{}/api/show", cfg.endpoint_url))
            .json(&json!({ "model": name }))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(friendly_ollama_error(
                    &crate::error::whole(&e),
                    &cfg.endpoint_url,
                    name,
                ))
            })?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(NexusError::NotFound(format!(
                "Model '{}' is not installed in Ollama.",
                name
            )));
        }
        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            return Err(NexusError::Network(friendly_ollama_error(
                &txt,
                &cfg.endpoint_url,
                name,
            )));
        }

        let raw_show: Value = resp.json().await?;
        let (caps, context_length) = parse_show_capabilities_and_context(&raw_show);
        Ok(json!({
            "model": name,
            "is_qwen_3_5": is_qwen_3_5_identifier(name) || is_qwen_3_5_from_show_payload(&raw_show),
            "capabilities": caps,
            "context_length": context_length,
            "details": raw_show.get("details").cloned().unwrap_or(Value::Null),
            "parameters": raw_show.get("parameters").cloned().unwrap_or(Value::Null),
        }))
    }

    /// Loads / warms a Qwen 3.5 model into Ollama memory without generating output.
    pub async fn load_model(
        &self,
        model_override: Option<&str>,
        keep_alive_override: Option<&str>,
    ) -> NexusResult<Value> {
        let cfg = self.get_config()?;
        let model = model_override
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(cfg.selected_model.as_str());
        if model.is_empty() {
            return Err(NexusError::Validation(
                "Choose a model first.".into(),
            ));
        }
        let keep_alive = keep_alive_override
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(cfg.keep_alive.as_str());

        let resp = self
            .http_no_proxy
            .post(format!("{}/api/generate", cfg.endpoint_url))
            .json(&json!({
                "model": model,
                "prompt": "",
                "stream": false,
                "keep_alive": keep_alive,
            }))
            .timeout(Duration::from_secs(90))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(friendly_ollama_error(
                    &crate::error::whole(&e),
                    &cfg.endpoint_url,
                    model,
                ))
            })?;

        if !resp.status().is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            return Err(NexusError::Network(friendly_ollama_error(
                &err_body,
                &cfg.endpoint_url,
                model,
            )));
        }

        self.logger.info(
            "AI",
            &format!(
                "Loaded Ollama model '{}' (keep_alive={})",
                model, keep_alive
            ),
        );
        Ok(json!({ "ok": true, "model": model, "loaded": true, "keep_alive": keep_alive }))
    }

    /// Explicitly unloads a model from GPU VRAM / RAM using Ollama's `keep_alive: 0`.
    pub async fn unload_model(&self, model_override: Option<&str>) -> NexusResult<Value> {
        let cfg = self.get_config()?;
        let model = model_override
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(cfg.selected_model.as_str());
        if model.is_empty() {
            return Err(NexusError::Validation(
                "No active model specified to unload.".into(),
            ));
        }

        let resp = self
            .http_no_proxy
            .post(format!("{}/api/generate", cfg.endpoint_url))
            .json(&json!({
                "model": model,
                "prompt": "",
                "stream": false,
                "keep_alive": 0,
            }))
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| {
                NexusError::Network(friendly_ollama_error(
                    &crate::error::whole(&e),
                    &cfg.endpoint_url,
                    model,
                ))
            })?;

        if !resp.status().is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            return Err(NexusError::Network(friendly_ollama_error(
                &err_body,
                &cfg.endpoint_url,
                model,
            )));
        }

        self.logger.info(
            "AI",
            &format!("Unloaded Ollama model '{}' (keep_alive=0)", model),
        );
        Ok(json!({ "ok": true, "model": model, "loaded": false }))
    }

    pub fn cancel_stream(&self, stream_id: &str) -> bool {
        if let Ok(mut guard) = self.active_streams.lock() {
            if let Some(handle) = guard.remove(stream_id) {
                handle.abort();
                return true;
            }
        }
        false
    }

    // =========================================================================
    // CONVERSATION & MESSAGE PERSISTENCE (SQLite)
    // =========================================================================

    pub fn list_conversations(&self) -> NexusResult<Vec<AiConversationSummary>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT
                    c.id,
                    c.title,
                    c.model,
                    c.pinned,
                    c.created_at,
                    c.updated_at,
                    (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS msg_cnt,
                    COALESCE(
                        (SELECT substr(m2.content, 1, 140)
                         FROM ai_messages m2
                         WHERE m2.conversation_id = c.id
                           AND m2.role != 'system'
                           AND trim(m2.content) != ''
                         ORDER BY m2.seq DESC LIMIT 1),
                        ''
                    ) AS last_preview
                FROM ai_conversations c
                ORDER BY c.pinned DESC, c.updated_at DESC
                "#,
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(AiConversationSummary {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    model: row.get(2)?,
                    pinned: row.get::<_, i64>(3)? != 0,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                    message_count: row.get::<_, i64>(6)?.max(0) as usize,
                    preview: row.get::<_, String>(7)?.replace('\n', " "),
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    /// Every word of `q` in the same message, newest first, capitals and accents aside. A phrase in quotes as it is.
    pub fn search(&self, q: &str) -> NexusResult<Value> {
        let want = crate::study::fold(q);
        let words: Vec<String> = match want.trim().strip_prefix('"').and_then(|w| w.strip_suffix('"')) {
            Some(whole) => vec![whole.trim().to_string()],
            None => want.split_whitespace().map(str::to_string).collect(),
        };
        let words: Vec<String> = words.into_iter().filter(|w| w.chars().count() >= 2).take(8).collect();
        if words.is_empty() {
            return Ok(serde_json::json!([]));
        }
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT m.id, m.conversation_id, c.title, m.role, m.content, m.created_at FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id
                 WHERE m.role != 'system' AND m.content != '' ORDER BY m.created_at DESC",
            )?;
            let mut rows = stmt.query([])?;
            let mut out = Vec::new();
            while let Some(r) = rows.next()? {
                let content: String = r.get(4)?;
                let Some((line, marks)) = excerpt(&content, &words) else { continue };
                out.push(serde_json::json!({ "message_id": r.get::<_, String>(0)?, "conversation_id": r.get::<_, String>(1)?, "title": r.get::<_, String>(2)?, "role": r.get::<_, String>(3)?, "at": r.get::<_, String>(5)?, "line": line, "marks": marks }));
                if out.len() >= 60 {
                    break;
                }
            }
            Ok(Value::Array(out))
        })
    }

    pub fn get_conversation(&self, id: &str) -> NexusResult<AiConversationDetail> {
        self.db.with_conn(|conn| {
            let mut c_stmt = conn.prepare(
                "SELECT id, title, model, system_prompt, pinned, created_at, updated_at FROM ai_conversations WHERE id = ?1",
            )?;
            let conv = c_stmt
                .query_row(params![id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, i64>(4)? != 0,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                    ))
                })
                .optional()?
                .ok_or_else(|| NexusError::NotFound("This conversation is not there any more.".into()))?;

            let mut m_stmt = conn.prepare(
                r#"
                SELECT id, conversation_id, seq, role, content, thinking, model,
                       attachments_json, stats_json, status, error_msg, created_at, metadata_json
                FROM ai_messages
                WHERE conversation_id = ?1
                ORDER BY seq ASC
                "#,
            )?;
            let rows = m_stmt.query_map(params![id], |row| {
                let att_raw: String = row.get(7)?;
                let stats_raw: Option<String> = row.get(8)?;
                let meta_raw: String = row.get::<_, String>(12).unwrap_or_default();
                let attachments: Vec<AiAttachment> =
                    serde_json::from_str(&att_raw).unwrap_or_default();
                let stats: Option<AiGenerationStats> =
                    stats_raw.and_then(|s| serde_json::from_str(&s).ok());
                let metadata: Option<Value> = serde_json::from_str::<Value>(&meta_raw)
                    .ok()
                    .filter(|v| v.is_object() && !v.as_object().map(|o| o.is_empty()).unwrap_or(true));
                Ok(AiChatMessage {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    seq: row.get(2)?,
                    role: row.get(3)?,
                    content: row.get(4)?,
                    thinking: row.get(5)?,
                    model: row.get(6)?,
                    attachments,
                    stats,
                    metadata,
                    status: row.get(9)?,
                    error_msg: row.get(10)?,
                    created_at: row.get(11)?,
                })
            })?;
            let mut messages = Vec::new();
            for r in rows {
                messages.push(r?);
            }

            Ok(AiConversationDetail {
                id: conv.0,
                title: conv.1,
                model: conv.2,
                system_prompt: conv.3,
                pinned: conv.4,
                created_at: conv.5,
                updated_at: conv.6,
                messages,
            })
        })
    }

    pub fn create_conversation(
        &self,
        title: Option<&str>,
        model: Option<&str>,
        system_prompt: Option<&str>,
    ) -> NexusResult<AiConversationDetail> {
        let cfg = self.get_config()?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let clean_title = title
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("New Conversation")
            .chars()
            .take(120)
            .collect::<String>();
        let clean_model = model
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(cfg.selected_model.as_str())
            .to_string();
        let clean_sys = system_prompt
            .map(|s| s.to_string())
            .unwrap_or_else(|| cfg.system_prompt.clone());

        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO ai_conversations (id, title, model, system_prompt, pinned, created_at, updated_at)
                VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6)
                "#,
                params![id, clean_title, clean_model, clean_sys, now, now],
            )?;
            Ok(())
        })?;

        self.get_conversation(&id)
    }

    pub fn rename_conversation(
        &self,
        id: &str,
        title: &str,
        pinned: Option<bool>,
    ) -> NexusResult<AiConversationSummary> {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err(NexusError::Validation(
                "Conversation title cannot be empty.".into(),
            ));
        }
        let clipped: String = clean_title.chars().take(120).collect();
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            let changed = if let Some(pin) = pinned {
                conn.execute(
                    "UPDATE ai_conversations SET title = ?1, pinned = ?2, updated_at = ?3 WHERE id = ?4",
                    params![clipped, if pin { 1i64 } else { 0i64 }, now, id],
                )?
            } else {
                conn.execute(
                    "UPDATE ai_conversations SET title = ?1, updated_at = ?2 WHERE id = ?3",
                    params![clipped, now, id],
                )?
            };
            if changed == 0 {
                return Err(NexusError::NotFound("This conversation is not there any more.".into()));
            }
            Ok(())
        })?;

        self.list_conversations()?
            .into_iter()
            .find(|c| c.id == id)
            .ok_or_else(|| NexusError::NotFound("This conversation is not there any more.".into()))
    }

    pub fn delete_conversation(&self, id: &str) -> NexusResult<()> {
        // Collect stored attachment image paths to clean up orphan files safely
        let stored_paths: Vec<String> = self
            .get_conversation(id)
            .map(|d| {
                d.messages
                    .into_iter()
                    .flat_map(|m| m.attachments.into_iter().filter_map(|a| a.stored_path))
                    .collect()
            })
            .unwrap_or_default();

        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM ai_conversations WHERE id = ?1", params![id])?;
            Ok(())
        })?;

        let att_root = self.data_dir.join("AI-Attachments");
        for sp in stored_paths {
            let p = Path::new(&sp);
            if p.starts_with(&att_root) && p.is_file() {
                let _ = std::fs::remove_file(p);
            }
        }
        Ok(())
    }

    pub fn delete_message(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> NexusResult<AiConversationDetail> {
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                "DELETE FROM ai_messages WHERE id = ?1 AND conversation_id = ?2",
                params![message_id, conversation_id],
            )?;
            conn.execute(
                "UPDATE ai_conversations SET updated_at = ?1 WHERE id = ?2",
                params![now, conversation_id],
            )?;
            Ok(())
        })?;
        self.get_conversation(conversation_id)
    }

    fn next_seq(&self, conversation_id: &str) -> NexusResult<i64> {
        self.db.with_conn(|conn| {
            let max_seq: Option<i64> = conn.query_row(
                "SELECT MAX(seq) FROM ai_messages WHERE conversation_id = ?1",
                params![conversation_id],
                |r| r.get(0),
            )?;
            Ok(max_seq.unwrap_or(0) + 1)
        })
    }

    fn insert_message(&self, msg: &AiChatMessage) -> NexusResult<()> {
        let att_json = serde_json::to_string(&msg.attachments)?;
        let stats_json = msg
            .stats
            .as_ref()
            .and_then(|s| serde_json::to_string(s).ok());
        let meta_json = msg
            .metadata
            .as_ref()
            .and_then(|m| serde_json::to_string(m).ok())
            .unwrap_or_else(|| "{}".to_string());
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO ai_messages (
                    id, conversation_id, seq, role, content, thinking, model,
                    attachments_json, stats_json, metadata_json, status, error_msg, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                "#,
                params![
                    msg.id,
                    msg.conversation_id,
                    msg.seq,
                    msg.role,
                    msg.content,
                    msg.thinking,
                    msg.model,
                    att_json,
                    stats_json,
                    meta_json,
                    msg.status,
                    msg.error_msg,
                    msg.created_at,
                ],
            )?;
            conn.execute(
                "UPDATE ai_conversations SET model = CASE WHEN ?1 != '' THEN ?1 ELSE model END, updated_at = ?2 WHERE id = ?3",
                params![msg.model, msg.created_at, msg.conversation_id],
            )?;
            Ok(())
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn update_assistant_message(
        &self,
        msg_id: &str,
        conversation_id: &str,
        content: &str,
        thinking: &str,
        status: &str,
        error_msg: Option<&str>,
        stats: Option<&AiGenerationStats>,
    ) -> NexusResult<()> {
        self.update_assistant_message_with_meta(
            msg_id,
            conversation_id,
            content,
            thinking,
            status,
            error_msg,
            stats,
            None,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn update_assistant_message_with_meta(
        &self,
        msg_id: &str,
        conversation_id: &str,
        content: &str,
        thinking: &str,
        status: &str,
        error_msg: Option<&str>,
        stats: Option<&AiGenerationStats>,
        actual_model: Option<&str>,
        metadata: Option<&Value>,
    ) -> NexusResult<()> {
        let stats_json = stats.and_then(|s| serde_json::to_string(s).ok());
        let meta_json_opt = metadata.and_then(|m| serde_json::to_string(m).ok());
        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                UPDATE ai_messages
                SET content = ?1,
                    thinking = ?2,
                    status = ?3,
                    error_msg = ?4,
                    stats_json = ?5,
                    model = COALESCE(?6, model),
                    metadata_json = COALESCE(?7, metadata_json)
                WHERE id = ?8 AND conversation_id = ?9
                "#,
                params![
                    content,
                    thinking,
                    status,
                    error_msg,
                    stats_json,
                    actual_model,
                    meta_json_opt,
                    msg_id,
                    conversation_id
                ],
            )?;
            conn.execute(
                "UPDATE ai_conversations SET updated_at = ?1 WHERE id = ?2",
                params![now, conversation_id],
            )?;
            Ok(())
        })
    }

    // =========================================================================
    // MULTIMODAL ATTACHMENTS & FILE EXTRACTION
    // =========================================================================

    pub fn prepare_staged_attachment(&self, staged_path: &Path, original_filename: &str) -> NexusResult<AiAttachment> {
        use sha2::Digest;
        if !staged_path.is_file() {
            return Err(NexusError::NotFound(format!("{original_filename} is not there any more.")));
        }
        let bytes = std::fs::read(staged_path)?;
        let name = match original_filename.trim() {
            "" => staged_path.file_name().and_then(|n| n.to_str()).unwrap_or("attachment").to_string(),
            n => n.to_string(),
        };
        let ext = Path::new(&name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        let no = |m: String| NexusError::Validation(format!("'{name}': {m}"));
        // The words of another part of NEXUS, with the name of the file before them.
        let named = |e: NexusError| match e {
            NexusError::Validation(m) | NexusError::Conversion(m) | NexusError::Auth(m) => no(m),
            other => other,
        };
        let file = AiAttachment {
            id: Uuid::new_v4().to_string(),
            kind: "file".into(),
            filename: name.clone(),
            size_bytes: bytes.len() as u64,
            prints: vec![("MD5".into(), hex::encode(md5::Md5::digest(&bytes))), ("SHA-1".into(), hex::encode(sha1::Sha1::digest(&bytes))), ("SHA-256".into(), hex::encode(sha2::Sha256::digest(&bytes)))],
            ..Default::default()
        };
        let with_text = |text: &str, mime: &str, more: bool| {
            let (clipped, cut, count) = clip_extracted_text(text);
            Ok(AiAttachment { mime_type: mime.into(), extracted_text: Some(clipped), truncated: cut || more, char_count: Some(count), ..file.clone() })
        };

        // 1. Pictures, for a model that can see
        if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "jfif" | "webp" | "bmp" | "gif" | "tif" | "tiff" | "heic" | "heif" | "avif") {
            if bytes.len() > MAX_IMAGE_INPUT_BYTES {
                return Err(no(format!("this picture is {} large, and 20 MB is the most.", crate::downloader::human_bytes(file.size_bytes))));
            }
            let picture = crate::pictures::taken(staged_path, 20_000).map_err(named)?;
            // What is kept is what the model sees: the right way up, and with paper under what is transparent.
            let flat = image::DynamicImage::ImageRgb8(crate::pictures::on_paper(&picture));
            let most = MAX_IMAGE_DIMENSION_PX;
            let kept = if picture.width().max(picture.height()) > most { flat.resize(most, most, image::imageops::FilterType::Triangle) } else { flat };

            let folder = self.data_dir.join("AI-Attachments");
            std::fs::create_dir_all(&folder)?;
            let bad = |e: image::ImageError| NexusError::Internal(e.to_string());
            let jpeg = |img: &image::DynamicImage, quality: u8| -> NexusResult<Vec<u8>> {
                let mut out = Vec::new();
                img.write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)).map_err(bad)?;
                Ok(out)
            };
            let (path, mime) = if ext == "png" && bytes.len() <= 4 * 1024 * 1024 {
                let path = folder.join(format!("{}.png", file.id));
                kept.save_with_format(&path, ImageFormat::Png).map_err(bad)?;
                (path, "image/png")
            } else {
                let path = folder.join(format!("{}.jpg", file.id));
                std::fs::write(&path, jpeg(&kept, 90)?)?;
                (path, "image/jpeg")
            };
            return Ok(AiAttachment {
                kind: "image".into(),
                mime_type: mime.into(),
                stored_path: Some(path.to_string_lossy().into_owned()),
                preview_data_url: Some(format!("data:image/jpeg;base64,{}", B64.encode(jpeg(&kept.thumbnail(220, 220), 80)?))),
                width: Some(picture.width()),
                height: Some(picture.height()),
                ..file
            });
        }

        // 2. PDF and Word
        if ext == "pdf" {
            let (text, more) = extract_pdf_text(staged_path).map_err(named)?;
            if text.is_empty() {
                return Err(no("this PDF has no text in it, only pictures of pages. Save its pages as pictures in PDF Studio, and give those to a model that can see.".into()));
            }
            return with_text(&text, "application/pdf", more);
        }
        if ext == "docx" {
            let text = crate::documents::read_docx(staged_path).map_err(named)?;
            if text.trim().is_empty() {
                return Err(no("this Word document has no text in it.".into()));
            }
            return with_text(text.trim(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", false);
        }

        // 3. Plain text, data and code
        const TEXTS: [&str; 45] = [
            "txt", "md", "markdown", "rst", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "log", "srt", "vtt", "py", "rs", "ts", "tsx", "js", "jsx", "mjs", "cjs", "html",
            "htm", "css", "scss", "sql", "sh", "bash", "zsh", "bat", "cmd", "ps1", "c", "h", "cpp", "hpp", "cs", "java", "go", "rb",
        ];
        if TEXTS.contains(&ext.as_str()) || matches!(ext.as_str(), "php" | "swift" | "kt" | "lua" | "r" | "svg") {
            if bytes.len() > 8 * 1024 * 1024 {
                return Err(no("this text is more than 8 MB long.".into()));
            }
            // A program or a picture with the name of a text. Text in UTF-16 has zeros too, and says what it is in its first two bytes.
            let utf16 = bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]);
            if !utf16 && bytes.iter().take(4096).any(|&b| b == 0) {
                return Err(no("this is not text, whatever its name says.".into()));
            }
            // As old programs of Windows saved it too, where "perché" is no valid UTF-8.
            return with_text(&crate::documents::decode(&bytes), "text/plain", false);
        }
        Err(no("NEXUS AI cannot read this kind of file. It takes pictures, PDF and Word (.docx) files with text in them, and files of plain text or code.".into()))
    }

    pub fn save_code_snippet(
        &self,
        code: &str,
        language: Option<&str>,
        filename: Option<&str>,
    ) -> NexusResult<Value> {
        let s = self.settings.get()?;
        let out_dir = PathBuf::from(&s.download_dir).join("AI-Snippets");
        std::fs::create_dir_all(&out_dir)?;

        let ext = match language.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "rust" | "rs" => "rs",
            "python" | "py" => "py",
            "typescript" | "ts" => "ts",
            "tsx" => "tsx",
            "javascript" | "js" => "js",
            "jsx" => "jsx",
            "json" => "json",
            "html" => "html",
            "css" => "css",
            "sql" => "sql",
            "sh" | "bash" | "shell" => "sh",
            "powershell" | "ps1" => "ps1",
            "bat" | "cmd" => "bat",
            "yaml" | "yml" => "yaml",
            "toml" => "toml",
            "xml" => "xml",
            "svg" => "svg",
            "cpp" | "c++" => "cpp",
            "c" => "c",
            "go" => "go",
            "java" => "java",
            "markdown" | "md" => "md",
            _ => "txt",
        };

        let raw_name = filename
            .map(|f| f.trim())
            .filter(|f| !f.is_empty())
            .map(String::from)
            .unwrap_or_else(|| {
                format!(
                    "nexus_snippet_{}.{}",
                    Local::now().format("%Y%m%d_%H%M%S"),
                    ext
                )
            });

        let safe_name = crate::names::safe(&raw_name, 150)
            .unwrap_or_else(|| format!("nexus_snippet_{}", Local::now().format("%Y%m%d_%H%M%S")));
        let wanted = if Path::new(&safe_name).extension().is_none() {
            format!("{}.{}", safe_name, ext)
        } else {
            safe_name
        };
        // The second "main.py" does not take the place of the first.
        let target = crate::names::free(&out_dir, &wanted);
        let final_name = target
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();

        std::fs::write(&target, code.as_bytes())?;
        Ok(json!({
            "output_path": target.to_string_lossy(),
            "filename": final_name,
            "size_bytes": code.len(),
        }))
    }

    // =========================================================================
    // OMNIBRAIN UNIFIED TOOLS, MEMORY & TELEMETRY FACADE
    // =========================================================================

    pub async fn execute_tool_prompt(&self, prompt: &str, attachments: &[AiAttachment]) -> Value {
        let outputs = self.run_parallel_tools(prompt, attachments).await;
        json!({
            "count": outputs.len(),
            "outputs": outputs,
        })
    }

    pub fn memory_list(&self, approved_only: bool) -> NexusResult<Value> {
        let items = list_memories(&self.db, approved_only)?;
        Ok(json!(items))
    }

    pub fn memory_upsert(&self, args: &Value) -> NexusResult<Value> {
        let id = args.get("id").and_then(|v| v.as_str()).map(String::from);
        let scope = args
            .get("scope")
            .and_then(|v| v.as_str())
            .unwrap_or("global");
        let category = args
            .get("category")
            .and_then(|v| v.as_str())
            .unwrap_or("preference");
        let key = args.get("key").and_then(|v| v.as_str()).unwrap_or("");
        let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let approved = args
            .get("approved")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let pinned = args
            .get("pinned")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let saved = crate::omnibrain_router::upsert_memory(
            &self.db, id, scope, category, key, content, approved, pinned,
        )?;
        Ok(json!(saved))
    }

    pub fn memory_delete(&self, id: &str) -> NexusResult<Value> {
        crate::omnibrain_router::delete_memory(&self.db, id)
    }

    pub fn memory_clear(&self) -> NexusResult<Value> {
        crate::omnibrain_router::clear_memories(&self.db)
    }

    pub fn telemetry_summary(&self) -> NexusResult<Value> {
        crate::omnibrain_router::get_telemetry_summary(&self.db)
    }

    async fn run_parallel_tools(
        &self,
        prompt: &str,
        attachments: &[AiAttachment],
    ) -> Vec<OmniToolOutput> {
        let prompt_owned = prompt.to_string();
        let atts_owned = attachments.to_vec();
        let db_clone = self.db.clone();
        let own_port = std::env::var("NEXUS_PORT")
            .ok()
            .and_then(|p| p.parse::<u16>().ok());

        let sync_fut = tokio::task::spawn_blocking(move || {
            if let Some(output) = crate::omnibrain_chemistry::run(&prompt_owned)
                .or_else(|| crate::omnibrain_network::run(&prompt_owned))
            {
                return vec![output];
            }
            // Exact science tools: when one answers, the generic calculators stay out.
            let science = crate::science::run_all(&prompt_owned);
            if science.iter().any(|o| o.ok) {
                return science;
            }
            let mut list = science;
            if let Some(o) = run_binary_ascii_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_hex_converter_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_base64_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_json_validator_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_datetime_tool(&prompt_owned) {
                list.push(o);
            }
            let conversions = crate::units::run(&prompt_owned);
            if conversions.is_empty() {
                list.extend(run_bytes_tool(&prompt_owned));
            }
            list.extend(conversions);
            if let Some(o) = run_statistics_analyzer_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_hardware_sensor_tool(&prompt_owned) {
                list.push(o);
            }
            // In a list of questions one tool must not stand in for the others.
            if list.is_empty() || numbered_tasks(&prompt_owned) > 0 {
                list.extend(crate::calc::run(&prompt_owned));
            }
            list.extend(run_word_tool(&prompt_owned));
            list.extend(run_day_after_tool(&prompt_owned));
            list.extend(run_code_tools_on_prompt(&prompt_owned));
            if let Some(o) = run_text_comparison_tool(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_contradiction_and_claim_auditor(&prompt_owned) {
                list.push(o);
            }
            if let Some(o) = run_workspace_search_tool(&db_clone, &prompt_owned) {
                list.push(o);
            }
            list.extend(run_document_and_file_tools(&prompt_owned, &atts_owned));
            list.extend(crate::omnibrain_picture::run(&prompt_owned, &atts_owned));
            list
        });

        let web_fut = run_web_research_tool(prompt, own_port);
        let (sync_res, web_opt) = tokio::join!(sync_fut, web_fut);
        let mut combined = sync_res.unwrap_or_default();
        if let Some(w) = web_opt {
            combined.push(w);
        }
        combined
    }

    // =========================================================================
    // REAL-TIME STREAMING CHAT (`POST /api/chat` + OMNIBRAIN ROUTER)
    // =========================================================================

    pub async fn start_chat_stream(
        &self,
        req: AiStreamChatRequest,
    ) -> NexusResult<mpsc::Receiver<String>> {
        let mut cfg_raw = self.get_config_raw()?;

        let temperature = req.temperature.unwrap_or(cfg_raw.temperature);
        if !temperature.is_finite() || !(0.0..=2.0).contains(&temperature) {
            return Err(NexusError::Validation(
                "Temperature must be between 0.0 and 2.0.".into(),
            ));
        }
        let requested_num_ctx = req.num_ctx.unwrap_or(cfg_raw.num_ctx);
        if !(512..=131_072).contains(&requested_num_ctx) {
            return Err(NexusError::Validation(
                "Context length (num_ctx) must be between 512 and 131072.".into(),
            ));
        }
        let keep_alive = req
            .keep_alive
            .clone()
            .filter(|s| is_valid_keep_alive(s.trim()))
            .unwrap_or_else(|| cfg_raw.keep_alive.clone());
        let thinking_enabled = req.thinking_enabled.unwrap_or(cfg_raw.thinking_enabled);
        let detail_level = req
            .detail_level
            .clone()
            .unwrap_or_else(|| cfg_raw.detail_level.clone());

        let explicit_model_opt = req
            .model
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());

        // Online help of older versions is not used: NEXUS AI answers with the model on this
        // computer, or with one of your own AI services when you choose it (`api:<id>:<model>`).
        cfg_raw.fallback_providers.clear();
        let api_choice: Option<(String, String)> =
            match explicit_model_opt.and_then(|m| m.strip_prefix("api:")) {
                Some(rest) => {
                    let (pid, model) = rest
                        .split_once(':')
                        .filter(|(p, m)| !p.is_empty() && !m.trim().is_empty())
                        .ok_or_else(|| NexusError::Validation("Choose the model again.".into()))?;
                    let services = self
                        .services
                        .get()
                        .ok_or_else(|| NexusError::Internal("Your AIs are not ready.".into()))?;
                    let (p, key) = services.chat_target(pid)?;
                    let id = format!("api-{pid}");
                    cfg_raw.fallback_providers.insert(
                        0,
                        crate::omnibrain_router::OmniSecondaryProvider {
                            id: id.clone(),
                            name: p.name.clone(),
                            kind: "openai_compatible".into(),
                            base_url: p.base_url.clone(),
                            api_key: key.unwrap_or_default(),
                            default_model: model.trim().to_string(),
                            supports_vision: false,
                            enabled: true,
                            cost_per_1k_input_usd: 0.0,
                            cost_per_1k_output_usd: 0.0,
                        },
                    );
                    // The other models you chose answer if this one is down (as NVIDIA's DEGRADED).
                    for (n, m) in services
                        .chat_models()
                        .unwrap_or_default()
                        .iter()
                        .enumerate()
                    {
                        let (Some(opid), Some(om)) = (m["provider"].as_str(), m["model"].as_str())
                        else {
                            continue;
                        };
                        if opid == pid && om == model.trim() {
                            continue;
                        }
                        if let Ok((op, okey)) = services.chat_target(opid) {
                            cfg_raw.fallback_providers.push(
                                crate::omnibrain_router::OmniSecondaryProvider {
                                    id: format!("api-{opid}-{n}"),
                                    name: op.name.clone(),
                                    kind: "openai_compatible".into(),
                                    base_url: op.base_url.clone(),
                                    api_key: okey.unwrap_or_default(),
                                    default_model: om.to_string(),
                                    supports_vision: false,
                                    enabled: true,
                                    cost_per_1k_input_usd: 0.0,
                                    cost_per_1k_output_usd: 0.0,
                                },
                            );
                        }
                    }
                    Some((id, model.trim().to_string()))
                }
                None => None,
            };
        let explicit_model_opt = if api_choice.is_some() {
            None
        } else {
            explicit_model_opt
        };

        let effective_routing_mode = if api_choice.is_some() {
            "api".to_string()
        } else if let Some(rm) = req.routing_mode.as_deref() {
            rm.trim().to_ascii_lowercase()
        } else if let Some(em) = explicit_model_opt {
            if em.eq_ignore_ascii_case("auto") {
                "auto".to_string()
            } else {
                "manual".to_string()
            }
        } else {
            cfg_raw.routing_mode.clone()
        };

        // Determine existing conversation (if any) so regenerate/continue/edit know their effective prompt & attachments
        let existing_conv_opt = match req
            .conversation_id
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            Some(cid) => Some(self.get_conversation(cid)?),
            None => None,
        };

        let action = req.action.trim().to_ascii_lowercase();
        let (effective_prompt, effective_attachments): (String, Vec<AiAttachment>) =
            match action.as_str() {
                "regenerate" | "continue" => {
                    if let Some(ref c) = existing_conv_opt {
                        let last_u = c.messages.iter().rev().find(|m| m.role == "user");
                        (
                            last_u.map(|m| m.content.clone()).unwrap_or_default(),
                            last_u.map(|m| m.attachments.clone()).unwrap_or_default(),
                        )
                    } else {
                        (req.content.clone(), req.attachments.clone())
                    }
                }
                "edit" => {
                    if req.attachments.is_empty() {
                        if let (Some(c), Some(tid)) =
                            (&existing_conv_opt, req.target_message_id.as_deref())
                        {
                            let prev_atts = c
                                .messages
                                .iter()
                                .find(|m| m.id == tid)
                                .map(|m| m.attachments.clone())
                                .unwrap_or_default();
                            (req.content.clone(), prev_atts)
                        } else {
                            (req.content.clone(), req.attachments.clone())
                        }
                    } else {
                        (req.content.clone(), req.attachments.clone())
                    }
                }
                _ => (req.content.clone(), req.attachments.clone()),
            };

        let task_profile = classify_task(&effective_prompt, &effective_attachments);

        // OMNIBRAIN r25 — Dynamic Response Intelligence policy (REISON VISION):
        // length/effort/risk selection, explicit-style override, social fast path.
        // Deterministic + measured; social fast path skips tools & memory reads.
        let mut response_policy = compute_policy(PolicyInput {
            prompt: &effective_prompt,
            task_profile: &task_profile,
            config_detail_level: &detail_level,
            has_documents: effective_attachments.iter().any(|a| a.kind != "image"),
            has_images: effective_attachments.iter().any(|a| a.kind == "image"),
        });
        // A list of questions needs room for every answer.
        let tasks = numbered_tasks(&effective_prompt);
        if tasks > 0 {
            response_policy.soft_output_budget_tokens = response_policy
                .soft_output_budget_tokens
                .max((tasks as u32 * 170).min(4000));
        }
        let answer_room = num_predict_for(response_policy.soft_output_budget_tokens);
        let think_room = think_budget_for(response_policy.effort, tasks);

        // Probe live status only when needed for Auto routing (or inspect specific model in Manual mode)
        let status_snapshot =
            self.status_and_models(None)
                .await
                .unwrap_or(OllamaConnectionStatus {
                    state: "endpoint_unreachable".into(),
                    connected: false,
                    endpoint_url: cfg_raw.endpoint_url.clone(),
                    ollama_version: None,
                    ollama_binary_detected: false,
                    total_installed_models: 0,
                    models: Vec::new(),
                    selected_model: cfg_raw.selected_model.clone(),
                    message: String::new(),
                    hint: String::new(),
                });

        let loaded_names: Vec<String> = status_snapshot
            .models
            .iter()
            .filter(|m| m.loaded)
            .map(|m| m.name.clone())
            .collect();
        let perf_stats = load_recent_model_perf(&self.db);

        let mut route = select_optimal_route(
            &task_profile,
            &effective_routing_mode,
            explicit_model_opt,
            &cfg_raw.selected_model,
            thinking_enabled,
            requested_num_ctx,
            &status_snapshot.models,
            &loaded_names,
            &cfg_raw.fallback_providers,
            &perf_stats,
        );
        if let Some((id, model)) = &api_choice {
            // The person chose this model: it answers, whatever Ollama has.
            route.primary_provider = format!("openai_compatible:{id}");
            route.primary_model = model.clone();
            route.escalation_model = None;
            route.use_thinking = false;
            route.reason = "Your AI service, chosen in the chat.".into();
        }

        // Strict Manual-mode validations (preserving exact Qwen 3.5 & vision checks when user pins a model!)
        let mut model_caps = AiModelCapabilities::default();
        if effective_routing_mode == "manual" {
            let manual_model = route.primary_model.trim().to_string();
            if manual_model.is_empty() {
                return Err(NexusError::Validation(
                    "Choose a model first."
                        .into(),
                ));
            }
            let inspected = self
                .inspect_show_cached(&cfg_raw.endpoint_url, &manual_model, "")
                .await;
            let is_eligible = is_qwen_3_5_identifier(&manual_model)
                || inspected.as_ref().map(|i| i.is_qwen35).unwrap_or(false);
            if !is_eligible {
                return Err(NexusError::Validation(format!(
                    "'{manual_model}' is not a Qwen 3.5 model. NEXUS AI works with those."
                )));
            }
            model_caps = inspected.map(|i| i.capabilities).unwrap_or_default();
            if effective_attachments.iter().any(|a| a.kind == "image")
                && !model_caps.supports_vision
            {
                return Err(NexusError::Validation(format!(
                    "'{manual_model}' cannot see pictures. Choose “Best for each question”, or a model that can."
                )));
            }
            if cfg_raw.selected_model != manual_model {
                cfg_raw.selected_model = manual_model;
                let _ = self.save_config(&cfg_raw);
            }
        } else {
            if route.primary_provider == "unavailable" {
                return Err(NexusError::Validation(
                    "NEXUS AI needs a model: open Ollama and get a Qwen 3.5, or add one of your own AIs in My AIs."
                        .into(),
                ));
            }
            if route.primary_provider == "ollama" {
                if let Some(found) = status_snapshot
                    .models
                    .iter()
                    .find(|m| m.name == route.primary_model)
                {
                    model_caps = found.capabilities.clone();
                } else if let Some(insp) = self
                    .inspect_show_cached(&cfg_raw.endpoint_url, &route.primary_model, "")
                    .await
                {
                    model_caps = insp.capabilities;
                }
            } else if route.primary_provider.starts_with("openai_compatible:") {
                let pid = route
                    .primary_provider
                    .trim_start_matches("openai_compatible:");
                model_caps.supports_vision = cfg_raw
                    .fallback_providers
                    .iter()
                    .find(|p| p.id == pid)
                    .map(|p| p.supports_vision)
                    .unwrap_or(false);
            }
        }

        let initial_model_label = route.primary_model.clone();

        // Resolve or create conversation
        let conv = match existing_conv_opt {
            Some(c) => c,
            None => {
                let auto_title = derive_conversation_title(&req.content, &req.attachments);
                self.create_conversation(
                    Some(&auto_title),
                    Some(&initial_model_label),
                    req.system_prompt.as_deref(),
                )?
            }
        };

        let conv_id = conv.id.clone();

        // Mutate conversation turns according to action ("send" | "edit" | "regenerate" | "continue")
        let mut continue_seed_content = String::new();
        let mut continue_seed_thinking = String::new();
        let assistant_msg_id: String;
        let user_msg_id_opt: Option<String>;

        match action.as_str() {
            "edit" => {
                let target_id = req.target_message_id.as_deref().ok_or_else(|| {
                    NexusError::Validation("Missing target_message_id for edit action.".into())
                })?;
                let target_msg = conv
                    .messages
                    .iter()
                    .find(|m| m.id == target_id && m.role == "user")
                    .cloned()
                    .ok_or_else(|| NexusError::NotFound("This question is not in the conversation any more.".into()))?;

                let new_text = req.content.trim().to_string();
                let final_atts = if req.attachments.is_empty() {
                    target_msg.attachments.clone()
                } else {
                    req.attachments.clone()
                };
                if new_text.is_empty() && final_atts.is_empty() {
                    return Err(NexusError::Validation(
                        "Edited message cannot be empty.".into(),
                    ));
                }

                let att_json = serde_json::to_string(&final_atts)?;
                self.db.with_conn(|conn| {
                    conn.execute(
                        "DELETE FROM ai_messages WHERE conversation_id = ?1 AND seq > ?2",
                        params![conv_id, target_msg.seq],
                    )?;
                    conn.execute(
                        "UPDATE ai_messages SET content = ?1, attachments_json = ?2 WHERE id = ?3 AND conversation_id = ?4",
                        params![new_text, att_json, target_id, conv_id],
                    )?;
                    Ok(())
                })?;
                user_msg_id_opt = Some(target_id.to_string());

                let a_seq = self.next_seq(&conv_id)?;
                assistant_msg_id = Uuid::new_v4().to_string();
                let placeholder = AiChatMessage {
                    id: assistant_msg_id.clone(),
                    conversation_id: conv_id.clone(),
                    seq: a_seq,
                    role: "assistant".into(),
                    content: String::new(),
                    thinking: String::new(),
                    model: initial_model_label.clone(),
                    attachments: Vec::new(),
                    stats: None,
                    metadata: None,
                    status: "generating".into(),
                    error_msg: None,
                    created_at: Utc::now().to_rfc3339(),
                };
                self.insert_message(&placeholder)?;
            }

            "regenerate" => {
                let target_opt = if let Some(tid) = req.target_message_id.as_deref() {
                    conv.messages.iter().find(|m| m.id == tid).cloned()
                } else {
                    conv.messages.last().cloned()
                };

                if let Some(target) = target_opt {
                    if target.role == "assistant" {
                        self.db.with_conn(|conn| {
                            conn.execute(
                                "DELETE FROM ai_messages WHERE conversation_id = ?1 AND seq >= ?2",
                                params![conv_id, target.seq],
                            )?;
                            Ok(())
                        })?;
                    } else if target.role == "user" {
                        self.db.with_conn(|conn| {
                            conn.execute(
                                "DELETE FROM ai_messages WHERE conversation_id = ?1 AND seq > ?2",
                                params![conv_id, target.seq],
                            )?;
                            Ok(())
                        })?;
                    }
                }
                user_msg_id_opt = None;
                let a_seq = self.next_seq(&conv_id)?;
                assistant_msg_id = Uuid::new_v4().to_string();
                let placeholder = AiChatMessage {
                    id: assistant_msg_id.clone(),
                    conversation_id: conv_id.clone(),
                    seq: a_seq,
                    role: "assistant".into(),
                    content: String::new(),
                    thinking: String::new(),
                    model: initial_model_label.clone(),
                    attachments: Vec::new(),
                    stats: None,
                    metadata: None,
                    status: "generating".into(),
                    error_msg: None,
                    created_at: Utc::now().to_rfc3339(),
                };
                self.insert_message(&placeholder)?;
            }

            "continue" => {
                let target_assistant = if let Some(tid) = req.target_message_id.as_deref() {
                    conv.messages
                        .iter()
                        .find(|m| m.id == tid && m.role == "assistant")
                        .cloned()
                } else {
                    conv.messages
                        .iter()
                        .rev()
                        .find(|m| m.role == "assistant")
                        .cloned()
                }
                .ok_or_else(|| {
                    NexusError::Validation("No assistant message found to continue.".into())
                })?;

                continue_seed_content = target_assistant.content.clone();
                continue_seed_thinking = target_assistant.thinking.clone();
                assistant_msg_id = target_assistant.id.clone();
                user_msg_id_opt = None;
                self.update_assistant_message(
                    &assistant_msg_id,
                    &conv_id,
                    &continue_seed_content,
                    &continue_seed_thinking,
                    "generating",
                    None,
                    target_assistant.stats.as_ref(),
                )?;
            }

            _ => {
                let clean_text = req.content.trim().to_string();
                if clean_text.is_empty() && req.attachments.is_empty() {
                    return Err(NexusError::Validation(
                        "Enter a message or attach a file before sending.".into(),
                    ));
                }

                if conv.messages.is_empty() && conv.title == "New Conversation" {
                    let auto_title = derive_conversation_title(&clean_text, &req.attachments);
                    let _ = self.rename_conversation(&conv_id, &auto_title, None);
                }

                let u_seq = self.next_seq(&conv_id)?;
                let uid = Uuid::new_v4().to_string();
                let user_msg = AiChatMessage {
                    id: uid.clone(),
                    conversation_id: conv_id.clone(),
                    seq: u_seq,
                    role: "user".into(),
                    content: clean_text,
                    thinking: String::new(),
                    model: initial_model_label.clone(),
                    attachments: req.attachments.clone(),
                    stats: None,
                    metadata: None,
                    status: "completed".into(),
                    error_msg: None,
                    created_at: Utc::now().to_rfc3339(),
                };
                self.insert_message(&user_msg)?;
                user_msg_id_opt = Some(uid);

                let a_seq = self.next_seq(&conv_id)?;
                assistant_msg_id = Uuid::new_v4().to_string();
                let placeholder = AiChatMessage {
                    id: assistant_msg_id.clone(),
                    conversation_id: conv_id.clone(),
                    seq: a_seq,
                    role: "assistant".into(),
                    content: String::new(),
                    thinking: String::new(),
                    model: initial_model_label.clone(),
                    attachments: Vec::new(),
                    stats: None,
                    metadata: None,
                    status: "generating".into(),
                    error_msg: None,
                    created_at: Utc::now().to_rfc3339(),
                };
                self.insert_message(&placeholder)?;
            }
        }

        let updated_conv = self.get_conversation(&conv_id)?;
        let base_sys_prompt = req
            .system_prompt
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                if !updated_conv.system_prompt.trim().is_empty() {
                    Some(updated_conv.system_prompt.as_str())
                } else if !cfg_raw.system_prompt.trim().is_empty() {
                    Some(cfg_raw.system_prompt.as_str())
                } else {
                    None
                }
            })
            .map(String::from);

        let stream_id = req
            .stream_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let (tx, rx) = mpsc::channel::<String>(256);
        let endpoint_url = cfg_raw.endpoint_url.clone();
        let client = self.http_no_proxy.clone();
        let manager = self.clone();
        let stream_id_clone = stream_id.clone();

        self.active_count.fetch_add(1, Ordering::SeqCst);
        let active_streams = self.active_streams.clone();
        let active_count = self.active_count.clone();
        let msg_for_abort = assistant_msg_id.clone();

        let effective_num_ctx = if effective_routing_mode == "manual" || req.num_ctx.is_some() {
            requested_num_ctx
        } else {
            route.effective_num_ctx
        };
        let effective_thinking = if effective_routing_mode == "manual" {
            thinking_enabled && model_caps.supports_thinking
        } else {
            route.use_thinking
        };
        // The question, the thinking and the answer share one window. Too small,
        // and Ollama silently drops the beginning: the question itself. The window
        // grows when NEXUS picks it; when the person did, the thinking gives way.
        let fixed = response_policy.est_prompt_tokens + answer_room as u32 + 1200;
        let needed = fixed + if effective_thinking { think_room } else { 0 };
        let (effective_num_ctx, think_room) = if needed <= effective_num_ctx {
            (effective_num_ctx, think_room)
        } else if req.num_ctx.is_none() {
            (needed.div_ceil(2048) * 2048, think_room)
        } else {
            (
                effective_num_ctx,
                effective_num_ctx
                    .saturating_sub(fixed)
                    .clamp(500, think_room),
            )
        };

        let task = tokio::spawn(async move {
            let _drop_guard = ActiveStreamDropGuard {
                stream_id: stream_id_clone.clone(),
                active_streams: active_streams.clone(),
                active_count: active_count.clone(),
            };

            let turn_started = Instant::now();
            let mut ttft_ms: Option<f64> = None;

            // 1. Emit initial `meta` frame immediately
            let meta_line = json!({
                "type": "meta",
                "stream_id": stream_id_clone,
                "conversation_id": conv_id,
                "user_message_id": user_msg_id_opt,
                "assistant_message_id": assistant_msg_id,
                "model": route.primary_model,
                "execution_mode": route.execution_mode,
                "provider": route.primary_provider,
            })
            .to_string()
                + "\n";
            if tx.send(meta_line).await.is_err() {
                let _ = manager.update_assistant_message(
                    &assistant_msg_id,
                    &conv_id,
                    &continue_seed_content,
                    &continue_seed_thinking,
                    "cancelled",
                    None,
                    None,
                );
                return;
            }

            // 2. Emit `route` telemetry frame
            let _ = tx
                .send(
                    json!({
                        "type": "route",
                        "execution_mode": route.execution_mode,
                        "task_category": route.task_category,
                        "provider": route.primary_provider,
                        "model": route.primary_model,
                        "escalation_model": route.escalation_model,
                        "reason": route.reason,
                        "policy": {
                            "length_mode": response_policy.length_mode.as_str(),
                            "effort": response_policy.effort.as_str(),
                            "risk": response_policy.risk.as_str(),
                            "social_fast_path": response_policy.social_fast_path,
                            "detected_language": response_policy.detected_language,
                            "soft_output_budget_tokens": response_policy.soft_output_budget_tokens,
                        },
                    })
                    .to_string()
                        + "\n",
                )
                .await;

            // 3. Execute applicable Unified Tools in parallel BEFORE calling the LLM!
            let tool_outputs = if action == "continue" || response_policy.social_fast_path {
                // Social fast path (§5.1/§10): greetings & acknowledgements get no
                // deterministic-tool execution, no workspace search, no web fetch.
                Vec::new()
            } else {
                manager
                    .run_parallel_tools(&effective_prompt, &effective_attachments)
                    .await
            };

            for tool_out in &tool_outputs {
                let _ = tx
                    .send(
                        json!({
                            "type": "tool",
                            "tool": tool_out.tool,
                            "title": tool_out.title,
                            "verified": tool_out.verified,
                            "duration_ms": (tool_out.duration_ms * 100.0).round() / 100.0,
                            "summary": tool_out.summary,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
            }

            // 4. Pure Deterministic Fast-Path (< 5ms, zero LLM latency, works offline!)
            if route.primary_provider == "nexus_deterministic" && !tool_outputs.is_empty() {
                let det_text = tool_outputs
                    .iter()
                    .map(|t| t.markdown_block.clone())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                let det_ttft = turn_started.elapsed().as_secs_f64() * 1000.0;
                let _ = tx
                    .send(json!({ "type": "token", "delta": det_text }).to_string() + "\n")
                    .await;
                let total_ms = turn_started.elapsed().as_secs_f64() * 1000.0;
                let (_reconciled, ver_report) =
                    verify_and_reconcile_response(&effective_prompt, &det_text, &tool_outputs);
                let stats = AiGenerationStats {
                    tokens_per_sec: None,
                    eval_count: Some((det_text.len() / 4) as u64),
                    prompt_eval_count: Some((effective_prompt.len() / 4) as u64),
                    total_duration_ms: Some(total_ms.round() as u64),
                    load_duration_ms: Some(0),
                };
                let meta_obj = json!({
                    "execution_mode": "TOOL",
                    "provider_used": "nexus_deterministic",
                    "model_used": "omnibrain-deterministic-engine",
                    "escalated_from": Value::Null,
                    "ttft_ms": (det_ttft * 100.0).round() / 100.0,
                    "latency_ms": (total_ms * 100.0).round() / 100.0,
                    "tools": tool_outputs.iter().map(|t| json!({"tool": t.tool, "title": t.title, "summary": t.summary, "duration_ms": t.duration_ms, "verified": t.verified})).collect::<Vec<_>>(),
                    "verification": ver_report,
                });
                let exec_summary = format!(
                    "Mode: DETERMINISTIC_TOOL | Executed {} tool(s) locally in {:.2}ms; {} returned verified results.",
                    tool_outputs.len(),
                    total_ms,
                    tool_outputs.iter().filter(|t| t.ok && t.verified).count()
                );
                let _ = manager.update_assistant_message_with_meta(
                    &assistant_msg_id,
                    &conv_id,
                    &det_text,
                    &exec_summary,
                    "completed",
                    None,
                    Some(&stats),
                    Some("omnibrain-deterministic-engine"),
                    Some(&meta_obj),
                );
                let _ = tx
                    .send(
                        json!({
                            "type": "verification",
                            "report": ver_report,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
                let _ = tx
                    .send(
                        json!({
                            "type": "done",
                            "conversation_id": conv_id,
                            "assistant_message_id": assistant_msg_id,
                            "model": "omnibrain-deterministic-engine",
                            "metadata": meta_obj,
                            "stats": stats,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
                record_routing_telemetry(
                    &manager.db,
                    &route.task_category,
                    "TOOL",
                    "nexus_deterministic",
                    "omnibrain-deterministic-engine",
                    false,
                    true,
                    true,
                    det_ttft,
                    total_ms,
                    (effective_prompt.len() / 4) as u64,
                    (det_text.len() / 4) as u64,
                    0.0,
                    None,
                );
                return;
            }

            // 5. Vision-Inspector-Only Honest Fallback (when image attached & zero Vision LLMs exist)
            if route.primary_provider == "nexus_vision_inspector_only" {
                let mut vis_text = tool_outputs
                    .iter()
                    .map(|t| t.markdown_block.clone())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                if !vis_text.is_empty() {
                    vis_text.push_str("\n\n");
                }
                vis_text.push_str(if crate::calc::is_italian(&effective_prompt) {
                    "> NEXUS ha misurato l'immagine da solo (dimensioni, codici QR, contrasto). Per descrivere cosa si vede serve un modello che guarda le immagini: scaricane uno in Ollama, per esempio `qwen3.5:9b`."
                } else {
                    "> NEXUS measured the picture by itself (size, QR codes, contrast). Saying what is in it takes a model that can see pictures: get one in Ollama, for example `qwen3.5:9b`."
                });
                let vis_ttft = turn_started.elapsed().as_secs_f64() * 1000.0;
                let _ = tx
                    .send(json!({ "type": "token", "delta": vis_text }).to_string() + "\n")
                    .await;
                let total_ms = turn_started.elapsed().as_secs_f64() * 1000.0;
                let (_, ver_report) = verify_and_reconcile_response(&effective_prompt, &vis_text, &tool_outputs);
                let meta_obj = json!({
                    "execution_mode": "VISION",
                    "provider_used": "nexus_vision_inspector_only",
                    "model_used": "omnibrain-vision-inspector",
                    "ttft_ms": vis_ttft,
                    "latency_ms": total_ms,
                    "tools": tool_outputs.iter().map(|t| json!({"tool": t.tool, "title": t.title, "summary": t.summary, "duration_ms": t.duration_ms, "verified": t.verified})).collect::<Vec<_>>(),
                    "verification": ver_report,
                });
                let _ = manager.update_assistant_message_with_meta(
                    &assistant_msg_id,
                    &conv_id,
                    &vis_text,
                    "",
                    "completed",
                    None,
                    None,
                    Some("omnibrain-vision-inspector"),
                    Some(&meta_obj),
                );
                let _ = tx
                    .send(
                        json!({
                            "type": "done",
                            "conversation_id": conv_id,
                            "assistant_message_id": assistant_msg_id,
                            "model": "omnibrain-vision-inspector",
                            "metadata": meta_obj,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
                return;
            }

            // If deterministic fast-path yielded 0 tool matches, fall back to FAST Ollama model if available!
            let mut active_provider = route.primary_provider.clone();
            let mut active_model = route.primary_model.clone();
            if active_provider == "nexus_deterministic" {
                if let Some(m) = status_snapshot.models.first() {
                    active_provider = "ollama".into();
                    active_model = m.name.clone();
                    model_caps = m.capabilities.clone();
                } else if let Some(sec) = cfg_raw
                    .fallback_providers
                    .iter()
                    .find(|p| p.enabled && !p.base_url.is_empty())
                {
                    active_provider = format!("openai_compatible:{}", sec.id);
                    active_model = sec.default_model.clone();
                }
            }

            // If no local/secondary LLM is reachable, but deterministic OMNIBRAIN tools verified exact ground truth,
            // return a transparent, provider-honest verified synthesis instead of failing!
            if active_provider == "unavailable" && !tool_outputs.is_empty() {
                let mut fallback_text = tool_outputs
                    .iter()
                    .map(|t| t.markdown_block.clone())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                fallback_text.push_str(if crate::calc::is_italian(&effective_prompt) {
                    "\n\n> Ollama non risponde: questo è solo quello che NEXUS ha calcolato da solo, senza un modello che lo spieghi."
                } else {
                    "\n\n> Ollama is not answering: this is only what NEXUS worked out by itself, without a model to explain it."
                });
                let fb_ttft = turn_started.elapsed().as_secs_f64() * 1000.0;
                let _ = tx
                    .send(json!({ "type": "token", "delta": fallback_text }).to_string() + "\n")
                    .await;
                let total_ms = turn_started.elapsed().as_secs_f64() * 1000.0;
                let (_, ver_report) = verify_and_reconcile_response(&effective_prompt, &fallback_text, &tool_outputs);
                let meta_obj = json!({
                    "execution_mode": "TOOL",
                    "provider_used": "nexus_deterministic_fallback",
                    "model_used": "omnibrain-deterministic-engine",
                    "ttft_ms": (fb_ttft * 100.0).round() / 100.0,
                    "latency_ms": (total_ms * 100.0).round() / 100.0,
                    "tools": tool_outputs.iter().map(|t| json!({"tool": t.tool, "title": t.title, "summary": t.summary, "duration_ms": t.duration_ms, "verified": t.verified})).collect::<Vec<_>>(),
                    "verification": ver_report,
                });
                let _ = manager.update_assistant_message_with_meta(
                    &assistant_msg_id,
                    &conv_id,
                    &fallback_text,
                    "NEXUS tools only: no model was reachable.",
                    "completed",
                    None,
                    None,
                    Some("omnibrain-deterministic-engine"),
                    Some(&meta_obj),
                );
                let _ = tx
                    .send(
                        json!({ "type": "verification", "report": ver_report }).to_string() + "\n",
                    )
                    .await;
                let _ = tx
                    .send(
                        json!({
                            "type": "done",
                            "conversation_id": conv_id,
                            "assistant_message_id": assistant_msg_id,
                            "model": "omnibrain-deterministic-engine",
                            "metadata": meta_obj,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
                return;
            }

            // 6. Compose Smart-Pruned Conversation Context + Approved Memories + Epistemic Protocol + Verified Tool Grounding
            let mut sys_sections: Vec<String> = Vec::new();
            if let Some(custom_sys) = &base_sys_prompt {
                sys_sections.push(custom_sys.clone());
            }
            // r25: dynamic policy directive (length/effort/risk/language) —
            // replaces the old static "concise" config line; explicit in-message
            // style instructions override the config default (§1.7).
            sys_sections.push(response_policy.directive.clone());
            if let Some(protocol) = epistemic_protocol_for_category(&route.task_category) {
                sys_sections.push(protocol.to_string());
            }
            if cfg_raw.memory_enabled && !response_policy.social_fast_path {
                if let Ok(memories) = list_memories(&manager.db, true) {
                    if !memories.is_empty() {
                        let mem_lines = memories
                            .iter()
                            .take(12)
                            .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.content))
                            .collect::<Vec<_>>()
                            .join("\n");
                        sys_sections.push(format!("[APPROVED_USER_CONTEXT]\n{}", mem_lines));
                    }
                }
            }
            // r26-forensic (FINDING 005): only verified tool outputs are grounded
            // as exact truth; failed / unverified outputs are labeled NOT verified
            // so the model can neither treat them as data nor fabricate to fill them.
            if let Some(tools_section) = build_tool_grounded_section(&tool_outputs) {
                sys_sections.push(tools_section);
            }
            let combined_sys = if sys_sections.is_empty() {
                None
            } else {
                Some(sys_sections.join("\n\n"))
            };

            let max_char_budget = (effective_num_ctx as usize)
                .saturating_mul(3)
                .clamp(6_000, 96_000);
            // Compact context aggressively when conversation has > 12 messages to keep TTFT fast!
            let prune_budget = if response_policy.social_fast_path {
                max_char_budget.min(2_500)
            } else if updated_conv.messages.len() > 12 {
                max_char_budget.min(7_500)
            } else {
                max_char_budget
            };

            let ollama_messages = match build_ollama_messages_pruned(
                &updated_conv.messages,
                &assistant_msg_id,
                combined_sys.as_deref(),
                model_caps.supports_vision,
                action == "continue",
                &continue_seed_content,
                &effective_prompt,
                prune_budget,
            ) {
                Ok(m) => m,
                Err(e) => {
                    let msg = e.to_string();
                    let _ = manager.update_assistant_message(
                        &assistant_msg_id,
                        &conv_id,
                        &continue_seed_content,
                        &continue_seed_thinking,
                        "error",
                        Some(&msg),
                        None,
                    );
                    let _ = tx
                        .send(
                            json!({"type": "error", "message": msg, "conversation_id": conv_id, "assistant_message_id": assistant_msg_id})
                                .to_string()
                                + "\n",
                        )
                        .await;
                    return;
                }
            };

            let mut full_content = continue_seed_content.clone();
            let mut full_thinking = continue_seed_thinking.clone();
            let mut final_stats: Option<AiGenerationStats> = None;
            let mut escalated_from: Option<String> = None;
            let mut stream_succeeded = false;
            let mut last_error_str = String::new();
            let mut cut_short: Option<&str> = None;

            // 7A. Attempt Ollama Primary (+ 1 transient backoff retry + 1 bounded model escalation!)
            if active_provider == "ollama" && !active_model.is_empty() {
                // Model, whether it may think, and whether this is the second go of
                // a model whose thinking never reached an answer.
                let mut ollama_attempts: std::collections::VecDeque<(String, bool, bool)> =
                    [(active_model.clone(), effective_thinking, false)].into();
                if let Some(ref esc_m) = route.escalation_model {
                    if esc_m != &active_model {
                        let esc_think = status_snapshot
                            .models
                            .iter()
                            .find(|m| &m.name == esc_m)
                            .map(|m| m.capabilities.supports_thinking && thinking_enabled)
                            .unwrap_or(false);
                        ollama_attempts.push_back((esc_m.clone(), esc_think, false));
                    }
                }

                let mut idx = 0usize;
                while let Some((cand_model, cand_think, direct)) = ollama_attempts.pop_front() {
                    idx += 1;
                    if idx > 1 && !direct {
                        escalated_from = Some(active_model.clone());
                        active_model = cand_model.clone();
                        let _ = tx
                            .send(
                                json!({
                                    "type": "route",
                                    "execution_mode": "DEEP",
                                    "task_category": route.task_category,
                                    "provider": "ollama",
                                    "model": active_model,
                                    "escalated_from": escalated_from,
                                    "reason": "Primary fast tier failed — automatically escalated to stronger Qwen 3.5 model.",
                                })
                                .to_string()
                                    + "\n",
                            )
                            .await;
                    }

                    // r26 (PRIORITY 1): the selected response length/effort is
                    // now reflected in the ACTUAL inference configuration — a
                    // hard generation cap derived from the soft policy budget
                    // with generous headroom.
                    let mut options_obj = json!({
                        "temperature": temperature,
                        "num_ctx": effective_num_ctx,
                        "num_predict": answer_room + if cand_think { think_room as i32 } else { 0 },
                    });
                    if direct {
                        options_obj["repeat_penalty"] = json!(1.15);
                    }
                    let messages = if direct {
                        with_own_notes(&ollama_messages, &full_thinking)
                    } else {
                        ollama_messages.clone()
                    };
                    let mut body = json!({
                        "model": cand_model,
                        "messages": messages,
                        "stream": true,
                        "keep_alive": keep_alive,
                        "options": options_obj
                    });
                    let model_has_think = status_snapshot
                        .models
                        .iter()
                        .find(|m| m.name == cand_model)
                        .map(|m| m.capabilities.supports_thinking)
                        .unwrap_or(model_caps.supports_thinking);
                    if model_has_think {
                        body["think"] = json!(cand_think);
                    }

                    // Up to 2 HTTP tries on transient 429/502/503/504 before streaming begins
                    let mut resp_opt = None;
                    for retry_i in 0..2u32 {
                        match client
                            .post(format!("{}/api/chat", endpoint_url))
                            .json(&body)
                            .send()
                            .await
                        {
                            Ok(r) if r.status().is_success() => {
                                resp_opt = Some(r);
                                break;
                            }
                            Ok(r) => {
                                let code = r.status().as_u16();
                                let raw_err = r.text().await.unwrap_or_default();
                                last_error_str = serde_json::from_str::<Value>(&raw_err)
                                    .ok()
                                    .and_then(|v| {
                                        v.get("error").and_then(|s| s.as_str()).map(String::from)
                                    })
                                    .unwrap_or_else(|| {
                                        format!("Ollama HTTP {}: {}", code, raw_err)
                                    });
                                if matches!(code, 429 | 502 | 503 | 504) && retry_i == 0 {
                                    tokio::time::sleep(Duration::from_millis(135)).await;
                                    continue;
                                }
                                break;
                            }
                            Err(e) => {
                                last_error_str = e.to_string();
                                if retry_i == 0 {
                                    tokio::time::sleep(Duration::from_millis(120)).await;
                                    continue;
                                }
                                break;
                            }
                        }
                    }

                    if let Some(resp) = resp_opt {
                        let mut byte_stream = resp.bytes_stream();
                        let mut raw_buf: Vec<u8> = Vec::with_capacity(4096);
                        let mut splitter = ThinkTagStreamSplitter::default();
                        let mut saw_done = false;
                        let mut pieces = 0u32;
                        let mut stuck: Option<&str> = None;
                        let mut stream_aborted_by_client = false;
                        let mut last_db_flush = Instant::now();

                        while let Some(chunk_res) = byte_stream.next().await {
                            let chunk = match chunk_res {
                                Ok(c) => c,
                                Err(e) => {
                                    last_error_str = format!("Stream interrupted: {}", e);
                                    break;
                                }
                            };
                            raw_buf.extend_from_slice(&chunk);

                            while let Some(nl_pos) = raw_buf.iter().position(|&b| b == b'\n') {
                                let line_bytes: Vec<u8> = raw_buf.drain(..=nl_pos).collect();
                                let line = String::from_utf8_lossy(&line_bytes);
                                let trimmed = line.trim();
                                if trimmed.is_empty() {
                                    continue;
                                }

                                let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
                                    last_error_str =
                                        "Received malformed NDJSON frame from Ollama.".into();
                                    raw_buf.clear();
                                    break;
                                };

                                if let Some(err_str) = obj.get("error").and_then(|v| v.as_str()) {
                                    last_error_str = err_str.to_string();
                                    break;
                                }

                                if let Some(msg_obj) = obj.get("message") {
                                    if let Some(think_piece) =
                                        msg_obj.get("thinking").and_then(|v| v.as_str())
                                    {
                                        if !think_piece.is_empty() {
                                            pieces += 1;
                                            full_thinking.push_str(think_piece);
                                            if tx
                                                .send(
                                                    json!({"type": "thinking", "delta": think_piece})
                                                        .to_string()
                                                        + "\n",
                                                )
                                                .await
                                                .is_err()
                                            {
                                                stream_aborted_by_client = true;
                                                break;
                                            }
                                        }
                                    }

                                    if let Some(content_piece) =
                                        msg_obj.get("content").and_then(|v| v.as_str())
                                    {
                                        if !content_piece.is_empty() {
                                            pieces += 1;
                                            let (inline_think, ans_delta) =
                                                splitter.push(content_piece);
                                            if !inline_think.is_empty() {
                                                full_thinking.push_str(&inline_think);
                                                if tx
                                                    .send(
                                                        json!({"type": "thinking", "delta": inline_think})
                                                            .to_string()
                                                            + "\n",
                                                    )
                                                    .await
                                                    .is_err()
                                                {
                                                    stream_aborted_by_client = true;
                                                    break;
                                                }
                                            }
                                            if !ans_delta.is_empty() {
                                                if ttft_ms.is_none() {
                                                    ttft_ms = Some(
                                                        turn_started.elapsed().as_secs_f64()
                                                            * 1000.0,
                                                    );
                                                }
                                                full_content.push_str(&ans_delta);
                                                if tx
                                                    .send(
                                                        json!({"type": "token", "delta": ans_delta})
                                                            .to_string()
                                                            + "\n",
                                                    )
                                                    .await
                                                    .is_err()
                                                {
                                                    stream_aborted_by_client = true;
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }

                                // Thinking that runs in circles, or past its room, will not
                                // reach an answer by going on: stop and ask for the answer.
                                if pieces % 48 == 0 && pieces > 0 {
                                    if full_content.trim().is_empty() {
                                        if goes_in_circles(&full_thinking) {
                                            stuck = Some("repeating itself");
                                        } else if pieces > think_room {
                                            stuck = Some("thinking for too long");
                                        }
                                    } else if repeats_endlessly(&full_content) {
                                        stuck = Some("repeating its answer");
                                    }
                                    if stuck.is_some() {
                                        break;
                                    }
                                }

                                if last_db_flush.elapsed() >= Duration::from_millis(600) {
                                    let _ = manager.update_assistant_message(
                                        &assistant_msg_id,
                                        &conv_id,
                                        &full_content,
                                        &full_thinking,
                                        "generating",
                                        None,
                                        None,
                                    );
                                    last_db_flush = Instant::now();
                                }

                                if obj.get("done").and_then(|v| v.as_bool()).unwrap_or(false) {
                                    let eval_count = obj.get("eval_count").and_then(|v| v.as_u64());
                                    let eval_duration =
                                        obj.get("eval_duration").and_then(|v| v.as_u64());
                                    let prompt_eval_count =
                                        obj.get("prompt_eval_count").and_then(|v| v.as_u64());
                                    let load_duration =
                                        obj.get("load_duration").and_then(|v| v.as_u64());
                                    let total_duration = obj
                                        .get("total_duration")
                                        .and_then(|v| v.as_u64())
                                        .map(|ns| ns / 1_000_000)
                                        .or_else(
                                            || Some(turn_started.elapsed().as_millis() as u64),
                                        );

                                    let tps = match (eval_count, eval_duration) {
                                        (Some(ec), Some(ed)) if ec > 0 && ed > 0 => Some(
                                            ((ec as f64) / (ed as f64 / 1_000_000_000.0) * 10.0)
                                                .round()
                                                / 10.0,
                                        ),
                                        _ => None,
                                    };

                                    final_stats = Some(AiGenerationStats {
                                        tokens_per_sec: tps,
                                        eval_count,
                                        prompt_eval_count,
                                        total_duration_ms: total_duration,
                                        load_duration_ms: load_duration.map(|ns| ns / 1_000_000),
                                    });
                                    if obj.get("done_reason").and_then(|v| v.as_str())
                                        == Some("length")
                                    {
                                        stuck = Some("out of room");
                                    }
                                    saw_done = true;
                                    break;
                                }
                            }

                            if stream_aborted_by_client || saw_done || stuck.is_some() {
                                break;
                            }
                        }

                        if stream_aborted_by_client {
                            let _ = manager.update_assistant_message(
                                &assistant_msg_id,
                                &conv_id,
                                &full_content,
                                &full_thinking,
                                "cancelled",
                                None,
                                None,
                            );
                            return;
                        }

                        let (rem_think, rem_ans) = splitter.finish();
                        if !rem_think.is_empty() {
                            full_thinking.push_str(&rem_think);
                            let _ = tx
                                .send(
                                    json!({ "type": "thinking", "delta": rem_think }).to_string()
                                        + "\n",
                                )
                                .await;
                        }
                        if !rem_ans.is_empty() {
                            if ttft_ms.is_none() {
                                ttft_ms = Some(turn_started.elapsed().as_secs_f64() * 1000.0);
                            }
                            full_content.push_str(&rem_ans);
                            let _ = tx
                                .send(
                                    json!({ "type": "token", "delta": rem_ans }).to_string() + "\n",
                                )
                                .await;
                        }

                        if saw_done || stuck.is_some() {
                            if full_content.trim().is_empty() && !direct {
                                // All thinking, no answer. The same model answers now,
                                // from its own notes and without thinking again.
                                full_content.clear();
                                ollama_attempts.push_front((cand_model, false, true));
                                continue;
                            }
                            cut_short = stuck;
                            stream_succeeded = true;
                            break;
                        }
                        // If partial tokens already streamed before stream drop, mark interrupted rather than duplicating
                        if !full_content.is_empty() {
                            let msg = "Ollama stream closed unexpectedly before completion. You can click Continue to resume.".to_string();
                            let _ = manager.update_assistant_message(
                                &assistant_msg_id,
                                &conv_id,
                                &full_content,
                                &full_thinking,
                                "interrupted",
                                Some(&msg),
                                None,
                            );
                            let _ = tx
                                .send(
                                    json!({"type": "error", "message": msg, "conversation_id": conv_id, "assistant_message_id": assistant_msg_id})
                                        .to_string()
                                        + "\n",
                                )
                                .await;
                            return;
                        }
                    }
                }
            }

            // 7B. Secondary OpenAI-Compatible Provider Failover (when primary Ollama failed or secondary was selected)
            let mut estimated_cost_usd = 0.0_f64;
            if !stream_succeeded {
                // The chosen service first, then your other chosen models while nothing is written.
                let chosen_pid = active_provider
                    .strip_prefix("openai_compatible:")
                    .map(str::to_string);
                let mut candidates: Vec<_> = cfg_raw
                    .fallback_providers
                    .iter()
                    .filter(|p| {
                        p.enabled
                            && !p.base_url.trim().is_empty()
                            && (!task_profile.requires_vision || p.supports_vision)
                    })
                    .cloned()
                    .collect();
                if let Some(pid) = &chosen_pid {
                    candidates.sort_by_key(|p| &p.id != pid);
                }
                let mut failed: Vec<String> = Vec::new();
                for sec in candidates {
                    if stream_succeeded || !full_content.is_empty() {
                        break;
                    }
                    if !failed.is_empty() {
                        let _ = tx
                            .send(json!({"type":"notice","message":format!("{} — trying {} · {}", failed.last().unwrap(), sec.default_model.rsplit('/').next().unwrap_or(&sec.default_model), sec.name)}).to_string() + "\n")
                            .await;
                    }
                    if active_provider == "ollama" {
                        escalated_from = Some(active_model.clone());
                    }
                    active_provider = format!("openai_compatible:{}", sec.id);
                    active_model = sec.default_model.clone();

                    let _ = tx
                        .send(
                            json!({
                                "type": "route",
                                "execution_mode": route.execution_mode,
                                "task_category": route.task_category,
                                "provider": active_provider,
                                "model": active_model,
                                "escalated_from": escalated_from,
                                "reason": format!("Failover to healthy configured provider `{}` (`{}`).", sec.name, sec.default_model),
                            })
                            .to_string()
                                + "\n",
                        )
                        .await;

                    let oai_msgs: Vec<Value> = ollama_messages
                        .iter()
                        .map(|m| {
                            json!({
                                "role": m.get("role").and_then(|v| v.as_str()).unwrap_or("user"),
                                "content": m.get("content").and_then(|v| v.as_str()).unwrap_or(""),
                            })
                        })
                        .collect();

                    // Streamed: the answer appears word by word, like with Ollama.
                    let flush_mgr = manager.clone();
                    let (flush_id, flush_conv) = (assistant_msg_id.clone(), conv_id.clone());
                    let streamed = stream_openai_compatible(
                        &sec,
                        &oai_msgs,
                        temperature as f32,
                        answer_room, // as long an answer as from Ollama
                        &tx,
                        &mut full_content,
                        &mut full_thinking,
                        &mut ttft_ms,
                        turn_started,
                        &mut |c: &str, t: &str| {
                            let _ = flush_mgr.update_assistant_message(
                                &flush_id,
                                &flush_conv,
                                c,
                                t,
                                "generating",
                                None,
                                None,
                            );
                        },
                    )
                    .await;
                    match streamed {
                        Ok((p_tok, c_tok)) => {
                            estimated_cost_usd = ((p_tok as f64) / 1000.0)
                                * sec.cost_per_1k_input_usd
                                + ((c_tok as f64) / 1000.0) * sec.cost_per_1k_output_usd;
                            let secs = turn_started.elapsed().as_secs_f64();
                            final_stats = Some(AiGenerationStats {
                                tokens_per_sec: (c_tok > 0 && secs > 0.0)
                                    .then(|| ((c_tok as f64 / secs) * 10.0).round() / 10.0),
                                eval_count: (c_tok > 0).then_some(c_tok),
                                prompt_eval_count: (p_tok > 0).then_some(p_tok),
                                total_duration_ms: Some(turn_started.elapsed().as_millis() as u64),
                                load_duration_ms: None,
                            });
                            stream_succeeded = true;
                        }
                        Err(e) if e == STREAM_CANCELLED => {
                            let _ = manager.update_assistant_message(
                                &assistant_msg_id,
                                &conv_id,
                                &full_content,
                                &full_thinking,
                                "cancelled",
                                None,
                                None,
                            );
                            return;
                        }
                        Err(sec_err) => {
                            failed.push(sec_err.clone());
                            last_error_str = if failed.len() > 1 {
                                format!(
                                    "None of your chosen models answered. {}",
                                    failed.join(" · ")
                                )
                            } else {
                                sec_err
                            };
                        }
                    }
                }
            }

            if !stream_succeeded {
                let friendly = friendly_ollama_error(&last_error_str, &endpoint_url, &active_model);
                let total_ms = turn_started.elapsed().as_secs_f64() * 1000.0;
                let _ = manager.update_assistant_message(
                    &assistant_msg_id,
                    &conv_id,
                    &full_content,
                    &full_thinking,
                    "error",
                    Some(&friendly),
                    None,
                );
                record_routing_telemetry(
                    &manager.db,
                    &route.task_category,
                    &route.execution_mode,
                    &active_provider,
                    &active_model,
                    escalated_from.is_some(),
                    false,
                    false,
                    ttft_ms.unwrap_or(total_ms),
                    total_ms,
                    0,
                    0,
                    0.0,
                    Some("PROVIDER_ERROR"),
                );
                let _ = tx
                    .send(
                        json!({
                            "type": "error",
                            "message": friendly,
                            "conversation_id": conv_id,
                            "assistant_message_id": assistant_msg_id,
                        })
                        .to_string()
                            + "\n",
                    )
                    .await;
                return;
            }

            // 8. Post-Generation Self-Verification & Bounded Deterministic Reconciliation
            let final_state: (&str, Option<&str>) = if full_content.trim().is_empty() {
                (
                    "error",
                    Some(
                        "The model stopped without writing an answer. Ask again, split the question, or pick another model.",
                    ),
                )
            } else {
                match cut_short {
                    Some("repeating its answer") => (
                        "interrupted",
                        Some("The model started repeating itself, so it was stopped."),
                    ),
                    Some(_) => (
                        "interrupted",
                        Some(
                            "The answer reached its length limit. Press “Go on from here” for the rest.",
                        ),
                    ),
                    None => ("completed", None),
                }
            };
            // Senior review of technical answers: the same model rereads its draft against
            // the verified tool results. It never blocks: on timeout the draft stays.
            let mut review_meta = Value::Null;
            if cfg_raw.verification_enabled
                && final_state.0 == "completed"
                && active_provider == "ollama"
            {
                if let Some(field) = crate::science::field_of(&effective_prompt) {
                    let review = crate::science::review::review(
                        &client,
                        &endpoint_url,
                        &active_model,
                        model_caps.supports_thinking,
                        field,
                        &effective_prompt,
                        &full_content,
                        &tool_outputs,
                        std::time::Duration::from_secs(45),
                    )
                    .await;
                    review_meta = json!({ "status": review.label(), "field": field });
                    if let crate::science::review::Review::Corrected { answer, issues } = review {
                        review_meta["issues"] = json!(issues);
                        full_content = answer;
                    }
                }
            }
            let (verified_content, ver_report) = if cfg_raw.verification_enabled {
                verify_and_reconcile_response(&effective_prompt, &full_content, &tool_outputs)
            } else {
                (full_content.clone(), Default::default())
            };

            // Only what was added after the same text goes on; anything else comes whole at the end.
            if let Some(appended) = verified_content.strip_prefix(full_content.as_str())
                && !appended.is_empty()
            {
                let _ = tx
                    .send(json!({ "type": "token", "delta": appended }).to_string() + "\n")
                    .await;
            }
            full_content = verified_content;

            let total_ms = turn_started.elapsed().as_secs_f64() * 1000.0;
            let final_ttft = ttft_ms.unwrap_or(total_ms);
            let meta_obj = json!({
                "execution_mode": if escalated_from.is_some() { "DEEP" } else { route.execution_mode.as_str() },
                "provider_used": active_provider,
                // The name a person knows (an id says nothing on the screen).
                "provider_name": active_provider
                    .strip_prefix("openai_compatible:")
                    .and_then(|id| cfg_raw.fallback_providers.iter().find(|p| p.id == id))
                    .map(|p| p.name.clone()),
                "model_used": active_model,
                "escalated_from": escalated_from,
                "ttft_ms": (final_ttft * 100.0).round() / 100.0,
                "latency_ms": (total_ms * 100.0).round() / 100.0,
                "estimated_cost_usd": estimated_cost_usd,
                "tools": tool_outputs.iter().map(|t| json!({
                    "tool": t.tool,
                    "title": t.title,
                    "summary": t.summary,
                    "duration_ms": (t.duration_ms * 100.0).round() / 100.0,
                    "verified": t.verified
                })).collect::<Vec<_>>(),
                "verification": ver_report,
                "review": review_meta,
            });

            let _ = manager.update_assistant_message_with_meta(
                &assistant_msg_id,
                &conv_id,
                &full_content,
                &full_thinking,
                final_state.0,
                final_state.1,
                final_stats.as_ref(),
                Some(&active_model),
                Some(&meta_obj),
            );

            let _ = tx
                .send(
                    json!({
                        "type": "verification",
                        "report": ver_report,
                    })
                    .to_string()
                        + "\n",
                )
                .await;

            let _ = tx
                .send(
                    json!({
                        "type": "done",
                        "conversation_id": conv_id,
                        "assistant_message_id": assistant_msg_id,
                        "model": active_model,
                        "metadata": meta_obj,
                        "stats": final_stats,
                    })
                    .to_string()
                        + "\n",
                )
                .await;

            record_routing_telemetry(
                &manager.db,
                &route.task_category,
                &route.execution_mode,
                &active_provider,
                &active_model,
                escalated_from.is_some(),
                true,
                ver_report.checks_run > 0 && ver_report.confirmed_errors.is_empty(),
                final_ttft,
                total_ms,
                final_stats
                    .as_ref()
                    .and_then(|s| s.prompt_eval_count)
                    .unwrap_or((effective_prompt.len() / 4) as u64),
                final_stats
                    .as_ref()
                    .and_then(|s| s.eval_count)
                    .unwrap_or((full_content.len() / 4) as u64),
                estimated_cost_usd,
                None,
            );
        });

        let abort_handle = task.abort_handle();
        let manager_for_abort = self.clone();
        let conv_for_abort = updated_conv.id.clone();

        if let Ok(mut guard) = self.active_streams.lock() {
            guard.insert(stream_id.clone(), abort_handle);
        }

        tokio::spawn(async move {
            if let Err(join_err) = task.await {
                if join_err.is_cancelled() {
                    if let Ok(detail) = manager_for_abort.get_conversation(&conv_for_abort) {
                        if let Some(m) = detail.messages.iter().find(|x| x.id == msg_for_abort) {
                            if m.status == "generating" {
                                let _ = manager_for_abort.update_assistant_message(
                                    &msg_for_abort,
                                    &conv_for_abort,
                                    &m.content,
                                    &m.thinking,
                                    "cancelled",
                                    None,
                                    None,
                                );
                            }
                        }
                    }
                }
            }
        });

        Ok(rx)
    }

    // =========================================================================
    // EXPLICIT USER-INITIATED MODEL PULL (`POST /api/pull`)
    // =========================================================================

    pub async fn start_pull_stream(
        &self,
        req: AiPullModelRequest,
    ) -> NexusResult<mpsc::Receiver<String>> {
        if !req.confirmed {
            return Err(NexusError::Validation(
                "Model pulling requires explicit user confirmation.".into(),
            ));
        }

        let clean_model = normalize_pull_model_name(&req.model);
        if clean_model.is_empty() {
            return Err(NexusError::Validation(
                "Enter a Qwen 3.5 model identifier (for example: qwen3.5:9b).".into(),
            ));
        }
        if !is_qwen_3_5_identifier(&clean_model) {
            return Err(NexusError::Validation(format!(
                "NEXUS AI works with the Qwen 3.5 models, and '{}' is not one of them.",
                clean_model
            )));
        }

        // Never re-download a model that is already installed locally
        let current_status = self.status_and_models(None).await?;
        if !current_status.connected {
            return Err(NexusError::Network(current_status.message));
        }
        if current_status.models.iter().any(|m| {
            m.name.eq_ignore_ascii_case(&clean_model)
                || m.name
                    .eq_ignore_ascii_case(&format!("{}:latest", clean_model))
        }) {
            return Err(NexusError::Validation(format!(
                "Model '{}' is already installed locally in Ollama.",
                clean_model
            )));
        }

        let cfg = self.get_config()?;
        let stream_id = req
            .stream_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let (tx, rx) = mpsc::channel::<String>(128);
        let client = self.http_no_proxy.clone();
        let endpoint = cfg.endpoint_url.clone();
        let show_cache = self.show_cache.clone();
        let logger = self.logger.clone();
        let stream_id_clone = stream_id.clone();

        self.active_count.fetch_add(1, Ordering::SeqCst);
        let active_streams = self.active_streams.clone();
        let active_count = self.active_count.clone();

        let task = tokio::spawn(async move {
            let _guard = ActiveStreamDropGuard {
                stream_id: stream_id_clone.clone(),
                active_streams,
                active_count,
            };

            let _ = tx
                .send(
                    json!({
                        "type": "meta",
                        "stream_id": stream_id_clone,
                        "model": clean_model,
                    })
                    .to_string()
                        + "\n",
                )
                .await;

            let resp = match client
                .post(format!("{}/api/pull", endpoint))
                .json(&json!({ "model": clean_model, "stream": true }))
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    let msg =
                        friendly_ollama_error(&crate::error::whole(&e), &endpoint, &clean_model);
                    let _ = tx
                        .send(json!({ "type": "error", "message": msg }).to_string() + "\n")
                        .await;
                    return;
                }
            };

            if !resp.status().is_success() {
                let raw = resp.text().await.unwrap_or_default();
                let msg = friendly_ollama_error(&raw, &endpoint, &clean_model);
                let _ = tx
                    .send(json!({ "type": "error", "message": msg }).to_string() + "\n")
                    .await;
                return;
            }

            let mut byte_stream = resp.bytes_stream();
            let mut buf: Vec<u8> = Vec::with_capacity(2048);

            while let Some(chunk_res) = byte_stream.next().await {
                let chunk = match chunk_res {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = tx
                            .send(
                                json!({
                                    "type": "error",
                                    "message": format!("Pull interrupted: {}", e),
                                })
                                .to_string()
                                    + "\n",
                            )
                            .await;
                        return;
                    }
                };
                buf.extend_from_slice(&chunk);
                while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                    let line_bytes: Vec<u8> = buf.drain(..=pos).collect();
                    let line = String::from_utf8_lossy(&line_bytes);
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(obj) = serde_json::from_str::<Value>(trimmed) {
                        if let Some(err_str) = obj.get("error").and_then(|v| v.as_str()) {
                            let _ = tx
                                .send(
                                    json!({
                                        "type": "error",
                                        "message": friendly_ollama_error(err_str, &endpoint, &clean_model),
                                    })
                                    .to_string()
                                        + "\n",
                                )
                                .await;
                            return;
                        }
                        let status = obj
                            .get("status")
                            .and_then(|v| v.as_str())
                            .unwrap_or("downloading");
                        let completed = obj.get("completed").and_then(|v| v.as_u64()).unwrap_or(0);
                        let total = obj.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
                        let pct = if total > 0 {
                            Some(((completed as f64 / total as f64) * 1000.0).round() / 10.0)
                        } else {
                            None
                        };
                        if tx
                            .send(
                                json!({
                                    "type": "progress",
                                    "status": status,
                                    "completed": completed,
                                    "total": total,
                                    "percent": pct,
                                })
                                .to_string()
                                    + "\n",
                            )
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                }
            }

            if let Ok(mut guard) = show_cache.lock() {
                guard.clear();
            }
            logger.info(
                "AI",
                &format!("Completed user-initiated pull of '{}'", clean_model),
            );
            let _ = tx
                .send(
                    json!({
                        "type": "done",
                        "model": clean_model,
                    })
                    .to_string()
                        + "\n",
                )
                .await;
        });

        if let Ok(mut guard) = self.active_streams.lock() {
            guard.insert(stream_id, task.abort_handle());
        }

        Ok(rx)
    }
}

fn normalize_pull_model_name(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for prefix in ["ollama pull ", "ollama run "] {
        if s.get(..prefix.len())
            .is_some_and(|h| h.eq_ignore_ascii_case(prefix))
        {
            s = s[prefix.len()..].trim().to_string();
        }
    }
    s.trim_matches(|c| c == '"' || c == '\'' || c == '`')
        .trim()
        .to_string()
}

fn derive_conversation_title(content: &str, attachments: &[AiAttachment]) -> String {
    let first_line = content
        .lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .unwrap_or("");
    if !first_line.is_empty() {
        let mut title: String = first_line.chars().take(54).collect();
        if first_line.chars().count() > 54 {
            title.push('…');
        }
        return title;
    }
    if let Some(att) = attachments.first() {
        return format!("Attachment: {}", att.filename)
            .chars()
            .take(56)
            .collect();
    }
    "New Conversation".to_string()
}

/// r26-forensic fix (FINDING 005 — tool results sanity framing): splits tool
/// outputs by trust level. Only `ok && verified` outputs are presented as exact
/// ground truth; failed or unverified outputs are placed in a separate explicit
/// section so the model can neither treat them as data nor invent content to
/// fill the gap (a failed tool means NO data, never a fabrication prompt).
fn build_tool_grounded_section(tool_outputs: &[OmniToolOutput]) -> Option<String> {
    if tool_outputs.is_empty() {
        return None;
    }
    let mut verified_blocks: Vec<String> = Vec::new();
    let mut unverified_blocks: Vec<String> = Vec::new();
    for t in tool_outputs {
        if t.ok && t.verified {
            verified_blocks.push(format!("### Tool `{}`\n{}", t.tool, t.markdown_block));
        } else {
            let state = if t.ok {
                "ran, result NOT verified"
            } else {
                "FAILED — no usable output"
            };
            unverified_blocks.push(format!(
                "### Tool `{}`\n{}\n> Status: {} — do not treat as data; never fabricate content for it.",
                t.tool, t.markdown_block, state
            ));
        }
    }
    let mut sections: Vec<String> = Vec::new();
    if !verified_blocks.is_empty() {
        sections.push(format!(
            "[OMNIBRAIN_VERIFIED_TOOLS]\nExact results worked out by NEXUS for this message. Use each one for the part of the message it belongs to, and leave out any that is not about what was asked. Never contradict verified arithmetic, byte decodes, QR payloads, or pixel diff counts:\n\n{}",
            verified_blocks.join("\n\n")
        ));
    }
    if !unverified_blocks.is_empty() {
        sections.push(format!(
            "[OMNIBRAIN_UNVERIFIED_TOOL_RESULTS]\nThe tool results below are NOT verified (failed or without byte-level confirmation). They are status information only: never present them as verified data and never invent content to replace them.\n\n{}",
            unverified_blocks.join("\n\n")
        ));
    }
    if sections.is_empty() {
        None
    } else {
        Some(sections.join("\n\n"))
    }
}

/// The same conversation, with what the model had already worked out, for a
/// second go without thinking. The end is left out: that is where it got stuck.
fn with_own_notes(messages: &[Value], thinking: &str) -> Vec<Value> {
    let total = thinking.chars().count();
    let notes: String = thinking
        .chars()
        .take(total.saturating_sub(1800).min(9000))
        .collect();
    let mut order = String::from(
        "Write the final answer to the user's last message now, complete, every point in order. No reasoning out loud. If you are unsure of a fact, say that you do not know it.",
    );
    if !notes.trim().is_empty() {
        order = format!(
            "[YOUR_WORKING_NOTES]\nThese are your own notes so far. Use what is settled in them; they may contain mistakes and stop early.\n{notes}\n[/YOUR_WORKING_NOTES]\n\n{order}"
        );
    }
    let mut out = messages.to_vec();
    match out.first_mut().filter(|m| m["role"] == "system") {
        Some(sys) => {
            let old = sys["content"].as_str().unwrap_or_default().to_string();
            sys["content"] = json!(format!("{old}\n\n{order}"));
        }
        None => out.insert(0, json!({"role": "system", "content": order})),
    }
    out
}

fn build_ollama_messages_pruned(
    messages: &[AiChatMessage],
    exclude_assistant_id: &str,
    system_prompt: Option<&str>,
    supports_vision: bool,
    is_continue: bool,
    continue_seed: &str,
    current_query: &str,
    max_budget_chars: usize,
) -> NexusResult<Vec<Value>> {
    let filtered: Vec<&AiChatMessage> = messages
        .iter()
        .filter(|m| {
            m.id != exclude_assistant_id && !(m.role == "assistant" && m.content.trim().is_empty())
        })
        .collect();

    let pairs: Vec<(String, String)> = filtered
        .iter()
        .map(|m| (m.role.clone(), m.content.clone()))
        .collect();
    let (keep_indices, prune_summary) =
        select_pruned_message_indices(&pairs, current_query, max_budget_chars);
    let keep_set: HashSet<usize> = keep_indices.into_iter().collect();

    let mut combined_sys = system_prompt
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if let Some(summary) = prune_summary {
        if !combined_sys.is_empty() {
            combined_sys.push_str("\n\n");
        }
        combined_sys.push_str(&summary);
    }

    let pruned_msgs: Vec<AiChatMessage> = filtered
        .iter()
        .enumerate()
        .filter(|(idx, _)| keep_set.contains(idx))
        .map(|(_, m)| (*m).clone())
        .collect();

    build_ollama_messages(
        &pruned_msgs,
        exclude_assistant_id,
        if combined_sys.is_empty() {
            None
        } else {
            Some(combined_sys.as_str())
        },
        supports_vision,
        is_continue,
        continue_seed,
    )
}

fn build_ollama_messages(
    messages: &[AiChatMessage],
    exclude_assistant_id: &str,
    system_prompt: Option<&str>,
    supports_vision: bool,
    is_continue: bool,
    continue_seed: &str,
) -> NexusResult<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();

    if let Some(sys) = system_prompt.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        out.push(json!({
            "role": "system",
            "content": sys,
        }));
    }

    for m in messages {
        if m.id == exclude_assistant_id {
            continue;
        }
        // Skip empty failed placeholders from prior interrupted attempts
        if m.role == "assistant" && m.content.trim().is_empty() {
            continue;
        }

        let mut composed_text = m.content.clone();
        let mut image_b64_list: Vec<String> = Vec::new();

        for att in &m.attachments {
            if att.kind == "file" {
                if let Some(ref ext_text) = att.extracted_text {
                    if !composed_text.is_empty() {
                        composed_text.push_str("\n\n");
                    }
                    composed_text.push_str(&format!(
                        "--- Attached File: {} ---\n{}\n--- End of {} ---",
                        att.filename, ext_text, att.filename
                    ));
                }
            } else if att.kind == "image" && supports_vision {
                if let Some(ref sp) = att.stored_path {
                    if let Ok(img_bytes) = std::fs::read(sp) {
                        image_b64_list.push(B64.encode(img_bytes));
                    }
                } else if let Some(ref preview) = att.preview_data_url {
                    let raw = preview
                        .split_once(";base64,")
                        .map(|(_, b)| b)
                        .unwrap_or(preview);
                    image_b64_list.push(raw.to_string());
                }
            }
        }

        let mut msg_obj = json!({
            "role": m.role,
            "content": composed_text,
        });
        if !image_b64_list.is_empty() {
            msg_obj["images"] = json!(image_b64_list);
        }
        out.push(msg_obj);
    }

    if is_continue && !continue_seed.is_empty() {
        out.push(json!({
            "role": "assistant",
            "content": continue_seed,
        }));
        out.push(json!({
            "role": "user",
            "content": "Continue directly from exact point where your previous response stopped, without repeating prior text or adding preamble.",
        }));
    }

    Ok(out)
}

fn clip_extracted_text(text: &str) -> (String, bool, usize) {
    let total_chars = text.chars().count();
    if total_chars <= MAX_TEXT_ATTACHMENT_CHARS {
        return (text.to_string(), false, total_chars);
    }
    let clipped: String = text.chars().take(MAX_TEXT_ATTACHMENT_CHARS).collect();
    (clipped, true, total_chars)
}

/// The text of a PDF, page by page, and whether pages were left out.
fn extract_pdf_text(path: &Path) -> NexusResult<(String, bool)> {
    const MOST: usize = 120;
    let doc = crate::pdf_studio::open_pdf(path)?;
    let pages = doc.get_pages();
    let mut text = pages.keys().take(MOST).filter_map(|n| Some((n, doc.extract_text(&[*n]).ok()?))).filter(|(_, t)| !t.trim().is_empty()).map(|(n, t)| format!("[Page {n}]\n{}", t.trim())).collect::<Vec<_>>().join("\n\n");
    // Printers draw "ffi" as one sign: "aﬃtto" is not found by who looks for "affitto".
    for (sign, letters) in [("ﬀ", "ff"), ("ﬁ", "fi"), ("ﬂ", "fl"), ("ﬃ", "ffi"), ("ﬄ", "ffl")] {
        text = text.replace(sign, letters);
    }
    Ok((text, pages.len() > MOST))
}

const STREAM_CANCELLED: &str = "__nexus_stream_cancelled__";

/// One streamed answer from an OpenAI-compatible service (Server-Sent Events). Tokens go
/// to the page as they arrive; thinking (`reasoning_content` or `<think>`) is kept apart.
/// A service that answers without streaming is read whole. Returns the token counts
/// the service reported (0 when it did not).
#[allow(clippy::too_many_arguments)]
async fn stream_openai_compatible(
    provider: &OmniSecondaryProvider,
    messages: &[Value],
    temperature: f32,
    max_tokens: i32,
    tx: &mpsc::Sender<String>,
    content: &mut String,
    thinking: &mut String,
    ttft_ms: &mut Option<f64>,
    started: Instant,
    flush: &mut (dyn FnMut(&str, &str) + Send),
) -> Result<(u64, u64), String> {
    let base = provider.base_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let local = url::Url::parse(&url)
        .ok()
        .and_then(|u| {
            u.host_str()
                .map(|h| matches!(h, "127.0.0.1" | "localhost" | "[::1]"))
        })
        .unwrap_or(false);
    let mut builder = crate::http().connect_timeout(Duration::from_secs(10));
    if local {
        builder = builder.no_proxy();
    }
    let client = builder
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let payload = json!({"model": provider.default_model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens, "stream": true});
    let mut resp = None;
    let mut last = String::new();
    for attempt in 0..3u32 {
        let mut req = client.post(&url).json(&payload);
        if !provider.api_key.trim().is_empty() && provider.api_key != REDACTED_SECRET_MASK {
            req = req.bearer_auth(provider.api_key.trim());
        }
        match req.send().await {
            Ok(r) if r.status().is_success() => {
                resp = Some(r);
                break;
            }
            Ok(r) => {
                let code = r.status().as_u16();
                let wait = r
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.trim().parse::<u64>().ok());
                let body = r.text().await.unwrap_or_default();
                let msg = serde_json::from_str::<Value>(&body)
                    .ok()
                    .and_then(|v| {
                        v["error"]["message"]
                            .as_str()
                            .or_else(|| v["error"].as_str())
                            .or_else(|| v["message"].as_str())
                            .map(String::from)
                    })
                    .unwrap_or_else(|| body.chars().take(200).collect());
                last = match code {
                    401 | 403 => format!("{} did not accept the key.", provider.name),
                    404 => format!(
                        "{} does not have the model {}.",
                        provider.name, provider.default_model
                    ),
                    429 => format!(
                        "{} says too many requests right now. Try again in a moment.",
                        provider.name
                    ),
                    _ => {
                        let detail = serde_json::from_str::<Value>(&body)
                            .ok()
                            .and_then(|v| v["detail"].as_str().map(String::from))
                            .unwrap_or_else(|| msg.clone());
                        let low = detail.to_ascii_lowercase();
                        let short = provider
                            .default_model
                            .rsplit('/')
                            .next()
                            .unwrap_or(&provider.default_model)
                            .to_string();
                        if low.contains("degraded")
                            || low.contains("cannot be invoked")
                            || low.contains("unavailable")
                            || code == 503
                        {
                            format!(
                                "{short} is out of service at {} right now. Choose another model.",
                                provider.name
                            )
                        } else if low.contains("context") && low.contains("length") {
                            format!(
                                "The chat is too long for {short}. Start a new chat or choose a model with more room."
                            )
                        } else {
                            let d: String = detail.chars().take(140).collect();
                            format!("{} answered {code}: {d}", provider.name)
                        }
                    }
                };
                if matches!(code, 429 | 500 | 502 | 503 | 504) && attempt < 2 {
                    tokio::time::sleep(Duration::from_secs(
                        wait.unwrap_or(2 + attempt as u64 * 4).min(20),
                    ))
                    .await;
                    continue;
                }
                return Err(last);
            }
            Err(e) => {
                last = format!("{} did not answer: {e}", provider.name);
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            }
        }
    }
    let resp = resp.ok_or(last)?;
    let is_sse = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.contains("event-stream"))
        .unwrap_or(false);
    let mut splitter = ThinkTagStreamSplitter::default();
    let (mut p_tok, mut c_tok) = (0u64, 0u64);
    let mut last_flush = Instant::now();
    let send_piece = |kind: &str,
                      piece: &str,
                      content: &mut String,
                      thinking: &mut String,
                      ttft: &mut Option<f64>|
     -> Option<String> {
        if piece.is_empty() {
            return None;
        }
        if kind == "thinking" {
            thinking.push_str(piece);
        } else {
            if ttft.is_none() {
                *ttft = Some(started.elapsed().as_secs_f64() * 1000.0);
            }
            content.push_str(piece);
        }
        Some(json!({"type": kind, "delta": piece}).to_string() + "\n")
    };
    if !is_sse {
        let v: Value = resp
            .json()
            .await
            .map_err(|e| format!("{} did not answer as it should: {}.", provider.name, crate::error::net(&e)))?;
        let text = v["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or_default();
        let (t, a) = splitter.push(text);
        let (t2, a2) = splitter.finish();
        for (kind, piece) in [
            ("thinking", t),
            ("token", a),
            ("thinking", t2),
            ("token", a2),
        ] {
            if let Some(line) = send_piece(kind, &piece, content, thinking, ttft_ms) {
                if tx.send(line).await.is_err() {
                    return Err(STREAM_CANCELLED.into());
                }
            }
        }
        return Ok((
            v["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
            v["usage"]["completion_tokens"].as_u64().unwrap_or(0),
        ));
    }
    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::with_capacity(4096);
    let mut done = false;
    while !done {
        let next = match tokio::time::timeout(Duration::from_secs(120), stream.next()).await {
            Ok(Some(Ok(chunk))) => chunk,
            Ok(Some(Err(e))) => {
                return Err(format!(
                    "The answer from {} was cut off: {e}",
                    provider.name
                ));
            }
            Ok(None) => break,
            Err(_) => {
                return Err(format!(
                    "{} stopped sending for two minutes.",
                    provider.name
                ));
            }
        };
        buf.extend_from_slice(&next);
        while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            let line_bytes: Vec<u8> = buf.drain(..=pos).collect();
            let line = String::from_utf8_lossy(&line_bytes);
            let Some(data) = line.trim().strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                done = true;
                break;
            }
            let Ok(v) = serde_json::from_str::<Value>(data) else {
                continue;
            };
            if let Some(err) = v["error"]["message"].as_str() {
                return Err(format!("{}: {err}", provider.name));
            }
            if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
                p_tok = u["prompt_tokens"].as_u64().unwrap_or(p_tok);
                c_tok = u["completion_tokens"].as_u64().unwrap_or(c_tok);
            }
            let delta = &v["choices"][0]["delta"];
            let reasoning = delta["reasoning_content"]
                .as_str()
                .or_else(|| delta["reasoning"].as_str())
                .unwrap_or_default()
                .to_string();
            let (inline_think, answer) =
                splitter.push(delta["content"].as_str().unwrap_or_default());
            for (kind, piece) in [
                ("thinking", reasoning),
                ("thinking", inline_think),
                ("token", answer),
            ] {
                if let Some(out) = send_piece(kind, &piece, content, thinking, ttft_ms) {
                    if tx.send(out).await.is_err() {
                        return Err(STREAM_CANCELLED.into());
                    }
                }
            }
            if last_flush.elapsed() >= Duration::from_millis(600) {
                flush(content, thinking);
                last_flush = Instant::now();
            }
        }
    }
    let (t, a) = splitter.finish();
    for (kind, piece) in [("thinking", t), ("token", a)] {
        if let Some(out) = send_piece(kind, &piece, content, thinking, ttft_ms) {
            let _ = tx.send(out).await;
        }
    }
    if content.trim().is_empty() {
        return Err(format!("{} sent an empty answer.", provider.name));
    }
    Ok((p_tok, c_tok))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        body::Body,
        extract::State,
        routing::{get, post},
    };
    use std::sync::Arc;
    use tempfile::tempdir;

    /// Every question goes through all the tools before the model sees it, also one with a whole log pasted in: whatever it is made
    /// of, none of them may go round and round. `NEXUS_LONG=300000 cargo test a_very_long -- --nocapture` tries half a million letters
    /// and says which are the slowest (December 2026: two seconds at most).
    #[test]
    fn a_very_long_question_keeps_no_tool_busy() {
        type Tool = (&'static str, fn(&str));
        let tools: &[Tool] = &[
            ("chemistry", |q| drop(crate::omnibrain_chemistry::run(q))),
            ("network", |q| drop(crate::omnibrain_network::run(q))),
            ("science", |q| drop(crate::science::run_all(q))),
            ("field", |q| { let _ = crate::science::field_of(q); }),
            ("binary", |q| drop(run_binary_ascii_tool(q))),
            ("hex", |q| drop(run_hex_converter_tool(q))),
            ("base64", |q| drop(run_base64_tool(q))),
            ("json", |q| drop(run_json_validator_tool(q))),
            ("dates", |q| drop(run_datetime_tool(q))),
            ("units", |q| drop(crate::units::run(q))),
            ("bytes", |q| drop(run_bytes_tool(q))),
            ("statistics", |q| drop(run_statistics_analyzer_tool(q))),
            ("sensors", |q| drop(run_hardware_sensor_tool(q))),
            ("calc", |q| drop(crate::calc::run(q))),
            ("word", |q| drop(run_word_tool(q))),
            ("day after", |q| drop(run_day_after_tool(q))),
            ("code", |q| drop(run_code_tools_on_prompt(q))),
            ("comparison", |q| drop(run_text_comparison_tool(q))),
            ("contradiction", |q| drop(run_contradiction_and_claim_auditor(q))),
            ("files", |q| drop(run_document_and_file_tools(q, &[]))),
            ("picture", |q| drop(crate::omnibrain_picture::run(q, &[]))),
            ("italian", |q| { let _ = crate::calc::is_italian(q); }),
            ("router", |q| drop(classify_task(q, &[]))),
            ("tasks", |q| { let _ = numbered_tasks(q); }),
            ("circles", |q| { let _ = (goes_in_circles(q), repeats_endlessly(q)); }),
            ("verifier", |q| drop(verify_and_reconcile_response("quanto fa?", q, &[]))),
            ("policy", |q| {
                let task = classify_task("", &[]);
                drop(compute_policy(PolicyInput { prompt: q, task_profile: &task, config_detail_level: "balanced", has_documents: false, has_images: false }));
            }),
        ];
        let long: usize = std::env::var("NEXUS_LONG").ok().and_then(|n| n.parse().ok()).unwrap_or(20_000);
        let pieces = [
            "a", "a ", "1", "1 ", "1+", "1,", "1.000 ", "3 x 4 ", "(", "((1+", ")", "{", "[{", "\"", "'", "`", "```\n", "<", "<a ", "&amp;", "%", "=", "x=1\n", "- ",
            "1. domanda?\n", "5 kg ", "12 kWh / 350 W ", "da 20 a 100 gradi ", "12:30 ", "2026-01-01 ", "http://a.it/ ", "a@b.it ", "\\", "$", "$$x^2$$ ", "fn a() {\n",
            "def f(x):\n    return x\n", "if (a) { b(); }\n", "/* ", "// a\n", "|a|b|\n", "è", "漢", "🙂", "\n", "\t", " ", "ACGT", "C6H12O6 + ", "H2O -> ", "0x1F ",
            "01000001 ", "SGVsbG8=", "10.0.0.1/24 ", "quanto fa ", "sempre mai ", "non è vero. ", "il 20% di 50 ", "a-b ", "“a” ", "**a** ", "# a\n", "9", "0.", "1/", "e ",
        ];
        let mut slow = Vec::new();
        for piece in pieces {
            let row = piece.repeat(long / piece.len() + 1);
            for (how, question) in [
                ("alone", row.clone()),
                ("asked", format!("Quanto fa {row}?")),
                ("json", format!("controlla questo JSON: {row}")),
                ("fenced", format!("spiega\n```python\n{row}\n```")),
                ("compared", format!("confronta questi due testi:\n{row}\n---\n{row}b")),
            ] {
                for (name, run) in tools {
                    let began = Instant::now();
                    run(&question);
                    let took = began.elapsed().as_secs_f64();
                    if took > 0.4 {
                        slow.push((took, *name, how, piece));
                    }
                }
            }
        }
        slow.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (took, name, how, piece) in slow.iter().take(60) {
            println!("{took:7.2} s  {name:14} {how:9} {piece:?}");
        }
        let most = 4.0 * (long as f64 / 20_000.0).max(1.0);
        assert!(slow.first().is_none_or(|s| s.0 < most), "{:?}", &slow[..slow.len().min(5)]);
    }

    #[test]
    fn r26_forensic_tool_grounded_section_splits_verified_from_failed() {
        // FINDING 005 regression: failed/unverified tool outputs must never sit
        // under the "exact verified ground truth" header.
        let ok = OmniToolOutput {
            tool: "calculator".into(),
            title: "Precision AST Calculator".into(),
            ok: true,
            verified: true,
            duration_ms: 0.5,
            summary: "sum".into(),
            markdown_block: "### Calculator\n`2+2` = **4**".into(),
            structured: serde_json::json!({"result": "4"}),
        };
        let failed = OmniToolOutput {
            tool: "web_research".into(),
            title: "Grounded Web Specification Fetcher".into(),
            ok: false,
            verified: false,
            duration_ms: 12.0,
            summary: "Source returned HTTP 404".into(),
            markdown_block: "### Web Research Status\n- **Status**: HTTP `404` *(unavailable — refusing to fabricate content)*".into(),
            structured: serde_json::json!({"ok": false}),
        };
        let mut unverified = ok.clone();
        unverified.tool = "code_syntax_checker".into();
        unverified.verified = false;

        assert!(build_tool_grounded_section(&[]).is_none());

        let all_verified = build_tool_grounded_section(std::slice::from_ref(&ok)).unwrap();
        assert!(all_verified.contains("[OMNIBRAIN_VERIFIED_TOOLS]"));
        assert!(!all_verified.contains("[OMNIBRAIN_UNVERIFIED_TOOL_RESULTS]"));

        let mixed = build_tool_grounded_section(&[ok, unverified, failed]).unwrap();
        let truth_pos = mixed.find("[OMNIBRAIN_VERIFIED_TOOLS]").unwrap();
        let unv_pos = mixed.find("[OMNIBRAIN_UNVERIFIED_TOOL_RESULTS]").unwrap();
        assert!(truth_pos < unv_pos);
        // The ground-truth section must mention only the verified tool.
        let truth_section = &mixed[truth_pos..unv_pos];
        assert!(truth_section.contains("calculator"));
        assert!(!truth_section.contains("web_research"));
        assert!(!truth_section.contains("code_syntax_checker"));
        // Failed/unverified markers must be present in the NOT-verified section.
        assert!(mixed.contains("FAILED — no usable output"));
        assert!(mixed.contains("ran, result NOT verified"));
        assert!(mixed.contains("do not treat as data"));
    }

    #[test]
    fn qwen_3_5_filter_accepts_all_qwen35_variants_and_rejects_others() {
        // Must accept
        assert!(is_qwen_3_5_identifier("huihui_ai/qwen3.5-abliterated:9b"));
        assert!(is_qwen_3_5_identifier("qwen3.5:9b"));
        assert!(is_qwen_3_5_identifier("qwen3.5:4b"));
        assert!(is_qwen_3_5_identifier("qwen3.5:27b"));
        assert!(is_qwen_3_5_identifier("qwen3.5:35b-a3b"));
        assert!(is_qwen_3_5_identifier("qwen-3.5-coder:7b"));
        assert!(is_qwen_3_5_identifier("qwen_3_5:latest"));
        assert!(is_qwen_3_5_identifier(
            "hf.co/unsloth/Qwen3.5-9B-GGUF:Q4_K_M"
        ));
        assert!(is_qwen_3_5_identifier(
            "bartowski/Qwen_Qwen3.5-9B-Instruct-GGUF:Q4_K_M"
        ));

        // Must reject non-3.5 Qwen and non-Qwen models
        assert!(!is_qwen_3_5_identifier("qwen:7b"));
        assert!(!is_qwen_3_5_identifier("qwen2:7b"));
        assert!(!is_qwen_3_5_identifier("qwen2.5:7b"));
        assert!(!is_qwen_3_5_identifier("qwen2.5-coder:7b"));
        assert!(!is_qwen_3_5_identifier("qwen2.5vl:7b"));
        assert!(!is_qwen_3_5_identifier("qwen3:8b"));
        assert!(!is_qwen_3_5_identifier("qwen3-coder:30b"));
        assert!(!is_qwen_3_5_identifier("qwen3-vl:8b"));
        assert!(!is_qwen_3_5_identifier("qwen3.6:27b"));
        assert!(!is_qwen_3_5_identifier("qwq:32b"));
        assert!(!is_qwen_3_5_identifier("llama3.2:3b"));
        assert!(!is_qwen_3_5_identifier("deepseek-r1:8b"));
    }

    #[test]
    fn think_tag_splitter_handles_split_packet_boundaries() {
        let mut splitter = ThinkTagStreamSplitter::default();
        let mut think = String::new();
        let mut answer = String::new();

        for chunk in [
            "<thi",
            "nk>Step 1: analyze",
            " carefully.</th",
            "ink>\nHere is ",
            "the **final** answer.",
        ] {
            let (t, a) = splitter.push(chunk);
            think.push_str(&t);
            answer.push_str(&a);
        }
        let (ft, fa) = splitter.finish();
        think.push_str(&ft);
        answer.push_str(&fa);

        assert_eq!(think, "Step 1: analyze carefully.");
        assert_eq!(answer, "Here is the **final** answer.");
    }

    /// What a person gives to the AI is what the AI gets: photos the right way up, drawings on paper, old texts with their letters.
    #[test]
    fn a_file_given_to_the_ai_is_read_as_it_is_seen() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let ai = AiManager::new(db, settings, StructuredLogger::new(), dir.path().to_path_buf());
        let give = |name: &str, bytes: &[u8]| {
            let staged = dir.path().join("staged");
            std::fs::write(&staged, bytes).unwrap();
            ai.prepare_staged_attachment(&staged, name)
        };
        let seen = |a: &AiAttachment| image::open(a.stored_path.as_ref().unwrap()).unwrap().to_rgb8();

        // A phone held upright: the pixels lie on their side and the file says so. The red half is on top.
        let lying = image::RgbImage::from_fn(300, 200, |x, _| if x < 150 { image::Rgb([200, 20, 20]) } else { image::Rgb([20, 20, 200]) });
        let exif = b"MM\0\x2A\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        let photo = crate::pictures::jpeg_with_exif(crate::pictures::encode_jpeg(&lying, 92).unwrap(), exif);
        let a = give("foto.jpg", &photo).unwrap();
        assert_eq!((a.kind.as_str(), a.width, a.height), ("image", Some(200), Some(300)));
        let up = seen(&a);
        assert!(up.dimensions() == (200, 300) && up.get_pixel(100, 20).0[0] > 150 && up.get_pixel(100, 280).0[2] > 150);
        assert_eq!(a.prints[2], ("SHA-256".to_string(), hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&photo))), "of the file that was given");

        // A drawing without a background: black lines stay black on white, and a white one gets something dark behind it.
        for (ink, paper) in [(0u8, 255u8), (255, 56)] {
            let logo = image::RgbaImage::from_fn(60, 60, |x, y| image::Rgba([ink, ink, ink, if (20..40).contains(&x) && (20..40).contains(&y) { 255 } else { 0 }]));
            let mut png = std::io::Cursor::new(Vec::new());
            logo.write_to(&mut png, ImageFormat::Png).unwrap();
            let page = seen(&give("logo.png", png.get_ref()).unwrap());
            assert_eq!((page.get_pixel(30, 30).0, page.get_pixel(2, 2).0), ([ink; 3], [paper; 3]));
        }

        let text = |name: &str, bytes: &[u8]| give(name, bytes).unwrap().extracted_text.unwrap();
        assert_eq!(text("a.txt", b"Citt\xe0: 10 \x80"), "Città: 10 €");
        assert_eq!(text("b.txt", &[&[0xFF, 0xFE][..], &"perché".encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()].concat()), "perché");
        assert!(give("c.txt", b"MZ\0\0").unwrap_err().to_string().contains("'c.txt': this is not text"));
        assert!(give("d.xyz", b"?").unwrap_err().to_string().contains("cannot read this kind"));
        assert!(give("e.png", b"not a picture").unwrap_err().to_string().contains("'e.png': "));

        // Word: without what was deleted with "track changes" and without the codes of the fields.
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut zip, "<w:document xmlns:w=\"x\"><w:body><w:p><w:r><w:t>Pagare 650 €</w:t></w:r><w:del><w:r><w:delText>900 €</w:delText></w:r></w:del><w:r><w:instrText> PAGE </w:instrText></w:r></w:p></w:body></w:document>".as_bytes()).unwrap();
        assert_eq!(text("contratto.docx", zip.finish().unwrap().get_ref()), "Pagare 650 €");

        // The fingerprint and the right lines of a document, for a question about them.
        let mut doc = give("affitto.txt", "Contratto della casa\nIl canone della casa è di 650 €\nLa caparra della casa è di 1300 €\nLa luce della casa la paga chi abita\nFirma della parte".as_bytes()).unwrap();
        let tools = crate::omnibrain_tools::run_document_and_file_tools("Quant'è la caparra della casa?", std::slice::from_ref(&doc));
        assert_eq!(tools[0].structured["citations"][0]["excerpt"], "La caparra della casa è di 1300 €");
        doc.extracted_text = None;
        let sum = crate::omnibrain_tools::run_document_and_file_tools("Qual è l'MD5 di questo file?", std::slice::from_ref(&doc));
        assert_eq!(sum[0].structured["asked"], doc.prints[0].1);
        let answered = crate::omnibrain_verifier::verify_and_reconcile_response("", "L'MD5 è d41d8cd98f00b204e9800998ecf8427e.", &sum);
        assert!(answered.0.contains(&doc.prints[0].1) && answered.1.status == "self_corrected", "an invented one is put right");
    }

    #[tokio::test]
    async fn ollama_qwen35_discovery_streaming_and_sqlite_persistence_work_end_to_end() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("test.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let logger = StructuredLogger::new();
        let ai = AiManager::new(db, settings, logger, dir.path().to_path_buf());

        // Start a real local mock Ollama HTTP server
        let mock_router = Router::new()
            .route(
                "/api/version",
                get(|| async { Json(json!({ "version": "0.6.4" })) }),
            )
            .route(
                "/api/ps",
                get(|| async {
                    Json(json!({
                        "models": [{
                            "name": "huihui_ai/qwen3.5-abliterated:9b",
                            "size_vram": 6_400_000_000u64,
                            "expires_at": "2026-12-07T21:00:00Z"
                        }]
                    }))
                }),
            )
            .route(
                "/api/tags",
                get(|| async {
                    Json(json!({
                        "models": [
                            {
                                "name": "llama3.2:3b",
                                "digest": "sha256:111",
                                "size": 2_000_000_000u64,
                                "modified_at": "2026-12-07T10:00:00Z",
                                "details": { "family": "llama", "parameter_size": "3B", "quantization_level": "Q4_K_M" }
                            },
                            {
                                "name": "qwen3:8b",
                                "digest": "sha256:222",
                                "size": 5_000_000_000u64,
                                "modified_at": "2026-12-07T10:00:00Z",
                                "details": { "family": "qwen3", "parameter_size": "8B", "quantization_level": "Q4_K_M" }
                            },
                            {
                                "name": "huihui_ai/qwen3.5-abliterated:9b",
                                "digest": "sha256:333",
                                "size": 6_200_000_000u64,
                                "modified_at": "2026-12-07T12:00:00Z",
                                "details": { "family": "qwen35", "parameter_size": "9B", "quantization_level": "Q4_K_M" }
                            },
                            {
                                "name": "qwen3.5:4b-text",
                                "digest": "sha256:444",
                                "size": 2_800_000_000u64,
                                "modified_at": "2026-12-07T12:00:00Z",
                                "details": { "family": "qwen35", "parameter_size": "4B", "quantization_level": "Q4_K_M" }
                            }
                        ]
                    }))
                }),
            )
            .route(
                "/api/show",
                post(|Json(payload): Json<Value>| async move {
                    let m = payload.get("model").and_then(|v| v.as_str()).unwrap_or("");
                    if m == "huihui_ai/qwen3.5-abliterated:9b" {
                        Json(json!({
                            "capabilities": ["completion", "vision", "thinking"],
                            "template": "{{ .Prompt }}",
                            "model_info": {
                                "qwen35.context_length": 131072,
                                "qwen35.vision.block_count": 24
                            }
                        }))
                    } else {
                        // Text-only quantization without vision
                        Json(json!({
                            "capabilities": ["completion", "thinking"],
                            "template": "<think>{{ .Thinking }}</think>{{ .Content }}",
                            "model_info": {
                                "qwen35.context_length": 32768
                            }
                        }))
                    }
                }),
            )
            .route(
                "/api/chat",
                post(|State(()): State<()>, Json(_payload): Json<Value>| async move {
                    let frames = vec![
                        Ok::<_, std::io::Error>(
                            Bytes::from(
                                json!({"message": {"role": "assistant", "thinking": "Evaluating request... ", "content": ""}, "done": false}).to_string() + "\n",
                            ),
                        ),
                        Ok(Bytes::from(
                            json!({"message": {"role": "assistant", "content": "Hello from **Qwen 3.5**!"}, "done": false}).to_string() + "\n",
                        )),
                        Ok(Bytes::from(
                            json!({"message": {"role": "assistant", "content": ""}, "done": true, "eval_count": 12, "eval_duration": 300_000_000u64, "prompt_eval_count": 24}).to_string() + "\n",
                        )),
                    ];
                    axum::response::Response::builder()
                        .header("content-type", "application/x-ndjson")
                        .body(Body::from_stream(futures_util::stream::iter(frames)))
                        .unwrap()
                }),
            )
            .with_state(());

        use axum::body::Bytes;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, mock_router).await;
        });

        let cfg = AiRuntimeConfig {
            endpoint_url: format!("http://{}", addr),
            ..AiRuntimeConfig::default()
        };
        ai.save_config(&cfg).unwrap();

        let status = ai.status_and_models(None).await.unwrap();
        assert_eq!(status.state, "ready");
        assert_eq!(status.total_installed_models, 4);
        assert_eq!(status.models.len(), 2); // llama3.2:3b and qwen3:8b filtered out!
        assert_eq!(status.models[0].name, "huihui_ai/qwen3.5-abliterated:9b");
        assert!(status.models[0].capabilities.supports_vision);
        assert!(status.models[0].capabilities.supports_thinking);
        assert!(status.models[0].loaded);
        assert!(!status.models[1].capabilities.supports_vision);

        // Stream a real chat turn and verify token + thinking + SQLite persistence
        let mut rx = ai
            .start_chat_stream(AiStreamChatRequest {
                stream_id: Some("test-stream-1".into()),
                conversation_id: None,
                action: "send".into(),
                content: "Greet me briefly".into(),
                attachments: Vec::new(),
                target_message_id: None,
                model: Some("huihui_ai/qwen3.5-abliterated:9b".into()),
                temperature: Some(0.5),
                num_ctx: Some(16384),
                keep_alive: Some("10m".into()),
                thinking_enabled: Some(true),
                system_prompt: None,
                routing_mode: Some("manual".into()),
                detail_level: Some("standard".into()),
            })
            .await
            .unwrap();

        let mut events = Vec::new();
        while let Some(line) = rx.recv().await {
            events.push(serde_json::from_str::<Value>(line.trim()).unwrap());
        }
        assert!(events.iter().any(|e| e["type"] == "thinking"));
        assert!(events.iter().any(|e| e["type"] == "token"));
        assert!(events.iter().any(|e| e["type"] == "done"));

        let convs = ai.list_conversations().unwrap();
        assert_eq!(convs.len(), 1);
        let detail = ai.get_conversation(&convs[0].id).unwrap();
        assert_eq!(detail.messages.len(), 2);
        assert_eq!(detail.messages[1].content, "Hello from **Qwen 3.5**!");
        assert_eq!(detail.messages[1].thinking, "Evaluating request... ");
        assert_eq!(detail.messages[1].status, "completed");
    }

    /// The exam that a 9B model never finished: it thought in circles at question
    /// nine, used up its room and left no answer, under a "checked" mark.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_model_stuck_in_its_thinking_still_answers() {
        use axum::{
            Json, Router,
            routing::{get, post},
        };
        use std::sync::{Arc, Mutex};
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("exam.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let logger = StructuredLogger::new();
        let ai = AiManager::new(db, settings, logger, dir.path().to_path_buf());
        let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
        let log = seen.clone();
        let app = Router::new()
            .route("/api/version", get(|| async { Json(json!({"version": "0.35.1"})) }))
            .route("/api/ps", get(|| async { Json(json!({"models": []})) }))
            .route("/api/tags", get(|| async { Json(json!({"models": [{"name": "qwen3.5:9b", "digest": "sha256:1", "size": 6_200_000_000u64, "modified_at": "2026-12-07T12:00:00Z", "details": {"family": "qwen35", "parameter_size": "9B", "quantization_level": "Q4_K_M"}}]})) }))
            .route("/api/show", post(|| async { Json(json!({"capabilities": ["completion", "thinking"], "model_info": {"qwen35.context_length": 131072}})) }))
            .route("/api/chat", post(move |Json(body): Json<Value>| {
                let log = log.clone();
                async move {
                    let thinks = body["think"] == true;
                    let cut = body["messages"].to_string().contains("CUT-ME");
                    log.lock().unwrap_or_else(|p| p.into_inner()).push(body);
                    let mut lines: Vec<String> = Vec::new();
                    if thinks {
                        lines.push(json!({"message": {"thinking": "Question one gives -1534952971 and question five has four letters. "}, "done": false}).to_string());
                        for _ in 0..4000 {
                            lines.push(json!({"message": {"thinking": "Wait, the 2019 Nobel Prize in Physics was James Peebles (2019). "}, "done": false}).to_string());
                        }
                    } else {
                        lines.push(json!({"message": {"content": "1. -1534952971\n5. 4, orebberelotorra"}, "done": false}).to_string());
                    }
                    lines.push(json!({"message": {"content": ""}, "done": true, "done_reason": if cut { "length" } else { "stop" }, "eval_count": 9, "eval_duration": 1_000_000u64}).to_string());
                    axum::response::Response::builder().header("content-type", "application/x-ndjson").body(axum::body::Body::from(lines.join("\n") + "\n")).unwrap()
                }
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        ai.save_config(&AiRuntimeConfig {
            endpoint_url: format!("http://{addr}"),
            ..AiRuntimeConfig::default()
        })
        .unwrap();

        let ask = |text: &str| AiStreamChatRequest {
            stream_id: None,
            conversation_id: None,
            action: "send".into(),
            content: text.into(),
            attachments: Vec::new(),
            target_message_id: None,
            model: Some("qwen3.5:9b".into()),
            temperature: None,
            num_ctx: None,
            keep_alive: None,
            thinking_enabled: Some(true),
            system_prompt: None,
            routing_mode: Some("manual".into()),
            detail_level: Some("standard".into()),
        };
        let exam = "Rispondi a tutte le domande.\n1. Calcola esattamente: 48273 × 9164 − 7^11\n2. Un prezzo aumenta del 25%.\n3. Chi mente?\n4. Trova gli errori:\ndef ultimi(valori, n, visti=[]):\n    return sum(visti) / n\n5. Nella parola \"arrotolerebbero\": quante \"r\" ci sono? Poi scrivila al contrario.\n6. Trasforma in JSON: Luca ha 27 anni";
        let mut thinking = 0;
        let mut rx = ai.start_chat_stream(ask(exam)).await.unwrap();
        while let Some(l) = rx.recv().await {
            thinking += usize::from(l.contains("\"type\":\"thinking\""));
        }
        assert!(thinking < 400, "the loop went on for {thinking} pieces");
        let detail = |i: usize| {
            ai.get_conversation(&ai.list_conversations().unwrap()[i].id)
                .unwrap()
                .messages[1]
                .clone()
        };
        let m = detail(0);
        assert_eq!(m.status, "completed");
        assert!(m.content.contains("orebberelotorra"));
        let meta = serde_json::to_value(&m).unwrap()["metadata"].clone();
        assert_eq!(meta["verification"]["status"], "verified");
        let tools = meta["tools"].to_string();
        assert!(
            tools.contains("calculator")
                && tools.contains("word_inspector")
                && !tools.contains("json_validator"),
            "{tools}"
        );
        {
            let sent = seen.lock().unwrap_or_else(|p| p.into_inner());
            assert_eq!((sent.len(), &sent[1]["think"]), (2, &json!(false)));
            assert!(
                sent[0]["options"]["num_predict"].as_i64()
                    > sent[1]["options"]["num_predict"].as_i64()
            );
            assert!(
                sent[1]["messages"][0]["content"]
                    .as_str()
                    .unwrap()
                    .contains("Question one gives -1534952971")
            );
        }

        // An answer cut by its length limit says so and can be continued.
        let mut rx = ai
            .start_chat_stream(AiStreamChatRequest {
                thinking_enabled: Some(false),
                ..ask("CUT-ME: spiegami tutta la storia di Ravenna")
            })
            .await
            .unwrap();
        while rx.recv().await.is_some() {}
        let all: Vec<_> = (0..2).map(detail).collect();
        assert!(all.iter().any(|m| {
            m.status == "interrupted"
                && m.error_msg
                    .as_deref()
                    .is_some_and(|e| e.contains("length limit"))
        }));
    }

    #[test]
    fn words_are_found_inside_a_message() {
        let text = "## Il pallet\n\nÈ una **piattaforma** su cui si appoggia la merce.\n\n| Tipo | Misura |\n|---|---|\n| EUR | 800 × 1200 mm |";
        let (line, marks) = excerpt(text, &["piattaforma".into(), "merce".into()]).unwrap();
        assert_eq!(line, "Il pallet È una piattaforma su cui si appoggia la merce. Tipo Misura EUR 800 × 1200 mm");
        let c: Vec<char> = line.chars().collect();
        assert_eq!(marks.iter().map(|(a, b)| c[*a..*b].iter().collect::<String>()).collect::<Vec<_>>(), ["piattaforma", "merce"]);
        // Accents and capitals do not matter, but every word has to be there.
        assert!(excerpt("Perché CITTÀ", &["perche".into(), "citta".into()]).is_some() && excerpt(text, &["pallet".into(), "nave".into()]).is_none());
        let long = format!("{} ecco lo scaffale {}", "parola ".repeat(200), "altro ".repeat(200));
        let (line, marks) = excerpt(&long, &["scaffale".into()]).unwrap();
        assert!(line.starts_with('…') && line.ends_with('…') && line.chars().count() < 190);
        assert_eq!(line.chars().skip(marks[0].0).take(marks[0].1 - marks[0].0).collect::<String>(), "scaffale");
    }

    #[test]
    fn a_conversation_becomes_a_file() {
        let d = tempfile::tempdir().unwrap();
        let say = |role: &str, content: &str| -> AiChatMessage { serde_json::from_value(serde_json::json!({"id": role, "conversation_id": "c", "seq": 1, "role": role, "content": content, "thinking": "SEGRETO", "model": "qwen3.5:9b", "attachments": [], "stats": null, "metadata": null, "status": "completed", "error_msg": null, "created_at": "2026-12-24T06:00:00Z"})).unwrap() };
        let conv = AiConversationDetail { id: "c".into(), title: "Pallet: misure?".into(), model: "x".into(), system_prompt: String::new(), pinned: false, created_at: "2026-12-24T06:00:00Z".into(), updated_at: "2026-12-24T06:00:00Z".into(), messages: vec![say("user", "Quanto misura?"), say("assistant", "**800 × 1200 mm**")] };
        for f in ["docx", "pdf", "md"] {
            let r = save_conversation(&conv, f, d.path()).unwrap();
            let p = r["path"].as_str().unwrap();
            assert!(std::fs::metadata(p).unwrap().len() > 100, "{p}");
            if f != "pdf" {
                let t = if f == "md" { std::fs::read_to_string(p).unwrap() } else { crate::documents::read(Path::new(p), "docx").unwrap().to_text() };
                assert!(t.contains("800 × 1200 mm") && t.contains("Quanto misura?") && !t.contains("SEGRETO"), "{t}");
            }
        }
        assert!(save_conversation(&conv, "exe", d.path()).is_err());
    }
}
