# R40 — LIVING ART HYPERREAL UPGRADE (release 1.0.0.39)

## 1. SCOPO

Direttiva utente: *"Make it hyperrealistic with 3D textures and hyperdetails and tons of animations. Perfectly organized and centered."* Round puramente frontend: l'oggetto è la Living Art Experience di R39, portata a resa iperrealistica con texture procedurali 3D, dettagli micro e layout perfettamente centrato. Nessuna dipendenza aggiunta (Canvas 2D, zero deps — decisione r39 confermata), nessun codice backend toccato.

## 2. UPGRADE PER OGGETTO (tutto procedurale, pre-renderizzato e disposto)

| Oggetto | Aggiunte r40 |
|---|---|
| **Jellyfish** | canali radiali con pacchetti di pulso viaggianti, caustiche rotanti nella mesoglea, highlight speculare, margine a 12 lappets con tip luminosi pulsanti, braccia orali con frange ciliate animate, micro-bolle in risalita, marine snow a doppio layer di profondità |
| **Sun** | layer di **granulazione convettiva** (texture fbm con lane scure) scorrevole sotto la fotosfera, **macchie solari** con penombra/ombra/contro-ombra e rotazione differenziale per latitudine, limb darkening, cromosfera, **loop coronali magnetici** con pacchetti di plasma in flusso, prominences con lifecycle, flare/shock ring al click |
| **Moon** | mappa lunare completa: regolite fbm, maria multi-loba wrap-safe, **crateri 3D** (ombra del fondo offset, parete interna illuminata, rim luminoso, picchi centrali) e **sistemi di razzi ejecta** sui crateri giovani; terminator dinamico + limb darkening via `paintSphereShade`, earthshine, atmosfera limb, polvere orbitale dietro/davanti |
| **Planets** | gas giant con **sistema di anelli con divisione di Cassini** disegnato in vere metà front/back rispetto al disco, **ombra dell'anello sul disco**, tempesta a vortice proiettata; mondo roccioso con crateri, **nuvole scorrevoli** e **luci cittadine notturne** sul lato in ombra; mondo ghiacciato con specular glint; 3 lune shade-3D su orbite ellittiche; starfield a parallax 3 layer + shooting stars |
| **Butterflies** | **texture ali pre-renderizzate** (membrana, rete di venature primarie+trasversali, spot ad anello, bordo scalloped), flap con **foreshortening prospettico**, **shimmer iridescente con silhouette alpha-masked** (mai fuori dalla sagoma), corpo segmentato, antenne curling con tip, curiosità verso il puntatore, sparkle dust ai picchi di battito |
| **Lifeforms** | Lumen Serpent: **piastre di scaglie**, spots bio-luminescenti alternati con onda di pulso viaggiante, **pinna dorsale a nastro**, occhi con blink periodico + glint, whiskers animati. Aurelia Bloom: membrana respirante con rim iridescente, **corona di 14 cilia che ondeggiano individualmente**, anelli interni espandenti, spore orbitanti |
| **Aurora** | **sprite-strip di cortina pre-renderizzate** (gradient verticale + fade orizzontale) stampate per colonna: niente gradienti per frame; striature-raggio con highlight cubici, 5 cortine (tier-scaled 3/4/5), bordi inferiori luminosi, ground glow, surge al click |
| **Nebula** | **puffs volumetrici screen-blended** con rotazione/drift indipendenti, **dust lanes scure**, protostella con **getti bipolari** e materia in flusso, stelle neonate con glow di accrescimento e **spikes di diffrazione crescenti**, shooting stars, supernova flash al click |

## 3. LAYOUT — PERFETTAMENTE CENTRATO E ORGANIZZATO

- `.la-section`: `align-items:center` + `max-width:1160px` + `margin-inline:auto` → composizione simmetrica a qualsiasi larghezza.
- `.la-header`: da row space-between a **colonna centrata** (pill → titolo → controlli, tutti centrati, `text-align:center`).
- `.la-stage` e `.la-ambient-frame`: `width:100%` esplicito (evita il collasso flex).
- Dock: gap 6px + `justify-content: safe center` (centrato quando entra, scrollabile quando non entra).

## 4. NUOVE UTILITY (laUtils / textureKit)

- `paintSphereShade()` — pass di shading 3D per corpi sferici: terminatore smooth, limb darkening, speculare offset, rim light; gradienti cache-ati per raggio+angolo.
- `stampRot()` — stamp di sprite ruotato con transform+alpha in un solo save/restore.
- `hsla()` — rampe di iridescenza e glow hue-shifted.
- `makeGranulation()`, `makeMoonTexture()`, `makeRingStrip()`, `makeWingTexture()`, `makeCityLights()`, `makeCurtainStrip()` — texture pre-renderizzate, tutte disposte col `dispose()` della scena.

## 5. VERIFICA (bundle di produzione `index-Bof8iCiA.js`, 447.78 kB / gzip 164.87, servito da nexus-host :4173)

- **r39_livingart_e2e: 52/52 PASS** (sul bundle finale), 0 errori console. Pixel means: sun 49.3, moon 39.7, planets 40, butterflies 31, lifeforms 34.4, aurora 37.5, nebula 51.6, jellyfish 33.6.
- **Regressioni**: r37 sidebar **20/20**, r31 sidebar **27/27**, r38 progress flow **7/7** (download reale completato, byte monotoni, 100% solo a fine).
- **Perf harness**: fps 28.3, inputRafDelay **11.5ms**, heap +1.0MB, long-task **0**, governor auto→tier low.
- **Soak 10.5 min** (16 campioni, tutte le 8 scene, nav round-trip): **SOAK_PASS — heap drift 0.0 MB** (11→11, peak 11), fps 21.3–34.3 (media 28.3), zero errori console/page.
- **Ispezione visiva reale** (screenshot): 8 scene dark + jellyfish light + home completa. Glitch9 (ali-rettangolo) e banding aurora trovati in ispezione e fixati in-loop (§8).

## 6. BINARI 1.0.0.39

- Linux: `/var/tmp/nexus-target/release/nexus-host` → `pack39/NEXUS-Linux/nexus-host`
- Windows: `/var/tmp/nexus-win/x86_64-pc-windows-msvc/release/nexus-host.exe` → `pack39/NEXUS-Portable/NEXUS.exe` (PE 1.0.0.39 UTF-16 verificato)
- build.rs FILEVERSION/PRODUCTVERSION/FileVersion 1,0,0,39; nsi APP_VERSION/OutFile/pack39 ×6; residui .38: 0.

## 7. CONSEGNA 1.0.0.39 (parent `0ABHCZPtUOydBUk9PVA` — tutti public reader)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.39.exe | 8.895.949 | `e9cf0967…0177e77` | `1GakvQLnUMdi2mOqEztRvleFakLQ41ILo` |
| NEXUS-Portable-1.0.0.39.zip | 11.539.095 | `8f7a0b00…5b22ca1` | `1Dk_SqfbyyxUf-D83naIvyyOOhtgbFURM` |
| NEXUS-Linux-1.0.0.39.zip | 13.010.127 | `e4b43452…860eaa35` | `1bW05Abe7kXGNsQ6CoHfQXsjGSL14lpy8` |

## 8. LIMITI RESIDUI (onesti)

1. Headless e2b resta software-rendering (~28fps = pavimento): su GPU reale il governor selezionerà tier più alti.
2. Il budget particellare resta quello del contratto r39 (bounded, telemetry ≤400 check E2E): l'hyperdetail è ottenuto con texture pre-renderizzate, non con più particelle.
3. Fixture r38 spostato da BBB 10min a Sintel trailer: l'egress della sandbox taglia i trasferimenti lunghi a ≈557MB (verificato: 3 run interrotte allo stesso byte count, tempi diversi). Tutte le assertion del test sono invariate.

## 9. DEFECT REGISTER — delta R40

| ID | Tipo | Descrizione | Stato |
|---|---|---|---|
| Bug17 | Bug | Telemetria ambient (`__NEXUS_LA_DEBUG.ambient`) sempre `{0,false}`: la call `reportAmbientTelemetry` present nel bundle .38 spedito era andata persa negli edit sorgente post-build di r39 — mai più riportata | **FIXED** (report a transizione start/stop + tick) |
| Glitch9 | Glitch | Overlay shimmer ali farfalle dipinto come rettangolo pieno (`fillRect` in screen) fuori dalla sagoma | **FIXED** (silhouette alpha-masked per specie) |
| Glitch10 | Glitch | Collasso larghezza stage/ambient-frame a ~2px sotto flex centrato → canvas invisibile / ambient morto | **FIXED** (`width:100%` + header width) |
| Artifact4 | Artifact | Aurora: banding "veneziana" tra colonne strip | **FIXED** (fade orizzontale cos-curve sui bordi strip) |

Cumulativo R35→R40: **16 bug, 10 glitch, 4 artifact** — tutti fixed, **0 open**.
