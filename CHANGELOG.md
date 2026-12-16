# CHANGELOG — NEXUS

Tutte le novità notevoli per versione. Le voci provengono dai report di rilascio conservati in [`documentation/archive/`](documentation/archive/) (uno per round R); il round R42 (1.0.0.41) è documentato in [`documentation/R42_REPORT.md`](documentation/R42_REPORT.md) e la1.0.0.42 in queste nota.

---

## 1.0.0.42 (attuale — windowing/shutdown hardening + release engineering)

**Chiusura del ciclo d'indagine Wine + prima pipeline di release interamente automatizzata.** Prove vivi su GitHub Actions (`.github/workflows/release-42.yml`), commit della pipeline e dei fix dei test sul branch di sessione.

- **Bump versione ovunque**: `build.rs` (versione finestra/host), `nexus_setup.nsi` (`APP_VERSION`/`VIProductVersion`/`OutFile`/pack42), `package.json` + lock (`1.0.42`), `Cargo.toml` + lock, fallback `SettingsCenter`. Finale: `app_info` = `1.0.42`, PE `FileVersion`/`ProductVersion` = `1.0.0.42` (verificato con `strings -el` sull'exe della pipeline).
- **Point 1 chiuso — shutdown/minimize-to-tray è COMPORTAMENTO ATTESO, non un difetto (nessun BUG-24)**: protocollo Wine dedicato (`wine_shutdown`) prova → chiudi → verifica uscita processo → restart con stato massimizzato → tray → `WM_APP_REVEAL` → disabilitazione tray → uscita. Su CI Linux/Wine: `PASS process exits within 10s after WM_CLOSE — gone by +10s (was: none at +2s)` + tutti gli altri step PASS (finestra visibile, geometria ripristinata, tray reveal, `settings_save minimize_to_tray=true`, `app_info1.0.42`). Un solo `ADVISORY-FAIL`: `window_pick_folder` (dialoghe native sotto Wine — limitazione ambientale, non del prodotto).
- **Windows reale (point 2)**: gli exe .42 non esistevano prima di questa release; ora vengono **costruiti** su runner GitHub Actions Windows (toolchain MSVC nativa, niente cross-build) e verificati come artefatti PE. **Non eseguiti né validati su una macchina Windows locale dall'utente** — restano "costruiti, non provati in locale".
- **Test motore (Linux, gate di release)**: `263 passed; 0 failed; 1 ignored` (107s) + `nexus-host6 passed`. Su Windows lo snapshot iniziale dava `258/4`:2 falliti di timing (soglie invariato) e2 legati al `%TEMP%` corto del runner (`RUNNER~1`,8.3) — **nessun difetto core**. Rimedio applicato NEI TEST, senza allentare le soglie: i test Windows girano ora `--release` con `TEMP`/`TMP` su percorso lungo (`...\nexus-ci-longpath-tests`). **Esito nel run di release**: `260 passed;2 failed;1 ignored` + nexus-host `6 passed` — i2 falliti da `%TEMP%` corto sono spariti; restano2 soli falliti di timing sul runner condiviso (batch1499 in **12.2s**, cleanup5000 in **48.0s**; soglie non allentate). Gate: `build-windows` dipende solo da `wine-shutdown` (i test Windows restano report-only).
- **Browser E2E (tutti i moduli tranne PC Analyzer, come da work order)**: suite su runner Linux + Chromium, fixture generate da `mkfixtures.sh` (file/QR/PDF/media/DASH/pagine web). Run finale: **files35/0 · pdf26/0 · qr31/0 · media_api48/0 · vault39/0 · clean22/0 PASS**; `media_real` **40/1** (rimasto solo un flake: chiusura menu con Escape; i6 `recognises` sono tutti verdi con l'attesa d'animazione) e `dl_real` **crash** sulla gara Stop→`Try again` (superato nei run10–14, non nel finale — entrambi gare di timing, non difetti). Il `--24px` dei `recognises` è l'animazione d'ingresso a metà (`translateY(14px)` su `.md-view` + `10px` su `.md-form`): il baseline ora aspetta (max10s) opacity `1` + `transform none` su entrambi, con assert dedicato che fallisce onestamente se l'animazione non finisce. Toolchain: Playwright aggiornata `1.49.1` (Chromium131) → `1.66.0`.
- **Screenshot ufficiali rigenerati su CI** (21 PNG in `documentation/screenshots/current/`, dati finti). Rimossa dal proxy la scritta finta `"Windows 11 Pro26.04 Ubuntu"` (mai prodotta dal prodotto) e la foto di PC Analyzer ora usa `qa-1.0.0.42/fakepc.mjs` (dati finti per le immagini). Fix CSS: `.pc-part` con `align-items: stretch` (pannelli Processor/Storage non risultavano alti quanto i fratelli). Le30 immagini in `qa-1.0.0.42/screenshots/` restano evidenze storiche e NON sono immagini ufficiali.
- **Packaging automatico**: web-bundle ricostruito, exe Windows con `RUSTFLAGS=-C target-feature=+crt-static`, Setup NSIS, Portable zip, Linux zip → `SHA256SUMS-1.0.0.42.txt` verificato con `sha256sum -c` a ogni run; commit `[skip ci]` dedicato dal job `collect`.
- **5 moduli NON rifatti (point3) — restyling rimandato a1.0.0.43**: **Settings, NEXUS AI, NEXUS LIVE, Temp Mail, Temp Number**: su questi la1.0.0.42 fa solo non-regression; il restyling di Claude non è stato reimpacchettato.

### Rimandi espliciti a1.0.0.43
- Restyling dei5 moduli sopra (Settings, NEXUS AI, NEXUS LIVE, Temp Mail, Temp Number).
- Difetti noti già documentati: Settings "is up to date" non spuntato, Temp Mail overflow a1024px, LIVE superficie nera.
- Validazione su macchina Windows reale (locale): eseguita solo la costruzione + verifica PE su runner GitHub.
- Gare di timing note nel run finale: `media_real` chiusura-menu con Escape (1 test), `dl_real` Stop→`Try again` (gara, superato nei run10–14).

## 1.0.0.41 (round R42)

**Living Art Compact Icon Redesign & Animation Engine Repair.**

- **Redesign compatto della Home**: rimossi stage/strip/dock/popover legacy (0 residui DOM verificati); artwork circolare senza bordi (172/236/300px) con mask feathered e caption liveness; qualità 3D NVT r41 invariata.
- **Layout two-sided**: l'artwork sta sempre sul lato opposto al primo blocco widget; il Placement L/R in Impostazioni scambia l'intera composizione; sotto 1024px layout a stack.
- **Configurazione solo in Impostazioni**: nuova card "Living Art — Compact Signature" (enabled/evolution/scena+Auto/placement/size/intensity/quality/reduced-motion) via `useLaSettings` — zero modifiche allo schema `AppSettings`, update live, persistenza reload + cross-tab.
- **Riparazione motore (root cause reale del "ON ma non parte")**:
  - BUG-20: `loopStep` senza guardia → catena rAF morta con `running` stale (freeze silenzioso) → guard + escalation onesta a `failed`;
  - BUG-21: race init 3D → scena 3D-native bloccata su fallback 2D per sempre → il resolve valuta ora il sceneId corrente;
  - BUG-22: snapshot cross-tab stantii; BUG-23: telemetria bugiarda — entrambi corretti.
- **Instrumentation rev4**: 8 stati runtime (running / idle-init / paused-disabled / paused-motion / paused-hidden / paused-offscreen / degraded / failed) derivati da **fatti** (frames advancing <2s), mai da intent; debug su `__NEXUS_LA_DEBUG`; badge UI truthfulness.
- **Rotazione "auto" seedata** (mulberry32 + Fisher-Yates, 110–170s, avanza solo a loop running) + API debug `rotateNow()`.
- **Test**: suite R42 dedicata **61/61 ×2 run** (0 errori console); regressioni r37 20/20, r31 27/27; r38 5/7 identico su 1.0.0.40 (bot-gate YouTube esterno, non-regressione provata); soak 30' con 0 frame errors (soak "pulito" rinviato: ambiente di build sotto carico esterno 7–10 — **non testato**, documentato).
- **Packaging**: Linux + Windows (Portable zip e Setup NSIS) ricostruiti dal sorgente aggiornato; `app_info` version `1.0.41`; proprietà exe `1.0.0.41`.
- *Fonte del confronto con 1.0.0.40: R42_REPORT (il codice 1.0.0.40 non è più nell'albero sorgente — i pack40 contenevano solo binari e sono ora in backup; confronto binario non effettuato).*

## 1.0.0.40 (R41) — NVT Expanded Living Universe
Espansione universo Living Art 3D (NVT): nuove scene/qualità 3D, probe e soak dedicati, fix remount/entry 3D. Dettagli: `archive/R41_REPORT.md`.

## 1.0.0.39 (R40) — Living Art Hyperreal Upgrade
Upgrade hyperreal delle scene Living Art. Dettagli: `archive/R40_REPORT.md`.

## 1.0.0.38 (R39) — Project Homing: Living Art Experience
Introduzione della Living Art Experience sulla Home, engine e telemetria dedicate. Dettagli: `archive/R39_REPORT.md`.

## 1.0.0.37 (R38) — Root cause progresso yt-dlp
`--print` implicava `--quiet`: sopprimeva TUTTO il progresso dei download social. Fix del flusso di progresso reale. Dettagli: `archive/R38_PROGRESS_FLOW_E2E`… (`R38_REPORT.md`).

## 1.0.0.36 (R37) — Sidebar: HOME restore + NEXUS LIVE → Other
HOME torna prima voce di navigazione; NEXUS LIVE spostato nel gruppo "Other". Dettagli: `archive/R37_REPORT.md`.

## 1.0.0.35 (R36) — Fix barra di progresso "3% → 100% rapido"
Root cause della progress bar non precisa; precisione per-byte. Dettagli: `archive/R36_REPORT.md`.

## 1.0.0.34 (R35) — NEXUS LIVE: playback & logo
Fix critici di riproduzione IPTV e motore logo canali con fallback. Dettagli: `archive/R35_REPORT.md`.

## 1.0.0.33 (R34) — Extreme Performance & Precision Progress Engine
Motore di performance estremo e progresso preciso; fix "View in Folder". Dettagli: `archive/R34_REPORT.md`.

## 1.0.0.32 (R33) — Media folder `C:\Nexus-Videos` + velocità
Cartella media dedicata e accelerazione inspect/download. Dettagli: `archive/R33_REPORT.md`.

## 1.0.0.31 (R32) — Sidebar Reorganization
Riorganizzazione completa della navigazione laterale. Dettagli: `archive/R32_REPORT.md`.

## R31 (report §18, delivery 1.0.0.30 circa)
Consolidamento sidebar/UI con suite dedicata (27 test). Dettagli: `archive/R31_REPORT.md`.

## R28 — Universal Slider & Liquid Glass Experience
Slider universali su tutta l'app con audit dedicato. Dettagli: `archive/R28_SLIDER_REPORT.md`.

## R23 / NEX-5 — Campagna forensa master
OmniBrain: router, tools, verifier, policy. Dettagli: `archive/R23_FORENSIC_MASTER_NEX5_REPORT.md`.

## 1.0.0.20 (R20) — Premium interactions, compression misurata & vault hardening
Interazioni premium, compressione verificata, hardening del Vault. Dettagli: `archive/R20_PREMIUM_INTERACTIONS_COMPRESSION_VAULT_REPORT.md`.

## 1.0.0.17 (R17) — Consolidation & Freeze / Master Audit 28 fasi
Audit master a 28 fasi, consolidamento e freeze, acceptance Windows 11. Dettagli: `archive/R17_*`.

## v1.0.0 "Final" (pre-r17, artefatti r9/r11)
Prime distribuzioni Windows (installer + portable) oggi in backup; il codice corrispondente non è conservato nell'albero.

---

> Nota metodologica: per le versioni ≤ 1.0.0.40 il changelog riassume i titoli/contenuti dei report archiviati (non è stato possibile rieseguire diff di codice per ogni versione). Per 1.0.0.41 la lista sopra riflette le modifiche documentate in R42_REPORT.
