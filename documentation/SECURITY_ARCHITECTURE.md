# NEXUS Security & Cryptographic Architecture

Up to date with **1.0.0.64**.

## 1. Core Security Principles

1. **Standard, Audited Primitives Only:** NEXUS never invents custom ciphers or ad-hoc hashing schemes. All cryptographic operations use audited RustCrypto crates (`argon2`, `chacha20poly1305`, `rand::rngs::OsRng`, `sha2`, `subtle`, `zeroize`).
2. **Zero Plaintext Secrets at Rest:** Neither the Master Password, the Emergency Recovery Key, nor any Vault item payload (`title`, `username`, `email`, `password`, `url`, `notes`, `custom_fields`) is ever written in plaintext to SQLite or log files.
3. **Explicit Memory Zeroization:** Master Keys, Recovery Keys, and the unlocked 256-bit Data Encryption Key (DEK) are wrapped in `Zeroizing<[u8; 32]>` and wiped from RAM immediately upon Vault lock, inactivity timeout, or drop.
4. **Honest Security Posture:** NEXUS does not claim external third-party security certifications that have not been formally obtained.

---

## 2. Private Vault Envelope Encryption Design (`vault.rs`)

NEXUS implements a two-tier **Envelope Encryption** architecture so users can rotate their Master Password or recover via their one-time Emergency Recovery Key without re-encrypting every record cleanly, while ensuring total cryptographic confidentiality:

```text
  Master Password ──► Argon2id(m=64MiB, t=3, p=4, salt_master) ──► Master KEK (256-bit)
                                                                          │
                                                    XChaCha20-Poly1305    ▼
                                                    Wraps/Unwraps ──► [ 256-bit Random DEK ]
                                                                          ▲
  Emergency Recovery Key ──► Argon2id(m=64MiB, t=3, p=4, salt_rec) ──► Recovery KEK (256-bit)
```

### Cryptographic Parameters
- **Key Derivation Function (KDF):** `Argon2id` v0x13 (`m_cost = 65,536 KiB` [64 MiB], `t_cost = 3` iterations, `p_cost = 4` lanes, 16-byte CSPRNG salt per KEK).
- **Authenticated Encryption (AEAD):** `XChaCha20-Poly1305` (256-bit key, 192-bit / 24-byte CSPRNG nonce per encryption operation, 128-bit Poly1305 authentication tag).
- **Associated Data (AAD):** Each `vault_items` ciphertext binds its `item_id` UTF-8 bytes as AEAD Associated Data (`Payload { msg, aad: id.as_bytes() }`), preventing cross-row ciphertext swapping attacks in SQLite.
- **Tamper Detection:** Any bit modification to `ciphertext`, `nonce`, or `id` causes Poly1305 tag verification to fail deterministically (`NexusError::Crypto`), refusing decryption.

### Recovery & Data-Loss Transparency
- During Vault initialization, NEXUS generates a high-entropy formatted **Emergency Recovery Key** (e.g., `NXRC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`) from `OsRng`.
- The UI enforces an explicit **acknowledgment gate** and offers a downloadable `.txt` Recovery Kit before entering the Vault.
- If a user loses **both** their Master Password and their Emergency Recovery Key, the 256-bit DEK cannot be recovered—there is no backdoor, telemetry server, or master key escrow.

### Encrypted `.nxvault` Backups
- Exporting a backup encrypts the full Vault snapshot with an independent Argon2id + XChaCha20-Poly1305 envelope keyed by a user-chosen backup password (`version: 1`, `magic: "NEXUS_VAULT_BACKUP"`), allowing safe archival or migration across machines.

---

## 3. Application-Wide Security Controls

- **Clipboard Hygiene:** Copying a sensitive Vault field starts a visible countdown timer in the top command bar (configurable `5–300s`, default `25s`) that automatically overwrites the system clipboard when it expires or when clicked immediately.
- **Auto-Lock on Inactivity:** Every Vault operation updates the last-activity timestamp; once `vault_auto_lock_minutes` elapses, `VaultManager` automatically zeroizes the in-memory DEK and locks the session.
- **Structured Log Secret Redaction (`logging.rs`):** All log messages pass through regex/key-value sanitization that redacts fields matching `password`, `master_password`, `secret`, `token`, `recovery_key`, or `NXRC-*` patterns before touching memory buffers or log files.
- **File Serving Path Sandbox (`nexus-host`):** `/api/file` canonicalizes requested paths, blocks `nexus.db*` unconditionally, and verifies the canonical path resides strictly inside configured NEXUS data/download/conversion/backup directories (`HTTP 403 Forbidden` on `/etc/passwd` or `..` traversal).
- **QR Unsafe URL Gate (`qr.rs` & `QrStudio.tsx`):** Scanned or generated URLs are inspected for cleartext `http://`, raw IPv4/IPv6 hosts, punycode (`xn--`) homograph domains, embedded `@` credentials, URL shorteners, and executableschemes (`javascript:`, `data:`), requiring explicit user confirmation before opening flagged URLs.
- **DRM & Access-Control Compliance (`media.rs`):** Inspects manifests and pages for Widevine, PlayReady, FairPlay, W3C EME key systems, `<ContentProtection>` tags, and HTTP `401/402/403` barriers, refusing protected streams without any bypass attempt.

## 4. Newer parts

- **NEXUS Security › Lock (`security.rs`):** files and folders sealed into one `.nxsafe` file. The key is Argon2id (256 MiB, 4 passes) of the password, with the SHA-256 of an optional key file as secret. The content is XChaCha20-Poly1305 in 1 MiB records; each record's nonce carries its index and kind, and the whole header is associated data, so a record cannot be changed, cut, reordered or moved to another file without the check failing. Not even the file name can be read without the password. The format is described at the top of `security.rs`.
- **NEXUS Security › Hide:** blur, pixelation and black boxes are burned into a new copy; PDFs come back flat (`pdf_images_merge`), so the hidden text is not left underneath.
- **API keys of your AI services (`services.rs`) and of Transfers/Alias:** kept only in the system keyring (`CredentialVault`), never written to the database and never sent back to the page.
- **Use from a phone (`phone.rs`, `nexus-host`):** off until the owner switches it on. A phone is paired once with a one-time code shown as a QR; it then holds a random key in a cookie, and only the SHA-256 of each key is saved in `phones.json`. `phone_guard_layer` lets in only those keys, and the `phone_*` commands are refused when they come from a phone.
- **NEXUS ImgWorkshop › BG Remover:** the IMG.LY model runs inside the app (Web Worker); the picture never leaves the computer.
- **Window buttons of Apple Classic (`window_act`):** only `close`, `minimize` and `zoom` of NEXUS's own window; nothing else can be asked.
