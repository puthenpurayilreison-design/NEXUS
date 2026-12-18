//! Senior review: after a technical answer, the same local model reads its draft again
//! as a senior reviewer, against the verified tool results. A correction replaces the
//! draft only if it keeps every verified number; a review that runs out of time leaves
//! the draft as it is, marked "not reviewed". It never blocks the answer.

use crate::omnibrain_tools::OmniToolOutput;
use serde_json::{json, Value};
use std::time::Duration;

pub(crate) enum Review {
    Passed,
    Corrected { answer: String, issues: Vec<String> },
    NotReviewed,
}

impl Review {
    pub fn label(&self) -> &'static str {
        match self {
            Review::Passed => "passed",
            Review::Corrected { .. } => "corrected",
            Review::NotReviewed => "not reviewed",
        }
    }
}

pub(crate) fn instructions(field: &str) -> String {
    format!(
        "You are a senior reviewer. {}\n\
         Check the DRAFT answer to the QUESTION against the VERIFIED TOOL RESULTS (exact, already checked) and sound science: \
         right formula, units at every step, order of magnitude, stated assumptions, no invented values, standards, CVEs or sources, \
         and an honest \"I don't know\" where a fact is missing. Do not rewrite style; only fix real errors.\n\
         Reply with JSON only: {{\"verdict\":\"ok\"}} when it is correct, or \
         {{\"verdict\":\"fix\",\"issues\":[\"short description\"],\"answer\":\"the full corrected answer, same language and layout\"}}.",
        super::expert_style(field)
    )
}

/// The numbers from the verified results that a corrected answer must still contain.
fn verified_numbers(tools: &[OmniToolOutput]) -> Vec<String> {
    tools
        .iter()
        .filter(|t| t.ok && t.verified)
        .flat_map(|t| {
            super::numbers(&t.summary.to_lowercase())
                .into_iter()
                .take(2)
        })
        .map(|n| super::fmt(n, 3))
        .collect()
}

pub(crate) fn accept(draft: &str, reply: &Value, tools: &[OmniToolOutput]) -> Review {
    match reply["verdict"].as_str() {
        Some("ok") => Review::Passed,
        Some("fix") => {
            let Some(answer) = reply["answer"]
                .as_str()
                .map(str::trim)
                .filter(|a| a.len() >= draft.len() / 5 && a.len() > 20)
            else {
                return Review::NotReviewed;
            };
            let keeps = verified_numbers(tools)
                .iter()
                .all(|n| crate::omnibrain_verifier::says_number(answer, n));
            if !keeps {
                return Review::NotReviewed;
            }
            let issues = reply["issues"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|i| i.as_str().map(String::from))
                        .take(5)
                        .collect()
                })
                .unwrap_or_default();
            Review::Corrected {
                answer: answer.to_string(),
                issues,
            }
        }
        _ => Review::NotReviewed,
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn review(
    client: &reqwest::Client,
    endpoint: &str,
    model: &str,
    think_supported: bool,
    field: &str,
    question: &str,
    draft: &str,
    tools: &[OmniToolOutput],
    limit: Duration,
) -> Review {
    let facts: Vec<String> = tools
        .iter()
        .filter(|t| t.ok)
        .map(|t| format!("- {}: {}", t.title, t.summary))
        .collect();
    let user = format!(
        "QUESTION:\n{question}\n\nVERIFIED TOOL RESULTS:\n{}\n\nDRAFT:\n{draft}",
        if facts.is_empty() {
            "(none)".to_string()
        } else {
            facts.join("\n")
        }
    );
    let mut body = json!({
        "model": model,
        "stream": false,
        "format": "json",
        "messages": [
            {"role": "system", "content": instructions(field)},
            {"role": "user", "content": user}
        ],
        "options": {"temperature": 0.1, "num_predict": (draft.len() / 2).clamp(400, 3000)}
    });
    if think_supported {
        body["think"] = json!(false);
    }
    let call = async {
        let r = client
            .post(format!("{endpoint}/api/chat"))
            .json(&body)
            .send()
            .await
            .ok()?;
        if !r.status().is_success() {
            return None;
        }
        let v: Value = r.json().await.ok()?;
        let text = v["message"]["content"].as_str()?;
        serde_json::from_str::<Value>(text.trim()).ok()
    };
    match tokio::time::timeout(limit, call).await {
        Ok(Some(reply)) => accept(draft, &reply, tools),
        _ => Review::NotReviewed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tool(summary: &str) -> OmniToolOutput {
        OmniToolOutput {
            tool: "t".into(),
            title: "T".into(),
            ok: true,
            verified: true,
            duration_ms: 0.0,
            summary: summary.into(),
            markdown_block: String::new(),
            structured: json!({}),
        }
    }

    #[test]
    fn a_correction_must_keep_the_verified_numbers() {
        let tools = [tool("V = 20 V, I = 2 A")];
        let draft = "The voltage is 25 V because V = R·I with R = 10 Ω and I = 2 A.";
        let good = json!({"verdict": "fix", "issues": ["wrong product"], "answer": "The voltage is 20 V: V = R·I = 10 Ω · 2 A."});
        let bad = json!({"verdict": "fix", "answer": "The voltage is 30 V: V = R·I."});
        assert!(matches!(
            accept(draft, &good, &tools),
            Review::Corrected { .. }
        ));
        assert!(matches!(accept(draft, &bad, &tools), Review::NotReviewed));
        assert!(matches!(
            accept(draft, &json!({"verdict": "ok"}), &tools),
            Review::Passed
        ));
        assert!(matches!(
            accept(draft, &json!({"verdict": "fix", "answer": "ok"}), &tools),
            Review::NotReviewed
        ));
        assert!(matches!(
            accept(draft, &json!("nonsense"), &tools),
            Review::NotReviewed
        ));
    }

    #[tokio::test]
    async fn a_slow_or_missing_model_never_blocks() {
        let client = reqwest::Client::new();
        let started = std::time::Instant::now();
        let r = review(
            &client,
            "http://127.0.0.1:9",
            "m",
            false,
            "physics",
            "q",
            "draft",
            &[],
            Duration::from_millis(300),
        )
        .await;
        assert!(matches!(r, Review::NotReviewed));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test]
    async fn a_fake_model_corrects_a_wrong_draft() {
        use axum::{routing::post, Json, Router};
        let app = Router::new().route(
            "/api/chat",
            post(|Json(_b): Json<Value>| async move {
                Json(json!({"message": {"content": "{\"verdict\":\"fix\",\"issues\":[\"V = R·I\"],\"answer\":\"La tensione è 20 V: V = R·I = 10 Ω · 2 A.\"}"}}))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.ok() });
        let client = reqwest::Client::new();
        let r = review(
            &client,
            &format!("http://{addr}"),
            "m",
            true,
            "electrical",
            "Tensione con 2 A e 10 ohm",
            "La tensione è 25 V.",
            &[tool("V = 20 V")],
            Duration::from_secs(5),
        )
        .await;
        match r {
            Review::Corrected { answer, issues } => {
                assert!(answer.contains("20 V"));
                assert_eq!(issues, vec!["V = R·I"]);
            }
            _ => panic!("expected a correction"),
        }
    }
}
