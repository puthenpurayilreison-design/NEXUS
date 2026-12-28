# NEXUS System Architecture

Up to date with **1.0.0.81**.

## 1. The parts

What does the work, what draws it and what opens the window are kept apart:

1. **`nexus-core` (Rust, `application/backend/nexus-core/`):**
   all the work: files, downloads, conversions, cryptography, SQLite, the readings of the computer, NEXUS AI. It knows no window and no page.
2. **`nexus-host` (Rust, Axum, `application/backend/nexus-host/`):**
   the program that is released. It serves the page and the commands (`/api/rpc`, plus `/api/file` and `/api/browser-capture`) on this computer only, `127.0.0.1`, and opens the page in a window of its own: WebView2 on Windows (`win32_webview.rs`), the browser of the user elsewhere. The tests drive the same program with a Chromium without a window.
3. **`frontend` (React 19, TypeScript 7, Vite 8, Tailwind CSS 4, Framer Motion, `application/frontend/`):**
   the page. It asks for everything with `nexusRpc<T>(cmd, args)` (`src/api/client.ts`), over HTTP to the program that served it.

The second window made with Tauri (`nexus-desktop`), which was never released, was taken out in 1.0.0.81.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│             React 19 + TypeScript "Liquid Glass" Frontend               │
│  Home │ Media │ Downloads │ Converter │ QR │ Vault │ Analyzer │ Settings│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ nexusRpc(cmd, args)
                                ▼
                 ┌─────────────────────────────┐
                 │      nexus-host (Axum)      │
                 │  127.0.0.1, WebView2 window │
                 └──────────────┬──────────────┘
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
- **Startup Apps (`analyzer.rs`):** Reads the registry (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`) on Windows, `~/Library/LaunchAgents/*.plist` on macOS, and `~/.config/autostart/*.desktop` on Linux.
- **File Explorer Integration (`lib.rs`):** Dispatches `explorer.exe /select,<path>` on Windows, `open -R <path>` on macOS, and `xdg-open` on Linux.
- **External Companion Tools (`converter.rs` / `media.rs`):** Searches `<exe_dir>/bin/` (with `.exe` suffix on Windows) before falling back to system `PATH`.

---

## 4. The window of Windows (`nexus-host/src/win32_webview.rs`)

One thread owns the window and the WebView2 inside it; the rest of the program speaks to it with messages (`WM_APP_…`). What it looks after:

- links to other sites open in the browser of the user, never in the window (`is_internal_app_uri` in `main.rs`);
- what the page shows whole (a channel, a count) gets the whole screen, and the window comes back as it was (`whole_screen`);
- out of sight the page draws nothing and gives its memory back; if the program that draws it dies, it is opened again;
- the icon beside the clock, the progress in the taskbar, the keys that open NEXUS from any program, files handed over by a second start.

### Newer parts of the engine (`nexus-core/src/`)

| File | What it does |
|---|---|
| `many.rs` | One file over several connections: pieces, notes beside the `.part` file, resume, one speed limit for all of them. If the server refuses ranges it goes back to one connection |
| `compressor.rs` | ZIP entries and the pictures of a PDF are worked on by every core, and written in order |
| `media_runner.rs`, `media.rs` | What was read about a link is kept for ten minutes and given back to yt-dlp; if it has expired the link is read again |
| `security.rs` | NEXUS Security: Lock writes `.nxsafe` files (XChaCha20-Poly1305, Argon2id 256 MB, optional key file; the format is described at the top of the file); Hide saves redacted copies |
| `transfers.rs`, `transfers/jobs.rs` | NEXUS Transfers: streams a file to Litterbox or Pixeldrain with its SHA-256, keeps the history, cancels and resumes |
| `services.rs` | NEXUS AI › My AIs: your own AI services; the API keys stay in the system keyring and never go back to the page |
| `science/` | exact tools of NEXUS AI (maths, chemistry, physics, IT, biology; `daily.rs`: batteries, consumption, downloads; `field.rs`: the field a question belongs to) with their reference data in `data/science/`. What a tool says is shown as checked, and for a short question it is the whole answer: so it says something only when it has understood every quantity (`Ask` in `mod.rs` reads numbers and units once for all of them), else nothing. `tests.rs` has the questions that must get no answer |
| `calc.rs`, `units.rs`, `quantities.rs` | the calculator (exact fractions, numbers written in Italian or in English), the conversions, and quantities multiplied or divided with their units ("12 kWh / 350 W") |
| `code_audit.rs` | code read without running it, by the rules of its own language; a language it does not know gets no verdict |
| `settings.rs` | `REGISTERED_THEMES`: `nexus`, `glassmorphism`, `gold`, `classic` (Apple Classic). A theme the engine does not know is refused |
| `ai.rs`, `omnibrain_*.rs` | The question goes to the model with exact results from local tools. Thinking has its own room and is stopped when it repeats itself; the answer is then written from its notes. The verifier compares the tools' results with the answer: what the answer said wrong or left out is added under the title "Checked by NEXUS", which the page draws as a box of its own, and "checked" is said only when something was compared. `omnibrain_picture.rs` measures the pictures of a question |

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
