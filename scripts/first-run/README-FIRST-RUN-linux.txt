================================================================================
 NEXUS @VERSION@ for Linux (x64)
================================================================================

Eighteen pages in one app. Free, no account, and your files stay on your PC.

PAGES
  HOME                Overview, Living Art scenes, clock, what is running
  NEXUS AI            Local chat with Ollama, or your own AI services (API key)
  PC ANALYZER         Hardware, performance, startup apps
  MEDIA DOWNLOADER    Video, playlists and audio from public pages
  NEXUS TRANSFERS     Send a file with a link that expires, with a QR code
  NEXUS IMGWORKSHOP   Remove backgrounds on this computer, design posters
  FILE CONVERTER      Video, audio, pictures, documents and archives
  COMPRESSOR          Lighter pictures, videos and PDFs, folders into a ZIP
  PDF STUDIO          Merge, split, watermark, searchable scans (offline OCR)
  NEXUS SECURITY      Hide private details in pictures and PDFs; lock files (.nxsafe)
  PRIVATE VAULT       Passwords and notes, encrypted with your password
  SYSTEM CLEANER      Find wasted space and move it to the Recycle Bin
  SETTINGS            4 themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark
  NEXUS LIVE          Your TV playlists
  TEMP MAIL           Throwaway email addresses
  TEMP NUMBER         Public numbers that receive SMS
  QR STUDIO           Create, check and read QR codes
  DOWNLOAD MANAGER    Files from any link, several connections, pause and resume

NEEDS
  - Linux x64 with glibc 2.39 or newer (Ubuntu 24.04 or later)
  - A web browser: run ./nexus-host and open the address it prints
    (http://127.0.0.1:...). It answers this computer only.

OPTIONAL FREE TOOLS
  - FFmpeg for video and audio, yt-dlp for video sites (NEXUS can install
    yt-dlp from the Media Downloader), Ollama (https://ollama.com) for the
    local AI. Everything else works on its own.
  - FFmpeg: sudo apt install ffmpeg

PRIVATE VAULT
  - The Vault is encrypted on this computer with Argon2id (64 MiB, 3 passes,
    4 lanes) and XChaCha20-Poly1305.
  - Keep the recovery key you get when you create the Vault. Without your
    password or that key nobody can open it, not even us. No cloud copy.

Changes: https://github.com/puthenpurayilreison-design/NEXUS/blob/main/CHANGELOG.md
================================================================================
