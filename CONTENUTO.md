# CONTENUTO — Cosa c'è nel repository NEXUS

Questo documento descrive **ogni cartella e ogni exe/zip rilasciato**: cos'è, versione e data. Gli artefatti **1.0.0.43** sono **ATTUALI**; tutti gli altri sono **VECCHI** e restano solo come storico.

> 📦 I binari dentro `pack41/` e gli zip completi delle versioni 1.0.0.26–1.0.0.29 e 1.0.0.31–1.0.0.40 **non sono in questo repository**: di quelle versioni restano solo i checksum.

---

## Cartelle

| Cartella | Cos'è | Stato |
|---|---|---|
| `application/backend/` | Sorgenti Rust (workspace `1.0.43`): `nexus-core` (logica+moduli), `nexus-host` (server HTTP + exe distribuito), `nexus-desktop` (Tauri, sperimentale) | ATTUALE (1.0.0.43) |
| `application/frontend/` | Sorgenti React/TS (`package.json` `1.0.43`) con `src/livingArt/` (engine + scene + `nvt/nvt3d/`), `src/modules/` (15 moduli) | ATTUALE (1.0.0.43) |
| `application/frontend/web-bundle/` | Bundle di build Vite incorporato nell'exe dal `build.rs` (include assets, credits/, platforms/) | ATTUALE (build 1.0.0.43) |
| `application/frontend/node_modules/` | Dipendenze npm — **rimosse dal repo**; ricostruibili con `npm ci` (verificato) | — |
| `application/assets/`, `application/configuration/` | Asset condivisi e configurazioni applicative | ATTUALI |
| `pack30/` | Vecchio script NSIS della 1.0.0.30 | VECCHIO |
| `screenshots/`, `r40_shots/`, `r41_shots/`, `r41_shots_final/`, `NEXUS-iPhone-Screenshots/` | Screenshot delle versioni precedenti | STORICO |
| `uploads/` | Prompt, prototipi, loghi e immagini di riferimento usati durante lo sviluppo | STORICO |
| `installers/` | Artefatti rilasciati + `SHA256SUMS-1.0.0.43.txt` | **1.0.0.43 = ATTUALI**, altri = VECCHI (storico) |
| `documentation/` | Guide tecniche + `R42_REPORT.md` (attuale) + `screenshots/current/` (21 shot ufficiali 1.0.0.43, dati finti) + `archive/` (40 report storici) + `evidence/` | ATTUALE |
| `scripts/` | Suite E2E/probe Playwright (r31→r42), benchmark Python, proxy di sanitizzazione screenshot, `nexus_setup.nsi` (NSIS, 1.0.0.43, path relativi) | ATTUALI |
| `tests/` | Suite storiche Python/.mjs + risultati JSON + shot temi | STORICO (non eseguito in questa preparazione) |
| `verification/` | Evidenze e2e (screenshot + report JSON) dei round precedenti | STORICO |
| `LICENSES/` | Licenza MIT + note | ATTUALE |
| `.gitignore` | Esclude artefatti di build, dati locali; **mantiene tracciati web-bundle e installers** | ATTUALE |

## Exe e zip — inventario

### ATTUALI (1.0.0.43)

| File | Versione | Data (UTC) | Dimensione | SHA-256 (vedi `installers/SHA256SUMS-1.0.0.43.txt`) |
|---|---|---|---|---|
| `installers/NEXUS-Linux-1.0.0.43.zip` | 1.0.0.43 | 17 dic 2026 | 14.018.346 B | `818ea135…34d657` |
| `installers/NEXUS-Portable-1.0.0.43.zip` | 1.0.0.43 | 17 dic 2026 | 12.352.123 B | `34064200…ea071e` |
| `installers/NEXUS-Setup-1.0.0.43.exe` | 1.0.0.43 (NSIS) | 17 dic 2026 | 9.702.459 B | `57035edc…7e40ea` |
| `NEXUS.exe` (dentro lo zip Portable) | 1.0.0.43 (PE32+ x86-64) | 17 dic 2026 | 33.256.960 B | dentro lo zip |
| `nexus-host` (dentro lo zip Linux) | 1.0.0.43 (ELF x86-64, glibc 2.39 o più recente) | 17 dic 2026 | 41.161.304 B | dentro lo zip |

\* gli hash completi sono in `installers/SHA256SUMS-1.0.0.43.txt` (verificato con `sha256sum -c`, **OK ×3**).

**Provenienza**: GitHub Actions `.github/workflows/release-43.yml`, branch `claude-1.0.0.43`, run `49934629268`, sorgente `ed98f58`, pacchetti nel commit `ad9ed21`. Test del motore: Linux tutti passati, Windows 260 passati e 2 falliti per limite di tempo (System Cleaner). Test del browser: 9 gruppi su 10 passati; nel decimo un controllo aspettava troppo poco ed è stato corretto dopo. Il controllo della versione dell'exe cercava ancora 1.0.0.42: corretto, l'exe riporta 1.0.0.43.

### VECCHI (storico, presenti in `installers/`)

| File | Versione | Nota |
|---|---|---|
| `NEXUS-Setup-1.0.0.22.exe`, `…23.exe`, `…24.exe`, `…25.exe`, `…30.exe` | 1.0.0.22–25 e 1.0.0.30 | Installer storici |
| `NEXUS-Setup-v1.0.0-Final-r11-x64.exe` e `…-Installer.zip` | v1.0.0 Final r11 | Installer, 10 dic 2026 |
| `NEXUS-v1.0.0-Final-r11-Windows-x64-Portable.zip` | v1.0.0 Final r11 | Portable, 10 dic 2026 |
| `NEXUS-Setup-v1.0.0-Final-r9-x64.exe` e `…-Installer.zip` | v1.0.0 Final r9 | Installer, 9 dic 2026 |
| `NEXUS-v1.0.0-Final-r9-Windows-x64-Portable.zip` | v1.0.0 Final r9 | Portable, 9 dic 2026 |
| `NEXUS-Linux-1.0.0.42.zip`, `NEXUS-Portable-1.0.0.42.zip`, `NEXUS-Setup-1.0.0.42.exe`, `SHA256SUMS-1.0.0.42.txt` | 1.0.0.42 | Release precedente, 16 dic 2026 |
| `NEXUS-Linux-1.0.0.41.zip`, `NEXUS-Portable-1.0.0.41.zip`, `NEXUS-Setup-1.0.0.41.exe`, `SHA256SUMS-1.0.0.41.txt` | 1.0.0.41 | Round R42,16 dic 2026 |
| `SHA256SUMS-1.0.0.31.txt` … `SHA256SUMS-1.0.0.40.txt`, `SHA256SUMS.txt` | — | Checksum d'epoca: elencano anche file non presenti qui |

---

*Aggiornato alla 1.0.0.43 (17 dic 2026, run di release 49934629268). Versioni ricavate da nomi file, proprietà exe e report; dove indicato, verificate con `file`/`sha256sum`.*
