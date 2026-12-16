# NEXUS — Ultimate PC Toolbox

**Version:** `1.0.0`  
**Target Platform:** Windows 11 & Windows 10 (64-bit `x86_64-pc-windows-msvc`), architected for cross-platform macOS/Linux portability  
**Stack:** Tauri 2 • Rust (`nexus-core`) • React 18 + TypeScript • Tailwind CSS • Framer Motion • SQLite (WAL) • Argon2id + XChaCha20-Poly1305 • FFmpeg

---

## Overview

**NEXUS** is an all-in-one desktop utility suite designed with an Apple-inspired **Liquid Glass** interface—combining translucent frosted depth, subtle specular borders, Dark and Light modes, customizable accent palettes, and reduced-motion accessibility.

Instead of scattering everyday workflows across risky ad-laden websites or dozens of single-purpose utilities, NEXUS unifies eleven cohesive, locally persistent modules backed by a single memory-safe Rust engine (`nexus-core`):

| # | Module | Key Capabilities |
|---|---|---|
| 1 | **Home Dashboard** | Live CPU/GPU/RAM/Storage telemetry, rolling throughput sparklines, active download & Vault status, recent files, customizable widget order & visibility |
| 2 | **NEXUS AI (Local Qwen 3.5)** | Dedicated local **Ollama** (`http://localhost:11434`) studio strictly filtered to locally installed **Qwen 3.5** models (`huihui_ai/qwen3.5-abliterated:9b`, `qwen3.5:*`), `/api/show` capability inspection, token-by-token NDJSON streaming, collapsible `Thinking` panels, vision image & PDF/text attachments, syntax-highlighted code blocks (Copy, Save, confirmed isolated zero-network sandbox), VRAM load/unload (`keep_alive`), and SQLite conversation persistence |
| 3 | **Universal Media Downloader** | Zero-login public URL routing (**YouTube, TikTok, Instagram, Facebook, X**, direct/OpenGraph streams), **Playlist & Multi-Video Picker** (selective checkboxes, Select/Deselect All, bounded-concurrency queue with live `0–100%` progress), FFmpeg audio extraction, strict DRM & access-control compliance |
| 4 | **Advanced Download Manager** | Concurrent async HTTP transfers, RFC 7233 `Range` pause/resume with `.part` staging, token-bucket speed caps, scheduling, automatic SHA-256 verification, browser bookmarklet helper |
| 5 | **Universal File Converter** | 26 formats across **Video** (`MP4, MKV, MOV, AVI, WEBM`), **Audio** (`MP3, WAV, FLAC, AAC, OGG, M4A`), **Images** (`JPG, JPEG, PNG, WEBP, AVIF, BMP, TIFF, SVG`), **Documents** (`PDF, TXT, CSV, DOCX`), and **Archives** (`ZIP, 7Z, TAR`) with live progress, cancellation & rich output preview |
| 6 | **Universal Compressor** | *"Everything Compression"* for **PDFs**, **Images** (`JPG, PNG, WebP`), **Videos** (`MP4, MOV, WebM`), and **Archives / Folders** (`ZIP`) with *High Quality*, *Balanced*, and *Smallest Size* presets, Before/After size savings comparison, and instant download |
| 7 | **PDF Studio Suite** | 100% local 5-tool PDF workstation: **(1) Compress PDF** (*High Quality / Balanced / Smallest Size* stream & image optimization), **(2) Images to PDF** (drag-reorder, 90° rotation, A4/Letter/Fit, margins), **(3) Merge & Split PDFs** (live `pdfjs-dist` thumbnails, page reorder/delete, custom range split & ZIP), **(4) PDF to Images** (`72 / 150 / 300 DPI` `PNG/JPG/WebP` + ZIP), and **(5) Watermark & Clean** (vector diagonal/tiled/header/footer text or logo stamp + hidden Info/XMP metadata scrubber) |
| 8 | **QR Studio** | 6 QR payload builders (`URL, Text, Wi-Fi, Email, vCard Contact, Phone`), custom colors, `square`/`rounded`/`dots` module styles, center logo overlay, pre-export `rqrr` decode verification, `PNG/SVG/PDF` export, image & webcam scanning, unsafe URL warning gate |
| 9 | **Private Vault (PC Vault)** | Zero-plaintext local secret storage using **Argon2id** (`64 MiB, t=3, p=4`) + **256-bit XChaCha20-Poly1305 AEAD**, envelope-wrapped DEK with one-time Emergency Recovery Key, CSPRNG password generator, categories/folders/tags/favorites, auto-lock, clipboard auto-clear, encrypted `.nxvault` backup/restore |
| 10 | **PC Hardware Analyzer** | Real-time CPU per-core & global load, RAM/Swap, physical volumes, network RX/TX rates, top processes, read-only Directory Storage Analyzer, Startup Apps inspector with mandatory confirmation, JSON diagnostic report export, and honest `"Unavailable"` badges when hardware sensors are absent |
| 11 | **Settings & Personalization** | Liquid Dark/Light themes, 6 curated accent swatches + custom hex picker, spring/subtle/instant motion profiles, reduced-motion accessibility, queue concurrency & speed limits, Vault auto-lock & clipboard timers, structured redacted audit logs |

---

## Repository Structure

```text
NEXUS/
├── application/
│   ├── assets/                 # Generated Liquid Glass icons (.ico, .png, .svg) & NSIS bitmaps
│   ├── backend/
│   │   ├── Cargo.toml          # Rust workspace manifest
│   │   ├── nexus-core/         # Shared Rust engine (Vault, Downloader, Converter, Media, QR, Analyzer, SQLite)
│   │   ├── nexus-desktop/      # Tauri 2 native Windows 11/10 desktop shell & NSIS installer script
│   │   └── nexus-host/         # Local Loopback / Live Preview HTTP+IPC host with 1:1 RPC parity
│   └── frontend/
│       ├── src/                # React + TypeScript + Tailwind + Framer Motion Liquid Glass UI
│       └── web-bundle/         # Compiled production frontend embedded into Tauri & served by nexus-host
├── installers/
│   ├── windows/                # NEXUS-Setup-v1.0.0-x64.exe (NSIS Windows 11/10 Installer) + SHA256SUMS.txt
│   └── portable/               # NEXUS-Portable/ directory + NEXUS-v1.0.0-Windows-x64-Portable.zip
├── documentation/              # Architecture, Security, Build/Install Guides, Third-Party Notices & QA Report
├── tests/                      # Automated Rust unit/integration + Playwright Chromium E2E & Security suite
├── LICENSES/                   # MIT License
└── .gitignore
```

---

## Quick Verification

Run the complete automated verification suite (Rust `nexus-core` unit/integration tests + TypeScript/Vite production build + Playwright Chromium E2E, FFmpeg 15-format conversion, DRM compliance & SQLite/Log security audit):

```bash
./tests/run_all_tests.sh
```

See [`documentation/BUILD_AND_INSTALL_GUIDE.md`](./BUILD_AND_INSTALL_GUIDE.md) for Windows installation, portable deployment, and developer build instructions, and [`documentation/archive/FINAL_QUALITY_REPORT.md`](./archive/FINAL_QUALITY_REPORT.md) for full test metrics and platform verification notes.
