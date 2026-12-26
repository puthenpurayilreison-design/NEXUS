# NEXUS Security & Cryptographic Architecture

Up to date with **1.0.0.79**.

## 1. Core Security Principles

1. **Standard, Audited Primitives Only:** NEXUS never invents custom ciphers or ad-hoc hashing schemes. All cryptographic operations use audited RustCrypto crates (`argon2`, `chacha20poly1305`, `rand::rngs::OsRng`, `sha2`, `subtle`, `zeroize`).
2. **Zero Plaintext Secrets at Rest:** Neither the Master Password, the Emergency Recovery Key, nor any Vault item payload (`title`, `username`, `email`, `password`, `url`, `notes`, `custom_fields`, and since 1.0.0.79 the category, the folder and the tags) is ever written in plaintext to SQLite or log files.
3. **Explicit Memory Zeroization:** Master Keys, Recovery Keys, and the unlocked 256-bit Data Encryption Key (DEK) are wrapped in `Zeroizing<[u8; 32]>` and wiped from RAM immediately upon Vault lock, inactivity timeout, or drop. This covers the keys, not everything: while the Vault is open, the entries on the screen are also in the memory of the page.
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
- Exporting a backup encrypts the full Vault snapshot with an independent Argon2id + XChaCha20-Poly1305 envelope keyed by a user-chosen backup password (`version: 1`, `magic: "NEXUS-VAULT-BACKUP-V1"`), allowing safe archival or migration across machines.

---

## 3. Application-Wide Security Controls

- **Clipboard Hygiene:** Copying a sensitive Vault field starts a visible countdown timer in the top command bar (configurable `5–300s`, default `25s`) that automatically overwrites the system clipboard when it expires or when clicked immediately.
- **Auto-Lock on Inactivity:** Every Vault operation updates the last-activity timestamp; once `vault_auto_lock_minutes` elapses, a watching thread wipes the in-memory DEK and locks the session, even if nothing asks (before 1.0.0.79 it happened at the next command).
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

## 5. What came with 1.0.0.73

- **NEXUS Security › Metadata, Clean, Extract, AI check (`inspect/`):** a file is known by its first bytes, never by its name. Every length read from a file is checked against its end; archives, PDFs and CBOR have limits of depth and size. Nothing is sent anywhere. Clean always writes a new file: it is read again from nothing, compared with the one before (dots of a picture, packets of film and sound, text of a document) and searched for the words that were taken out; if picture, film, sound or text differ, the copy is not kept. A report leaves the values out unless the person asks for them.
- **Extract › Web page (`inspect/extract/web.rs`):** `http` and `https` only, without cookies or accounts, with our name in the user agent. `robots.txt` is asked first and obeyed; when it cannot be read because the site fails, NEXUS stops. Names are resolved by NEXUS, and an address of a private, local, link-local, shared or reserved network is refused before the connection and again after each of at most 6 redirects. At most 8 MB and 25 seconds. What the page says is shown as text and never run.
- **Seals (`inspect/c2pa.rs`):** "verified" means that the signature, the print of every statement and the print of the picture are right **and** the signer is on the list of the C2PA. With a wrong signature nothing is said about who is named in it. A seal that is kept online is told, not fetched.
- **2FA keys (`vault/codes.rs`):** part of the encrypted payload of the Vault; the six numbers are worked out in the engine. **Known leaks (`vault/leaks.rs`):** only when asked, five letters of the SHA-1 of each password go to Have I Been Pwned (k-anonymity) and the comparison happens here.
- **A whole copy of NEXUS (`copies.rs`):** one `.nxsafe` file, sealed as in Security › Lock; the keys of the services inside are sealed once more. The password for copies made by themselves lies in the system keyring. A copy is put back at the next start, before the database is opened; what was there is moved aside, not deleted.
- **Transfers with a password (`transfers/parcel.rs`, `share/open.html`):** the file is locked on this computer before it leaves, names included. The link carries where it lies after the `#`, which a browser never sends to a server; the password is not in it. The page opens it in the memory of the browser and may only talk to the services NEXUS sends to.
- **Nearby (`nearby.rs`):** closed until it is opened by hand, then only under a random address that the QR code says, and closed again 20 minutes after the last sign of the other device. It sees what was put there and nothing else; what comes in lands in one folder.
- **Archives (`unpack.rs`):** names cannot leave the folder, links are left out, the sizes an archive states are not believed, and the free space is asked first. 7-Zip, WinRAR and the `tar` of Windows are started by their whole path under *Program Files* or *System32*, never found through `PATH`. What comes out of a downloaded archive keeps the mark "from the internet".
- **Files given from outside (`given.rs`):** NEXUS may read exactly the files that were given to it; tools work on copies.
- **Phones:** commands about the window, the clipboard, the copies and the files of the computer are refused when they come from a phone (`only_here` in `nexus-host/src/main.rs`).
- **Photos no window opens (`pictures.rs`, `photo.rs`):** HEIC and TIFF are read by the engine, HEIC by FFmpeg through a file that is deleted at once, like the copy the page had brought. The Vault refuses HEIC: not even for a moment may a document lie open on the disk.
- **PDF passwords (`pdf_lock.rs`):** AES-256 (PDF 2.0, revision 6). The password is never kept or logged.

## 6. The Vault since 1.0.0.79: what it protects and what it does not

- **One door:** `open_session` in `vault.rs` is the only place where a session begins. It moves old entries to the new form in one transaction, empties the journal of the database and starts the thread that locks.
- **Place of an entry:** category, folder and tags lie inside the encrypted payload; the old columns say `sealed`. The names of your own categories are encrypted too.
- **Deleted things:** `secure_delete` overwrites them in the database and `settle()` empties the journal (WAL). On an SSD the drive itself may keep old blocks: nothing in a program can promise otherwise.
- **Copies:** written beside, flushed to the disk, read back and compared, then given their name. An interrupted copy never replaces a good one. What was damaged and left out is told.
- **Changing the password** seals the same data key again: it is quick and safe, but a copy made before still opens with the password it was made with.

**It protects against:** someone who has the file of the database or a copy of it, but not the password; a changed, swapped or cut entry; guessing at the window (delays after three mistakes).

**It does not protect against:** a program that is already on the computer while the Vault is open (it can read the memory, the screen and the keyboard); a weak master password tried offline, which Argon2id only makes slow; someone who sits down in front of an open Vault.

**Readable without the password:** how many entries and documents there are, their dates and which are favourites. Copies of the whole database made by an older NEXUS still show the old categories.

No encryption is unbreakable, and nobody from outside has examined this one.
