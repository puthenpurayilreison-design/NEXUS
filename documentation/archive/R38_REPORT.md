# R38 REPORT — ROOT CAUSE: yt-dlp `--print` ⇒ `--quiet` sopprimeva TUTTO il progresso (1.0.0.37)

Data: 2026-12-14 · Versione: **1.0.0.37** (Final-r37) · Origine: utente su Windows — barra ferma su "Starting…" >2 minuti (screenshot collegate).

---

## 1. CAUSA RADICE — PROVATA EMPIRICAMENTE (non ipotizzata)

L'utente riportava il sintomo "dall'inizio": in NESSUNA versione il progresso aveva mai mostrato byte reali durante i download yt-dlp (prima si vedeva il falso floor "3%", ora l'onesto "Starting…" indeterminato).

Sonde yt-dlp riproducibili (stessi argomenti della produzione, stream separati):

| Configurazione | stdout NEXUS_PROG | stderr NEXUS_PROG |
|---|---|---|
| `--print after_move:filepath` (produzione fino a .36) | **0** | **0** |
| `--print` + **`--progress`** (fix .37) | **16** ✓ | 0 |
| `--print` + `--no-quiet --progress` | 1 (peggiore, throttled) | 0 |

**`--print` implica `--quiet` in yt-dlp** e quiet sopprime TUTTO l'output di schermo, template di progresso incluso → il motore di progresso (corretto fin da R34) non riceveva MAI campioni. Il flag `--progress` forza l'output di progresso anche in quiet mode e lo instrada su stdout (dove il sampler r36 con dual-split lo legge). Il filepath finale di `--print` continuava ad arrivare → per questo i download COMPLETAVANO sempre senza mai mostrare progresso.

**Gap di QA riconosciuto e corretto**: le suite E2E di accuracy R34 gate-avano i check byte su "samples exist" (honest indeterminate) e il path yt-dlp era mai esercitato con rete sana — quindi il difetto passava come "indeterminato onesto". Ora esiste una suite dedicata (`r38_progress_flow_e2e.mjs`) che scarica REALMENTE via yt-dlp e verifica i byte crescenti.

## 2. FIX
1. **`--progress`** aggiunto alla command line yt-dlp (media.rs) — ripristina i campioni su stdout senza alterare quiet/output di `--print`.
2. **Aggregazione cumulativa multi-stream** (`apply_progress_sample`): i download `bv*+ba/b` scaricano VIDEO poi AUDIO con contatori per-file che ripartono; i byte/total/pct ora sono **cumulativi** (offset per file completato, switch rilevato dal counter che torna indietro) → la barra avanza continuamente attraverso video→audio→merge senza mai regredire. Pct resta guardato da max() (monotono). Tutto MISURATO, zero ramp.
3. Helper condiviso stdout (il task stderr mantiene la gestione fasi; `PYTHONUNBUFFERED` r36 resta per la classe di rischio Windows-buffering).

## 3. VERIFICA (pipeline di produzione reale)

**E2E `r38_progress_flow_e2e.mjs` (nuovo)** — download YouTube REALE via backend (Big Buck Bunny 10min, res-480 ≈ 712MB) con sampling di `media_history`:
- **52/56 campioni con byte reali** (timeline: 1MB→24MB→45MB→…→701MB, velocità live 16–62 MB/s, pct 0.13%→83%)
- **byte/pct monotoni** attraverso lo switch video→audio (offset 701MB verificato con log diagnostico temporaneo, poi rimosso)
- download completato, 100% solo a completamento → **7/7 PASS** sul binario .37 finale pulito
- unit test: **180 passed, 0 failed** (+3 r38: cumulativa video→audio, semantica single-file invariata, estimate-only)
- Regressioni: **r37 sidebar 20/20 · r31 sidebar 27/27** (FE invariato in questo round)

## 4. BINARI
ELF Linux 32.578.952 B · PE 29.595.332 B — entrambi `1.0.0.37`, stamp `apex-fea639ed79e0ce6b` (backend-only round; bundle FE `index-PBDtu3vD.js` invariato). Versioni .30–.36 NON toccate.

## 5. CONSEGNA 1.0.0.37 (parent `0ABHCZPtUOydBUk9PVA` — tutti public reader)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.37.exe | 8.755.659 | `bfe279b4…5454d2` | `1FUryjx8_XuAUarNQHbE-PdOW9vq7FQZX` |
| NEXUS-Portable-1.0.0.37.zip | 11.273.870 | `3f67ba1c…9469eaa0` | `1lcLOC9Weu41CoaJrnbSKhNwrCGpV88ke` |
| NEXUS-Linux-1.0.0.37.zip | 12.443.155 | `e5e7ab6b…829f1` | `1IBl6i9kSCyS3FmXCf_Ba936eAcIIi1pv` |

SHA completi: `NEXUS/installers/SHA256SUMS-1.0.0.37.txt`.

## 6. LIMITI RESIDUI (onesti)
1. La validazione finale è il download YouTube reale dell'utente su Windows: nel sandbox la rete YouTube ora funziona e l'E2E di produzione è verde (52/56 campioni reali su un download da 712MB); su Windows resta da confermare fisicamente (buffering già neutralizzato da `PYTHONUNBUFFERED` r36 + `--progress` r38).
2. Fasi yt-dlp ([Merger] ecc.) restano soppresse da quiet mode: durante il merge il pct HOLD onesto (~85%) finché la riga filepath di `--print` non marca "Finalizing" (92%) — comportamento misurato, niente ramp inventati.
3. Sample rate limitato dal throttle interno di yt-dlp (~100ms): con velocità di rete elevate alcuni poll da 400ms non vedono incrementi (4/56 nella E2E) — normale e non visibile in UI (pct max-guardato).

---

## 7. DEFECT REGISTER — delta R38

### BUGS
- **Bug14** — Progresso yt-dlp mai emesso in produzione: `--print` ⇒ `--quiet` sopprimeva il progress-template (bar eternamente in "Starting…"/floor fake). **FIXED** (`--progress`; E2E produzione 7/7 con byte reali monotoni su download 712MB). Module: Media Downloader. Severity: **CRITICAL** (il difetto #1 riportato dall'utente, presente dall'inizio).
- **Bug15** — Contatori per-file (video→audio) ripartivano → byte mostrati potevano tornare indietro al passaggio di stream. **FIXED** (aggregazione cumulativa misurata; unit test + monotonia E2E). Severity: MEDIUM.

### GLITCHES
- **Glitch6** — "Starting…" percepito come freeze: ora segna solo l'attesa reale pre-primo-byte; da primo sample la barra avanza con byte/velocità/ETA reali. **FIXED** (dal fix principale). Severity: HIGH (UX).

### ARTIFACTS
- Nessun nuovo artifact.

### FINAL SUMMARY (delta)
- Bug round: 2 (2 fixed, 0 open) — uno CRITICAL con causa radice provata empiricamente.
- **Totale mission R35→R38: 15 bug (15 fixed), 6 glitch risolti, 3 artifact fixed — 0 open.**
- BLOCKED-by-environment: click-test Windows fisico. NOT TESTED: nessun altro modulo non coperto.

— Fine register —
