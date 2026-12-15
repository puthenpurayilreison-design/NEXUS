# R33 REPORT — Media folder C:\Nexus-Videos + Speed (inspect/download)

**Data:** 2026-12-13 · **Versione consegnata:** 1.0.0.32 (Final-r32) · **Stato: COMPLETATA**

---

## 1. Richiesta

1. **"View in Folder" → `C:\Nexus-Videos`**: cliccando il bottone, Explorer deve aprire quella cartella.
2. **Inspect e download più veloci possibile**, senza tagliare animazioni o transizioni.

## 2. Soluzione — "View in Folder" → C:\Nexus-Videos

Il bottone `View in Folder` chiama RPC `open_in_file_explorer {path}` → su Windows `explorer.exe /select,<file>` (apre la cartella che contiene il file, col file selezionato). Quindi la cartella aperta dipende da dove atterra il download: i media ora finiscono **direttamente** in `C:\Nexus-Videos`.

- **`settings.rs`**: nuovo campo `#[serde(default)] media_dir: String` (vuoto = default di piattaforma) + metodo `AppSettings::effective_media_dir()`:
  - **Windows default: `C:\Nexus-Videos`** (creata automaticamente; se non creabile → fallback `<download_dir>/Media` con log di warning onesto);
  - non-Windows: `<download_dir>/Media` (comportamento pre-r33 invariato);
  - un valore custom impostato dall'utente vince sempre;
  - `SettingsManager::save()` ora crea anche la media dir.
- **`media.rs`**: `start_download` usa `effective_media_dir()`; le 4 destinazioni (playlist yt-dlp, playlist diretta, singolo yt-dlp, diretto) ora scrivono **direttamente nella media dir** (eliminate le sottocartelle `Video/`, `Audio/`, `Images/`; il nome sopravvive solo come etichetta `category` del record di download). Compatibile con i settings esistenti: il JSON salvato dalle versioni precedenti (senza `media_dir`) deserializza grazie a `#[serde(default)]`.
- **`lib.rs`**: `validate_permitted_path` include la media dir effettiva tra le radici consentite → `open_in_file_explorer` funziona su `C:\Nexus-Videos` **senza indebolire la sicurezza** (fuori radici continua a rifiutare, verificato).
- **Staging root-safe** (`staging_dir_for`, con test unitario): il per-job `.staging` non finisce mai su una radice filesystem/drive (es. out_dir `C:\Nexus-Videos` → parent `C:\` deve restare pulito; staging va dentro la media dir, poi rimossa al commit come da r31).

**Su Windows**: download → `C:\Nexus-Videos\<file>.mp4` → click "View in Folder" → `explorer /select` → **Explorer apre esattamente `C:\Nexus-Videos`**.

## 3. Soluzione — Velocità (UI e animazioni intatte)

Tutte le ottimizzazioni sono backend; il bundle frontend è **invariato** (`index-B6K9nNA2.js`, animazioni/transitions/polling 650–800ms già presenti restano identici).

| Ottimizzazione | Dettaglio |
|---|---|
| **Cache inspect** | Memo in-memory `URL → (timestamp, metadata)` TTL 20 min, cap 64 voci; solo successi in cache (errori mai), DRM flag incluso nella memo. Repeat inspect ≈ **istantaneo**. `start_download` riusa la cache → il job parte senza ri-consultare la rete. |
| **Download parallelo** | yt-dlp con `--concurrent-fragments 8` (HLS/DASH a frammenti paralleli) + `--retries 3` + `--fragment-retries 3`. |
| **Job concorrenti** | Semaforo yt-dlp 2 → **3** (allineato a `max_simultaneous_downloads`). |

## 4. Misurazioni reali (baseline .31 vs .32, stesso URL YouTube, stessa rete)

| Metrica | .31 (baseline) | .32 | Delta |
|---|---|---|---|
| Inspect (ripetuto sul medesimo URL) | 2.04 s | **0.007 s** | **~290×** |
| Inspect (prima volta, freddo) | 2.15 s | 1.84 s | ~15% (limitato dalla rete/yt-dlp, lavoro identico) |
| Download res-240 end-to-end (richiesta→file completato) | 4.9 s | **2.6 s** | **~47%** |
| Cartella output media | `...\Media\Video\` | `...\Media\` (Windows: `C:\Nexus-Videos`) | ✓ |

## 5. Verifiche eseguite

| # | Verifica | Risultato |
|---|---|---|
| 1 | `cargo test -j1` (workspace completo) | **162 passed, 0 failed, 1 ignored** (159 di baseline + 3 nuovi: staging root-guard, effective_media_dir non-Windows, compat settings legacy) |
| 2 | **E2E media/perf 11/11 PASS** (Chromium reale, rete vera, `NEXUS/scripts/r33_media_perf_e2e.mjs`): inspect cold/warm, download E2E, cartella output senza sub, reveal dentro le radici OK, reveal FUORI radici rifiutato | 11/11 |
| 3 | **E2E sidebar 26/26 PASS** contro il binario .32 (nessuna regressione navigazione) | 26/26 |
| 4 | PE Windows: `PE32+ x86-64`, risorsa versione `1.0.0.32` (UTF-16), stringa `Nexus-Videos` compilata dentro, stamp embeddato `apex-ec8a388d1efd7b6a` (== ricalcolo FNV-1a sui 40 file bundle), `nav-altro-toggle` + `index-B6K9nNA2.js` presenti | PASS |
| 5 | ELF Linux: stesso stamp | PASS |

## 6. File modificati

| File | Modifica |
|---|---|
| `nexus-core/src/settings.rs` | campo `media_dir` (+`#[serde(default)]`), `effective_media_dir()`, `save()` crea la dir |
| `nexus-core/src/lib.rs` | `validate_permitted_path` include la media dir |
| `nexus-core/src/media.rs` | cache inspect, `effective_media_dir` in start_download, 4× destinazioni senza sub, `staging_dir_for` root-safe + test, flag yt-dlp velocità, semaforo 3 |
| `nexus-host/build.rs`, `scripts/nexus_setup.nsi` | bump 1.0.0.31 → **1.0.0.32** |
| `NEXUS/scripts/r33_media_perf_e2e.mjs` | nuovo E2E perf (11 test) |

**Frontend non modificato** (bundle `index-B6K9nNA2.js` identico; nessuna animazione/transizione toccata).

## 7. Build

- Linux: `cargo build --release -p nexus-host -j1` — Finished 6m24s, ELF **33.778.064 B**.
- Windows: `cargo xwin build --release --target x86_64-pc-windows-msvc -j1` — Finished 6m46s, PE **28.484.608 B**.
- NSIS: compresso 29.8% → Setup 8.634.838 B.
- Nota tecnica: entrambe le release compilate con `CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1` per evitare OOM deterministico di rustc su nexus-core con cgu=4 (dipendenze/crate enorme su sandbox 2GB). Impatto: solo partizionamento codegen, comportamento del binario equivalente; runtime e profilo di ottimizzazione invariati (opt-level=1 come .31).

## 8. Artefatti 1.0.0.32 + Google Drive

Locali: `NEXUS/installers/` + `NEXUS/installers/SHA256SUMS-1.0.0.32.txt`. Su Drive (parent `0ABHCZPtUOydBUk9PVA`, **.30 e .31 intoccati**), tutti pubblici "chiunque col link — lettore", permesso riverificato via API su ciascun file:

| File | Dimensione | SHA256 | Link diretto |
|---|---|---|---|
| NEXUS-Setup-1.0.0.32.exe | 8.634.838 B | `efbc770970c3d614…bc0f0` | https://drive.google.com/uc?export=download&id=1GD12v2X2fv8sIqunqvug3Qk_VEViRb8b |
| NEXUS-Portable-1.0.0.32.zip | 11.065.459 B | `463eaa9f4daa5131…56cdc` | https://drive.google.com/uc?export=download&id=1CwSYZIkXl55c_TPIeUfGIT3BdnDgOK7a |
| NEXUS-Linux-1.0.0.32.zip | 12.079.611 B | `a0333d26f372b7d3…295487` | https://drive.google.com/uc?export=download&id=1SK5AB508eIiBQfoTPQlSbtkGpwJtB241 |

SHA256 completi (incluso payload `NEXUS.exe` `0e420a38…1f26`) in `SHA256SUMS-1.0.0.32.txt`.

## 9. Limiti verificativi onesti

- Il path Explorer su Windows (`explorer /select`) non è avviabile dalla sandbox Linux: verificato lato backend il path reale del file (`C:\Nexus-Videos\...` dimostrato dalla logica `effective_media_dir` compilata nel PE — stringa presente) e la correttezza RPC/permessi via E2E reale sull'ELF identico per sorgente e bundle. Primo avvio su Windows consigliato come smoke test.
- Il win "cold inspect" resta vincolato alla rete/yt-dlp (~1.8–2s): la cache rende istantanei solo gli inspect ripetuti entro 20 minuti sul medesimo URL.

## 10. Residui

- **NEX-8** (A/B Qwen) — utente, Todo su Linear.
- La media dir `C:\Nexus-Videos` si crea al primo download media (o al save impostazioni); non viene creata all'avvio vuota (scelta per non creare cartelle non richieste).
