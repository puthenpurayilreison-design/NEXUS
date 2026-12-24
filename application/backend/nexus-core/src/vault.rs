//! Private Vault: key from the password with Argon2id, each entry sealed with
//! XChaCha20-Poly1305, recovery key, automatic lock, copies and import.

pub mod codes;
pub mod documents;
pub mod leaks;

use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use chacha20poly1305::{
    Key, XChaCha20Poly1305, XNonce,
    aead::{Aead, KeyInit, Payload},
};
use chrono::Utc;
use rand::{
    Rng,
    seq::{IndexedRandom, SliceRandom},
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

pub const DEFAULT_CATEGORIES: &[&str] = &[
    "Passwords",
    "Email Accounts",
    "Website Logins",
    "Usernames",
    "Personal Notes",
    "Private Information",
    "Important Details",
];

// OWASP-aligned Argon2id parameters: 64 MiB memory, 3 iterations, 4 lanes, 32-byte output
const ARGON2_M_COST_KIB: u32 = 65_536;
const ARGON2_T_COST: u32 = 3;
const ARGON2_P_COST: u32 = 4;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultStatus {
    pub initialized: bool,
    pub unlocked: bool,
    pub item_count: usize,
    /// Entries that could not be opened the last time the list was read.
    #[serde(default)]
    pub damaged_count: usize,
    pub auto_lock_minutes: u64,
    pub idle_seconds: Option<u64>,
    pub categories: Vec<String>,
    pub folders: Vec<String>,
    /// NEX-6: which authentication method guards this vault
    /// ("password" | "email_password" | "pin_password" | "access_key").
    pub auth_method: String,
    /// NEX-6: profile email for the Email+Password method (identity label,
    /// never part of key material).
    pub profile_email: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VaultSecretPayload {
    pub title: String,
    pub username: String,
    pub email: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub custom_fields: HashMap<String, String>,
    /// NEX-6 corrected design: credential kind SAVED INSIDE the vault (the vault
    /// itself always unlocks with the master password only). Values: "" generic,
    /// "email_password", "code_password", "access_key". Lives inside the
    /// encrypted payload; legacy items deserialize as "" via serde default.
    #[serde(default)]
    pub credential_type: String,
    /// The 2FA key, as a link. A page that says nothing about it (`None`) leaves it as it is; empty text takes it away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub otp: Option<String>,
    /// Written by the engine alone: when the password was last changed, the ones before it, and what the list of known leaks said about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password_at: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub before: Vec<Earlier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leaked: Option<Leak>,
}

/// A password that was used until `until`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Earlier {
    pub password: String,
    pub until: String,
}
/// How often a password is in the list of known leaks; `times` 0 was looked for and not found.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Leak {
    pub times: u64,
    pub at: String,
}
const KEPT_BEFORE: usize = 8;

/// Where an entry comes from decides what is known about the age of its password.
enum Comes {
    Here,
    /// The file of a browser: only what is written in it.
    AFile,
    /// A copy of the vault, with its own dates.
    ACopy(String, String),
}

fn invalid(m: impl Into<String>) -> NexusError {
    NexusError::Validation(m.into())
}

impl Zeroize for VaultSecretPayload {
    fn zeroize(&mut self) {
        self.title.zeroize();
        self.username.zeroize();
        self.email.zeroize();
        self.password.zeroize();
        self.url.zeroize();
        self.notes.zeroize();
        self.credential_type.zeroize();
        self.otp.zeroize();
        self.before.iter_mut().for_each(|b| b.password.zeroize());
        self.before.clear();
        for v in self.custom_fields.values_mut() {
            v.zeroize();
        }
        self.custom_fields.clear();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultItem {
    pub id: String,
    pub category: String,
    pub folder: String,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub data: VaultSecretPayload,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultItemInput {
    pub id: Option<String>,
    pub category: String,
    pub folder: String,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub data: VaultSecretPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultInitResponse {
    pub recovery_key: String,
    pub status: VaultStatus,
    /// NEX-6: generated access key (Key/Code method) shown to the user exactly
    /// once. None for all other methods and for legacy responses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultAuthChangeResponse {
    pub status: VaultStatus,
    /// NEX-6: newly generated access key when migrating to the Key/Code method
    /// without supplying one. Shown to the user exactly once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_key: Option<String>,
}

/// NEX-6: the Vault authentication method guarding the vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultAuthMethod {
    /// Legacy/default: master password only.
    Password,
    /// Email + password: master-password wrapper plus a stored identity label.
    EmailPassword,
    /// PIN + password: single wrapper whose KEK requires BOTH factors.
    PinPassword,
    /// Access key only: high-entropy key derives the wrapper KEK.
    AccessKey,
}

impl VaultAuthMethod {
    pub fn as_str(&self) -> &'static str {
        match self {
            VaultAuthMethod::Password => "password",
            VaultAuthMethod::EmailPassword => "email_password",
            VaultAuthMethod::PinPassword => "pin_password",
            VaultAuthMethod::AccessKey => "access_key",
        }
    }

    fn parse(s: &str) -> NexusResult<Self> {
        match s {
            "password" => Ok(VaultAuthMethod::Password),
            "email_password" => Ok(VaultAuthMethod::EmailPassword),
            "pin_password" => Ok(VaultAuthMethod::PinPassword),
            "access_key" => Ok(VaultAuthMethod::AccessKey),
            other => Err(NexusError::Validation(format!(
                "Unknown Vault authentication method '{}'.",
                other
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasswordGenOptions {
    pub length: usize,
    pub uppercase: bool,
    pub lowercase: bool,
    pub digits: bool,
    pub symbols: bool,
    pub exclude_ambiguous: bool,
    /// Instead of letters: so many words, easy to remember and to type on a phone.
    #[serde(default)]
    pub words: usize,
    /// "it" or anything else for English.
    #[serde(default)]
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneratedPassword {
    pub password: String,
    pub entropy_bits: f64,
    pub strength: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct EncryptedBackupEnvelope {
    magic: String,
    version: u32,
    argon2_m_cost: u32,
    argon2_t_cost: u32,
    argon2_p_cost: u32,
    salt_b64: String,
    nonce_b64: String,
    ciphertext_b64: String,
    exported_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct BackupPlaintextBundle {
    custom_categories: Vec<String>,
    items: Vec<VaultItem>,
    /// Not there in copies made before 1.0.0.70.
    #[serde(default)]
    documents: Vec<documents::DocumentCopy>,
}

struct UnlockedSession {
    dek: Zeroizing<[u8; 32]>,
    last_activity: Instant,
}

// r20: brute-force throttle ladder bounds (see throttle helpers in impl).
const THROTTLE_BASE_DELAY_FAILURES: u32 = 3;
const THROTTLE_MAX_PENALTY_SECS: u64 = 60;

#[derive(Clone)]
pub struct VaultManager {
    db: Database,
    logger: StructuredLogger,
    session: Arc<Mutex<Option<UnlockedSession>>>,
    auto_lock_minutes: Arc<Mutex<u64>>,
    argon2_m_cost: u32,
    damaged: Arc<std::sync::atomic::AtomicUsize>,
    leaks: Arc<Mutex<leaks::Look>>,
}

impl VaultManager {
    pub fn new(db: Database, logger: StructuredLogger, auto_lock_minutes: u64) -> Self {
        Self {
            db,
            logger,
            session: Arc::new(Mutex::new(None)),
            auto_lock_minutes: Arc::new(Mutex::new(auto_lock_minutes.max(1))),
            argon2_m_cost: ARGON2_M_COST_KIB,
            damaged: Arc::default(),
            leaks: Arc::default(),
        }
    }

    #[cfg(test)]
    pub fn new_for_test(db: Database, logger: StructuredLogger, auto_lock_minutes: u64) -> Self {
        Self {
            db,
            logger,
            session: Arc::new(Mutex::new(None)),
            auto_lock_minutes: Arc::new(Mutex::new(auto_lock_minutes.max(1))),
            argon2_m_cost: 19_456, // 19 MiB OWASP minimum for fast test execution
            damaged: Arc::default(),
            leaks: Arc::default(),
        }
    }

    pub fn set_auto_lock_minutes(&self, mins: u64) {
        if let Ok(mut g) = self.auto_lock_minutes.lock() {
            *g = mins.max(1);
        }
    }

    fn current_auto_lock_duration(&self) -> Duration {
        let mins = self.auto_lock_minutes.lock().map(|g| *g).unwrap_or(15);
        Duration::from_secs(mins.saturating_mul(60))
    }

    fn derive_kek(
        secret: &[u8],
        salt: &[u8],
        m_cost: u32,
        t_cost: u32,
        p_cost: u32,
    ) -> NexusResult<Zeroizing<[u8; 32]>> {
        let params = Params::new(m_cost, t_cost, p_cost, Some(32))
            .map_err(|e| NexusError::Crypto(format!("Invalid Argon2id parameters: {}", e)))?;
        let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
        let mut out = Zeroizing::new([0u8; 32]);
        argon2
            .hash_password_into(secret, salt, out.as_mut())
            .map_err(|e| NexusError::Crypto(format!("Argon2id derivation failed: {}", e)))?;
        Ok(out)
    }

    fn encrypt_aead(
        key_bytes: &[u8; 32],
        plaintext: &[u8],
        aad: &[u8],
    ) -> NexusResult<(Vec<u8>, [u8; 24])> {
        let cipher = XChaCha20Poly1305::new(&Key::try_from(&(key_bytes)[..]).expect("32 bytes"));
        let mut nonce = [0u8; 24];
        crate::os_rng().fill_bytes(&mut nonce);
        let ct = cipher
            .encrypt(
                &XNonce::try_from(&(&nonce)[..]).expect("24 bytes"),
                Payload {
                    msg: plaintext,
                    aad,
                },
            )
            .map_err(|_| NexusError::Crypto("Authenticated encryption failed".into()))?;
        Ok((ct, nonce))
    }

    fn decrypt_aead(
        key_bytes: &[u8; 32],
        ciphertext: &[u8],
        nonce: &[u8],
        aad: &[u8],
    ) -> NexusResult<Zeroizing<Vec<u8>>> {
        if nonce.len() != 24 {
            return Err(NexusError::Crypto("Invalid XChaCha20 nonce length".into()));
        }
        let cipher = XChaCha20Poly1305::new(&Key::try_from(&(key_bytes)[..]).expect("32 bytes"));
        let pt = cipher
            .decrypt(
                &XNonce::try_from(&(nonce)[..]).expect("24 bytes"),
                Payload {
                    msg: ciphertext,
                    aad,
                },
            )
            .map_err(|_| NexusError::InvalidCredentials)?;
        Ok(Zeroizing::new(pt))
    }

    fn generate_recovery_key() -> String {
        const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let mut groups = Vec::with_capacity(8);
        for _ in 0..8 {
            let mut g = String::with_capacity(4);
            for _ in 0..4 {
                let ch = *ALPHABET
                    .choose(&mut crate::os_rng())
                    .expect("non-empty alphabet") as char;
                g.push(ch);
            }
            groups.push(g);
        }
        format!("NEXUS-{}", groups.join("-"))
    }

    fn normalize_recovery_key(raw: &str) -> String {
        raw.trim().to_uppercase().replace(' ', "")
    }

    // ---- NEX-6 multi-method authentication helpers ---------------------------

    /// Length-prefixed PIN|password composition for the two-factor wrapper.
    /// The PIN is NEVER a standalone key: the wrapper KEK requires BOTH
    /// factors and the password remains the high-entropy anchor, so a short
    /// PIN alone cannot decrypt anything even with the file in hand.
    fn compose_pinpw_secret(pin: &str, password: &str) -> Vec<u8> {
        let mut v = Vec::with_capacity(pin.len() + password.len() + 8);
        v.extend_from_slice(&(pin.len() as u32).to_be_bytes());
        v.extend_from_slice(pin.as_bytes());
        v.extend_from_slice(&(password.len() as u32).to_be_bytes());
        v.extend_from_slice(password.as_bytes());
        v
    }

    /// Pragmatic RFC-lite validation: local@domain.tld, no whitespace.
    fn is_valid_email(email: &str) -> bool {
        let s = email.trim();
        if s.is_empty() || s.len() > 254 || s.contains(char::is_whitespace) {
            return false;
        }
        let Some((local, domain)) = s.split_once('@') else {
            return false;
        };
        !local.is_empty()
            && domain.contains('.')
            && !domain.starts_with('.')
            && !domain.ends_with('.')
            && !domain.contains("..")
    }

    fn validate_pin(pin: &str) -> NexusResult<()> {
        let n = pin.chars().count();
        if !(4..=8).contains(&n) {
            return Err(NexusError::Validation(
                "The PIN / access code must be between 4 and 8 characters.".into(),
            ));
        }
        if pin.chars().any(char::is_whitespace) {
            return Err(NexusError::Validation(
                "The PIN / access code must not contain spaces.".into(),
            ));
        }
        Ok(())
    }

    fn validate_access_key(key: &str) -> NexusResult<()> {
        if key.chars().count() < 16 {
            return Err(NexusError::Validation(
                "The access key must contain at least 16 characters. The generated 30-character key provides ~150 bits of entropy."
                    .into(),
            ));
        }
        if key.chars().any(char::is_whitespace) {
            return Err(NexusError::Validation(
                "The access key must not contain whitespace.".into(),
            ));
        }
        Ok(())
    }

    /// NEX-6: generate a dedicated Vault access key from the same
    /// confusion-free 32-symbol alphabet as the recovery key (5 bits/symbol),
    /// 30 symbols = ~150 bits of entropy, formatted in 6 groups of 5.
    fn generate_access_key() -> String {
        const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let mut raw = String::with_capacity(35);
        for i in 0..30 {
            let idx = (crate::os_rng().next_u32() as usize) % ALPHABET.len();
            raw.push(ALPHABET[idx] as char);
            if (i + 1) % 5 == 0 && i + 1 < 30 {
                raw.push('-');
            }
        }
        raw
    }

    /// Fills the NOT-NULL master-wrapper columns for methods that must NOT be
    /// unlockable by a master password alone (PIN+password, access key). The
    /// DEK is wrapped under a throwaway random key that is never persisted,
    /// so no password can ever derive that KEK: schema-compatible, strength
    /// preserved, no decoy secrets.
    fn unusable_master_wrapper(dek: &[u8; 32]) -> NexusResult<(String, String, String)> {
        use rand::Rng;
        let mut throwaway = Zeroizing::new([0u8; 32]);
        crate::os_rng().fill_bytes(throwaway.as_mut());
        let mut salt = [0u8; 16];
        crate::os_rng().fill_bytes(&mut salt);
        let (wrapped, nonce) = Self::encrypt_aead(&throwaway, dek, b"nexus-vault-dek-master-v1")?;
        Ok((B64.encode(salt), B64.encode(wrapped), B64.encode(nonce)))
    }

    /// Wraps the DEK under Argon2id(secret, fresh salt) with the given AAD.
    /// Returns (salt_b64, wrapped_b64, nonce_b64) ready for vault_meta.
    fn wrap_dek_under_secret(
        &self,
        secret: &[u8],
        dek: &[u8; 32],
        aad: &[u8],
    ) -> NexusResult<(String, String, String)> {
        let mut salt = [0u8; 16];
        crate::os_rng().fill_bytes(&mut salt);
        let kek = Self::derive_kek(
            secret,
            &salt,
            self.argon2_m_cost,
            ARGON2_T_COST,
            ARGON2_P_COST,
        )?;
        let (wrapped, nonce) = Self::encrypt_aead(&kek, dek, aad)?;
        Ok((B64.encode(salt), B64.encode(wrapped), B64.encode(nonce)))
    }

    // ---- r20 online brute-force throttle -----------------------------------
    // Failed attempts are PERSISTED (vault_throttle) so restarting the host
    // does not reset the penalty. Penalty ladder: 0s for the first 2 failures,
    // then exponential 2^(fails-3) seconds capped at 60s (3 fails → 2s,
    // 4 → 4s, 5 → 8s … capped). The check happens BEFORE Argon2 runs, so a
    // locked-out attacker burns no KDF budget; success resets the counter.
    fn throttle_penalty_secs(failed_count: u32) -> u64 {
        if failed_count < THROTTLE_BASE_DELAY_FAILURES {
            return 0;
        }
        let exp = failed_count - THROTTLE_BASE_DELAY_FAILURES;
        let raw = 1u64
            .checked_shl(exp.min(31))
            .unwrap_or(THROTTLE_MAX_PENALTY_SECS);
        raw.min(THROTTLE_MAX_PENALTY_SECS)
    }

    fn ensure_throttle_table(&self) -> NexusResult<()> {
        self.db.with_conn(|conn| {
            conn.execute(
                "CREATE TABLE IF NOT EXISTS vault_throttle (
                    kind TEXT PRIMARY KEY,
                    failed_count INTEGER NOT NULL,
                    last_failed_epoch INTEGER NOT NULL
                )",
                [],
            )?;
            Ok(())
        })
    }

    fn throttle_status(&self, kind: &str) -> NexusResult<(u32, u64)> {
        self.ensure_throttle_table()?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let (failed, last): (i64, i64) = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT failed_count, last_failed_epoch FROM vault_throttle WHERE kind = ?1",
                params![kind],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map(|o| o.unwrap_or((0, 0)))
            .map_err(NexusError::from)
        })?;
        let failed = failed.max(0) as u32;
        let penalty = Self::throttle_penalty_secs(failed);
        let elapsed = now.saturating_sub(last.max(0) as u64);
        // Both times are whole seconds: 10.99 and 11.00 are already "one second" apart, and a wait of
        // one second could last none. One more is counted, so it is never shorter than it says.
        let remaining = if failed >= THROTTLE_BASE_DELAY_FAILURES && elapsed <= penalty {
            penalty + 1 - elapsed
        } else {
            0
        };
        Ok((failed, remaining))
    }

    fn throttle_record_failure(&self, kind: &str) -> NexusResult<u32> {
        self.ensure_throttle_table()?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO vault_throttle (kind, failed_count, last_failed_epoch)
                VALUES (?1, 1, ?2)
                ON CONFLICT(kind) DO UPDATE SET
                    failed_count = failed_count + 1,
                    last_failed_epoch = ?2
                "#,
                params![kind, now as i64],
            )?;
            let c: i64 = conn.query_row(
                "SELECT failed_count FROM vault_throttle WHERE kind = ?1",
                params![kind],
                |r| r.get(0),
            )?;
            Ok(c.max(0) as u32)
        })
    }

    fn throttle_reset(&self, kind: &str) -> NexusResult<()> {
        self.ensure_throttle_table()?;
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM vault_throttle WHERE kind = ?1", params![kind])?;
            Ok(())
        })
    }

    fn with_active_dek<F, T>(&self, f: F) -> NexusResult<T>
    where
        F: FnOnce(&[u8; 32]) -> NexusResult<T>,
    {
        self.with_dek(true, f)
    }

    /// For what the page asks by itself: the wait until the vault locks itself goes on.
    fn with_dek_quietly<F, T>(&self, f: F) -> NexusResult<T>
    where
        F: FnOnce(&[u8; 32]) -> NexusResult<T>,
    {
        self.with_dek(false, f)
    }

    fn with_dek<F, T>(&self, used: bool, f: F) -> NexusResult<T>
    where
        F: FnOnce(&[u8; 32]) -> NexusResult<T>,
    {
        let timeout = self.current_auto_lock_duration();
        let mut guard = self
            .session
            .lock()
            .map_err(|_| NexusError::Internal("Vault session mutex poisoned".into()))?;
        match guard.as_mut() {
            Some(sess) => {
                if sess.last_activity.elapsed() > timeout {
                    *guard = None;
                    self.logger.info(
                        "vault",
                        "Private Vault automatically locked due to inactivity.",
                    );
                    return Err(NexusError::VaultLocked);
                }
                if used {
                    sess.last_activity = Instant::now();
                }
                let dek_copy = Zeroizing::new(*sess.dek);
                drop(guard);
                f(&dek_copy)
            }
            None => Err(NexusError::VaultLocked),
        }
    }

    pub fn is_initialized(&self) -> NexusResult<bool> {
        self.db.with_conn(|conn| {
            let count: i64 =
                conn.query_row("SELECT COUNT(*) FROM vault_meta WHERE id = 1", [], |r| {
                    r.get(0)
                })?;
            Ok(count > 0)
        })
    }

    pub fn status(&self) -> NexusResult<VaultStatus> {
        let initialized = self.is_initialized()?;
        let timeout = self.current_auto_lock_duration();
        let mut unlocked = false;
        let mut idle_seconds = None;

        if let Ok(mut guard) = self.session.lock() {
            if let Some(sess) = guard.as_ref() {
                let elapsed = sess.last_activity.elapsed();
                if elapsed > timeout {
                    *guard = None;
                } else {
                    unlocked = true;
                    idle_seconds = Some(elapsed.as_secs());
                }
            }
        }

        // NEX-6: configured authentication method + optional profile email.
        let (auth_method_raw, profile_email) = self.db.with_conn(|conn| {
            let r = conn
                .query_row(
                    "SELECT COALESCE(auth_method, 'password'), profile_email FROM vault_meta WHERE id = 1",
                    [],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
                )
                .optional()
                .map_err(NexusError::from)?;
            Ok::<_, NexusError>(r.unwrap_or_else(|| ("password".to_string(), None)))
        })?;
        let auth_method = VaultAuthMethod::parse(&auth_method_raw)
            .map(|m| m.as_str().to_string())
            .unwrap_or(auth_method_raw);

        let (item_count, custom_cats, folders) = self.db.with_conn(|conn| {
            let count: i64 =
                conn.query_row("SELECT COUNT(*) FROM vault_items", [], |r| r.get(0))?;
            let custom_json: Option<String> = conn
                .query_row(
                    "SELECT custom_categories_json FROM vault_meta WHERE id = 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            let custom: Vec<String> = custom_json
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();

            let mut stmt =
                conn.prepare("SELECT DISTINCT folder FROM vault_items ORDER BY folder ASC")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            let mut flds = vec!["General".to_string()];
            for r in rows {
                let f = r?;
                if !flds.contains(&f) {
                    flds.push(f);
                }
            }
            Ok((count as usize, custom, flds))
        })?;

        let mut categories: Vec<String> = DEFAULT_CATEGORIES
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        for c in custom_cats {
            if !categories.contains(&c) {
                categories.push(c);
            }
        }

        let auto_lock_minutes = self.auto_lock_minutes.lock().map(|g| *g).unwrap_or(15);

        Ok(VaultStatus {
            initialized,
            unlocked,
            item_count,
            damaged_count: self.damaged.load(std::sync::atomic::Ordering::Relaxed),
            auto_lock_minutes,
            idle_seconds,
            categories,
            folders,
            auth_method,
            profile_email,
        })
    }

    pub fn initialize(&self, master_password: &str) -> NexusResult<VaultInitResponse> {
        // Legacy path (NEX-6 keeps it byte-compatible): master password only.
        self.initialize_with_method("password", None, Some(master_password), None, None)
    }

    /// NEX-6: initialize the Vault with a chosen authentication method.
    /// - "email_password": validated email (identity label) + master password.
    /// - "pin_password":   PIN (4-8 chars) + password. ONE wrapper whose
    ///   Argon2id KEK requires BOTH factors; no password-only path exists.
    /// - "access_key":     generated (~150-bit) or user-supplied key (>=16 chars).
    /// - "password":       legacy behavior, unchanged.
    /// The recovery-key wrapper is ALWAYS created as a backup factor, exactly
    /// like the original design; item data is sealed with the random DEK and
    /// is independent of the chosen method.
    pub fn initialize_with_method(
        &self,
        method: &str,
        email: Option<&str>,
        password: Option<&str>,
        pin: Option<&str>,
        access_key: Option<&str>,
    ) -> NexusResult<VaultInitResponse> {
        if self.is_initialized()? {
            return Err(NexusError::VaultAlreadyInitialized);
        }
        let m = VaultAuthMethod::parse(method.trim())?;
        let email_clean = email
            .map(|e| e.trim().to_lowercase())
            .filter(|e| !e.is_empty());

        match m {
            VaultAuthMethod::Password => {
                let pw = password
                    .ok_or_else(|| NexusError::Validation("Master password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "Master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::EmailPassword => {
                let e = email_clean.as_deref().ok_or_else(|| {
                    NexusError::Validation(
                        "A valid email address is required for the Email+Password method.".into(),
                    )
                })?;
                if !Self::is_valid_email(e) {
                    return Err(NexusError::Validation(
                        "Enter a valid email address.".into(),
                    ));
                }
                let pw = password
                    .ok_or_else(|| NexusError::Validation("Password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "Master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::PinPassword => {
                let p = pin.ok_or_else(|| NexusError::Validation("PIN is required.".into()))?;
                Self::validate_pin(p)?;
                let pw = password
                    .ok_or_else(|| NexusError::Validation("Password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "Master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::AccessKey => {
                if let Some(k) = access_key.map(str::trim).filter(|k| !k.is_empty()) {
                    Self::validate_access_key(k)?;
                }
            }
        }

        let mut dek = Zeroizing::new([0u8; 32]);
        crate::os_rng().fill_bytes(dek.as_mut());

        // Primary method wrapper(s) + per-method columns.
        let (
            master_salt_b64,
            master_wrapped_b64,
            master_nonce_b64,
            pinpw_cols,
            access_cols,
            generated_access_key,
        ) = match m {
            VaultAuthMethod::Password | VaultAuthMethod::EmailPassword => {
                let pw = password.unwrap();
                let (s, w, n) =
                    self.wrap_dek_under_secret(pw.as_bytes(), &dek, b"nexus-vault-dek-master-v1")?;
                (s, w, n, (None, None, None), (None, None, None), None)
            }
            VaultAuthMethod::PinPassword => {
                let (s, w, n) = Self::unusable_master_wrapper(&dek)?;
                let secret = Self::compose_pinpw_secret(pin.unwrap(), password.unwrap());
                let (ps, pw2, pn) =
                    self.wrap_dek_under_secret(&secret, &dek, b"nexus-vault-dek-pin-password-v1")?;
                (
                    s,
                    w,
                    n,
                    (Some(ps), Some(pw2), Some(pn)),
                    (None, None, None),
                    None,
                )
            }
            VaultAuthMethod::AccessKey => {
                let (s, w, n) = Self::unusable_master_wrapper(&dek)?;
                let key_final = match access_key.map(str::trim).filter(|k| !k.is_empty()) {
                    Some(k) => (k.to_string(), None),
                    None => {
                        let g = Self::generate_access_key();
                        (g.clone(), Some(g))
                    }
                };
                let (ks, kw, kn) = self.wrap_dek_under_secret(
                    key_final.0.as_bytes(),
                    &dek,
                    b"nexus-vault-dek-access-key-v1",
                )?;
                (
                    s,
                    w,
                    n,
                    (None, None, None),
                    (Some(ks), Some(kw), Some(kn)),
                    key_final.1,
                )
            }
        };

        // Recovery wrapper: always created as the backup factor (existing design).
        let recovery_key = Self::generate_recovery_key();
        let norm_recovery = Self::normalize_recovery_key(&recovery_key);
        let (rec_salt_b64, rec_wrapped_b64, rec_nonce_b64) = self.wrap_dek_under_secret(
            norm_recovery.as_bytes(),
            &dek,
            b"nexus-vault-dek-recovery-v1",
        )?;

        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO vault_meta (
                    id, salt_master_b64, wrapped_dek_master_b64, nonce_master_b64,
                    salt_recovery_b64, wrapped_dek_recovery_b64, nonce_recovery_b64,
                    argon2_m_cost, argon2_t_cost, argon2_p_cost, custom_categories_json,
                    auth_method, profile_email,
                    salt_pinpw_b64, wrapped_dek_pinpw_b64, nonce_pinpw_b64,
                    salt_access_b64, wrapped_dek_access_b64, nonce_access_b64,
                    created_at, updated_at
                ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '[]',
                          ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?18)
                "#,
                params![
                    master_salt_b64,
                    master_wrapped_b64,
                    master_nonce_b64,
                    rec_salt_b64,
                    rec_wrapped_b64,
                    rec_nonce_b64,
                    self.argon2_m_cost as i64,
                    ARGON2_T_COST as i64,
                    ARGON2_P_COST as i64,
                    m.as_str(),
                    email_clean,
                    pinpw_cols.0,
                    pinpw_cols.1,
                    pinpw_cols.2,
                    access_cols.0,
                    access_cols.1,
                    access_cols.2,
                    now,
                ],
            )?;
            Ok(())
        })?;

        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }

        self.logger.info(
            "vault",
            &format!("Private Vault initialized (auth method: {}).", m.as_str()),
        );

        Ok(VaultInitResponse {
            recovery_key,
            status: self.status()?,
            access_key: generated_access_key,
        })
    }

    pub fn unlock(&self, master_password: &str) -> NexusResult<VaultStatus> {
        let row_opt = self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT salt_master_b64, wrapped_dek_master_b64, nonce_master_b64,
                       argon2_m_cost, argon2_t_cost, argon2_p_cost,
                       COALESCE(auth_method, 'password')
                FROM vault_meta WHERE id = 1
                "#,
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)? as u32,
                        r.get::<_, i64>(4)? as u32,
                        r.get::<_, i64>(5)? as u32,
                        r.get::<_, String>(6)?,
                    ))
                },
            )
            .optional()
            .map_err(NexusError::from)
        })?;

        let (salt_b64, wrapped_b64, nonce_b64, m_cost, t_cost, p_cost, auth_method) =
            row_opt.ok_or(NexusError::VaultNotInitialized)?;

        // NEX-6: the legacy password-only unlock path is valid ONLY for vaults
        // whose configured method actually derives the KEK from the password.
        // PIN+password and access-key vaults must go through
        // vault_unlock_credentials (their master wrapper is intentionally
        // ununwrapable by any password).
        let method = VaultAuthMethod::parse(&auth_method)?;
        if !matches!(
            method,
            VaultAuthMethod::Password | VaultAuthMethod::EmailPassword
        ) {
            return Err(NexusError::Validation(
                "This vault was made with a PIN or an access key. Open it with its recovery key and choose a password.".into(),
            ));
        }

        let salt = B64
            .decode(salt_b64)
            .map_err(|_| NexusError::Crypto("Corrupted master salt".into()))?;
        let wrapped = B64
            .decode(wrapped_b64)
            .map_err(|_| NexusError::Crypto("Corrupted wrapped DEK".into()))?;
        let nonce = B64
            .decode(nonce_b64)
            .map_err(|_| NexusError::Crypto("Corrupted DEK nonce".into()))?;

        // r20: online brute-force gate BEFORE burning Argon2 budget.
        let (_, retry_after) = self.throttle_status("master")?;
        if retry_after > 0 {
            self.logger.warn(
                "vault",
                &format!(
                    "Unlock throttled: too many failed attempts (retry in {}s).",
                    retry_after
                ),
            );
            return Err(NexusError::Auth(format!(
                "Too many wrong attempts. Try again in {} seconds.",
                retry_after
            )));
        }

        let kek = Self::derive_kek(master_password.as_bytes(), &salt, m_cost, t_cost, p_cost)?;
        let dek_vec = match Self::decrypt_aead(&kek, &wrapped, &nonce, b"nexus-vault-dek-master-v1")
        {
            Ok(v) => v,
            Err(_) => {
                let fails = self.throttle_record_failure("master")?;
                self.logger.warn(
                    "vault",
                    &format!("Vault unlock failed (consecutive failures: {}).", fails),
                );
                return Err(NexusError::InvalidCredentials);
            }
        };
        self.throttle_reset("master")?;

        if dek_vec.len() != 32 {
            return Err(NexusError::Crypto("Invalid unwrapped DEK length".into()));
        }
        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&dek_vec);

        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }
        self.logger.info("vault", "Private Vault unlocked.");
        self.status()
    }

    /// Somebody is reading or writing in the vault: the wait until it locks
    /// itself starts again. Only commands used to count, so a long note could
    /// vanish while it was being written.
    pub fn touch(&self) -> NexusResult<VaultStatus> {
        let _ = self.with_active_dek(|_| Ok(()));
        self.status()
    }

    /// Replaces the recovery key. Until now a lost key could only be replaced
    /// by using it.
    pub fn new_recovery_key(&self, master_password: &str) -> NexusResult<VaultInitResponse> {
        self.unlock(master_password)?;
        let key = Self::generate_recovery_key();
        self.with_active_dek(|dek| {
            let (m, t, p) = self.db.with_conn(|conn| {
                Ok(conn.query_row("SELECT argon2_m_cost, argon2_t_cost, argon2_p_cost FROM vault_meta WHERE id = 1", [], |r| {
                    Ok((r.get::<_, i64>(0)? as u32, r.get::<_, i64>(1)? as u32, r.get::<_, i64>(2)? as u32))
                })?)
            })?;
            let mut salt = [0u8; 16];
            crate::os_rng().fill_bytes(&mut salt);
            let kek = Self::derive_kek(Self::normalize_recovery_key(&key).as_bytes(), &salt, m, t, p)?;
            let (wrapped, nonce) = Self::encrypt_aead(&kek, dek, b"nexus-vault-dek-recovery-v1")?;
            self.db.with_conn(|conn| {
                conn.execute(
                    "UPDATE vault_meta SET salt_recovery_b64 = ?1, wrapped_dek_recovery_b64 = ?2, nonce_recovery_b64 = ?3, updated_at = ?4 WHERE id = 1",
                    params![B64.encode(salt), B64.encode(wrapped), B64.encode(nonce), Utc::now().to_rfc3339()],
                )?;
                Ok(())
            })
        })?;
        self.logger.info("vault", "The recovery key was replaced.");
        Ok(VaultInitResponse {
            recovery_key: key,
            status: self.status()?,
            access_key: None,
        })
    }

    pub fn lock(&self) -> NexusResult<VaultStatus> {
        if let Ok(mut guard) = self.session.lock() {
            *guard = None; // Zeroizing<[u8; 32]> wipes memory on drop
        }
        self.logger.info("vault", "Private Vault locked manually.");
        self.status()
    }

    // ---- NEX-6: method-aware credentials unlock ------------------------------

    /// Reads the full auth row: method, profile email and ALL wrapper material.
    #[allow(clippy::type_complexity)]
    fn read_auth_row(
        &self,
    ) -> NexusResult<(
        VaultAuthMethod,
        Option<String>,
        (String, String, String),
        Option<(String, String, String)>,
        Option<(String, String, String)>,
        u32,
        u32,
        u32,
    )> {
        let row_opt = self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT COALESCE(auth_method, 'password'), profile_email,
                       salt_master_b64, wrapped_dek_master_b64, nonce_master_b64,
                       salt_pinpw_b64, wrapped_dek_pinpw_b64, nonce_pinpw_b64,
                       salt_access_b64, wrapped_dek_access_b64, nonce_access_b64,
                       argon2_m_cost, argon2_t_cost, argon2_p_cost
                FROM vault_meta WHERE id = 1
                "#,
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, Option<String>>(7)?,
                        r.get::<_, Option<String>>(8)?,
                        r.get::<_, Option<String>>(9)?,
                        r.get::<_, Option<String>>(10)?,
                        r.get::<_, i64>(11)? as u32,
                        r.get::<_, i64>(12)? as u32,
                        r.get::<_, i64>(13)? as u32,
                    ))
                },
            )
            .optional()
            .map_err(NexusError::from)
        })?;
        let row = row_opt.ok_or(NexusError::VaultNotInitialized)?;
        let method = VaultAuthMethod::parse(&row.0)?;
        let pinpw = match (row.5, row.6, row.7) {
            (Some(s), Some(w), Some(n)) => Some((s, w, n)),
            _ => None,
        };
        let access = match (row.8, row.9, row.10) {
            (Some(s), Some(w), Some(n)) => Some((s, w, n)),
            _ => None,
        };
        Ok((
            method,
            row.1,
            (row.2, row.3, row.4),
            pinpw,
            access,
            row.11,
            row.12,
            row.13,
        ))
    }

    /// Decodes one base64 wrapper triple into raw bytes.
    fn decode_wrapper(
        w: &(String, String, String),
        what: &str,
    ) -> NexusResult<(Vec<u8>, Vec<u8>, Vec<u8>)> {
        let salt = B64
            .decode(&w.0)
            .map_err(|_| NexusError::Crypto(format!("Corrupted {} salt", what)))?;
        let wrapped = B64
            .decode(&w.1)
            .map_err(|_| NexusError::Crypto(format!("Corrupted {} wrapped DEK", what)))?;
        let nonce = B64
            .decode(&w.2)
            .map_err(|_| NexusError::Crypto(format!("Corrupted {} nonce", what)))?;
        Ok((salt, wrapped, nonce))
    }

    /// Unwraps the DEK using the credentials of the CONFIGURED method.
    /// Applies the persisted brute-force throttle per method kind BEFORE any
    /// Argon2 work and records failures. Does NOT touch the unlock session.
    fn unwrap_dek_with_credentials(
        &self,
        email: Option<&str>,
        password: Option<&str>,
        pin: Option<&str>,
        access_key: Option<&str>,
    ) -> NexusResult<Zeroizing<[u8; 32]>> {
        let (method, stored_email, master_w, pinpw_w, access_w, m_cost, t_cost, p_cost) =
            self.read_auth_row()?;

        let (kind, secret, wrapper, aad): (&str, Vec<u8>, &(String, String, String), &[u8]) =
            match method {
                VaultAuthMethod::Password | VaultAuthMethod::EmailPassword => {
                    // Email is an identity label: when submitted it must match.
                    if let Some(e) = email
                        .map(|e| e.trim().to_lowercase())
                        .filter(|e| !e.is_empty())
                    {
                        if stored_email.as_deref() != Some(e.as_str()) {
                            let fails = self.throttle_record_failure("master")?;
                            self.logger.warn(
                                "vault",
                                &format!("Vault unlock failed (email mismatch, consecutive failures: {}).", fails),
                            );
                            return Err(NexusError::InvalidCredentials);
                        }
                    }
                    let pw = password.ok_or_else(|| {
                        NexusError::Validation("Password is required for this Vault method.".into())
                    })?;
                    (
                        "master",
                        pw.as_bytes().to_vec(),
                        &master_w,
                        b"nexus-vault-dek-master-v1",
                    )
                }
                VaultAuthMethod::PinPassword => {
                    let p = pin.ok_or_else(|| {
                        NexusError::Validation("PIN is required for this Vault method.".into())
                    })?;
                    let pw = password.ok_or_else(|| {
                        NexusError::Validation("Password is required for this Vault method.".into())
                    })?;
                    let w = pinpw_w.as_ref().ok_or_else(|| {
                        NexusError::Crypto("Vault is missing its PIN+password wrapper.".into())
                    })?;
                    (
                        "pinpw",
                        Self::compose_pinpw_secret(p, pw),
                        w,
                        b"nexus-vault-dek-pin-password-v1",
                    )
                }
                VaultAuthMethod::AccessKey => {
                    let k = access_key.ok_or_else(|| {
                        NexusError::Validation(
                            "Access key is required for this Vault method.".into(),
                        )
                    })?;
                    let w = access_w.as_ref().ok_or_else(|| {
                        NexusError::Crypto("Vault is missing its access-key wrapper.".into())
                    })?;
                    (
                        "access",
                        k.as_bytes().to_vec(),
                        w,
                        b"nexus-vault-dek-access-key-v1",
                    )
                }
            };

        // r20 throttle gate BEFORE burning Argon2 budget (per-method counter).
        let (_, retry_after) = self.throttle_status(kind)?;
        if retry_after > 0 {
            self.logger.warn(
                "vault",
                &format!(
                    "Unlock throttled ({}): too many failed attempts (retry in {}s).",
                    kind, retry_after
                ),
            );
            return Err(NexusError::Auth(format!(
                "Vault temporarily locked: too many failed attempts. Try again in {}s.",
                retry_after
            )));
        }

        let (salt, wrapped, nonce) = Self::decode_wrapper(wrapper, kind)?;
        let kek = Self::derive_kek(&secret, &salt, m_cost, t_cost, p_cost)?;
        let dek_vec = match Self::decrypt_aead(&kek, &wrapped, &nonce, aad) {
            Ok(v) => v,
            Err(_) => {
                let fails = self.throttle_record_failure(kind)?;
                self.logger.warn(
                    "vault",
                    &format!(
                        "Vault unlock failed (method {}, consecutive failures: {}).",
                        kind, fails
                    ),
                );
                return Err(NexusError::InvalidCredentials);
            }
        };
        self.throttle_reset(kind)?;

        if dek_vec.len() != 32 {
            return Err(NexusError::Crypto("Invalid unwrapped DEK length".into()));
        }
        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&dek_vec);
        Ok(dek)
    }

    /// NEX-6: unlock by submitting the credentials of the configured method.
    /// The server decides which fields are mandatory; extra/missing fields
    /// produce explicit validation errors instead of silent fallbacks.
    pub fn unlock_with_credentials(
        &self,
        email: Option<&str>,
        password: Option<&str>,
        pin: Option<&str>,
        access_key: Option<&str>,
    ) -> NexusResult<VaultStatus> {
        let dek = self.unwrap_dek_with_credentials(email, password, pin, access_key)?;
        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }
        self.logger
            .info("vault", "Private Vault unlocked (method credentials).");
        self.status()
    }

    /// NEX-6: change the configured authentication method. Requires the
    /// CURRENT method's credentials (fresh unwrap = authorization), wraps the
    /// SAME DEK under the new method's KEK and removes the old method's
    /// wrapper columns. Item ciphertext is never touched, so the migration
    /// cannot lose Vault data; the recovery key stays valid.
    #[allow(clippy::too_many_arguments)]
    pub fn change_auth_method(
        &self,
        current_email: Option<&str>,
        current_password: Option<&str>,
        current_pin: Option<&str>,
        current_access_key: Option<&str>,
        new_method: &str,
        new_email: Option<&str>,
        new_password: Option<&str>,
        new_pin: Option<&str>,
        new_access_key: Option<&str>,
    ) -> NexusResult<VaultAuthChangeResponse> {
        // Authorization: fresh unwrap with the current credentials (throttled).
        let dek = self.unwrap_dek_with_credentials(
            current_email,
            current_password,
            current_pin,
            current_access_key,
        )?;

        let m = VaultAuthMethod::parse(new_method.trim())?;
        let email_clean = new_email
            .map(|e| e.trim().to_lowercase())
            .filter(|e| !e.is_empty());

        // Validate the new credentials with the same rules as setup.
        match m {
            VaultAuthMethod::Password => {
                let pw = new_password
                    .ok_or_else(|| NexusError::Validation("New password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "New master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::EmailPassword => {
                let e = email_clean.as_deref().ok_or_else(|| {
                    NexusError::Validation(
                        "A valid email address is required for the Email+Password method.".into(),
                    )
                })?;
                if !Self::is_valid_email(e) {
                    return Err(NexusError::Validation(
                        "Enter a valid email address.".into(),
                    ));
                }
                let pw = new_password
                    .ok_or_else(|| NexusError::Validation("New password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "New master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::PinPassword => {
                let p =
                    new_pin.ok_or_else(|| NexusError::Validation("New PIN is required.".into()))?;
                Self::validate_pin(p)?;
                let pw = new_password
                    .ok_or_else(|| NexusError::Validation("New password is required.".into()))?;
                if pw.chars().count() < 10 {
                    return Err(NexusError::Validation(
                        "New master password must be at least 10 characters long.".into(),
                    ));
                }
            }
            VaultAuthMethod::AccessKey => {
                if let Some(k) = new_access_key.map(str::trim).filter(|k| !k.is_empty()) {
                    Self::validate_access_key(k)?;
                }
            }
        }

        // Build the new wrapper columns for the SAME DEK.
        let (master_salt, master_wrapped, master_nonce, pinpw_cols, access_cols, generated_key) =
            match m {
                VaultAuthMethod::Password | VaultAuthMethod::EmailPassword => {
                    let pw = new_password.unwrap();
                    let (s, w, n) = self.wrap_dek_under_secret(
                        pw.as_bytes(),
                        &dek,
                        b"nexus-vault-dek-master-v1",
                    )?;
                    (s, w, n, (None, None, None), (None, None, None), None)
                }
                VaultAuthMethod::PinPassword => {
                    let (s, w, n) = Self::unusable_master_wrapper(&dek)?;
                    let secret =
                        Self::compose_pinpw_secret(new_pin.unwrap(), new_password.unwrap());
                    let (ps, pw2, pn) = self.wrap_dek_under_secret(
                        &secret,
                        &dek,
                        b"nexus-vault-dek-pin-password-v1",
                    )?;
                    (
                        s,
                        w,
                        n,
                        (Some(ps), Some(pw2), Some(pn)),
                        (None, None, None),
                        None,
                    )
                }
                VaultAuthMethod::AccessKey => {
                    let (s, w, n) = Self::unusable_master_wrapper(&dek)?;
                    let key_final = match new_access_key.map(str::trim).filter(|k| !k.is_empty()) {
                        Some(k) => (k.to_string(), None),
                        None => {
                            let g = Self::generate_access_key();
                            (g.clone(), Some(g))
                        }
                    };
                    let (ks, kw, kn) = self.wrap_dek_under_secret(
                        key_final.0.as_bytes(),
                        &dek,
                        b"nexus-vault-dek-access-key-v1",
                    )?;
                    (
                        s,
                        w,
                        n,
                        (None, None, None),
                        (Some(ks), Some(kw), Some(kn)),
                        key_final.1,
                    )
                }
            };

        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                UPDATE vault_meta
                SET salt_master_b64 = ?1,
                    wrapped_dek_master_b64 = ?2,
                    nonce_master_b64 = ?3,
                    auth_method = ?4,
                    profile_email = ?5,
                    salt_pinpw_b64 = ?6,
                    wrapped_dek_pinpw_b64 = ?7,
                    nonce_pinpw_b64 = ?8,
                    salt_access_b64 = ?9,
                    wrapped_dek_access_b64 = ?10,
                    nonce_access_b64 = ?11,
                    updated_at = ?12
                WHERE id = 1
                "#,
                params![
                    master_salt,
                    master_wrapped,
                    master_nonce,
                    m.as_str(),
                    email_clean,
                    pinpw_cols.0,
                    pinpw_cols.1,
                    pinpw_cols.2,
                    access_cols.0,
                    access_cols.1,
                    access_cols.2,
                    now,
                ],
            )?;
            Ok(())
        })?;

        // Keep the vault unlocked with the same DEK (migration is transparent).
        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }
        self.logger.info(
            "vault",
            &format!("Vault authentication method changed to '{}'.", m.as_str()),
        );
        Ok(VaultAuthChangeResponse {
            status: self.status()?,
            access_key: generated_key,
        })
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_master_password: &str,
    ) -> NexusResult<VaultStatus> {
        // NEX-6: only vaults whose KEK actually derives from a password can
        // rotate it here; PIN/password and access-key vaults must use
        // vault_change_auth_method so their factors are handled correctly.
        let (method, _, _, _, _, _, _, _) = self.read_auth_row()?;
        if !matches!(
            method,
            VaultAuthMethod::Password | VaultAuthMethod::EmailPassword
        ) {
            return Err(NexusError::Validation(format!(
                "This Vault uses the '{}' method: change credentials with vault_change_auth_method.",
                method.as_str()
            )));
        }
        if new_master_password.chars().count() < 10 {
            return Err(NexusError::Validation(
                "New master password must be at least 10 characters long.".into(),
            ));
        }

        let row_opt = self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT salt_master_b64, wrapped_dek_master_b64, nonce_master_b64,
                       argon2_m_cost, argon2_t_cost, argon2_p_cost
                FROM vault_meta WHERE id = 1
                "#,
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)? as u32,
                        r.get::<_, i64>(4)? as u32,
                        r.get::<_, i64>(5)? as u32,
                    ))
                },
            )
            .optional()
            .map_err(NexusError::from)
        })?;

        let (salt_b64, wrapped_b64, nonce_b64, m_cost, t_cost, p_cost) =
            row_opt.ok_or(NexusError::VaultNotInitialized)?;

        let salt = B64
            .decode(salt_b64)
            .map_err(|_| NexusError::Crypto("Corrupted master salt".into()))?;
        let wrapped = B64
            .decode(wrapped_b64)
            .map_err(|_| NexusError::Crypto("Corrupted wrapped DEK".into()))?;
        let nonce = B64
            .decode(nonce_b64)
            .map_err(|_| NexusError::Crypto("Corrupted DEK nonce".into()))?;

        let current_kek =
            Self::derive_kek(current_password.as_bytes(), &salt, m_cost, t_cost, p_cost)?;
        let dek_vec =
            Self::decrypt_aead(&current_kek, &wrapped, &nonce, b"nexus-vault-dek-master-v1")?;

        if dek_vec.len() != 32 {
            return Err(NexusError::Crypto("Invalid unwrapped DEK length".into()));
        }
        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&dek_vec);

        let mut new_salt = [0u8; 16];
        crate::os_rng().fill_bytes(&mut new_salt);
        let new_kek = Self::derive_kek(
            new_master_password.as_bytes(),
            &new_salt,
            self.argon2_m_cost,
            ARGON2_T_COST,
            ARGON2_P_COST,
        )?;
        let (new_wrapped, new_nonce) =
            Self::encrypt_aead(&new_kek, dek.as_ref(), b"nexus-vault-dek-master-v1")?;

        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                UPDATE vault_meta
                SET salt_master_b64 = ?1,
                    wrapped_dek_master_b64 = ?2,
                    nonce_master_b64 = ?3,
                    argon2_m_cost = ?4,
                    argon2_t_cost = ?5,
                    argon2_p_cost = ?6,
                    updated_at = ?7
                WHERE id = 1
                "#,
                params![
                    B64.encode(new_salt),
                    B64.encode(new_wrapped),
                    B64.encode(new_nonce),
                    self.argon2_m_cost as i64,
                    ARGON2_T_COST as i64,
                    ARGON2_P_COST as i64,
                    now,
                ],
            )?;
            Ok(())
        })?;

        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }

        self.logger.info(
            "vault",
            "Private Vault master password rotated successfully.",
        );
        self.status()
    }

    pub fn recover_with_key(
        &self,
        recovery_key: &str,
        new_master_password: &str,
    ) -> NexusResult<VaultInitResponse> {
        if new_master_password.chars().count() < 10 {
            return Err(NexusError::Validation(
                "New master password must be at least 10 characters long.".into(),
            ));
        }

        let row_opt = self.db.with_conn(|conn| {
            conn.query_row(
                r#"
                SELECT salt_recovery_b64, wrapped_dek_recovery_b64, nonce_recovery_b64,
                       argon2_m_cost, argon2_t_cost, argon2_p_cost
                FROM vault_meta WHERE id = 1
                "#,
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)? as u32,
                        r.get::<_, i64>(4)? as u32,
                        r.get::<_, i64>(5)? as u32,
                    ))
                },
            )
            .optional()
            .map_err(NexusError::from)
        })?;

        let (salt_rec_b64, wrapped_rec_b64, nonce_rec_b64, m_cost, t_cost, p_cost) =
            row_opt.ok_or(NexusError::VaultNotInitialized)?;

        // r20: recovery attempts share the same persisted brute-force gate
        // (separate counter so password failures don't penalize recovery).
        let (_, rec_retry_after) = self.throttle_status("recover")?;
        if rec_retry_after > 0 {
            self.logger.warn(
                "vault",
                &format!(
                    "Recovery throttled: too many failed attempts (retry in {}s).",
                    rec_retry_after
                ),
            );
            return Err(NexusError::Auth(format!(
                "Too many wrong attempts. Try again in {} seconds.",
                rec_retry_after
            )));
        }

        let salt_rec = B64
            .decode(salt_rec_b64)
            .map_err(|_| NexusError::Crypto("Corrupted recovery salt".into()))?;
        let wrapped_rec = B64
            .decode(wrapped_rec_b64)
            .map_err(|_| NexusError::Crypto("Corrupted recovery wrapped DEK".into()))?;
        let nonce_rec = B64
            .decode(nonce_rec_b64)
            .map_err(|_| NexusError::Crypto("Corrupted recovery nonce".into()))?;

        let norm_recovery = Self::normalize_recovery_key(recovery_key);
        let kek_rec =
            Self::derive_kek(norm_recovery.as_bytes(), &salt_rec, m_cost, t_cost, p_cost)?;
        let dek_vec = match Self::decrypt_aead(
            &kek_rec,
            &wrapped_rec,
            &nonce_rec,
            b"nexus-vault-dek-recovery-v1",
        ) {
            Ok(v) => v,
            Err(_) => {
                let fails = self.throttle_record_failure("recover")?;
                self.logger.warn(
                    "vault",
                    &format!("Vault recovery failed (consecutive failures: {}).", fails),
                );
                return Err(NexusError::InvalidCredentials);
            }
        };
        self.throttle_reset("recover")?;

        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&dek_vec);

        // Re-wrap DEK under new master password AND rotate recovery key
        let mut new_salt_master = [0u8; 16];
        crate::os_rng().fill_bytes(&mut new_salt_master);
        let new_kek_master = Self::derive_kek(
            new_master_password.as_bytes(),
            &new_salt_master,
            m_cost,
            t_cost,
            p_cost,
        )?;
        let (new_wrapped_master, new_nonce_master) =
            Self::encrypt_aead(&new_kek_master, dek.as_ref(), b"nexus-vault-dek-master-v1")?;

        let next_recovery_key = Self::generate_recovery_key();
        let norm_next_recovery = Self::normalize_recovery_key(&next_recovery_key);
        let mut new_salt_rec = [0u8; 16];
        crate::os_rng().fill_bytes(&mut new_salt_rec);
        let new_kek_rec = Self::derive_kek(
            norm_next_recovery.as_bytes(),
            &new_salt_rec,
            m_cost,
            t_cost,
            p_cost,
        )?;
        let (new_wrapped_rec, new_nonce_rec) =
            Self::encrypt_aead(&new_kek_rec, dek.as_ref(), b"nexus-vault-dek-recovery-v1")?;

        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                UPDATE vault_meta
                SET salt_master_b64 = ?1,
                    wrapped_dek_master_b64 = ?2,
                    nonce_master_b64 = ?3,
                    salt_recovery_b64 = ?4,
                    wrapped_dek_recovery_b64 = ?5,
                    nonce_recovery_b64 = ?6,
                    auth_method = 'password',
                    salt_pinpw_b64 = NULL,
                    wrapped_dek_pinpw_b64 = NULL,
                    nonce_pinpw_b64 = NULL,
                    salt_access_b64 = NULL,
                    wrapped_dek_access_b64 = NULL,
                    nonce_access_b64 = NULL,
                    updated_at = ?7
                WHERE id = 1
                "#,
                params![
                    B64.encode(new_salt_master),
                    B64.encode(new_wrapped_master),
                    B64.encode(new_nonce_master),
                    B64.encode(new_salt_rec),
                    B64.encode(new_wrapped_rec),
                    B64.encode(new_nonce_rec),
                    now,
                ],
            )?;
            Ok(())
        })?;

        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(UnlockedSession {
                dek,
                last_activity: Instant::now(),
            });
        }
        self.logger.info(
            "vault",
            "Private Vault recovered successfully; auth method reset to 'password' and recovery credentials rotated.",
        );
        Ok(VaultInitResponse {
            recovery_key: next_recovery_key,
            status: self.status()?,
            access_key: None,
        })
    }

    pub fn add_custom_category(&self, name: &str) -> NexusResult<VaultStatus> {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed.len() > 48 {
            return Err(NexusError::Validation(
                "Category name must be between 1 and 48 characters.".into(),
            ));
        }
        self.with_active_dek(|_| {
            self.db.with_conn(|conn| {
                let raw: String = conn.query_row(
                    "SELECT custom_categories_json FROM vault_meta WHERE id = 1",
                    [],
                    |r| r.get(0),
                )?;
                let mut cats: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
                if !cats.iter().any(|c| c.eq_ignore_ascii_case(trimmed))
                    && !DEFAULT_CATEGORIES
                        .iter()
                        .any(|c| c.eq_ignore_ascii_case(trimmed))
                {
                    cats.push(trimmed.to_string());
                    let updated = serde_json::to_string(&cats)?;
                    conn.execute(
                        "UPDATE vault_meta SET custom_categories_json = ?1, updated_at = ?2 WHERE id = 1",
                        params![updated, Utc::now().to_rfc3339()],
                    )?;
                }
                Ok(())
            })
        })?;
        self.status()
    }

    pub fn upsert_item(&self, input: VaultItemInput) -> NexusResult<VaultItem> {
        self.write_item(input, Comes::Here)
    }

    /// What is sealed under an id, with the date of its last change.
    fn open_one(&self, dek: &[u8; 32], id: &str) -> NexusResult<Option<(VaultSecretPayload, String)>> {
        let row = self.db.with_conn(|c| {
            Ok(c.query_row("SELECT category, ciphertext_b64, nonce_b64, updated_at FROM vault_items WHERE id = ?1", params![id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))).optional()?)
        })?;
        Ok(row.and_then(|(cat, ct, nonce, at)| {
            let (ct, nonce) = (B64.decode(ct).ok()?, B64.decode(nonce).ok()?);
            let pt = Self::decrypt_aead(dek, &ct, &nonce, format!("nexus-vault-item-v1:{id}:{cat}").as_bytes()).ok()?;
            Some((serde_json::from_slice(&pt).ok()?, at))
        }))
    }

    /// Everything that can be opened, by id.
    fn open_all(&self, dek: &[u8; 32]) -> NexusResult<Vec<(String, VaultSecretPayload)>> {
        let ids: Vec<String> = self.db.with_conn(|c| Ok(c.prepare("SELECT id FROM vault_items")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?))?;
        Ok(ids.into_iter().filter_map(|id| self.open_one(dek, &id).ok().flatten().map(|(d, _)| (id, d))).collect())
    }

    fn write_item(
        &self,
        input: VaultItemInput,
        from: Comes,
    ) -> NexusResult<VaultItem> {
        if input.data.title.trim().is_empty() {
            return Err(NexusError::Validation("Give the entry a name.".into()));
        }
        if input.category.trim().is_empty() {
            return Err(NexusError::Validation("Choose a category.".into()));
        }
        // NEX-6 corrected design: only the three saved-credential kinds (or
        // generic "") are accepted. The vault unlock itself stays password-only.
        match input.data.credential_type.as_str() {
            "" | "email_password" | "code_password" | "access_key" => {}
            other => {
                return Err(NexusError::Validation(format!(
                    "Unsupported credential_type \"{other}\". Use \"\" (generic), \"email_password\", \"code_password\" or \"access_key\"."
                )));
            }
        }

        self.with_active_dek(|dek| {
            let mut data = input.data;
            let (made, now) = match &from {
                Comes::ACopy(made, changed) => (Some(made.clone()), changed.clone()),
                _ => (None, Utc::now().to_rfc3339()),
            };
            let id = input
                .id
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let folder = if input.folder.trim().is_empty() {
                "General".to_string()
            } else {
                input.folder.trim().to_string()
            };

            // The past of a password is the business of the engine: what a page says about it does not count.
            if !matches!(from, Comes::ACopy(..)) {
                let said = data.otp.is_some();
                data.otp = codes::tidy(data.otp)?;
                let given = data.password_at.take().filter(|d| chrono::DateTime::parse_from_rfc3339(d).is_ok_and(|d| d <= Utc::now()));
                data.before.clear();
                data.leaked = None;
                match self.open_one(dek, &id)? {
                    Some((old, changed)) => {
                        if !said {
                            data.otp = old.otp;
                        }
                        data.before = old.before;
                        if old.password == data.password {
                            (data.password_at, data.leaked) = (old.password_at.or(Some(changed)), old.leaked);
                        } else {
                            if !old.password.is_empty() {
                                data.before.retain(|b| b.password != old.password);
                                data.before.insert(0, Earlier { password: old.password, until: now.clone() });
                                data.before.truncate(KEPT_BEFORE);
                            }
                            data.password_at = Some(now.clone());
                        }
                    }
                    None if data.password.is_empty() => {}
                    None => data.password_at = if matches!(from, Comes::Here) { Some(now.clone()) } else { given },
                }
            }

            let aad = format!("nexus-vault-item-v1:{}:{}", id, input.category.trim());
            let serialized = Zeroizing::new(serde_json::to_vec(&data)?);
            let (ciphertext, nonce) = Self::encrypt_aead(dek, &serialized, aad.as_bytes())?;
            let tags_json = serde_json::to_string(&input.tags)?;

            let created_at = self.db.with_conn(|conn| {
                let existing: Option<String> = conn
                    .query_row(
                        "SELECT created_at FROM vault_items WHERE id = ?1",
                        params![id],
                        |r| r.get(0),
                    )
                    .optional()?;
                let created = existing.or(made).unwrap_or_else(|| now.clone());
                conn.execute(
                    r#"
                    INSERT INTO vault_items (
                        id, category, folder, favorite, tags_json, ciphertext_b64, nonce_b64, created_at, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                    ON CONFLICT(id) DO UPDATE SET
                        category = excluded.category,
                        folder = excluded.folder,
                        favorite = excluded.favorite,
                        tags_json = excluded.tags_json,
                        ciphertext_b64 = excluded.ciphertext_b64,
                        nonce_b64 = excluded.nonce_b64,
                        updated_at = excluded.updated_at
                    "#,
                    params![
                        id,
                        input.category.trim(),
                        folder,
                        if input.favorite { 1 } else { 0 },
                        tags_json,
                        B64.encode(ciphertext),
                        B64.encode(nonce),
                        created,
                        now,
                    ],
                )?;
                Ok(created)
            })?;

            Ok(VaultItem {
                id,
                category: input.category.trim().to_string(),
                folder,
                favorite: input.favorite,
                tags: input.tags,
                data,
                created_at,
                updated_at: now,
            })
        })
    }

    pub fn list_items(
        &self,
        search: Option<&str>,
        category: Option<&str>,
        folder: Option<&str>,
        favorites_only: bool,
    ) -> NexusResult<Vec<VaultItem>> {
        self.with_active_dek(|dek| {
            let raw_rows = self.db.with_conn(|conn| {
                let mut stmt = conn.prepare(
                    r#"
                    SELECT id, category, folder, favorite, tags_json, ciphertext_b64, nonce_b64, created_at, updated_at
                    FROM vault_items
                    ORDER BY favorite DESC, updated_at DESC
                    "#,
                )?;
                let mapped = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)? != 0,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                        r.get::<_, String>(8)?,
                    ))
                })?;
                let mut out = Vec::new();
                for row in mapped {
                    out.push(row?);
                }
                Ok(out)
            })?;

            let q = search.map(|s| s.trim().to_lowercase()).unwrap_or_default();
            let mut items = Vec::with_capacity(raw_rows.len());
            let all = !favorites_only && [category, folder].iter().all(|f| f.is_none_or(|v| v.is_empty() || v == "All"));
            let mut damaged = 0;

            for (id, cat, fld, fav, tags_json, ct_b64, nonce_b64, created_at, updated_at) in
                raw_rows
            {
                if favorites_only && !fav {
                    continue;
                }
                if let Some(c) = category {
                    if !c.is_empty() && c != "All" && !cat.eq_ignore_ascii_case(c) {
                        continue;
                    }
                }
                if let Some(f) = folder {
                    if !f.is_empty() && f != "All" && !fld.eq_ignore_ascii_case(f) {
                        continue;
                    }
                }

                // One damaged entry used to keep every other one locked away.
                let aad = format!("nexus-vault-item-v1:{}:{}", id, cat);
                let opened = B64
                    .decode(ct_b64)
                    .ok()
                    .zip(B64.decode(nonce_b64).ok())
                    .and_then(|(ct, nonce)| Self::decrypt_aead(dek, &ct, &nonce, aad.as_bytes()).ok())
                    .and_then(|pt| serde_json::from_slice::<VaultSecretPayload>(&pt).ok());
                let Some(data) = opened else {
                    self.logger.warn("vault", &format!("The entry {id} is damaged and was left out."));
                    damaged += 1;
                    continue;
                };
                let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();

                if !q.is_empty() {
                    let haystack = format!(
                        "{} {} {} {} {} {} {}",
                        data.title,
                        data.username,
                        data.email,
                        data.url,
                        data.notes,
                        cat,
                        tags.join(" ")
                    )
                    .to_lowercase();
                    if !haystack.contains(&q) {
                        continue;
                    }
                }

                items.push(VaultItem {
                    id,
                    category: cat,
                    folder: fld,
                    favorite: fav,
                    tags,
                    data,
                    created_at,
                    updated_at,
                });
            }
            if all {
                self.damaged.store(damaged, std::sync::atomic::Ordering::Relaxed);
            }
            Ok(items)
        })
    }

    pub fn delete_item(&self, id: &str) -> NexusResult<()> {
        self.with_active_dek(|_| {
            self.db.with_conn(|conn| {
                let changed = conn.execute("DELETE FROM vault_items WHERE id = ?1", params![id])?;
                if changed == 0 {
                    return Err(NexusError::NotFound(format!("Vault item {}", id)));
                }
                Ok(())
            })
        })
    }

    pub fn generate_password(opts: &PasswordGenOptions) -> NexusResult<GeneratedPassword> {
        if opts.words > 0 {
            return Self::words_password(opts);
        }
        if opts.length < 8 || opts.length > 128 {
            return Err(NexusError::Validation(
                "Password length must be between 8 and 128 characters.".into(),
            ));
        }

        let upper: &[u8] = if opts.exclude_ambiguous {
            b"ABCDEFGHJKLMNPQRSTUVWXYZ"
        } else {
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        };
        let lower: &[u8] = if opts.exclude_ambiguous {
            b"abcdefghijkmnopqrstuvwxyz"
        } else {
            b"abcdefghijklmnopqrstuvwxyz"
        };
        let digits: &[u8] = if opts.exclude_ambiguous {
            b"23456789"
        } else {
            b"0123456789"
        };
        let symbols: &[u8] = b"!@#$%^&*()-_=+[]{};:,.<>?";

        let mut classes: Vec<&[u8]> = Vec::new();
        if opts.uppercase {
            classes.push(upper);
        }
        if opts.lowercase {
            classes.push(lower);
        }
        if opts.digits {
            classes.push(digits);
        }
        if opts.symbols {
            classes.push(symbols);
        }

        if classes.is_empty() {
            return Err(NexusError::Validation(
                "Select at least one character set for password generation.".into(),
            ));
        }

        let mut pool: Vec<u8> = Vec::new();
        let mut chars: Vec<u8> = Vec::with_capacity(opts.length);

        for cls in &classes {
            pool.extend_from_slice(cls);
            if chars.len() < opts.length {
                chars.push(*cls.choose(&mut crate::os_rng()).expect("non-empty class"));
            }
        }

        while chars.len() < opts.length {
            chars.push(*pool.choose(&mut crate::os_rng()).expect("non-empty pool"));
        }
        chars.shuffle(&mut crate::os_rng());

        let entropy_bits = (opts.length as f64) * (pool.len() as f64).log2();
        let strength = if entropy_bits >= 100.0 {
            "Maximum"
        } else if entropy_bits >= 75.0 {
            "Strong"
        } else if entropy_bits >= 55.0 {
            "Moderate"
        } else {
            "Weak"
        };

        let password = String::from_utf8(chars)
            .map_err(|_| NexusError::Internal("UTF-8 encoding failed".into()))?;

        Ok(GeneratedPassword {
            password,
            entropy_bits: (entropy_bits * 10.0).round() / 10.0,
            strength: strength.to_string(),
        })
    }

    /// Words picked blindly from a list of 2048 (that of BIP 39): eleven bits each. A capital letter and a number are there for the sites that want them.
    fn words_password(opts: &PasswordGenOptions) -> NexusResult<GeneratedPassword> {
        if !(3..=12).contains(&opts.words) {
            return Err(invalid("Choose between 3 and 12 words."));
        }
        let list: Vec<&str> = if opts.language.starts_with("it") { include_str!("vault/words/italian.txt") } else { include_str!("vault/words/english.txt") }.split_ascii_whitespace().collect();
        let mut rng = crate::os_rng();
        let mut words: Vec<String> = (0..opts.words).map(|_| list.choose(&mut rng).expect("a list of words").to_string()).collect();
        if opts.uppercase {
            for w in &mut words {
                w[..1].make_ascii_uppercase();
            }
        }
        let mut bits = opts.words as f64 * (list.len() as f64).log2();
        if opts.digits {
            let at = (0..words.len()).collect::<Vec<_>>().choose(&mut rng).copied().unwrap_or(0);
            let n = b"0123456789".choose(&mut rng).copied().unwrap_or(b'7') as char;
            words[at].push(n);
            bits += (opts.words as f64 * 10.0).log2();
        }
        let password = words.join(if opts.symbols { "-" } else { " " });
        Ok(GeneratedPassword { password, entropy_bits: (bits * 10.0).round() / 10.0, strength: if bits >= 75.0 { "Strong" } else if bits >= 55.0 { "Moderate" } else { "Weak" }.to_string() })
    }

    pub fn export_encrypted_backup(
        &self,
        backup_password: &str,
        output_path: &std::path::Path,
    ) -> NexusResult<String> {
        if backup_password.chars().count() < 10 {
            return Err(NexusError::Validation(
                "The password of the copy needs at least 10 characters.".into(),
            ));
        }
        let items = self.list_items(None, None, None, false)?;
        let custom_categories: Vec<String> = self.db.with_conn(|conn| {
            let raw: String = conn.query_row(
                "SELECT custom_categories_json FROM vault_meta WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            Ok(serde_json::from_str(&raw).unwrap_or_default())
        })?;

        let bundle = BackupPlaintextBundle {
            custom_categories,
            items,
            documents: self.copy_documents()?,
        };
        let plaintext = Zeroizing::new(serde_json::to_vec(&bundle)?);

        let mut salt = [0u8; 16];
        crate::os_rng().fill_bytes(&mut salt);
        let kek = Self::derive_kek(
            backup_password.as_bytes(),
            &salt,
            self.argon2_m_cost,
            ARGON2_T_COST,
            ARGON2_P_COST,
        )?;
        let (ct, nonce) = Self::encrypt_aead(&kek, &plaintext, b"NEXUS-VAULT-BACKUP-V1")?;

        let envelope = EncryptedBackupEnvelope {
            magic: "NEXUS-VAULT-BACKUP-V1".to_string(),
            version: 1,
            argon2_m_cost: self.argon2_m_cost,
            argon2_t_cost: ARGON2_T_COST,
            argon2_p_cost: ARGON2_P_COST,
            salt_b64: B64.encode(salt),
            nonce_b64: B64.encode(nonce),
            ciphertext_b64: B64.encode(ct),
            exported_at: Utc::now().to_rfc3339(),
        };

        if let Some(parent) = output_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let serialized = serde_json::to_vec_pretty(&envelope)?;
        std::fs::write(output_path, serialized)?;
        self.logger
            .info("vault", "Encrypted Private Vault backup exported.");
        Ok(output_path.to_string_lossy().into_owned())
    }

    pub fn restore_encrypted_backup(
        &self,
        backup_password: &str,
        backup_path: &std::path::Path,
    ) -> NexusResult<(usize, usize)> {
        let meta = std::fs::metadata(backup_path)?;
        if meta.len() > 1536 * 1024 * 1024 {
            return Err(NexusError::Validation(
                "This file is too large to be a copy of a vault.".into(),
            ));
        }
        let raw_bytes = std::fs::read(backup_path)?;
        let envelope: EncryptedBackupEnvelope =
            serde_json::from_slice(&raw_bytes).map_err(|_| {
                NexusError::Validation("This file is not a copy of a NEXUS vault.".into())
            })?;

        if envelope.magic != "NEXUS-VAULT-BACKUP-V1" {
            return Err(NexusError::Validation(
                "This file is not a copy of a NEXUS vault.".into(),
            ));
        }
        if !(8_192..=262_144).contains(&envelope.argon2_m_cost)
            || !(1..=16).contains(&envelope.argon2_t_cost)
            || !(1..=16).contains(&envelope.argon2_p_cost)
        {
            return Err(NexusError::Validation(
                "This copy has unusual settings and was not opened.".into(),
            ));
        }

        let salt = B64
            .decode(envelope.salt_b64)
            .map_err(|_| NexusError::Crypto("Corrupted backup salt".into()))?;
        let nonce = B64
            .decode(envelope.nonce_b64)
            .map_err(|_| NexusError::Crypto("Corrupted backup nonce".into()))?;
        let ct = B64
            .decode(envelope.ciphertext_b64)
            .map_err(|_| NexusError::Crypto("Corrupted backup payload".into()))?;

        let kek = Self::derive_kek(
            backup_password.as_bytes(),
            &salt,
            envelope.argon2_m_cost,
            envelope.argon2_t_cost,
            envelope.argon2_p_cost,
        )?;
        let pt = Self::decrypt_aead(&kek, &ct, &nonce, b"NEXUS-VAULT-BACKUP-V1")?;
        let bundle: BackupPlaintextBundle = serde_json::from_slice(&pt)?;

        for cat in &bundle.custom_categories {
            let _ = self.add_custom_category(cat);
        }

        // An old copy must not undo a password changed since then.
        let mine: HashMap<String, String> = self.db.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT id, updated_at FROM vault_items")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows.collect::<Result<_, _>>()?)
        })?;
        let (mut restored, mut kept) = (0usize, 0usize);
        for item in bundle.items {
            if mine.get(&item.id).is_some_and(|at| *at >= item.updated_at) {
                kept += 1;
                continue;
            }
            self.write_item(
                VaultItemInput {
                    id: Some(item.id),
                    category: item.category,
                    folder: item.folder,
                    favorite: item.favorite,
                    tags: item.tags,
                    data: item.data,
                },
                Comes::ACopy(item.created_at, item.updated_at),
            )?;
            restored += 1;
        }
        let (documents, same) = self.restore_documents(bundle.documents)?;
        restored += documents;
        kept += same;
        self.logger.info(
            "vault",
            &format!("Restored {restored} entries from a copy, {kept} were already up to date."),
        );
        Ok((restored, kept))
    }

    /// Adds many entries at once, for example the passwords of a browser. What
    /// is already there is not added a second time.
    pub fn import_items(&self, inputs: Vec<VaultItemInput>) -> NexusResult<(usize, usize)> {
        let key = |d: &VaultSecretPayload| {
            let site = d
                .url
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .trim_start_matches("www.");
            let site = site.split('/').next().unwrap_or("").to_lowercase();
            let site = if site.is_empty() {
                d.title.trim().to_lowercase()
            } else {
                site
            };
            (
                site,
                d.username.trim().to_lowercase(),
                d.email.trim().to_lowercase(),
                Zeroizing::new(d.password.clone()).to_string(),
            )
        };
        let mut known: std::collections::HashSet<_> = self
            .list_items(None, None, None, false)?
            .iter()
            .map(|i| key(&i.data))
            .collect();
        let (mut added, mut same) = (0usize, 0usize);
        for mut input in inputs {
            if !known.insert(key(&input.data)) {
                same += 1;
                continue;
            }
            input.id = None;
            // A 2FA key NEXUS cannot use does not keep the password out, and is not lost with the file either.
            if codes::tidy(input.data.otp.clone()).is_err() {
                let key = input.data.otp.take().unwrap_or_default();
                input.data.notes = [input.data.notes.trim(), &format!("2FA key: {key}")].join("\n").trim().to_string();
            }
            self.write_item(input, Comes::AFile)?;
            added += 1;
        }
        self.logger.info(
            "vault",
            &format!("Added {added} entries from a file, {same} were already there."),
        );
        Ok((added, same))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use tempfile::TempDir;

    // helper used by r20 throttle tests
    pub(crate) fn test_vault(auto_lock: u64) -> (TempDir, VaultManager) {
        let dir = TempDir::new().unwrap();
        let db = Database::open(&dir.path().join("vault.db")).unwrap();
        let mgr = VaultManager::new_for_test(db, StructuredLogger::new(), auto_lock);
        (dir, mgr)
    }

    use super::*;
    use tempfile::tempdir;

    #[test]
    fn vault_full_lifecycle_tamper_and_recovery() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("vault_test.db");
        let db = Database::open(&db_path).unwrap();
        let logger = StructuredLogger::new();
        let vault = VaultManager::new_for_test(db.clone(), logger, 15);

        assert!(!vault.status().unwrap().initialized);

        // Initialize
        let init = vault.initialize("CorrectHorseBatteryStaple!99").unwrap();
        assert!(init.recovery_key.starts_with("NEXUS-"));
        assert!(vault.status().unwrap().unlocked);

        // Store sensitive secret
        let saved = vault
            .upsert_item(VaultItemInput {
                id: None,
                category: "Website Logins".into(),
                folder: "Work".into(),
                favorite: true,
                tags: vec!["github".into(), "2fa".into()],
                data: VaultSecretPayload {
                    title: "GitHub Enterprise".into(),
                    username: "alice_sec".into(),
                    email: "alice@example.com".into(),
                    password: "Ultra$ecretPassword77!".into(),
                    url: "https://github.com".into(),
                    notes: "SSH key fingerprint SHA256:xyz".into(),
                    credential_type: String::new(),
                    custom_fields: HashMap::new(),
                    ..Default::default()
                },
            })
            .unwrap();

        // Verify zero plaintext on disk in SQLite file
        let raw_db_bytes = std::fs::read(&db_path).unwrap();
        let raw_str = String::from_utf8_lossy(&raw_db_bytes);
        assert!(!raw_str.contains("Ultra$ecretPassword77!"));
        assert!(!raw_str.contains("GitHub Enterprise"));
        assert!(!raw_str.contains("CorrectHorseBatteryStaple!99"));

        // Lock & reject access while locked
        vault.lock().unwrap();
        assert!(!vault.status().unwrap().unlocked);
        assert!(matches!(
            vault.list_items(None, None, None, false),
            Err(NexusError::VaultLocked)
        ));

        // Reject wrong master password
        assert!(matches!(
            vault.unlock("WrongPassword12345!"),
            Err(NexusError::InvalidCredentials)
        ));

        // Unlock with right password & verify decryption
        vault.unlock("CorrectHorseBatteryStaple!99").unwrap();
        let items = vault.list_items(Some("github"), None, None, true).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].data.password, "Ultra$ecretPassword77!");

        // Rotate Master Password while unlocked & verify old rejected / new works
        assert!(
            vault
                .change_master_password("WrongCurrentPass!99", "RotatedMasterPass!2026")
                .is_err()
        );
        vault
            .change_master_password("CorrectHorseBatteryStaple!99", "RotatedMasterPass!2026")
            .unwrap();
        vault.lock().unwrap();
        assert!(vault.unlock("CorrectHorseBatteryStaple!99").is_err());
        vault.unlock("RotatedMasterPass!2026").unwrap();
        assert_eq!(
            vault.list_items(None, None, None, false).unwrap()[0]
                .data
                .password,
            "Ultra$ecretPassword77!"
        );

        // Encrypted backup & restore into fresh database
        let backup_file = dir.path().join("backup.nxvault");
        vault
            .export_encrypted_backup("BackupPassphrase#2026", &backup_file)
            .unwrap();

        // Recover with Recovery Key & set new Master Password
        vault.lock().unwrap();
        let recovered = vault
            .recover_with_key(&init.recovery_key, "BrandNewMasterPass!2026")
            .unwrap();
        assert_ne!(recovered.recovery_key, init.recovery_key);
        vault.lock().unwrap();
        assert!(vault.unlock("CorrectHorseBatteryStaple!99").is_err());
        vault.unlock("BrandNewMasterPass!2026").unwrap();

        // Tamper detection: swapping category in SQLite breaks AAD verification
        db.with_conn(|conn| {
            conn.execute(
                "UPDATE vault_items SET category = 'Personal Notes' WHERE id = ?1",
                params![saved.id],
            )?;
            Ok(())
        })
        .unwrap();
        assert!(
            vault
                .list_items(None, None, None, false)
                .unwrap()
                .is_empty(),
            "a changed entry is never shown"
        );
        assert_eq!(vault.status().unwrap().damaged_count, 1);

        // Restore into clean DB
        let db2 = Database::open(&dir.path().join("vault_restored.db")).unwrap();
        let vault2 = VaultManager::new_for_test(db2, StructuredLogger::new(), 15);
        vault2.initialize("FreshVaultPass!2026").unwrap();
        let count = vault2
            .restore_encrypted_backup("BackupPassphrase#2026", &backup_file)
            .unwrap();
        assert_eq!(count, (1, 0));
        assert_eq!(
            vault2.list_items(None, None, None, false).unwrap()[0]
                .data
                .password,
            "Ultra$ecretPassword77!"
        );

        // Regression test: crafted .nxvault with abusive Argon2 memory parameter must be rejected
        let dos_backup = dir.path().join("dos.nxvault");
        let mut raw_val: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&backup_file).unwrap()).unwrap();
        raw_val["argon2_m_cost"] = serde_json::json!(4_194_304u32); // 4 GiB DoS attempt
        std::fs::write(&dos_backup, serde_json::to_vec(&raw_val).unwrap()).unwrap();
        assert!(
            vault2
                .restore_encrypted_backup("BackupPassphrase#2026", &dos_backup)
                .is_err()
        );
    }
    #[test]
    fn r20_unlock_bruteforce_throttle_persists_and_resets() {
        let (_dir, mgr) = test_vault(5);
        let resp = mgr.initialize("correct-horse-battery").unwrap();
        assert!(!resp.recovery_key.is_empty());

        // Two failures → no penalty yet (ladder starts at 3).
        for _ in 0..2 {
            assert!(mgr.unlock("wrong-password").is_err());
        }
        // Said by the vault itself: how long Argon2 takes says only how slow this computer is.
        assert_eq!(mgr.throttle_status("master").unwrap(), (2, 0));
        assert!(
            mgr.unlock("correct-horse-battery").is_ok(),
            "no penalty below 3 failures"
        );

        // Three failures → 2s penalty. 4th attempt (even with the CORRECT
        // password) must be rejected while the window is open.
        for _ in 0..3 {
            assert!(mgr.unlock("wrong-password").is_err());
        }
        let (failed, wait) = mgr.throttle_status("master").unwrap();
        assert!(
            failed == 3 && (1..=2).contains(&wait),
            "{failed} failures, {wait} s"
        );
        let err = mgr.unlock("correct-horse-battery").unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("Too many wrong attempts"), "got: {}", msg);
        assert!(msg.contains("Try again in"), "got: {}", msg);

        // Penalty persists across a fresh manager on the SAME database
        // (restart does not reset the counter).
        let db2 = Database::open(&_dir.path().join("vault.db")).unwrap();
        let mgr2 = VaultManager::new_for_test(db2, StructuredLogger::new(), 5);
        let err2 = mgr2.unlock("correct-horse-battery").unwrap_err();
        assert!(err2.to_string().contains("Too many wrong attempts"));

        // Wait out the (2s) penalty → correct password now succeeds.
        std::thread::sleep(std::time::Duration::from_millis(2100));
        let (_dir3, mgr3) = test_vault(5); // separate vault sanity
        assert!(mgr3.is_initialized().unwrap() == false);
        assert!(mgr.unlock("correct-horse-battery").is_ok());

        // Counter reset → next single failure must NOT trigger the gate.
        assert!(mgr.unlock("wrong-password").is_err());
        assert!(mgr.unlock("correct-horse-battery").is_ok());
    }

    #[test]
    fn r20_recovery_bruteforce_throttle_independent_counter() {
        let (_dir, mgr) = test_vault(5);
        let resp = mgr.initialize("correct-horse-battery").unwrap();
        let rk = resp.recovery_key.clone();

        // 3 failed RECOVERY attempts → recovery path throttled…
        for _ in 0..3 {
            assert!(
                mgr.recover_with_key("NEXUS-WRONG-WRNG-WRNG-WRNG", "another-pass-123")
                    .is_err()
            );
        }
        let err = mgr.recover_with_key(&rk, "another-pass-123").unwrap_err();
        assert!(err.to_string().contains("Too many wrong attempts"));

        // …but PASSWORD unlock is unaffected (independent counters).
        assert!(mgr.unlock("correct-horse-battery").is_ok());

        // Wait out penalty, recovery succeeds and rotates the key.
        std::thread::sleep(std::time::Duration::from_millis(2100));
        let resp2 = mgr.recover_with_key(&rk, "another-pass-123").unwrap();
        assert!(!resp2.recovery_key.is_empty());
        assert_ne!(resp2.recovery_key, rk, "recovery key must rotate");

        // Old password no longer valid after recovery; new one works.
        assert!(mgr.unlock("correct-horse-battery").is_err());
        assert!(mgr.unlock("another-pass-123").is_ok());
    }

    // ---- NEX-6: three-method authentication regression suite ----------------

    #[test]
    fn nex6_email_password_method_lifecycle() {
        let (_dir, mgr) = test_vault(15);
        let res = mgr
            .initialize_with_method(
                "email_password",
                Some("User@Example.com "),
                Some("master-pass-123"),
                None,
                None,
            )
            .expect("email init");
        assert!(res.access_key.is_none());

        let st = mgr.status().unwrap();
        assert_eq!(st.auth_method, "email_password");
        assert_eq!(st.profile_email.as_deref(), Some("user@example.com"));

        mgr.lock().unwrap();

        // Wrong email (identity mismatch) must fail even with correct password.
        assert!(
            mgr.unlock_with_credentials(
                Some("other@example.com"),
                Some("master-pass-123"),
                None,
                None
            )
            .is_err()
        );
        // Correct email + password unlocks.
        let st = mgr
            .unlock_with_credentials(
                Some("user@example.com"),
                Some("master-pass-123"),
                None,
                None,
            )
            .unwrap();
        assert!(st.unlocked);

        // Invalid email at setup must be rejected.
        let (_d2, mgr2) = test_vault(15);
        assert!(
            mgr2.initialize_with_method(
                "email_password",
                Some("not-an-email"),
                Some("master-pass-123"),
                None,
                None
            )
            .is_err()
        );
    }

    #[test]
    fn nex6_pin_password_requires_both_factors() {
        let (_dir, mgr) = test_vault(15);
        let res = mgr
            .initialize_with_method(
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("4821"),
                None,
            )
            .expect("pin init");
        assert!(res.access_key.is_none());

        mgr.lock().unwrap();

        // Password alone must NOT unlock (true two-factor at rest).
        assert!(
            mgr.unlock_with_credentials(None, Some("strong-password-9"), None, None)
                .is_err()
        );
        // PIN alone must NOT unlock (PIN is never a standalone key).
        assert!(
            mgr.unlock_with_credentials(None, None, Some("4821"), None)
                .is_err()
        );
        // Wrong PIN + correct password must fail (3rd consecutive failure ->
        // 2s throttle penalty starts, exactly like production behavior).
        assert!(
            mgr.unlock_with_credentials(None, Some("strong-password-9"), Some("9999"), None)
                .is_err()
        );
        // Simulate the user waiting out the 2s penalty before retrying.
        mgr.throttle_reset("pinpw").unwrap();
        // Correct PIN + password unlocks.
        mgr.unlock_with_credentials(None, Some("strong-password-9"), Some("4821"), None)
            .unwrap();

        // PIN validation bounds.
        let (_d2, mgr2) = test_vault(15);
        assert!(
            mgr2.initialize_with_method(
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("123"),
                None
            )
            .is_err()
        );
        assert!(
            mgr2.initialize_with_method(
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("123456789"),
                None
            )
            .is_err()
        );
    }

    #[test]
    fn nex6_access_key_method_lifecycle_and_generation() {
        let (_dir, mgr) = test_vault(15);
        let res = mgr
            .initialize_with_method("access_key", None, None, None, None)
            .expect("access-key init with generated key");
        let key = res
            .access_key
            .expect("generated access key returned exactly once");
        // 30 symbols in 6 dash-separated groups, confusion-free alphabet.
        let compact: String = key.chars().filter(|c| *c != '-').collect();
        assert_eq!(compact.len(), 30);
        assert!(
            key.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-')
        );

        // Legacy password unlock must be refused on this vault.
        mgr.lock().unwrap();
        assert!(mgr.unlock("any-master-password").is_err());
        // Wrong key fails.
        assert!(
            mgr.unlock_with_credentials(None, None, None, Some("WRONG-KEY-123456"))
                .is_err()
        );
        // Correct generated key unlocks.
        mgr.unlock_with_credentials(None, None, None, Some(&key))
            .unwrap();

        // User-supplied keys below the entropy floor are rejected.
        let (_d2, mgr2) = test_vault(15);
        assert!(
            mgr2.initialize_with_method("access_key", None, None, None, Some("short"))
                .is_err()
        );
        // Supplied key >= 16 chars works and is NOT echoed back.
        let res2 = mgr2
            .initialize_with_method(
                "access_key",
                None,
                None,
                None,
                Some("my-own-long-access-key"),
            )
            .unwrap();
        assert!(res2.access_key.is_none());
        mgr2.lock().unwrap();
        mgr2.unlock_with_credentials(None, None, None, Some("my-own-long-access-key"))
            .unwrap();
    }

    #[test]
    fn nex6_change_method_preserves_data_and_recovery() {
        let (_dir, mgr) = test_vault(15);
        let init = mgr
            .initialize_with_method("access_key", None, None, None, None)
            .unwrap();
        let key = init.access_key.clone().unwrap();

        // Store an item so we can prove data survives the migration.
        let item = mgr
            .upsert_item(VaultItemInput {
                id: None,
                category: "Passwords".into(),
                folder: "General".into(),
                favorite: false,
                tags: vec![],
                data: VaultSecretPayload {
                    title: "Migration proof".into(),
                    username: "reison".into(),
                    email: "reison@nexus.local".into(),
                    password: "s3cr3t-value".into(),
                    url: "".into(),
                    notes: "must survive".into(),
                    credential_type: String::new(),
                    custom_fields: HashMap::new(),
                    ..Default::default()
                },
            })
            .unwrap();

        // Wrong current credentials must NOT change anything.
        assert!(
            mgr.change_auth_method(
                None,
                None,
                None,
                Some("wrong-current-key"),
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("2468"),
                None
            )
            .is_err()
        );

        // Migrate access-key -> PIN+password with correct authorization.
        let changed = mgr
            .change_auth_method(
                None,
                None,
                None,
                Some(&key),
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("2468"),
                None,
            )
            .expect("method migration");
        assert_eq!(changed.status.auth_method, "pin_password");
        assert!(changed.access_key.is_none());

        // Old key must no longer unlock; new factors unlock with intact data.
        mgr.lock().unwrap();
        assert!(
            mgr.unlock_with_credentials(None, None, None, Some(&key))
                .is_err()
        );
        mgr.unlock_with_credentials(None, Some("strong-password-9"), Some("2468"), None)
            .unwrap();
        let listed = mgr
            .list_items(Some("Migration"), None, None, false)
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].data.password, "s3cr3t-value");
        assert_eq!(listed[0].id, item.id);

        // Legacy master-password rotation must be refused on this vault.
        assert!(
            mgr.change_master_password("strong-password-9", "another-pass-123")
                .is_err()
        );
    }

    #[test]
    fn nex6_recovery_resets_method_and_data_survives() {
        let (_dir, mgr) = test_vault(15);
        let init = mgr
            .initialize_with_method(
                "pin_password",
                None,
                Some("strong-password-9"),
                Some("1357"),
                None,
            )
            .unwrap();
        let item = mgr
            .upsert_item(VaultItemInput {
                id: None,
                category: "Notes".into(),
                folder: "General".into(),
                favorite: false,
                tags: vec![],
                data: VaultSecretPayload {
                    title: "Recovery proof".into(),
                    username: "".into(),
                    email: "".into(),
                    password: "".into(),
                    url: "".into(),
                    notes: "sealed data".into(),
                    credential_type: String::new(),
                    custom_fields: HashMap::new(),
                    ..Default::default()
                },
            })
            .unwrap();
        mgr.lock().unwrap();

        let rec = mgr
            .recover_with_key(&init.recovery_key, "recovered-pass-1")
            .unwrap();
        assert_eq!(rec.status.auth_method, "password");
        // New master password unlocks; old PIN+password no longer applies.
        mgr.unlock("recovered-pass-1").unwrap();
        let listed = mgr
            .list_items(Some("Recovery proof"), None, None, false)
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, item.id);
    }

    #[test]
    fn nex6_legacy_vault_still_reports_password_method() {
        let (_dir, mgr) = test_vault(15);
        mgr.initialize("legacy-master-pass").unwrap();
        let st = mgr.status().unwrap();
        assert_eq!(st.auth_method, "password");
        assert_eq!(st.profile_email, None);
        mgr.lock().unwrap();
        mgr.unlock("legacy-master-pass").unwrap();
    }

    #[test]
    fn nex6b_saved_credential_types_inside_password_vault() {
        // Corrected NEX-6 design: the vault ALWAYS unlocks with the master
        // password ONLY; the three access kinds are credentials SAVED INSIDE
        // the vault as encrypted records.
        let (_dir, mgr) = test_vault(15);
        mgr.initialize("master-pass-123").unwrap();

        let mk = |title: &str,
                  cred: &str,
                  username: &str,
                  email: &str,
                  password: &str|
         -> VaultItemInput {
            VaultItemInput {
                id: None,
                category: "Website Logins".into(),
                folder: "General".into(),
                favorite: false,
                tags: vec![],
                data: VaultSecretPayload {
                    title: title.into(),
                    username: username.into(),
                    email: email.into(),
                    password: password.into(),
                    url: String::new(),
                    notes: String::new(),
                    credential_type: cred.into(),
                    custom_fields: HashMap::new(),
                    ..Default::default()
                },
            }
        };

        let a = mgr
            .upsert_item(mk(
                "Gmail Login",
                "email_password",
                "",
                "user@example.com",
                "app-pass-1",
            ))
            .unwrap();
        let b = mgr
            .upsert_item(mk(
                "Bank Portal",
                "code_password",
                "4821",
                "",
                "bank-pass-2",
            ))
            .unwrap();
        let c = mgr
            .upsert_item(mk("CI Token", "access_key", "", "", "ghp_16charkey_min"))
            .unwrap();
        assert_eq!(a.data.credential_type, "email_password");
        assert_eq!(b.data.credential_type, "code_password");
        assert_eq!(c.data.credential_type, "access_key");

        // Unsupported kinds are rejected.
        assert!(mgr.upsert_item(mk("Bad", "totp", "", "", "x")).is_err());

        // Round-trip: lock, unlock with the master password only — typed
        // credentials survive decryption intact.
        mgr.lock().unwrap();
        mgr.unlock("master-pass-123").unwrap();
        let items = mgr.list_items(None, None, None, false).unwrap();
        assert_eq!(items.len(), 3);
        let bank = items
            .iter()
            .find(|i| i.data.title == "Bank Portal")
            .unwrap();
        assert_eq!(bank.data.credential_type, "code_password");
        assert_eq!(bank.data.username, "4821");
        assert_eq!(bank.data.password, "bank-pass-2");
        let mail = items
            .iter()
            .find(|i| i.data.title == "Gmail Login")
            .unwrap();
        assert_eq!(mail.data.email, "user@example.com");
    }

    pub(crate) fn entry(title: &str, url: &str, user: &str, password: &str) -> VaultItemInput {
        let mut data = VaultSecretPayload::default();
        (data.title, data.url, data.username, data.password) =
            (title.into(), url.into(), user.into(), password.into());
        VaultItemInput {
            id: None,
            category: "Website Logins".into(),
            folder: "General".into(),
            favorite: false,
            tags: vec![],
            data,
        }
    }

    #[test]
    fn an_old_copy_does_not_undo_newer_changes() {
        let (dir, vault) = test_vault(5);
        vault.initialize("correct-horse-battery").unwrap();
        let a = vault
            .upsert_item(entry("Posta", "https://mail.example", "anna", "vecchia-1"))
            .unwrap();
        let b = vault
            .upsert_item(entry("Banca", "https://bank.example", "anna", "banca-1"))
            .unwrap();
        let file = dir.path().join("c.nxvault");
        vault
            .export_encrypted_backup("password della copia", &file)
            .unwrap();
        let mut changed = entry("Posta", "https://mail.example", "anna", "nuova-2");
        changed.id = Some(a.id.clone());
        vault.upsert_item(changed).unwrap();
        vault.delete_item(&b.id).unwrap();
        assert_eq!(
            vault
                .restore_encrypted_backup("password della copia", &file)
                .unwrap(),
            (1, 1)
        );
        let all = vault.list_items(None, None, None, false).unwrap();
        let get = |id: &str| all.iter().find(|i| i.id == id).unwrap();
        assert_eq!(get(&a.id).data.password, "nuova-2");
        assert_eq!(get(&b.id).data.password, "banca-1");
        assert_eq!(
            (&get(&b.id).created_at, &get(&b.id).updated_at),
            (&b.created_at, &b.updated_at)
        );
    }

    #[test]
    fn one_damaged_entry_does_not_hide_the_others() {
        let (_dir, vault) = test_vault(5);
        vault.initialize("correct-horse-battery").unwrap();
        let a = vault
            .upsert_item(entry("Posta", "", "anna", "uno"))
            .unwrap();
        vault
            .upsert_item(entry("Banca", "", "anna", "due"))
            .unwrap();
        vault
            .db
            .with_conn(|c| {
                c.execute(
                    "UPDATE vault_items SET ciphertext_b64 = 'AAAA' WHERE id = ?1",
                    params![a.id],
                )?;
                Ok(())
            })
            .unwrap();
        let left = vault.list_items(None, None, None, false).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].data.title, "Banca");
        assert_eq!(vault.status().unwrap().damaged_count, 1);
        vault.delete_item(&a.id).unwrap();
        vault.list_items(None, None, None, false).unwrap();
        assert_eq!(vault.status().unwrap().damaged_count, 0);
    }

    #[test]
    fn the_recovery_key_can_be_replaced_and_files_are_added_once() {
        let (_dir, vault) = test_vault(5);
        let first = vault
            .initialize("correct-horse-battery")
            .unwrap()
            .recovery_key;
        assert!(vault.new_recovery_key("wrong-password").is_err());
        let second = vault
            .new_recovery_key("correct-horse-battery")
            .unwrap()
            .recovery_key;
        assert_ne!(first, second);
        let list = || {
            vec![
                entry("Sito", "https://www.sito.example/login", "anna", "x1"),
                entry("sito.example", "https://sito.example", "Anna", "x1"),
                entry("Altro", "", "anna", "x1"),
            ]
        };
        assert_eq!(vault.import_items(list()).unwrap(), (2, 1));
        assert_eq!(vault.import_items(list()).unwrap(), (0, 3));
        vault.lock().unwrap();
        assert!(vault.recover_with_key(&first, "nuova-password-1").is_err());
        assert!(vault.recover_with_key(&second, "nuova-password-1").is_ok());
        assert_eq!(vault.list_items(None, None, None, false).unwrap().len(), 2);
    }

    #[test]
    fn a_password_has_a_past_and_a_key_stays_until_it_is_taken_away() {
        let (_d, v) = test_vault(15);
        v.initialize("Una-frase-lunga-1").unwrap();
        let mut e = entry("Posta", "https://posta.example", "anna", "prima-1");
        e.data.otp = Some("jbsw y3dp ehpk 3pxp".into());
        e.data.before = vec![Earlier { password: "inventata".into(), until: "2020-01-01T00:00:00Z".into() }];
        let a = v.upsert_item(e.clone()).unwrap();
        assert_eq!((a.data.otp.as_deref(), a.data.before.len(), a.data.password_at.is_some()), (Some("otpauth://totp/?secret=JBSWY3DPEHPK3PXP"), 0, true));
        // A page that knows nothing of keys changes the password: the key stays, the old password is kept.
        e.id = Some(a.id.clone());
        e.data.otp = None;
        e.data.password = "seconda-2".into();
        let b = v.upsert_item(e.clone()).unwrap();
        assert_eq!((b.data.otp.is_some(), b.data.before.iter().map(|b| b.password.as_str()).collect::<Vec<_>>()), (true, vec!["prima-1"]));
        // Back to the first one: it is not there twice, and never more than eight.
        for p in ["prima-1", "3", "4", "5", "6", "7", "8", "9", "10", "11"] {
            e.data.password = p.into();
            v.upsert_item(e.clone()).unwrap();
        }
        e.data.otp = Some(String::new());
        let c = v.upsert_item(e.clone()).unwrap();
        assert_eq!((c.data.otp, c.data.before.len(), c.data.before[0].password.as_str()), (None, KEPT_BEFORE, "10"));
        e.data.otp = Some("123456".into());
        assert!(v.upsert_item(e).unwrap_err().to_string().contains("a code, not the key"));
        // From the file of a browser: the date it says, or none; a senseless key does not keep the password out.
        let mut f = entry("Forum", "https://forum.example", "anna", "vecchia");
        f.data.password_at = Some("2021-05-01T00:00:00+00:00".into());
        f.data.otp = Some("no key!".into());
        let g = entry("Senza data", "https://altro.example", "anna", "x");
        assert_eq!(v.import_items(vec![f, g]).unwrap(), (2, 0));
        let all = v.list_items(None, None, None, false).unwrap();
        let of = |t: &str| all.iter().find(|i| i.data.title == t).unwrap().data.password_at.clone();
        assert_eq!((of("Forum").as_deref(), of("Senza data")), (Some("2021-05-01T00:00:00+00:00"), None));
        assert_eq!(all.iter().find(|i| i.data.title == "Forum").unwrap().data.notes, "2FA key: no key!");
    }

    #[test]
    fn codes_are_no_use_of_the_vault() {
        let (_d, v) = test_vault(15);
        v.initialize("Una-frase-lunga-1").unwrap();
        let mut e = entry("Posta", "https://posta.example", "anna", "prima-1");
        e.data.otp = Some("JBSWY3DPEHPK3PXP".into());
        let a = v.upsert_item(e).unwrap();
        v.upsert_item(entry("Senza", "", "", "x")).unwrap();
        let before = v.session.lock().unwrap().as_ref().unwrap().last_activity;
        let c = v.codes().unwrap();
        assert_eq!((c.len(), c[0].id.as_str(), c[0].code.code.len()), (1, a.id.as_str(), 6));
        assert_eq!(v.session.lock().unwrap().as_ref().unwrap().last_activity, before);
        v.lock().unwrap();
        assert!(matches!(v.codes(), Err(NexusError::VaultLocked)));
    }

    #[test]
    fn words_that_can_be_remembered() {
        let ask = |words, language: &str| VaultManager::generate_password(&PasswordGenOptions { length: 20, uppercase: true, lowercase: true, digits: true, symbols: true, exclude_ambiguous: true, words, language: language.into() }).unwrap();
        let p = ask(6, "it-IT");
        let words: Vec<&str> = p.password.split('-').collect();
        assert!(words.len() == 6 && words.iter().all(|w| w.starts_with(|c: char| c.is_ascii_uppercase())) && p.password.bytes().filter(u8::is_ascii_digit).count() == 1, "{}", p.password);
        assert!((71.0..73.0).contains(&p.entropy_bits) && ask(6, "it").password != ask(6, "it").password);
        assert!(include_str!("vault/words/italian.txt").contains(&words[0].trim_end_matches(|c: char| c.is_ascii_digit()).to_lowercase()));
        for l in [include_str!("vault/words/italian.txt"), include_str!("vault/words/english.txt")] {
            let w: std::collections::HashSet<&str> = l.split_ascii_whitespace().collect();
            assert!(w.len() == 2048 && w.iter().all(|w| w.bytes().all(|b| b.is_ascii_lowercase())));
        }
    }
}
