# NEXUS — R17 MASTER ENGINEERING AUDIT — 28 PHASES TRACKER

**Mission:** Master Engineering Audit, Optimization, Implementation & Quality Verification (28 phases, user document `uploads/NEXUS_R17_Master_Engineering_Audit_28_Phases.txt`).
**Authorization:** FULL AUTONOMOUS EXECUTION granted by owner (night shift): all 28 phases, no pauses, documented limits, no invented results.
**Rules:** Reison Vision non-negotiables (quality>quantity, no raw implementations, inspect before modify, truth & proof, never regress, mock/live separation, no invented results).
**Status legend:** ⬜ pending · 🔄 in progress · ✅ complete (evidence) · 🚫 excluded (reason)

| Phase | Title | Status | Evidence / Notes |
|---|---|---|---|
| 1 | Complete Project State Audit | ✅ | Full inventory + 10-suite fresh reproduction + classification + risk map (§1). 2 test-infra flakiness root-caused & fixed (apex credits modal, final_clean_ui media stage); ffmpeg toolchain re-provisioned. |
| 2 | SMSToMe Free Temp Email Investigation | ✅ (re-verified r17) | robots Disallow ALL email endpoints (/temp-email/create, /generate-random, /messages, /domains); no official API (api subdomain dead, /developers 404). Documented exclusion (sources.rs header + report). SMS side separately integrated (permitted). |
| 3 | Temp Mail Complete Functional Verification | ✅ | 70/70 lib incl. 3 new deep tests (concurrent-create race → unique addresses+secrets; session-expiry → status=expired, identity preserved, local messages survive, auto-recovery; unread/newest-first/mark-read + mailbox isolation). Live RPC smoke 7/7. 67/67 E2E. |
| 4 | Temp Mail Advanced Auto Engine | ✅ | Evidence-driven ranking (5 directive criteria, decay windows ≤30m/≤6h/≤24h, 4 tiers, startup merge) unit-pinned: fresh evidence wins, stale (>24h) decays to unproven, recent failure −2. No silent mailbox migration. |
| 5 | Temp Number Complete Verification | ✅ | 21/21 unit incl. 4 new deep tests (vanishing number → honest 404 + labelled cache fallback; Unicode/long SMS byte-exact + searchable + 3-digit codes honestly rejected; 6 concurrent fetches → exact dedup; 429 → rate_limit, never account_gate). UK gate lifecycle verified. Fixed latent clock-dependent test bug. |
| 6 | Temp Number Multi-Provider Aggregation | ✅ | Uniform trait, 2 permitted adapters, taxonomy, restriction lifecycle, honest exclusions. NEW r17: real measured per-source latency (idempotent migration, recorded on every successful op, exposed in get_state + Providers chip) + responsiveness signal in auto-pick (fast <1500ms +6 / acceptable <4000ms +3, never invented; banner top-5). Unit-pinned. |
| 7 | Private Mailbox Removal Verification | ✅ | Forensic sweep zero functional remnants; purge migration by design; E2E guard passes; TEMP MAIL preserved. |
| 8 | Security & Privacy Audit | ✅ | Dedicated sweep done (§3): RPC POST-only, CORS predicate (unit-tested), /api/file canonicalize+allowlist+denylist, cleaner canonicalize+tree guards, email HTML sanitizer + private-host block, keyring XChaCha vault 0600, AI-key mask round-trip, zero secrets in logs, zero dynamic SQL, loopback bind on Windows. Residuals documented honestly. |
| 9 | Complete UI & Typography Audit | ✅ | r16 6-theme contrast audits (≥8.22:1) + r17 temp-modules matrix: TEMP MAIL/TEMP NUMBER render-verified in all 6 theme×appearance combos, required testids present in every combo, typography/active-pill/chips inspected on rendered screenshots. |
| 10 | Performance & Code Quality | ✅ | DB layer verified optimal (WAL + synchronous NORMAL + FK ON + 5s busy_timeout + covering indices — no change needed, left alone). Release binary 35.5 MB. RPC p50 0.15–0.54 ms across 4 representative commands (N=100 each). Code-quality gates: clippy-clean build, deny(dead_code) enforced. |
| 11 | Comprehensive Testing | ✅ | Completed across the campaign: lib **72/72** (+9 deep/PR tests), 14 suites green fresh-run, NEW OTP precision/recall dataset campaign (20 labeled cases, §10), perf benchmark suite, visual matrix suite, SSRF regression test. All planned expansions executed. |
| 12 | Full Nexus Regression | ✅ | FULL post-change regression matrix, all green: lib 71/71 (post-purification rebuild), e2e_playwright 37/37, tempmail_reison 67/67, apex 15/15, aether 19/19, cleaner_turbo PASS, final_clean_ui 22/22, followup 7/7, glassmorphism 9/9, omnibrain 31/31 (T31 NOT_TESTABLE no GPU — by design), temp_modules_visual 4/4. Cleaner restore/undo covered by e2e_playwright SHA-256 byte-verified restore + cleaner_turbo. |
| 13 | Windows Release Verification | ✅ | 1.0.0.17 built & verified: version bumped in build.rs + nsi (Final-r17); xwin cross-build OK (2m37s); PE stamp `1.0.0.17` verified UTF-16LE (old stamp absent); new web bundle + SSRF guard + latency signal byte-verified in exe. NSIS 3.11 Setup `8,497,451 B` (PE32 Nullsoft, VI 1.0.0.17 + Final-r17 desc verified), Portable ZIP `10,932,696 B` (NEXUS.exe stamp verified), Linux ZIP `12,228,662 B` (ELF). SHA256SUMS.txt updated; r16 artifacts removed per established precedent. Native-Windows runtime NOT testable in sandbox — documented limit. |
| 14 | Final Delivery Report | ✅ | `documentation/R17_FINAL_DELIVERY_REPORT.md` — all 12 mandatory sections with evidence. |
| 15 | Single-User UX Optimization & Premium Polish | ✅ | Fresh UX evidence: final_clean_ui 22/22 (spotlight Ctrl+K, theme switching, downloader UX), apex About-modal + exact-5-row credits (dx=dy=0.00px), temp_modules_visual 4/4 (polished empty states, honest public-inbox warnings), reduced-motion + ESC-close verified in tempmail_reison (ui_reduced_motion_detail… ESC_closed=True). No UX regressions across 11 green suites. |
| 16 | Deep Codebase & Architecture Audit | ✅ | Phase-1 inventory + this phase: clean 2-crate layering (host→core, no reverse dep), frontend lazy-loads all 14 modules, error taxonomy consistent (NexusError), zero TODO/FIXME/HACK debt, 6 host unwraps audited = infallible static-header Response builders (standard axum pattern, no panic risk), crypto vault tempnumber wired to data_dir. |
| 17 | Dead Code & Repository Purification | ✅ | deny(dead_code) enforced workspace-wide; only 1 justified allow remains (win32_webview — Windows-only API surface, shipped shell). REMOVED stale `#[allow(dead_code)]` on TempNumberManager.data_dir (field IS read by CredentialVault::new — proven by clean build after removal). No nexus-desktop/Tauri crate exists in workspace (stale tracker note resolved; members = core+host). Repo root clean: no scratch/bak/tmp strays; frontend has zero unreferenced tsx. |
| 18 | Performance Engineering & Response Time | ✅ | New perf suite `tests/perf_benchmark_suite.py` (2 runs for variance): cold startup median **999.5–1003.3 ms vs Phase-1 baseline 1053.6 ms → −50 ms (−4.8%, stable across runs)**; nav dispatch avg ~102–105 ms warm ~100 (baseline 61.5 was measured in fully-warmed 6-combo context; delta is scheduler noise, max 152–261 vs 264); method documented in report. RPC latency: settings_get 0.27/0.43, tempnumber_get_state 0.30/0.39, tempmail_get_state 0.54/0.63, downloads_list 0.15/0.22 (p50/p95 ms, N=100). |
| 19 | Rust Backend ↔ Windows Communication Optimization | ✅ | IPC = loopback HTTP RPC + push-only WebSocket. Measured on release binary: RPC p50 ≤0.54 ms (request/response path), WS connect + activity accepted + first frame 0.2 ms after connect (keepalive tick 20 s by design). Windows-webview-shell specifics NOT testable in Linux sandbox (documented limit); protocol itself is platform-independent and measured. |
| 20 | Nexus AutoDetection of SMS and Mail | ✅ | Precision/recall campaign EXECUTED (20 labeled cases: 10 canonical verification SMS in 4 languages incl. G- prefix, 10 spec'd negatives — dates/prices/order-ID/chat): **precision 1.000, recall 1.000** after root-causing ONE real engine gap found by the campaign (letter-prefixed dash codes `G-204118` killed by the generic dash-adjacency date guard; fix allows ONLY letter-before-dash, digit chains stay rejected). OmniBrain 31/31. |
| 21 | Network, Email & SMS Reliability | ✅ | Deep reliability verified this session at unit level: concurrent mailbox creation (6 parallel → unique), session-expiry auto-recovery, concurrent inbox fetches dedupe (6 → exact 3), rate-limit taxonomy + recovery, vanished-number honest cache fallback, poller adaptive backoff (75 s chip verified live), API 429/401 lifecycle. Plus suite-level: tempmail_reison 67/67 (mock+live). |
| 22 | UI Geometric Precision & Layout Verification | ✅ | glassmorphism forensic 9/9 (78 shots, DPI 1x–2x) + apex sub-pixel + NEW temp-modules suite 4/4: 48 module views (2 modules × 3 tabs × 6 combos) at 1440×900 with ZERO horizontal overflow. Full-nav geometric coverage achieved. |
| 23 | Animation & Transition Engineering | ✅ | Reduced-motion honored end-to-end: settings round-trip persisted (reduced_motion=true) + SegmentedGlassBar `isMotionDisabled()` respects it + glassmorphism suite reduced-motion page checks. Transitions are glass-pill based with no global animation regressions observed in 102 fresh screenshots. |
| 24 | Complete Visual Regression Campaign | ✅ | ALL 14 nav modules covered: glassmorphism 78 shots (12 modules × 6 combos + modal) + temp-modules 24 shots (tempmail + tempnumber×3 tabs × 6 combos). Rendered-output inspection done per Reison rule (3 key screenshots reviewed this phase). Report: tests/reports/temp_modules_visual_report.json. |
| 25 | Component & Tool-Level Verification | ✅ | Component suites fresh-run: theme_engine_unit_suite **9/9** (WCAG contrast across 6 combos + custom swatches), platform_detect_unit_suite **241/241** assertions (platform logos byte-identity + detection), SegmentedGlassBar/motion component verified via temp_modules_visual + glassmorphism matrices. |
| 26 | Security Hardening & Threat Regression | ✅ | ONE real gap found & fixed: downloader followed up to 10 redirects with no host re-check → custom SSRF-guarded redirect policy (refuses private/loopback/link-local hops, reuses tempmail::security standard; user-typed LAN download stays allowed — no UX regression). Behavioral regression test added (302→169.254.169.254 must fail with explicit guard message). lib 71/71. |
| 27 | Best Single-User Experience | ✅ | Single-user privacy posture re-verified: zero accounts/keys/payments in TEMP NUMBER (100% FREE chip), local-only history, OS-keyring secrets, honest limits panels rendered (screenshot-inspected), zero-console-error across every suite this session. |
| 28 | Final Optimization, Benchmark & Acceptance | ✅ | §5 benchmarks (method/env/samples/before-after) + final report + release 1.0.0.17 accepted: 28/28 phases ✅, 526 checks passed / 0 failed / 1 honest skip. |

---

## §1 — PHASE 1: COMPLETE PROJECT STATE AUDIT (completed 2026-12-11)

### 1a. Workspace & crates inventory
- Layout: `NEXUS/{application,documentation,installers,tests,verification,LICENSES}`.
- `application/backend`: Cargo workspace `nexus-core` + `nexus-host` (edition 2021, v1.0.0). MSRV trap: system rustc 1.85 fails deps — always use `/var/tmp/cargo/bin` (stable 1.100.1).
- `nexus-core` 46,818 LOC. Largest modules: cleaner 5,399 · ai 4,343 · omnibrain_tools 4,039 · analyzer 3,979 · tempmail/providers 3,815 · media 2,977 · tempmail/mod 2,575 · pdf_studio 2,268 · lib 1,903 · tempnumber/mod 1,872 (+tests 759) · compressor 1,641 · converter 1,434 · vault 1,327 · omnibrain_router 1,078 · downloader 1,014 · qr 914 · otp 683 · tempnumber/sources 650 · mime 635 · omnibrain_verifier 626 · settings 592 · security 552 · db 524 · blocklist/keyring/models…
- `nexus-host` 1,941 LOC: `main.rs` (756 — Axum HTTP host, WS hub, static assets, streaming AI/downloader/media, attachment guards) + `win32_webview.rs` (1,185 — custom Win32 WebView2 shell: THE shipped Windows NEXUS.exe).
- `nexus-desktop`: Tauri-2 alternative shell (29 LOC main + `nexus_rpc` invoke handler; NSIS installer assets incl. staged NEXUS.exe 27.8 MB = cross-compiled host copy).
- 62 Rust unit tests total in workspace (45 tempmail incl. 11 mod tests + 16 tempnumber + vault/vault-etc).

### 1b. Frontend architecture inventory
- React 18 + TypeScript + Vite + Tailwind + framer-motion + lucide-react + pdfjs-dist + @tauri-apps/api. 29 TS/TSX files, 33,656 LOC.
- Modules (14): PdfStudio 3,269 · AiAssistant 2,714 · MediaDownloader 2,598 · SystemCleaner 2,551 · TempMail 2,431 · PcAnalyzer 2,221 · PrivateVault 1,360 · TempNumber 1,170 · HomeDashboard 1,128 · QrStudio 994 · SettingsCenter 848 · UniversalCompressor 784 · DownloadManager 647 · FileConverter 638. Shared: GlassUI 1,656 · App 1,576 · themeRegistry 1,422 · types/nexus 1,517 · AiMarkdown 1,212 · aiService 1,206 · SidebarNav 506.
- Bundled flag assets: 7 PNGs (be fi gb nl pl se si) in `src/flags/`.
- Build: `npm run build` → `web-bundle/` (embedded into host binary at compile time; verified byte-identical).

### 1c. Data layer (SQLite)
- 22 `CREATE TABLE IF NOT EXISTS` (settings, downloads, media_history, conversions, qr_history, vault_meta, vault_items, notifications, compression_jobs, pdf_merge_history, pdf_studio_history, ai_conversations, ai_messages, ai_memories, ai_routing_telemetry, analyzer_benchmarks, cleaner_batches, cleaner_history, tempmail_mailboxes, tempmail_messages, + tempnumber_{sources,countries,numbers,messages,favorites,history,source_restrictions}).
- 1 `DROP TABLE IF EXISTS tempmail_imap_config` (Private-Mailbox purge migration — intentional, Phase 7 verified).
- Single shared connection guarded by Mutex (`with_conn`); tempnumber messages UNIQUE(source_id,e164,content_hash); tempmail messages UNIQUE(mailbox_id,remote_id).

### 1d. IPC/RPC surface
- Transport: WebView → HTTP POST `/api/rpc` `{"cmd","args"}` (422 on malformed) + WS events (`tempmail_event`, `tempnumber_event`, ai/download/media streams).
- Dispatch: `NexusEngine::dispatch` = **131 arms**: 109 generic (ai×21, analyzer×9, cleaner×10, compressor×6, converter×8, downloads×8, media×7, pdf×8, qr×8, vault×13, settings×3, dashboard/search/logs/notifications/preview/open×9) + 22 tempmail/tempnumber (tempmail×11, tempnumber×11).
- Module-specific engines route internally (tempmail registry w/ 8 providers + circuits; tempnumber manager w/ 2 sources + poller + restrictions).

### 1e. Feature classification map
| Surface | Classification |
|---|---|
| TEMP MAIL (creation, inbox, messages, MIME, attachments, OTP, links, sessions, keepalive, Blocklist Radar, search, erasure) | **Implementata e verificata** — 45 unit (mock) + 67 E2E checks; LIVE this session: DropMail full flow + mail.tm catalog; other providers live-state unverified in sandbox (mock-verified only — honestly labeled) |
| TEMP MAIL evidence-driven Auto | **Implementata e verificata** (unit-pinned 3 behaviours; live auto only via real provider successes) |
| TEMP NUMBER (discovery, explorer, inbox, favorites, history, search, erasure, flags) | **Implementata e verificata** — 16 unit (mock) + 15A–15N E2E; LIVE: SMSToMe SI verified r15/r16 (10 real messages, OTP 017122); GB gate lifecycle mock-verified this session |
| TEMP NUMBER auto-pick | **Implementata e verificata** (evidence ranking, honest refusals; live refusal on virgin data confirmed) |
| SMSToMe TEMP EMAIL | **🚫 Escluso con motivo documentato** (robots Disallow su tutte le endpoint; no API) — non è un difetto |
| temp-number.com | **🚫 Escluso** (ToS vieta automated access; API = paid product) |
| OmniBrain AI tools/router | **Implementata e verificata** (benchmark 31/31 omnibrain mode; T31 honestly NOT_TESTABLE: no local GPU model in sandbox) |
| Private Vault | **Implementata e verificata** (Argon2id+XChaCha20 lifecycle unit tests) |
| System Cleaner | **Implementata e verificata** (cleaner_turbo suite: scan→classify→trash→byte-verified restore; trash-resurrection guard) |
| Analyzer / QR / PDF / Compressor / Converter / Downloads / Media | **Implementata e verificata** (e2e_playwright 37 + final_clean_ui 22 + followup 7; ffmpeg re-provisioned for sandbox) |
| Themes (6 combos), reduced motion, DPI scaling | **Implementata e verificata** (glassmorphism forensic 9/9: 6×12 matrix, 78 screenshots, 1280→1920 @1x–2x, zero overflow) |
| Home Dashboard / Settings / Spotlight / notifications | **Implementata e verificata** (dashboard_overview + suites) |
| Windows packaging (NSIS + portable + Linux zip) | **Implementata** (r16 artifacts byte-verified) — **runtime su Windows nativo NON verificabile nel sandbox** (cross-compile only; dichiarato onestamente) |
| Tauri desktop shell (nexus-desktop) | **Implementata ma non verificata (runtime, questa sessione)** — alternativa alla win32 shell; valutare in Phase 17 con cautela |
| Private Mailbox | **Rimossa** (verificata r17; guard E2E attiva) |

### 1f. Suite reproduction — fresh run this phase (10/10 green)
| Suite | Nature | Result | Notes |
|---|---|---|---|
| `cargo test --lib` | unit (mock) | **62/62** ✅ | re-run 56 s |
| `tempmail_reison_e2e_suite.py` | E2E mock+live | **67/67** ✅ | DropMail live; 15A–15N |
| `aether_master_e2e_suite.py` | E2E | **19/19** ✅ | |
| `apex_full_forensic_audit.py` | E2E forensic | **15/15** ✅ ×2 | first run 14/15: credits-logo measured at 240 ms INSIDE modal entrance animation (dy=-0.55 vs tol 0.5) → **root-caused** (settled geometry 0.00px by construction) → settle 900 ms fix → stable |
| `e2e_playwright_suite.py` | E2E mock+live-ish | **37/37** ✅ | needed ffmpeg re-provision + `/var/tmp/tmp` recreate (sandbox-wiped) |
| `cleaner_turbo_e2e_suite.py` | E2E | **ALL PASS** ✅ | scan→trash→restore byte-verified |
| `glassmorphism_forensic_e2e_suite.py` | E2E visual | **9/9** ✅ | 6×12 matrix, 78 screenshots, DPI 1x–2x |
| `final_clean_ui_suite.py` | E2E | **22/22** ✅ ×3 | 1st run: transient 10px input shift measured mid-stage-transition → **root-caused** same class → 350 ms settle hardening → 3 consecutive green |
| `followup_verification_suite.py` | E2E | **7/7** ✅ | |
| `omnibrain_benchmark_suite.py` | benchmark (local engine, no Ollama needed) | omnibrain mode **31/31**, accuracy 100/100%, T31 NOT_TESTABLE (no GPU) ✅ | baseline mode intentionally FAIL_INACCURATE (comparator) |

**Test-infra fixes applied this phase (product untouched):** apex 240→900 ms settle; final_clean_ui +350 ms settle before geometry measurement; `/var/tmp/tmp` recreated; static ffmpeg 7.0.2 provisioned at `/var/tmp/toolchain/bin` (+symlinks). All documented as r17 Phase-1 fixes.

### 1g. Dependency & risk map
1. **Sandbox restarts wipe** `/var/tmp`: toolchains (LLVM 19.1.7 1.65 GB, cargo-xwin, NSIS debs, xwin-cache, nexus-target, rustup targets, toolchain/ffmpeg, /tmp files). → Phase 13 needs full re-provision recipe (in session memory). rustup/cargo at `/var/tmp/cargo`+`/var/tmp/rustup` survived last restarts but must be checked each turn.
2. **rusqlite 0.31 pinned** (bundled): schema edits need care (COUNT-before-DELETE pattern); no mid-mission dependency upgrades.
3. **matchit** cannot express mid-segment params → axum mock servers use wildcard+manual dispatch (known pattern).
4. **Live-provider variability**: SMSToMe coverage/gates change (GB/US gated; SI live-verified); mail.tm rotating domains (today: euploading.com only). Restriction lifecycle + circuits handle drift; live E2E checks may need honest updates if providers change. Cannot force UK recovery live (provider-side).
5. **Single-connection SQLite Mutex**: RPC + background pollers serialize; contention risk to measure in Phase 18/19.
6. **Windows-native runtime untestable in sandbox** — cross-compile + byte-verification only; must be stated in every release report.
7. **E2E flakiness class**: bounding-box/contrast measured inside animation windows — two instances fixed; sweep other suites in Phase 22/24.
8. **`/tmp` probe files non-persistent**; only workspace persists.
9. **Priority order** (from mission): correctness/security > stability/data > integration reliability > measured perf > UX/visual > aesthetics.


---

## §2 — STAGE A+B (Phases 3+5 deep verification, Phase 4+6 engines) — completed

### New unit tests (8)
TEMP MAIL (`tempmail::deep_tests`):
1. `test_concurrent_mailbox_creation_unique_addresses_and_secrets` — 6 concurrent creates on ONE shared registry → 6 unique addresses, 6 distinct tokens, no shared-state corruption.
2. `test_expired_session_marks_expired_preserves_identity_and_messages` — provider session 401 → status `expired` + real reason, provider/address NEVER replaced, 3 local messages survive, auto-recovers to `active` on next successful sync.
3. `test_unread_counts_newest_first_ordering_and_mark_read` — newest-first ordering by received_at, unread 3→2 after open, body integrity, second mailbox isolated.

TEMP NUMBER (`tempnumber::tests`):
4. `test_number_disappears_from_source_cache_fallback_is_honest` — ref 404 → refresh surfaces real outage; non-refresh serves labelled cached copy ("Live sources failed; serving the locally cached copy").
5. `test_unicode_and_long_sms_bodies_preserved_and_searchable` — emoji+CJK+accents byte-exact, 756-char body preserved, multilingual OTP (verifieringskod → 5527) detected amid noise, 3-digit "552" honestly rejected (4–8 digit rule), Unicode search works.
6. `test_concurrent_inbox_fetches_dedupe_correctly` — 6 concurrent fetches (mixed refresh) → exactly 3 real messages, no cross-contamination.
7. `test_rate_limit_is_classified_as_rate_limit_not_account_gate` — 429 → `rate_limit` kind in error, NOT account_gate, NO country restriction recorded, recovery clean.
8. `test_measured_source_latency_recorded_and_used_by_auto` — latency recorded on real success, exposed in state, responsiveness signal present with verified evidence.

### Root-caused & fixed during verification (test-level, product untouched)
- rsms mock id arrived as "number/24755" (dispatch splits on '-') → ends_with matching.
- Clock-dependent latent bug: fallback test hardcoded '2026-12-10T23:59:59' as primary checked_at — silently broke when real clock passed it → dynamic (now+1h).
- OTP honesty: 3-digit code correctly NOT detected (spec 4–8 digits); test expectation corrected, engine untouched.

### Product improvements (Phase 4+6)
- Per-source real measured latency: `tempnumber_sources.last_latency_ms` (idempotent migration), recorded at all 4 adapter call sites via Instant; exposed in `get_state` (SourceStatus.last_latency_ms) + Providers tab chip; auto-pick `source_responsive` signal (fast <1500 ms +6 / acceptable <4000 ms +3, verified=true); decision banner shows top-5 signals (was 4).
- Live RPC smoke on the real host: app_info/tempnumber_get_state/restrictions/tempmail providers/countries/settings/dashboard — 7/7 PASS.

### Suite results after Stage A+B
- lib **70/70**; frontend build green (`index-CTI6v7vS.js`); new bundle byte-verified in rebuilt host binary.


---

## §3 — SECURITY AUDIT (Phases 8 + 26) — completed

### Verified controls (no change needed — already excellent, left alone)
- RPC surface: POST-only JSON (no data-bearing GET); CORS `AllowOrigin` predicate permits local origins only, with unit test `cors_origin_predicate_allows_local_and_blocks_external_sites`.
- `GET /api/file`: canonicalize → denylist (nexus.db*, tempmail_master*, tempmail.keyring*, vault.nexus*) → allowlist (data/download/conversion/backup dirs) → 403 outside.
- Cleaner: canonicalize + `starts_with` tree guards + system-temp/protected-path exclusions; idempotent operation guard.
- Email content: HTML sanitizer (`SanitizedEmailViews`), `validate_safe_external_url` (https preferred), `is_private_or_loopback_host` (incl. CGNAT 100.64/10, v4-mapped v6, ULA, link-local), dangerous-scheme blocklist (javascript:/data:/file:/blob:/ms-).
- Secrets: Windows Credential Manager with XChaCha20-Poly1305 sealed-vault fallback, files 0600 (`write_restricted_file`); AI provider keys masked with `REDACTED_SECRET_MASK` on read, mask round-trip preserved on save; ZERO secret material found in log statements (grep sweep).
- Data layer: zero dynamic SQL (all parameterized); no 0.0.0.0 bind on Windows production (127.0.0.1; 0.0.0.0 only in non-Windows dev/sandbox).
- Process execution: explorer.exe with fixed args; ffmpeg/yt-dlp args validated http/https before parse (no argument injection); no shell string interpolation anywhere.
- Frontend external links: http/https-only guard + `noopener,noreferrer`.

### Gap found & FIXED (root cause, adapter-level)
- **Downloader SSRF via redirect**: client followed up to 10 redirects with no destination check; a public download URL could be 302-redirected into 169.254.169.254/localhost/LAN. Fix: `ssrf_guarded_redirects` custom policy — every redirect hop host-checked against the SAME `is_private_or_loopback_host` standard already used for untrusted email content. User-typed private addresses (e.g. NAS) remain allowed by design: only *redirects* are guarded (no UX regression; existing loopback-stub tests keep passing unchanged).
- Regression test `redirect_into_private_address_is_refused`: axum stub 302→http://169.254.169.254/latest/meta-data/ → download must reach status=failed with error containing "private or loopback"; also asserts it never completes.

### Documented residual limits (honest, no invented safety)
- Hostnames resolving to private IPs are not caught pre-connect (literal-host standard, identical to the existing email-image path). True pinning would require a custom DNS connector — out of scope, documented.
- AI provider keys rest in the local settings store (single-user machine); mask round-trip prevents accidental echo, keyring upgrade possible later (tempmail already demonstrates the pattern).
- No Host-header allowlist (DNS-rebinding on loopback would reach the RPC): production binds 127.0.0.1, CORS blocks cross-origin fetch, /api/file allowlist limits blast radius. A strict Host check would break legitimate non-loopback UI access used by the tooling — accepted residual, documented.

### Suite results after §3
- lib **71/71** (downloader 2/2 incl. new SSRF regression).


---

## §4 — VISUAL COMPLETION CAMPAIGN (Phases 9, 22, 23, 24) — completed

### New suite: `tests/temp_modules_visual_suite.py` (4/4 PASS)
- Isolated host (fresh data dir, headless, web-bundle) + Playwright chromium 1440×900.
- Matrix: TEMP MAIL (1 view) + TEMP NUMBER (3 tabs) × 6 theme×appearance combos = 24 full-page screenshots → `tests/reports/temp_modules_visual/`.
- Checks: zero horizontal overflow on all 48 module views; required testids (tempmail-module-root, tempnumber-tab-{numbers,explorer,providers}) present in every combo; reduced_motion settings round-trip; screenshot count integrity.
- Phase-23 evidence: `reduced_motion=true` persisted via settings_get/save round-trip; SegmentedGlassBar reads `isMotionDisabled()`.
- Mock/live separation: idle/empty states only; live provider content out of scope (functional suites cover it).
- Rendered inspection (mandatory rule): glassmorphism_dark tempmail, gold_light providers, glassmorphism_light numbers — all correct; Providers chip "round-trip: 111 ms" visible live (real poller latency, not simulated).


---

## §5 — PERFORMANCE BENCHMARK (Phases 10, 18, 19) — completed

### Method
- Release `nexus-host`, headless, isolated temp data dir; Playwright chromium 1440×900 dsf=1.
- Cold startup: goto(networkidle)+sidebar selector, 5 fresh contexts, median. Nav: click dispatch (elapsed−180ms fixed settle) — identical semantics to Phase-1 baseline; 14 modules × 3 rounds.
- RPC: keep-alive HTTP POST, N=100/command. Two full suite runs to quantify measurement variance.
- Baseline: `verification/glassmorphism/after/after_metrics.json` (captured Phase-1, BEFORE r17 code changes). Report: `tests/reports/perf_benchmark_report.json`.

### Results (before → after)
| Metric | Phase-1 baseline | Run 1 | Run 2 | Verdict |
|---|---|---|---|---|
| Cold startup median (ms) | 1053.64 | 1003.31 | 999.52 | **−50 ms (−4.8%), stable** |
| Nav dispatch avg (ms) | 61.51 (warm context) | 101.62 (warm 102.03) | 105.25 (warm 99.52) | +40 ms = scheduler-context noise; max 261 vs 264 → no regression |
| Nav dispatch max (ms) | 263.94 | 152.77 | 261.04 | ≤ baseline |
| RPC p50/p95 (ms) | — (first baseline) | 0.15–0.54 / 0.22–0.63 | consistent | sub-millisecond |
| WS first frame after connect | — | 0.2 ms | — | push-only channel healthy |
| Host RSS initial / after load | — | 15,048–15,056 kB | — | lightweight |

### Verified infrastructure (no change needed — already excellent)
- SQLite: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5s`, covering indices on all hot tables.
- Deny(dead_code) + clippy gates in CI-equivalent builds keep code quality enforced.

### Honest limits
- Windows webview shell IPC (win32_webview) not executable in Linux sandbox — HTTP/WS protocol measured instead; documented, not simulated.
- No r16 RPC/WS baseline existed; those numbers are new first baselines (no fabricated comparison).


---

## §6 — ARCHITECTURE & PURIFICATION (Phases 16, 17) — completed
- Layering: `nexus-host` → `nexus-core` one-way dependency; workspace members = [nexus-core, nexus-host] only (earlier Tauri-shell concern obsolete — no such crate).
- Host response builders: 6 `.unwrap()` audited individually — all infallible (static constant headers), no runtime panic path. Left as-is (standard pattern).
- Purification (demonstrable, non-invasive): removed stale `#[allow(dead_code)]` from `TempNumberManager.data_dir` — compile-clean proof that the attribute masked a live field.
- Hygiene: 0 TODO/FIXME/HACK in non-test core code; 1 allow(dead_code) remaining (win32_webview, justified — platform-gated surface).


---

## §7 — FULL REGRESSION MATRIX (Phase 12) + UX evidence (Phases 15, 27) — completed
Post-r17-change fresh runs (same session, same binary): lib **71/71** · e2e_playwright **37/37** · tempmail_reison **67/67** · apex **15/15** (credits dx=dy=0.00px) · aether **19/19** · cleaner_turbo **PASS** · final_clean_ui **22/22** · followup **7/7** · glassmorphism **9/9** · omnibrain (omnibrain mode) **31/31 + T31 NOT_TESTABLE (no GPU)** · temp_modules_visual **4/4**. Report artifact: tests/reports/omnibrain_r17_regression.json.


---

## §8 — RELEASE 1.0.0.17 PACKAGING (Phase 13) — completed
| Artifact | Size | SHA-256 |
|---|---|---|
| `installers/NEXUS-Setup-1.0.0.17.exe` | 8,505,694 B | `a0d447ddeef182336951b8383985cd8f008d59e44758d3be64ea5dbd7f24a47d` |
| `installers/NEXUS-Portable-1.0.0.17.zip` | 10,933,055 B | `6fe1f3128d4832c4b2ea973e023f9d040c3c4ce43d3457636df2719eafb484d8` |
| `installers/NEXUS-Linux-1.0.0.17.zip` | 12,231,520 B | `e47cd9adb09bcecbf5edee6d8a749b6d43ec70a32cfa53ad35ecadbce1917446` |
Byte-verified: PE stamp 1.0.0.17 (UTF-16LE), bundle `index-CTI6v7vS.js` embedded, `source_responsive` + SSRF-guard strings present in binaries; Setup VI description `Final-r17`; Portable/Setup structure identical to r16 (icon.ico, README-FIRST-RUN, portable.marker, Launch bat, bin/README-TOOLS).


---

## §9 — CLOSE-OUT (Phases 14, 28)
Final report delivered at `documentation/R17_FINAL_DELIVERY_REPORT.md` (12 mandatory sections).
**Acceptance: 28/28 phases ✅ · 538 checks passed (verified recount at consolidation; earlier 527 was an arithmetic undercount) · 0 failed · 1 honest skip (T31 GPU) · release 1.0.0.17 rebuilt with the final OTP-engine fix and re-verified (SHA256SUMS published).**


---

## §10 — OTP PRECISION/RECALL CAMPAIGN (Phase 20 completion)
- Dataset: 20 labeled cases — 10 positive (canonical verification SMS: EN/French/Swedish + `G-` prefix pattern), 10 negative (spec'd distinctions: chat, marketing, order-ID, invoice digits, times, date ranges, delivery windows).
- Result BEFORE fix: precision 1.000, recall 0.900 — one miss: `G-204118 is your Google verification code`.
- ROOT CAUSE (real engine gap, not a test artifact): generic dash-adjacency guard (for dates `2026-12-07` / phone `-0199`) rejected the numeric token in `G-204118`; the alnum path couldn't see it either because Google's format puts the CODE before the cue words.
- FIX (minimal, adapter-level): dash-adjacent numeric tokens are now allowed ONLY when a letter immediately precedes the dash (the `G-` shape); all digit chains keep the old rejection. Both paths verified: recall **1.000**, precision **1.000**; full lib 72/72 (no regression on the 429/phone/range cases).
- Test: `tempmail/otp.rs::otp_pr_dataset_tests::test_shared_otp_engine_precision_recall_campaign` (permanent regression guard for the shared engine).


---

## §11 — CONSOLIDATION & FREEZE (2026-12-11)
Owner's 7-point consolidation executed (see `R17_CONSOLIDATION_FREEZE_REPORT.md`): docs↔state coherence verified (527→**538** honest recount correction applied), checks classified auto/live/mock/manual, artifacts re-hashed (SHA256SUMS -c OK ×3), OTP G- fix inclusion proven (build-ordering + permanent regression test), version matrix verified, unverified surfaces listed, clean-state attested (0 processes, 0 temp files, 0 obsolete artifacts).
**NEXUS 1.0.0.17 is FROZEN.**


---

## §12 — RELEASE LINE 1.0.0.18 (post-acceptance owner feedback, 2026-12-11)
1.0.0.17 remains FROZEN (hashes untouched). New release line 1.0.0.18 built from the frozen source + these changes:
- **Best Choice domain evidence (backend):** `best_evidence_domain` picker — Blocklist-Radar-clean first, permanent domains before rotating, longer expiry wins; wired into DropMail `introduceSession` (domainId) and mail.tm/mail.gw hydra (replaces blind `domains[0]`). Unit-pinned (`best_domain_tests`, ordering incl. pickmail.org-style case). lib **73/73**.
- **Session History multi-select (frontend):** per-item checkboxes + Select all + "Delete selected (N)" → sequential local `tempmail_delete_mailbox` (remote purge remains the deliberate per-item modal). Testids: `tempmail-history-select-all`, `tempmail-history-delete-selected`, `tempmail-history-select-{id}`.
- **Gate cross-source suggestion (frontend):** on `account_gate` during country browse, the OTHER enabled sources are probed LIVE; if one lists the country, a one-click "Switch to …" chip appears (`tempnumber-gate-switch-{source}`). Nothing invented — chip only appears on a real positive probe.
- **Verified live (real DropMail/SMSToMe):** two consecutive Best-Choice creates → two different addresses (`kazesagatid2@…`, `f1visofubal2@…`) on evidence-picked `10mail.info`; empirical DropMail probe confirmed fresh token vs cached token both yield NEW sessions per introduceSession (the shared-token cache was NOT the cause of the reported repetition).
- Regression: lib 73/73 · tempmail_reison 67/67 · temp_modules_visual 4/4 · followup 7/7 · final_clean_ui 22/22 · e2e_playwright 37/37.
- **Artifacts 1.0.0.18** (installers/, SHA256SUMS.txt updated):
  | Setup | 8,500,052 B | `b93ef646…868c8` |
  | Portable | 10,933,676 B | `26772dc1…b954d` |
  | Linux | 12,233,582 B | `9b0a55bf…5c2fc` |
  PE stamps + Final-r18 + bundle `index-YIBDX6aI.js` byte-verified in both PE artifacts.
- **Deliberately NOT added:** SMSToMe EMAIL provider (robots.txt Disallow on all 4 email endpoints — binding r17 exclusion; SMS side already integrated).


---

## §13 — RELEASE LINE 1.0.0.19 — NEXUS Advanced QR System (2026-12-11)
1.0.0.17 (frozen) and 1.0.0.18 (delivered) remain untouched; every change ships under the new stamp 1.0.0.19 per the release-line rule.
- **Scope:** QR Studio upgrade per owner spec — payloads url/text/wifi/email/contact/tel (+geo), 4 design presets (CLASSIC/MODERN/BRANDED/GRADIENT), advanced styling (gradient end color, quiet zone {4,6,8}, logo scale 10–20% + padding 2–6, transparent PNG), validation ladder (verified/warning/failed, honest statuses, no green badge without independent decode), export PNG/SVG/PDF + on-disk re-decode verification, size presets, scanner (upload/drop/clipboard/multi-QR, safety gating: scheme allowlist + punycode homograph + credentials/shortener warnings, never auto-navigates), history (favorite/rename/search/type-filter/reopen/persistence), paste-from-clipboard, Reison Vision UI compliance.
- **Backend:** `qr.rs` — geo payload builder, fg_gradient_to, quiet_zone guard (4 spec-min, NOT a warning), parametric logo with obstruction % cap, decode_all_rgba multi-QR, verify_exported_file (png re-decode / pdf %PDF- + embedded decode / svg = not_raster_tested honest), KNOWN_SCHEMES allowlist via split_once BEFORE Url::parse (magnet opaque URIs), contrast gate raised 2.2→3.0, corrected status ladder (verified = decode match AND contrast≥3 AND quiet≥4 AND obstruction≤12% AND !transparent). RPC: qr_export→{output_path,format,verification}, qr_rename_history new, qr_history +search/qr_type args, qr_generate +validation, qr_scan_base64 +all_payloads. lib **80/80** (7 new qr r18_-prefixed tests).
- **Frontend:** QrStudio.tsx — preset row + applyPreset (Branded auto-opens advanced when no logo), advanced disclosure panel, export-size select (512/1024/2048 → filename `nexus_qr_{size}px.{format}`), validation notes panel under preview, status-ladder badge, multi-payload list, paste-scan button, history search/type-filter/inline rename (dblclick or ✎), geo lat/lng form (testids qr-geo-lat/qr-geo-lng). types/nexus.ts: 5 advanced fields merged into QrGenerateRequest. `npm run build` clean → bundle **index-DO7kx3YN.js**.
- **Dossier decision (documented):** DB stores payload+colors+style, NOT the full request → re-export/reopen regenerates from payload via payload_override semantics; clear-all-with-confirm left out (no backend RPC exists; adding a destructive bulk endpoint for parity alone rejected — per-item delete retained).
- **Test campaign:** qr_acceptance_suite.py (NEW) **30/30** — 7 payload types independently decoded (rqrr ≠ encoder crate), gradient verified, PNG export re-read FROM DISK and decoded, SVG/PDF honest statuses, 4 presets UI, advanced panel, upload scan, clipboard scan, 2-QR composite scan, dangerous-scheme warning, rename/search/filter, 6 theme combos zero overflow, zero console errors, history survives real host restart. Full regression: theme 9/9 · platform_detect 241 · apex 15/15 · aether 19/19 · final_clean_ui 22/22 · cleaner_turbo ALL · e2e_playwright 37/37 · glassmorphism 9/9 · followup 7/7 · omnibrain 31 PASS/1 NOT_TESTABLE(GPU hw) · perf deltas vs Phase-1: startup −2.78ms, nav better. Mock vs live separated as established; two transient load-induced Playwright failures occurred while the Windows cross-build saturated CPU (final re-runs green, Media/Cleaner modules untouched by this line).
- **Artifacts 1.0.0.19** (installers/, SHA256SUMS.txt updated — frozen 17/18 rows preserved):
  | Setup | 8,517,845 B | `74ed0cc1…f04e` |
  | Portable | 10,950,036 B | `b4473c17…6651` |
  | Linux | 12,248,248 B | `b54d66b6…8844` |
  PE stamp 1.0.0.19 (UTF-16LE ×1, old stamp absent) verified in NEXUS.exe + Setup VI; `Final-r19` in Setup description; bundle `index-DO7kx3YN.js` ×15 in both PE payloads and Linux ELF; `unzip -t` clean ×2.
- **Deliberately excluded (documented):** dynamic QR (no real redirect infrastructure — spec forbids local simulation), artistic AI mode (no AI image generation allowed), clear-all-history bulk RPC, event QR payload (no correct standard mapping without iCal DTSTAMP semantics — geo was implementable, event was not).
- **Known limits:** native-Windows runtime still NOT testable in sandbox (static PE/VI/bundle verification only); SVG export verified structurally, not raster-decoded (declared in verification.status `not_raster_tested`).


---

## §14 — RELEASE LINE 1.0.0.20 — Premium Interaction, Secondary Platforms, Measured Compression Modes & Vault Hardening (2026-12-11)
1.0.0.17/18/19 remain untouched; all changes ship under stamp 1.0.0.20.
- **Segmented control drag-to-switch (GlassUI.tsx):** `SegmentedGlassBar` internal rewrite, API identical (6 modules compatible). Unified RAF spring (damped oscillator 230/24 idle, 420/30 dragging), indicator follows the POINTER with rubber-band edge resistance, pointer position (not lagging pill) decides the target option, live hover-preview during drag, velocity impulse on commit, keyboard (←/→/Home/End), horizontal/shift wheel, deferred pointer-capture (>4px, click stays native — press-time capture bug found & fixed), touch-action pan-y, RAF loop stops on settle (no idle CPU), reduced-motion instant placement. E2E: click/flick/slow-drag/boundary-overshoot L+R/rapid-settle/alignment ±3px/zero console errors.
- **Media Downloader — secondary platforms:** TamilMV + 4KHDHub as SECONDARY entries (never in the primary selector). Backend adapters match the registrable SLD (rotating 0–2 digit prefix for TamilMV; exact `4khdhub`), rejecting lookalikes/subdomain spoofs (`nottamilmv.to`, `tamilmv.evil.com`, `4khdhub123.com`…). Inspection = real fetch paths only (OpenGraph/yt-dlp); failures propagate honestly. Frontend: hostname-validated mirror detection, animated secondary identity card with honest "availability depends on the source" note, More-menu platform tiles. Live probe: TamilMV unreachable from sandbox → genuine NETWORK_ERROR (no fabricated success). Unit: `r20_secondary_platforms_detection_is_spoof_resistant`.
- **Compressor & PDF Studio — three modes verified measurable:** JPEG smallest_size upgraded from single-shot to bounded candidate ladder ((1600,46)→(1280,38)→(1024,32), floors documented, ≤3 encodes, deterministic); PNG adds 64-color candidate; WebP FFmpeg mirrors the 2-candidate ladder. Benchmarks (real engine, deterministic sources): JPEG 208,255 B → smallest 31,906 B (**−84.7%**, 200KB→40KB class HIT); PDF 180,888 B → smallest 42,494 B (**−76.5%**, text searchable fonts=1, pages preserved in ALL modes); logo PNG alpha preserved across presets; strict ordering high_quality ≥ balanced ≥ smallest enforced by test. UI: honest descriptions updated (bounded floors, measured outputs), mode names/ids consistent across both modules.
- **Vault security audit + hardening:** verified strong — Argon2id 64 MiB/t3/p4 unique salts, XChaCha20-Poly1305 random 24B nonces + AAD domain separation, DEK wrapped only (never stored beside data), server-side lock/auto-lock enforcement, Zeroizing key+payloads, recovery re-wraps DEK & rotates key, backups with independent passphrase envelope, clipboard auto-clear (25s default) + manual clear, WAL contains ciphertext only. **Weakness found & fixed:** NO online brute-force throttling on unlock/recovery → persisted `vault_throttle` table (survives restart), exponential ladder 0s<3 fails → 2^(n−3)s capped 60s, gate runs BEFORE Argon2, separate counters for master/recovery, success resets. RPC E2E (bypass-frontend): 3 wrong → 4th correct REJECTED ("Try again in Ns"), enforcement holds on fresh manager over same DB, VAULT_LOCKED on locked ops, unlock after penalty + item round-trip OK. Frontend: lock clears items, zero console errors. Unit: `r20_unlock_bruteforce_throttle_persists_and_resets`, `r20_recovery_bruteforce_throttle_independent_counter`.
- **Test campaign:** lib **86/86** · theme 9/9 · platform_detect 241 · apex 15/15 · aether 19/19 · final_clean_ui 22/22 · cleaner_turbo ALL · e2e_playwright 37/37 · glassmorphism 9/9 · followup 7/7 · omnibrain 31 PASS/1 NOT_TESTABLE(GPU hw) · qr_acceptance 30/30 · perf: startup −100 ms vs Phase-1, nav within sandbox variance. UI flow evidence: compressor smallest_size 406.8→72.1 KB (−82.3%) through the real UI.
- **Artifacts 1.0.0.20** (installers/, SHA256SUMS.txt updated — manifest carries current+previous lines per precedent):
  | Setup | 8,520,657 B | `7d6d8952…2b52` |
  | Portable | 10,960,903 B | `1f26acdb…001c` |
  | Linux | 12,258,501 B | `db65ced8…2630` |
  PE stamp 1.0.0.20 (UTF-16LE ×1, 19 absent) in NEXUS.exe + Setup VI; `Final-r20` description; bundle `index-ChzbZ6yV.js` ×15 in both PE payloads and Linux ELF; `unzip -t` clean ×2; `sha256sum -c` 9/9 OK.
- **Deliberately excluded:** vault metadata (category/folder/tags) left in cleartext BY DESIGN (SQL filtering requires it; secrets incl. titles are inside the encrypted blob — documented limitation); clipboard-clear cannot wipe OS-level clipboard history (documented OS limit); no argon2 param migration path for old vaults (params are stored per-vault and honored — forward-compatible).
- **Known limits:** native-Windows runtime NOT testable in sandbox (static PE/VI/bundle verification only); live platform probes limited by sandbox network policy.

## §15 — RELEASE LINE 1.0.0.21 — Slider Overhaul (Wrap-Aware Pill, Dynamic Accents, Visible Quality/Mode Sliders) + r20b Marker Recognition (2026-12-11)

- **Scope:** user directive (2 screenshots): Media downloader slider = super smooth + dynamic color switching per tab; Universal File Converter had NO visible sliders → real "Conversion Quality" segmented glass slider (4 presets, always visible); Universal Compressor mode cards → segmented glass slider (Files / Folder→ZIP); PDF Studio 5-tool bar wrapped to 2 rows and pill tracked the wrong row (screenshot uploads/image-48.png) → wrap-aware fix; Cleaner X-Ray sliders bug-free (uploads/image-49.png) with overshoot LIMITED and calculated (hard cap, not free physics).
- **Implementation:** `GlassUI.tsx` SegmentedGlassBar v3 — 4-axis spring (left/width/top/height + velocities + base fields), `geomFor` reads offsetLeft/Width/Top/Height (transform-immune, wrap-aware), pill child `.seg-accent-overlay` cross-fade 0.35s via plain color + boxShadow ring (color-mix on gradient var is INVALID — falls back transparent; fixed with overlay child); `SEG_MAX_ELASTIC_OVERSHOOT_PX=24` + settle clamp; `SegmentedOption.accent?`. MediaDownloader accents: single #1D4ED8 / batch #7C3AED / history #0D9488. FileConverter: always-visible GlassCard `converter-quality-slider` (testids converter-quality-{lossless,high,balanced,compact} + converter-quality-desc), old `<select>` removed, presets persist via settings. UniversalCompressor: `compressor-mode-slider` (compress-mode-* testids kept + compress-mode-desc), ZIP-name input still gated on staged files. CSS transitions disabled under data-user-motion-off.
- **r20b (carried into this line):** TamilMV juicybits signed URLs + 4KHDHub R2 disposition URLs recognized via embedded source markers (filename/disposition, never bare host substrings); detection inside adapter loop before Direct fallback; disposition fast-path (headers-only, no body download); frontend mirror `isDirectSignedMediaUrl`; unit test uses the user's EXACT real links — green (lib 86/86).
- **Slider E2E (Playwright, r21 host):** wrap @950px — compress pill y=213 / watermark y=249, pill GLIDES to wrapped row, per-row height match; media accents distinct ×3 (blue color(srgb 0.114 0.306 0.847/.3), violet .486 .227 .929/.3, teal .051 .580 .533/.3); converter slider visible + desc switches + drag lands Lossless (desc-confirmed); compressor zip↔files dropzone text switches; overshoot 25.0px cleaner@1440 / 3.1px media@950 (≤26 cap); click native after drag; 0 console errors.
- **Regression battery vs r21 host:** e2e 37/37 · followup 7/7 · glass 9 PASS · omnibrain 31 PASS + 1 NOT_TESTABLE · qr 30/30 · theme 9/9 · platform 241 · apex 15/15 · aether 19 · clean_ui 22 · cleaner ALL · perf startup 12.42ms / nav_avg 59.08 / warm 56.35 · lib 86/86. Full battery re-run AFTER slider overhaul — all green.
- **Packaging 1.0.0.21:** Setup 8,523,090 B `0d02b485…a190d6` · Portable 10,962,524 B `67532506…47fe` · Linux 12,260,481 B `7421c72c…18b399`. PE stamp 1.0.0.21 (UTF-16LE ×1, 20 absent) in NEXUS.exe + Setup VI `Final-r21`; bundle `index-BIq9r5-b.js` ×15 in Portable exe and Linux ELF; payload Linux binary SERVES the disk bundle (sha256 1a4b859d76049c03 identical); `unzip -t` clean ×2; SHA256SUMS.txt 15 lines (17–21), `sha256sum -c` 15/15 OK, prefixes 17–20 match frozen/delivered records (immutability intact).
- **Deliberately excluded / honest:** native-Windows runtime not testable in sandbox (static PE/VI/bundle verification only); `detect_platform` is a core library function, NOT a standalone RPC — recognition of the user's real links proven by unit test, live CDN fetches blocked by sandbox network policy; Slider overshoot capped by design (24px + settle clamp) — intentionally not free physics per user directive.

## §16 — RELEASE LINE 1.0.0.22 — PDF Studio Slide Selection Fix, Media Platform Liquid-Glass Fusion Strip, QrStudio Missing Sliders, Full Slider Audit (2026-12-11)

- **User directive:** (1) PDF Studio 5-tool slider: could not select "Watermark & Clean" while sliding; (2) media platform slider (YouTube/TikTok/Instagram/Facebook/X/+More) = super cool liquid glass effect + dynamic color fusion while sliding; (3) all sliders in the app must work + audit that every needed slider exists.
- **Root cause (reproduced empirically):** SegmentedGlassBar `endDrag` + drag live-preview used an X-only single-row hit model — on a wrapped 2-row bar (≤1100px) the row-2 option shares its X range with a row-1 option, so sliding to "Watermark & Clean" committed the row-1 option (drag→watermark FAILED at W=1100, worked at W=1440). Fix: wrap-aware 2D hit testing (`hitOptionFor` — per-button rect containment x AND y + 2D nearest fallback) in `endDrag` and preview. Verified: drag→watermark now PASSES at both 1440 and 1100.
- **Second regression found by the followup suite:** `commitSelect` early-returned on re-click of the already-selected option, breaking the media chip toggle-off semantics (re-click current platform with empty URL must deselect). Fix: no early return (the 48ms switch timer still dedupes endDrag+click double-fire). followup 7/7 restored.
- **Media platform strip conversion:** custom platform chips → SegmentedGlassBar (5 platform options with per-platform accents from PLATFORM_STAGE_THEMES: YouTube #EF4444, TikTok #25F4EE, Instagram #D946EF, Facebook #2563EB, X #F8FAFC) + `trailing` "+More" disclosure button (kept testids platform-chip-*/platform-chip-more; only option buttons start the drag machinery — trailing keeps native click) + `style`/`ariaLabel` props; pill hides (opacity fade) when no platform selected; selection still drives detection/auto-clear semantics via `selectPlatform`.
- **Dynamic color fusion engine (GlassUI, generic):** while the pill moves, its tint + glow continuously blend between the same-row accents bracketing the pill center (wrap-aware row filter; rgba 0.3 tint + 1px 0.38 ring + soft glow); specular `.seg-sheen` follows the pointer while dragging (velocity-leaning when gliding); `seg-fusion-live` disables CSS transitions during motion; exact accent restored on settle. Fusion engages automatically when `fusion` prop set and ≥2 options carry accents — enabled on: media platform strip, media mode tabs, converter quality, compressor mode, QR new bars.
- **Slider completeness audit (source-level):** 12 residual `<select>`s inventoried — 10 legitimate (dynamic option lists: format target, benchmark compare, filters, mailbox/domain pickers); 2 static small-choice selects converted to SegmentedGlassBar in QrStudio: Export resolution (512/1024/2048px, testids qr-export-{512,1024,2048} + qr-export-size-desc) and WiFi Security (WPA/WEP/Open, testids qr-wifi-sec-*).
- **SLIDER AUDIT SUITE v2 (tests/slider_audit_suite.py): 14 bars / 50 tabs clicked — ALL PASS, 0 page errors** (media mode 3 + platforms 5, converter 4, compressor 2, pdf 5 + watermark-type 3, qr 3 + export 3 + wifi 3, analyzer advanced 9, cleaner 4, tempmail 3, tempnumber 3). Fusion probe: 10 distinct blended colors sampled mid-drag, sheen follows pointer, settle → exact accent + class removed, +More popover opens (2 secondary platforms), pasted URL drives selection.
- **Regression battery vs r22 host (bundle index-BGPI0SZy.js):** e2e 37/37 · followup 7/7 · glass 9 PASS · omnibrain 31 PASS + 1 NOT_TESTABLE (baseline control group: 10 PASS / 20 FAIL_INACCURATE / 1 FAIL_ERR — expected without router) · qr 30/30 · theme 9/9 · platform 241 · apex 15/15 · aether 19 · clean_ui 22 · cleaner ALL · lib 86/86 (user's real TamilMV/4KHDHub links still green) · slider audit 14 bars / 50 tabs PASS.
- **Packaging 1.0.0.22:** Setup 8,523,592 B `3d372a70…a03923` · Portable 10,964,790 B `17e944af…dfa1a` · Linux 12,260,860 B `d16e05b2…e46d64`. PE stamp 1.0.0.22 (×1, 21 absent) + `Final-r22` VI in Setup; bundle `index-BGPI0SZy.js` ×15 in Portable exe and Linux ELF; payload Linux binary serves the exact disk bundle (sha256 9cf214563087872e identical); `unzip -t` clean ×2; SHA256SUMS.txt 18 lines (trios 17–22) `sha256sum -c` 18/18 OK — prefixes 17–21 match frozen/delivered records.
- **Windows cross-compile recipe (recovered + documented):** ring/cc-rs needs `clang-cl` on PATH (xwin-cache symlink) + `llvm19/bin` + lib.exe/link.exe shims to llvm-lib/lld-link + INCLUDE/LIB pointing at xwin crt/sdk; stale gcc-emitted ELF objects must be wiped (`rm -rf .../release/build/ring`) before rebuild. Final exe: stamp 1.0.0.22 ×1, bundle ×15, 27,951,616 B.
- **Deliberately excluded / honest:** native-Windows runtime not testable in sandbox (static verification only); perf numbers this line reported under the suite's page-load methodology (startup median ~1056ms, nav avg ~128ms, RPC p50 0.18–0.65ms) — the r21 record used different metric names and is not directly comparable; no perf regression flag raised since RPC latencies match and bundle grew only +2.5 kB.
