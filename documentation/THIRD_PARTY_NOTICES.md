# Third-Party Open-Source Notices

Up to date with 1.0.0.70. NEXUS is licensed under the **MIT License** (`LICENSE`) and incorporates the following open-source libraries and companion tools:

## Frontend Packages (`application/frontend/package.json`)
- **React & React DOM** (`19.x`) — MIT License, Meta Platforms, Inc.
- **Framer Motion** (`15.x`) — MIT License, Framer B.V.
- **Lucide React** (`1.x`) — ISC License, Lucide Contributors
- **Tailwind CSS** (`4.x`) — MIT License, Tailwind Labs, Inc.
- **PDF.js** (`pdfjs-dist` 6.x) — Apache-2.0 License, Mozilla Foundation
- **hash-wasm** (`4.x`, Dani Biró; Argon2id in the page that opens a locked file anywhere) — MIT License
- **noble-ciphers** (`2.x`, Paul Miller; XChaCha20-Poly1305 in the same page) — MIT License
- **Fabric.js** (`7.x`, NEXUS ImgWorkshop › Poster Studio) — MIT License
- **IMG.LY Background Removal** (`@imgly/background-removal` 1.7, `@imgly/background-removal-data`) — **AGPL-3.0** License, img.ly GmbH. NEXUS is a personal, non-commercial app; a public or commercial release would need IMG.LY's commercial licence or another model.
- **ONNX Runtime Web** (`onnxruntime-web` 1.21) — MIT License, Microsoft
- **Fonts of Poster Studio** (`@fontsource/*`, 35 families) — SIL Open Font License 1.1 (each family's own authors)
- **Three.js** (`0.187`) — MIT License
- **procedural-animals** (12 species, copied into `src/vendor/procedural-animals` from github.com/majidmanzarpour/threejs-procedural-animals, commit `c95ae49`) — MIT License, © 2026 Majid Manzarpour and contributors
- **hls.js** — Apache-2.0 License
- **Tauri JS API (`@tauri-apps/api`)** (`2.x`) — Apache-2.0 OR MIT License, Tauri Programme within The Commons Conservancy
- **Inter** (`@fontsource-variable/inter`) — SIL Open Font License 1.1, The Inter Project Authors
- **Vite (8, Rolldown) & TypeScript (7)** — MIT / Apache-2.0 Licenses

## Rust Crates (`application/backend/Cargo.toml`)
- **Tauri (`tauri`, `tauri-build`, `wry`, `tao`)** (`2.x`) — Apache-2.0 OR MIT License
- **Tokio & Axum (`tokio`, `axum`, `tower-http`)** — MIT License, Tokio Contributors
- **Reqwest (`reqwest`, `rustls`, `ring`)** — MIT OR Apache-2.0 License (`ring`: ISC-style)
- **Rusqlite & Bundled SQLite (`rusqlite`, `libsqlite3-sys`)** — MIT License (SQLite is Public Domain)
- **RustCrypto (`argon2`, `chacha20poly1305`, `sha2`, `zeroize`, `subtle`)** — MIT OR Apache-2.0 License
- **Randomness (`rand`)** — MIT OR Apache-2.0 License
- **QR Encoding & Decoding (`qrcode`, `rqrr`, `rxing`)** — MIT OR Apache-2.0 License (`rxing`, a port of ZXing: Apache-2.0)
- **Image, SVG & PDF Processing (`image`, `resvg`, `tiny-skia`, `printpdf`, `lopdf`, `oxipng`, `mozjpeg`)** — MIT / MPL-2.0 Licenses
- **Archive Processing (`zip`, `tar`, `flate2`, `sevenz-rust`)** — MIT / Apache-2.0 Licenses
- **HTML & XML Parsing (`scraper`, `quick-xml`)** — MIT / MPL-2.0 Licenses
- **System Telemetry (`sysinfo`, `winreg`)** — MIT License
- **Text diffs (`similar`)** — Apache-2.0 License, Armin Ronacher (diffs shown before a NEXUS Multibrain pull request is approved)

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

### OCR: tesseract.js and Tesseract data

PDF Studio › Searchable runs [tesseract.js](https://github.com/naptha/tesseract.js) 7 and
[tesseract.js-core](https://github.com/naptha/tesseract.js-core) 7 (Apache License 2.0), a
WebAssembly build of [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) (Apache
License 2.0), in the page. The Italian and English models are the integer `tessdata_best`
models (Apache License 2.0), packaged by `@tesseract.js-data/ita` and `@tesseract.js-data/eng`
1.0.0 (MIT). They are copied into `application/frontend/public/ocr/` by
`scripts/ocr-assets.mjs`, with their SHA-256 in `public/ocr/SHA256SUMS`, so OCR works
offline and nothing is downloaded at run time.

### Picture encoders: oxipng and mozjpeg

PNG files are optimised without loss by [oxipng](https://github.com/shssoichiro/oxipng)
(MIT). JPEG files are encoded by [mozjpeg](https://github.com/mozilla/mozjpeg) through the
[mozjpeg crate](https://github.com/kornelski/mozjpeg-rust) (IJG, BSD-3-Clause and zlib
licences), linked statically into the engine.

### Film data in NX COUNT

Titles, dates, posters and pictures of films come from [TMDB](https://www.themoviedb.org), through its official API and
with a key of the user's own. This product uses the TMDB API but is not endorsed or certified by TMDB. Nothing of TMDB
is in this repository; answers are kept on the user's computer for at most 150 days.

Time zones: [chrono-tz](https://github.com/chronotope/chrono-tz) (MIT / Apache-2.0) with the IANA time zone database
(public domain).

### Science reference data

`application/backend/nexus-core/data/science/` holds values with their source inside each
file: CODATA 2018 constants (NIST), CIAAW 2021 atomic weights, typical material properties
(CRC Handbook), the NASA Planetary Fact Sheet, the Mohs scale and the PREM Earth model,
the IANA port registry, HTTP status codes from RFC 9110 and RFC 6585, and the IEC 60062
resistor colour code. Facts and measured values are not copyrightable; the files are
NEXUS's own selection.
