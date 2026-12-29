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
pub async fn guarded<T>(job: impl std::future::Future<Output = NexusResult<T>>) -> NexusResult<T> {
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
            NexusError::Database(m) => plain_database(m),
            NexusError::Io(m) => m.clone(),
            // What was written for a person is a sentence. The rest are names for who repairs NEXUS: the same can be done for all.
            NexusError::Internal(m) | NexusError::Crypto(m) if m.ends_with('.') => m.clone(),
            NexusError::Internal(m) => format!("Something went wrong inside NEXUS. Try again. ({m})"),
            NexusError::Crypto(_) => "What is kept here is damaged and cannot be opened. A copy from before can bring it back: Settings, Copies.".into(),
            NexusError::VaultNotInitialized => "There is no vault yet.".into(),
            NexusError::VaultAlreadyInitialized => "There is a vault already.".into(),
            NexusError::Cancelled => "Stopped.".into(),
        }
    }
}

/// SQLite speaks to programmers.
fn plain_database(m: &str) -> String {
    let said = if m.contains("malformed") || m.contains("not a database") {
        "The file where NEXUS keeps its lists is damaged. Close NEXUS and open it again: it repairs itself."
    } else if m.contains("disk is full") {
        "The disk is full. Free some space, then try again."
    } else if m.contains("is locked") || m.contains("is busy") {
        "NEXUS is still writing its lists. Try again in a moment."
    } else if m.contains("readonly") || m.contains("unable to open") {
        "NEXUS cannot write in its own folder. Check that the disk is not write-protected."
    } else if m.contains("returned no rows") {
        "This is not in the list any more."
    } else {
        return format!("Database error: {m}");
    };
    said.into()
}

/// What went wrong with a file, without "(os error 32)". The codes are those of Windows when the
/// kind alone does not say enough.
fn plain_io(err: &std::io::Error) -> String {
    use std::io::ErrorKind as K;
    if cfg!(windows) && matches!(err.raw_os_error(), Some(32 | 33)) {
        return "This file is open in another program. Close it there, then try again.".into();
    }
    match err.kind() {
        // An error that NEXUS wrote itself already has its words.
        _ if err.get_ref().is_some() => err.to_string(),
        K::NotFound => "The file or the folder is not there any more.".into(),
        K::PermissionDenied => {
            "The computer does not let NEXUS open or change this file. Check who may use it.".into()
        }
        K::StorageFull | K::QuotaExceeded => {
            "The disk is full. Free some space, then try again.".into()
        }
        K::ReadOnlyFilesystem => "This disk can only be read, not written.".into(),
        K::IsADirectory => "This is a folder, not a file.".into(),
        K::NotADirectory => "A part of this path is a file, not a folder.".into(),
        K::FileTooLarge => "The file is too large for this disk.".into(),
        K::InvalidFilename => {
            "This name is too long or has a character that is not allowed.".into()
        }
        K::DirectoryNotEmpty => "The folder is not empty.".into(),
        K::AlreadyExists => "There is already something with this name.".into(),
        _ => {
            let text = err.to_string();
            let text = text
                .split(" (os error")
                .next()
                .unwrap_or(&text)
                .trim_end_matches('.');
            format!("{text}.")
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
        NexusError::Io(plain_io(&err))
    }
}

/// The message of a network error with its causes, each part once: since reqwest 0.12 it leaves
/// them out. Without the address: it may carry a key or the password of a playlist.
pub fn whole(err: &reqwest::Error) -> String {
    let address = err.url().map(|u| format!(" for url ({u})"));
    let clean = |t: String| match &address {
        Some(a) => t.replace(a.as_str(), ""),
        None => t,
    };
    let mut text = clean(err.to_string());
    let mut cause = std::error::Error::source(err);
    while let Some(c) = cause {
        let part = clean(c.to_string());
        if !part.is_empty() && !text.contains(&part) {
            text.push_str(": ");
            text.push_str(&part);
        }
        cause = c.source();
    }
    text
}

/// The line was cut in the middle of the answer: reqwest calls this too an answer that it cannot decode.
fn cut_off(all: &str) -> bool {
    ["connection reset", "connection closed", "connection abort", "forcibly closed", "broken pipe", "end of file", "unexpected eof", "incomplete message", "network is"].iter().any(|w| all.contains(w))
}

/// Why a server did not answer, to put after "… failed: ".
pub fn net(err: &reqwest::Error) -> String {
    let all = whole(err).to_lowercase();
    if err.is_timeout() {
        "it took too long to answer".into()
    } else if let Some(code) = err.status() {
        format!("it answered HTTP {}", code.as_u16())
    } else if all.contains("certificate") {
        "its certificate cannot be trusted".into()
    } else if err.is_connect() {
        if all.contains("dns") || all.contains("lookup") || all.contains("resolve") {
            "its address cannot be looked up. Check the connection".into()
        } else if all.contains("refused") {
            "it refused the connection".into()
        } else {
            "there is no connection to it".into()
        }
    } else if err.is_decode() && !cut_off(&all) {
        "its answer cannot be read".into()
    } else if err.is_redirect() {
        "it sends somewhere else that NEXUS does not follow".into()
    } else {
        "the connection broke".into()
    }
}

impl From<reqwest::Error> for NexusError {
    /// A sentence of its own, with the name of the site and never the whole address.
    fn from(err: reqwest::Error) -> Self {
        let site = err
            .url()
            .and_then(|u| u.host_str())
            .unwrap_or("the site")
            .to_string();
        let all = whole(&err).to_lowercase();
        NexusError::Network(if err.is_timeout() {
            format!("No answer from {site}: it took too long.")
        } else if let Some(code) = err.status() {
            format!("{site} answered HTTP {}.", code.as_u16())
        } else if err.is_redirect() || err.is_builder() {
            whole(&err)
        } else if all.contains("certificate") {
            format!("No connection to {site}: its certificate cannot be trusted.")
        } else if err.is_connect() {
            let why = if all.contains("dns") || all.contains("lookup") || all.contains("resolve") {
                ": its address cannot be looked up. Check the connection."
            } else if all.contains("refused") {
                ": it refused."
            } else {
                "."
            };
            format!("No connection to {site}{why}")
        } else if err.is_decode() && !cut_off(&all) {
            format!("{site} sent an answer that cannot be read.")
        } else {
            format!("The connection with {site} broke.")
        })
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

    /// The address of a playlist holds the name and the password of its owner.
    #[tokio::test]
    async fn a_network_error_never_says_the_address() {
        let e = crate::http()
            .no_proxy()
            .build()
            .unwrap()
            .get("http://127.0.0.1:1/get.php?username=me&password=s3cret")
            .send()
            .await
            .unwrap_err();
        assert_eq!(net(&e), "it refused the connection");
        assert!(
            whole(&e).to_lowercase().contains("refused"),
            "{}",
            whole(&e)
        );
        for said in [whole(&e), net(&e), NexusError::from(e).to_string()] {
            assert!(
                !said.contains("s3cret") && !said.contains("get.php"),
                "{said}"
            );
        }
    }

    #[test]
    fn errors_of_the_system_are_said_in_plain_words() {
        let dir = tempfile::tempdir().unwrap();
        let of = |e: std::io::Error| NexusError::from(e).said();
        let gone = of(std::fs::read(dir.path().join("no")).unwrap_err());
        assert_eq!(gone, "The file or the folder is not there any more.");
        let full = of(std::io::Error::from(std::io::ErrorKind::StorageFull));
        assert!(full.starts_with("The disk is full"));
        // The words of NEXUS stay as they are.
        assert_eq!(
            of(std::io::Error::other("The archive is locked.")),
            "The archive is locked."
        );
        for said in [
            gone,
            full,
            of(std::fs::read(dir.path()).unwrap_err()),
            NexusError::from(rusqlite::Error::QueryReturnedNoRows).said(),
            NexusError::Database("database or disk is full".into()).said(),
            NexusError::Database("database disk image is malformed".into()).said(),
            NexusError::Crypto("Corrupted wrapped DEK".into()).said(),
            NexusError::Internal("The file was not read.".into()).said(),
            NexusError::VaultNotInitialized.said(),
            NexusError::Cancelled.said(),
        ] {
            assert!(
                !["os error", "Database error", "Internal error", "Cryptographic", "DEK"].iter().any(|w| said.contains(w)),
                "{said}"
            );
            assert!(said.ends_with('.'), "{said}");
        }
        // The name of what broke stays, small, for who repairs it.
        assert_eq!(NexusError::Internal("Serialization error: x".into()).said(), "Something went wrong inside NEXUS. Try again. (Serialization error: x)");
    }
}
