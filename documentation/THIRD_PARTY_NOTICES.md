# Third-Party Open-Source Notices

NEXUS is licensed under the **MIT License** (`LICENSE`) and incorporates the following open-source libraries and companion tools:

## Frontend Packages (`application/frontend/package.json`)
- **React & React DOM** (`18.3.x`) — MIT License, Meta Platforms, Inc.
- **Framer Motion** (`11.x`) — MIT License, Framer B.V.
- **Lucide React** (`0.468.x`) — ISC License, Lucide Contributors
- **Tailwind CSS, PostCSS & Autoprefixer** — MIT License, Tailwind Labs, Inc.
- **Tauri JS API (`@tauri-apps/api`)** (`2.x`) — Apache-2.0 OR MIT License, Tauri Programme within The Commons Conservancy
- **Inter** (`@fontsource-variable/inter`) — SIL Open Font License 1.1, The Inter Project Authors
- **Vite & TypeScript** — MIT / Apache-2.0 Licenses

## Rust Crates (`application/backend/Cargo.toml`)
- **Tauri (`tauri`, `tauri-build`, `wry`, `tao`)** (`2.x`) — Apache-2.0 OR MIT License
- **Tokio & Axum (`tokio`, `axum`, `tower-http`)** — MIT License, Tokio Contributors
- **Reqwest (`reqwest`, `rustls`)** — MIT OR Apache-2.0 License
- **Rusqlite & Bundled SQLite (`rusqlite`, `libsqlite3-sys`)** — MIT License (SQLite is Public Domain)
- **RustCrypto (`argon2`, `chacha20poly1305`, `sha2`, `zeroize`, `subtle`)** — MIT OR Apache-2.0 License
- **Randomness (`rand`)** — MIT OR Apache-2.0 License
- **QR Encoding & Decoding (`qrcode`, `rqrr`, `rxing`)** — MIT OR Apache-2.0 License (`rxing`, a port of ZXing: Apache-2.0)
- **Image, SVG & PDF Processing (`image`, `resvg`, `tiny-skia`, `printpdf`)** — MIT / MPL-2.0 Licenses
- **Archive Processing (`zip`, `tar`, `flate2`, `sevenz-rust`)** — MIT / Apache-2.0 Licenses
- **HTML & XML Parsing (`scraper`, `quick-xml`)** — MIT / MPL-2.0 Licenses
- **System Telemetry (`sysinfo`, `winreg`)** — MIT License

## External Companion Binaries (Optional Runtime Tools)
- **FFmpeg / FFprobe** (`https://ffmpeg.org`) — Licensed under the **LGPL v2.1+ or GPL v2+/v3+** depending on enabled codec flags in the user-supplied or bundled build. Invoked strictly as an external out-of-process CLI executable (`std::process::Command` / `tokio::process::Command`) without static linking into NEXUS binaries.
- **yt-dlp** (`https://github.com/yt-dlp/yt-dlp`) — **Unlicense** (Public Domain). Optional user-supplied external CLI helper for public, non-DRM media format inspection.

### Humanizer — editorial skill

[blader/humanizer](https://github.com/blader/humanizer), 5.0.0, commit
`a7d8ee075f06e624024beac0d4485b179a5e16ab`. Copyright © 2025 Siqi Chen.
MIT; the original skill and full license are in `application/backend/nexus-core/data/humanizer/`.
The Italian editorial rules in `nexus.md` are separate NEXUS additions.

### SponsorBlock community data

YouTube chapter times are supplied by [SponsorBlock](https://sponsor.ajay.app/)
contributors under CC BY-NC-SA 4.0. The optional integration uses yt-dlp's
SponsorBlock postprocessor. No copy of the database is bundled. Commercial reuse
of the community dataset requires separate permission.

### gallery-dl

[gallery-dl](https://github.com/mikf/gallery-dl), Copyright Mike Fährmann and
contributors, GPL-2.0-only. Optional, separately installed executable; NEXUS
does not link its code. [Source and license for the pinned GitHub release](https://github.com/mikf/gallery-dl/tree/v1.31.10).
The installer verifies the official per-asset SHA-256 before replacing the binary.

### Local element reference

`data/science/elements.json` includes adapted element descriptors from
[Bowserinator/Periodic-Table-JSON](https://github.com/Bowserinator/Periodic-Table-JSON/tree/a4859536499c2cb7ddf2666d8273e4ec98084d0a)
and its contributors, under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
The adapted data file is distributed under the same license. Retained only the
118 named elements, omitted prose and images, left f-block groups unspecified.
Weights are conventional, not exact isotope masses: [CIAAW](https://ciaaw.org/atomic-weights.htm),
2021 table as transcribed in [periodictable](https://github.com/python-periodictable/periodictable/blob/c84e81fde0d34e2cf2092c95097787813ae06a9f/periodictable/mass.py).
No conventional weight is substituted for elements without one.
