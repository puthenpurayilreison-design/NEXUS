# NEXUS System Architecture

Up to date with **1.0.0.65**. The program that is released is `nexus-host` (section 4); `nexus-desktop` (Tauri) is kept in the workspace but not shipped.

## 1. Architectural Principles

NEXUS is engineered around **strict separation of concerns** and **1:1 dual-shell parity**:

1. **`nexus-core` (Pure Rust Domain & Persistence Crate):**
   Contains 100% of business logic, cryptography, SQLite persistence, async transfer queues, conversion pipelines, QR encoding/decoding, and OS hardware telemetry. It has zero dependency on any specific windowing layer.
2. **`nexus-desktop` (Tauri 2 Native Desktop Shell — Windows 11/10 & macOS-ready):**
   Wraps `NexusEngine` inside `tauri::State<NexusEngine>` and exposes a single typed command (`nexus_rpc(cmd, args)`), rendering the embedded `web-bundle` via native WebView2 on Windows (and WKWebView when compiled on macOS).
3. **`nexus-host` (Axum Local Loopback & Preview Host):**
   Wraps the exact same `NexusEngine::dispatch(&cmd, args)` router over `/api/rpc`, plus sandboxed `/api/file` and `/api/browser-capture`, enabling headless Chromium E2E testing and browser-based Live Preview without duplicating or mocking a single line of backend code.
4. **`frontend` (React 19 + TypeScript 7 + Vite 8 + Tailwind CSS 4 + Framer Motion):**
   Communicates exclusively through `nexusRpc<T>(cmd, args)` (`src/api/client.ts`), which auto-detects `window.__TAURI_INTERNALS__` at runtime and seamlessly switches between native Tauri IPC and relative HTTP `./api/rpc`.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│             React 19 + TypeScript "Liquid Glass" Frontend               │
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
  All state, databases, downloads, conversions, and encrypted backups are stored self-contained inside `.\NEXUS-Data\` next to `NEXUS.exe`, leaving zero footprint in `%LOCALAPPDATA%` or the Windows Registry.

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

---

## 4. What the released program is (1.0.0.65)

The installers contain **`nexus-host`**: it serves the page on this computer only and opens it in its own WebView2 window (`win32_webview.rs`). `nexus-desktop` (Tauri) is kept in the workspace but is not what is released.

### Newer parts of the engine (`nexus-core/src/`)

| File | What it does |
|---|---|
| `many.rs` | One file over several connections: pieces, notes beside the `.part` file, resume, one speed limit for all of them. If the server refuses ranges it goes back to one connection |
| `compressor.rs` | ZIP entries and the pictures of a PDF are worked on by every core, and written in order |
| `media_runner.rs`, `media.rs` | What was read about a link is kept for ten minutes and given back to yt-dlp; if it has expired the link is read again |
| `security.rs` | NEXUS Security: Lock writes `.nxsafe` files (XChaCha20-Poly1305, Argon2id 256 MB, optional key file; the format is described at the top of the file); Hide saves redacted copies |
| `transfers.rs`, `transfers/jobs.rs` | NEXUS Transfers: streams a file to Litterbox or Pixeldrain with its SHA-256, keeps the history, cancels and resumes |
| `services.rs` | NEXUS AI › My AIs: your own AI services; the API keys stay in the system keyring and never go back to the page |
| `science/` | exact tools of NEXUS AI (maths, chemistry, physics, IT, biology) with their reference data in `data/science/` |
| `settings.rs` | `REGISTERED_THEMES`: `nexus`, `glassmorphism`, `gold`, `classic` (Apple Classic). A theme the engine does not know is refused |
| `ai.rs`, `omnibrain_*.rs` | The question goes to the model with exact results from local tools. Thinking has its own room and is stopped when it repeats itself; the answer is then written from its notes. The verifier compares the tools' results with the answer |

### Newer parts of the page (`frontend/src/`)

| File | What it does |
|---|---|
| `island/` | The Dynamic Island. `engine.ts` is a plain queue without React: priorities, merging of the same message, a digest for bursts. `IslandView.tsx` draws one message with springs (`spring.ts`), changing only `transform`, `opacity` and the outline |
| `modules/media/StageScene.tsx`, `styles/media-stage.css` | The shelf of the Media Downloader: five cards that change place and shape with the site. Only transforms and CSS; nothing is drawn while nothing changes |
| `components/Win.tsx`, `styles/shell.css` | The window pattern shared by AI, Vault, Temp Mail, Temp Number and QR Studio |
| `components/GlassUI.tsx` | `GlassModal` does not close by accident while it holds something written |
| `theme/themeRegistry.ts` | The four themes (NEXUS, Glassmorphism, Gold, Apple Classic), each light and dark: colours, glass, blur and chart palettes. `styles/classic.css` adds the Apple Classic look (system greys, macOS blue, line icons, no glows) |
| `vite.config.ts` (`nexusLayer`) | Tailwind 4 puts its classes in CSS layers; `nexusLayer` puts our own style sheets in the same `utilities` layer, so the more precise rule wins and a utility like `absolute` is never beaten by a loose selector of ours |
| `livingArt/` | The round scenes of the Home (Canvas 2D, one class per scene in `scenes/`, registered in `laTypes.ts`, `scenes/index.ts` and `nvt/nvtPhaseGraphs.ts`): 14 scenes, from the Moon and jellyfish to the koi pond, humpback, starlings, night forest, crystal and the Stardust galaxy |
| `modules/imgworkshop/` | BG Remover (IMG.LY model in a Web Worker, WebGPU when present) and Poster Studio (Fabric.js) |
| `components/WindowLights.tsx` | The red/yellow/green window buttons of Apple Classic, only in the native Windows window; they ask the engine `window_act` (`close`, `minimize`, `zoom`) |
