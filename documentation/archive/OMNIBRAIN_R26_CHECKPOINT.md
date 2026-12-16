# CHECKPOINT — OmniBrain r26 (Final Intelligence Engineering & Validation)

**Status 12 dic: r26 COMPLETO. Setup 1.0.0.25 su Drive. Linear organizzato (NEX-7 Done, NEX-8 Todo). Nessun lavoro di codice residuo.**

## Fix r26 (7 difetti reali, tutti con test di regressione)
- D1 num_predict/max_tokens wired su Ollama+fallback (`num_predict_for` = budget×1.5+64)
- D2 direttiva risk-aware explicit line + RISK line ultima; precedenza numerata 1–6
- D3 44 verbi-task disqualificatori social (summariz/riassum/traduc/explain/continua/go ahead…)
- D4 escape ≥2 cifre o `%` in detect_social
- D5 segnale epistemico +0.36 (prove/derive/theorem token-exact) ⇒ effort High
- D6 is_content_dominant (>60 tok, no ?/fence/URL/allegati/enumerazione): smorza lunghezza, baseline da complessità
- D7 toggle `NEXUS_OMNIBRAIN_POLICY_OFF=1` = pipeline pre-r25 esatta (baseline A/B)

## Verifica
- policy 43/43 (28+15); suite 138/138 exit 0 (baseline 123, zero regressioni)
- LIVE :4173: "Hi."→social=true+0 tool; "hi is 17 prime"→social=false; "hi, please summarize this"→social=false; OFF→social=false (legacy); vault RPC ok; config ripristinata pulita (fallback_providers=[])
- Bench: worst 141µs; host release 2m02s; xwin 1m57s; trio 1.0.0.25 + SHA256SUMS (9 righe .22-.25... verificare count: .22 trio+... + .25 trio)

## Artefatti
- `NEXUS/documentation/OMNIBRAIN_R26_FINAL_ENGINEERING_AUDIT.md` — report 15 sezioni, claim etichettati
- `NEXUS/scripts/qwen_ab_benchmark.py` + `NEXUS/scripts/README_QWEN_BENCHMARK.md` — harness A/B (NOT RUN nel sandbox, no Ollama)
- `NEXUS/installers/` trio .25 + SHA256SUMS aggiornato
- Drive: NEXUS-Setup-1.0.0.25.exe → id 1uOgpr8vw_P_qR760MZtJtcuLmeEzNbEc (SHA256 in SHA256SUMS.txt)
- Linear: NEX-7 Done, NEX-8 Todo, project update ea0c9e8a onTrack

## Prossima azione se interrotti
Eseguire NEX-8 su macchina utente (2 run con/senza NEXUS_OMNIBRAIN_POLICY_OFF + --compare). Nessun deploy senza autorizzazione.

## r26b — PC shell parity (12 dic, post-tool-sync)
- Richiesta utente: demo host = app PC flagship (mai tab bar mobile su PC)
- Causa: gating solo width-based (lg:hidden 1024px); fix: gate dispositivo via html.nexus-touch (platform.ts)
- Edit: App.tsx ×2 (classe nexus-sidebar-desktop, wrapper nexus-tabbar-pad) + index.css append (regole :not(.nexus-touch) con !important)
- npm build OK 57.7s → bundle index-DGZdsBR2.js; host riavviato e live
- Playwright: PC 1440×900 sidebar✓ · PC 900×700 sidebar✓ (prima tabbar✗) · iPhone touch tabbar✓ — 0 errori console
- Screenshot: documentation/screenshots/{pc_1440x900,pc_stretto_900x700,mobile_touch_390x844}.png
- Installer .25 NON rigenerato (hash invariato); parity fix entrerà nel packaging 1.0.0.26

## Cross-app (12 dic, post-r26)
- Notion: sezione r26 pubblicata su "NEXUS Engineering Hub" (page 4337d63f-fd33-8168-9525-f34955296114, tabella D1-D7 con header, callout NOT RUN, link NEX-7/NEX-8/Drive) ✓
- Linear: NEX-7 Done, NEX-8 Todo; 4 attachment cross-link su NEX-7/NEX-8 (Notion Hub + Drive Setup) ✓
- Figma: collegato a livello FILE (team listing resta Invalid scope, ma file-scoped OK). File: "Reison Puthenpurayil's team library" key KVyQRkDvgpE8uPTQI66fFS (owner, folder "Team folder"). È la libreria starter Figma (frame 01-11, stili Fuschia/Iris + Header/Body) — NESSUN design UI NEXUS ancora. Commento release r26 pubblicato (id 2044896628); attachment su NEX-7; link aggiunto a Notion. Suggerito: pagina "NEXUS UI" con frame flagship.

---

## r26-FORENSIC (2026-12-07) — Validation & Improvement

- Input: autodiagnosi OmniBrain (findings 001-007) salvata in `INPUT_r26_forensic_evaluation.md`; verificata one-per-uno contro il sorgente — **MAI assunta corretta**.
- Classificazioni: 001 INCORRECT · 002 UNCONFIRMED · 003 INCORRECT/UNCONFIRMED · 004 INCORRECT/UNCONFIRMED · 005 **PARTIALLY CONFIRMED → FIX** · 006 PARTIALLY CONFIRMED (score numerico rifiutato) · 007 UNCONFIRMED. Dettagli, evidenze e righe in `OMNIBRAIN_R26_FORENSIC_IMPROVEMENT_REPORT.md`.
- **Fix F-005** (unico difetto reale): tool grounding header includeva output ok:false/verified:false sotto "exact verified ground truth" → nuovo helper `build_tool_grounded_section` (ai.rs l.3943) con sezioni separate `[OMNIBRAIN_VERIFIED_TOOLS]` / `[OMNIBRAIN_UNVERIFIED_TOOL_RESULTS]` + marker "do not treat as data; never fabricate". Regression test `r26_forensic_tool_grounded_section_splits_verified_from_failed` (ai.rs l.4206).
- Suite: before 138/138 exit 0 → after **139/139 + 1 ignored, exit 0**. Bench policy opt-level=1: before worst 140 µs / after worst 123 µs (jitter; nessun gain attribuito al fix).
- Solo `ai.rs` modificato (+100/−12); policy/router/verifier/tools byte-identici. Rollback: `rollback-snapshots/r26-forensic-pre/` (hash SHA-256 dei 5 sorgenti pre-forensic).
- Qwen live validation: **NOT RUN** (no Ollama in sandbox; mai simulato) — mapping 10 scenari → harness `scripts/qwen_ab_benchmark.py` pronto; esecuzione = NEX-8 (utente, Todo).
- Proposte input rifiutate con motivazione: special-token metadata, Positional_Encoding normalization, Epistemic_Score 0-1, State_Refresh, Domain_Specific_Weights. Difetti extra documentati: F-009 ("920" hardcodato verifier l.355, lasciato), F-010 (len/4 telemetria), F-011 (immagini droppate in failover, residuale noto), F-012 (streaming non "indovina" token).

## Packaging 1.0.0.26 (r26-forensic + parity r26b)
- Bump: build.rs FILEVERSION/FileVersion → 1.0.0.26 (fix coerenza: FILEVERSION era rimasto 1,0,0,24), nsi APP_VERSION/VIProductVersion → 1.0.0.26.
- Build: cargo xwin --release --target x86_64-pc-windows-msvc -p nexus-host -j1 → PE32+ 28,233,728 B (2m02s). ⚠️ cargo xwin SENZA --target compila per Linux host (artefatti in release/) — passare SEMPIRE --target esplicito. Linux ELF 35,891,640 B (stesso run).
- Marker verificati nei binari: OMNIBRAIN_UNVERIFIED_TOOL_RESULTS (F-005) + nexus-sidebar-desktop (parity) presenti in ELF e PE; version UTF-16 1.0.0.26 in PE e Setup.
- web-bundle già parity (index-DGZdsBR2.js) — nessun rebuild npm necessario (frontend intatto dal r26b).
- pack26: NEXUS.exe (PE nuovo) + NEXUS-Linux/nexus-host (ELF nuovo). makensis NSISDIR → Setup 8,585,168 B. Zip Portable 11,038,207 + Linux 12,351,545. SHA256SUMS.txt 30 righe, verify 3/3 OK.
- Drive upload: NEXUS-Setup-1.0.0.26.exe id 1tDL4TXLGvZHxBn1rXLc_S_QZ7BIsZdOe (parent 0ABHCZPtUOydBUk9PVA, stesso posto del .25). Portable/Linux .26 in workspace installers/, NON su Drive (su richiesta).

## r27 LIQUID GLASS OVERDRIVE (MediaDownloader, richiesta utente "drastically improve glassmorphism/sliding/colours")
- index.css: token stage più trasluci (strip 0.94→0.44 alpha dark; glass 0.66→0.38) + append "r27 Liquid Glass Overdrive" (pill multi-layer con doppio drop-shadow accent, sheen 120→170px più vivo, frost grain SVG overlay sullo stage, aurora drift 3 blob radiali 26-38s motion-off aware, chip glass hover).
- GlassUI.tsx: spring pill 230→270/420→460 (drag), damping 24→26/30→32, stretch 7%→11% (0.00028→0.00042), whileTap 0.965→0.94, hover ghost pill con inset highlight.
- MediaDownloader.tsx: aurora JSX nello stage, strip blur 12→22px saturate(165%), classi nexus-glass-chip su capability chips, accent più cromatici YouTube #FF3B3B / Facebook #3B82F6.
- npm build OK (tsc+vite 56.7s) → bundle index-DtAbM2Yo.js live su :4173. Playwright probe: YouTube/TikTok/mid-slide 0 console error; screenshot in documentation/screenshots/media_glass_{before,after_youtube,after_tiktok,after_midslide}.png.
- ⚠️ Setup .26 su Drive EMBEDDE il web-bundle PRE-overdrive: per includere il nuovo glass nel desktop rigenerare packaging (npm già fatto, serve cargo xwin + makensis).

## r27b "NEXUS SPECIAL" — coreografia cambio piattaforma (richiesta utente)
- MediaDownloader.tsx: hero entry direzionale (x=±18px derivato da PLATFORM_ORDER prev-ref, neutro↔brand resta verticale); exit più veloce e cinemático (0.26s, scale 0.9, blur 7px, ease decel); aura stage: entry 0.93→1 / 0.62s, exit decoupled 0.3s easeOut; **onda box-wide one-shot** (ring 1.5px brand 0.85s + radial flash 0.6s, self-unmounting, transform/opacity only); squircle delay 0.02, tagline delay 0.1, chips stagger 0.17+0.055·idx.
- testid intatti (media-hero-logo/title, platform-chip-*, platform-stage-*). zeroMotion cortocircuita tutto.
- npm build OK → bundle index-KJ5Bb5Ma.js live :4173. Playwright: geometria stage/hero IDENTICA a entry70ms/mid270ms/settled/post-spam (X→YouTube→TikTok 0.12s) = zero layout shift; 0 console error. Screenshot nexus_special_*.png.
- ⚠️ Setup .26 su Drive ancora con bundle pre-overdrive (vale anche per r27b).

## r27c "SUPERSTAR ENTRY" — particle rise (richiesta utente: particelle colore piattaforma dal basso all'alto)
- MediaDownloader.tsx: nuovo componente PlatformEntryParticles (one-shot ad ogni cambio piattaforma, montato nel layer decorativo dello stage): 30 orb (metà sparse, metà cluster colonna centrale; core bianco al 55%; glow doppio boxShadow), 14 ember streak (gradient to-top verso bianco), 6 bokeh depth (blur 11px), stage-light flare radiale alla base (0.9s), travel 500px, durate 0.68-1.95s, drift orizzontale ±23-30px, easeOut con times[] multipli (fade-in rapido, hold, fade-out in quota). Tutto transform/opacity in overflow-hidden → zero layout shift.
- Colori da theme.accentHex/glowPrimary/glowSecondary (YouTube rosso, TikTok ciano/rosa, Instagram porpora, Facebook blu, X bianco).
- Mount: AnimatePresence `stage-particles-{id}` con exit 0.15s; gated su !isZeroMotion. Fix incidentale: STAGE_SPRING ripristinato dopo edit andato a vuoto.
- npm build OK → bundle index-BWjp8jg-.js live :4173. Playwright: geometria stage stabile a peak 400ms/settled/spam (0 console error). Screenshot superstar2_{instagram,youtube}_peak.png + superstar_burst_*.png (v1 sottile, rimpiazzata).
- ⚠️ Setup .26 su Drive ancora con bundle pre-overdrive (vale per r27b/c).

## r27d SMOOTHNESS FIX (richiesta utente: "animation smooth non a scatti")
- Causa 1 (perceptual): keyframe y a segmenti con times[] invertivano la velocità a metà corsa (decel→ri-accel) → sostituite con y CONTINUO single-value easeOut per orb/spark/bokeh + fade opacity a keyframe lineari separati (per-property transition FM).
- Causa 2 (compositing): grain ::after con mix-blend-mode overlay/multiply forzava ricompositing dell'intera stage per frame → rimosso il blend (opacity 0.05/0.032 plain); strip blur 22→18px, chips 14→12px; .nexus-particle-field { contain: paint } + span { will-change: transform, opacity; translateZ(0); backface-visibility: hidden }; aurora span +translateZ(0).
- INCIDENTE risolto: batch di 5 edit_file aveva corrotto la coda del file (duplicato) e 4 edit risultavano persi nonostante "success" → troncato tail a riga 2904, edit riapplicati UNO ALLA TIMA con grep-verify dopo ciascuno. Lezione: dopo edit_file multipli su stesso file, verificare SEMPRE grep + tail + build.
- Verifica (AUTOMATED TEST, headless): 51 span montati (1 flare+6 bokeh+30 orb+14 sparks); traiettoria campionata frame-per-frame: rise 634→137px, reversals=0 (moto continuo, nessuna inversione); geometria peak/settled/spam stabile; 0 console error. FPS assoluto headless = NON rappresentativo (SwiftShader ~7-12fps campionato); su GPU reale il delta per frame scala a ~16ms.
- Bundle finale index-P3FDhR5l.js live :4173. Screenshot superstar3_{instagram,youtube}_smooth.png.

## Packaging 1.0.0.27 + consegna cross-app (2026-12-12, richiesta utente "crea exe consegna su drive e aggiorna tutti i connectors")
- Bump .27 (build.rs FILEVERSION/FileVersion + nsi APP_VERSION/VIProductVersion/FileDescription Final-r27). Build PE 28,241,920 B @21:11 + ELF 35,899,896 B @21:12; marker F-005 + nexus-particle-field + parity nel PE; version UTF-16 1.0.0.27 ok.
- Trio .27: Setup 8,585,636 B (SHA256 227ce31b…), Portable 11,039,283, Linux 12,353,248 — SHA256SUMS.txt 33 righe verify 3/3 OK. pack27 in /var/tmp/pack27.
- **Drive upload**: NEXUS-Setup-1.0.0.27.exe id `1w6PEu67rghoxb8bBT4iN09L8qahfpfuF` (parent 0ABHCZPtUOydBUk9PVA).
- **Linear**: NEX-9 "r27 Liquid Glass Overdrive + Superstar Entry + packaging 1.0.0.27" → id `34610cae-d46b-4f0c-8f73-c2995f3d001d`, stato Done, project NEXUS Desktop. (NEX-8 resta Todo/utente.)
- **Notion**: sezione "r27 — Liquid Glass Overdrive + Superstar Entry (2026-12-12)" appendata su page 4337d63f-fd33-8168-9525-f34955296114 (6 blocchi).
- **Figma**: release-note comment id `2044916783` su file KVyQRkDvgpE8uPTQI66fFS.
- **Vercel**: solo check read-only list_projects → 0 progetti; NESSUN deploy (vincolo: mai deploy Vercel/Netlify senza autorizzazione esplicita).

## r27e Button FX — animazioni click dedicate per bottone (2026-12-12, richiesta utente "way better animations when left clicking, special animation for every button")
- **Motore**: `src/utils/buttonFx.ts` (nuovo, ~270 righe) — 7 firme FX (copy/unlock/inspect/download/extract/image/send), layer fixed pointer-events:none su body con auto-remove 1.5s, throttle 240ms per-elemento, origine = coordinate click reali clampate al bottone. Solo transform/opacity (GPU). Rispetta flag zero-motion NEXUS (`data-user-motion-off`, stesso flag di isMotionDisabled) + `prefers-reduced-motion` (CSS display:none belt-and-suspenders). Palette brand: blu #6f9bff / oro #ffd479 / rosso inspect #ff6b6b; orb white-core doppio boxShadow = stesso DNA visivo di PlatformEntryParticles (r27c).
- **Firme**: Copy = chips glass blue/gold + sheen sweep; Unlock = pin dorati + arco shackle + star ✦; Inspect = brackets target-lock rossi + scan beam; Download = streaks gravità + orbs; Extract = note musicali ♪; Image = mini photo frame; Send = paper plane + speed lines.
- **CSS**: +243 righe in coda a index.css (1501→1744), prefisso `bfx-`, 14 keyframes, nessun use di mix-blend.
- **Wiring**: TempMail Copy Address, PrivateVault Unlock Vault, MediaDownloader Inspect + Download (kind dinamico: audio→extract, image→image, else download), AiAssistant Send. GlassUI/GlassButton NON modificato (estendeva già ButtonHTMLAttributes con evento; widening provvisorio di GlassCard.onClick ripristinato — nessun diff residuo su GlassUI).
- **Build**: tsc+vite verde 2× (identico dopo revert tipi) → **bundle `index-B2c3I-7h.js` 371.57 kB** (sostituisce P3FDhR5l come bundle attuale; live :4173).
- **Verifica (AUTOMATED TEST, LIVE EXECUTION — click reali, probe `scripts/buttonfx_probe.py`)**: unlock 23 nodi + behavior "invalid" su password errata (comportamento preservato); copy 16 + label→"Copied"; inspect 17 durante inspecting reale; download 19 (click reale con meta: download reale partito → artefatti puliti da /var/tmp/nexus-reg-data/Downloads); extract 17 (mode audio reale, label "Downloading Stream…"); image 18 (mode image reale). Tutti cleaned=true (auto-remove ok), 0 console error. Screenshot 6× `buttonfx_*.png` (send rimosso: nessuna FX). **Send = NOT RUN live**: bottone disabled in preview (canSendCurrentDraft richiede modello Qwen selezionato, backend assente) — wiring verificato da build+grep, engine validato live su tutte le altre firme.
- **Incident da lezione r27d applicato**: edit singoli con grep-verify immediato — tutti landed al primo colpo (contatori 2/2/3/2), zero batch-edit.
- **Regression r27d (AUTOMATED TEST)**: 51 span su chip-switch (1 flare+6 bokeh+30 orb+14 sparks, identico), traiettoria rise 550.7→156.5px reversals=0, geometria stage ok, 0 layer FX residui, 0 console error → la coreografia particellare NON è toccata.
- **Ambiente probe**: vault di test creato nel reg-data preview (password ProbeVault#2026, poi rilocato); mailbox tempmail creata via quick-create; storico download preview svuotato.

## r28 Universal Slider & Liquid Glass Experience (2026-12-13, master brief Reison Vision)
- **NexusSlider** (nuovo `components/NexusSlider.tsx`, ~460 righe): motore unico + 6 varianti. Geometria misurata: ResizeObserver, pad=thumb/2, center=pad+t·(trackW−thumb), snap DPR al settle; fill termina esattamente al thumb-center (probe delta=0). Pointer unificato mouse/touch/pen con capture + rAF-coalescing (direct DOM writes, zero re-render/frame). Keyboard completo (arrows ±step, Shift ×10, PageUp/Down, Home/End). ARIA slider completo + focus ring. Zero loop idle (shimmer energy pausato a riposo). Zero-motion flag NEXUS + prefers-reduced-motion. onScrubStart/End per seek-on-release.
- **Varianti collegate (7/7 range nativi rimossi)**: AI temperature=energy (testid ai-temp-input preservato), PDF encoder quality=crystal, PDF watermark opacity/angle/scale=mechanical (centerMark su angle), QR logo scale/pad=precision con tacche. MediaTransport usa cinematic+waveform.
- **MediaTransport** (nuovo `components/MediaTransport.tsx`): play/pause/replay, ±5s, scrubber cinematico con buffered reale, seek SOLO on release, volume waveform reale, mute, rAF-coalesced time sync, keyboard J/K/L+arrows, click-to-toggle video. Niente playback simulato. Sostituisce <video>/<audio> nativi nel preview FileConverter.
- **SegmentedGlassBar esteso**: SegmentedOption.disabled (skip in hit-test/drag/wheel/keyboard, render inert opacity-35) + SegmentedOption.title (tooltip icon-only). 8 strip raw migrate: MD download-mode (disabled per availability reale), MD playlist view, SystemCleaner SI/IEC + drive selector, nav strip FC/UC/PDF (value=self, onChange=onNavigate).
- **FIX BACKEND (pre-esistente, critico)**: `nexus-host/src/main.rs` handle_file_download ora supporta HTTP Range: parse_byte_range (a-b/a-/-n), 206 Partial Content con Content-Range/Accept-Ranges, 200 full + Accept-Ranges altrimenti. PRIMA: 200 sempre → QUALSIASI seek browser (anche <video controls> nativo pre-r28) resettava a 0. Verificato: curl 206 bytes 100-199/61693 ✓.
- **Build**: npm build verde ×2 → bundle **index-CO_W1RnY.js** (372 kB); cargo check verde; cargo build release Linux ELF 35.965.112 B (-j1, 18m36s); cargo xwin PE 28.276.736 B (clang-cl via /home/user/.cache/toolchain/bin — PATH richiesto; cache cargo-xwin cancellata e ricreata).
- **Packaging .28**: bump build.rs (FILEVERSION/PRODUCTVERSION comma + FileVersion) + nsi (APP_VERSION/VIProductVersion/FileDescription Final-r28); pack28 (cp pack27, NEXUS.exe PE + nexus-host ELF); makensis NSISDIR=/home/user/.cache/toolchain/sysroot/usr/share/nsis → Setup 8.577.451 B; zip Portable 11.053.386 + Linux 12.366.200; SHA256SUMS append + verify 3/3 OK; Drive: Setup `1Y04dVY_RlnSZeES8K9zyq5gMpw9k_EEn`, Portable `10AFpMLX2toazjTWowTixhnP_FC0ELbwL`, Linux `1AzzlAMIOGViuZhjE7KvWW0XfWcIyjbfF`.
- **Probe (AUTOMATED TEST/LIVE EXECUTION)**: geometria delta=0 su 6/6 combinazioni tema via flow reale Settings (settings-theme-card-* + settings-theme-light/dark + Runtime Config); shot slider_flow_*.png; transport: play→Pause, scrub mid-drag 0:21 live, release→media_ct 22.2s, +1s→23.2s (continua dal seek), pause ok, volume 38% = m.volume reale; regression r27d 51 span reversals=0; 0 console error ovunque. gold_matte rule presente (CSS scan). reduced-motion drag funziona.
- **NOT RUN (onesto)**: transport VIDEO live (nessun encoder video nel sandbox: ffmpeg playwright senza lavfi/image2; path video = stesso codice audio tranne <video> + click-to-toggle). MediaTransport in Tauri WebView2: stessa API browser, non testata live su Windows.
- **Connettori r28**: Linear NEX-10 Done id `258b0828-ebcb-461e-88d1-4c7e0bd896ab`; Notion 5 blocchi r28 (heading `4357d63f-fd33-817c-ac59-f9dbcffc4e6b`); Figma commento id `2044936081`; Vercel read-only 0 progetti (nessun deploy senza autorizzazione).
- **Lezioni**: connector Notion/Figma vanno chiamati con argomenti FLAT (no wrapper "input"); makensis PATH=/home/user/.cache/toolchain/bin + NSISDIR sysroot; cargo-xwin OOM → -j1 e il compilatore può sopravvivere al timeout del tool (pollare il .exe prima di rilanciare); /var/tmp/cargo=CARGO_HOME, /var/tmp/rustup=RUSTUP_HOME.

## Portale 4175 ripristinato (2026-12-13, richiesta utente "Resume the app preview on port 4175")
- Diagnosi: sulla porta girava un `python3 -m http.server` statico orfano (pid 207622, cwd=installers/, il log era /var/tmp/dl-4175.log) SENZA il bridge /api/rpc (POST → 501). Lo script originale del portale era in /var/tmp → perso.
- **Ricostruito e PERSISTENTE**: `scripts/nexus_portal.py` (workspace, non più /var/tmp). Contratto: GET / → UI portale (inline styles, sandbox-safe); POST /api/rpc → bridge {"cmd","args"} → 127.0.0.1:4173/api/rpc; GET /api/health → probe via converter_list (read-only); GET /installers/<file> (path-safe + Content-Disposition) e /SHA256SUMS.txt → deliverable .28 con sha256 renderizzato; HEAD supportato.
- Avviato via start_process (niente nohup): process_id nexus-portal-4175-installers-rpc-d871d3f3, 0.0.0.0:4175. Verificato: GET / 200, bridge RPC vivo (converter_list/media_clear_history OK), health {"ok":true}, HEAD installer 200. Backend r28 resta su 4173 (nexus-host).

## r28b — Stage glass più scuro + miglioramenti animazioni (2026-12-13, richiesta utente "background of the box always liquid glass but a little more darker, more contrast for animations")
- **Surface always-glass più scura**: token --media-stage-surface per 4 combinazioni (dark #0C0E14→#070911; glass-dark rgba(11,23,50,.56)→rgba(6,13,32,.7); light #F8FAFC→#EFF3F9; glass-light .74→rgba(238,243,251,.78)); grid leggermente più visibile su dark (.036→.05).
- **Scrim a contrasto tematizzata** (nuovo token --media-stage-scrim su 4 blocchi tema): radial vignette + gradient verticale, applicata come layer statico sopra l'aura brand e sotto le particelle (MediaDownloader, dopo AnimatePresence aura, prima dello stage-wave).
- **Aura brand attenuata**: animate opacity 1→0.78 sul motion.div dell'aura (l.1482) — il glow non lava più il vetro scuro.
- **Aurora**: 3 span con doppia animazione (drift esistente + nexus-aurora-glow 13/17/21s, opacity 0.3↔0.52); base opacity .5→.42.
- **Sheen liquido** (nuovo .nexus-media-stage-sheen): highlight diagonale ~2s sweep ogni 11s, transform-only, motion-off + prefers-reduced-motion → display off. Inserito come ultimo layer decorativo del wrapper.
- **Verifica (AUTOMATED TEST, bundle index-BJZMAl49.js live :4173)**: scrim_present ✓, sheen_anim=nexusStageSheen ✓, aurora doppia animazione ✓ (opacity campionata 0.32 in breathing), surface rgba(6,13,32,0.7) ✓, light scrim ✓; particles 51 span reversals=0 (coreografia r27 intatta); 0 console error. Shot: stage_dark_idle/stage_dark_instagram/stage_light_check.png.
- NB: il Setup .28 su Drive embedda il bundle PRE-r28b (index-CO_W1RnY); il nuovo index-BJZMAl49.js è attualmente solo sulla preview :4173 — repack se l'utente chiede la consegna.

## Packaging 1.0.0.29 + consegna r28b (2026-12-13, richiesta utente "update the connectors and give me the exe")
- Bump .29 (build.rs comma+string, nsi APP_VERSION/VIProductVersion/FileDescription Final-r29, 0 residui .28).
- Build incrementali: PE xwin 28.276.736 B (9m04s) + ELF 35.965.048 B (6m09s); marker PE verificati: UTF-16 1.0.0.29 ✓, bundle r28b index-BJZMAl49.js ✓, CSS nexus-media-stage-sheen ✓.
- pack29 (cp -a pack28) + makensis → Setup 8.576.928 B; Portable 11.053.178 B; Linux 12.365.761 B; SHA256SUMS append + verify 3/3 OK.
- **Drive**: Setup `1qJuQEa21SX4qH80rUJKBmKu6fUM2rtoa`, Portable `14C0ReTfBgWn5n2iB0zXjQlZwa080G3sQ`, Linux `1IwKEXanab3Hhs5Dni6fFSo1tjgEHKD7y` (parent releases 0ABHCZPtUOydBUk9PVA). Il Setup .29 include il bundle r28b (il .28 su Drive è ora supersato per il look stage).
- **Connettori**: Linear NEX-11 Done id `37143a95-3786-486d-983b-904e824dab00`; Notion sezione r28b (heading `4357d63f-fd33-81de-8663-c284f1f8a022`); Figma commento id `2045004104`; Vercel read-only 0 progetti (niente deploy senza autorizzazione).
- Server live: backend r28b :4173 (nexus-host) + portal r28 :4175 (scripts/nexus_portal.py, start_process).

## r30 — 1.0.0.30 · Media Downloader fix "Video.txt" + View in Folder (2026-12-13)

### Root cause (verificata su sorgente)
`spawn_ytdlp_job` (nexus-core/src/media.rs, ramo success) usava `stdout_lines.iter().rev().find(|l| Path::new(l).exists()).unwrap_or_else(|| out_dir)`: quando il path stampato da yt-dlp (`--print after_move:filepath`) non passava l'exists-check (residui `\r` su stdout ecc.), `output_path` = CARTELLA di output. `/api/file?path=<dir>` → canonicalize OK su dir ma serve errore text/plain → browser/WebView salvava "Video.txt - Couldn't download: No file".

### Fix backend (media.rs)
- Nuovo helper `newest_media_file_in(dir, after)`: file media più recente (14 estensioni mp4..png, case-insensitive, solo file regolari, esclude .part/.ytdl/.txt, cutoff mtime `after`).
- Ramo success yt-dlp: trim `\r\n` → `is_file()` → fallback `newest_media_file_in(out_dir, job_started)` → altrimenti status `failed` + error_msg onesto ("Extractor exited successfully but no media file was found...").
- `attach_direct_download_monitor`: stessa garanzia su entrambi i rami (direct: resolve/reject; extract audio: idem con parent di output_path).
- Regression test `mod r30_output_path_tests` (4 test in-crate, in sorgente).

### Fix frontend
- `client.ts`: `saveOutputFile()` (pre-check HEAD → mai salvare pagine d'errore), `revealOutputFile()` (RPC `open_in_file_explorer`, già multipiattaforma in lib.rs:1453: Win `explorer /select,` con fallback parent, macOS `open -R`, Linux `xdg-open` parent).
- Bottone **View in Folder** (lucide `FolderOpen`) accanto a Save in: MediaDownloader card completato, queue, history; DownloadManager. Errori onesti via notify esistente.
- npm build verde → bundle `index-Bo6Of_my.js` (chunk MediaDownloader `CjLHUB3L`, DownloadManager `DCi9sf_x`).

### Verifica (reale, eseguita — niente simulazione)
- **E2E con URL esatto utente** https://youtu.be/ZGCbn1W2wCw: `media_inspect` OK (𝙏𝙑𝙆 𝘽𝙀𝘼𝙏𝙎, 154s, formats reali) → `media_download` res-360 → polling history → `completed` 100% con `output_path` = FILE reale `/var/tmp/nexus-reg-data/Downloads/NEXUS/Media/Video/Aathiram — Slowed + Reverb ｜ TVK BEATS.mp4` (2.829.978 B, ISO MP4) → HEAD `/api/file` 200 `video/mp4` content-disposition attachment → GET 200 2.829.978 B. Nessun text/plain, nessun .txt.
- **Regression suite**: 5/5 PASS — T1 skip .part/.ytdl/.txt→newest.webm, T2 cutoff, T3 None senza media, T4 dir rifiutate, T5 estensione MAIUSCOLA. Harness standalone rustc con funzione estratta VERBATIM dal sorgente (verificato head/tail estrazione).
- **NOT RUN onesto**: `cargo test --lib r30_output_path_tests` in-crate — rustc stall (futex_wait ~900MB RSS) riprodotto ×3 anche con -j1/RAYON_NUM_THREADS=1/codegen-units=1/CARGO_*_DEBUG=0: limite memoria cgroup sandbox 2GB (kcompactd thrashing, avail<100MB). La funzione è comunque verificata dall'harness standalone compilato dalla stessa sorgente estratta verbatim + E2E integrale.

### Packaging 1.0.0.30
- build.rs bump 1,0,0,30 ×2 + "1.0.0.30" (residui .29 = 0).
- PE: cargo xwin --release --target x86_64-pc-windows-msvc -j1 → **nexus-host.exe 28.264.960 B** (18m53s, deps xwin cached). Marker: UTF-16 "1.0.0.30" ×1, residui .29 ×0, bundle `Bo6Of_my` ×16, "View in Folder" ×4 ✓.
- ELF: release nexus-host **35.960.904 B** (17m20s, -j1). Symbol `newest_media_file_in` ×1, bundle ×16 ✓.
- **NSIS script ricostruito e PERSISTENTE**: l'originale ad-hoc .nsi (in /var/tmp) è andato perso tra i turni — lezione già nota. Ora: `NEXUS/scripts/nexus_setup.nsi` (path assoluti, APP_VERSION/VIProductVersion/FileDescription Final-r30).
- pack30 = NEXUS/pack30 (persistente): PE → NEXUS-Portable/NEXUS.exe, ELF → NEXUS-Linux/nexus-host.
- makensis (NSISDIR sysroot) → **Setup 8.554.158 B**; zip **Portable 11.049.676 B** / **Linux 12.363.472 B**; SHA256SUMS append + verify **3/3 OK** (Setup 38bd3379..., Portable a208ffef..., Linux 50f6994b...).
- Drive ×3 (parent `0ABHCZPtUOydBUk9PVA`): Setup `1mvdJRiQ5ME_Hrcx6TDnmIMn9khWhb3uw`, Portable `1KeCBLvIV_1rUcr6LEY-77IwddjE-gU75`, Linux `157PcU6PlOoB_6zxThP3XKNrYOlwirFHE`.

### Connettori
- Linear **NEX-12 Done** `72be67bc-6336-4886-91fb-fab302d2293d` (priority Urgent, project NEXUS Desktop).
- Notion heading r30 `4357d63f-fd33-8116-b962-e2b7fe79e4b9` + 5 bullet su pagina `4337d63f-fd33-8168-9525-f34955296114`.
- Figma comment `2045056522`. Vercel: 0 progetti collegati (nessun deploy — vincolo autorizzazione).

### Lezioni r30
- rustc su nexus-core ha un cliff memoria ~900MB RSS nel sandbox 2GB: con backend+portal attivi può STALLARE (futex_wait, CPU ferma) — NON è deadlock dei thread: è reclaim. Mitigazioni: fermare backend/portal prima di cargo test/build pesanti, RUSTFLAGS codegen-units=1 + RAYON=1, debuginfo=0. Il cargo -j1 NON limita i thread interni di rustc (codegen-units).
- curl/ps lenti quando la RAM è sotto pressione (kcompactd D-state): anche `ls` può andare in timeout — non interpretarlo come percorso mancante.
- Script NSIS e pack → SOLO in workspace persistente (NEXUS/scripts, NEXUS/pack30).

## r31 — Sidebar Altro + NEXUS LIVE + Media Downloader fix + Brand-aware (2026-12-13)

### Stato
- Spec `NEXUS_Sidebar_and_Live_Master_Prompt.txt` (Parte A–E) implementata in verticale. Versione rimasta **1.0.0.30** (nessun bump, §30 rispettato: zero P0/P1, nessun packaging).
- Report completo: `NEXUS/documentation/R31_REPORT.md` (§18: file, gerarchia sidebar, COMPLETE/PARZIALI/NON IMPLEMENTATE, protocolli player, schema DB, test, E2E, NON ESEGUITI, rischi).

### Implementato
- **Parte A**: gruppo sidebar "Altro" (QR/TEMP MAIL/TEMP NUMBER) espandibile persistito in `settings.sidebar_altro_open` (settings_save esistente, nessuno storage parallelo); NEXUS LIVE in Media & Transfers (`live` ModuleId, hash `live|nexus-live|iptv`); auto-expand su navigazione; `renderNavItem` condiviso; collapsed coerente (tooltip/divider/aria).
- **Parte B backend**: `nexus-core/src/live.rs` (~1900 righe) — import M3U URL/file con report scarti per riga, Xtream Codes (password SOLO in CredentialVault, URL template `{LIVE_U}/{LIVE_P}`), refresh manuale+auto (`live_refresh_due` su timer frontend), catalogo/filtri/paginazione, favorites, cronologia (prune 500), Health Engine 5 stati su ranged GET reale, gruppi nascosti, EPG XMLTV (quick-xml, offset +HHMM), SSRF guard (DNS+redirect per-hop, 25MB/30s), redaction, remove completo. 5 tabelle `live_*` additive in db.rs + 5 indici. 21 comandi dispatch `live_*` in lib.rs.
- **Parte B frontend**: `modules/NexusLive.tsx` (~1500 righe) — player HLS reale (hls.js lazy chunk, fallback nativo, retry backoff 1-2-4s, teardown, PiP feature-detected, fullscreen, volume), gestione playlist (modal 3 tab, reveal temporaneo), catalogo logo lazy+iniziali+bandiera ISO-2 emoji/globo, viste/filtri/ricerca/ordinamento, infinite scroll 300/pag, health per canale+report, gruppi nascosti, EPG now/next, IT/EN toggle, iptv-org test SOLO su click.
- **Parte C**: pipeline staging per-job + commit atomico + probe + unique_destination in `media.rs` (verificata E2E con YouTube reale → MP4 533.915 B, zero .txt/.part, staging pulita); label "Stream Ready"→"Formats detected".
- **Parte E**: `mediaProviderTheme.ts` (token provider da backend platform) + integrazione segmented/qualità/CTA in MediaDownloader.tsx; fix doppio bordo segmented (`seg-accent-active` → ring unico).

### Verifica (tutti PASS)
- `npx tsc --noEmit` 0 errori; `npm run build` OK (NexusLive + hls chunk).
- `cargo check -p nexus-core -j1` 0 errori (deny(warnings)); `cargo test -p nexus-core -j1` **159 passed / 0 failed / 1 ignored** (16 nuovi r31: 8 media + 8 live).
- E2E live-network su :4173 (dati /var/tmp/nexus-reg-data): iptv-org IT 350 canali, probe REALE reachable 0.76s, SSRF blocked, remove conferma, file import con report scarti, Xtream errore pulito.

### Note tecniche r31
- cargo test è RIUSCITO in-crate questa volta: chiave = **CARGO_TARGET_DIR=/var/tmp/nexus-target (disco locale) + CARGO_INCREMENTAL=0 + [profile.test.package."*"] opt-level=0** nel Cargo.toml workspace; su juicefs thrashava (cliff ~970MB RSS). Deps rebuild costano ~20-25min la prima volta poi cached.
- /var/tmp/nexus-target NON persiste tra turni sandbox; target/ in workspace perde deps/ per il cap snapshot — ricalcolare deps o riusare /var/tmp entro lo stesso turno.
- quick_xml 0.36: `trim_text` via `config_mut()`; serde_json non ha `as_i64_mut` → get_mut+as_i64; XMLTV offset "+0100" senza due punti (anche "+01:00").
- Linear NEX-13 (r31) → vedi connettori; Notion aggiornato.
