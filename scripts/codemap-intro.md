# NEXUS: map of the code

For any AI or person who opens this project for the first time. Sections 1–5 are written by hand; sections 6 and 7 are made from the code by `scripts/codemap.mjs` every time `./nexus check` runs, so the paths are always the ones that exist.

## 1. What NEXUS is, in one minute

A desktop toolbox for Windows (and Linux): media downloader, download manager, file converter, compressor, PDF studio, QR studio, encrypted password vault, system cleaner, PC analyzer, a local AI chat (Ollama), IPTV player, temporary mail and numbers. Everything runs on the user's computer.

It is two programs talking to each other:

```
 the page (React + TypeScript)                         the engine (Rust)
 application/frontend/src/                             application/backend/nexus-core/src/
   modules/MediaDownloader.tsx                           lib.rs  -> dispatch("media_download")
   nexusRpc('media_download', {...})  --- HTTP --->      media_jobs.rs, media_runner.rs ...
                                       /api/rpc          db.rs (SQLite), files on disk
                                           ^
                     application/backend/nexus-host/src/main.rs
                     serves the page on 127.0.0.1 and opens it in a WebView2 window
                     (win32_webview.rs). This is the NEXUS.exe that is released.
```

- The page never touches files or the network by itself: it asks the engine with `nexusRpc('command', args)`.
- The built page is committed in `application/frontend/web-bundle/` and embedded in the exe. Never edit it by hand: `./nexus check` rebuilds it.
- User data: `%LOCALAPPDATA%\NEXUS\` (installed) or `data\` beside the exe (portable). `NEXUS_DATA_DIR` changes it for tests.
- Version number: `application/backend/Cargo.toml` and `application/frontend/package.json`; `./nexus bump 1.0.0.X` changes every place at once.

## 2. Read in this order

| Time you have | Read |
|---|---|
| 5 minutes | this section 1, then `AGENTS.md` |
| 30 minutes | `ARENA.md` (Italian): commands, which file for which change, the look, tests, rules |
| to change a page | the row of that page in `ARENA.md` section 4, then the files in section 6 below with the same name |
| to change the engine | section 7 below: find the command the page uses, then `"command" =>` in `nexus-core/src/lib.rs` |
| to understand a decision | the comment at the top of the file, then `CHANGELOG.md` for that version. Not `archive/` |

Do not read `archive/`, `installers/`, `application/frontend/web-bundle/`, `node_modules/`, `target/`: they are big and say nothing about how the code works now.

## 3. One action from the click to the disk

| Action | Path |
|---|---|
| Run NEXUS Multibrain | `Agents.tsx` → `agents_run_start` (`auto: true`) → `agents/multibrain.rs` (team) → `agents/run.rs` (plan → steps in parallel → NEXUS checks → reviewers → answer) → draft PR only on `agents_action_approve` → `agents/github.rs` |
| Chat with an API model | `AiAssistant.tsx` model `api:<service>:<model>` → `ai_chat_stream` → `ai.rs` `stream_openai_compatible` (key from `agents/mod.rs` `chat_target`) |
| Send with Transfers | Completed download → `offerTransfer` → `Transfers.tsx` → `transfers_send` → staging or known output → `transfers/jobs.rs` (history) → `transfers.rs` (streaming) |
| Ask a science question | `AiAssistant.tsx` → `ai.rs` `run_parallel_tools` → `science::run_all` (exact tool + `data/science/*.json`) → `omnibrain_policy.rs` adds the expert rules → the model answers → `science/review.rs` rereads it → `omnibrain_verifier.rs` checks the numbers |
| Make a PDF searchable | `modules/pdf/SearchTab.tsx` → pdf.js draws each page → `utils/ocr.ts` (Tesseract in the page, `public/ocr/`) → `pdf_ocr_layer` → `ocr_layer.rs` puts invisible text under the pages |
| Download a video | `modules/MediaDownloader.tsx` (link, platform, options) → `media_inspect` → `media.rs` reads the page with yt-dlp and remembers it for 10 minutes → `media_download` → `media_jobs.rs` (queue) → `media_runner.rs` (runs yt-dlp and FFmpeg; `media_engine.rs` installs and updates them) → progress comes back through `state/activity.ts` → `island/sources.ts` shows it in the Dynamic Island |
| Download a file | `modules/DownloadManager.tsx` → `downloads_enqueue` → `downloader.rs` → `many.rs` when the server accepts several connections → `.part` file, then the final name and its SHA-256 |
| Convert or compress | `modules/FileConverter.tsx` / `UniversalCompressor.tsx` + `modules/files/` → `converter_batch_enqueue` / `compressor_batch_enqueue` → `converter.rs`, `compressor.rs`, `pictures.rs`, `documents.rs`, `archives.rs`; video through `ffmpeg.rs` (graphics card first, processor if it refuses) |
| Ask NEXUS AI | `modules/AiAssistant.tsx` → `api/aiService.ts` → POST `/api/ai/chat/stream` (`nexus-host/src/main.rs`) → `ai.rs` talks to Ollama; `omnibrain_router.rs` decides whether an exact tool is enough by itself, `calc.rs`, `units.rs`, `science/`, `code_audit.rs` and `omnibrain_tools.rs` are the tools, `omnibrain_policy.rs` limits the thinking, `omnibrain_verifier.rs` checks the answer against the tools |
| Save a password | `modules/vault/Editor.tsx` → `vault_upsert_item` → `vault.rs` (Argon2id key, XChaCha20-Poly1305 per entry) → `db.rs`. Nothing readable is stored |
| Look for viruses | `modules/VirusTotal.tsx` → `virus_check` (files) or `virus_sweep` (this computer) → `virus.rs`: signs in the file, its signature, Windows Defender without touching anything, then CIRCL and VirusTotal with the fingerprint alone. `virus_send` uploads one file after a yes, `virus_bin` moves one to the Recycle Bin |
| Clean the disk | `modules/SystemCleaner.tsx` → `cleaner_scan` → `cleaner_execute_trash` → `cleaner.rs`, safe files for good, your own to the Recycle Bin with undo |
| Use from the iPhone | Settings › Phone (`modules/settings/PhonePanel.tsx`) switches `phone_access` on → `watch_phone_door` in `nexus-host/src/main.rs` opens a second door on the Wi-Fi (port 4777) → the QR holds `/pair?code=…` → `phone.rs` gives the phone a key in a cookie → `phone_guard_layer` lets in only those keys. The page knows it is on a phone from `utils/phone.ts`; its look is `styles/phone.css` |
| A message at the top | anything → `island.alert({ kind, title })` from `island/index.ts` → `engine.ts` (queue, priority) → `IslandView.tsx` |

## 4. Rules the code depends on

1. The page asks, the engine does. No file or network access from the page.
2. Never invent numbers: percentages, speeds, qualities and formats shown are the ones the engine measured or the source offers.
3. Motion follows only the NEXUS setting: `isMotionDisabled()` in TypeScript, `html[data-user-motion-off='true']` in CSS. Nothing moves forever at rest (test `quiet`).
4. Gold theme: no blur anywhere. Glass effects only for `[data-nexus-theme='glassmorphism']`. Every page must look right in all four themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark. With Tailwind 4 our style sheets sit in the same `utilities` layer as the Tailwind classes (`nexusLayer` in `vite.config.ts`), so the more precise rule wins.
5. Use the ready pieces for the look (`ARENA.md` section 5): `Win`, `GlassButton`, `GlassModal`, `SegmentedGlassBar`, `ActionMenu`, `.nx-tile`, `island`. Colours from the CSS variables, not written by hand.
6. Deleted files go to the Recycle Bin; only what the engine itself found safe (GREEN in `cleaner.rs`) is deleted for good, never as a fallback.
7. NEXUS answers this computer only, unless the owner switches on Settings › Phone; then only paired phones get in (`phone.rs`). Never open it to the network any other way.
8. No DRM, paywalls or private content. No secrets in the repository: it is public.
9. New text of the app in plain, short English.

## 5. How to check a change

| Command | What it does | Needs |
|---|---|---|
| `./nexus check` | types, build of the page, this map | Node |
| `./nexus demo` | the app with made-up data on port 4173 | Node |
| `./nexus test <name>` | one browser test against the real engine (names in `ARENA.md` section 6) | Rust and Chrome |
| `cd application/backend && cargo test -p nexus-core --lib` | the engine tests (about 330) | Rust |
| `./nexus ship "msg"` then `./nexus wait` | GitHub compiles, tests, takes pictures and sends the result back | git |
| `./nexus release "msg"` then `./nexus wait` | the exe, the installers and the Releases page | git |

`./nexus find <word>` searches the guide and the code at once.
