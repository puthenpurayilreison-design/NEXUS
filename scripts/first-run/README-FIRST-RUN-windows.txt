================================================================================
 NEXUS @VERSION@ for Windows 11 and Windows 10 (x64)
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
  - Windows 11, or Windows 10 1809 or later (x64)
  - Microsoft Edge WebView2 Runtime (already in Windows 11 and recent Windows 10)

OPTIONAL FREE TOOLS
  - FFmpeg for video and audio, yt-dlp for video sites (NEXUS can install
    yt-dlp from the Media Downloader), Ollama (https://ollama.com) for the
    local AI. Everything else works on its own.
  - Put ffmpeg.exe and ffprobe.exe in the "bin" folder next to NEXUS.exe,
    or install them with: winget install Gyan.FFmpeg

PRIVATE VAULT
  - The Vault is encrypted on this computer with Argon2id (64 MiB, 3 passes,
    4 lanes) and XChaCha20-Poly1305.
  - Keep the recovery key you get when you create the Vault. Without your
    password or that key nobody can open it, not even us. No cloud copy.

PORTABLE
  - Open "Launch-NEXUS-Portable.bat" (or NEXUS.exe).
  - With "portable.marker" next to NEXUS.exe, everything is kept in the
    "NEXUS-Data" folder beside it: no registry, no services. Delete the folder
    to remove it.

Changes: https://github.com/puthenpurayilreison-design/NEXUS/blob/main/CHANGELOG.md
================================================================================
