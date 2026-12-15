# NEXUS Build, Installation & User Guide

## Part 1 — Windows 11 / Windows 10 End-User Guide

### Option A: Standard Windows Installer (`NEXUS-Setup-v1.0.0-x64.exe`)
1. Locate `installers/windows/NEXUS-Setup-v1.0.0-x64.exe` and verify its SHA-256 hash against `installers/windows/SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\NEXUS-Setup-v1.0.0-x64.exe -Algorithm SHA256
   ```
2. Double-click `NEXUS-Setup-v1.0.0-x64.exe`.
   - Note: Because this build is not signed with a paid Microsoft Authenticode EV certificate, Windows SmartScreen may display *"Windows protected your PC"*. Click **More info → Run anyway** after verifying the SHA-256 checksum.
3. Follow the Modern UI setup wizard:
   - Installs per-user by default into `%LOCALAPPDATA%\Programs\NEXUS` (no Administrator prompt required).
   - Verifies Microsoft Edge **WebView2 Runtime** (built into Windows 11 and up-to-date Windows 10; automatically invokes Microsoft's Evergreen WebView2 bootstrapper if absent).
   - Creates Start Menu and Desktop shortcuts and registers clean uninstallation under **Windows Settings → Apps → Installed apps → NEXUS**.
4. **Uninstalling:** Open **Settings → Apps → Installed apps → NEXUS → Uninstall** (or run `%LOCALAPPDATA%\Programs\NEXUS\Uninstall.exe`). Your `%LOCALAPPDATA%\NEXUS` Vault database and downloaded files are preserved safely unless you manually delete them.

### Option B: Zero-Install Portable Edition (`installers/portable/`)
1. Extract `NEXUS-v1.0.0-Windows-x64-Portable.zip` (or copy the `NEXUS-Portable/` folder) to any folder or USB SSD.
2. Keep the `portable.marker` file next to `NEXUS.exe`.
3. Double-click `NEXUS.exe` (or `Launch-NEXUS-Portable.bat`).
4. All SQLite databases, settings, downloads, conversions, and encrypted Vault backups will be stored strictly inside `.\NEXUS-Data\` next to `NEXUS.exe`.

### Enabling Optional Companion Media Binaries (`FFmpeg` & `yt-dlp`)
- Image (`PNG, JPG, JPEG, WEBP, BMP, TIFF, SVG`), Document (`PDF, DOCX, TXT, CSV`), Archive (`ZIP, TAR, 7Z`), QR Studio, Private Vault, Download Manager, and PC Analyzer work **100% out-of-the-box with zero external dependencies**.
- For **Video/Audio/AVIF transcoding** and **FFmpeg audio extraction**, place `ffmpeg.exe` and `ffprobe.exe` inside the `bin\` folder next to `NEXUS.exe` (or install via `winget install Gyan.FFmpeg` so they are on your Windows `PATH`).
- For extended public stream format extraction on social video platforms, place `yt-dlp.exe` inside `bin\` (or install via `winget install yt-dlp.yt-dlp`).

---

## Part 2 — Developer Build Guide

### Prerequisites
- **Node.js** 20+ & `npm`
- **Rust** `1.88+` (`rustup update stable`)
- **Native Windows Build:** Visual Studio 2022 Build Tools (Desktop development with C++), WebView2 Runtime, NSIS 3.x
- **Linux Cross-Compile to Windows (`x86_64-pc-windows-msvc`):** `cargo-xwin`, LLVM/Clang (`clang-cl`, `lld-link`, `llvm-lib`, `llvm-rc`), `makensis` (NSIS 3.x)

### 1. Build the Production Frontend (`web-bundle`)
```bash
cd application/frontend
npm install
npm run build
```
This runs `tsc -b && vite build` and outputs static assets to `application/frontend/web-bundle/`.

### 2. Run Backend Unit & Integration Tests
```bash
cd application/backend
cargo test -p nexus-core
```

### 3. Build Native Windows Desktop `.exe`
- **On Windows (MSVC):**
  ```powershell
  cd application\backend
  cargo build --release -p nexus-desktop
  ```
- **Cross-Compiling from Linux via `cargo-xwin`:**
  ```bash
  rustup target add x86_64-pc-windows-msvc
  cd application/backend
  cargo xwin build --release --target x86_64-pc-windows-msvc -p nexus-desktop
  ```

### 4. Package Windows NSIS Installer (`NEXUS-Setup-v1.0.0-x64.exe`)
```bash
makensis \
  -DBIN_EXE="/path/to/x86_64-pc-windows-msvc/release/nexus-desktop.exe" \
  -DASSETS_DIR="application/assets" \
  -DLICENSE_FILE="LICENSES/LICENSE.txt" \
  -DFIRST_RUN_README="application/backend/nexus-desktop/installer/README-FIRST-RUN.txt" \
  -DOUT_EXE="installers/windows/NEXUS-Setup-v1.0.0-x64.exe" \
  application/backend/nexus-desktop/installer/nexus-installer.nsi
```

### 5. Run Full Automated Test Suite (Backend + Build + Playwright E2E)
```bash
./tests/run_all_tests.sh
```
