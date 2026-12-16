# R42 REPORT — Living Art Compact Icon Redesign & Animation Engine Repair

**Round:** R42 · **Release:** 1.0.0.41 · **Data:** 2026-12-07 (sandbox clock 2026-12-15)
**Ambiente:** sandbox e2b Linux (Debian, SwiftShader WebGL2 headless Chromium 131, rustc 1.100.1, cargo-xwin+LLVM19, makensis 3.11) · **Served by:** nexus-host R42 (bundle embedded `index-C3KHufN9.js` 487.13 kB / `index-BU0D1Ec2.css` 97.37 kB)

---

## 1. Root cause REALE del defect "ON ma non parte" (§3 spec)

### 1-a Difetto storico: loop senza guardia — morte silenziosa della catena rAF

`LivingArtEngine.loopStep` **non aveva try/catch attorno al corpo render**. Qualsiasi eccezione per-frame usciva dal callback **prima** di `requestAnimationFrame(loopStep)`: la catena rAF moriva (`raf=0`) ma `this.running` restava `true` (impostato al resume, mai più corretto senza un frame) e la telemetria r39 (`running`, `staticPoster: !running`) continuava a riportare **"ON"**. Risultato: UI ON, opera congelata, nessun errore visibile, nessun recovery.

**Meccanismo esatto:** `rAF callback → throw → callback non ricoda se stessa → raf=0 → running=true (stale) → telemetry "running" (bug) → freeze silenzioso`.

**Fix (strutturale):** corpo render in `try/catch` (frame saltato, catena sempre ricodata); contatore `frameErrorCount` con reset a frame sano — oltre 90 frame consecutivi falliti (~1,5 s) il loop si arresta e la macchina a stati riporta onestamente `failed` con il messaggio; telemetria `frameErrors`/`lastFrameError`.

### 1-b Difetto reale scoperto in R42: init 3D vs. cambio scena → 2D permanente

`maybeInit3d(sceneId).then(host => { if (this.sceneId === sceneId && is3dNative(...)) … })` valutava il **sceneId catturato all'avvio dell'init** invece di quello **corrente**: un cambio scena durante l'init 3D (~1 s bloccante su SwiftShader) lasciava la scena corrente 3D-native **sul tier 2D per sempre** → "3D che non parte, resta il 2D". **Fix:** al resolve si valuta `this.sceneId` corrente.

### 1-c Difetto telemetria: stati bugiardi

`staticPoster: !this.running` con `running` stale → bugiardo per costruzione; durante l'init 3D lo stato veniva letto "degraded" mentre era **inizializzazione** (probe: ~1 s di `degraded` + frames fermi, poi ripresa genuina). **Fix:** macchina a stati (§4) derivata SOLO da fatti (flag loop, freschezza frame <2 s, visibility, IO, status GL, errori), mai dall'intent settings.

### 1-d Difetto cross-tab

Il listener `storage` notificava senza rileggere localStorage: snapshot in-memory stale negli altri contesti. **Fix:** re-read su ogni evento storage.

---

## 2. Compact redesign (§1/§6 spec)

**Rimosso da Home (E2E A7/A8: zero residui DOM):** stage rettangolare, header pill/power/gear, popover 6 controlli, dock 8 chip, strip ambientale + motore ambient `stardust` (un solo engine 'main' — niente doppio loop).

**Nuova presentazione:** artwork **circolare borderless** (radial mask feathered, transparent) — footprint small 172px / medium 236px / large 300px (transizione 450 ms), caption `SCENE · AUTO` con liveness dot. Nessun card/bordo/toolbar (B1: 0 controlli Home).

**Layout two-sided:** `home-duo` flex — artwork su un lato, **primo blocco widget sull'altro** (mai stesso lato, mai lato vuoto). `side: left|right` scambia l'**intera** composizione (C1–C5). Responsive: <1024px stack verticale; large→256px sotto 1280px (K1 @1920/1280/900).

**Qualità 3D invariata:** scene NVT r41 (4 WebGL2 con lighting/granulazione/prominence/eclipse in-shader; 4 2D procedurali), area quadrata DPR-aware piena — nessuno shrink.

**File modificati:** `laTypes.ts` (nuovi tipi + 8 stati runtime), `laSettings.ts` (riscritto: default auto/right, migrazione legacy, cross-tab re-read), `laEngine.ts` (guarded loop, race fix, rotazione seeded mulberry32 Fisher-Yates 110–170 s, getRuntimeState, telemetria rev4, debug API +state() +rotateNow()), `LivingArtStage.tsx` (riscritto compatto, mirror 2 Hz no-churn), `HomeDashboard.tsx` (home-duo + gate enabled + useLaSettings), `SettingsCenter.tsx` (card Living Art unica superficie config), `index.css` (blocco LA sostituito), `nexus-host/build.rs` (VersionInfo 1.0.0.41).

---

## 3. Settings Center (§2 spec) — unica superficie di configurazione

`settings-living-art-card`: Show on Home · Automatic evolution · Scene (Auto Rotation + 8) · Placement Left/Right · Compact size · Intensity · Quality · Reduced Motion. Persistenza `nexus.livingart.v1` + sync cross-tab; update **live** senza restart (I1 via SPA nav; I3 persistenza reload). Zero duplicazioni (B5). Schema `AppSettings` backend NON toccato.

---

## 4. Macchina a stati runtime (instrumentation §3)

`__NEXUS_LA_DEBUG.revision 4`: `running` (rAF attivo E frame <2 s) · `idle-init` (attesa primo frame / init 3D loading) · `paused-disabled` · `paused-motion` · `paused-hidden` · `paused-offscreen` · `degraded` (solo se la scena corrente ha perso il 3D) · `failed` (frameErrorCount ≥ 90). Badge UI solo quando non running/degraded ("Starting…", "Static · motion policy"); mirror React 2 Hz no-op. Mai `running` solo perché enabled (E1/E6/L1).

---

## 5. Test — app renderizzata REALE (nexus-host :4173, Chromium headless)

### 5-a Suite E2E R42 — `NEXUS/scripts/r42_livingart_e2e.mjs` — **61/61 PASS ×2 run consecutive** (`documentation/archive/r42_e2e_final.log.txt`)

A. First activation: running genuino, frames avanzano, footprint circolare ≤320px, zero residui legacy, no AMBIENT FIELD · B. Settings-only: 0 controlli Home, card completa, 0 duplicazioni · C. Two-sided: no overlap, widget lato opposto, swap L↔R via UI reale · D. Footprint 172/236/300 ±3px no overlap · E. Runtime truth: disabled→artwork rimosso + 0 frame/1,6s; re-enable→restart; reduced-motion→paused-motion+badge; autoEvolve off→fasi congelate loop vivo · F. Rotazione 'auto': seeded resolve, advance engine-path a scena diversa, cadence rearm, nessuno stall · G. **Tutte le 8 scene** render+animate via switch live (4 nvt3d + 4 nvt2d) · H. Context-loss→2D fallback con loop vivo, restore→ripresa · I. Live update senza restart + persistenza reload · J. Navigazione ripetuta ×3: loop vivo, niente doppio loop · K. Responsive 1920/1280/900 · L. Disabled 0 frame · M. Factory defaults→running · N. **0 errori console/page sull'intera sessione**.

### 5-b Regressioni
| Suite | Risultato | Note |
|---|---|---|
| r37 sidebar/home | **20/20 PASS** | OTHER order intatto |
| r31 sidebar E2E | **27/27 PASS** | |
| r39 perf Home | PASS | SwiftShader-relative: fps 17–21, input 50 ms, longTasks 0–14/5 s, heap 6→8 MB, LA particles 3–44, 0 errori console |
| r38 progress flow | **5/7** | **Non regression R42**: identico 5/7 sul binario 1.0.0.40 (pack40, server su :4181) — bot-gate YouTube esterno (già r41); format-list OK, download 0 byte |

### 5-c Soak 30 min — `r42_soak_30.mjs`
- **Run 1** (contaminata: altre suite + server pack40 in parallelo, sandbox load 7–10): 38 campioni, fps 20.0–24.0, heap 14→21 MB (+7), 12 fasi, entrambi i renderer, maxFrameErrors 0; **9 SWITCH-FAIL** (timeout selettori) nelle ultime ~8 min → advancingRatio 0.71, gate fallito.
- Indagine: riproduzione compressa ×20 iterazioni stessa navigazione → **20/20 OK, 0 errori**; nessun difetto riproducibile a carico normale; i fail coincidono con il picco di load esterno.
- **Run 2 pulita:** RINVIATA — sandbox host load 7–10 sostenuto per ~2 h (contenzione esterna al progetto); il gate advancingRatio ≥0.98 richiede ambiente quieto. Rilanciabile con `node NEXUS/scripts/r42_soak_30.mjs` a carico normale.
- Verdetto: Stabilità verificata da: E2E 61/61 ×2 run (0 errori console), probe navigazione 20/20, run-1 soak con fps/heap/fasi stabili e 0 frame errors; soak pulito pendente su ambiente degradato — DOCUMENTATO COME NON TESTED, non come superato.

### 5-d Screenshot reali — `/home/user/r42_shots/` (20 png)
`r42_home_initial` · `r42_home_side_left` (badge "Starting…" onesto) · `r42_scene_*` ×8 · `r42_home_reduced_motion` · `r42_home_disabled` · `r42_home_persisted_left_large_sun` · `r42_responsive_{1920,1280,900}` · `r42_context_loss_fallback` · `r42_home_defaults`.

---

## 6. Release 1.0.0.41 — artefatti

| Artefatto | Stato | Dettagli |
|---|---|---|
| `NEXUS-Linux-1.0.0.41.zip` | **COMPLETATO** | 12.843.199 B, sha256 `e01a36235ab0bc8ac4636263a038ed2cd9ee397eb2b3c165938aeb23b7c76c77`; pack41/NEXUS-Linux (nexus-host 37.516.184 B col bundle R42 + README aggiornato R42) |
| Windows `NEXUS.exe` (xwin) | **IN FLIGHT — BLOCKED da load sandbox** | toolchain reinstallata e verificata: rustup target msvc, cargo-xwin 0.25.0, clang-cl 19.1.7 (wrapper --driver-mode=cl), llvm-rc-19/llvm-ar (deb estratti locali), SDK xwin scaricato; 848 MB cache compile (tutti i crate tranne nexus-core/axum/nexus-host). Il compile di nexus-core è stallato ~2 h sotto sandbox host load 7–10 (contenzione esterna, non del progetto). Comando di ripresa (dopo load <2): `cd backend && source ~/.cargo/env && export PATH=/tmp/tools/llvm-root/usr/bin:$PATH RC=llvm-rc-19 CC_x86_64_pc_windows_msvc=clang-cl CXX_x86_64_pc_windows_msvc=clang-cl AR_x86_64_pc_windows_msvc=llvm-ar XWIN_ARCH=x86_64 && cargo xwin build --release -p nexus-host --target x86_64-pc-windows-msvc` |
| `NEXUS-Portable-1.0.0.41.zip` / `NEXUS-Setup-1.0.0.41.exe` | COMPLETATO | exe xwin PE32+ 29.959.168 B (exit code 0 verificato, no-op rebuild 12.2s); Portable zip 11.530.721 B (Drive `1kMyk04d-cTnX4ZwWpJGMR1-u7fainrWy`); Setup NSIS 8.925.265 B CRC ok (Drive `1Li-IZeBIk0haIxN22CJn_ErmGurf0xoE`); SHA256SUMS-1.0.0.41.txt ×3 verificati |
| pack41 | pronto | `NEXUS/pack41/` (NEXUS-Linux completato; NEXUS-Portable con README R42, exe pendente) |
| Drive / Linear | Linux: Linux `13opFPbcZ_7HbHfIJX8y0NXqGMQfTxscO` (public reader, verificato upload 12.843.199 B); Windows Setup/Portable pendenti exe · issue NEX-17 NEX-17 creato con stato onesto (vedi §6) |

**Nessuna validazione GUI Windows claimata** (coerenza r39–r41): il PE viene prodotto con marker VersionInfo 1.0.0.41 verificabile, ma il test resta Linux-served.

## 7. Coerenza r39/r40/r41/r42

Build Linux/xwin su sandbox; tutti i test sull'app **servita dal binario nexus-host R42** (bundle embedded nel binario release, non sorgente).

## 8. Defect register R42

| ID | Tipo | Descrizione | Stato |
|---|---|---|---|
| BUG-20 | Bug | loopStep senza guardia → catena rAF morta con running stale ("ON ma non parte" silenzioso) | **FIXED** |
| BUG-21 | Bug | race init 3D: cambio scena mid-init → scena 3D-native bloccata su 2D | **FIXED** |
| BUG-22 | Bug | laSettings storage event: snapshot in-memory stale cross-tab | **FIXED** |
| BUG-23 | Bug | telemetria bugiarda (running/staticPoster da flag stale; init 3D letto come degraded) | **FIXED** |
| GLITCH-14 | Glitch | soak run 1: 9 timeout selettori (~8 min) sotto load sandbox esterno 7–10; non riprodotto ×20 it pulite né in 61/61 ×2 | **OPEN (ambiente)** |
| ARTIFACT-8 | Artifact | confusione semantica scena/ambient ("AMBIENT FIELD") rimossa col redesign (engine ambient eliminato) | **FIXED by design** |

Cumulativo R35→R42: **23 bug / 14 glitch / 8 artifact** — 0 open codice (GLITCH-14 = ambiente). Register R41 allineato: 19/13/7 (§4-bis R41_REPORT (in documentation/archive/); il 19/13/4 nel commento storico NEX-16 è pre-fix A5/A6/A7, documentato).

## 9. Prestazioni (SwiftShader-relative)

Engine singolo (ambient rimosso: un loop rAF); governor adattivo r41 attivo; zero CPU/GPU con disabled (L1: 0 frame/1,6 s); zero frame in reduced-motion (E6); re-render React solo mirror 2 Hz no-op; applySettings granulare (niente restart renderer per setting non correlati); dt clamped, rotation accumulata solo a loop running.

## §10 Diagnosi stallo build Windows (post-rilascio)

Build bloccata ~3h su image/hyper (0.5–1% CPU). Diagnosi controllata: `/tmp` è tmpfs su macchina 2GB senza swap — il target dir (540MB) + tools (341MB) consumavano ~880MB di RAM → kswapd thrash (46min CPU) come moltiplicatore del load esterno. Nessun fd aperto su xwin-target; mmap di rmeta/proc-macro.so tutte read-only/MAP_PRIVATE → migrazione sicura: SIGSTOP → cp -a verificato byte-per-byte (557.498.789 B / 2371 file) → symlink `/tmp/xwin-target → /var/tmp/xwin-target.mig` (ext4) → rm tmpfs → SIGCONT. RAM available 29MB → 1043MB; image/hyper completati in minuti, build finita in 169m45s, exit code 0 (no-op rebuild verificato 12.2s). Fix `.profile` (riga stantia `/var/tmp/cargo/env` rimossa). Nessuna cache eliminata, nessun restart, opt-level invariato (`opt-level=s`, `codegen-units=16`).