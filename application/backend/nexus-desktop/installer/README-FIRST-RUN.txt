================================================================================
 NEXUS — Ultimate PC Toolbox v1.0.0 (Windows 11 / Windows 10 x64)
================================================================================

Thank you for installing NEXUS!

INCLUDED MODULES (ALL 11 INTEGRATED WORKSTATIONS)
  1. Home Command Center     — Radial telemetry gauges, live multi-series charts & launchpad
  2. NEXUS AI                — Local Ollama + Qwen 3.5 multimodal chat, thinking & code studio
  3. Media Downloader        — Permitted web/social media, playlists & FFmpeg audio extraction
  4. Download Manager        — Multi-connection HTTP Range queue, pause/resume & SHA-256
  5. Universal File Converter— Video, Audio, Image, Document & Archive conversion
  6. Universal Compressor    — Lossy/lossless PDF, Image, Video & ZIP batch compression
  7. PDF Studio              — Merge, split, compress, rasterize, watermark & metadata scrub
  8. QR Studio               — Custom QR generator, pre-export verifier & webcam scanner
  9. Private Vault           — Argon2id + XChaCha20-Poly1305 encrypted local vault
 10. PC Analyzer             — 10-category hardware intelligence, Performance Lab & PC DNA
 11. Settings Center         — Liquid Glass Dark/Light themes, accents & reduced motion

SYSTEM REQUIREMENTS
  • Windows 11 (21H2+) or Windows 10 (1809+ x64)
  • Microsoft Edge WebView2 Runtime (built into Windows 11 & modern Windows 10)
  • Optional Local AI Runtime:
      - Install Ollama (https://ollama.com) and pull a Qwen 3.5 model (e.g.
        `ollama pull qwen3.5:4b`) to unlock local offline AI in NEXUS AI.
  • Optional Media Binaries:
      - Place `ffmpeg.exe` and `ffprobe.exe` into the `bin\` subfolder next to
        `NEXUS.exe` (or on your Windows PATH) to enable Video/Audio/AVIF
        transcoding and audio track extraction.
      - Place `yt-dlp.exe` into `bin\` (or on PATH) to enable extended public
        stream format extraction on supported social video platforms.
      - Image (PNG/JPG/WEBP/BMP/TIFF/SVG), Document (PDF/DOCX/TXT/CSV), Archive
        (ZIP/TAR/7Z), PDF Studio, QR Studio, Private Vault, Download Manager,
        and PC Analyzer work 100% natively with zero external tools.

PRIVATE VAULT SECURITY NOTICE
  • NEXUS encrypts your Vault locally using Argon2id (64 MiB, t=3, p=4) and
    256-bit XChaCha20-Poly1305 authenticated encryption.
  • Store your one-time Emergency Recovery Key safely when initializing your
    Vault. Without either your Master Password or your Recovery Key, encrypted
    Vault data cannot be decrypted by anyone.

PORTABLE MODE
  • When `portable.marker` is present next to `NEXUS.exe`, all settings, SQLite
    databases, downloads, conversions, benchmarks, and encrypted backups are
    stored inside `.\NEXUS-Data\` next to the executable with zero Windows
    Registry modifications.
================================================================================
