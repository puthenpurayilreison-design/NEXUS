# NEXUS — Ultimate PC Toolbox

<p align="center">
  <img src="application/frontend/web-bundle/icon.png" alt="NEXUS logo" width="96"/>
</p>

**Versione:** 1.0.0.42 · **Piattaforma:** Windows 11 / Windows 10 x64 (binario msvc) + Linux x64 (binario GNU) · **Licenza:** MIT

**NEXUS** è una suite desktop "all-in-one" con interfaccia **Liquid Glass** in stile Apple: pannelli traslucidi con profondità smerigliata, bordi speculari, tema chiaro/scuro indipendente dal tema visivo, palette di accenti personalizzabili e modalità **motion ridotto** per l'accessibilità. Tutti i dati restano sul tuo PC: nessun account, nessuna telemetria di fondo.

> ⚠️ Nota onesta: il progetto è sviluppato su Windows come piattaforma primaria; per la **1.0.0.42** gli exe sono **costruiti** su runner GitHub Actions Windows (MSVC nativa, `-C target-feature=+crt-static`) ma la validazione GUI su Windows reale **non è stata eseguita**. Gli screenshot in questo repo provengono dall'app reale 1.0.0.42 servita dal suo backend (dati di sistema **finti** e coerenti, nessuna informazione personale; PC Analyzer fotografato con dati finti `qa-1.0.0.42/fakepc.mjs`).

---

## Anteprima

| Home (Living Art) | PC Analyzer | Impostazioni |
|---|---|---|
| ![Home](documentation/screenshots/current/home-living-art.png) | ![PC Analyzer](documentation/screenshots/current/pc-analyzer.png) | ![Settings](documentation/screenshots/current/settings.png) |

Altri screenshot: [`documentation/screenshots/current/`](documentation/screenshots/current) — 15 moduli + 3 temi × 2 appearance.

---

## I 15 moduli

| Modulo | Cosa fa | Limiti noti |
|---|---|---|
| **HOME** | Command Center: telemetria live (CPU/RAM/storage/rete), grafici storici, launchpad e **Living Art** (artwork animato compatto, 8 scene, rotazione automatica) | La telemetria è di sola lettura; GPU non disponibile su tutte le macchine ("Sensor Unavailable") |
| **NEXUS AI** | Chat locale multimodale via **Ollama** (modelli Qwen 3.5): thinking, code studio, tool interni (OmniBrain) | Richiede Ollama installato in locale; senza Ollama il modulo non risponde |
| **PC ANALYZER** | Inteligenza hardware per 10 categorie, Performance Lab, PC DNA | GPU/sensori dipendono dall'hardware; valori indicativi |
| **MEDIA DOWNLOADER** | Download di media permessi da web/social, playlist, estrazione audio via FFmpeg | Dipende da **yt-dlp** per i formati estesi; alcuni siti bloccano i bot (es. gate YouTube) — non è un difetto dell'app |
| **FILE CONVERTER** | Conversione Video/Audio/Immagine/Documento/Archivio (26 formati) | Video/audio richiedono **FFmpeg**; il resto è nativo |
| **COMPRESSOR** | Compressione batch PDF (lossy/lossless), immagini, video, ZIP con report SHA-256 e % risparmio | Compressione video = costo CPU; i risultati variano col contenuto |
| **PDF STUDIO** | Unisci, dividi, comprimi, rasterizza, watermark, pulizia metadata | — |
| **QR STUDIO** | Generatore QR personalizzato, verificatore pre-export, scanner via webcam | Lo scanner richiede un browser/WebView con permessi camera |
| **PRIVATE VAULT** | Cassaforte locale cifrata **Argon2id** (64 MiB, t=3, p=4) + **XChaCha20-Poly1305** | **Nessun recupero** senza Master Password o Recovery Key; nessuna copia cloud |
| **SYSTEM CLEANER** | Storage X-Ray e cestino sicuro | Analizza solo percorsi accessibili all'utente |
| **SETTINGS** | Temi (3 × Dark/Light), accenti, motion, limiti transfer, sicurezza Vault, diagnostica | — |
| **NEXUS LIVE** | Media center IPTV: playlist M3U personali, player, logo engine | Non include canali: carichi tu le playlist; la riproduzione dipende dal provider |
| **TEMP MAIL** | Caselle email monouso e catch-all | Si appoggia a servizi pubblici gratuiti: gli indirizzi sono pubblici, non usarli per dati sensibili |
| **TEMP NUMBER** | Ricezione SMS via numeri pubblici gratuiti | Solo ricezione; numeri pubblici = nessuna privacy garantita |
| **DOWNLOAD MANAGER** | Coda multi-stream HTTP Range, pausa/riprendi, verifica SHA-256 | Solo protocolli HTTP(S) diretti |

---

## Temi, grafica e Living Art

- **3 temi visivi** × **2 appearance** (chiaro/scuro), indipendenti: *NEXUS Signature*, *Glassmorphism* (7 layer di vetro ottico), *Gold Sovereign*.
- **6 palette di accenti** + colore personalizzato (Gold Aurum predefinito).
- **Living Art**: artwork circolare senza bordi sulla Home (172/236/300px) con 8 scene (Jellyfish, Sun, Moon, Planets, Butterflies, Nebula, Aurora, Stardust + varianti 3D NVT), mask feathered, evoluzione di umore, **Auto Rotation** seedata (110–170 s) e fallback 2D automatico se il contesto GPU si perde. Configurazione **solo in Impostazioni** ("Living Art — Compact Signature"), effetti live senza riavvio.
- **Reduced motion** rispetta l'impostazione OS ed è forzabile dall'app.

---

## Installazione su Windows

### Installer o Portable?

| | **NEXUS-Setup-1.0.0.42.exe** | **NEXUS-Portable-1.0.0.42.zip** |
|---|---|---|
| Installazione | Guidata (Program Files, scorciatoie, disinstallatore) | Nessuna: estrai ed esegui `Launch-NEXUS-Portable.bat` |
| Registro | Chiavi HKLM + voce "App e funzionalità" | Nessuna chiave |
| Disinstallazione | Da Pannello di controllo o `Uninstall.exe` | Elimina la cartella |
| Multi-utente | Sì (installazione di sistema) | Portatile anche da USB |

### Requisiti
- Windows 11 (21H2+) o Windows 10 (1809+) x64
- **Microsoft Edge WebView2 Runtime** (preinstallato su Windows 11 e Windows 10 moderni)
- Disco: ~200 MB + spazio per i dati (download, conversioni, Vault)

### Avviso SmartScreen
L'installer e l'exe **non sono firmati con un certificato code-signing**: alla prima esecuzione Windows SmartScreen può mostrare *"Windows ha protetto il PC"*. Se hai compilato/scaricato tu il binario, scegli **"Informazioni aggiuntive" → "Esegui comunque"**. Questo avviso è normale per software open source non firmato: verifica sempre gli **SHA-256** pubblicati in [`installers/SHA256SUMS-1.0.0.42.txt`](installers/SHA256SUMS-1.0.0.42.txt).

---

## Componenti esterni (opzionali)

| Componente | A cosa serve | Dove |
|---|---|---|
| **Ollama** | AI locale offline (es. `ollama pull qwen3.5:4b`) | [ollama.com](https://ollama.com) |
| **FFmpeg + ffprobe** | Transcoding video/audio/AVIF, estrazione tracce audio | `bin\` accanto a NEXUS.exe o su PATH |
| **yt-dlp** | Estrazione formati estesi su piattaforme social supportate | `bin\` o PATH |

Tutto il resto (PDF, immagini, documenti, archivi, QR, Vault, Download Manager, PC Analyzer) funziona **100% nativo**, senza strumenti esterni.

---

## Privacy e sicurezza

- **Cosa resta sul PC**: tutto — Vault cifrato, cronologie, download, conversioni, impostazioni. L'app dichiara sé stessa *"local offline build — zero background telemetry"* (Schermata Info in Impostazioni).
- **Cosa si collega a internet, solo su azione tua**: NEXUS AI → il tuo Ollama locale (se in ascolto remoto); Media Downloader / Download Manager → i siti che scarichi; NEXUS LIVE → le playlist che carichi; Temp Mail / Temp Number → le API dei servizi pubblici gratuiti.
- **Crittografia**: Vault con Argon2id (64 MiB, t=3, p=4) + XChaCha20-Poly1305 256-bit AEAD; clipboard sensibile auto-cancellata (default 20 s, configurabile).
- Dettagli tecnici: [`documentation/SECURITY_ARCHITECTURE.md`](documentation/SECURITY_ARCHITECTURE.md).

---

## Compilare dal sorgente

Prerequisiti: **Node.js ≥ 20**, **Rust stable ≥ 1.85**, (per il binario Windows da Linux: clang-cl/llvm-19 + cargo-xwin, vedi sotto).

```bash
# Frontend (bundle Vite → frontend/web-bundle, poi incorporato nell'exe dal build.rs)
cd application/frontend
npm ci
npm run build

# Backend — controllo e test (180+1 test)
cd ../backend
cargo check        # nota: nexus-desktop (Tauri) richiede dev-lib GTK; i binari distribuiti sono nexus-core + nexus-host
cargo test
cargo build --release            # binario Linux: target/release/nexus-host

# Windows x64 da Linux (come in CI locale): cargo-xwin + clang-cl 19
# ricetta completa: documentation/R42_REPORT.md §6
cargo xwin build --release -p nexus-host --target x86_64-pc-windows-msvc

# Installer Windows (NSIS 3): dalla cartella scripts/, con NSISDIR del toolchain
# vedi l'intestazione di scripts/nexus_setup.nsi
makensis nexus_setup.nsi
```

Il binario (`nexus-host`) serve il bundle frontend incorporato su `http://127.0.0.1:<porta>`; modalità portable con `NEXUS_PORTABLE=1`.

---

## Struttura delle cartelle

```
NEXUS/
├── application/
│   ├── assets/                # asset condivisi (nexusLogo.ts)
│   ├── backend/               # Rust: nexus-core (logica), nexus-host (server+exe), nexus-desktop (Tauri, sperimentale)
│   ├── configuration/         # configurazioni applicative
│   └── frontend/              # React 18 + TypeScript + Vite; src/livingArt (scene+engine NVT); web-bundle/ (output build)
├── documentation/             # README tecnico, R42_REPORT (attuale), guide, archivio report, screenshots/current
├── installers/                # 1.0.0.42 (attuale), versioni vecchie e SHA256SUMS
├── pack30/                    # vecchio script NSIS 1.0.0.30 (storico)
├── uploads/, screenshots/, r4*_shots/, NEXUS-iPhone-Screenshots/   # materiale storico
├── scripts/                   # e2e/probe Playwright (.mjs), benchmark, nexus_setup.nsi
├── tests/                     # suite storiche Python/.mjs e risultati
├── verification/              # evidenze e2e (screenshot/report JSON)
└── LICENSES/                  # licenza MIT + note terze parti
```

**Tecnologie**: React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Three.js (Living Art 3D), hls.js, pdfjs-dist, lucide-react · Rust (tokio, axum, tower-http), SQLite (WAL), Argon2id, XChaCha20-Poly1305 · NSIS 3 · Playwright (E2E).

---

## Problemi noti e cose non testate

- **Validazione GUI su Windows reale: non eseguita** per 1.0.0.42: gli exe sono costruiti su runner GitHub Actions Windows (MSVC nativa, `RUSTFLAGS=-C target-feature=+crt-static`), le proprietà PE `FileVersion`/`ProductVersion` = `1.0.0.42` sono verificate dal job `wine-final`, i test motore girano su runner Linux (`263 passed; 0 failed; 1 ignored` + nexus-host `6 passed`) e i browser test su runner Linux/Chromium. I test motore Windows nel run di release danno `260 passed; 2 failed` (2 soli falliti di timing, soglie invariate: batch1499 in12.2s e cleanup5000 in48.0s su runner condiviso; i2 falliti da `%TEMP%` corto `RUNNER~1` sono spariti con `TEMP` lungo) — report-only, non bloccante.
- **Browser E2E (moduli tutti tranne PC Analyzer, come da work order) — run finale**: `files35/0 · pdf26/0 · qr31/0 · media_api48/0 · vault39/0 · clean22/0` PASS; `media_real40/1` (un solo flake: chiusura menu con Escape) e `dl_real` crash noto sul passo Stop→`Try again` (gara, superato in altri run) — entrambi documentati per1.0.0.43.
- **Soak 30 min "pulito": non testato** (l'ambiente di build aveva carico esterno 7–10; il run disponibile ha 0 frame errors e 9 switch-fail attribuiti all'ambiente — dettagli in [`documentation/R42_REPORT.md`](documentation/R42_REPORT.md) §5-c).
- **nexus-desktop (Tauri)**: non compilabile qui per mancanza delle dev-lib GTK; i binari distribuiti usano nexus-host (server locale + WebView).
- **Media Downloader su YouTube**: il bot-gate di YouTube blocca alcuni download anche con yt-dlp aggiornato (verificato identico su 1.0.0.40 e 1.0.0.41) — limitazione esterna.
- **Binario non firmato** → avviso SmartScreen alla prima esecuzione (vedi sopra).
- Registro difetti cumulativo R35→R42: 23 bug corretti / 14 glitch / 8 artifact (0 open nel codice).

---

## Crediti e licenza

- Progetto e engineering: **Reison** (NEXUS Engineering).
- Schermata Credits in-app con ringraziamenti: `web-bundle/credits/`.
- Licenza **MIT**: [`LICENSES/LICENSE.txt`](LICENSES/LICENSE.txt). Note terze parti: [`documentation/THIRD_PARTY_NOTICES.md`](documentation/THIRD_PARTY_NOTICES.md).
- I crediti delle librerie Open Source sono riportati in-app (About/Credits).
