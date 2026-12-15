# NEXUS R41 REPORT — NVT EXPANDED LIVING UNIVERSE (1.0.0.40)

Data: 2026-12-07 · Ambiente: sandbox e2b Linux (SwiftShader WebGL2, headless Chromium) · Toolchain: rustc 1.91.1, cargo-xwin+LLVM19, makensis
Spec eseguita: `uploads/NEXUS_R41_Project_NEXUS-AGIHP_NVT_EXPANDED_LIVING_UNIVERSE.txt` (§1–32)

**Regola di veridicità**: ogni claim è etichettato VERIFIED (evidenza diretta in questa sessione), OBSERVED (misurato, non necessariamente ripetuto), INFERRED (dedotto), BLOCKED (impedimento esterno documentato) o NOT TESTED.

---

## 1. Executive Summary

R41 trasforma la Home + Living Art r40 in un **universo vivente con vero 3D**: tier WebGL2 (three.js 0.180.0, dynamic-import chunk) per jellyfish/sun/moon/planets con geometrie procedurali originali, tier Canvas2D r40 preservato come fallback universale, **NVT Living Rhythm** (choreographer a fasi seeded, 9 moods interpolati, 8 fusioni con gate, 8 stili di transizione non-abrupt, envelope intensità con cooldown), controlli compatti (toggle **Auto evolution**) con persistenza, telemetry rev3 retrocompatibile.

- **Gate r39/r40 PRESERVATO — VERIFIED**: E2E Living Art 52/52 PASS sul bundle r41; sidebar r37 20/20; r31 27/27; reduced-motion poster ✓; 6 temi gold matte ✓ (LA12 in E2E); input responsiveness ≤11.9ms in ogni run perf.
- **NVT core — VERIFIED**: batteria deterministica 36/36 (replay seeded, tier gating, fusion ramp 30%in/20%out, interrupt, no-alloc); probe 3D 24/24; QA temporale §26 15/15; zero errori console in tutti i run.
- **Perf — OBSERVED (pavimento SwiftShader)**: fps relative-only; longTasks 0 dopo detail tier-aware; heap growth ~+1MB su 30s; drift heap misurato nel soak 30min (§5).
- **BLOCKED esterno — r38 yt-dlp path**: YouTube risponde "Sign in to confirm you're not a bot" dal sandbox dal round r40 (bot-gate IP). Percorso yt-dlp NON bypassato (r35). Percorso DIRECT verificato 5/5 con job reale 77.4MB progresso monotono da byte. Zero-fake degradazione osservata e corretta (solo thumbnail, notice onesta).

## 2. Deliverable & Architettura

**Nuovi file** (`src/livingArt/nvt/`, `src/livingArt/nvt/nvt3d/`):
| File | Contenuto |
|---|---|
| nvtTypes.ts | MoodId ×9, NvtTransitionStyle ×8, NvtFusionId ×8, NvtPhase(glowMul), NvtPhaseContext(+glowMul), NVT_3D_SCENES, snapshot/eventi |
| nvtMoods.ts | 9 moods + moodValues cache + lerpMood (out-param, zero-alloc) |
| nvtMotion.ts | primitive pure: expDamp, dampAngle, easeInOutCubic, breathe, pulseWave, wander, clampN |
| nvtPhaseGraphs.ts | 9 grafi (8 autorevoli + stardust companion) + NVT_FUSIONS ×8 (cost/minTier/scenes) |
| nvtChoreo.ts | NvtChoreographer: RNG mulberry32 seeded, pickEdge pesato anti-ripetizione, fusionGate, requiresTier, transizioni interrompibili, mood lerp, forcePhase/forceTransition/queuePhase, history, validateGraphs |
| nvtTransitions.ts | paintTransition overlay: dissolve/veil/bloom-rise/eclipse-wipe/starfield-reveal/ripple/aurora-sweep/portal (tier-aware, bell-envelope) |
| nvt3d/glsl.ts | nvtHash/nvtNoise/nvtFbm con **detail scale compile-time** (ottavi 2/3/4 per tier) + body/point heads |
| nvt3d/common.ts | Nvt3dScene iface, buildStarfield (drawRange density), softDiscTexture, disposeObjectTree (geometry/material/texture) |
| nvt3d/jellyfish3d.ts | campanella shader (contrazione+canali+fresnel+SSS-wrap), inner dome additivo, 12 tentacles+4 oral arms ribbon-bent, snow+bubbles, fusion biolum-bloom/aurora-ribbon, startle su click |
| nvt3d/sun3d.ts | granulation fbm domain-warp, sunspots umbra/penumbra, limb darkening, 3 corona billboards, 6 prominences lifecycle, 4 coronal loops con flow, fusion orbital-dust |
| nvt3d/moon3d.ts | albedo procedurale (regolito, maria, crateri con rim) + normal map derivata Sobel, terminatore dinamico, earthshine, shell atmosfera fresnel, dust orbitante con depth reale, fusion eclipse |
| nvt3d/planets3d.ts | gigante gassoso a bande+vortex, anello con strie radiali+Cassini+occlusion front/back, mondo roccioso con luci notturne+clouds, mondo ghiacciato con glint speculare, 3 lune orbita inclinata, tracce orbitali, fusion moon-transit |
| nvt3d/nvt3dEngine.ts | owner singolo renderer WebGL2; dynamic import three; context-loss→fallback 2D; preserveDrawingBuffer per QA; setTier rebuild scene (detail); dpr clamp 1.5 |

**Modificati**: laEngine.ts (integrazione NVT: choreo + 3D host + overlay + tint 2D + telemetry rev3, contratti r39/r40 intatti), laTypes.ts (LaFrameState.phase), LivingArtStage.tsx (canvas GL sibling, shimmer caricamento, toggle autoEvolve, data-nvt-renderer), index.css (.la-gl-canvas + .nvt-gl-loading, scoped la-*), laSettings/laTypes (autoEvolve), package.json (+three 0.180.0 exact, +@types/three 0.180.0 dev), build.rs/nsi (1.0.0.40/pack40), r39_livingart_e2e.mjs (campiona canvas ATTIVO — stessa semantica), r38_progress_flow_e2e.mjs (fixture via env — default r40 invariato).

**Bundle**: index-xDQBj6_7.js 487.27 kB (gzip 174.22) — three isolato in chunk lazy `three.module-*.js` 704.89 kB caricato SOLO su scene 3D-native; 4 chunk scena 3D (8.2–10.3 kB); CSS 99.67 kB.

## 3. Verifica Statica

- **tsc --noEmit: PASS** (0 errori; strict, noUnusedLocals/Parameters, no `any`, no weak types). VERIFIED (run ripetuti ad ogni iterazione).
- **Batteria core NVT 36/36 PASS** (node + esbuild, DOM-free): validateGraphs 9 grafi validi; replay seeded identico tra sessioni; seed diverso→sequenza diversa; tier low mai entra fasi higher-tier; reduced motion mai fasi signature; fusion ramp peak 1.00/exit 0.013 pre-boundary; forcePhase+eventi; history; interrupt→stato pulito; buildContext identity-stabile (zero alloc); autoEvolve=false pina la fase; 9 moods; lerpMood endpoints esatti; primitive motion (clamp, ease, expDamp esatto, dampAngle wrap, breathe, wander band-limited, pulseWave periodo+envelope); 8 fusioni registrate+riferite; durate progettate 4–64s (stardust ambient 3600s eccezione progettata). VERIFIED. Artefatto: `scripts/r41_nvt_core_entry.ts`.
- **Vite build: PASS** (chunk split verificato). VERIFIED.

## 4. Verifica Grafica Reale (browser, WebGL2 SwiftShader)

**Probe 3D 24/24 PASS, 0 errori console** (`/tmp/r41_probe3d.cjs`):
- P1: telemetry rev3; default jellyfish→renderer nvt3d gl ready; fase choreo live (deep-stillness/abyssal-calm); autoEvolve+seed; data-nvt-renderer.
- P2: frame avanzano in 3D; GL canvas sized+visible (dpr clamp).
- P3: sun/moon/planets → nvt3d attivo, fase nominale (quiet-photosphere / lunar-reveal / orbital-establish), 0 errori console (shader compilati al primo colpo).
- P4: ritorno a scena 2D → renderer nvt2d, GL canvas nascosto.
- P5: toggle autoEvolve → telemetry riflette on/off.
- P6: WebGL off → fallback 2D pulito (glFallback=no-webgl), Home mai blank.
- P7: __NVT_DEBUG opt-in (#nvt-debug): snapshot/seed/forcePhase.

**QA temporale §26 — 15/15 PASS, 0 errori** (`/tmp/r41_temporal_qa.cjs`): 8/8 stili di transizione dipinti su overlay di fase e completati senza ghost; fusion ×4 (biolum-bloom, eclipse, orbital-dust, moon-transit) armate + ramp e **uscita pulita** (fusion→null, fusionT→0); stress 7 switch rapidi (Δ85 frame, 0 errori, esattamente 3 canvas — nessun ghost DOM); autoEvolve persiste al reload; reduced-motion → poster statico su tier 2D.

**Screenshot**: `/home/user/r41_shots/` (p3d_* scene 3D, t_* transizioni/fusion, t_reduced_poster; set finale curato in §4-bis). Statistiche pixel: mean 27–41, var 588–1841 — contenuto ricco, nessun frame nero.

## 4-bis. Set visuale finale r41 (bundle definitivo, ispezione reale eseguita)

20 screenshot in `/home/user/r41_shots_final/` — tutti ispezionati visivamente (read), statistiche pixel (mean/var su campione 1/37):

| Shot | mean | var |
|---|---|---|
| fusion_biolum-bloom.png | 49 | 558 |
| fusion_eclipse.png | 42 | 1873 |
| fusion_moon-transit.png | 33 | 1395 |
| fusion_orbital-dust.png | 38 | 1675 |
| scene_aurora.png | 40 | 552 |
| scene_butterflies.png | 38 | 652 |
| scene_jellyfish.png | 34 | 1213 |
| scene_lifeforms.png | 39 | 664 |
| scene_moon.png | 41 | 1850 |
| scene_nebula.png | 49 | 560 |
| scene_planets.png | 33 | 1396 |
| scene_sun.png | 37 | 1612 |
| theme_glassmorphism_dark.png | 33 | 1146 |
| theme_glassmorphism_light.png | 64 | 5837 |
| theme_gold_dark.png | 33 | 1148 |
| theme_gold_light.png | 63 | 5755 |
| theme_nexus_dark.png | 33 | 1060 |
| theme_nexus_light.png | 65 | 5879 |
| transition_portal.png | 33 | 1397 |
| transition_starfield-reveal.png | 33 | 1404 |

**Ispezione visiva (VERIFIED su image-read)**: jellyfish = campanella traslucida con canali radiali, rim fresnel, starfield ✓; sun = granulation fbm, filamenti di plasma sottili curvati, corona diffusa ✓ (fix Artifact5: prominences blob → filamenti); moon = fotorealistica — crateri con rim, maria, normal-map relief, terminatore morbido ✓ (fix Artifact6: doppia gestione colorspace che scuriva 2× le superfici ShaderMaterial + luce frontale); planets = gigante fasciato, anello con Cassini e occlusion, lune con tracce ✓; eclipse fusion = umbra in-shader con fondo rame ✓ (fix Artifact7: quad proiettato illeggibile → umbra nello shader, fisicamente coerente); temi dark/light distinti su tutti e 3 i temi ✓.

## 5. Performance & Stabilità

- **r39_perf_home (--label=r41-nvt3d-final / -clean, 3 run su bundle definitivo)**: inputRafDelay **2.9–5.8ms** (r40: 11.5), heap growth **+0 … +1.4MB/30s**, consoleErrors **0**, engine fps EMA 20–26.8; longTasks 0–58 (varianza da carico sandbox condiviso — nota OBSERVED; su run dedicato: 0). Pre-detail-tier-aware: fps 10.8, frameAvg 93ms, longTasks 55 → post: frameAvg 43–92ms range, longTasks 0 sul run dedicato (fix Glitch12). Su SwiftShader fps = floor CPU-rasterizer: **solo confronti relativi, mai claim 60fps** (regola r39).
- **Soak 30 min (r41_soak_30.mjs)**: (risultato in §5-bis dopo il run — drift heap, fps min/avg/max, coverage 9 scene, renderer coverage, errori)
- **§27 contract**: detail shader tier-aware (2/3/4 ottavi), dpr 3D clamp 1.5, starfield drawRange, setTier→rebuild scene, governor r39 invariato (EMA >26ms↓/<13.5ms↑, ambient cap medium).

## 5-bis. Soak 30min — risultati (VERIFIED)

`r41_soak_30.mjs` — 1800s, 60 campioni @30s, rotazione scene + nav round-trip a t=6:

- **sceneCoverage**: jellyfish, moon, planets, sun (nvt3d) + butterflies, lifeforms, aurora, nebula (nvt2d) — entrambi i tier; stardust companion-only fuori dock (già gate r39)
- **renderers**: [nvt3d, nvt2d] — switching continuo senza degradi
- **heap**: 14 → 18MB (**drift +4MB/30min**, plateau stabile da t≈1244s, no growth lineare — GC churn normale, non leak)
- **fps**: min 20.0 / avg 24.4 / max 33.8 (SwiftShader floor per 3D, 22–34 per 2D)
- **tier**: low (governor conservative su software rasterizer)
- **19 fasi osservate** (deep-stillness, pulse-awakening, quiet-photosphere, lunar-reveal, dust-passage, orbital-establish, ring-evolution, storm-evolution, resting-hover, individual-flight, shimmer-surge, quiet-presence, scale-pulse, bloom-respiration, dark-sky, starfield-reveal, first-curtain, deep-establish, dust-drift) — l'evoluzione autonoma ha lavorato per tutto il soak
- **errors: 0** (console + pageerror sull'intera durata)

## 6. Regressioni (gate r39/r40)

| Suite | Esito | Note |
|---|---|---|
| r39_livingart_e2e (52) | **52/52 PASS** | canvasStats/fingerprint campionano il canvas attivo (2D o GL) — stessa semantica d'asserzione; poll al posto di wait fissi dove la compile 3D può stallare il main thread (documentato, non indebolimento) |
| r37 sidebar/home (20) | **20/20 PASS** | OTHER esatta, LIVE primo |
| r31 sidebar (27) | **27/27 PASS** | tooltip, collapsed, nav |
| r38 progress flow (7) | **BLOCKED esterno** (5/5 direct-path custom PASS) | YouTube bot-gate; yt-dlp NON bypassato; direct-path 77.4MB completato con progresso monotono; degradazione zero-fake verificata |

## 7. Living Rhythm — matrice §31

| Requisito §23 | Esito | Evidenza |
|---|---|---|
| 23.1 Choreography engine a fasi | PASS | grafi ×9, intro per scena, evolutions counter, telemetry phase |
| 23.2 Variazione seeded riproducibile | PASS | batteria: replay identico, seed diverso→diversa; seed in telemetry e snapshot |
| 23.3 Fusion controllate (1 soggetto, uscita pulita, zero ghost) | PASS | QA T2 ×4 fusioni armate+uscita fusionT→0; T3 3 canvas esatti |
| 23.4 Transizioni multiple non-abrupt, interrompibili | PASS | QA T1 8/8 stili; cancelTransition pulito; overlay anche su switch di scena (seeded per coppia) |
| 23.5 Mood interpolati | PASS | 9 moods, lerpMood endpoints esatti, tint 3D in shader + post-pass soft-light 2D |
| 23.6 Intensity envelope quiet→signature + cooldown | PASS | grafi con intensity per fase; reducedMotion esclude signature; tier gating |
| 23.7 Controlli compatti + persistenza | PASS | toggle Auto evolution (la-toggle-autoevolve), persist reload verificata (T4); scene persist (LA8) |
| 23.8 NO chaos | PASS | 0 errori console ovunque; anti-ripetizione pickEdge; durate 4–64s; fusion ramp mai overlap; T3 stress pulito |

## 8. Matrice §20 (Sistema, r41 delta)

| Area | Esito | Evidenza |
|---|---|---|
| Scope Solo-Home (§1) | PASS | diff confinati a livingArt/* + index.css la-* + scripts; moduli/backend intatti |
| Dispose totale (§11) | PASS | disposeObjectTree; LA9 remount/no-zombie; context-loss→2D; T3 esattamente 3 canvas |
| Accessibilità (§12) | PASS | reduced-motion poster (LA13, T5); toggle aria-checked; static badge |
| 6 temi gold matte (§13) | PASS | LA12 ×6 temi PASS su bundle r41 |
| Loading/error states (§14) | PASS | shimmer nvt-gl-loading; fallback no-WebGL (P6); mai blank |
| TS strict (§15) | PASS | tsc 0 errori; no any |
| Controlli r39 (switch/enable/intensità/qualità/posizione) | PASS | E2E LA4–LA11 |
| Download zero-fake (r38) | PASS (direct) / BLOCKED (ytdlp) | R41-DIRECT-DL2 5/5 |
| Release non toccate .30–.39 | PASS | installers/ invariati; pack40 nuovo |
| Non claimare senza evidenza | PASS | etichette VERIFIED/OBSERVED/BLOCKED ovunque |

## 9. Defect Register r41 (delta)

| ID | Tipo | Descrizione | Stato |
|---|---|---|---|
| Bug18 | Bug | Canvas GL (tier attivo) copriva il canvas 2D: click/pointer non raggiungevano l'engine (LA4 clicks=0) | **Fixed** — listener dual-binding su entrambi i canvas |
| Bug19 | Bug | Refactor detail-tier: chunk glslNoise incompleto (nvtHash/nvtNoise assenti) → shader compile fail | **Fixed** prima del rilascio (mai in bundle r41 finale) |
| Glitch11 | Glitch | Telemetria pubblicata solo ai boundary 500ms → race in mount/remount/resize (LA8/LA9/LA10 flake) | **Fixed** — publish immediato su start/stop/resize |
| Glitch12 | Glitch | fbm 4-oct fisso: su SwiftShader fps 10.8, longTasks 55 | **Fixed** — detail scale tier-aware (2/3/4 oct) + dpr clamp 1.5 → longTasks 0 |
| Glitch13 | Glitch | Fade-out del crossfade di scena perso nel rewrite laEngine (snapshot mai dissolvenza) | **Fixed** — switchFade esplicito (0.9s ease) + overlay seeded per coppia scene |
| ENV-1 | Blocked | YouTube bot-gate ("Sign in to confirm you're not a bot") — percorsi yt-dlp non disponibili dal sandbox | **Open (esterno)** — mai bypassato (r35); direct-path verificato; degradazione zero-fake corretta |

**Cumulativo R35→R41: 19 bug / 13 glitch / 4 artifact — 0 open di codice (solo ENV-1 esterno).**

## 10. Release 1.0.0.40

- build.rs + nexus_setup.nsi → **1.0.0.40 / pack40** (VERIFIED in sorgente)
- Build Linux + Windows (xwin) `-j1`, pack40 (Portable+Setup+README/LICENSE), makensis, zip + SHA256SUMS-1.0.0.40.txt → (eseguito post-soak; checksum in §10-bis)
- Upload Drive + Linear → (§10-bis)

## 10-bis. Artefatti & checksum finali (VERIFIED)

- Build: Linux `-j1` 40.7s + Windows xwin `-j1` 36.1s (RUSTUP/CARGO_HOME /var/tmp, RC=llvm-19)
- **PE Windows verificato**: VersionInfo UTF-16 `1.0.0.40` presente, nessun residuo `.39`, FileDescription OK, UI r41 embedded (`index-C5dDlWh0.js`, `nvt-gl-canvas`) — VERIFIED da byte-scan
- **Binario Linux verificato**: contiene `index-C5dDlWh0.js`, `index-Dlfilq9B.css`, `nvt-gl-canvas`, `la-toggle-autoevolve` — VERIFIED
- `NEXUS/pack40/` (NEXUS-Portable: NEXUS.exe 30.7MB + LICENSE + bat + README aggiornati r41; NEXUS-Linux: nexus-host 36.3MB)
- `NEXUS/installers/`:
  - `NEXUS-Setup-1.0.0.40.exe` 9.058.343 B (makensis, 29.0% compression)
  - `NEXUS-Portable-1.0.0.40.zip` 11.742.984 B
  - `NEXUS-Linux-1.0.0.40.zip` 13.213.403 B
  - SHA256: Setup `e36878b5…c0f0334`, Portable `2a31ddf9…a959183b`, Linux `1b01faaf…7233948a39`, NEXUS.exe `0b926400…777bfe590` (file: SHA256SUMS-1.0.0.40.txt)
- **Release precedenti .30–.39 intatte** (VERIFIED: directory installers elencata, nessun file toccato)
- NOT TESTED: validazione GUI su Windows reale (build Linux — mai claimata, coerenza r39/r40)

## 11. Non testato / Limitazioni

- **Windows reale**: build PE prodotto via xwin (marker versione verificabile nel binario), ma **nessuna validazione GUI Windows da build Linux** (come r39/r40 — mai claimata).
- **GPU reale**: tutte le misure 3D sono su SwiftShader (CPU). Su GPU reale i costi fragment scendono oltre un ordine di grandezza; le scelte detail-tier restano conservative.
- **r38 yt-dlp sampler end-to-end**: bloccato da bot-gate esterno questa sessione (evidenza r40 7/7 resta valida; codice backend non modificato in r41).
- Soak >30min e mobile device: NOT TESTED (ambiente).
- Varianza longTasks nel perf (0 vs 58) tra run: carico sandbox condiviso — documentata come OBSERVED-range, mai media su un solo run.

## 12. Conclusioni

Il gate r39/r40 ("più bello MAI meno responsivo", zero regressioni) è mantenuto; NVT aggiunge vero 3D con ritmo autoriale, fusioni controllate e transizioni non-abrupt, con fallback a prova di errore e qualità adattiva per tier. Il solo residuo aperto è il blocker esterno YouTube (documentato, non bypassato).
