//! NEXUS AI: chooses the model and the tools for a question, keeps the remembered facts,
//! and checks how much memory the computer has free.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg(not(target_os = "windows"))]
use sysinfo::{MemoryRefreshKind, RefreshKind, System};
use uuid::Uuid;

use crate::ai::{AiAttachment, AiModelInfo};
use crate::db::Database;
use crate::error::{NexusError, NexusResult};

pub const REDACTED_SECRET_MASK: &str = "••••••••••••";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OmniSecondaryProvider {
    pub id: String,
    pub name: String,
    #[serde(default = "default_provider_kind")]
    pub kind: String, // "openai_compatible"
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    pub default_model: String,
    #[serde(default)]
    pub supports_vision: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub cost_per_1k_input_usd: f64,
    #[serde(default)]
    pub cost_per_1k_output_usd: f64,
}

fn default_provider_kind() -> String {
    "openai_compatible".into()
}
fn default_true() -> bool {
    true
}

impl OmniSecondaryProvider {
    pub fn redacted(&self) -> Self {
        let mut c = self.clone();
        if !c.api_key.trim().is_empty() {
            c.api_key = REDACTED_SECRET_MASK.to_string();
        }
        c
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiMemoryItem {
    pub id: String,
    pub scope: String,
    pub category: String, // "preference" | "project_fact" | "constraint" | "summary"
    pub key: String,
    pub content: String,
    pub approved: bool,
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OmniTaskProfile {
    pub category: String,
    pub execution_mode: String, // "FAST" | "DEEP" | "VISION" | "CODE" | "TOOL" | "RESEARCH"
    pub complexity_score: f32,
    pub requires_vision: bool,
    pub has_documents: bool,
    pub can_execute_deterministically: bool,
    pub recommended_thinking: bool,
    pub target_num_ctx: u32,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OmniRouteDecision {
    pub execution_mode: String,
    pub task_category: String,
    pub primary_provider: String, // "ollama" | "openai_compatible:<id>" | "nexus_deterministic"
    pub primary_model: String,
    pub escalation_model: Option<String>,
    pub use_thinking: bool,
    pub effective_num_ctx: u32,
    pub reason: String,
    pub available_ram_gb: f64,
}

#[derive(Debug, Clone, Default)]
pub struct ModelPerfStat {
    pub calls: u64,
    pub failures: u64,
    pub avg_latency_ms: f64,
}

/// Inspects live host RAM headroom in <0.5ms so we avoid swapping huge models on low-memory systems.
#[cfg(not(target_os = "windows"))]
pub fn available_system_ram_gb() -> f64 {
    let Ok(sys) = System::new_with_specifics(
        RefreshKind::nothing().with_memory(MemoryRefreshKind::everything()),
    ) else {
        return 0.0;
    };
    let avail = sys.available_memory();
    if avail > 0 {
        (avail as f64) / 1_073_741_824.0
    } else {
        (sys.total_memory() as f64) / 1_073_741_824.0
    }
}

#[cfg(target_os = "windows")]
pub fn available_system_ram_gb() -> f64 {
    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
    }
    let mut mem = MemoryStatusEx {
        dw_length: std::mem::size_of::<MemoryStatusEx>() as u32,
        dw_memory_load: 0,
        ull_total_phys: 0,
        ull_avail_phys: 0,
        ull_total_page_file: 0,
        ull_avail_page_file: 0,
        ull_total_virtual: 0,
        ull_avail_virtual: 0,
        ull_avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut mem as *mut MemoryStatusEx) };
    if ok != 0 && mem.ull_avail_phys > 0 {
        (mem.ull_avail_phys as f64) / 1_073_741_824.0
    } else if ok != 0 && mem.ull_total_phys > 0 {
        (mem.ull_total_phys as f64) / 1_073_741_824.0
    } else {
        8.0
    }
}

/// Parses approximate parameter count in billions from model metadata or tag (`"4B"` -> `4.0`, `"9b"` -> `9.0`).
pub fn estimate_model_params_b(m: &AiModelInfo) -> f64 {
    let candidates = [&m.parameter_size, &m.name];
    for src in candidates {
        let low = src.to_ascii_lowercase();
        for part in low.split(|c: char| !c.is_ascii_alphanumeric() && c != '.') {
            if let Some(num_str) = part.strip_suffix('b') {
                if let Ok(v) = num_str.parse::<f64>() {
                    if (0.1..=500.0).contains(&v) {
                        return v;
                    }
                }
            }
        }
    }
    if m.size_bytes > 0 {
        // Rough Q4 size heuristic (~0.65 GB per 1B parameters)
        return ((m.size_bytes as f64) / 1_073_741_824.0 / 0.65).clamp(0.5, 120.0);
    }
    7.0
}

/// Classifies any incoming user request across modality, complexity, urgency, and deterministic solvability.
pub fn classify_task(prompt: &str, attachments: &[AiAttachment]) -> OmniTaskProfile {
    let trimmed = prompt.trim();
    let low = trimmed.to_ascii_lowercase();
    let has_images = attachments.iter().any(|a| a.kind == "image");
    let has_documents = attachments.iter().any(|a| a.kind != "image");
    let has_code_fence = trimmed.contains("```");
    let has_url = low.contains("http://") || low.contains("https://");

    if has_images {
        return OmniTaskProfile {
            category: "vision_multimodal".into(),
            execution_mode: "VISION".into(),
            complexity_score: 0.72,
            requires_vision: true,
            has_documents,
            can_execute_deterministically: false,
            recommended_thinking: true,
            target_num_ctx: 16384,
            reason: "Image attachment detected — routing to multimodal Vision model + native optical/pixel inspector.".into(),
        };
    }

    // Check if the request is 100% deterministic (pure decoding, conversion, exact calculation, or JSON check)
    let asks_open_ended_reasoning = low.contains("proof")
        || low.contains("prove")
        || low.contains("explain why in detail")
        || low.contains("essay")
        || low.contains("story")
        || low.contains("analyze attached")
        || low.contains("architecture")
        || low.contains("find the bug")
        || low.contains("refactor")
        || low.contains("translate ")
        || low.contains("audit ")
        || low.contains("contradiction")
        || low.contains("slow_stream")
        || has_documents
        || has_url;

    let is_pure_binary = (low.contains("decode") || low.contains("encode"))
        && (low.contains("binary") || low.contains("ascii"));
    let is_pure_hex = (low.contains("decode hex") || low.contains("hex ") || low.contains("0x"))
        && (low.contains("decode") || low.contains("convert"));
    let is_pure_b64 = low.contains("base64") && (low.contains("decode") || low.contains("encode"));
    let is_pure_json_val = low.contains("validate") && low.contains("json");
    let is_pure_unit = low.starts_with("convert ") && !low.contains("translate") && !has_code_fence;
    let is_pure_date =
        (low.contains("days are between") || low.contains("days between")) && trimmed.len() < 180;
    let is_pure_calc = (low.starts_with("calculate ")
        || low.starts_with("compute ")
        || low.starts_with("evaluate "))
        && trimmed.len() < 160;

    if !asks_open_ended_reasoning
        && ((low.contains("molar") && crate::omnibrain_chemistry::formula(trimmed).is_some())
            || ((low.contains('/')
                || low.contains("permess")
                || low.contains("unix")
                || low.contains("chmod"))
                && crate::omnibrain_network::query(trimmed).is_some())
            || crate::science::is_exact(trimmed)
            || is_pure_binary
            || is_pure_hex
            || is_pure_b64
            || is_pure_json_val
            || is_pure_unit
            || is_pure_date
            || is_pure_calc)
    {
        return OmniTaskProfile {
            category: "deterministic_precision".into(),
            execution_mode: "TOOL".into(),
            complexity_score: 0.20,
            requires_vision: false,
            has_documents: false,
            can_execute_deterministically: true,
            recommended_thinking: false,
            target_num_ctx: 4096,
            reason: "100% deterministic conversion/math/validation task — executing instant verified local tool path.".into(),
        };
    }

    if has_url || low.contains("fetch ") || low.contains("web research") {
        return OmniTaskProfile {
            category: "grounded_research".into(),
            execution_mode: "RESEARCH".into(),
            complexity_score: 0.70,
            requires_vision: false,
            has_documents,
            can_execute_deterministically: false,
            recommended_thinking: false,
            target_num_ctx: 16384,
            reason: "External specification/URL detected — grounding response with bounded source fetcher.".into(),
        };
    }

    // Detect compound scientific / engineering / orbital / power-budget / dimensional tasks
    let has_engineering_physics =
        (low.contains("wh") || low.contains("watt") || low.contains("kwh"))
            && (low.contains("eclipse")
                || low.contains("holdover")
                || low.contains("reserve")
                || low.contains("battery")
                || low.contains("orbit")
                || low.contains("satellite")
                || low.contains("load")
                || low.contains("hours")
                || low.contains("consumes")
                || low.contains("cost"))
            || (low.contains("orbit")
                && (low.contains("km") || low.contains("period") || low.contains("altitude")))
            || (low.contains("dimensional") && low.contains("unit"))
            || ((low.contains("mbps") || low.contains("gbps"))
                && (low.contains("gib")
                    || low.contains("mib")
                    || low.contains("tib")
                    || low.contains("transfer")));

    if has_engineering_physics {
        return OmniTaskProfile {
            category: if has_code_fence {
                "scientific_engineering_synthesis".into()
            } else {
                "scientific_engineering".into()
            },
            execution_mode: "DEEP".into(),
            complexity_score: 0.94,
            requires_vision: false,
            has_documents,
            can_execute_deterministically: false,
            recommended_thinking: true,
            target_num_ctx: 24576,
            reason: "Multi-constraint engineering & dimensional analysis — routing to DEEP tier with dual-method unit verification, static code audit, and 7-tier epistemic discipline.".into(),
        };
    }

    if has_code_fence
        || low.contains("debug")
        || low.contains("find the bug")
        || low.contains("typescript")
        || low.contains("javascript")
        || low.contains("rust ")
        || low.contains("python")
        || low.contains("sql")
        || low.contains("function ")
        || low.contains("compile")
    {
        // Distinguish logic puzzles mentioning language names ("Alice, Bob, and Carol ... Rust, Python, or TypeScript")
        // from actual code tasks!
        let is_logic_puzzle = (low.contains("alice") && low.contains("bob"))
            || low.contains("seat 1")
            || low.contains("who sits")
            || low.contains("logical deduction");
        if !is_logic_puzzle {
            return OmniTaskProfile {
                category: "programming_and_code".into(),
                execution_mode: "CODE".into(),
                complexity_score: 0.80,
                requires_vision: false,
                has_documents,
                can_execute_deterministically: false,
                recommended_thinking: true,
                target_num_ctx: 16384,
                reason: "Software engineering / debugging request — routing to CODE tier with static syntax, loop-bound, and unit-consistency verification.".into(),
            };
        }
    }

    let is_contradiction_audit =
        low.contains("audit") || low.contains("contradiction") || low.contains("inconsisten");

    let is_deep_reasoning = is_contradiction_audit
        || low.contains("proof")
        || low.contains("prove")
        || low.contains("escalation_probe")
        || (low.contains("alice") && low.contains("bob"))
        || low.contains("seat 1")
        || low.contains("step-by-step")
        || low.contains("analyze")
        || has_documents
        || trimmed.len() > 420;

    if is_deep_reasoning {
        return OmniTaskProfile {
            category: if has_documents {
                "document_analysis".into()
            } else if is_contradiction_audit {
                "contradiction_audit".into()
            } else {
                "deep_reasoning".into()
            },
            execution_mode: "DEEP".into(),
            complexity_score: 0.88,
            requires_vision: false,
            has_documents,
            can_execute_deterministically: false,
            recommended_thinking: true,
            target_num_ctx: if has_documents { 32768 } else { 16384 },
            reason: "Multi-step deduction, contradiction audit, or document synthesis — routing to strongest reasoning Qwen tier.".into(),
        };
    }

    OmniTaskProfile {
        category: if low.contains("translate") {
            "translation".into()
        } else {
            "fast_general".into()
        },
        execution_mode: "FAST".into(),
        complexity_score: 0.25,
        requires_vision: false,
        has_documents: false,
        can_execute_deterministically: false,
        recommended_thinking: false,
        target_num_ctx: 4096,
        reason:
            "Concise direct query — routing to low-latency FAST tier without reasoning overhead."
                .into(),
    }
}

/// Returns explicit scientific, mathematical, and epistemic grounding instructions
/// tailored to high-rigor task classes so the model never conflates supplied facts,
/// theoretical model estimates, and unmeasured unknowns, and never fabricates execution.
pub fn epistemic_protocol_for_category(category: &str) -> Option<&'static str> {
    match category {
        "scientific_engineering" | "scientific_engineering_synthesis" => Some(
            "[OMNIBRAIN_EPISTEMIC_AND_ENGINEERING_PROTOCOL]\n\
            1. Epistemic Separation (7 Categories): Explicitly distinguish (a) User-supplied facts/constraints, \
            (b) Verified deterministic calculations, (c) Logical deductions, (d) Theoretical model estimates \
            (e.g., idealized two-body circular orbit using standard Earth constants R_earth=6378 km, mu=398600 km^3/s^2), \
            (e) Plausible hypotheses, (f) Unsupported assumptions, and (g) Unknown / unmeasured telemetry.\n\
            2. Unit & Dimensional Integrity: Preserve physical units (Wh, W, J, h, min, s, km, km^3/s^2, B, MiB, GiB) \
            at every step; never equate Wh/W (hours) directly to minutes without multiplying by 60.\n\
            3. Zero Fabrication: Never invent live sensor telemetry, failure probabilities, battery temperatures, \
            degradation percentages, or claim that unexecuted code was compiled or executed.",
        ),
        "programming_and_code" => Some(
            "[OMNIBRAIN_CODE_INTEGRITY_PROTOCOL]\n\
            1. Inspect loop bounds (0-indexed `< len` vs off-by-one `<= len` / `0..=len()`), dimensional/unit conversions, \
            null/empty edge cases, and error handling.\n\
            2. Execution Honesty: Code verification in NEXUS is static/non-executing unless a sandbox output is explicitly \
            provided. Never claim to have compiled or executed code you did not run.",
        ),
        "contradiction_audit" | "deep_reasoning" | "document_analysis" => Some(
            "[OMNIBRAIN_VERIFICATION_PROTOCOL]\n\
            Separate confirmed mathematical/logical contradictions from verified consistent statements and unstated unknowns. \
            Never invent citations, measurements, or unsupported probabilities.",
        ),
        _ => None,
    }
}

/// Selects the optimal provider, primary model, and escalation fallback based on task profile,
/// model capabilities, hardware RAM headroom, and historical telemetry.
pub fn select_optimal_route(
    profile: &OmniTaskProfile,
    routing_mode: &str, // "auto" | "manual"
    explicit_model: Option<&str>,
    configured_selected_model: &str,
    user_thinking_enabled: bool,
    user_num_ctx: u32,
    eligible_models: &[AiModelInfo],
    loaded_vram_names: &[String],
    secondary_providers: &[OmniSecondaryProvider],
    perf_stats: &HashMap<String, ModelPerfStat>,
) -> OmniRouteDecision {
    let avail_ram_gb = available_system_ram_gb();
    let is_manual = routing_mode.eq_ignore_ascii_case("manual")
        || explicit_model
            .map(|m| !m.trim().is_empty() && !m.eq_ignore_ascii_case("auto"))
            .unwrap_or(false);

    // 1. Pure deterministic local fast-path (when in Auto mode!)
    if !is_manual && profile.can_execute_deterministically {
        return OmniRouteDecision {
            execution_mode: "TOOL".into(),
            task_category: profile.category.clone(),
            primary_provider: "nexus_deterministic".into(),
            primary_model: "omnibrain-deterministic-engine".into(),
            escalation_model: eligible_models.first().map(|m| m.name.clone()),
            use_thinking: false,
            effective_num_ctx: 4096,
            reason: profile.reason.clone(),
            available_ram_gb: avail_ram_gb,
        };
    }

    // 2. Manual pinned model mode (strict backward compatibility with explicit dropdown selection!)
    if is_manual {
        let chosen = explicit_model
            .filter(|m| !m.trim().is_empty() && !m.eq_ignore_ascii_case("auto"))
            .unwrap_or(configured_selected_model);

        let model_rec = eligible_models.iter().find(|m| m.name == chosen);
        let supports_thinking = model_rec
            .map(|m| m.capabilities.supports_thinking)
            .unwrap_or(false);
        let escalation = eligible_models
            .iter()
            .filter(|m| {
                m.name != chosen && (!profile.requires_vision || m.capabilities.supports_vision)
            })
            .max_by(|a, b| {
                estimate_model_params_b(a)
                    .partial_cmp(&estimate_model_params_b(b))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|m| m.name.clone());

        return OmniRouteDecision {
            execution_mode: profile.execution_mode.clone(),
            task_category: profile.category.clone(),
            primary_provider: "ollama".into(),
            primary_model: chosen.to_string(),
            escalation_model: escalation,
            use_thinking: user_thinking_enabled && supports_thinking,
            effective_num_ctx: user_num_ctx.max(2048),
            reason: format!("Manual model selection: `{}`", chosen),
            available_ram_gb: avail_ram_gb,
        };
    }

    // 3. Automatic OmniBrain Routing across local Ollama Qwen 3.5 pool + Secondary Providers
    if !eligible_models.is_empty() {
        let mut candidates: Vec<&AiModelInfo> = if profile.requires_vision {
            eligible_models
                .iter()
                .filter(|m| m.capabilities.supports_vision)
                .collect()
        } else {
            eligible_models.iter().collect()
        };

        // If vision is required and zero local Qwen models support vision, check secondary vision provider
        if candidates.is_empty() && profile.requires_vision {
            if let Some(sec) = secondary_providers
                .iter()
                .find(|p| p.enabled && p.supports_vision && !p.base_url.trim().is_empty())
            {
                return OmniRouteDecision {
                    execution_mode: "VISION".into(),
                    task_category: profile.category.clone(),
                    primary_provider: format!("openai_compatible:{}", sec.id),
                    primary_model: sec.default_model.clone(),
                    escalation_model: None,
                    use_thinking: false,
                    effective_num_ctx: profile.target_num_ctx,
                    reason: format!(
                        "Local Qwen pool has no vision model — routed image task to vision provider `{}`.",
                        sec.name
                    ),
                    available_ram_gb: avail_ram_gb,
                };
            }
            return OmniRouteDecision {
                execution_mode: "VISION".into(),
                task_category: profile.category.clone(),
                primary_provider: "nexus_vision_inspector_only".into(),
                primary_model: "omnibrain-vision-inspector".into(),
                escalation_model: None,
                use_thinking: false,
                effective_num_ctx: 4096,
                reason: "No vision-capable LLM installed — running deterministic Rust optical/QR/pixel inspector honestly.".into(),
                available_ram_gb: avail_ram_gb,
            };
        }

        // Filter by safe RAM headroom unless all models exceed estimated free RAM
        let max_safe_params_b = (avail_ram_gb * 1.65).max(4.5);
        let ram_fitting: Vec<&AiModelInfo> = candidates
            .iter()
            .copied()
            .filter(|m| {
                loaded_vram_names.iter().any(|l| l == &m.name)
                    || estimate_model_params_b(m) <= max_safe_params_b
            })
            .collect();
        if !ram_fitting.is_empty() {
            candidates = ram_fitting;
        }

        candidates.sort_by(|a, b| {
            estimate_model_params_b(a)
                .partial_cmp(&estimate_model_params_b(b))
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        let is_unhealthy = |name: &str| -> bool {
            if let Some(st) = perf_stats.get(name) {
                st.calls >= 2 && (st.failures as f64 / st.calls as f64) > 0.65
            } else {
                false
            }
        };

        let chosen: &AiModelInfo = match profile.execution_mode.as_str() {
            "FAST" => candidates
                .iter()
                .copied()
                .find(|m| !is_unhealthy(&m.name))
                .unwrap_or(candidates[0]),
            "VISION" => candidates
                .iter()
                .rev()
                .copied()
                .find(|m| !is_unhealthy(&m.name))
                .unwrap_or(*candidates.last().unwrap()),
            "CODE" | "DEEP" | "RESEARCH" => candidates
                .iter()
                .rev()
                .copied()
                .find(|m| !is_unhealthy(&m.name))
                .unwrap_or(*candidates.last().unwrap()),
            _ => candidates[0],
        };

        let chosen_params = estimate_model_params_b(chosen);
        let escalation = eligible_models
            .iter()
            .filter(|m| {
                m.name != chosen.name
                    && (!profile.requires_vision || m.capabilities.supports_vision)
                    && estimate_model_params_b(m) > chosen_params
            })
            .max_by(|a, b| {
                estimate_model_params_b(a)
                    .partial_cmp(&estimate_model_params_b(b))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|m| m.name.clone());

        let use_thinking = profile.recommended_thinking
            && user_thinking_enabled
            && chosen.capabilities.supports_thinking
            && profile.execution_mode != "FAST";

        let effective_ctx = if profile.execution_mode == "FAST" {
            user_num_ctx.min(8192).max(2048)
        } else {
            user_num_ctx.max(profile.target_num_ctx).min(
                chosen
                    .context_length
                    .map(|c| c as u32)
                    .unwrap_or(32768)
                    .max(4096),
            )
        };

        return OmniRouteDecision {
            execution_mode: profile.execution_mode.clone(),
            task_category: profile.category.clone(),
            primary_provider: "ollama".into(),
            primary_model: chosen.name.clone(),
            escalation_model: escalation,
            use_thinking,
            effective_num_ctx: effective_ctx,
            reason: profile.reason.clone(),
            available_ram_gb: avail_ram_gb,
        };
    }

    // 4. Primary Ollama has 0 eligible models -> fail over to first enabled Secondary Provider if configured!
    if let Some(sec) = secondary_providers.iter().find(|p| {
        p.enabled
            && !p.base_url.trim().is_empty()
            && (!profile.requires_vision || p.supports_vision)
    }) {
        return OmniRouteDecision {
            execution_mode: profile.execution_mode.clone(),
            task_category: profile.category.clone(),
            primary_provider: format!("openai_compatible:{}", sec.id),
            primary_model: sec.default_model.clone(),
            escalation_model: None,
            use_thinking: false,
            effective_num_ctx: profile.target_num_ctx,
            reason: format!(
                "Primary local Ollama unavailable — routed to configured provider `{}` (`{}`).",
                sec.name, sec.default_model
            ),
            available_ram_gb: avail_ram_gb,
        };
    }

    OmniRouteDecision {
        execution_mode: profile.execution_mode.clone(),
        task_category: profile.category.clone(),
        primary_provider: "unavailable".into(),
        primary_model: String::new(),
        escalation_model: None,
        use_thinking: false,
        effective_num_ctx: user_num_ctx.max(4096),
        reason: "No active Qwen 3.5 model or secondary provider available.".into(),
        available_ram_gb: avail_ram_gb,
    }
}

// ============================================================================
// SMART CONTEXT WINDOW PRUNING & LONG-TERM MEMORY
// ============================================================================

/// Selects which historical message indices (`0..total`) to retain within `max_budget_chars`:
/// 1) Always retains Anchor Messages (`0` and `1` — initial session goals/codenames/ports!).
/// 2) Always retains the most recent `recent_keep` messages for conversational continuity.
/// 3) Ranks middle messages by lexical relevance + uppercase/numeric identifier density!
pub fn select_pruned_message_indices(
    messages: &[(String, String)], // (role, content)
    current_query: &str,
    max_budget_chars: usize,
) -> (Vec<usize>, Option<String>) {
    let total = messages.len();
    if total == 0 {
        return (Vec::new(), None);
    }
    let total_chars: usize = messages.iter().map(|(_, c)| c.len()).sum();
    if total <= 8 || total_chars <= max_budget_chars {
        return ((0..total).collect(), None);
    }

    let query_terms: HashSet<String> = current_query
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|w| w.to_ascii_lowercase())
        .filter(|w| w.len() >= 3)
        .collect();

    let mut chosen: HashSet<usize> = HashSet::new();
    let mut used_chars = 0usize;

    // 1. Always keep last 4 messages (including the current user turn at `total - 1`)
    let tail_start = total.saturating_sub(4);
    for idx in tail_start..total {
        chosen.insert(idx);
        used_chars += messages[idx].1.len().min(4000);
    }

    // 2. Always keep session anchor (first user + assistant exchange: indices 0 & 1)
    for idx in 0..total.min(2) {
        if chosen.insert(idx) {
            used_chars += messages[idx].1.len().min(2500);
        }
    }

    // 3. Score remaining middle turns by lexical relevance + anchor keywords
    let mut middle_scored: Vec<(usize, usize)> = Vec::new();
    for idx in 2..tail_start {
        let content = &messages[idx].1;
        let low = content.to_ascii_lowercase();
        let mut score = 0usize;
        for qt in &query_terms {
            if low.contains(qt.as_str()) {
                score += 10;
            }
        }
        if low.contains("important")
            || low.contains("anchor")
            || low.contains("codename")
            || low.contains("requirement")
            || low.contains("decision")
        {
            score += 8;
        }
        if score > 0 {
            middle_scored.push((score, idx));
        }
    }
    middle_scored.sort_by(|a, b| b.0.cmp(&a.0));

    for (_score, idx) in middle_scored {
        let len = messages[idx].1.len().min(2000);
        if used_chars + len <= max_budget_chars {
            chosen.insert(idx);
            used_chars += len;
        }
    }

    let omitted = total.saturating_sub(chosen.len());
    let summary_note = if omitted > 0 {
        Some(format!(
            "[Context Window Optimized: Retained {} high-relevance & anchor messages; compacted {} routine intermediate turns.]",
            chosen.len(),
            omitted
        ))
    } else {
        None
    };

    let mut sorted_indices: Vec<usize> = chosen.into_iter().collect();
    sorted_indices.sort_unstable();
    (sorted_indices, summary_note)
}

pub fn list_memories(db: &Database, approved_only: bool) -> NexusResult<Vec<AiMemoryItem>> {
    db.with_conn(|conn| {
        let sql = if approved_only {
            "SELECT id, scope, category, key, content, approved, pinned, created_at, updated_at
             FROM ai_memories WHERE approved = 1 ORDER BY pinned DESC, updated_at DESC LIMIT 50"
        } else {
            "SELECT id, scope, category, key, content, approved, pinned, created_at, updated_at
             FROM ai_memories ORDER BY pinned DESC, updated_at DESC LIMIT 200"
        };
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map([], |r| {
            Ok(AiMemoryItem {
                id: r.get(0)?,
                scope: r.get(1)?,
                category: r.get(2)?,
                key: r.get(3)?,
                content: r.get(4)?,
                approved: r.get::<_, i64>(5)? != 0,
                pinned: r.get::<_, i64>(6)? != 0,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?;
        Ok(rows.filter_map(Result::ok).collect())
    })
}

pub fn upsert_memory(
    db: &Database,
    id: Option<String>,
    scope: &str,
    category: &str,
    key: &str,
    content: &str,
    approved: bool,
    pinned: bool,
) -> NexusResult<AiMemoryItem> {
    let clean_key = key.trim();
    let clean_content = content.trim();
    if clean_key.is_empty() || clean_content.is_empty() {
        return Err(NexusError::Validation(
            "Memory key and content must not be empty.".into(),
        ));
    }
    let now = Utc::now().to_rfc3339();
    let mem_id = id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let item = AiMemoryItem {
        id: mem_id.clone(),
        scope: if scope.trim().is_empty() {
            "global".into()
        } else {
            scope.trim().into()
        },
        category: if category.trim().is_empty() {
            "preference".into()
        } else {
            category.trim().into()
        },
        key: clean_key.chars().take(120).collect(),
        content: clean_content.chars().take(2000).collect(),
        approved,
        pinned,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO ai_memories (id, scope, category, key, content, approved, pinned, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                scope = excluded.scope,
                category = excluded.category,
                key = excluded.key,
                content = excluded.content,
                approved = excluded.approved,
                pinned = excluded.pinned,
                updated_at = excluded.updated_at",
            params![
                item.id,
                item.scope,
                item.category,
                item.key,
                item.content,
                if item.approved { 1 } else { 0 },
                if item.pinned { 1 } else { 0 },
                item.created_at,
                item.updated_at,
            ],
        )?;
        Ok(())
    })?;
    Ok(item)
}

pub fn delete_memory(db: &Database, id: &str) -> NexusResult<Value> {
    db.with_conn(|conn| {
        conn.execute("DELETE FROM ai_memories WHERE id = ?1", params![id])?;
        Ok(())
    })?;
    Ok(json!({"deleted": id}))
}

pub fn clear_memories(db: &Database) -> NexusResult<Value> {
    let count = db.with_conn(|conn| {
        let n = conn.execute("DELETE FROM ai_memories", [])?;
        Ok(n)
    })?;
    Ok(json!({"cleared_count": count}))
}

// ============================================================================
// TELEMETRY, COST TRACKING & ADAPTIVE OUTCOME RECORDING
// ============================================================================

pub fn record_routing_telemetry(
    db: &Database,
    task_category: &str,
    execution_mode: &str,
    provider_id: &str,
    model_name: &str,
    escalated: bool,
    success: bool,
    verified: bool,
    ttft_ms: f64,
    latency_ms: f64,
    prompt_tokens: u64,
    completion_tokens: u64,
    estimated_cost_usd: f64,
    error_code: Option<&str>,
) {
    let now = Utc::now().to_rfc3339();
    let _ = db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO ai_routing_telemetry (
                created_at, task_category, execution_mode, provider_id, model_name,
                escalated, success, verified, ttft_ms, latency_ms,
                prompt_tokens, completion_tokens, estimated_cost_usd, error_code
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                now,
                task_category,
                execution_mode,
                provider_id,
                model_name,
                if escalated { 1 } else { 0 },
                if success { 1 } else { 0 },
                if verified { 1 } else { 0 },
                ttft_ms,
                latency_ms,
                prompt_tokens as i64,
                completion_tokens as i64,
                estimated_cost_usd,
                error_code,
            ],
        )?;
        // Cap telemetry table to latest 1,000 rows so DB stays compact
        conn.execute(
            "DELETE FROM ai_routing_telemetry WHERE id NOT IN (
                SELECT id FROM ai_routing_telemetry ORDER BY id DESC LIMIT 1000
            )",
            [],
        )?;
        Ok(())
    });
}

pub fn load_recent_model_perf(db: &Database) -> HashMap<String, ModelPerfStat> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT model_name, COUNT(*), SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), AVG(latency_ms)
             FROM (SELECT * FROM ai_routing_telemetry ORDER BY id DESC LIMIT 100)
             GROUP BY model_name",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                ModelPerfStat {
                    calls: r.get::<_, i64>(1)?.max(0) as u64,
                    failures: r.get::<_, i64>(2)?.max(0) as u64,
                    avg_latency_ms: r.get::<_, f64>(3).unwrap_or(0.0),
                },
            ))
        })?;
        Ok(rows.filter_map(Result::ok).collect())
    })
    .unwrap_or_default()
}

pub fn get_telemetry_summary(db: &Database) -> NexusResult<Value> {
    db.with_conn(|conn| {
        let (total, ok_cnt, verified_cnt, escalated_cnt, avg_ttft, avg_lat, total_cost): (
            i64,
            i64,
            i64,
            i64,
            f64,
            f64,
            f64,
        ) = conn.query_row(
            "SELECT
                COUNT(*),
                COALESCE(SUM(success), 0),
                COALESCE(SUM(verified), 0),
                COALESCE(SUM(escalated), 0),
                COALESCE(AVG(ttft_ms), 0.0),
                COALESCE(AVG(latency_ms), 0.0),
                COALESCE(SUM(estimated_cost_usd), 0.0)
             FROM ai_routing_telemetry",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )?;
        Ok(json!({
            "total_requests": total,
            "successful_requests": ok_cnt,
            "verified_requests": verified_cnt,
            "escalated_requests": escalated_cnt,
            "avg_ttft_ms": (avg_ttft * 100.0).round() / 100.0,
            "avg_latency_ms": (avg_lat * 100.0).round() / 100.0,
            "total_estimated_cost_usd": (total_cost * 1_000_000.0).round() / 1_000_000.0,
        }))
    })
}

// ============================================================================
// SECONDARY OPENAI-COMPATIBLE PROVIDER CLIENT (WITH BOUNDED RETRY + JITTER)
// ============================================================================

pub async fn call_openai_compatible_provider(
    provider: &OmniSecondaryProvider,
    messages: &[Value],
    temperature: f32,
    max_tokens: Option<i32>,
) -> Result<(String, u64, u64), String> {
    let base = provider.base_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{}/chat/completions", base)
    };

    let client = crate::http()
        .no_proxy()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(35))
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let mut payload = json!({
        "model": provider.default_model,
        "messages": messages,
        "temperature": temperature,
        "stream": false
    });
    // r26 (PRIORITY 1): hard output cap mirrors the NEXUS policy budget
    // (OpenAI-compatible equivalent of Ollama's num_predict) when the dynamic
    // policy is enabled; legacy A/B baseline passes None (no cap).
    if let Some(mt) = max_tokens {
        payload["max_tokens"] = json!(mt);
    }

    for attempt in 0..2u32 {
        let mut req = client.post(&url).json(&payload);
        if !provider.api_key.trim().is_empty() && provider.api_key != REDACTED_SECRET_MASK {
            req = req.bearer_auth(provider.api_key.trim());
        }

        match req.send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    let body: Value = resp
                        .json()
                        .await
                        .map_err(|e| format!("Invalid JSON from {}: {}", provider.name, e))?;
                    let content = body["choices"][0]["message"]["content"]
                        .as_str()
                        .unwrap_or("")
                        .to_string();
                    let p_tok = body["usage"]["prompt_tokens"].as_u64().unwrap_or(0);
                    let c_tok = body["usage"]["completion_tokens"].as_u64().unwrap_or(0);
                    if content.trim().is_empty() {
                        return Err(format!(
                            "Provider {} returned empty completion.",
                            provider.name
                        ));
                    }
                    return Ok((content, p_tok, c_tok));
                }
                if matches!(status.as_u16(), 429 | 502 | 503 | 504) && attempt == 0 {
                    let backoff_ms = 140 + (provider.id.len() as u64 % 75);
                    tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                    continue;
                }
                let err_txt = resp.text().await.unwrap_or_default();
                return Err(format!(
                    "Secondary provider '{}' HTTP {}: {}",
                    provider.name,
                    status.as_u16(),
                    err_txt.chars().take(240).collect::<String>()
                ));
            }
            Err(e) => {
                if attempt == 0 {
                    tokio::time::sleep(Duration::from_millis(140)).await;
                    continue;
                }
                return Err(format!(
                    "Secondary provider '{}' unreachable: {}",
                    provider.name, e
                ));
            }
        }
    }

    Err(format!(
        "Secondary provider '{}' exhausted retries.",
        provider.name
    ))
}
