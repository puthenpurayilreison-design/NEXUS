use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    Key, XChaCha20Poly1305, XNonce,
};
use chrono::Utc;
use rand::{rngs::OsRng, seq::SliceRandom, RngCore};
use rusqlite::{params, OptionalExtension};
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
    pub auto_lock_minutes: u64,
    pub idle_seconds: Option<u64>,
    pub categories: Vec<String>,
    pub folders: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSecretPayload {
    pub title: String,
    pub username: String,
    pub email: String,
    pub password: String,
    pub url: String,
    pub notes: String,
    pub custom_fields: HashMap<String, String>,
}

impl Zeroize for VaultSecretPayload {
    fn zeroize(&mut self) {
        self.title.zeroize();
        self.username.zeroize();
        self.email.zeroize();
        self.password.zeroize();
        self.url.zeroize();
        self.notes.zeroize();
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PasswordGenOptions {
    pub length: usize,
    pub uppercase: bool,
    pub lowercase: bool,
    pub digits: bool,
    pub symbols: bool,
    pub exclude_ambiguous: bool,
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
}

struct UnlockedSession {
    dek: Zeroizing<[u8; 32]>,
    last_activity: Instant,
}

#[derive(Clone)]
pub struct VaultManager {
    db: Database,
    logger: StructuredLogger,
    session: Arc<Mutex<Option<UnlockedSession>>>,
    auto_lock_minutes: Arc<Mutex<u64>>,
    argon2_m_cost: u32,
}

impl VaultManager {
    pub fn new(db: Database, logger: StructuredLogger, auto_lock_minutes: u64) -> Self {
        Self {
            db,
            logger,
            session: Arc::new(Mutex::new(None)),
            auto_lock_minutes: Arc::new(Mutex::new(auto_lock_minutes.max(1))),
            argon2_m_cost: ARGON2_M_COST_KIB,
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
        let cipher = XChaCha20Poly1305::new(Key::from_slice(key_bytes));
        let mut nonce = [0u8; 24];
        OsRng.fill_bytes(&mut nonce);
        let ct = cipher
            .encrypt(
                XNonce::from_slice(&nonce),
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
        let cipher = XChaCha20Poly1305::new(Key::from_slice(key_bytes));
        let pt = cipher
            .decrypt(
                XNonce::from_slice(nonce),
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
                let ch = *ALPHABET.choose(&mut OsRng).expect("non-empty alphabet") as char;
                g.push(ch);
            }
            groups.push(g);
        }
        format!("NEXUS-{}", groups.join("-"))
    }

    fn normalize_recovery_key(raw: &str) -> String {
        raw.trim().to_uppercase().replace(' ', "")
    }

    fn with_active_dek<F, T>(&self, f: F) -> NexusResult<T>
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
                sess.last_activity = Instant::now();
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
            auto_lock_minutes,
            idle_seconds,
            categories,
            folders,
        })
    }

    pub fn initialize(&self, master_password: &str) -> NexusResult<VaultInitResponse> {
        if self.is_initialized()? {
            return Err(NexusError::VaultAlreadyInitialized);
        }
        if master_password.chars().count() < 10 {
            return Err(NexusError::Validation(
                "Master password must be at least 10 characters long.".into(),
            ));
        }

        let mut dek = Zeroizing::new([0u8; 32]);
        OsRng.fill_bytes(dek.as_mut());

        let mut salt_master = [0u8; 16];
        OsRng.fill_bytes(&mut salt_master);
        let kek_master = Self::derive_kek(
            master_password.as_bytes(),
            &salt_master,
            self.argon2_m_cost,
            ARGON2_T_COST,
            ARGON2_P_COST,
        )?;
        let (wrapped_master, nonce_master) =
            Self::encrypt_aead(&kek_master, dek.as_ref(), b"nexus-vault-dek-master-v1")?;

        let recovery_key = Self::generate_recovery_key();
        let norm_recovery = Self::normalize_recovery_key(&recovery_key);
        let mut salt_recovery = [0u8; 16];
        OsRng.fill_bytes(&mut salt_recovery);
        let kek_recovery = Self::derive_kek(
            norm_recovery.as_bytes(),
            &salt_recovery,
            self.argon2_m_cost,
            ARGON2_T_COST,
            ARGON2_P_COST,
        )?;
        let (wrapped_recovery, nonce_recovery) =
            Self::encrypt_aead(&kek_recovery, dek.as_ref(), b"nexus-vault-dek-recovery-v1")?;

        let now = Utc::now().to_rfc3339();
        self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO vault_meta (
                    id, salt_master_b64, wrapped_dek_master_b64, nonce_master_b64,
                    salt_recovery_b64, wrapped_dek_recovery_b64, nonce_recovery_b64,
                    argon2_m_cost, argon2_t_cost, argon2_p_cost, custom_categories_json,
                    created_at, updated_at
                ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '[]', ?10, ?10)
                "#,
                params![
                    B64.encode(salt_master),
                    B64.encode(wrapped_master),
                    B64.encode(nonce_master),
                    B64.encode(salt_recovery),
                    B64.encode(wrapped_recovery),
                    B64.encode(nonce_recovery),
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
            "Private Vault initialized with Argon2id + XChaCha20-Poly1305.",
        );

        Ok(VaultInitResponse {
            recovery_key,
            status: self.status()?,
        })
    }

    pub fn unlock(&self, master_password: &str) -> NexusResult<VaultStatus> {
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

        let kek = Self::derive_kek(master_password.as_bytes(), &salt, m_cost, t_cost, p_cost)?;
        let dek_vec = Self::decrypt_aead(&kek, &wrapped, &nonce, b"nexus-vault-dek-master-v1")?;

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

    pub fn lock(&self) -> NexusResult<VaultStatus> {
        if let Ok(mut guard) = self.session.lock() {
            *guard = None; // Zeroizing<[u8; 32]> wipes memory on drop
        }
        self.logger.info("vault", "Private Vault locked manually.");
        self.status()
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_master_password: &str,
    ) -> NexusResult<VaultStatus> {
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
        OsRng.fill_bytes(&mut new_salt);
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
        let dek_vec = Self::decrypt_aead(
            &kek_rec,
            &wrapped_rec,
            &nonce_rec,
            b"nexus-vault-dek-recovery-v1",
        )?;

        let mut dek = Zeroizing::new([0u8; 32]);
        dek.copy_from_slice(&dek_vec);

        // Re-wrap DEK under new master password AND rotate recovery key
        let mut new_salt_master = [0u8; 16];
        OsRng.fill_bytes(&mut new_salt_master);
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
        OsRng.fill_bytes(&mut new_salt_rec);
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
            "Private Vault recovered successfully and recovery credentials rotated.",
        );
        Ok(VaultInitResponse {
            recovery_key: next_recovery_key,
            status: self.status()?,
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
        if input.data.title.trim().is_empty() {
            return Err(NexusError::Validation("Item title is required.".into()));
        }
        if input.category.trim().is_empty() {
            return Err(NexusError::Validation("Category is required.".into()));
        }

        self.with_active_dek(|dek| {
            let now = Utc::now().to_rfc3339();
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

            let aad = format!("nexus-vault-item-v1:{}:{}", id, input.category.trim());
            let serialized = Zeroizing::new(serde_json::to_vec(&input.data)?);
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
                let created = existing.unwrap_or_else(|| now.clone());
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
                data: input.data,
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

                let ct = B64
                    .decode(ct_b64)
                    .map_err(|_| NexusError::Crypto("Corrupted item ciphertext".into()))?;
                let nonce = B64
                    .decode(nonce_b64)
                    .map_err(|_| NexusError::Crypto("Corrupted item nonce".into()))?;
                let aad = format!("nexus-vault-item-v1:{}:{}", id, cat);

                let pt = Self::decrypt_aead(dek, &ct, &nonce, aad.as_bytes())
                    .map_err(|_| NexusError::Crypto(format!("Integrity check failed for item {}", id)))?;
                let data: VaultSecretPayload = serde_json::from_slice(&pt)?;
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
                chars.push(*cls.choose(&mut OsRng).expect("non-empty class"));
            }
        }

        while chars.len() < opts.length {
            chars.push(*pool.choose(&mut OsRng).expect("non-empty pool"));
        }
        chars.shuffle(&mut OsRng);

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

    pub fn export_encrypted_backup(
        &self,
        backup_password: &str,
        output_path: &std::path::Path,
    ) -> NexusResult<String> {
        if backup_password.chars().count() < 10 {
            return Err(NexusError::Validation(
                "Backup encryption passphrase must be at least 10 characters.".into(),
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
        };
        let plaintext = Zeroizing::new(serde_json::to_vec(&bundle)?);

        let mut salt = [0u8; 16];
        OsRng.fill_bytes(&mut salt);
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
    ) -> NexusResult<usize> {
        let meta = std::fs::metadata(backup_path)?;
        if meta.len() > 64 * 1024 * 1024 {
            return Err(NexusError::Validation(
                "Backup file exceeds maximum supported size (64 MiB).".into(),
            ));
        }
        let raw_bytes = std::fs::read(backup_path)?;
        let envelope: EncryptedBackupEnvelope = serde_json::from_slice(&raw_bytes)
            .map_err(|_| NexusError::Validation("Invalid .nxvault backup file format.".into()))?;

        if envelope.magic != "NEXUS-VAULT-BACKUP-V1" {
            return Err(NexusError::Validation(
                "Unsupported vault backup header.".into(),
            ));
        }
        if !(8_192..=262_144).contains(&envelope.argon2_m_cost)
            || !(1..=16).contains(&envelope.argon2_t_cost)
            || !(1..=16).contains(&envelope.argon2_p_cost)
        {
            return Err(NexusError::Validation(
                "Backup KDF parameters are out of safe bounds.".into(),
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

        let mut restored = 0usize;
        for item in bundle.items {
            self.upsert_item(VaultItemInput {
                id: Some(item.id),
                category: item.category,
                folder: item.folder,
                favorite: item.favorite,
                tags: item.tags,
                data: item.data,
            })?;
            restored += 1;
        }
        self.logger.info(
            "vault",
            &format!("Restored {} vault items from backup.", restored),
        );
        Ok(restored)
    }
}

#[cfg(test)]
mod tests {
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
                    custom_fields: HashMap::new(),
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
        assert!(vault
            .change_master_password("WrongCurrentPass!99", "RotatedMasterPass!2026")
            .is_err());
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
        assert!(vault.list_items(None, None, None, false).is_err());

        // Restore into clean DB
        let db2 = Database::open(&dir.path().join("vault_restored.db")).unwrap();
        let vault2 = VaultManager::new_for_test(db2, StructuredLogger::new(), 15);
        vault2.initialize("FreshVaultPass!2026").unwrap();
        let count = vault2
            .restore_encrypted_backup("BackupPassphrase#2026", &backup_file)
            .unwrap();
        assert_eq!(count, 1);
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
        assert!(vault2
            .restore_encrypted_backup("BackupPassphrase#2026", &dos_backup)
            .is_err());
    }
}
