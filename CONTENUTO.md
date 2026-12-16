# CONTENUTO — Cosa c'è nel repository NEXUS

Questo documento descrive **ogni cartella e ogni exe/zip rilasciato**: cos'è, versione e data. Gli artefatti **1.0.0.41** sono **ATTUALI**; tutti gli altri sono **VECCHI** e restano solo come storico.

> 📦 **Materiale spostato fuori dal repo (con backup conservato)**: i vecchi pack di packaging `pack30…pack40`, la snapshot forense `rollback-snapshots/r26-forensic-pre`, gli zip storici `NEXUS-*-v1.0.0-Final-r9/r11` e un artefatto temporaneo rotto (`zi3kD3GL`, zip parziale da upload interrotto) si trovano ora in `/home/user/NEXUS_backup_1.0.0.11/` (vedi la sua `BACKUP-NOTE.txt`). Non sono più dentro NEXUS per tenere il repository pubblico pulito.

---

## Cartelle

| Cartella | Cos'è | Stato |
|---|---|---|
| `application/backend/` | Sorgenti Rust (workspace `1.0.41`): `nexus-core` (logica+moduli), `nexus-host` (server HTTP + exe distribuito), `nexus-desktop` (Tauri, sperimentale) | ATTUALE (R42) |
| `application/frontend/` | Sorgenti React/TS (`package.json` `1.0.41`) con `src/livingArt/` (engine + scene + `nvt/nvt3d/`), `src/modules/` (15 moduli) | ATTUALE (R42) |
| `application/frontend/web-bundle/` | Bundle di build Vite incorporato nell'exe dal `build.rs` (include assets, credits/, platforms/) | ATTUALE (build 1.0.0.41) |
| `application/frontend/node_modules/` | Dipendenze npm — **rimosse dal repo**; ricostruibili con `npm ci` (verificato) | — |
| `application/assets/`, `application/configuration/` | Asset condivisi e configurazioni applicative | ATTUALI |
| `pack41/` | Payload di packaging ATTUALE: `NEXUS-Portable/` (NEXUS.exe + icon.ico + README + LICENSE + bin/) e `NEXUS-Linux/` (nexus-host) | **ATTUALE (1.0.0.41)** |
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
| `pack41/NEXUS-Portable/NEXUS.exe` | 1.0.0.41 (PE32+ x86-64) | 16 dic 2026, 01:22 | 29.958.144 B | dentro lo zip |
| `pack41/NEXUS-Linux/nexus-host` | 1.0.0.41 (ELF x86-64) | 16 dic 2026, 01:18 | 37.516.528 B | dentro lo zip |

\* l'hash esatto e aggiornato è in `installers/SHA256SUMS-1.0.0.41.txt` (generato e verificato con `sha256sum -c`, OK ×3).

**Provenienza**: compilati in questa preparazione dal sorgente R42 aggiornato (frontend `npm ci`+`build` exit 0; backend `cargo test` 181/181 ok, `cargo build --release` exit 0, `cargo xwin build` exit 0). L'exe Windows incorpora il web-bundle ricostruito (build.rs `include_bytes!`).

### VECCHI (storico, presenti in `installers/`)

| File | Versione | Nota |
|---|---|---|
| `NEXUS-Linux-1.0.0.22.zip` … `NEXUS-Linux-1.0.0.40.zip` | 1.0.0.22 → 1.0.0.40 | Zip Linux storici |
| `NEXUS-Portable-1.0.0.22.zip` … `NEXUS-Portable-1.0.0.40.zip` | 1.0.0.22 → 1.0.0.40 | Portable storici |
| `NEXUS-Setup-1.0.0.22.exe` … `NEXUS-Setup-1.0.0.40.exe` | 1.0.0.22 → 1.0.0.40 | Installer storici |
| `SHA256SUMS-1.0.0.31.txt` … `SHA256SUMS-1.0.0.40.txt`, `SHA256SUMS.txt` | — | Checksum d'epoca |

### VECCHI (spostati in `/home/user/NEXUS_backup_1.0.0.11/`)

| Artefatto | Versione | Nota |
|---|---|---|
| `NEXUS-*-v1.0.0-Final-r9-*.zip` (in `/home/user`) | v1.0.0 Final r9 | 9 dic 2026 |
| `NEXUS-*-v1.0.0-Final-r11-*.zip` (in `/home/user`) | v1.0.0 Final r11 | 10 dic 2026 |
| `pack30` … `pack40/` | 1.0.0.29 → 1.0.0.40 | Payload di packaging storici (solo binari) |
| `rollback-snapshots/r26-forensic-pre/` | pre-1.0.0.26 | Snapshot forense di sorgenti OmniBrain |

---

*Generato durante la preparazione repo (16 dic 2026). Versioni ricavate da nomi file, proprietà exe e report; dove indicato, verificate con `file`/`sha256sum`.*
