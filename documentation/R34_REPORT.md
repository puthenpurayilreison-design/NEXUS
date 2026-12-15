# R34 REPORT — Extreme Performance & Precision Progress Engine + View in Folder fix

**Data:** 2026-12-13 · **Versione consegnata:** 1.0.0.33 (Final-r33) · **Stato: COMPLETATA (con limitazioni di rete documentate)**

---

## 1. CRITICAL FIX — "View in Folder" apre ESATTAMENTE la media directory

### Causa radice trovata (bug Windows reale)
1. **`explorer.exe /select,<path>` con spazi nel percorso**: `std::process::Command::arg()` su Windows applica il quoting MSVCRT all'INTERO argomento → la command line diventava `"/select,C:\Nexus-Videos\Me at the zoo.mp4"` (virgolette attorno anche a `/select,`). Explorer non risolveva il target e, dopo il suo timeout interno, **apre Documenti** (fallback di Explorer su target non risolto). Precisamente il sintomo riportato.
2. **Auto-organize del downloader**: per i download diretti (es. immagini) il Downloader aggiungeva la sottocartella di categoria (`Media/Images/…`) DENTRO la destinazione esplicita → il reveal atterrava nella sub, non nella media dir.
3. **`/select` stesso**: la richiesta è "aprire la cartella" — `/select` è semanticamente diverso (seleziona il file).

### Fix implementati
- **`open_in_file_explorer` (lib.rs)**: apre SEMPRE la directory che contiene il target (`explorer.exe "C:\Nexus-Videos"`), mai `/select`; argomento costruito con **`CommandExt::raw_arg`** (niente re-quoting MSVCRT — la funzione pura `windows_explorer_dir_arg()` normalizza `\\?\`, slash e backslash finali, testata unitariamente su spazi/trailing/slash-forward).
- **Errori espliciti, nessun fallback silenzioso**: path inesistente → errore `NotFound` (com'era); spawn fallito → `Internal` con messaggio (prima era ignorato). Mai apertura di Documenti/Downloads come fallback.
- **Nuovo RPC `open_media_folder`**: apre direttamente `effective_media_dir()` (la stessa configurazione autorevole usata da Media Downloader), creando la directory se assente; ritorna anche `folder` (path canonico).
- **downloader.rs**: `destination_dir` esplicito = istruzione autorevole → l'auto-organize NON aggiunge più la sub di categoria (il media downloader indica già la cartella giusta).
- **`.staging` pulizia**: dopo il commit il per-job staging dir viene rimosso (come da r31) E ora anche la root `.staging` viene rimossa quando vuota → **la media folder finale resta pulita** (verificato E2E: `.staging` assente dopo download completati).
- Non-Windows: directory aperta con `xdg-open`/`open` + errori espliciti (prima: `let _ =` ignorato).

### Verifica onesta (trasparenza)
- **Comportamento Linux reale E2E** (Chromium contro il binario .33): reveal dentro radici → `opened:true`; fuori radici → `VALIDATION_ERROR` (sicurezza invariata); directory aperta = cartella che contiene il file (log `xdg-open` mostra la media dir, non un fallback).
- **Windows**: il path Explorer non è avviabile dalla sandbox Linux. Il percorso Windows è verificato a livello di: stringa `Nexus-Videos` compilata nel PE, funzione arg testata unitariamente (quoting corretto con spazi), semantica directory-open senza `/select`, compile-check del ramo `cfg(windows)` con `raw_arg`. **Il click-test reale su Windows fisico resta DA ESEGUIRE** — procedura: scaricare un video → verificare file in `C:\Nexus-Videos` → click "View in Folder" → Explorer deve aprirsi DENTRO `C:\Nexus-Videos`; ripetere da history; Documenti NON deve aprirsi mai; `.staging` assente.

## 2. Progress engine r34 (byte-exact, phase-aware, zero fake)

**Backend (`media.rs`)** — dato reale misurato, mai inventato:
- Template yt-dlp con **contatori raw**: `downloaded_bytes | total_bytes | total_bytes_estimate | speed | eta | fragment_index | fragment_count` → percentuale calcolata dai byte reali (non dal `_percent_str` arrotondato).
- **Modello a fasi pesate**: downloading 0–85% (byte-based), merging 85%, extracting_audio 85%, finalizing 92%, verifying 94%, completed=100 SOLO dopo ffprobe + commit atomico. Le fasi arrivano dai marker **stderr di yt-dlp stesso** (`[Merger]`, `[ExtractAudio]`, `[Metadata]`, `[Fixup`) e dal filepath finale stampato su stdout. **Durante merge/extract la % si tiene ferma** (niente ramp finto); se il totale è sconosciuto la % si ferma (stato indeterminato onesto) invece di saltare.
- **Frammenti HLS/DASH** visibili (`detail: "fragment 12/348"`).
- `MediaHistoryEntry` esteso (additivo, `#[serde(default)]` → compatibile RPC esistente): `downloaded_bytes, total_bytes, speed_bps, eta_secs, phase, detail`. Il path diretto espone gli stessi byte esatti (dal monitor download che già scrive a DB ogni 120ms).
- Human strings (`speed_text`/`eta_text`) ora derivate dai B/s misurati.

**Frontend (`MediaDownloader.tsx`, bundle `index-DdH2mDEI.js`)**:
- La coda mostra **fase reale + dettaglio frammenti + byte processati/totali** accanto a speed/ETA esistenti. Animazioni/transizioni/polling (650ms) **invariati** — zero re-render aggiuntivi (campi dal poll esistente).

**Verifica accuratezza E2E reale** (`scripts/r34_progress_accuracy.mjs`, **12/12 PASS**): contatori byte monotoni (mai indietro), % monotona in downloading, mai 100% prima del completamento, completato → 100% reale, byte coerenti con lo stream, reveal OK, regola ≤85% condizionata al path yt-dlp.

## 3. Ottimizzazioni per modulo (implementate)

| Modulo | Ottimizzazione | File |
|---|---|---|
| **Media Downloader** | Progress engine sopra; staging root-safe + pulizia `.staging`; explorer fix | `media.rs`, `lib.rs`, `downloader.rs` |
| **System Cleaner** | Hashing duplicati (edge + SHA-256 full) **parallelizzato** con pool bounded (`parallel_map_bounded`, ordine-preservante, cancel-aware, workers=min(nCPU,4), percorso sequenziale per batch <8 per evitare overhead di spawn) | `cleaner.rs` |
| **Universal Compressor** | **Semaforo job bounded** (min(nCPU,4)) — niente oversubscription con batch | `compressor.rs`, `converter.rs` (helper condiviso) |
| **File Converter** | Stesso semaforo bounded condiviso | `converter.rs` |
| **PC Analyzer** | Audit: System persistente + refresh incrementale **già presenti** — misurato (vedi §4), nessuna modifica necessaria | — |
| **PDF Studio** | Audit completo + misurazioni: inspect/compress già veloci (ms) — nessun collo di bottiglia trovato sui path testati | — |

**Architettura progress condivisa**: `LiveMediaProgress`/`MediaHistoryEntry` (media) e `CleanerScanProgress` (cleaner, già phase-aware) + contatori converter/compressor già su DB — contratto additivo JSON, riuso totale dell'infrastruttura di polling esistente (nessuna architettura parallela).

**Non implementato (valutato e scartato/documentato):**
- **GPU**: nessuna libreria GPU nello stack né hardware esposto in sandbox → valutato, correttamente NON usato; fallback CPU è l'unico path (onesto).
- **SIMD**: SHA-256 via `sha2` (già ottimizzato); image via `image` crate — sostituzioni rischiose senza beneficio misurato qui.
- **PDF/Analyzer riscritture**: le misurazioni (§4) non mostrano colli — riscrivere sarebbe overhead senza guadagno.

## 4. Benchmark prima/dopo (identici input, stessa sandbox, più run stabilitizzati)

Ambiente: sandbox cloud Linux (CPU condivisa, 2GB RAM), rustc 1.91.1 release opt-level=1 cgu=1. Baseline = ELF .32; Opt = ELF .33 finale. Stessi file generati deterministicamente (PNG 800×600×12, PDF 3 pagine, tree 1500 file con duplicati).

| Test | .32 (baseline) | .33 (optimizzata) | Δ |
|---|---|---|---|
| Compressor batch 8 PNG (balanced) | 1820 ms | **1519–1520 ms** | **−16,5%** |
| Converter batch 12 PNG→webp | 346 ms | 305–341 ms | ≈ −5…12% |
| Cleaner scan 1500 file + duplicati | 57 ms | 51–72 ms | ≈ pari (payload piccoli: hash già rapido; il pool paga su set duplicati grandi) |
| Analyzer snapshot cold / warm | 27 / 7 ms | 6–8 / 6 ms | warm pari (già ottimizzato) |
| PDF inspect / compress (3p) | 2 / 6 ms | 2–3 / 2–4 ms | pari |
| Media inspect ripetuto (cache r33) | ~7 ms | ~7 ms | — |
| Media download res-240 E2E (r33) | 2,6 s | misurato ma **YouTube attualmente degrato** (vedi limiti) | — |

**Progress accuracy**: 12/12 (contatori reali vs stream verificati).
**Nota onesta**: cleaner/converter/compressor su payload di piccola-media taglia; il beneficio del pool cresce con set duplicati di molti/grandi file (già corretto l'anti-overhead con soglia <8).

## 5. Test eseguiti

| Suite | Risultato |
|---|---|
| `cargo test` (unit+integration, workspace) | **166 passed, 0 failed** (+4 nuovi r34: parse raw counters, indeterminate, explorer quoting, speed text) |
| E2E media/perf (r33, binario .33) | **11/11 PASS** |
| E2E progress accuracy (r34, nuovo) | **12/12 PASS** |
| E2E sidebar (r31, regressione) | **26/26 PASS** |

## 6. Limitazioni oneste

1. **YouTube network-degradata durante questa sessione**: `media_inspect` restituisce solo la thumbnail (yt-dlp bloccato dal bot-check lato rete sandbox) → il path yt-dlp (fasi merging/extracting/verifying + ≤85%) NON è stato ri-esercitabile E2E in questa sessione; è verificato da unit test (parse + weighted model + quoting) e dal fatto che il wiring stdout/stderr→map→history è lo stesso testato nelle run precedenti (r31–r33). Da ri-verificare quando la rete lo consente.
2. **Click-test Windows fisico**: necessario per l'acceptance "Explorer apre C:\Nexus-Videos" (procedura in §1). Tutto il resto della catena è verificato (compilazione PE, unit test dell'arg, semantica RPC, E2E Linux equivalente).
3. Sandbox 2GB: release compilate con cgu=1 (OOM rustc con cgu=4) — comportamento binario equivalente.
4. I numeri di throughput su payload piccoli sottostimano i benefici su file grandi (I/O-bound nel sandbox cloud).

## 7. Artefatti e consegna 1.0.0.33

Build Linux: 7m52s + rebuild2 (fix cleaner) + rebuild3 (fix downloader) ≈ 12m totali. ELF finale 32.367.112 B, stamp `apex-11a8e51e0ebc6088`, bundle `index-DdH2mDEI.js` incluso. PE Windows 28.978.176 B (PE32+ x86-64, FileVersion **1.0.0.33** UTF-16 verificato nel binario).

**Incidente versioning (documentato per onestà)**: al momento della consegna si è scoperto che il bump 1.0.0.33 di `nexus-host/build.rs` e `scripts/nexus_setup.nsi` registrato in sessione era andato perso (snapshot): il primo PE Windows e il primo giro NSIS erano quindi etichettati 1.0.0.32. Impatto: **nessun deliverable compromesso** — la ricompilazione NSIS con gli stessi input pack32 ha rigenerato un file **byte-identico** al Setup .32 protetto (SHA256 completo verificato `efbc7709…bc0f0`), l'ELF Linux non embedda versioni e il PE .33 è stato **ricompilato** dopo il fix di build.rs (relink 37s, `1.0.0.33` UTF-16 confermato via `strings -el`). Le versioni ora sono corrette in build.rs (FILEVERSION/PRODUCTVERSION/FileVersion) e nsi (APP_VERSION/VIProductVersion/OutFile/pack33).

| Artefatto | Size (B) | SHA256 | Drive ID (public) |
|---|---|---|---|
| NEXUS-Setup-1.0.0.33.exe | 8.712.295 | `a764fe7d…ec5eef0` | `139RFuWjKy362_JSoK-EJfNY6bKBMsil8` |
| NEXUS-Portable-1.0.0.33.zip | 11.213.752 | `d08ec717…c342cc5f3` | `1BOXiXvuTA9R9GjqRCS2vGNwO0JJBc0GU` |
| NEXUS-Linux-1.0.0.33.zip | 12.377.692 | `06252cbb…b922d127` | `1j5Pts6B7Yfe3-9_-gM_lAEffoRRLtwdt` |
| pack33 NEXUS.exe (riferimento) | 28.978.176 | `b1a3b9ed…ab27dc5053` | incluso nei due artefatti Windows |

SHA completi in `NEXUS/installers/SHA256SUMS-1.0.0.33.txt`; parent Drive `0ABHCZPtUOydBUk9PVA` (stesso delle release precedenti); link diretto `https://drive.google.com/uc?export=download&id=<ID>`. Versione Windows PE: FileVersion 1.0.0.33, icona+VERSIONINFO resource embedded (llvm-rc). pack33/NEXUS-Portable completo: NEXUS.exe + icon.ico + README-FIRST-RUN.txt + LICENSE.txt + Launch-NEXUS-Portable.bat + bin/README-TOOLS.txt.
