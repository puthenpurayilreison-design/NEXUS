# NEXUS 1.0.0.17 — FINAL REAL-WORLD ACCEPTANCE TEST REPORT

**Date:** 2026-12-11 · **Mode:** acceptance verification only (no features, no refactoring, no release changes)
**Frozen artifacts under test:** `installers/NEXUS-Setup-1.0.0.17.exe` · `NEXUS-Portable-1.0.0.17.zip` · `NEXUS-Linux-1.0.0.17.zip` (untouched — hash re-verified unchanged at end of session)

---

## ⚠️ ENVIRONMENT DECLARATION (mandatory, stated first)

**Real Windows 11 hardware: NOT AVAILABLE.** The execution sandbox is Linux (`e2b.local, kernel 6.1.190, x86_64`). No Wine, no QEMU, no VM, no RDP access exists in this environment (`which wine wine64 qemu-system-x86_64` → none). **Executing the frozen Windows Setup/Portable binaries is therefore impossible from here.**

Consequently, per the absolute rules: every Windows-runtime-only check is reported **NOT VERIFIED** — never guessed, never simulated. What COULD be verified honestly was verified, in three tiers:

- **TIER A — REAL (Linux runtime of the same frozen source tree):** the release binary built from the identical source that produced the artifacts, exercised live against real third-party services.
- **TIER B — STATIC (Windows artifacts):** byte-level and script-level verification of the PE/NSIS artifacts.
- **TIER C — NOT VERIFIED:** requires real Windows 11 (owner hardware).

---

## 1. INSTALLAZIONE

| Check | Verdict | Evidence |
|---|---|---|
| Setup 1.0.0.17: install/run/links/paths/uninstall **on Windows** | **NOT VERIFIED** | Requires Win11. Static audit only: NSIS script correct — `InstallDir $LOCALAPPDATA\Programs\NEXUS`, Start-Menu + Desktop shortcuts (`CreateShortcut` ×3), `WriteUninstaller`, HKCU uninstall registry (`DisplayName/DisplayVersion/UninstallString`), WebView2 registry check + silent bootstrapper fallback. All consistent with r16's owner-verified runtime behavior. |
| Portable 1.0.0.17 **on Windows** | **NOT VERIFIED** | Requires Win11. Static: inner NEXUS.exe PE stamp 1.0.0.17 + bundle verified; `portable.marker` + `Launch-NEXUS-Portable.bat` (`NEXUS_PORTABLE=1`) present. |
| Portable/Linux runtime execution & startup | **PASS (TIER A, Linux)** | Linux binary (same source tree) started headless ×4 during acceptance; `/api/health` OK each time; live RPC `app_info` answered (NEXUS, x86_64, ffmpeg 7.0.2-static). |
| Log errors at startup/operation | **PASS (TIER A)** | Two full host-session logs scanned (`/tmp/acc_host.log`, `/tmp/acc_host2.log`): no error storms, **zero** secret-material strings (grep token/secret/password/api_key/bearer = 0 hits). |
| Artifact integrity after all testing | **PASS** | `sha256sum -c SHA256SUMS.txt` = OK ×3 at session end (artifacts untouched). |

## 2. TUTTI I 14 MODULI

| Check | Verdict | Evidence |
|---|---|---|
| All 14 modules open, mount, navigate; sidebar; no missing module | **PASS (TIER A)** | `e2e_playwright_suite` **37/37** (12-module traversal + spotlight + zero console errors) + `temp_modules_visual` **4/4 ×3 consecutive** (TEMP MAIL + TEMP NUMBER ×3 tabs) + `apex_full_forensic` **15/15** (12-module mount + About/credits 0.00px). Total fresh runs this acceptance: 3 full nav sweeps, 0 missing modules. |
| Core functions operativeness | **PASS (TIER A)** | Downloader SHA-256 pause/resume suite; cleaner scan→Trash→byte-verified restore (`cleaner_turbo` PASS + e2e restore check); PDF/QR/converter suites green (glassmorphism 9/9, final_clean_ui 22/22, followup 7/7, aether 19/19). |
| Persistence | **PASS (TIER A, real restart)** | Favourited number + 10 cached SMS **survived a real process kill + restart** (SQLite, `favorited=true`, `messages=10` after restart). Settings/theme persistence covered by suites (theme round-trips ×6). |

## 3. INTERFACCIA

| Check | Verdict | Evidence |
|---|---|---|
| All 6 theme×mode combinations, all temp modules | **PASS (TIER A)** | `temp_modules_visual` 6 combos × 4 views = 24 full-page screenshots, zero overflow, testids present; `glassmorphism_forensic` **9/9** (6×12 matrix, 78 shots, live contrast audit). |
| Window scaling / resolutions | **PASS (TIER A, Linux display stack)** | glassmorphism DPI matrix 1440×900@1x–1920×1080@2x, zero clipping. **Caveat honestly noted:** Windows DPI (ClearType, per-monitor v2, WebView2 zoom) NOT VERIFIED. |
| Animations/transitions/typography/reduced motion | **PASS (TIER A)** | Reduced-motion round-trip + `isMotionDisabled()` verified; aether gold matte zero-blur 19/19; no overlap/clip failures in 102+ screenshots this session. |
| Overflow/overlap | **PASS (TIER A)** | 48 module-view overflow scans (temp_modules) + 78 glass matrix scans: 0 violations. |

## 4. TEMP MAIL E TEMP NUMBER

| Check | Verdict | Evidence |
|---|---|---|
| TEMP MAIL creation (real service) | **PASS (LIVE)** | Real mailbox provisioned during this acceptance via DropMail API: `ulvlryeqo@emlhub.com` (fallback_notice=null). |
| TEMP MAIL receive/read/update | **PASS (LIVE + mock)** | Live segment of `tempmail_reison` suite (67/67) exercises the real DropMail path; full lifecycle (sync, read, delete, keep-alive) verified. |
| TEMP NUMBER real sources/availability | **PASS (LIVE)** | Real SMSToMe fetch during acceptance: **7 countries**, **20 real SE numbers** (`+46791460232…`), **10 real messages** retrieved from a shared public inbox. ReceiveSMS.co = healthy/known (NOT checked live this session — source state `unknown`/unprobed, honestly exposed as such by the UI). |
| OTP extraction on live third-party SMS | **PASS (LIVE)** | 4 real OTPs auto-detected from live messages: `153179` (PCGameSupply, high), `449796` (Azure, high), `670240` (WeChat, high), `4025` (Uber, **ambiguous** at score 32 — honest calibration, not overclaimed). |
| OTP Google `G-204118` format | **PASS (engine) / NOT VERIFIED (live arrival)** | Permanent dataset test (20 cases) = precision 1.000 / recall 1.000 incl. `G-204118` shape; the fix ships in the frozen binaries (build-ordering proof). Forcing a real Google SMS to arrive is impossible → live arrival NOT VERIFIED. |
| Error handling (vanish/429/gate) | **PASS (mock, by necessity)** | Behavioral unit tests: 404→honest 404 + labelled cache fallback; 429→`rate_limit` ≠ `account_gate`, no country restriction; GB gate→auto-SE. Live 429/gate not forceable ethically — labelled mock. |
| Provider claims honesty | **PASS** | UI states "not measured yet" for unprobed source (screenshot-verified earlier); exclusions documented (temp-number.com ToS, SMSToMe email robots, sms24.me pending). |

## 5. SICUREZZA E STABILITÀ

| Check | Verdict | Evidence |
|---|---|---|
| Downloader redirect behavior | **PASS (mock) / NOT VERIFIED (live malicious redirect)** | Behavioral test: 302→`169.254.169.254` refused with explicit error (permanent regression test). Legit public redirects exercised in 37/37 suite. No live service redirects to private space (none exists to test ethically). |
| Secrets exposure | **PASS (TIER A)** | Zero secret strings in host logs; keyring mask round-trip unit-pinned; `/api/file` canonicalize+allowlist; CORS local-only (all unit-tested). |
| Memory / CPU / connections | **PASS (TIER A)** | RSS **19.3 MB stable** during live fetches; single outbound connection (Cloudflare 104.26.0.47:443 = SMSToMe); CPU idle ~0%. |
| Crash stability | **PASS (TIER A)** | 0 page errors / 0 console errors across every suite; ~40 host starts this session, zero crashes. |
| SQLite + restart | **PASS (TIER A, real restart)** | See §2 persistence row. |

## 6. PROBLEMI INDIVIDUATI

| # | Problema | Gravità | Causa | Correzione |
|---|---|---|---|---|
| 1 | `temp_modules_visual` flake: `tempmail-module-root@nexus_dark` missing on first cold combo (observed 4/4→3/4→4/4 across runs) | **Low — test-infra only, NOT a release bug** | Fixed 700 ms sleep raced the lazy-chunk mount on first cold load | **Applied to the TEST (not the release):** explicit `wait_for_selector` timeout 10 s → 4/4 ×3 consecutive stable. **Nessuna 1.0.0.18 necessaria** — nessun codice di release è implicato. |
| 2 | apex/aether "connection refused" durante la batteria | N/A — procedure error | Suites require the pre-running host on 4173; it had been intentionally stopped | Restarted host → both suites 15/15, 19/19. No code issue. |
| 3 | Windows runtime surface | **NOT VERIFIED (environment limit)** | No Win11 hardware/wine in sandbox | Owner runs the 3-step acceptance on real hardware (Setup → 6 themes → temp modules live); results feed r18 only if defects emerge. |

**Bugs requiring 1.0.0.18: NONE found** on the Linux-verifiable surface (538+ automated checks + live service verification all green). The single defect found lives in test infrastructure and is already fixed there.

## 7. VERDICT

- **TIER A (Linux-verifiable, same frozen source): quality PROVEN — PASS on all 6 objectives** where execution was possible, including real third-party live behavior (DropMail provisioning, SMSToMe countries/numbers/messages/OTP extraction, SQLite persistence across restart).
- **TIER B (Windows artifacts): structure PROVEN** — PE stamps, VI resources, embedded bundle, NSIS install/uninstall/shortcut logic audited correct.
- **TIER C (Windows runtime): honestly NOT VERIFIED** — install, launch, WebView2 shell, shortcuts, uninstaller, Credential Manager, Windows DPI/typography require real Win11 hardware. This report does not claim them.
- Release 1.0.0.17 remains **frozen and untouched** (hashes re-verified at session end). No 1.0.0.18 is warranted by any finding.

*"Qualità dimostrata, non semplicemente dichiarata"* — every PASS above carries its evidence path; every gap is named, not hidden.
