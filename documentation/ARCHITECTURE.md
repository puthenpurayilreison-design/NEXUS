# NEXUS System Architecture

## 1. Architectural Principles

NEXUS is engineered around **strict separation of concerns** and **1:1 dual-shell parity**:

1. **`nexus-core` (Pure Rust Domain & Persistence Crate):**
   Contains 100% of business logic, cryptography, SQLite persistence, async transfer queues, conversion pipelines, QR encoding/decoding, and OS hardware telemetry. It has zero dependency on any specific windowing layer.
2. **`nexus-desktop` (Tauri 2 Native Desktop Shell — Windows 11/10 & macOS-ready):**
   Wraps `NexusEngine` inside `tauri::State<NexusEngine>` and exposes a single typed command (`nexus_rpc(cmd, args)`), rendering the embedded `web-bundle` via native WebView2 on Windows (and WKWebView when compiled on macOS).
3. **`nexus-host` (Axum Local Loopback & Preview Host):**
   Wraps the exact same `NexusEngine::dispatch(&cmd, args)` router over `/api/rpc`, plus sandboxed `/api/file` and `/api/browser-capture`, enabling headless Chromium E2E testing and browser-based Live Preview without duplicating or mocking a single line of backend code.
4. **`frontend` (React 18 + TypeScript + Tailwind CSS + Framer Motion):**
   Communicates exclusively through `nexusRpc<T>(cmd, args)` (`src/api/client.ts`), which auto-detects `window.__TAURI_INTERNALS__` at runtime and seamlessly switches between native Tauri IPC and relative HTTP `./api/rpc`.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│             React 18 + TypeScript "Liquid Glass" Frontend               │
│  Home │ Media │ Downloads │ Converter │ QR │ Vault │ Analyzer │ Settings│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ nexusRpc(cmd, args)
                ┌───────────────┴───────────────┐
                ▼                               ▼
   ┌─────────────────────────┐     ┌─────────────────────────┐
   │  nexus-desktop (Tauri 2)│     │   nexus-host (Axum)     │
   │  Windows WebView2 .exe  │     │ Local Loopback / Preview│
   └────────────┬────────────┘     └────────────┬────────────┘
                └───────────────┬───────────────┘
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        nexus-core (Rust Engine)                         │
│  ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌──────────┐ ┌─────────┐  │
│  │ downloader │ │ converter  │ │   media    │ │    qr    │ │  vault  │  │
│  └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └────┬─────┘ └────┬────┘  │
│        └──────────────┴──────────────┼─────────────┴────────────┘       │
│                                      ▼                                  │
│         SQLite 3 (WAL Mode, Foreign Keys, Bundled libsqlite3)           │
│       + Native OS Telemetry (sysinfo / Windows Registry /FFmpeg)        │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Persistence & Portable Mode Detection

On startup, `NexusEngine::init_default()` checks whether a `portable.marker` file exists alongside the executable (or `NEXUS_PORTABLE=1`):

- **Installed Mode (Default on Windows 11/10):**
  Data is stored under `%LOCALAPPDATA%\NEXUS\` (`nexus.db`, `Downloads\`, `Converted\`, `Backups\`).
- **Portable Mode (`portable.marker` present):**
  All state, databases, downloads, conversions, and encrypted backups are stored self-contained inside `.\data\` next to `NEXUS.exe`, leaving zero footprint in `%LOCALAPPDATA%` or the Windows Registry.

### SQLite Schema (`db.rs`)
- `settings`: JSON-serialized `AppSettings` with schema validation and clamping.
- `downloads`: Persistent transfer queue (`url`, `filename`, `final_path`, `status`, `downloaded_bytes`, `total_bytes`, `resumable`, `sha256`, `scheduled_at`). Interrupted active transfers are safely transitioned to `paused` on restart so `.part` byte ranges can be resumed.
- `media_history`: Completed/queued media inspection & extraction records.
- `conversions`: Batch conversion history, target format, preset, progress, and output file metadata.
- `qr_history`: Saved QR payloads, styling parameters, favorites flag, and safety status.
- `vault_meta`: Salt, Argon2id parameters, Master-KEK wrapped DEK, Recovery-KEK wrapped DEK, and encrypted custom categories.
- `vault_items`: Authenticated `XChaCha20-Poly1305` ciphertexts + 24-byte random nonces (zero plaintext titles, usernames, passwords, or notes in SQLite columns).
- `notifications`: Persistent in-app notification log.

---

## 3. Cross-Platform Readiness (Windows Now, macOS Ready)

Platform-specific operations in `nexus-core` are cleanly isolated behind `#[cfg(target_os = "...")]` gates:
- **Startup Apps (`analyzer.rs`):** Uses `winreg` (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`) on Windows, `~/Library/LaunchAgents/*.plist` on macOS, and `~/.config/autostart/*.desktop` on Linux.
- **File Explorer Integration (`lib.rs`):** Dispatches `explorer.exe /select,<path>` on Windows, `open -R <path>` on macOS, and `xdg-open` on Linux.
- **External Companion Tools (`converter.rs` / `media.rs`):** Searches `<exe_dir>/bin/` (with `.exe` suffix on Windows) before falling back to system `PATH`.
