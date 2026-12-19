//! Logs of the engine, with passwords, keys and recovery keys removed before writing.

use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

const MAX_LOG_ENTRIES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogEntry {
    pub timestamp: String,
    pub level: String,
    pub module: String,
    pub message: String,
}

#[derive(Clone)]
pub struct StructuredLogger {
    entries: Arc<Mutex<VecDeque<LogEntry>>>,
    redaction_regex: Arc<Regex>,
    recovery_regex: Arc<Regex>,
    provider_regex: Arc<Regex>,
}

impl Default for StructuredLogger {
    fn default() -> Self {
        Self::new()
    }
}

impl StructuredLogger {
    pub fn new() -> Self {
        let pattern = r#"(?i)(master_password|password|passphrase|recovery_key|secret|token|authorization|NEXUS-[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3,})\s*([:=]?\s*[^\s,;'"\}]+)"#;
        let redaction_regex = Regex::new(pattern).expect("valid redaction regex");
        let recovery_regex =
            Regex::new(r"NEXUS-[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3,}").expect("valid recovery regex");
        Self {
            entries: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_LOG_ENTRIES))),
            redaction_regex: Arc::new(redaction_regex),
            recovery_regex: Arc::new(recovery_regex),
            provider_regex: Arc::new(Regex::new(r#"(?i)(?:\b(?:bearer|basic)\s+[a-z0-9._~+/=|-]+|(?:addy|pixeldrain)_api_key[\s"':=]+[^\s,;'"}]+)"#).expect("provider credentials")),
        }
    }

    pub fn redact(&self, raw: &str) -> String {
        let safe = self.provider_regex.replace_all(raw, "[REDACTED]");
        let step1 = self.redaction_regex.replace_all(&safe, "$1=[REDACTED]");
        self.recovery_regex
            .replace_all(&step1, "[REDACTED-RECOVERY-KEY]")
            .into_owned()
    }

    pub fn log(&self, level: &str, module: &str, message: &str) {
        let safe_msg = self.redact(message);
        let entry = LogEntry {
            timestamp: Utc::now().to_rfc3339(),
            level: level.to_uppercase(),
            module: module.to_string(),
            message: safe_msg,
        };
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry);
        }
    }

    pub fn info(&self, module: &str, message: &str) {
        self.log("INFO", module, message);
    }

    pub fn warn(&self, module: &str, message: &str) {
        self.log("WARN", module, message);
    }

    pub fn error(&self, module: &str, message: &str) {
        self.log("ERROR", module, message);
    }

    pub fn recent(&self, limit: usize) -> Vec<LogEntry> {
        if let Ok(guard) = self.entries.lock() {
            guard.iter().rev().take(limit).cloned().collect()
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_provider_keys_and_auth_headers() {
        let l = StructuredLogger::new();
        for text in [
            r#"{"addy_api_key":"abc123"}"#,
            "pixeldrain_api_key=abc123",
            "Authorization: Bearer abc123",
            "Authorization: Basic abc123",
        ] {
            assert!(!l.redact(text).contains("abc123"));
        }
    }

    #[test]
    fn redacts_passwords_and_recovery_keys() {
        let logger = StructuredLogger::new();
        logger.info(
            "vault",
            "Attempt with master_password=SuperSecret123! and NEXUS-ABCD-1234-EFGH-5678-IJKL-9012",
        );
        let logs = logger.recent(10);
        assert_eq!(logs.len(), 1);
        assert!(!logs[0].message.contains("SuperSecret123!"));
        assert!(!logs[0].message.contains("ABCD-1234"));
        assert!(logs[0].message.contains("[REDACTED]"));
    }
}
