# CONTENUTO: cosa c'è nel repository

Per lavorarci: [`ARENA.md`](ARENA.md).

## Pacchetti attuali (1.0.0.44)

| File in `installers/` | Cos'è |
|---|---|
| `NEXUS-Setup-1.0.0.44.exe` | Installer per Windows |
| `NEXUS-Portable-1.0.0.44.zip` | Windows senza installazione (dentro c'è `NEXUS.exe`) |
| `NEXUS-Linux-1.0.0.44.zip` | Linux, glibc 2.39 o più recente (Ubuntu 24.04) |
| `SHA256SUMS-1.0.0.44.txt` | Impronte, da controllare con `sha256sum -c` |

Li costruisce GitHub (`.github/workflows/release.yml`) a ogni push su un branch diverso da `main`.

## Pacchetti vecchi

Restano in `installers/` come storico: 1.0.0.22–25, 1.0.0.30, v1.0.0 Final r9 e r11, 1.0.0.41 e seguenti. Delle altre versioni ci sono solo le impronte.

## Cartelle

| Cartella | Contiene |
|---|---|
| `application/frontend/` | La pagina (React + TypeScript). `web-bundle/` è la versione costruita, che finisce dentro l'exe |
| `application/backend/` | Il motore (Rust): `nexus-core` logica, `nexus-host` finestra ed exe, `nexus-desktop` versione Tauri sperimentale |
| `qa/` | I test |
| `scripts/` | Installer e script usati da GitHub |
| `documentation/` | Guide, screenshot attuali (`screenshots/current/`), report vecchi (`archive/`) |
| `archive/` | Storico: screenshot, prove, prompt, prototipi e script delle versioni fino alla 1.0.0.42 |
| `LICENSES/` | Licenza MIT e note |
