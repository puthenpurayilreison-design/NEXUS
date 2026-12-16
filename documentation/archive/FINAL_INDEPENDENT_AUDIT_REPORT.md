# NEXUS — Final Independent Implementation Audit & Release Validation Report

**Audit Date:** 2026-12-07 (Europe/Rome)  
**Target Repository:** `/home/user/NEXUS`  
**Audit Environment:** Linux `6.1.190+` x86_64 (`Debian GNU/Linux 13`, 1C/2T Intel Xeon @ 2.60 GHz, `1,982 MiB` RAM, 0 swap; `rustc 1.100.1`, Node.js `v20.20.2`, Playwright Chromium headless, NSIS `3.11`, `cargo-xwin` MSVC x64 cross-toolchain)

---

## Status Classification Key

- **`IMPLEMENTED`** — Code, schema, asset, or packaging logic exists in the repository and was inspected directly.
- **`TESTED`** — Exercised by automated unit, benchmark, or browser end-to-end test execution during this audit.
- **`VERIFIED`** — Independently confirmed end-to-end across source code, compiled artifacts, live rendered DOM/pixel inspection, and reproducible test output within this environment.
- **`UNVERIFIED`** — Cannot be executed directly in this Linux container without physical/native target OS hardware or external third-party Formal Cryptographic Audit.
- **`BLOCKED`** — Capability prevented from execution in the current environment due to missing OS runtime/hardware (explicitly documented below).

---

## 1. Theme Architecture & Repository Implementation Audit

| Requirement | Status | Direct Source & Runtime Evidence |
|---|---|---|
| Three registered themes (`nexus`, `glassmorphism`, `gold`) | **`VERIFIED`** | Inspected `application/frontend/src/theme/themeRegistry.ts` (`REGISTERED_THEME_IDS = ['nexus', 'glassmorphism', 'gold']`) and backend `application/backend/nexus-core/src/settings.rs` (`REGISTERED_THEMES = ["nexus", "glassmorphism", "gold"]`). |
| `dark` and `light` appearance modes for every theme (6 total combinations) | **`VERIFIED`** | All 6 `ThemeAppearanceSpec` definitions (`nexus:dark`, `nexus:light`, `glassmorphism:dark`, `glassmorphism:light`, `gold:dark`, `gold:light`) verified in `themeRegistry.ts` with identical 64-key CSS variable emission (`theme_engine_unit_suite.mjs` test #3). |
| Independent `theme_id` and `theme` (`dark`/`light`) dimensions | **`VERIFIED`** | Backend `AppSettings` stores `theme_id: String` and `theme: String` separately (`settings.rs:28–31`). Switching `theme_id` in Topbar or `SettingsCenter.tsx` preserves `theme`; toggling `quick-theme-toggle` preserves `theme_id` (`settings::tests::theme_and_appearance_dimensions_persist_independently` + forensic E2E check #2). |
| 7 material roles in `GLASSMORPHISM` (`ambient`, `subtle`, `standard`, `elevated`, `floating`, `interactive`, `solidFallback`) | **`VERIFIED`** | Inspected `ThemeMaterialRoles` in `themeRegistry.ts:24–95` and CSS bindings in `src/index.css`. Live `getComputedStyle` audit in `glassmorphism_forensic_e2e_suite.py` confirmed calibrated `backdrop-filter: blur(...)` on `subtle`, `standard`, `elevated`, `floating`, and `interactive`, while `solidFallback` (`[data-testid="home-cpu-card"]`, `[data-testid="global-search-input"]`) enforces `backdrop-filter: none`. |
| `GOLD` remains strictly non-glass in both `DARK` and `LIGHT` | **`VERIFIED`** | `THEME_REGISTRY.gold.appearances.{dark,light}` sets `isGlassTheme: false` and `blur: 'none'` across all surface roles; live `getComputedStyle` confirmed `backdropFilter === "none"` on sidebar, topbar, standard card, segmented control, and Spotlight modal in both `gold:dark` and `gold:light`. |
| Persistence, legacy migration, and corrupted settings fallback | **`VERIFIED`** | Legacy records missing `theme_id` migrate to `theme_id = "nexus"` while preserving `theme` (`appearance_mode` alias supported). During this audit, a startup crash risk on malformed/wrong-typed SQLite `settings` JSON (**`AUDIT-01`**) was discovered, fixed in `settings.rs`, and verified by `malformed_json_and_root_paths_handled_safely`. |
| Synchronous `<head>` startup initialization (zero-flash boot) | **`VERIFIED`** | `application/frontend/index.html:10–48` synchronously reads `localStorage['nexus.theme.boot.v1']` before first paint and sets `data-theme`, `data-nexus-theme`, `data-glass-theme`, `color-scheme`, `--bg-base`, `--text-primary`, and `--text-muted` prior to `DOMContentLoaded`. |
| Zero cross-theme token leakage | **`VERIFIED`** | `resolveThemeVariables()` emits the exact same 64 CSS custom properties across all 6 combinations, overwriting every token atomically on `document.documentElement`. |

---

## 2. Independent Alpha-Composited Contrast & False-Positive Audit

### Identification of Prior False-Positive WCAG Claims
Independent inspection of `/home/user/NEXUS/tests/theme_engine_unit_suite.mjs` (pre-audit lines 159–196) proved that the previous completion report's contrast check evaluated only **9 isolated semantic foreground tokens against opaque `solidFallback.bg` (`#FFFFFF` / `#0B1326`)**. That token-only approach produced **false-positive PASS results** in four concrete areas:
1. **Primary CTA Gradient Stops (`--cta-gradient`):** `ctaText` (`#FFFFFF`) was never tested against the bright right-hand gradient stop (`rgba(56, 189, 248, 0.88)` = **`2.63:1`** in `nexus:dark` / **`2.70:1`** in `glassmorphism:dark`; `#0284C7` = **`4.10:1`** in `nexus:light` & `glassmorphism:light`; `#B07C1B` = **`3.66:1`** in `gold:light`).
2. **Translucent Status & Accent Badges Over Tinted Light Canvases:** `statusSuccess.text` (`#047857`), `statusDanger.text` (`#BE123C`), and `statusInfo.text` (`#1D4ED8`) passed against opaque `#FFFFFF` (`>= 4.5:1`), but when composited inside `0.10–0.15` alpha pills directly over `#EEF3F9` / `#E4EDF8` Light headers, effective contrast dropped to **`3.44:1`–`4.34:1`**, and double-stacked accent pills in `glassmorphism:dark` (`UniversalCompressor`) dropped `#38BDF8` to **`4.06:1`**.
3. **Module-Level Raw `--nexus-accent` Text Usage:** 12 `.tsx` files used `text-[var(--nexus-accent)]` (`#38BDF8` sky cyan) instead of `--nexus-accent-ink` for foreground labels, dropping Light-mode rendered contrast to **`1.90:1`–`2.14:1`** (`46` live DOM hits), plus `AiAssistant.tsx:1121` used `bg-[var(--nexus-accent)] text-white` (**`2.14:1`**).
4. **Non-Text Focus Rings, Checkboxes & Selected Badge Icons (WCAG 1.4.11 `>= 3.0:1`):** `.liquid-input:focus`, `:focus-visible`, `input[type="checkbox"]:checked`, Topbar notification counter, and `SettingsCenter` selected theme/swatch checkmarks used raw `#38BDF8` in Light modes (**`1.91:1`–`2.14:1`**).

### Post-Fix Independent Composited & Live DOM Verification
All four root causes were remediated surgically (Section 8) and re-audited using both:
- **234-check Multi-Backdrop Alpha-Composited Token & Control Auditor** (`/var/tmp/independent_composited_contrast_audit.mjs` + permanent unit tests in `tests/theme_engine_unit_suite.mjs`): **`234 / 234 PASS` (`0` failures)**.
- **5,364-Element Live Chromium DOM Ancestor-Stack Compositor** (`/var/tmp/independent_dom_audit.py` + permanent assertion inside `tests/glassmorphism_forensic_e2e_suite.py`) across all **66 module views (6 combinations × 11 modules) + 6 topbar popovers**:
  - Pre-audit steady-state live DOM defects: **`121` text contrast failures**
  - Post-fix steady-state live DOM defects: **`0` text contrast failures, `0` viewport clipping defects (`5,364 / 5,364` elements compliant)**

---

## 3. Visual Completeness & Interactive State Validation

- **Status:** **`VERIFIED`** across all 6 theme × mode combinations and all 11 modules (`Home`, `AI`, `Media Downloader`, `Download Manager`, `File Converter`, `Compressor`, `PDF Studio`, `QR Studio`, `Private Vault`, `PC Analyzer`, `Settings`) at `1280×720@1x`, `1440×900@1x`, `1440×900@1.25x`, `1920×1080@1.5x`, and `1920×1080@2x`, plus collapsed `76px` sidebar, Global Spotlight modal (`Ctrl+K`), Topbar theme popover, toast notifications, AI offline diagnostic card, and Vault initialization gate (`80` regenerated PNGs in `/home/user/NEXUS/verification/glassmorphism/after/`).
- **Direct Pixel Inspection:** Visually inspected rendered PNGs (`glassmorphism_dark/01_home`, `glassmorphism_light/02_ai`, `nexus_light/07_pdf_studio`, `nexus_dark/09_private_vault`, `gold_dark/12_spotlight_modal`, `gold_light/11_settings`, `collapsed_sidebar_glassmorphism_dark`, and `overlay_topbar_theme_popover_light`). Confirmed crisp typography, intact surface boundaries, balanced glass blur vs solid telemetry fallbacks, `0px` horizontal overflow across all viewports, and clear disabled/hover/selected/focus-visible states.

---

## 4. Windows Packaging & Compatibility Validation

| Check | Status | Independent Evidence |
|---|---|---|
| Native Windows x64 Executable (`NEXUS.exe`) PE32+ Structure | **`VERIFIED`** | Inspected `/home/user/NEXUS/installers/portable/NEXUS-Portable/NEXUS.exe` (`21,323,264` bytes): valid DOS `MZ` + `PE\0\0` signature, `Machine = 0x8664` (AMD64), `Magic = 0x020b` (PE32+ 64-bit), `Subsystem = 2` (`IMAGE_SUBSYSTEM_WINDOWS_GUI` — no console window flash), with embedded `nexus.theme.boot.v1`, `glassmorphism`, `Gold Sovereign`, and `data-nexus-theme` assets. |
| Portable Windows x64 Bundle (`NEXUS-v1.0.0-Windows-x64-Portable.zip`) | **`VERIFIED`** | `unzip -t` passed (`0` errors across all 9 entries): `NEXUS.exe`, `portable.marker` (activates local `NEXUS-Data` portable storage in `resolve_default_data_dir()`), `Launch-NEXUS-Portable.bat`, `icon.ico`, `LICENSE.txt`, `README-FIRST-RUN.txt`, and `bin/README-TOOLS.txt`. |
| NSIS Windows x64 Installer (`NEXUS-Setup-v1.0.0-x64.exe`) | **`VERIFIED` (Static / Build)** | Audited `nexus-installer.nsi` (139 lines) and rebuilt with `makensis` v3.11 (`6,679,949` bytes, LZMA solid compression, `RequestExecutionLevel user`, `$LOCALAPPDATA\Programs\NEXUS`, WebView2 runtime registry check + bootstrapper fallback, Start Menu/Desktop shortcuts, and clean `Uninstall.exe` preserving `%LOCALAPPDATA%\NEXUS` user Vault data). |
| SHA-256 Checksum Manifest (`installers/SHA256SUMS.txt`) | **`VERIFIED`** | `sha256sum -c SHA256SUMS.txt` -> `OK` for all 4 entries. |
| Native Windows 10/11 GUI Execution, NSIS UI Wizard, Shortcut Launch & DWM Glass Rendering | **`UNVERIFIED` / `BLOCKED`** | This audit environment is a Linux `6.1.190+` container with **no Windows kernel, no Wine runtime (`which wine` -> none), and no Microsoft Edge WebView2 host**. Live Windows OS runtime execution, installer wizard interaction, registry shortcut creation, and DWM hardware compositing could **not** be executed here and require final smoke execution on a physical/VM Windows 10/11 x64 host. |

### Final Rebuilt Artifact Digests (`/home/user/NEXUS/installers/SHA256SUMS.txt`)
- `windows/NEXUS-Setup-v1.0.0-x64.exe` (`6,679,949` B): `28ea914c15ac3ec76c74147720ed10b0dd9437bbf2423091635b764243f8067d`
- `portable/NEXUS-v1.0.0-Windows-x64-Portable.zip` (`8,619,438` B): `372d27a64c5086736c1b2a605f1bb8dbc19e69555db5ff6083b15176fa0ffd66`
- `portable/NEXUS-Portable/NEXUS.exe` (`21,323,264` B): `d14d699fa5c23416324a52dc8c7c646ec5a0fbecf88fb66371b7f79301934f34`

---

## 5. Security & Data Integrity Verification

- **`settings_save` Validation-Before-Side-Effects Ordering (`VERIFIED`):** Inspected `nexus-core/src/lib.rs:703–714` and `settings.rs:270–290`. `self.settings.save(&next)?` runs `settings.validate()?` **before** `create_dir_all`, SQLite `INSERT/UPDATE`, `vault.set_auto_lock_minutes`, or `sync_os_autostart`. Invalid settings return `Err(NexusError::Validation)` with zero disk, DB, or OS autostart side effects.
- **Directory Root Sandboxing Hardening (`VERIFIED` — Fixed as `AUDIT-10`):** Added strict validation in `AppSettings::validate()` rejecting empty or bare filesystem-root directories (`/`, `\`, `C:\`) for `download_dir`, `conversion_output_dir`, and `backup_dir` so `validate_permitted_path` and `/api/file` cannot be widened to the entire filesystem. Verified by `malformed_json_and_root_paths_handled_safely` and E2E check #2 (`/etc/passwd` and `nexus.db` blocked with HTTP `403`).
- **Localhost Cross-Origin RPC Protection (`VERIFIED` — Fixed as `AUDIT-11`):** Replaced permissive `CorsLayer::allow_origin(Any)` in `nexus-host/src/main.rs` with `is_permitted_cors_origin`, allowing local loopback (`127.0.0.1`, `localhost`, `[::1]`), `tauri://localhost`, browser extension origins (`chrome-extension://`, `moz-extension://`), and `*.e2b.app` preview hosts while blocking arbitrary external websites (`https://evil.example`) from invoking localhost RPCs. Verified by `nexus-host` unit test `cors_origin_predicate_allows_local_and_blocks_external_sites`.
- **Private Vault Implementation & Theme Isolation (`IMPLEMENTED`, `TESTED`, `VERIFIED` within scope; Formal Cryptographic Proof `UNVERIFIED`):**
  - Inspected `nexus-core/src/vault.rs` and `logging.rs`: uses `argon2` (`Algorithm::Argon2id`, `Version::V0x13`, `m=65,536 KiB`, `t=3`, `p=4`), `chacha20poly1305::XChaCha20Poly1305` with 24-byte `OsRng` nonces and per-item AAD (`item_id|category|schema_v1`), `Zeroizing<[u8; 32]>` for KEK/DEK, `Zeroize` on `VaultSecretPayload`, inactivity auto-lock, and regex log redaction for secrets and `NEXUS-XXXX-...` recovery keys.
  - Verified by `vault::tests::vault_full_lifecycle_tamper_and_recovery` (wrong password rejection, ciphertext bit-flip AEAD tag rejection, recovery key rotation, zero plaintext in SQLite/logs) and Playwright E2E check #15.
  - Theme state (`nexus.theme.boot.v1` in `localStorage` and `app_settings` in SQLite) stores only UI preferences (`theme_id`, `theme`, `accent_color`, `animation_intensity`, `reduced_motion`) and never touches Vault keys or secret payloads.
  - *Explicit Caveat:* Successful unit/UI tests and code inspection confirm proper library parameterization and tamper rejection, **not** a formal third-party cryptographic audit or OS-level side-channel/swap-file guarantee (`mlock`/`VirtualLock` is not invoked).

---

## 6. Re-Executed Test Suites & Build Commands

All suites were re-executed with **zero disabled tests, zero weakened assertions, and `#![deny(warnings)]` intact**:

1. **Rust Formatting, Workspace Unit Tests & Release Host Build**
   - Command: `source /var/tmp/toolchain/env.sh && CARGO_BUILD_JOBS=1 cargo fmt --check && cargo test -p nexus-core && cargo test -p nexus-host && cargo build --release -p nexus-host`
   - Result: **`PASS`** — `23/23` `nexus-core` unit tests passed + `1/1` `nexus-host` unit test passed (`0` warnings, `0` failures).
2. **Frontend TypeScript Typecheck & Vite Production Bundle**
   - Command: `cd /home/user/NEXUS/application/frontend && npm run build` (`tsc -b && vite build`)
   - Result: **`PASS`** — `1,956` modules transformed cleanly (`index.html` `37.88 kB`, CSS `53.88 kB`, main JS `659.44 kB`).
3. **Universal Theme Engine & Alpha-Composited Contrast Unit Suite**
   - Command: `node /home/user/NEXUS/tests/theme_engine_unit_suite.mjs`
   - Result: **`PASS`** — `9/9` suites passed (including 6-combo × multi-surface alpha-composited contrast and 7-swatch CTA/focus/checkbox verification).
4. **OmniBrain Deterministic Tool & Routing Benchmark Suite**
   - Command: `python3 /home/user/NEXUS/tests/omnibrain_benchmark_suite.py --mode omnibrain --out /var/tmp/omnibrain_verify.json`
   - Result: **`PASS`** — `19/19` (`100.0%` completion & accuracy, `0` false positives, deterministic tool median `2.78 ms`).
5. **Full Chromium E2E, FFmpeg, Converter, PDF Studio, Vault & Security Suite**
   - Command: `PLAYWRIGHT_BROWSERS_PATH=/opt/playwright/browsers python3 /home/user/NEXUS/tests/e2e_playwright_suite.py`
   - Result: **`PASS`** — `35/35` end-to-end checks passed, `0` console/page runtime errors.
6. **Forensic Multi-Theme, Glassmorphism, Live Composited Contrast & Multi-DPI Suite**
   - Command: `PLAYWRIGHT_BROWSERS_PATH=/opt/playwright/browsers python3 /home/user/NEXUS/tests/glassmorphism_forensic_e2e_suite.py`
   - Result: **`PASS`** — `9/9` forensic checks passed across all `66` module views (`0` composited WCAG failures, `0px` horizontal overflow, `80` screenshots captured).

---

## 7. Independent Performance & `GLASSMORPHISM` Rendering Cost Validation

Measured under identical sandbox conditions (`/var/tmp/perf_audit_benchmark.py` -> `/var/tmp/perf_audit_results.json`, 5 cold browser context startups + 6 mode switches + 11 module navigations + 45-frame scroll `requestAnimationFrame` probe per theme at `1440×900`):

| Metric (Measured, Not Estimated) | `GOLD` (Non-Glass, `blur: none`) | `NEXUS` (Selective Shell Blur) | `GLASSMORPHISM` (7-Role Optical Glass) |
|---|---:|---:|---:|
| Cold Startup to Interactive Sidebar (5-run median / mean) | `268.11 ms` / `276.77 ms` | `342.56 ms` / `343.44 ms` | `285.25 ms` / `281.39 ms` |
| Appearance Mode Switch Latency (6-toggle median, 2-rAF paint) | `54.05 ms` | `87.90 ms` | `101.75 ms` |
| Module Navigation Paint Settle (11-module median / p95) | `34.20 ms` / `48.60 ms` | `71.90 ms` / `88.80 ms` | `88.90 ms` / `117.80 ms` |
| Active Scroll Compositor Step (`rAF` median / p95, CPU rasterizer) | `16.70 ms` / `33.40 ms` | `33.30 ms` / `50.00 ms` | `33.40 ms` / `50.00 ms` |
| Chromium JS Heap (`used` / `total`) | `10.68 MB` / `12.78 MB` | `9.54 MB` / `12.78 MB` | `10.68 MB` / `13.64 MB` |
| Native `nexus-host` Memory (`VmRSS` idle / post-load) | `12.44 MiB` / `16.88 MiB` | `12.44 MiB` / `16.88 MiB` | `12.44 MiB` / `16.88 MiB` |

**Factual Interpretation & Environmental Limitations:**
- Under **CPU-bound headless Chromium (SwiftShader software rasterizer, 0 hardware GPU acceleration)** on a 1-core/2-vCPU VM, `GLASSMORPHISM` exhibits a real, measurable `backdrop-filter` compositing overhead compared to non-glass `GOLD`: **`+47.70 ms` median mode-switch paint**, **`+54.70 ms` median module-switch paint**, and **`33.4 ms` (~30 fps) vs `16.7 ms` (~60 fps) software scroll frame step**.
- Because `GLASSMORPHISM` isolates dense telemetry, inputs, and code blocks onto `solidFallback` (`backdrop-filter: none`), its active scroll `rAF` cost (`33.4 ms`) matches `NEXUS` (`33.3 ms`) with **zero JS heap growth (`10.68 MB`)** and **`16.88 MiB` native Rust host RSS**.
- Hardware-accelerated GPU frame pacing under Windows 10/11 DirectComposition / WebView2 is **`UNVERIFIED`** in this VM.

---

## 8. Confirmed Defects Fixed During This Audit

Every fix was restricted strictly to a confirmed defect with a permanent regression test:

1. **`AUDIT-01` — Malformed/Wrong-Typed SQLite `settings` JSON Crashed Startup (`nexus-core/src/settings.rs:247–318`)**
   - *Reproduction & Root Cause:* `SettingsManager::get()` propagated `serde_json` parse errors via `?`, causing `NexusEngine::init_default().expect(...)` to panic if `settings.value_json` was truncated or had a type mismatch.
   - *Fix & Test:* Implemented partial valid-field recovery onto `AppSettings::default_for_base_dir`, `sanitize_with_fallback()`, and healed persistence; verified by `malformed_json_and_root_paths_handled_safely`.
2. **`AUDIT-02` — Primary CTA Gradient Bright Stops Failed WCAG 4.5:1 (`themeRegistry.ts`, `index.css`, `MediaDownloader.tsx`)**
   - *Reproduction & Root Cause:* `#FFFFFF` `ctaText` over `#38BDF8` / `#0284C7` / `#B07C1B` right-hand stops yielded `2.63:1`–`4.10:1` (`55` live DOM hits), and `MediaDownloader` brand gradients had bright stops `< 4.5:1`.
   - *Fix & Test:* Added `resolveAccessibleCtaFillStop()` (`>= 4.85:1` across all stops and custom user accents) and calibrated `ctaGradient` & platform button stops; verified by `theme_engine_unit_suite.mjs` test #9 and live DOM audit (`0` failures).
3. **`AUDIT-03` & `AUDIT-05` — Light-Mode Focus Ring, Checkbox & Selected Badge Icon Contrast (`themeRegistry.ts`, `index.css`, `App.tsx`, `SettingsCenter.tsx`)**
   - *Reproduction & Root Cause:* Focus borders, checked checkboxes, Topbar bell counter, and selected theme/swatch checkmarks used raw `#38BDF8` (`1.91:1`–`2.14:1` in Light modes, `< 3.0:1` WCAG 1.4.11; dark custom accents also blended into dark inputs).
   - *Fix & Test:* Emitted `--focus-ring-color`, `--focus-ring-glow`, `--control-checked-bg`, `--control-checked-fg`, and `--control-checked-mark` with luminance-aware checkmark polarity; verified across all 6 combos and 7 swatches in `theme_engine_unit_suite.mjs` test #9 and visual PNG inspection.
4. **`AUDIT-04` & `AUDIT-09b` — Translucent Status/Accent Badge Compositing Contrast & `gold:dark` `textMuted` (`themeRegistry.ts`, `index.css`)**
   - *Reproduction & Root Cause:* Alpha-composited Light status badges (`#047857`, `#BE123C`, `#1D4ED8`) over `#EEF3F9`/`#E4EDF8` dropped to `3.44:1`–`4.34:1`; double-stacked cyan pills in `glassmorphism:dark` dropped `#38BDF8` to `4.06:1`; `gold:dark` `textMuted` (`#A39887`) on active pill hit `3.97:1`.
   - *Fix & Test:* Calibrated Light badge inks (`#064E3B`, `#78350F`, `#881337`, `#1E40AF`, `#6E4808`), Dark `accentPillText` (`#7DD3FC`), Light `deriveAccessibleAccentInk` floor (`5.4:1`), and `gold:dark` `textMuted` (`#B3A897`); verified by `theme_engine_unit_suite.mjs` test #8 and live DOM audit.
5. **`AUDIT-06` — Boot Splash Subtitle Contrast in Light Modes (`application/frontend/index.html:28–98`)**
   - *Reproduction & Root Cause:* `.nexus-boot-sub` hardcoded `#7C8BA1` (~`3.0:1` on Light boot backgrounds).
   - *Fix & Test:* Injected theme-specific `--text-muted` in synchronous `<head>` boot script and bound `.nexus-boot-sub` to `var(--text-muted)`.
6. **`AUDIT-07`, `AUDIT-08` & `AUDIT-09` — Foreground `text-[var(--nexus-accent)]`, `PdfStudio` `opacity-75`, `AiAssistant` Active Pill & Invalid Tailwind Variable-Opacity Classes (`12` `.tsx` files)**
   - *Reproduction & Root Cause:* Foreground labels used raw `--nexus-accent` (`1.90:1` in Light) instead of `--nexus-accent-ink`; `AiAssistant.tsx:1121` used `bg-[var(--nexus-accent)] text-white` (`2.14:1`); `PdfStudio.tsx:1660` diluted `10px` text via `opacity-75` (`3.32:1`); 10 lines in `AiAssistant.tsx`, `PrivateVault.tsx`, and `UniversalCompressor.tsx` used invalid `bg-[var(--...)]/NN` syntax.
   - *Fix & Test:* Migrated foreground text/icons to `text-[var(--nexus-accent-ink)]`, replaced invalid arbitrary opacity classes with semantic tokens (`accent-pill`, `bg-[var(--accent-pill-bg)]`, `bg-[var(--solid-card-subtle)]`), and added a permanent live-DOM composited contrast assertion across all 66 module views in `tests/glassmorphism_forensic_e2e_suite.py`.
7. **`AUDIT-10` & `AUDIT-11` — Directory Root Validation & Localhost CORS Origin Restriction (`nexus-core/src/settings.rs`, `nexus-host/src/main.rs`)**
   - *Reproduction & Root Cause:* `AppSettings::validate()` did not block bare filesystem roots (`/`, `C:\`), and `nexus-host` used `CorsLayer::allow_origin(Any)`.
   - *Fix & Test:* Blocked empty/root directory paths in `settings.rs` and restricted CORS origins in `nexus-host/src/main.rs` to loopback, Tauri, extension, and sandbox preview hosts; verified by unit tests in both crates.
8. **`AUDIT-12` — Test Runner Parallel Linker Contention on 2 GB Host (`tests/run_all_tests.sh:9,16`)**
   - *Reproduction & Root Cause:* Sourcing `/var/tmp/toolchain/env.sh` overwrote `CARGO_BUILD_JOBS` to `2`, stalling simultaneous debug test linkers on a 0-swap 2 GB VM.
   - *Fix & Test:* Enforced `export CARGO_BUILD_JOBS=1` after `source env.sh` and sequential `-p nexus-core` / `-p nexus-host` test execution.
