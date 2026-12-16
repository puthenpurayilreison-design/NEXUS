# NEX-5 — CAMPAGNA FORENSE MASTER · REPORT §1–§18

**Issue Linear:** NEX-5 (`6a73a144-f24e-4b03-905b-8750223fb61d`) · In Progress · Urgent
**Baseline:** r22 (1.0.0.22, bundle `index-BGPI0SZy.js`) · **Data report:** 11 dic 2026
**Ambiente runtime:** sandbox Linux (host reale su :4173, dati /var/tmp/nexus-reg-data) — **ogni ✅ mappa a un'esecuzione reale con exit code**

---

## §1 Inventario verificato

| Area | Conteggio |
|---|---|
| Rust (nexus-core + host + desktop) | 35 file · 36.674 righe core |
| Frontend TS/TSX | 29 file · 25.551 righe |
| Moduli UI | 14 (home, ai, media, downloads, converter, compressor, images-pdf, qr, vault, tempmail, tempnumber, analyzer, cleaner, settings) |
| Temi | 3 × 2 = 6 (nexus/glassmorphism/gold × dark/light) |
| Bundle corrente (post-fix) | `index-J8vr8gcl.js` 365,88 kB — chain EKvrqP8K→wZzWhwvZ→NC8m6Gaz→**J8vr8gcl** |
| Host Linux corrente | 35.614.304 B (embed J8vr8gcl ×15, fix cleaner+downloader) |

## §2 Bug per severità (trovati in NEX-5)

| Severità | Trovati | Fixati | Note |
|---|---|---|---|
| P0 (crash/perdita dati certa) | 0 | — | — |
| P1 | 0 | — | — |
| P2 | 4 | 3 | ① spill/wrap ×4 siti (fix + regressione) ② race cancel/completed downloader (fix + 2 test) ③ perdita dati rollback recycle (fix, path Windows-gated: **verifica solo statica**) ④ open-in-new-window desktop (root-cause, fix opener: **verifica statica su sorgente crate, compilazione al prossimo build Windows**) |
| P3 | 2 | 0 | denylist `/api/file` per-prefix non copre copie rinominate di segreti nelle root consentite; persistenza stato job best-effort (`let _ = with_conn`) — design accettato, documentato |

**Nessun bug nascosto con workaround CSS, delay arbitrari o errori ingoiati.** Ogni fix è root-cause + regressione dove il runtime lo permette.

## §3 Cause radice

1. **Spill orizzontale (4 siti):** righe contenitore con `shrink-0` che a ≤1100/768px non entrano; badge-row `nowrap` dentro card strette → scroll-x dentro `main.overflow-y-auto`.
2. **Race cancel/completed:** `UPDATE status='cancelled'` senza guardia di stato + write `completed` senza guardia → last-writer-wins col finalize (sha256→rename).
3. **Rollback recycle:** rename-back fallito + `remove_dir_all(stage)` incondizionato → copia staged cancellata.
4. **Link morti nel desktop Tauri:** nessun handler new-window + nessun plugin opener → WebView2 ingoia ogni `target="_blank"` (confermato da sorgente wry + casi pubblici analoghi).

## §4 File modificati (9 + 2 artefatti)

1. `frontend/src/modules/HomeDashboard.tsx` — rimosso `shrink-0` riga azioni telemetria
2. `frontend/src/modules/AiAssistant.tsx` — rimosso `shrink-0` riga stato Ollama
3. `frontend/src/modules/UniversalCompressor.tsx` — `flex-wrap` + gap-y su riga badge preset
4. `frontend/src/modules/QrStudio.tsx` — `flex-wrap` + gap-y su riga badge preview
5. `backend/nexus-core/src/cleaner.rs` — rollback: rename-back tracciato, stage conservato sui fallimenti, `logger.warn`, failed_count++
6. `backend/nexus-core/src/downloader.rs` — `cancel()` transizione guardata + rimozione final-path in race finalize + write `completed` guardato `NOT IN ('cancelled','failed')` + 2 test regressione
7. `nexus-desktop/Cargo.toml` — `tauri-plugin-opener = "2"`
8. `nexus-desktop/src/main.rs` — `.plugin(tauri_plugin_opener::init())`
9. `nexus-desktop/capabilities/default.json` — `opener:default` (grant ACL necessario, fonte: sorgente crate 2.7.3)
10. `backend/Cargo.toml` — `members += "nexus-desktop"` (ereditarietà workspace senza cui il crate non compila)
11. Rebuild: web-bundle (tsc+vite verdi) + nexus-host release ×2

## §5 Delta performance (stesso protocollo perf_benchmark_suite)

| Metrica | Baseline r22 | Post-fix | Delta |
|---|---|---|---|
| Startup median | ~1.035 ms | **1.010,5 ms** | −25 ms |
| Nav media | ~185 ms | **121,9 ms** | −63 ms |
| RPC p50 (downloads_list) | 0,18 ms | **0,173 ms** | ≈0 |
| WS first frame | ~1 ms | **0,3 ms** | −0,7 ms |

Nessuna regressione; i fix wrap aggiungono zero costi runtime misurabili.

## §6 Security findings

- **Confermate solide (rilettura + sweep):** `/api/file` canonicalize+denylist+allowlist 4 root; dispatch RPC tipizzato per-comando con `NexusError::Validation`; client retry [0,350,900]ms solo su 502/503/504; CSP Tauri restrittiva; sanitize AiMarkdown (allowlist `https?|mailto`, `rel="noopener noreferrer"`, iframe sandbox null-origin + CSP `default-src 'none'`, timeout 3s, token postMessage); **0 `dangerouslySetInnerHTML` in tutto il frontend**.
- **P3 documentato:** prefix-denylist non copre copie rinominate di `nexus.db`/`vault.nexus` ecc. dentro le root consentite (mitigazione: root sono dell'app).
- **Nuova superficie introdotta e mitigata:** plugin opener = solo `open_url` (http/https/mailto/tel) da capability `opener:default`; nessun filesystem reveal esposto.
- Nessun bypass DRM/paywall, nessuna capacità simulata.

## §7 Risultati modulo per modulo (runtime reale)

| Modulo | Interazioni deep-sweep | Errori | Note |
|---|---|---|---|
| Home | widget, customizer, righe | 0 | wrap fix verificato @768 |
| AI Assistant | config, tabs, composer, markdown, sandbox | 0 | sanitize audit PASS |
| Media Downloader | chips piattaforme, fusion slider, tabs | 0 | fusion live OK |
| Download Manager | filtri, sort, select | 0 | race cancel fixata |
| File Converter | format select, opzioni | 0 | — |
| Compressor | preset (incluso badge "Max Compression"), slider | 0 | wrap fix verificato @1100/768 |
| PDF Studio | 5-tool bar, watermark, clean, segmented wrap | 0 | probe precedenti confermati |
| QR Studio | create/wifi/export, badge "Verified" | 0 | wrap fix verificato @1100 |
| Locked Vault | lock/unlock UI, panel | 0 | crypto intoccata (direttiva) |
| Temp Mail | tabs, radar, retention link | 0 | link provider ora funzionerà nel desktop (opener) |
| Temp Number | tabs, remount check | 0 | remount: HTML identico 12467→12467 B |
| PC Analyzer | 9-tab advanced, gauge, chart | 0 | — |
| System Cleaner | scan UI, segmented, explain | 0 | rollback data-loss fixato (path Windows) |
| Settings | 6 temi applicati via RPC reale | 0 | data-attributes verificati |

## §8 Regressione 6 temi

- Sweep completo `forensic_runtime_sweep.py` (84 combinazioni = 6 temi × 14 rotte): **0 console error, 0 page error, 0 overflow, 0 spill** — round 1 e round 2 (post-fix).
- **84 screenshot** (6 temi × 14 moduli, 1440×900, reduced-motion attivo) salvati in `tests/theme_shots/`.
- Suite dedicata glass **9/9 PASS**; theme temp-modules **4/4 + 24 screenshot**; aether gold-light strict **19/19** (backdropFilter='none' confermato).

## §9 Windows / DPI

**Sandbox = Linux: NESSUN test Windows reale in NEX-5.** Verifica statica: main.rs 10 unwrap/expect tutti benigni (builder/startup); wrapper Tauri 29 righe immutato a parte il plugin opener. Il fix opener richiede **validazione su Windows reale** (NEX-4, PC dell'utente): click su link AI/TempMail → deve aprirsi il browser di sistema. Il fix rollback cleaner è dentro `#[cfg(windows)]` → verificato solo per sintassi/parse (cargo check Linux lo esclude dal type-check; dichiarato onestamente).

## §10 Risultati test completi (tutti con exit code reale)

| Suite | Esito |
|---|---|
| e2e_playwright (ffmpeg reale) | **37/37** |
| followup_verification | **7/7** |
| glassmorphism_forensic | **9 PASS / 0 FAIL** |
| omnibrain benchmark | **31/31 testable + 1 NT** · strict 98% · tool deterministici 14/14 · 0 falsi positivi |
| qr_acceptance | **30/30** |
| temp_modules_visual (theme) | **4/4** + 24 screenshot |
| apex_full_forensic | **15/15** |
| aether_master | **19/19** |
| final_clean_ui | **22/22** |
| cleaner_turbo | **ALL** (3.500+1.500 item, 0 errori) |
| slider_audit | **14 barre / 50 tab OK, 0 page error** |
| cargo test --lib nexus-core | **88/88** (86 pre-esistenti + 2 nuovi — nessun test indebolito/eliminato) |
| NEX-5 viewport sweep | 84 combo green pre-fix · **0 findings post-fix** |
| NEX-5 hub-and-spoke | **182/182 transizioni + back-nav** · TempNumber remount identico |
| NEX-5 deep interactions | 3 viewport × 14 moduli × ~26 controlli · **0 errori, 0 dead-main, 0 overflow** |
| NEX-5 reduced-motion | attr=true verificato · sweep interattivo **green** |

## §11 Limitazioni note (dichiarate)

1. **Windows runtime non testato** in questa campagna (sandbox Linux): fix opener + rollback cleaner sono static-only finché NEX-4 non li valida su PC reale.
2. **1.0.0.22 è l'ultimo build consegnato**: i fix NEX-5 sono nel codice + bundle Linux locale, NON negli installer r22 già consegnati. Servirà un build 1.0.0.23 per consegnarli (quando ordinato).
3. Sweep interattivo deliberatamente evita operazioni distruttive reali (execute-clean, delete, restore) — quelle coprono e2e 37/37 + cleaner_turbo su dati sintetici isolati.
4. Reduced-motion verificato via meccanismo persistente dell'app (`data-reduced-motion`), non solo emulazione OS; la via OS è coperta da suite glass (check accessibility).

## §12 Rischi residui

- Il crate `nexus-desktop` non compila in sandbox (dipende webkit2gtk per target Linux; target MSVC richiede ricetta cross completa) → la verifica del wiring opener è contro la **sorgente reale del crate 2.7.3** (firma `init()`, default `open_js_links_on_click=true`, permessi `opener:default`), compilazione differita al build Windows.
- Race cancel residue: finestra microscopica tra rename e DB-write rimane coperta dal guard `NOT IN ('cancelled')` + rimozione file in `cancel()`; enumerati 4 scenari di interleaving, tutti chiusi.
- P3 denylist segreti rinominati: richiede decisione di design (hash-based denylist) — non modificato per non toccare sistemi funzionanti senza evidenza di problema.

## §13–§17 Articoli di campagna eseguiti

- **§13 Fase 1–2 (inventario + sweep statico):** fatti (443 unwrap core → 495 region-test + triage completo; 172 `let _ =` → 1 reale; TODO/FIXME 0).
- **§14 Fase 3 (runtime sweep):** 84 combo + viewport 4× + hub-and-spoke 182 + deep 3-viewports + reduced-motion — tutti eseguiti, artefatti JSON in `tests/`.
- **§15 Fase 4 (backend/RPC audit):** db.rs WAL/NORMAL/FK/busy5s ✓, migrazioni idempotenti ✓, transazione cleaner ✓, downloader races fixate con test.
- **§16 Fase 5–6 (fix + batteria):** 4 fix wrap + 2 fix backend + 1 fix desktop, regressione completa verde (§10).
- **§17 (sicurezza difensiva):** §6.

## §18 Valutazione onesta complessiva

La base r22 era già solida: la campagna NEX-5 ha trovato **0 P0/P1** e **4 classi di bug P2** (una riportata dall'utente e mai riprodotta finché non è stata ricostruita a root-cause: i link `_blank` morti nel desktop). Tutto il resto del sistema — sicurezza HTTP/RPC, sanitize AI, fisica slider, 6 temi, 14 moduli — ha retto a sweep sempre più aggressivi senza un solo errore runtime (≈1.500+ navigazioni/interazioni totali). I fix sono minimi, testati dove possibile, e nessun sistema funzionante è stato riscritto. **Non dichiaro il prodotto "bug-free"**: dichiaro cosa è stato eseguito (§10), cosa è static-only (§9/§11) e cosa resta aperto (§12). La qualità attuale è misurata, non assunta.

— Report generato durante la campagna NEX-5; aggiornato a ogni fase. Tutto il lavoro è tracciato su Linear NEX-5.
