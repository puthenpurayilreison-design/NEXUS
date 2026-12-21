# Pacchetti

Versione attuale: **1.0.0.65**. Gli stessi file sono nella pagina Releases.

| File | Per chi |
|---|---|
| `NEXUS-Setup-1.0.0.65.exe` | Windows 10 e 11, con installazione |
| `NEXUS-Portable-1.0.0.65.zip` | Windows 10 e 11, senza installazione: estrai e apri `Launch-NEXUS-Portable.bat` |
| `NEXUS-Linux-1.0.0.65.zip` | Linux con glibc 2.39 o più recente (Ubuntu 24.04) |
| `SHA256SUMS-1.0.0.65.txt` | Impronte dei file |

Controllo, dalla cartella principale: `sha256sum -c installers/SHA256SUMS-1.0.0.65.txt`

Li costruisce GitHub con `./nexus release "..."`. Le versioni di prima sono in [`old/`](old).
