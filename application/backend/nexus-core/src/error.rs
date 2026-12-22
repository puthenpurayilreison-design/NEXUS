//! The one error type of the engine, and how it is sent to the page.

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum NexusError {
    #[error("Database error: {0}")]
    Database(String),

    #[error("Vault is locked. Unlock your Private Vault to continue.")]
    VaultLocked,

    #[error("Vault is not initialized yet.")]
    VaultNotInitialized,

    #[error("Vault is already initialized.")]
    VaultAlreadyInitialized,

    #[error("Authentication failed: invalid master password or recovery key.")]
    InvalidCredentials,

    #[error("Authentication error: {0}")]
    Auth(String),

    #[error("Cryptographic operation failed: {0}")]
    Crypto(String),

    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Network error: {0}")]
    Network(String),

    #[error("Media restriction: {0}")]
    MediaRestricted(String),

    #[error("Conversion error: {0}")]
    Conversion(String),

    #[error("File system error: {0}")]
    Io(String),

    #[error("Operation cancelled by user.")]
    Cancelled,

    #[error("Resource not found: {0}")]
    NotFound(String),

    #[error("Internal error: {0}")]
    Internal(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiErrorPayload {
    pub code: String,
    pub message: String,
}

/// Runs a job so that a mistake inside it ends as a failed job with a reason, instead of a row
/// that says "working" for ever.
pub async fn guarded<T>(
    job: impl std::future::Future<Output = NexusResult<T>>,
) -> NexusResult<T> {
    futures_util::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(job))
        .await
        .unwrap_or_else(|_| {
            Err(NexusError::Internal(
                "This stopped because of a mistake inside NEXUS. Try again.".into(),
            ))
        })
}

impl NexusError {
    pub fn code(&self) -> &'static str {
        match self {
            NexusError::Database(_) => "DATABASE_ERROR",
            NexusError::VaultLocked => "VAULT_LOCKED",
            NexusError::VaultNotInitialized => "VAULT_NOT_INITIALIZED",
            NexusError::VaultAlreadyInitialized => "VAULT_ALREADY_INITIALIZED",
            NexusError::InvalidCredentials => "INVALID_CREDENTIALS",
            NexusError::Auth(_) => "AUTH_ERROR",
            NexusError::Crypto(_) => "CRYPTO_ERROR",
            NexusError::Validation(_) => "VALIDATION_ERROR",
            NexusError::Network(_) => "NETWORK_ERROR",
            NexusError::MediaRestricted(_) => "MEDIA_RESTRICTED",
            NexusError::Conversion(_) => "CONVERSION_ERROR",
            NexusError::Io(_) => "IO_ERROR",
            NexusError::Cancelled => "CANCELLED",
            NexusError::NotFound(_) => "NOT_FOUND",
            NexusError::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn to_payload(&self) -> ApiErrorPayload {
        ApiErrorPayload {
            code: self.code().to_string(),
            message: self.said(),
        }
    }

    /// The words for the window. "Validation error: " and the like belong in
    /// the log; the kind of the error travels in `code`.
    pub fn said(&self) -> String {
        match self {
            NexusError::InvalidCredentials => "The password or the recovery key is wrong.".into(),
            NexusError::VaultLocked => "The vault is locked. Open it first.".into(),
            NexusError::Validation(m)
            | NexusError::Auth(m)
            | NexusError::Network(m)
            | NexusError::MediaRestricted(m)
            | NexusError::Conversion(m) => m.clone(),
            // Some name only the thing that is missing.
            NexusError::NotFound(m) if m.ends_with('.') => m.clone(),
            NexusError::NotFound(m) => format!("Not found: {m}"),
            other => other.to_string(),
        }
    }
}

impl From<rusqlite::Error> for NexusError {
    fn from(err: rusqlite::Error) -> Self {
        NexusError::Database(err.to_string())
    }
}

impl From<std::io::Error> for NexusError {
    fn from(err: std::io::Error) -> Self {
        NexusError::Io(err.to_string())
    }
}

impl From<reqwest::Error> for NexusError {
    fn from(err: reqwest::Error) -> Self {
        // Since reqwest 0.12 the message of an error leaves out its cause ("error following
        // redirect" without the reason): the whole chain is said, each part once.
        let mut text = err.to_string();
        let mut cause = std::error::Error::source(&err);
        while let Some(c) = cause {
            let part = c.to_string();
            if !part.is_empty() && !text.contains(&part) {
                text.push_str(": ");
                text.push_str(&part);
            }
            cause = c.source();
        }
        NexusError::Network(text)
    }
}

impl From<serde_json::Error> for NexusError {
    fn from(err: serde_json::Error) -> Self {
        NexusError::Internal(format!("Serialization error: {}", err))
    }
}

pub type NexusResult<T> = Result<T, NexusError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_mistake_in_a_job_becomes_an_error() {
        let r: NexusResult<()> = guarded(async {
            let word = String::from("è");
            let _ = &word[..1];
            Ok(())
        })
        .await;
        assert!(matches!(r, Err(NexusError::Internal(_))));
        assert_eq!(guarded(async { Ok(7) }).await.unwrap(), 7);
    }
}
