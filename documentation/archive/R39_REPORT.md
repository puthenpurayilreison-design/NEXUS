# R39 REPORT — PROJECT HOMING: LIVING ART EXPERIENCE (1.0.0.38)

Data: 2026-12-14 · Versione: **1.0.0.38** (Final-r38) · Origine: master prompt utente "PROJECT HOMING — LIVING ART" · Round: FE-only (backend byte-intatto).

---

## 1. SCOPO E SCOPE
La Home di NEXUS ospita ora una **Living Art** dedicata: 8 oggetti animati procedurali (medusa bioluminescente, sole vivente, luna, sistema planetario, farfalle cosmiche, forme di vita aliene + 2 oggetti originali: Aurora Veil e Stellar Nursery) e un campo ambient "Stardust Drift". Nessun widget funzionale: esperienza puramente estetica, integrata SENZA sostituire/rompere alcuna funzione Home esistente (header, widget dashboard, customizer intatti — precede `renderedBlocks`).

## 2. DECISIONE DI RENDERING (valutata, non assunta)
Valutate CSS/WebGL/Three.js/Canvas: **Canvas 2D procedurale** scelto. Zero dipendenze nuove (Three.js ≈600KB+ + gestione context loss; WebGL nativo = costo/complessità non giustificati per oggetti 2.5D). Ogni oggetto è disegnato proceduralmente (texture prerenderizzate una volta: crateri, bande gassose, plasma, nuvole fbm) → bundle +2.7KB gzipped solo per il modulo, lazy-load naturale via code-split esistente. Requisito grafico "3D-style depth/lighting" soddisfatto con shading fisico (limb darkening, terminator, rim light, gradienti radiali prerenderizzati come sprite glow additivi al posto di shadowBlur).

## 3. ARCHITETTURA PERFORMANCE (contratto obbligatorio del brief)
- **UN solo rAF per engine** (max 2: centerpiece + ambient companion). Zero re-render React per frame (struttura React statica; engine muta canvas direttamente).
- **Pause automatiche**: `visibilitychange` (tab nascosta), `IntersectionObserver` (stage fuori viewport), unmount modulo (dispose totale: observers, listeners, rAF, scene, key debug `window.__NEXUS_LA_DEBUG` rimossa — verificato da E2E LA9).
- **dt fisso/clampato** (1/240–1/20s): nessun salto a ripresa; il tempo di scena non accumula pause.
- **Governor qualità auto**: EMA frame-time → downgrade tier dopo ~2.4s di carico sostenuto, upgrade dopo 30s di headroom (solo auto-mode; ambient mai oltre medium). DPR cap per tier: high ≤2, medium ≤1.5, low = 1.
- **Particle budget boundati**: budget = base × tierK × intensity; telemetry live su `__NEXUS_LA_DEBUG.particles` (47–69 osservati, cap 400 in test).
- **Reduced motion**: `reduced_motion` utente, `animation_intensity:'none'` o OS `prefers-reduced-motion` → **poster statico** (un frame bello, zero loop) + badge onesto "Static view — animations paused by preference".
- **Fallback**: canvas 2D assente → costruttore engine throw esplicito (nessun freeze silenzioso); tutte le cache texture sono in-canvas, niente memoria fuori controllo.
- Preferenze in **localStorage** (`nexus.livingart.v1`) — nessuna migrazione schema backend.

## 4. INTEGRAZIONE HOME
`HomeDashboard` → nuova sezione "PROJECT HOMING — LIVING ART · A Living Universe" tra header e widget: stage centerpiece 460px (compact 240px), dock oggetti, popover controlli (On/Off, Position, Intensity low/balanced/high, Quality auto/high/medium/low, Ambient field), pulsante Living/Paused, frame ambient opzionale. Vite chunking: bundle principale 438.34KB (+2.3KB net vs .37), CSS 98.72KB (+4.1KB). Nessuna modifica a routing/sidebar/settings/backend.

## 5. VERIFICA (tutta sul bundle di produzione servito da nexus-host :4173)
- **`r39_livingart_e2e.mjs` — 52/52 PASS ×2** (final clean build): mount, animazione continua senza interazione (Δframes 45–78 in 1.6s), pixel-canvas che cambiano fingerprint, **switch di tutti gli 8 oggetti** (varianza pixel per scena: sun 1383, moon 801, planets 879, butterflies 77, lifeforms 97, aurora 419, nebula 639, jellyfish 265), click/hover, size modes 460→240→460px, quality tier low→high con dpr e particle budget (36→69), pause→poster veramente statico (fingerprint identico)→resume, ambient on/off con dispose companion, **persistenza reload**, navigazione away/back con **dispose completo e remount fresh**, resize viewport, **16 switch rapidi** (ingegneria sanità engine), **tutte le 6 combinazioni tema** (nexus/glassmorphism/gold × dark/light) con **gold matte verificato** (`backdropFilter==='none'`), reduced-motion poster statico, **zero errori console/page sull'intera suite**.
- **Regressioni**: r37 sidebar **20/20**, r31 sidebar **27/27**. Backend Rust intatto (nessuna modifica; cargo test 180/0 da R38 resta valido).
- **Perf harness** (`r39_perf_home.mjs`, headless software-rendering — pavimento compositing 13.8fps baseline): LA idle → governor auto scende a tier=low da solo (30.1fps scene engine), 0 long-task, input rAF-delay 24ms (soffice, headless), heap 6.6→8.7MB stabile. Su hardware reale con GPU il tier resta high.
- **Soak 10.5 min** (16 campioni, switch di tutte le 8 scene, nav round-trip a metà sessione): **SOAK_PASS — heap drift 0.0 MB** (11→11, peak 11), fps 26.6–31.0 (media 28.9), tier=low scelto dal governor auto in headless software-rendering, **zero errori console/page**.
- **Ispezione grafica** (screenshot reali per scena/tema): medusa (campana translucida + core bioluminescente additivo, tentacoli catena, shafts attenuati), sole (plasma 2 layer contro-rotanti, corona pulsante, prominences, streamers), luna (crateri contrastati + maria + limb + terminator + rim blu), sistema planetario (gas giant con anelli split davanti/dietro + tempesta, mondo roccioso con lune, ice world), farfalle (ali asimmetriche, spot glow, trail wingtip), lifeforms (serpente a catena 22 segmenti con occhi/blink + bloom con cilia), aurora (3 nastri + ray columns), nebula (3 layer fbm contro-derivanti + newborn stars + diffraction crosses + shooting stars), light theme (pale dawn-sky con oggetti luminosi leggibili).

## 6. BINARI 1.0.0.38
ELF Linux e PE Windows rebuildati con web-bundle embedded `index-MMQDzHag.js`; version string PE `1.0.0.38` UTF-16 verificata via `strings -el`. build.rs (FILEVERSION/PRODUCTVERSION/FileVersion) e nsi (1.0.0.38/pack38/Final-r38 ×4) bumpati e verificati pre-build (lezione r34). Versioni .30–.37 NON toccate.

## 7. CONSEGNA 1.0.0.38 (parent `0ABHCZPtUOydBUk9PVA` — tutti public reader)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.38.exe | 8.898.334 | `b1cc0d13…00e08169` | `1CES86T10ljjmD812kBxQhPtXZzFRq4yM` |
| NEXUS-Portable-1.0.0.38.zip | 11.535.931 | `7116b7ff…361aa2b` | `1LKDWs_DM5OepD9MdecKrm5XAQIH0dmFu` |
| NEXUS-Linux-1.0.0.38.zip | 13.006.686 | `6d82fd43…706dc1c60` | `1v2e3sNXiaLPgWs4aPhiSXy-8P-h9o2gc` |

SHA completi: `NEXUS/installers/SHA256SUMS-1.0.0.38.txt`. Link diretto: `https://drive.google.com/uc?export=download&id=<ID>`.

## 8. LIMITI RESIDUI (onesti)
1. La validazione visiva finale su Windows fisico resta all'utente (sandbox = Linux headless software-rendering); tutte le interazioni sono verificate via CDP reale, non simulate.
2. Headless il compositing software limita il tier (governor lo gestisce); su GPU reale ci si attende tier=high stabile — il governor è il meccanismo di sicurezza progettato.
3. Il soak è di 10.5 min (limiti pratici della sessione): SOAK_PASS con heap drift 0.0 MB nella finestra osservata (criterio di allarme >25MB); sessioni più lunghe restano coperte dal governor e dal dispose totale on-navigate.

---

## 9. DEFECT REGISTER — delta R39

### BUGS
- Nessun bug prodotto aperto. Difetti interni trovati e fixati DURANTE lo sviluppo (nessuno è mai arrivato al bundle servito in E2E): anchor tentacoli non inizializzati (riscritti come `anchorX` per-chain), conflitto campo/metodo nel primo engine (`loopBound`) — riscrittura, texture luna senza wrap-safe seed (pnoise/pfbm con seed), blocco render luna con doppia implementazione conflittuale (riscritto), `--print`-style null-assignment su layer nebula, contrasto crateri luna insufficiente (fix grafico, re-verify).

### GLITCHES
- **Glitch7** — Medusa v1: campana grigia poco bioluminescente e gonadi leggibili come "squiglio". **FIXED** (gradienti più ricchi + core additivo interno, archi smorzati, shaft attenuati orizzontalmente). Verificato da screenshot post-fix.
- **Glitch8** — Luna v1 perlata: crateri invisibili. **FIXED** (riempimento cratere + inner shadow + rim boost, specular ridotto 0.16→0.07). Verificato da screenshot post-fix.

### ARTIFACTS
- Nessun artifact nuovo. Suite E2E crashata una volta per sequenza test errata (card-click da Home senza ritorno a Settings) — script fixato (gotoModule prima di ogni card-click) e suite rieseguita integra 52/52; NON è un difetto prodotto.

### FINAL SUMMARY (delta)
- Round senza difetti prodotti aperti; 2 glitch grafici fixati in-loop con verifica grafica; 0 open.
- **Cumulativo mission R35→R39: 15 bug (15 fixed), 8 glitch (8 fixed), 3 artifact fixed — 0 open.**
- BLOCKED-by-environment: click-test Windows fisico. NOT TESTED: moduli backend (intatti per design — FE-only round, registrato come scelta, non come gap).

— Fine register —
