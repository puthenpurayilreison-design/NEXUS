//! OS-Backed Secret & Session Credential Vault for TEMP MAIL.
//!
//! Security Guarantees:
//! - On Windows: Uses Windows Credential Manager (`Advapi32.dll` `CredWriteW` / `CredReadW` /
//!   `CredDeleteW` / `CredFree` with `CRED_TYPE_GENERIC`, `CRED_PERSIST_LOCAL_MACHINE`),
//!   falling back to an installation-keyed `XChaCha20-Poly1305` sealed vault file if the
//!   current Windows token lacks a user credential profile.
//! - On Linux/macOS: Seals secrets inside an `0600` `XChaCha20-Poly1305` encrypted file
//!   keyed by an `0600` CSPRNG installation master key outside SQLite.
//! - Secrets implement `ZeroizeOnDrop`, custom redacted `Debug`, and are NEVER serialized
//!   to React, logs, or SQLite columns.

use crate::error::{NexusError, NexusResult};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

#[derive(Clone, Default, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct MailboxSecret {
    /// Account password (e.g., Mail.tm / Mail.gw re-authentication password).
    #[serde(default)]
    pub password: String,
    /// Bearer / session token (e.g., Mail.tm JWT or Guerrilla `sid_token`).
    #[serde(default)]
    pub auth_token: String,
    /// Provider session identifier (e.g., DropMail `sessionId`).
    #[serde(default)]
    pub session_id: String,
    /// Cryptographic restore key (e.g., DropMail `restoreKey` to recover expired sessions).
    #[serde(default)]
    pub restore_key: String,
    /// Provider-specific address identifier (e.g., DropMail `addressId`).
    #[serde(default)]
    pub remote_address_id: String,
}

impl fmt::Debug for MailboxSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MailboxSecret")
            .field("has_password", &!self.password.is_empty())
            .field("has_auth_token", &!self.auth_token.is_empty())
            .field("has_session_id", &!self.session_id.is_empty())
            .field("has_restore_key", &!self.restore_key.is_empty())
            .finish()
    }
}

#[derive(Clone)]
pub struct CredentialVault {
    master_key_path: PathBuf,
    vault_file_path: PathBuf,
    lock: Arc<Mutex<()>>,
}

impl CredentialVault {
    pub fn new(data_dir: &Path) -> NexusResult<Self> {
        std::fs::create_dir_all(data_dir)?;
        Ok(Self {
            master_key_path: data_dir.join("tempmail_master.key"),
            vault_file_path: data_dir.join("tempmail.keyring.enc"),
            lock: Arc::new(Mutex::new(())),
        })
    }

    pub fn backend_label(&self) -> &'static str {
        #[cfg(target_os = "windows")]
        {
            "Windows Credential Manager (Advapi32 DPAPI)"
        }
        #[cfg(not(target_os = "windows"))]
        {
            "OS-Protected XChaCha20-Poly1305 Sealed Keyring (0600)"
        }
    }

    pub fn put_secret(&self, key: &str, value: &str) -> NexusResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NexusError::Crypto("Keyring mutex poisoned".into()))?;

        #[cfg(target_os = "windows")]
        {
            let target = format!("NEXUS:TempMail:{}", key);
            if win32_cred::write_generic_secret(&target, value).is_ok() {
                return Ok(());
            }
        }

        let mut map = self.load_sealed_map()?;
        map.insert(key.to_string(), value.to_string());
        let res = self.save_sealed_map(&map);
        for (_, mut v) in map {
            v.zeroize();
        }
        res
    }

    pub fn get_secret(&self, key: &str) -> NexusResult<Option<Zeroizing<String>>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NexusError::Crypto("Keyring mutex poisoned".into()))?;

        #[cfg(target_os = "windows")]
        {
            let target = format!("NEXUS:TempMail:{}", key);
            if let Ok(Some(val)) = win32_cred::read_generic_secret(&target) {
                return Ok(Some(val));
            }
        }

        let mut map = self.load_sealed_map()?;
        let found = map.remove(key).map(Zeroizing::new);
        for (_, mut v) in map {
            v.zeroize();
        }
        Ok(found)
    }

    pub fn delete_secret(&self, key: &str) -> NexusResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| NexusError::Crypto("Keyring mutex poisoned".into()))?;

        #[cfg(target_os = "windows")]
        {
            let target = format!("NEXUS:TempMail:{}", key);
            let _ = win32_cred::delete_generic_secret(&target);
        }

        let mut map = self.load_sealed_map()?;
        if let Some(mut old) = map.remove(key) {
            old.zeroize();
            let _ = self.save_sealed_map(&map);
        }
        for (_, mut v) in map {
            v.zeroize();
        }
        Ok(())
    }

    pub fn has_secret(&self, key: &str) -> bool {
        self.get_secret(key)
            .ok()
            .flatten()
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    }

    /// Every secret, as the JSON of a map: only for a copy of NEXUS, which closes it at once (`copies.rs`).
    pub(crate) fn all(&self) -> NexusResult<Zeroizing<Vec<u8>>> {
        let _guard = self.lock.lock().map_err(|_| NexusError::Crypto("Keyring mutex poisoned".into()))?;
        #[allow(unused_mut)]
        let mut map = self.load_sealed_map()?;
        #[cfg(target_os = "windows")]
        for name in win32_cred::names("NEXUS:TempMail:") {
            if let (Some(key), Ok(Some(value))) = (name.strip_prefix("NEXUS:TempMail:"), win32_cred::read_generic_secret(&name)) {
                map.insert(key.to_string(), value.to_string());
            }
        }
        let json = Zeroizing::new(serde_json::to_vec(&map)?);
        for (_, mut v) in map {
            v.zeroize();
        }
        Ok(json)
    }
    /// The other way round. How many there were.
    pub(crate) fn put_all(&self, json: &[u8]) -> NexusResult<usize> {
        let map: HashMap<String, String> = serde_json::from_slice(json)?;
        let n = map.len();
        for (key, mut value) in map {
            let done = self.put_secret(&key, &value);
            value.zeroize();
            done?;
        }
        Ok(n)
    }
    /// Closes something with the key of this computer, for a moment on its disk.
    pub(crate) fn shut(&self, what: &[u8]) -> NexusResult<Vec<u8>> {
        crate::security::close_small(&*self.load_or_create_master_key()?, what)
    }
    pub(crate) fn unshut(&self, closed: &[u8]) -> NexusResult<Zeroizing<Vec<u8>>> {
        crate::security::open_small(&*self.load_or_create_master_key()?, closed)
    }

    pub fn put_mailbox_secret(&self, mailbox_id: &str, secret: &MailboxSecret) -> NexusResult<()> {
        let json = Zeroizing::new(serde_json::to_string(secret)?);
        self.put_secret(&format!("mbx:{}", mailbox_id), &json)
    }

    pub fn get_mailbox_secret(&self, mailbox_id: &str) -> NexusResult<Option<MailboxSecret>> {
        let Some(raw) = self.get_secret(&format!("mbx:{}", mailbox_id))? else {
            return Ok(None);
        };
        let parsed: MailboxSecret = serde_json::from_str(&raw)
            .map_err(|e| NexusError::Crypto(format!("Corrupt mailbox credential entry: {}", e)))?;
        Ok(Some(parsed))
    }

    pub fn delete_mailbox_secret(&self, mailbox_id: &str) -> NexusResult<()> {
        self.delete_secret(&format!("mbx:{}", mailbox_id))
    }

    fn load_or_create_master_key(&self) -> NexusResult<Zeroizing<[u8; 32]>> {
        if self.master_key_path.exists() {
            let bytes = Zeroizing::new(std::fs::read(&self.master_key_path)?);
            if bytes.len() == 32 {
                let mut key = Zeroizing::new([0u8; 32]);
                key.copy_from_slice(&bytes);
                return Ok(key);
            }
        }
        let mut key = Zeroizing::new([0u8; 32]);
        crate::os_rng().fill_bytes(&mut *key);
        write_restricted_file(&self.master_key_path, &*key)?;
        Ok(key)
    }

    fn load_sealed_map(&self) -> NexusResult<HashMap<String, String>> {
        if !self.vault_file_path.exists() {
            return Ok(HashMap::new());
        }
        let raw = std::fs::read(&self.vault_file_path)?;
        if raw.len() < 24 + 16 {
            return Ok(HashMap::new());
        }
        let key_bytes = self.load_or_create_master_key()?;
        let cipher = XChaCha20Poly1305::new(&Key::try_from(&(&*key_bytes)[..]).expect("32 bytes"));
        let nonce = &XNonce::try_from(&(&raw[..24])[..]).expect("24 bytes");
        let plaintext = Zeroizing::new(
            cipher
                .decrypt(nonce, &raw[24..])
                .map_err(|_| NexusError::Crypto("Failed to unseal TempMail keyring".into()))?,
        );
        let parsed: HashMap<String, String> = serde_json::from_slice(&plaintext)
            .map_err(|e| NexusError::Crypto(format!("Invalid TempMail keyring payload: {}", e)))?;
        Ok(parsed)
    }

    fn save_sealed_map(&self, map: &HashMap<String, String>) -> NexusResult<()> {
        let key_bytes = self.load_or_create_master_key()?;
        let cipher = XChaCha20Poly1305::new(&Key::try_from(&(&*key_bytes)[..]).expect("32 bytes"));
        let mut nonce_bytes = [0u8; 24];
        crate::os_rng().fill_bytes(&mut nonce_bytes);
        let plaintext = Zeroizing::new(serde_json::to_vec(map)?);
        let ciphertext = cipher
            .encrypt(
                &XNonce::try_from(&(&nonce_bytes)[..]).expect("24 bytes"),
                plaintext.as_slice(),
            )
            .map_err(|_| NexusError::Crypto("Failed to seal TempMail keyring".into()))?;
        let mut out = Vec::with_capacity(24 + ciphertext.len());
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ciphertext);
        write_restricted_file(&self.vault_file_path, &out)?;
        Ok(())
    }
}

fn write_restricted_file(path: &Path, data: &[u8]) -> NexusResult<()> {
    let tmp = path.with_extension("tmp");
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&tmp, data)?;
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(target_os = "windows")]
mod win32_cred {
    use super::*;
    use core::ffi::c_void;
    use std::ptr::null_mut;

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    struct FILETIME {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    struct CREDENTIALW {
        flags: u32,
        cred_type: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: FILETIME,
        credential_blob_size: u32,
        credential_blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn CredWriteW(credential: *const CREDENTIALW, flags: u32) -> i32;
        fn CredReadW(
            target_name: *const u16,
            cred_type: u32,
            flags: u32,
            credential: *mut *mut CREDENTIALW,
        ) -> i32;
        fn CredDeleteW(target_name: *const u16, cred_type: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut c_void);
        fn CredEnumerateW(filter: *const u16, flags: u32, count: *mut u32, credentials: *mut *mut *mut CREDENTIALW) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write_generic_secret(target: &str, secret: &str) -> Result<(), String> {
        let mut target_w = to_wide(target);
        let mut user_w = to_wide("NEXUS-TempMail");
        let mut blob = Zeroizing::new(secret.as_bytes().to_vec());
        let cred = CREDENTIALW {
            flags: 0,
            cred_type: CRED_TYPE_GENERIC,
            target_name: target_w.as_mut_ptr(),
            comment: null_mut(),
            last_written: FILETIME {
                dw_low_date_time: 0,
                dw_high_date_time: 0,
            },
            credential_blob_size: blob.len() as u32,
            credential_blob: blob.as_mut_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: null_mut(),
            target_alias: null_mut(),
            user_name: user_w.as_mut_ptr(),
        };
        let ok = unsafe { CredWriteW(&cred, 0) };
        if ok == 0 {
            let code = unsafe { GetLastError() };
            return Err(format!("CredWriteW failed ({})", code));
        }
        Ok(())
    }

    pub fn read_generic_secret(target: &str) -> Result<Option<Zeroizing<String>>, String> {
        let target_w = to_wide(target);
        let mut pcred: *mut CREDENTIALW = null_mut();
        let ok = unsafe { CredReadW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0, &mut pcred) };
        if ok == 0 {
            let code = unsafe { GetLastError() };
            if code == ERROR_NOT_FOUND {
                return Ok(None);
            }
            return Err(format!("CredReadW failed ({})", code));
        }
        let result = unsafe {
            let cred_ref = &*pcred;
            let bytes = if cred_ref.credential_blob.is_null() || cred_ref.credential_blob_size == 0
            {
                Vec::new()
            } else {
                std::slice::from_raw_parts(
                    cred_ref.credential_blob,
                    cred_ref.credential_blob_size as usize,
                )
                .to_vec()
            };
            CredFree(pcred as *mut c_void);
            let mut zbytes = Zeroizing::new(bytes);
            let s = String::from_utf8_lossy(&zbytes).into_owned();
            zbytes.zeroize();
            Zeroizing::new(s)
        };
        Ok(Some(result))
    }

    /// The names of those that begin so.
    pub fn names(begin: &str) -> Vec<String> {
        let filter = to_wide(&format!("{begin}*"));
        let (mut n, mut list) = (0u32, null_mut::<*mut CREDENTIALW>());
        if unsafe { CredEnumerateW(filter.as_ptr(), 0, &mut n, &mut list) } == 0 || list.is_null() {
            return vec![];
        }
        unsafe {
            let names = std::slice::from_raw_parts(list, n as usize)
                .iter()
                .filter_map(|c| {
                    let at = (**c).target_name;
                    if at.is_null() {
                        return None;
                    }
                    let len = (0..).take_while(|i| *at.add(*i) != 0).count();
                    Some(String::from_utf16_lossy(std::slice::from_raw_parts(at, len)))
                })
                .collect();
            CredFree(list as *mut c_void);
            names
        }
    }

    pub fn delete_generic_secret(target: &str) -> Result<(), String> {
        let target_w = to_wide(target);
        let ok = unsafe { CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok == 0 {
            let code = unsafe { GetLastError() };
            if code != ERROR_NOT_FOUND {
                return Err(format!("CredDeleteW failed ({})", code));
            }
        }
        Ok(())
    }
}
