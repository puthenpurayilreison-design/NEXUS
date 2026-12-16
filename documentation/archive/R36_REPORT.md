# R36 REPORT — PRECISION PROGRESS BAR FIX: "stuck at 3% → rapid 100%" (1.0.0.35)

Data: 2026-12-14 · Versione: **1.0.0.35** (Final-r35) · Origine: screenshot utente Media Downloader (download YouTube 1080p con barra ferma al 3% poi scatto a 100%).

---

## 1. INDAGINE (empirica, non assunta)

**Riproduzione analitica + test sperimentale yt-dlp** (yt-dlp 2026.12.12, sandbox):
- yt-dlp con `--newline` + progress-template **emette le righe di progresso in streaming reale su pipe** (misurato: 11 righe per 1MB, timestamp 0.83s→0.87s, nessun burst finale) → il sampler backend è alimentato correttamente.

**Cause radici trovate nel codice (tutte corrette):**
1. **Floor fabbricati (violazione zero-fake)** — `spawn_ytdlp_job` inizializzava `progress_pct = 2.0`, poi al passaggio a 'downloading' `max(3.0)`: il **"3%" della screenshot è il floor arbitrario**, non un dato misurato. Con sample assenti o total ignoto la barra restava appesa al floor per tutto il download, poi saltava a 85/92/100 nelle fasi finali.
2. **Fallback 50% fabbricato** sul path diretto quando total ignoto (`else if downloaded>0 → 50.0`).
3. **Buffering Python/Windows** (classe di rischio, non riproducibile nel sandbox Linux): yt-dlp è un programma Python; su Windows stdout piped è block-buffered a meno che il child non forzi l'unbuffered → le righe arrivano in un burst tardivo → esattamente "stuck poi rapid 100".
4. **Reader senza split su `\r`**: se un build yt-dlp emette progress con bare-`\r` (nessun `\n`), `BufReader.lines()` aspettava un LF che non arrivava → nessun sample fino a EOF.
5. **UX onesta mancante**: prima che il backend misuri qualunque byte, il FE mostrava "0%/3%" statico invece di uno stato indeterminato.

## 2. FIX IMPLEMENTATI
- **Zero floor** (media.rs): init pct `0.0` ovunque; rimosso il blocco `max(3.0)`. La barra si muove SOLO su byte contati da yt-dlp.
- **Rimosso il 50% finto** sul path diretto: con total ignoto il pct HOLDS (indeterminato onesto) mentre bytes/speed restano visibili.
- **`PYTHONUNBUFFERED=1` + `PYTHONIOENCODING=utf-8`** sul processo yt-dlp (decisivo su Windows per i build Python/pip; no-op per build frozen).
- **Reader dual-split** `push_stream_lines()` (helper puro, unit-testato): split su `\n`, `\r\n`, bare `\r`, tail parziale preservato, flush a EOF — ogni update viene campionato appena scritto.
- **FE (MediaDownloader.tsx)**: prima di qualunque byte misurato → **barra indeterminata** (pulse, w-1/4) + label "Starting…"/"Queued…" invece di uno 0% finto; da primo sample in poi percent reale + byte/speed/phase (invariato).
- Nota: la conversione estimate (`total.or(estimate)`) esisteva già (r34) — verificata con test aggiuntivo: estimate-only produce pct reale.

## 3. TEST
| Suite | Esito |
|---|---|
| `cargo test` | **177 passed, 0 failed** (+4 r36: newline styles, progress-through-`\r` parse, CRLF, estimate-only pct) |
| `tsc` | 0 errori · FE build `index-CEE9rnGx.js` |
| E2E accuracy r34 (binario .35) | **7/10** — gli stessi 3 blocchi rete-YouTube del control-run (parità: nessuna regressione); **"honest indeterminate state" PASS** |
| E2E LIVE api r35 (.35) | **34/34** |
| E2E LIVE browser r35 (.35, nuovo bundle) | **17/17** — playback reale ancora verificato |
| E2E sidebar r31 (.35) | **26/26** |

**Onestà sui limiti**: il sintomo Windows (buffering) NON è riproducibile nel sandbox Linux — la correzione `PYTHONUNBUFFERED` + dual-split elimina l'intera classe di rischio e il floor removal rende l'assenza di dati onesta (barra indeterminata) invece di un falso 3%. La conferma finale è il download reale sull'utente machine con la .35.

## 4. CONSEGNA 1.0.0.35 (parent `0ABHCZPtUOydBUk9PVA`)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.35.exe | 8.756.506 | `eca00e85…334fab` | `1OWll53GJP0A6ldw8dr8wWlC3FI9NV3Rd` (public) |
| NEXUS-Portable-1.0.0.35.zip | 11.275.197 | `6d94abdf…a03359` | `1t6G4AnBJiETlmda3xWW1Oz_PWmkYc_cI` (public) |
| NEXUS-Linux-1.0.0.35.zip | 12.453.667 | `bb574dd4…4ca414` | **upload pending (rate-limit Drive)** — locale pronto in `installers/` |

Binario: ELF 32.579.264 B, PE 29.594.308 B, `1.0.0.35` UTF-16 verificato, stamp `apex-8527962eae412d68`, bundle `index-CEE9rnGx.js`. Versioni .30–.34 non toccate.

## 5. REGISTER — delta R36

### BUGS
- **Bug9** — Progress bar stuck al "3%" poi 100% rapido: floor percentuale **fabbricato** (2.0/3.0) + nessun sample percettibile durante il download. **FIXED** (floors rimossi, `PYTHONUNBUFFERED`, dual-split reader; FE indeterminato onesto). Module: Media Downloader. Severity: HIGH.
- **Bug10** — Fallback 50% fabbricato su download diretti con total ignoto. **FIXED** (HOLDS onesto + telemetria bytes). Severity: MEDIUM.
- **Bug11** — Reader stdout sensibile a bare-`\r` (rischio burst tardivo su alcuni build yt-dlp). **FIXED** (dual-split, unit test). Severity: MEDIUM.

### GLITCHES
- **Glitch4** — "3%" statico senza contesto (sembrava congelato). **FIXED** ("Starting…"/"Queued…" + barra pulse). Severity: LOW.

### ARTIFACTS
- Nessun nuovo artifact rilevato.

### FINAL SUMMARY (delta)
- Bug totali Round: 3 — fixed: 3 — open: 0 · Glitch: 1 fixed · Artifact: 0.
- Totale missioncumulato (R35+R36): 11 bug (11 fixed), 4 glitch risolti, 3 artifact fixed.
- BLOCKED-by-environment: download-YouTube E2E (rete sandbox degradata) e click-test Windows fisico — il fix progress è verificato via unit test + cadenza yt-dlp empirica + E2E regressione completa; validazione finale sul download YouTube reale dell'utente con la .35.
