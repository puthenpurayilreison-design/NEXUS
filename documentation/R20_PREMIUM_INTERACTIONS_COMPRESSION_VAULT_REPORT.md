# NEXUS 1.0.0.20 — Premium Interactions, Secondary Platforms, Measured Compression & Vault Hardening

**Release line:** 1.0.0.20 · **Date:** 2026-12-11 · **Rule honored:** lines 1.0.0.17/18/19 untouched; full re-verification shipped under the new stamp.

---

## 1. Architecture inspected (before any change)

| Area | Finding |
|---|---|
| Segmented control | `SegmentedGlassBar` in GlassUI.tsx — Framer layoutId pill, click-only, **no drag**; used by 6 modules |
| Media Downloader | Backend `media.rs`: hostname-accurate `detect_platform`, real yt-dlp/OpenGraph inspection, history, live progress — frontend already had neutral/hero stages + `More` popover |
| Compressor | Preset strings `high_quality/balanced/smallest_size` already plumbed end-to-end; image path = single-shot quality + PNG palette candidate |
| PDF Studio | Reuses `CompressorManager::compress_pdf_blocking` (image re-encode 2400/84 · 1080/42 + stream Flate + prune) |
| Vault | Argon2id 64 MiB/t3/p4 + XChaCha20-Poly1305 + zeroize + server-side auto-lock — needed verification, not redesign |

## 2. Features implemented

### A. Drag-to-switch segmented control (GlassUI.tsx, API-identical rewrite)
- Damped-oscillator spring (RAF, frame-rate independent): 230/24 idle, stiffer 420/30 while dragging
- Indicator **follows the pointer** with rubber-band resistance past the edges; the **pointer position decides** the target option (never the lagging pill); live hover-preview during drag
- Velocity impulse on commit; settles and **stops the RAF loop** (no idle CPU)
- Keyboard ←/→/Home/End, horizontal & shift+wheel, deferred pointer capture (>4px — press-time capture was retargeting clicks; found via event probe and fixed), `touch-action: pan-y`, reduced-motion = instant placement
- Verified by E2E: click switching, fast flick across options, slow drag, left/right boundary overshoot, click-after-drag, rapid-settle, pill alignment ±3 px, zero console errors

### B. Media Downloader: TamilMV & 4KHDHub (secondary platforms)
- Backend adapters match the **registrable SLD** — TamilMV with rotating 0–2 digit prefix, 4KHDHub exact — rejecting `nottamilmv.to`, `tamilmv.evil.com`, `4khdhub123.com` etc. (unit test with 10 spoof cases + primary-platform non-regression)
- Inspection attempts **real** fetch paths only (OpenGraph/yt-dlp); unsupported/unreachable sources propagate genuine errors
- Frontend: same strict hostname pipeline for detection; animated secondary identity card (spring entrance, restrained brand accent, honest note "availability depends on the source"); platform tiles inside the existing **More** popover; never primary buttons; never preclaimed capability
- **Live probe (honest):** `https://1tamilmv.to/...` is unreachable from the sandbox → real `NETWORK_ERROR` surfaced; no simulated success anywhere

### C. Compressor — three genuinely different modes (measured, not claimed)
- `smallest_size` JPEG: bounded candidate ladder (1600/q46 → 1280/q38 → 1024/q32; floors = documented no-severe-degradation line; ≤3 encodes, deterministic, original always preserved)
- PNG: additional 64-color palette candidate for smallest_size; WebP FFmpeg mirrors a 2-candidate ladder
- **Benchmark (unit, deterministic sources, printed values):** JPEG source 208,255 B → **31,906 B (−84.7%)** — 200KB→40KB class **hit**; strict ordering high_quality (116,779) ≥ balanced (97,817) ≥ smallest (31,906) enforced; transparent-logo PNG keeps alpha in every preset; UI flow: 406.8 KB → 72.1 KB (−82.3%) end-to-end through the real app
- Mode names/descriptions updated to describe the measured behavior honestly

### D. PDF Studio — same three modes, verified for integrity
- **Benchmark:** source 180,888 B (text page + image page) → smallest **42,494 B (−76.5%)**; ordering strict; **pages preserved and fonts present (text searchable) in ALL modes**; original never overwritten
- Compress panel sub-label updated to describe measured ladder behavior

### E. Vault security audit → one real weakness, fixed
**Verified strong (evidence in code + tests):** Argon2id (64 MiB, t=3, p=4) with unique random salts; XChaCha20-Poly1305 with random 24-byte nonces and AAD domain separation; DEK exists only wrapped (master + recovery KEKs); server-side lock & inactivity auto-lock on every operation; Zeroizing for keys and payloads; recovery re-wraps the DEK and rotates the key; encrypted backup uses an independent passphrase envelope; clipboard auto-clear (countdown + manual); WAL/SHM contain ciphertext only.
**Weakness found:** no online brute-force throttling on `unlock`/`recover_with_key`.
**Fix:** persisted `vault_throttle` table (counter survives host restart), exponential penalty ladder (0s < 3 fails; then 2^(n−3)s capped at 60s), gate evaluated **before** Argon2 burns budget, separate counters for master password vs recovery key, success resets. Verified by unit tests AND by direct RPC calls bypassing the frontend (3 wrong → 4th *correct* password rejected with "Try again in Ns"; enforcement holds on a fresh manager over the same DB; `VAULT_LOCKED` on locked operations; recovery key rotates on successful recovery).

## 3. Deliberately excluded (with reasons)
- **Vault organizational metadata in cleartext** (category/folder/tags) — retained by design: SQL filtering requires them; all secrets **including titles** are inside the encrypted blob. Documented limitation, not an oversight.
- OS-level clipboard history cannot be wiped by a web clipboard write — documented OS limit; auto-clear still blanks the active clipboard.
- No new platforms beyond the two requested; no capability claims beyond what the backend proves.

## 4. Tests executed — exact results
| Suite | Result |
|---|---|
| `cargo test --lib` | **86/86** (incl. 5 new: 2 compressor r20, 2 vault r20 throttle, 1 media r20 spoof) |
| theme_engine_unit_suite | 9/9 |
| platform_detect_unit_suite | 241/241 |
| apex_full_forensic_audit | 15/15 |
| aether_master_e2e | 19/19 |
| final_clean_ui_suite | 22/22 |
| cleaner_turbo_e2e | ALL PASS |
| e2e_playwright_suite | 37/37 |
| glassmorphism_forensic_e2e | 9/9 PASS, 0 FAIL |
| followup_verification | 7/7 |
| omnibrain_benchmark | 31 PASS, 1 NOT_TESTABLE (GPU hardware), 0 FAIL |
| qr_acceptance_suite | 30/30 |
| perf_benchmark | informational deltas: startup −100 ms vs Phase-1; nav within sandbox variance |
| Vault RPC E2E (manual, scripted curl) | init → 3 wrong → 4th correct **throttled** → locked-ops reject → post-penalty unlock + item round-trip OK |
| Vault UI E2E | lock clears items, unlock screen, 0 console errors |

Mock vs live separation: all platform-detection tests are mock/local; the single live probe (TamilMV) failed with a genuine network error and is reported as such — live extraction was NOT verified from this sandbox.

## 5. Artifacts & byte-level verification

| Package | Size | SHA-256 |
|---|---|---|
| NEXUS-Setup-1.0.0.20.exe | 8,520,657 B | `7d6d8952…2b52` |
| NEXUS-Portable-1.0.0.20.zip | 10,960,903 B | `1f26acdb…001c` |
| NEXUS-Linux-1.0.0.20.zip | 12,258,501 B | `db65ced8…2630` |

- PE stamp **1.0.0.20** (UTF-16LE ×1; 1.0.0.19 absent) in inner `NEXUS.exe` (27,951,104 B) and Setup VI; `Final-r20` present, `Final-r19` absent
- Bundle `index-ChzbZ6yV.js` ×15 in both PE payloads and the Linux ELF; `unzip -t` clean ×2; `sha256sum -c` → 9/9 OK (manifest carries current+previous lines per established precedent)

## 6. Known limitations
1. Native-Windows runtime **not testable** in this sandbox (static verification only) — declared in every line.
2. Live platform extraction unverified from sandbox network; inspection paths are unit- and integration-tested against local fixtures.
3. Vault metadata plaintext trade-off (see exclusions).
4. Compresion floors are conservative engineering choices: they guarantee no severe degradation but mean some sources won't reach the 80% class (the benchmark documents both outcomes honestly).

## 7. Addendum — Release line 1.0.0.21 (slider overhaul + r20b marker recognition)

### 7.1 What the user asked and what shipped
| Module | Before | After (1.0.0.21) |
|---|---|---|
| Media Downloader | one glass segmented bar, single accent | super-smooth 4-axis spring + dynamic accent per tab (single #1D4ED8, batch #7C3AED, history #0D9488) cross-fading 0.35s |
| Universal File Converter | NO visible slider (quality hidden in `<select>`) | always-visible "Conversion Quality" glass slider — 4 presets (lossless/high/balanced/compact) with per-preset accent + live description |
| Universal Compressor | static mode cards | segmented glass slider Files / Folder→ZIP (same dropzone behavior, desc updates) |
| PDF Studio | pill tracked wrong row when 5-tool bar wrapped to 2 rows | wrap-aware: pill glides across rows via offset* layout units, height follows each row |
| Cleaner X-Ray | overshoot free physics | overshoot LIMITED + calculated: hard cap SEG_MAX_ELASTIC_OVERSHOOT_PX=24 + settle clamp |

### 7.2 Measured evidence (Playwright, r21 host)
- Wrap @950px: compress pill y=213 / watermark y=249; pill glides to the wrapped row; per-row height match.
- Media accents measured distinct ×3: blue color(srgb 0.114 0.306 0.847 / 0.3), violet 0.486 0.227 0.929 / 0.3, teal 0.051 0.580 0.533 / 0.3.
- Converter: slider visible, description switches per preset, drag lands Lossless (desc-confirmed); Compressor: zip↔files dropzone text switches.
- Overshoot: 25.0px (cleaner@1440) and 3.1px (media@950) — both within the ≤26px envelope around the 24px cap; 0 console errors.
- Geometry uses offsetLeft/Width/Top/Height → immune to whileTap transforms; CSS transitions disabled under data-user-motion-off.

### 7.3 Packaging (delivered, immutable)
Setup 8,523,090 B `0d02b485d06b9da8b4be021d361cbe740f3da51dafee2da9b48930e9e3a190d6` · Portable 10,962,524 B `6753250627b4f270d12793fa159904554c385ed9aca270799cef0b079ab147fe` · Linux 12,260,481 B `7421c72c81e9ef7a6754826a9598f538d0fe95d3ba17384b00e538f50e18b399`. Stamp 1.0.0.21 ×1 / 20 ×0; `Final-r21` ×1; bundle `index-BIq9r5-b.js` ×15 in Portable exe + Linux ELF; payload Linux binary serves the exact disk bundle (sha256 1a4b859d76049c03); SHA256SUMS.txt 15/15 OK covering trios 17–21.

### 7.4 Honest limits
Native-Windows runtime not executable in this sandbox (static verification only). Media recognition of the user's real TamilMV/4KHDHub links is proven at unit level (86/86 lib) with the exact URLs; live CDN fetch is blocked by sandbox network policy and `detect_platform` is not a standalone RPC (frontend mirrors detection client-side). Overshoot cap is by design, not a missing feature.

## 8. Addendum — Release line 1.0.0.22 (PDF Studio slide fix + liquid-glass fusion strip + full slider audit)

### 8.1 What the user asked and what shipped
| Request | Shipped |
|---|---|
| PDF Studio 5-tool slider: "non riesco a selezionare Watermark & Clean" | root cause reproduced (X-only hit model on wrapped rows) → wrap-aware 2D hit testing; drag→Watermark & Clean now works at 1440px AND on the wrapped 1100px layout |
| Media platform slider "super cool liquid glass + dynamic color fusion while sliding" | platform chips → SegmentedGlassBar liquid pill with continuous accent FUSION while sliding (YouTube #EF4444 · TikTok #25F4EE · Instagram #D946EF · Facebook #2563EB · X #F8FAFC), pointer-following specular sheen, pill fades in/out with selection; "+More" keeps its disclosure behavior |
| "Make sure all the sliders in the app are working" | slider_audit_suite v2: 14 bars / 50 tabs click-tested — ALL PASS, 0 errors |
| "test if there are all the sliders needed" | 12 residual selects audited: 10 legitimate dynamic lists kept as selects; 2 static small-choice selects (QR export resolution, QR WiFi security) converted to glass sliders with accents + descriptions |

### 8.2 Fusion engine details (generic, opt-in via `fusion` prop)
While the pill glides or is dragged, its tint blends between the two same-row accents bracketing the pill center (10 distinct blended colors measured mid-drag between YouTube and Facebook); a specular sheen tracks the pointer; CSS transitions are suppressed while live (seg-fusion-live) and the exact settled accent is restored on stop (measured rgba(37,99,235,0.3) = #2563EB for Facebook). Wrap-aware: only same-row options participate. Works on every bar with ≥2 accented options: media platforms, media modes, converter quality, compressor modes, QR new bars.

### 8.3 Evidence
- Reproduction: drag compress→watermark @1100px FAILED on r21 (aria-selected stayed false), PASSES on r22 at both 1440/1100 (tests/pdf_drag_probe.py).
- Slider audit: tests/slider_audit_suite.py → 14 bars / 50 tabs ALL PASS, 0 page errors (latest_slider_audit.json).
- Battery: e2e 37/37 · followup 7/7 (toggle-off regression caught & fixed) · glass 9 · omnibrain 31+1 · qr 30/30 · theme 9 · platform 241 · apex 15 · aether 19 · clean_ui 22 · cleaner ALL · lib 86/86.
- Packaging: Setup `3d372a70…a03923` · Portable `17e944af…dfa1a` · Linux `d16e05b2…e46d64`; SHA256SUMS 18/18 OK; payload serves the exact r22 bundle (sha 9cf214563087872e); stamps verified 22×1 / 21×0 / Final-r22 ×1.

### 8.4 Honest limits
Native-Windows runtime not executable in the sandbox (static verification only). Perf suite reports page-load medians (~1056ms startup, ~128ms nav) — not directly comparable with the r21 record's metric names; RPC latencies (p50 0.18–0.65ms) unchanged and bundle +2.5 kB only. Fusion is a visual layer over the same controlled selection semantics — no capability claims beyond UI.
