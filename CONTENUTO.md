# CONTENUTO — Cosa c'è nel repository NEXUS

Questo documento descrive **ogni cartella e ogni exe/zip rilasciato**: cos'è, versione e data. Gli artefatti **1.0.0.41** sono **ATTUALI**; tutti gli altri sono **VECCHI** e restano solo come storico.

> 📦 I binari dentro `pack41/` e gli zip completi delle versioni 1.0.0.26–1.0.0.29 e 1.0.0.31–1.0.0.40 **non sono in questo repository**: di quelle versioni restano solo i checksum.

---

## Cartelle

| Cartella | Cos'è | Stato |
|---|---|---|
| `application/backend/` | Sorgenti Rust (workspace `1.0.41`): `nexus-core` (logica+moduli), `nexus-host` (server HTTP + exe distribuito), `nexus-desktop` (Tauri, sperimentale) | ATTUALE (R42) |
| `application/frontend/` | Sorgenti React/TS (`package.json` `1.0.41`) con `src/livingArt/` (engine + scene + `nvt/nvt3d/`), `src/modules/` (15 moduli) | ATTUALE (R42) |
| `application/frontend/web-bundle/` | Bundle di build Vite incorporato nell'exe dal `build.rs` (include assets, credits/, platforms/) | ATTUALE (build 1.0.0.41) |
| `application/frontend/node_modules/` | Dipendenze npm — **rimosse dal repo**; ricostruibili con `npm ci` (verificato) | — |
| `application/assets/`, `application/configuration/` | Asset condivisi e configurazioni applicative | ATTUALI |
| `pack30/` | Vecchio script NSIS della 1.0.0.30 | VECCHIO |
| `screenshots/`, `r40_shots/`, `r41_shots/`, `r41_shots_final/`, `NEXUS-iPhone-Screenshots/` | Screenshot delle versioni precedenti | STORICO |
| `uploads/` | Prompt, prototipi, loghi e immagini di riferimento usati durante lo sviluppo | STORICO |
| `installers/` | Artefatti rilasciati + `SHA256SUMS-1.0.0.41.txt` | **1.0.0.41 = ATTUALI**, altri = VECCHI (storico) |
| `documentation/` | Guide tecniche + `R42_REPORT.md` (attuale) + `screenshots/current/` (21 shot ufficiali 1.0.0.41, dati finti) + `archive/` (40 report storici) + `evidence/` | ATTUALE |
| `scripts/` | Suite E2E/probe Playwright (r31→r42), benchmark Python, proxy di sanitizzazione screenshot, `nexus_setup.nsi` (NSIS, 1.0.0.41, path relativi) | ATTUALI |
| `tests/` | Suite storiche Python/.mjs + risultati JSON + shot temi | STORICO (non eseguito in questa preparazione) |
| `verification/` | Evidenze e2e (screenshot + report JSON) dei round precedenti | STORICO |
| `LICENSES/` | Licenza MIT + note | ATTUALE |
| `.gitignore` | Esclude artefatti di build, dati locali; **mantiene tracciati web-bundle e installers** | ATTUALE |

## Exe e zip — inventario

### ATTUALI (1.0.0.41)

| File | Versione | Data (UTC) | Dimensione | SHA-256 (vedi `installers/SHA256SUMS-1.0.0.41.txt`) |
|---|---|---|---|---|
| `installers/NEXUS-Linux-1.0.0.41.zip` | 1.0.0.41 | 16 dic 2026, 01:22 | 12.843.867 B | `70a69f71…2d4c5f` |
| `installers/NEXUS-Portable-1.0.0.41.zip` | 1.0.0.41 | 16 dic 2026, 01:22 | 11.529.394 B | `97156594…9661c` |
| `installers/NEXUS-Setup-1.0.0.41.exe` | 1.0.0.41 (NSIS 3.11, CRC ok) | 16 dic 2026, 01:45 | 8.924.831 B | `2384e729…e2fcf`* |
| `NEXUS.exe` (dentro lo zip Portable) | 1.0.0.41 (PE32+ x86-64) | 16 dic 2026, 01:22 | 29.958.144 B | dentro lo zip |
| `nexus-host` (dentro lo zip Linux) | 1.0.0.41 (ELF x86-64) | 16 dic 2026, 01:18 | 37.516.528 B | dentro lo zip |

\* l'hash esatto e aggiornato è in `installers/SHA256SUMS-1.0.0.41.txt` (generato e verificato con `sha256sum -c`, OK ×3).

**Provenienza**: compilati in questa preparazione dal sorgente R42 aggiornato (frontend `npm ci`+`build` exit 0; backend `cargo test` 181/181 ok, `cargo build --release` exit 0, `cargo xwin build` exit 0). L'exe Windows incorpora il web-bundle ricostruito (build.rs `include_bytes!`).

### VECCHI (storico, presenti in `installers/`)

| File | Versione | Nota |
|---|---|---|
| `NEXUS-Setup-1.0.0.22.exe`, `…23.exe`, `…24.exe`, `…25.exe`, `…30.exe` | 1.0.0.22–25 e 1.0.0.30 | Installer storici |
| `NEXUS-Setup-v1.0.0-Final-r11-x64.exe` e `…-Installer.zip` | v1.0.0 Final r11 | Installer, 10 dic 2026 |
| `NEXUS-v1.0.0-Final-r11-Windows-x64-Portable.zip` | v1.0.0 Final r11 | Portable, 10 dic 2026 |
| `NEXUS-Setup-v1.0.0-Final-r9-x64.exe` e `…-Installer.zip` | v1.0.0 Final r9 | Installer, 9 dic 2026 |
| `NEXUS-v1.0.0-Final-r9-Windows-x64-Portable.zip` | v1.0.0 Final r9 | Portable, 9 dic 2026 |
| `SHA256SUMS-1.0.0.31.txt` … `SHA256SUMS-1.0.0.40.txt`, `SHA256SUMS.txt` | — | Checksum d'epoca: elencano anche file non presenti qui |

---

*Generato durante la preparazione repo (16 dic 2026). Versioni ricavate da nomi file, proprietà exe e report; dove indicato, verificate con `file`/`sha256sum`.*
