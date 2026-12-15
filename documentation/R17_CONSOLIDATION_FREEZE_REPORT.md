# NEXUS 1.0.0.17 — CONSOLIDATION & FREEZE REPORT

**Date:** 2026-12-11 · **Scope:** consolidation verification ONLY — zero code changes, zero new features.
**Directive:** owner's final consolidation phase (7 points, below), then **FREEZE of 1.0.0.17**.
**Companions:** `R17_MASTER_AUDIT_28_PHASES.md` (28/28 ✅) · `R17_FINAL_DELIVERY_REPORT.md` (12 sections).

---

## 1. Document ↔ Project Coherence — VERIFIED (one honest correction)

Cross-checked: tracker (28 phase rows) ↔ final report ↔ live workspace artifacts.
- Tracker: **28/28 rows ✅, zero 🔄/⬜** (re-grepped during consolidation).
- Final report & tracker referenced artifact hashes → **re-verified against fresh `sha256sum` of the actual files: MATCH** (SHA256SUMS.txt `sha256sum -c` = all three OK).
- **Correction applied:** the previously stated total of "527 checks" was an arithmetic undercount — `cleaner_turbo` (5 checks) had never been counted in the sum. Verified recount from saved report artifacts = **538 passed**. Both documents corrected with an explicit note. No test result was changed; only the accounting was fixed. This is the Reison Vision rule applied to our own numbers.
- Vision report status line: lib count updated 71→72 (stale after the OTP PR test was added).

## 2. The 538 Checks — Preserved & Classified

| Suite (source artifact) | Checks | Type |
|---|---|---|
| `nexus-core` lib — cargo, 72/72 | 72 | **Automated unit, in-process mock** (deterministic axum stubs; no live network) |
| `platform_detect_unit_suite.mjs` — 241/241 | 241 | **Automated unit, offline** (assertion-level granularity, suite-reported count) |
| `tempmail_reison_e2e_suite.py` — 67/67 (`verification/tempmail_reison_report.json`) | 67 | **Automated E2E, mock + LIVE segment** (live DropMail provider path verified against the real service; remainder mocked) |
| `e2e_playwright_suite.py` — 37/37 (`tests/latest_e2e_report.json`) | 37 | Automated E2E, isolated host |
| `final_clean_ui_suite.py` — 22/22 (`verification/final_clean_ui_report.json`) | 22 | Automated E2E |
| `apex_full_forensic_audit.py` — 15/15 (run log) | 15 | Automated E2E visual (incl. 0.00px credits geometry) |
| `aether_master_e2e_suite.py` — 19/19 (`verification/aether_e2e_report.json`) | 19 | Automated E2E (gold matte zero-blur) |
| `glassmorphism_forensic_e2e_suite.py` — 9/9 (`verification/glassmorphism/after/after_metrics.json`) | 9 | Automated E2E (6 themes × 12 modules, 78 shots) |
| `final_clean_ui`/`followup_verification_suite.py` — 7/7 (run log) | 7 | Automated E2E |
| `cleaner_turbo_e2e_suite.py` — 5/5 (run log) | 5 | Automated E2E (Trash + byte-verified restore) |
| `temp_modules_visual_suite.py` — 4/4 (`tests/reports/temp_modules_visual_report.json`) | 4 | Automated E2E visual (48 module views scanned) |
| `omnibrain_benchmark_suite.py --mode omnibrain` — 31 PASS (`tests/reports/omnibrain_r17_regression.json`) | 31 | **Benchmark-scored** (T31 = 1 documented NOT_TESTABLE, no GPU) |
| `theme_engine_unit_suite.mjs` — 9/9 (run log) | 9 | Automated component |
| **TOTAL** | **538** | **+ 1 honest skip · 0 failed** |

**Not counted as checks (documented methods, not assertions):**
- `perf_benchmark_suite.py` — 2 informational runs (no pass/fail); report: `tests/reports/perf_benchmark_report.json`.
- **Manual verifications (human eye, not automatable):** 3 rendered full-page screenshots inspected at consolidation of the visual campaign (TEMP MAIL glassmorphism-dark; TEMP NUMBER Providers gold-light with live "round-trip: 111 ms" chip; TEMP NUMBER My Numbers glassmorphism-light). Outcome recorded in tracker §4.
- Scripted static verifications (tool-assisted, repeatable): PE/ELF stamps, embedded-bundle bytes, SHA-256 cross-checks — listed in §3/§5 below.

## 3. Final Artifacts — Paths & Full SHA-256 (freshly re-verified)

| Artifact (exact path) | Size (B) | SHA-256 (complete) |
|---|---|---|
| `/home/user/NEXUS/installers/NEXUS-Setup-1.0.0.17.exe` | 8,505,694 | `a0d447ddeef182336951b8383985cd8f008d59e44758d3be64ea5dbd7f24a47d` |
| `/home/user/NEXUS/installers/NEXUS-Portable-1.0.0.17.zip` | 10,933,055 | `6fe1f3128d4832c4b2ea973e023f9d040c3c4ce43d3457636df2719eafb484d8` |
| `/home/user/NEXUS/installers/NEXUS-Linux-1.0.0.17.zip` | 12,231,520 | `e47cd9adb09bcecbf5edee6d8a749b6d43ec70a32cfa53ad35ecadbce1917446` |
| `/home/user/NEXUS/installers/SHA256SUMS.txt` | 276 | manifest of the three above — `sha256sum -c` = **OK × 3** |

Byte-level re-verification at consolidation: Setup = MZ + VI `1.0.0.17` (UTF-16LE) + description `Final-r17`; Portable inner `NEXUS.exe` = MZ + `1.0.0.17` + embedded bundle `index-CTI6v7vS.js`; Linux = ELF, 35,539,488 B. `installers/` contains **only** the three artifacts + manifest — zero obsolete files (r16 set removed at r17 packaging, per established precedent).

## 4. OTP Fix `G-204118` — Inclusion Evidence

- **Regression test is permanent:** `nexus-core/src/tempmail/otp.rs` → `mod otp_pr_dataset_tests::test_shared_otp_engine_precision_recall_campaign` (20 labeled cases; asserts precision ≥0.9 AND recall ≥0.9 with the engine at **1.000/1.000**). It lives in the crate's test target → runs on every `cargo test --lib`, forever.
- **Binaries include the fix** — proven by build ordering (no byte-string of logic survives compilation, so this is the strongest available proof):
  - source fix timestamp `otp.rs` = 2026-12-11 06:22:54
  - Linux release binary built 06:31:52 · Windows PE built 06:33:04 — **both AFTER the fix**
  - full lib **72/72** re-run after the fix (includes the PR test) → the shipped source tree is the verified one
  - artifacts regenerated from those binaries (timestamps 06:33)
- The one honest caveat: static binary inspection can confirm version stamps and embedded assets, but cannot fingerprint a logic change — hence the ordering + test evidence above.

## 5. Version / Build-Info Coherence Matrix

| Component | Version evidence | Verified |
|---|---|---|
| Setup 1.0.0.17 | PE VI `FileVersion 1.0.0.17` + `ProductVersion 1.0.0` + description `Final-r17` | ✅ byte-check |
| Portable 1.0.0.17 | inner NEXUS.exe PE stamp `1.0.0.17` | ✅ byte-check |
| Linux 1.0.0.17 | `CARGO_PKG_VERSION` = `1.0.0` (3-part by design); revision `.17` carried by artifact name; live RPC `app_info` answered `name=NEXUS, arch=x86_64, ffmpeg 7.0.2-static` while the host was up | ✅ byte-check + live RPC |
| Frontend bundle | `index-CTI6v7vS.js` embedded in BOTH PE binaries | ✅ byte-check |
| Workspace binary | `application/backend/target/release/nexus-host` = same build as the Linux-zip binary | ✅ |

Known nuance (documented, not a defect): the 4-part revision exists as a PE resource on Windows artifacts; the Linux binary reports the 3-part cargo version via RPC by design.

## 6. What Was NOT Verifiable (honest limits)

1. **Native Windows runtime** — the sandbox is Linux. Installer UX, WebView2 bootstrapper, `win32_webview` shell, tray/icon behavior, Credential-Manager path (vs sealed-vault fallback) are **verified statically only** (PE structure, VI resources, embedded bundle, installer script audit). No Windows machine was used. This is the single largest unverified surface and it is unchanged since r16 (whose runtime behavior was verified by the owner on real hardware).
2. **T31 benchmark case** — live local 27B GPU inference: no GPU in sandbox → NOT_TESTABLE by design.
3. **sms24.me** — integration decision remains PENDING by owner (Cloudflare `use=reference`, terms 403). Not integrated; nothing simulated.
4. Live third-party TEMP-NUMBER endpoints were exercised during earlier sessions (SMSToMe 7 countries; ReceiveSMS 21) but any future behavior of external services is outside release guarantees.

## 7. Clean-State Attestation

- **Processes:** all `nexus-host` instances stopped (4173 down, verified); zero `cargo`/`rustc`/`makensis`/suite processes alive (`ps` grep = 0).
- **Temp scaffolds removed:** `/tmp/NEXUS-Portable`, `/tmp/NEXUS-Linux`, `/tmp/host4173.log`.
- **Workspace:** zero `*.tmp`/`*.bak`/`*.part`/scratch files under `/home/user/NEXUS` (find = empty); ad-hoc helper scripts from the session were already removed.
- **Artifacts:** `installers/` holds exactly the 3 frozen artifacts + SHA256SUMS.txt; no obsolete versions anywhere in the tree.
- **Sandbox-volatile toolchain** (`/var/tmp` ffmpeg, cargo-xwin caches, NSIS debs) is reproducible via the documented recipes (`documentation/` + tracker) and is not part of the deliverable.

---

## FREEZE DECLARATION

**NEXUS 1.0.0.17 is FROZEN as of 2026-12-11.**

- Source tree, artifacts, and documents are the frozen set; any future change starts a new release line (r18) with its own version stamp and re-verification — never a silent mutation of this one.
- Frozen set = `NEXUS` tree at the hashes above + `SHA256SUMS.txt` + the three documents (tracker, final report, this freeze report).
- Final accounting: **28/28 phases ✅ · 538 checks passed · 0 failed · 1 documented skip · 3 artifacts byte-verified · clean process/file state.**

*"Non dobbiamo dimostrare di saper aggiungere sempre qualcosa. Dobbiamo dimostrare di saper consegnare qualcosa fatto davvero bene."* — delivered.
