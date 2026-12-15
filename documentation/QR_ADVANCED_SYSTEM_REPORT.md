# NEXUS Advanced QR System — Implementation & Acceptance Report (1.0.0.19)

**Release line:** 1.0.0.19 (internals tagged `r18_` where historical; shipped stamp is 1.0.0.19)
**Date:** 2026-12-11
**Rule honored:** 1.0.0.17 (frozen) and 1.0.0.18 (delivered) untouched; all changes shipped under a new version stamp with full re-verification.

---

## 1. Retained (pre-existing, verified unchanged)

| Capability | Evidence |
|---|---|
| QR generation core (qrcode 0.14 crate), PNG/SVG/PDF export | lib tests green pre/post; export round-trips re-verified in acceptance suite |
| Independent decoder (rqrr 0.8 ≠ encoder crate) | every "verified" claim re-backed by decode == payload |
| Scanner safety warnings (punycode, credentials, shortener) | unit `r18_safety_reports_unexpected_schemes_and_mixed_script_hosts` + E2E dangerous-scheme check |
| Webcam start/stop with track release | unchanged code; webcam cleanup verified in r18 audit, no regression in console-error checks |
| History DB schema (`qr_history`) | schema untouched; search/filter/rename added on top |
| Reison Vision theming | 6 combos re-verified: zero overflow, WCAG contrast (theme suite 9/9) |

## 2. Improved

1. **Payload types:** url/text/wifi/email/contact/tel + **geo** (`geo:lat,lng`, WGS84, range-guarded ±90/±180). Event QR **excluded** (no correct iCal mapping without inventing DTSTAMP semantics) — documented, per spec rule "non-justified features left out".
2. **Design presets — exactly 4:** CLASSIC (square/#000/#FFF/no logo), MODERN (rounded/#0F172A/#F8FAFC), BRANDED (dots/#1D4ED8/#FFF, auto-opens advanced panel when no logo), GRADIENT (rounded/#1D4ED8→#7C3AED). Applying a preset is explicit user action; no dozens of presets.
3. **Advanced styling (progressive disclosure):** gradient end color (only when gradient), logo scale 10–20% + padding 2–6 modules (only when logo present), quiet zone {4,6,8} (4 = spec minimum, not degraded), transparent PNG background. All bounds enforced backend-side with honest errors.
4. **Validation ladder (honest):** `verified` = independent decode matches payload AND contrast ≥ 3.0 AND quiet ≥ 4 AND logo obstruction ≤ 12% AND not transparent → else `warning` with the specific notes; `failed` if decode fails. **No green badge merely because an image rendered.** No invented quality scores.
5. **Export verification:** PNG re-read from disk and re-decoded (`verify_exported_file`); PDF checked `%PDF-` header + embedded PNG pre-write decode; SVG **`not_raster_tested`** (honest status — structure verified, raster decode not applicable).
6. **Export sizes:** 512 / 1024 / 2048 px; filename embeds the size (`nexus_qr_{size}px.{format}`).
7. **Scanner:** upload + drag-drop + **clipboard paste** + webcam; **multi-QR** (`decode_all_rgba`) returns all payloads; safety gates: deterministic scheme check via `split_once(':')` BEFORE `Url::parse` (magnet/opaque URIs now caught — `Url::parse` skips them), KNOWN_SCHEMES allowlist, punycode homograph warning (IDNA `xn--` is the signal — raw non-ASCII host check is dead code and was removed), credentials-in-URL, never auto-navigates.
8. **History:** favorite, inline rename (double-click or ✎, ≤120 chars, trimmed), search (label+payload LIKE), type filter, reopen by regenerating from stored payload/colors/style (documented decision: DB stores no full request; a destructive clear-all RPC was deliberately NOT added), persistence proven across a real host restart.
9. **Contrast gate:** 2.2 → **3.0** (WCAG-aligned).

## 3. Excluded with reasons

| Feature | Reason |
|---|---|
| Dynamic QR (editable target) | No real redirect infrastructure; spec forbids local simulation/fake links |
| Artistic AI mode | Spec forbids AI image generation |
| Clear-all-history bulk RPC | No backend endpoint existed; adding a destructive endpoint for parity alone rejected |
| Event payload | No correct standard mapping without fabricated fields |

## 4. Test results (exact)

**Backend (cargo, mock-separated):** `cargo check --lib` 0 errors; `cargo test --lib` **80/80** incl. 7 new QR tests:
`r18_payload_builders_all_types_roundtrip_through_independent_decoder` · `r18_quiet_zone_guard_rejects_noncompliant_values` · `r18_gradient_preset_renders_and_independently_decodes` · `r18_logo_scale_and_padding_render_and_decode_with_obstruction_report` · `r18_multi_qr_image_returns_all_payloads` · `r18_history_rename_search_and_type_filter` · `r18_safety_reports_unexpected_schemes_and_mixed_script_hosts` (+ original combined test).

**Frontend:** `npm run build` clean → bundle `index-DO7kx3YN.js`.

**QR acceptance suite (new, `tests/qr_acceptance_suite.py`): 30/30**
- 7 payload types generated + independently decoded (all `verified`)
- gradient render verified; PNG export re-read from disk + decoded (`File re-read from disk and decoded successfully; payload matches.`); SVG `not_raster_tested`; PDF embedded-PNG verified
- UI: 4 presets render, advanced panel, upload scan, clipboard scan, 2-QR composite scan (multi list), dangerous scheme → WARNING, Wi-Fi save → rename → search filter → type filter
- 6 theme×appearance combos: 0 px horizontal overflow; 0 console errors
- persistence: history survives real host restart (2 entries re-read)

**Full regression (all green):** theme_engine 9/9 · platform_detect 241/241 · apex_forensic 15/15 · aether 19/19 · final_clean_ui 22/22 · cleaner_turbo ALL · e2e_playwright 37/37 · glassmorphism_forensic 9/9 · followup 7/7 · omnibrain 31 PASS + 1 NOT_TESTABLE (GPU hardware) · perf vs Phase-1 baseline: startup −2.78 ms, nav avg/max/warm all faster.

**Transient note (honesty):** during the Windows cross-build the sandbox saturated (~load 21); two Playwright timing-sensitive checks failed transiently (`final_clean_ui` input-geometry race, `cleaner_turbo` nav timeout). Both re-run green on the idle box after the build; neither module was touched by this release line.

## 5. Artifacts & verification

| Package | Size | SHA-256 (prefix) |
|---|---|---|
| NEXUS-Setup-1.0.0.19.exe | 8,517,845 B | `74ed0cc1…f04e` |
| NEXUS-Portable-1.0.0.19.zip | 10,950,036 B | `b4473c17…6651` |
| NEXUS-Linux-1.0.0.19.zip | 12,248,248 B | `b54d66b6…8844` |

- PE stamp **1.0.0.19** UTF-16LE ×1, old stamp absent — inner `NEXUS.exe` (27,945,984 B) and Setup VI resource.
- `Final-r19` FileDescription (UTF-16LE) in Setup; `Final-r18` absent.
- Bundle `index-DO7kx3YN.js` ×15 embedded in both PE payloads and Linux ELF.
- `unzip -t` clean on both zips; `sha256sum -c SHA256SUMS.txt` → 6/6 OK (frozen 17/18 rows preserved).

## 6. Known limitations

1. **Native-Windows runtime NOT testable** in this sandbox (no Win11 hardware) — static PE/VI/bundle verification only, as declared in every prior line.
2. **SVG export**: verified structurally; not raster-decoded (declared in `verification.status = not_raster_tested`).
3. **History reopen** regenerates from stored payload/colors/style; module-level advanced parameters (gradient stops, quiet zone) are not persisted with the entry.
4. **Event QR** absent (see exclusions).
5. Webcam scan requires browser permission; on some Linux headless environments no camera device exists (scanner upload/clipboard paths cover those cases).
