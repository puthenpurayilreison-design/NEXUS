# NEXUS: build and install

Up to date with **1.0.0.65**. GitHub builds every release by itself (`.github/workflows/release.yml`); this page is for building by hand.

## Part 1: installing

The files are on the [Releases](https://github.com/puthenpurayilreison-design/NEXUS/releases/latest) page and in [`installers/`](../installers).

| File | For |
|---|---|
| `NEXUS-Setup-<version>.exe` | Windows 10 (1809 or later) and 11, installed |
| `NEXUS-Portable-<version>.zip` | Windows 10 and 11, no install |
| `NEXUS-Linux-<version>.zip` | Linux with glibc 2.39 or newer (Ubuntu 24.04) |
| `SHA256SUMS-<version>.txt` | the fingerprints of the three files |

**Check the file first:** `Get-FileHash .\NEXUS-Setup-<version>.exe -Algorithm SHA256` (PowerShell) or `sha256sum -c installers/SHA256SUMS-<version>.txt`, and compare with `SHA256SUMS`.
The exe has no paid signature, so SmartScreen may say "Windows protected your PC": **More info → Run anyway**.

- **Installer:** installs for your user only, in `%LOCALAPPDATA%\Programs\NEXUS`, without asking for administrator rights. It checks the WebView2 Runtime (built into Windows 11 and recent Windows 10) and makes Start menu and desktop shortcuts. Uninstall from **Settings → Apps → Installed apps → NEXUS**. Each installer and zip also carries a short `README-FIRST-RUN.txt` (from `scripts/first-run/`). Your data in `%LOCALAPPDATA%\NEXUS` stays unless you delete it.
- **Portable:** extract the zip anywhere (a USB disk too) and open `Launch-NEXUS-Portable.bat` or `NEXUS.exe`. Keep `portable.marker` next to `NEXUS.exe`: with it, everything is kept in `NEXUS-Data\` beside the exe and nothing goes into `%LOCALAPPDATA%` or the registry.
- **Linux:** extract the zip, run `./nexus-host` and open the address it prints (`http://127.0.0.1:…`) in your browser. It answers this computer only.

**Optional free tools.** Pictures, documents, archives, PDF Studio, QR Studio, Vault, Security, ImgWorkshop, Download Manager and PC Analyzer need nothing else. Video and audio need **FFmpeg** (`ffmpeg.exe` and `ffprobe.exe` in `bin\` next to the exe, or `winget install Gyan.FFmpeg`); video sites need **yt-dlp** (NEXUS can install it from the Media Downloader); the local AI needs **Ollama**.

## Part 2: building

### What you need

- **Node.js 24** and npm (the page)
- **Rust stable**, edition 2024 (the engine)
- For the Windows exe: Windows with Visual Studio 2022 Build Tools (C++), and NSIS 3 for the installer

Without Rust you can still change and check the page: `./nexus setup`, `./nexus demo`, `./nexus check`. GitHub compiles and tests the engine.

### 1. The page (`web-bundle`)

```bash
cd application/frontend
npm ci
npm run build          # tsc, then vite build into application/frontend/web-bundle/
```

`web-bundle/` goes into the commit: the engine serves it.

### 2. The engine and its tests

```bash
cd application/backend
cargo test -p nexus-core --lib
cargo test -p nexus-host
```

### 3. The program

The released program is **`nexus-host`**: it serves the page on this computer only and, on Windows, opens it in its own WebView2 window (`nexus-host/src/win32_webview.rs`).

```bash
cd application/backend
cargo build --release -p nexus-host     # target/release/nexus-host(.exe)
```

Run it with the page you built: `NEXUS_WEB_DIR=../frontend/web-bundle target/release/nexus-host --port 4173`, or simply `./nexus run`.

### 4. The Windows installer

On Windows, after step 3, `makensis nexus_setup.nsi` in the folder `scripts` makes `NEXUS-Setup-<version>.exe` from the files in `pack/NEXUS-Portable`: the `windows` job of `.github/workflows/release.yml` shows what to put there. `scripts/ci/setup_windows.sh <Setup.exe> <NEXUS.exe>` tries it on this computer: the last version of the Releases page goes in, the new one over it while it is open, and away. It needs `gh`, and it takes away a NEXUS that is installed here.

### 5. All the tests

`./nexus test` runs every browser suite against the real engine (it needs Rust and Chrome); `./nexus test <name>` runs one. The list is in [ARENA.md](../ARENA.md), section 6.
