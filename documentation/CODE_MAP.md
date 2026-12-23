# NEXUS: map of the code

For any AI or person who opens this project for the first time. Sections 1–5 are written by hand; sections 6 and 7 are made from the code by `scripts/codemap.mjs` every time `./nexus check` runs, so the paths are always the ones that exist.

## 1. What NEXUS is, in one minute

A desktop toolbox for Windows (and Linux): media downloader, download manager, file converter, compressor, PDF studio, QR studio, encrypted password vault, system cleaner, PC analyzer, a local AI chat (Ollama), IPTV player, temporary mail and numbers. Everything runs on the user's computer.

It is two programs talking to each other:

```
 the page (React + TypeScript)                         the engine (Rust)
 application/frontend/src/                             application/backend/nexus-core/src/
   modules/MediaDownloader.tsx                           lib.rs  -> dispatch("media_download")
   nexusRpc('media_download', {...})  --- HTTP --->      media_jobs.rs, media_runner.rs ...
                                       /api/rpc          db.rs (SQLite), files on disk
                                           ^
                     application/backend/nexus-host/src/main.rs
                     serves the page on 127.0.0.1 and opens it in a WebView2 window
                     (win32_webview.rs). This is the NEXUS.exe that is released.
```

- The page never touches files or the network by itself: it asks the engine with `nexusRpc('command', args)`.
- The built page is committed in `application/frontend/web-bundle/` and embedded in the exe. Never edit it by hand: `./nexus check` rebuilds it.
- User data: `%LOCALAPPDATA%\NEXUS\` (installed) or `data\` beside the exe (portable). `NEXUS_DATA_DIR` changes it for tests.
- Version number: `application/backend/Cargo.toml` and `application/frontend/package.json`; `./nexus bump 1.0.0.X` changes every place at once.

## 2. Read in this order

| Time you have | Read |
|---|---|
| 5 minutes | this section 1, then `AGENTS.md` |
| 30 minutes | `ARENA.md` (Italian): commands, which file for which change, the look, tests, rules |
| to change a page | the row of that page in `ARENA.md` section 4, then the files in section 6 below with the same name |
| to change the engine | section 7 below: find the command the page uses, then `"command" =>` in `nexus-core/src/lib.rs` |
| to understand a decision | the comment at the top of the file, then `CHANGELOG.md` for that version. Not `archive/` |

Do not read `archive/`, `installers/`, `application/frontend/web-bundle/`, `node_modules/`, `target/`: they are big and say nothing about how the code works now.

## 3. One action from the click to the disk

| Action | Path |
|---|---|
| Run NEXUS Multibrain | `Agents.tsx` → `agents_run_start` (`auto: true`) → `agents/multibrain.rs` (team) → `agents/run.rs` (plan → steps in parallel → NEXUS checks → reviewers → answer) → draft PR only on `agents_action_approve` → `agents/github.rs` |
| Chat with an API model | `AiAssistant.tsx` model `api:<service>:<model>` → `ai_chat_stream` → `ai.rs` `stream_openai_compatible` (key from `agents/mod.rs` `chat_target`) |
| Send with Transfers | Completed download → `offerTransfer` → `Transfers.tsx` → `transfers_send` → staging or known output → `transfers/jobs.rs` (history) → `transfers.rs` (streaming) |
| Ask a science question | `AiAssistant.tsx` → `ai.rs` `run_parallel_tools` → `science::run_all` (exact tool + `data/science/*.json`) → `omnibrain_policy.rs` adds the expert rules → the model answers → `science/review.rs` rereads it → `omnibrain_verifier.rs` checks the numbers |
| Make a PDF searchable | `modules/pdf/SearchTab.tsx` → pdf.js draws each page → `utils/ocr.ts` (Tesseract in the page, `public/ocr/`) → `pdf_ocr_layer` → `ocr_layer.rs` puts invisible text under the pages |
| Download a video | `modules/MediaDownloader.tsx` (link, platform, options) → `media_inspect` → `media.rs` reads the page with yt-dlp and remembers it for 10 minutes → `media_download` → `media_jobs.rs` (queue) → `media_runner.rs` (runs yt-dlp and FFmpeg; `media_engine.rs` installs and updates them) → progress comes back through `state/activity.ts` → `island/sources.ts` shows it in the Dynamic Island |
| Download a file | `modules/DownloadManager.tsx` → `downloads_enqueue` → `downloader.rs` → `many.rs` when the server accepts several connections → `.part` file, then the final name and its SHA-256 |
| Convert or compress | `modules/FileConverter.tsx` / `UniversalCompressor.tsx` + `modules/files/` → `converter_batch_enqueue` / `compressor_batch_enqueue` → `converter.rs`, `compressor.rs`, `pictures.rs`, `documents.rs`, `archives.rs`; video through `ffmpeg.rs` (graphics card first, processor if it refuses) |
| Ask NEXUS AI | `modules/AiAssistant.tsx` → `api/aiService.ts` → POST `/api/ai/chat/stream` (`nexus-host/src/main.rs`) → `ai.rs` talks to Ollama; `omnibrain_router.rs` decides which exact tools to run, `omnibrain_tools.rs` runs them, `omnibrain_policy.rs` limits the thinking, `omnibrain_verifier.rs` checks the answer against the tools |
| Save a password | `modules/vault/Editor.tsx` → `vault_upsert_item` → `vault.rs` (Argon2id key, XChaCha20-Poly1305 per entry) → `db.rs`. Nothing readable is stored |
| Clean the disk | `modules/SystemCleaner.tsx` → `cleaner_scan` → `cleaner_execute_trash` → `cleaner.rs`, safe files for good, your own to the Recycle Bin with undo |
| Use from the iPhone | Settings › Phone (`modules/settings/PhonePanel.tsx`) switches `phone_access` on → `watch_phone_door` in `nexus-host/src/main.rs` opens a second door on the Wi-Fi (port 4777) → the QR holds `/pair?code=…` → `phone.rs` gives the phone a key in a cookie → `phone_guard_layer` lets in only those keys. The page knows it is on a phone from `utils/phone.ts`; its look is `styles/phone.css` |
| A message at the top | anything → `island.alert({ kind, title })` from `island/index.ts` → `engine.ts` (queue, priority) → `IslandView.tsx` |

## 4. Rules the code depends on

1. The page asks, the engine does. No file or network access from the page.
2. Never invent numbers: percentages, speeds, qualities and formats shown are the ones the engine measured or the source offers.
3. Motion follows only the NEXUS setting: `isMotionDisabled()` in TypeScript, `html[data-user-motion-off='true']` in CSS. Nothing moves forever at rest (test `quiet`).
4. Gold theme: no blur anywhere. Glass effects only for `[data-nexus-theme='glassmorphism']`. Every page must look right in all four themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark. With Tailwind 4 our style sheets sit in the same `utilities` layer as the Tailwind classes (`nexusLayer` in `vite.config.ts`), so the more precise rule wins.
5. Use the ready pieces for the look (`ARENA.md` section 5): `Win`, `GlassButton`, `GlassModal`, `SegmentedGlassBar`, `ActionMenu`, `.nx-tile`, `island`. Colours from the CSS variables, not written by hand.
6. Deleted files go to the Recycle Bin; only what the engine itself found safe (GREEN in `cleaner.rs`) is deleted for good, never as a fallback.
7. NEXUS answers this computer only, unless the owner switches on Settings › Phone; then only paired phones get in (`phone.rs`). Never open it to the network any other way.
8. No DRM, paywalls or private content. No secrets in the repository: it is public.
9. New text of the app in plain, short English.

## 5. How to check a change

| Command | What it does | Needs |
|---|---|---|
| `./nexus check` | types, build of the page, this map | Node |
| `./nexus demo` | the app with made-up data on port 4173 | Node |
| `./nexus test <name>` | one browser test against the real engine (names in `ARENA.md` section 6) | Rust and Chrome |
| `cd application/backend && cargo test -p nexus-core --lib` | the engine tests (about 330) | Rust |
| `./nexus ship "msg"` then `./nexus wait` | GitHub compiles, tests, takes pictures and sends the result back | git |
| `./nexus release "msg"` then `./nexus wait` | the exe, the installers and the Releases page | git |

`./nexus find <word>` searches the guide and the code at once.

## 6. Every file

Written by `scripts/codemap.mjs` from the code itself: the sentence is the first comment of the file. Lines are a hint of how long it is to read.

### Page: start, shell, routing

`application/frontend/src/`

| File | Lines | What it is |
|---|---:|---|
| `App.tsx` | 1862 | The shell of the app: sidebar, top bar, Dynamic Island, the page that is open, search (Ctrl+K) and messages. |
| `index.css` | 57 | Base of the styles: Tailwind, the theme variables and the shared surfaces. |
| `main.tsx` | 49 | Start of the page: reads the theme before the first paint and mounts App. |
| `navItems.ts` | 43 | The pages of NEXUS as they ship: the sidebar, search and the phone bar read this list. |
| `platform.ts` | 67 | NEX-6 — Platform auto-recognition (site / iOS / PC). |

### Page: talking to the engine

`application/frontend/src/api/`

| File | Lines | What it is |
|---|---:|---|
| `aiService.ts` | 1211 | NEXUS AI on the page side: conversations, models, the answer that arrives word by word from /api/ai/chat/stream. |
| `client.ts` | 447 | nexusRpc(): how the page asks the engine, over /api/rpc. |

### Page: the tools (one file per page, parts in a folder of the same name)

`application/frontend/src/modules/`

| File | Lines | What it is |
|---|---:|---|
| `AiAssistant.tsx` | 797 | NEXUS AI page: list of conversations, the chat, the box to write in, and the settings of the AI. |
| `analyzer/Board.tsx` | 188 | Drives that belong to the computer, the fullest first only where there are too many. |
| `analyzer/CoreHeat.tsx` | 103 | Every core over the last two minutes: one line for each, darker where it had more to do. |
| `analyzer/coreLog.ts` | 17 | The last two minutes of every core, kept while the app is open. |
| `analyzer/Details.tsx` | 180 | PC Analyzer, Details: everything the system says about each part. |
| `analyzer/Dial.tsx` | 23 | One share of a whole as a ring, with its number inside. |
| `analyzer/gpuTest.ts` | 112 | How many pixels the graphics card works out in a second. |
| `analyzer/Health.tsx` | 111 | PC Analyzer, Health: checks of the computer with what to do about each. |
| `analyzer/Live.tsx` | 88 | PC Analyzer, Live: the computer as a map that moves with its readings (liveMap.ts), and the programs in words beside it. |
| `analyzer/liveMap.ts` | 363 | The computer as a living map, drawn on one canvas. |
| `analyzer/MemoryMap.tsx` | 101 | Squarified treemap: tiles as close to squares as their sizes allow. |
| `analyzer/Overview.tsx` | 293 | PC Analyzer, Overview: the computer drawn, the loads and the programs behind them. |
| `analyzer/Speed.tsx` | 203 | The value as a bar from zero, with a mark for every other run. |
| `analyzer/Startup.tsx` | 135 | PC Analyzer, Startup: the programs that start with the computer, switch them off or on. |
| `cleaner/BinTab.tsx` | 119 | What was removed, what still lies in the bin, and the way back. |
| `cleaner/CleanTab.tsx` | 347 | One kind of file: a tick for all, and the single files behind the arrow. |
| `cleaner/kinds.ts` | 71 | Files that share their data on the disk count once. |
| `cleaner/Ring.tsx` | 97 | Dust drawn into the middle for as long as files are really being taken away. |
| `cleaner/TwinsTab.tsx` | 105 | The same file in several places. |
| `cleaner/useCleaner.ts` | 143 | Takes what was moved out of a list, so the page needs no new scan. |
| `cleaner/XrayTab.tsx` | 263 | Fills a rectangle with pieces as square as they can be, the largest first. |
| `count/Clock.tsx` | 54 | NX COUNT: the digits. |
| `count/Editor.tsx` | 268 | NX COUNT: makes a countdown or changes one. |
| `count/FilmPicker.tsx` | 193 | NX COUNT: finds a film on TMDB. |
| `count/icons.ts` | 6 | NX COUNT: the sign of each kind. |
| `count/Immersive.tsx` | 161 | NX COUNT: one countdown over the whole window, with everything that belongs to it. |
| `count/model.ts` | 208 | NX COUNT: what a countdown is, how far away it is, and the one clock all of them share. |
| `count/party.ts` | 52 | NX COUNT: a few seconds of confetti when the moment comes. |
| `count/quick.ts` | 71 | NX COUNT: a countdown out of one line: "Lisbon 14 Jan 7:40", "esame tra 5 giorni", "Sofia's birthday 21/6". |
| `count/reminders.ts` | 133 | NX COUNT: tells the reminders. |
| `count/Scene.tsx` | 221 | NX COUNT: the picture behind each countdown, one for every kind. |
| `count/school.ts` | 34 | NX COUNT, School: the dates of the year to choose from, and how many days of lessons are left. |
| `count/tilt.ts` | 41 | NX COUNT: the drawing of a card follows the pointer a little, near things more than far ones. |
| `DownloadManager.tsx` | 601 | Download Manager page: new download, the list with pause, resume and stop, fingerprints, the browser button. |
| `FileConverter.tsx` | 354 | File Converter page: choose files, choose what each becomes, convert. |
| `files/bench.ts` | 245 | A file as it comes from a drop or a dialog, with its place in the folder. |
| `files/CompareView.tsx` | 109 | The original and the smaller picture in one frame. |
| `files/DropCard.tsx` | 95 | The empty bench: what goes in, and the buttons for who does not drag. |
| `files/FileNav.tsx` | 27 | The three file tools are one step apart from each other. |
| `files/FileThumb.tsx` | 33 | A small picture of a file: the picture itself, or a sheet with its format. |
| `files/FormatPicker.tsx` | 143 | The button that says what a file becomes, and the sheet it opens. |
| `files/formats.ts` | 103 | What a format is good for, in a few words. |
| `files/HeldRow.tsx` | 53 | A chosen file before the work starts. |
| `files/JobList.tsx` | 248 | `as`: the sign and the title it has in the island, for what is not just "done". |
| `files/MorphLive.tsx` | 75 | File Converter at work: what the file was runs out as what it becomes fills up, as far as the engine really is. |
| `files/PressLive.tsx` | 71 | how long the finished file stays between the plates |
| `files/Scenes.tsx` | 158 | A step every `ms`, as long as somebody can see it. |
| `home/ActivityPanel.tsx` | 104 | Everything that is running, from every page, with a way to stop it. |
| `home/grid.ts` | 93 | The grid of Home: where everything lies, what makes room, and nothing on top of anything else. |
| `home/IntakeBar.tsx` | 205 | The shortest way into NEXUS: a link or some files, and it offers what it can do with them. |
| `home/Launchpad.tsx` | 129 | All pages as a dock. |
| `home/model.ts` | 191 | The sentence at the top of Home. |
| `home/NexusCore.tsx` | 165 | The art is the heaviest thing on Home and the last to be seen: it comes in after the page is on the screen. |
| `home/PerformancePanel.tsx` | 313 | Tiles, chart and detail of one resource. |
| `home/RecentShelf.tsx` | 132 | The last finished files, with a picture where there is one. |
| `home/VaultPanel.tsx` | 64 | Is the vault open, and for how long still. |
| `home/widgetKinds.tsx` | 147 | The three widgets of NX COUNT for Home, each in the sizes it can have. |
| `home/Widgets.tsx` | 457 | Home, arranged as on an iPhone. |
| `HomeDashboard.tsx` | 185 | Home: how this computer is doing, what NEXUS is working on, and the shortest way into every tool. |
| `HumanizeDialog.tsx` | 225 | A private editing sheet. |
| `imgworkshop/BgRemover.tsx` | 248 | NEXUS ImgWorkshop › Remove background: drop a picture, the background goes on this computer, a slider shows before and after, then save, copy or send it to Poster Studio. |
| `imgworkshop/cutout.ts` | 46 | Background removal on this computer: IMG.LY's model (isnet_quint8) and ONNX Runtime Web (WebGPU or CPU), both shipped inside NEXUS under /imgly/ (scripts/imgly-assets.mjs), run in a Web Worker so the window never freezes. |
| `imgworkshop/cutout.worker.ts` | 93 | <reference lib="webworker" /> |
| `imgworkshop/fonts.css` | 547 | Fonts of Poster Studio: latin and latin-ext only, bundled (no Google, no internet). |
| `imgworkshop/fonts.ts` | 56 | The fonts of Poster Studio, all inside the app (fonts.css). |
| `imgworkshop/fx.ts` | 194 | Text that stays editable while it glows, stands out in 3D or shines like chrome: a Fabric Textbox that draws its effect under itself. |
| `imgworkshop/PosterStudio.tsx` | 663 | NEXUS ImgWorkshop › Poster Studio: a canvas like Canva's, in the look of a Mac app. |
| `ImgWorkshop.tsx` | 48 | NEXUS ImgWorkshop: take the background off a picture, then design a poster with it. |
| `media/actions.tsx` | 67 | Everything that can be done with one entry, in the order of use. |
| `media/BatchPanel.tsx` | 278 | Media Downloader, Several links: many links pasted at once, each read and saved. |
| `media/Cover.tsx` | 84 | A picture that never leaves a broken frame. |
| `media/CoverBuild.tsx` | 81 | The cover while its file arrives: under frosted glass, that draws back as far as the download really is. |
| `media/EngineDialog.tsx` | 128 | The programs behind the downloader: what they are for and how old they are. |
| `media/GetButton.tsx` | 166 | One answer for one or many files asked for together. |
| `media/Library.tsx` | 225 | The last things saved, in one row, under an empty link field. |
| `media/LinkStage.tsx` | 342 | Media Downloader: the link field, Paste, and the stage that recognises the platform. |
| `media/mediaStore.ts` | 181 | What the Media Downloader knows. |
| `media/model.ts` | 267 | Media Downloader helpers: names of formats and qualities, the last choice, and errors of sites in plain words. |
| `media/PlaylistPicker.tsx` | 132 | Every item of a playlist, or every picture of a page. |
| `media/QueuePanel.tsx` | 211 | The ring of a download in the colour of where it comes from. |
| `media/ResultCard.tsx` | 437 | Media Downloader: what was found at a link, with the choice of format and quality. |
| `media/SponsorOptions.tsx` | 98 | One saved YouTube chapter preference shared by the media card and Settings. |
| `media/StageScene.tsx` | 126 | Media Downloader: the shelf behind the link. |
| `media/stageThemes.ts` | 97 | Media Downloader: what the link stage says and wears for each platform. |
| `MediaDownloader.tsx` | 391 | Media Downloader page: the link, the world of its platform, the options, the queue and the library. |
| `mediaProviderTheme.ts` | 118 | Part E — Brand-aware provider design tokens for the Media Downloader. |
| `MyAis.tsx` | 168 | My AIs: your own AI services with their API key. |
| `NexusLive.tsx` | 1620 | NEXUS LIVE — Part B (frontend). |
| `NxCount.tsx` | 383 | NX COUNT page: the next moment large, then all the others. |
| `PcAnalyzer.tsx` | 152 | PC Analyzer page: overview, details, startup programs, health and speed test. |
| `pdf/doc.ts` | 68 | The pages of one file as small pictures, drawn one after the other on demand. |
| `pdf/ExportTab.tsx` | 266 | PDF Studio, To pictures: chosen pages become PNG, JPG or WEBP at the chosen sharpness. |
| `pdf/mark.ts` | 44 | Where a watermark goes. |
| `pdf/MarkTab.tsx` | 397 | PDF Studio, Watermark: text on the pages, exactly as shown, and removal of hidden details. |
| `pdf/PageGrid.tsx` | 153 | A page as a small sheet of paper. |
| `pdf/PagesTab.tsx` | 286 | PDF Studio, Join and cut: several PDFs into one, or one cut into parts, page by page. |
| `pdf/PicturesTab.tsx` | 304 | Where the picture lands on its page, by the same rule the engine uses. |
| `pdf/ResultBar.tsx` | 53 | What has just been made, with the one thing people do next. |
| `pdf/SearchTab.tsx` | 330 | PDF Studio, Searchable: scanned pages and photos of pages get their text read (OCR, in this page, offline) and put under the page, so the PDF can be searched and copied. |
| `pdf/SmallerTab.tsx` | 219 | PDF Studio, Make smaller: a lighter PDF at the chosen strength. |
| `pdf/StackScene.tsx` | 41 | Four pages that change places: what this tab is for. |
| `pdf/StampScene.tsx` | 36 | A sheet that gets its stamp. |
| `pdf/types.ts` | 17 | What every tab of PDF Studio gets. |
| `PdfStudio.tsx` | 183 | PDF Studio page: the tabs (join and cut, from pictures, smaller, to pictures, watermark, searchable). |
| `PrivateVault.tsx` | 406 | Private Vault page: the closed gate, then the passwords (groups, list, detail) or the DOCUMENTS. |
| `qr/Morph.tsx` | 89 | QR Studio: the code on screen, changing square by square while you write. |
| `qr/read.ts` | 106 | What a scanned code says, in lines a person can read. |
| `qr/shape.ts` | 49 | The same outlines the engine draws, for the small pictures of the looks. |
| `QrStudio.tsx` | 855 | QR Studio page: make a code (kind, fields, look), read codes from pictures or the camera, and the saved list. |
| `security/LockTab.tsx` | 282 | NEXUS Security › Lock: a file, many files or a folder sealed with a password (and, if you want, a key file) into one .nxsafe file; a .nxsafe dropped here opens again. |
| `security/Redact.tsx` | 654 | NEXUS Security › Hide: blur, pixelate or cover what is private in pictures and PDFs, add arrows and notes, then copy or save. |
| `Security.tsx` | 43 | NEXUS Security: hide what is private in pictures and PDFs, and lock files and folders with a password. |
| `settings/PhonePanel.tsx` | 105 | Settings, Phone: switch on the door for phones, show the QR to pair one, list and remove phones. |
| `settings/PixelAccount.tsx` | 78 | Pixeldrain credentials belong in the host's sealed account vault. |
| `settings/SidebarEditor.tsx` | 139 | Settings › Sidebar: drag pages into the order you like, rename them and their subtitles, move them to another section, rename and reorder the sections. |
| `settings/TmdbAccount.tsx` | 22 | The TMDB key, also here: this is where people look for accounts. |
| `SettingsCenter.tsx` | 405 | Settings page: appearance, living art, downloads, conversions, vault and privacy, and the rest. |
| `SystemCleaner.tsx` | 246 | System Cleaner page: clean, duplicates, X-ray of the disk, and what was moved to the bin. |
| `TempMail.tsx` | 1401 | Temp Mail page: disposable addresses, their mail, codes found in it, and the services behind them. |
| `TempNumber.tsx` | 764 | Temp Number page: public numbers that receive SMS, the messages, and the sources they come from. |
| `Transfers.tsx` | 415 | Send a picked file or a completed download, then share its expiring link. |
| `UniversalCompressor.tsx` | 353 | Compressor page: pictures, videos and PDFs made smaller, folders packed. |
| `vault/Detail.tsx` | 161 | Digits and signs in their own colour, so O and 0 cannot be mixed up. |
| `vault/Dial.tsx` | 73 | The lock of the vault. |
| `vault/docs.ts` | 206 | Private Vault › DOCUMENTS: what a document is, when it expires, and its pictures, which live only in memory. |
| `vault/DocumentEditor.tsx` | 184 | Private Vault › DOCUMENTS: writes a new document or changes one. |
| `vault/Documents.tsx` | 398 | Private Vault › DOCUMENTS: all documents as cards with their front, by person and by kind; opens one, exports, deletes. |
| `vault/DocumentView.tsx` | 400 | Private Vault › DOCUMENTS: one document. |
| `vault/Doors.tsx` | 36 | The door of the vault. |
| `vault/Editor.tsx` | 247 | Makes a new entry or changes one. |
| `vault/Gate.tsx` | 158 | The vault while it is closed: make one, open it, or get back in. |
| `vault/kindIcons.ts` | 6 | Private Vault › DOCUMENTS: the drawing of each kind. |
| `vault/model.ts` | 151 | What is written on the entry, without the parts nobody types. |
| `vault/Sheets.tsx` | 293 | The key for the day the password is forgotten. |

### Page: shared pieces

`application/frontend/src/components/`

| File | Lines | What it is |
|---|---:|---|
| `AboutModal.tsx` | 120 | The credits: a film in four parts through space, with its controls. |
| `ActionMenu.tsx` | 169 | The "more" button of a row. |
| `ActivityRing.tsx` | 34 | A ring like the Activity rings on a Mac or an Apple Watch, made for NEXUS: a soft track, a gradient arc with round ends that fills on a spring, and the end of the arc a little brighter so the direction reads at a glance. |
| `AiMarkdown.tsx` | 1219 | The answers of NEXUS AI as text: headings, lists, tables, code with copy and save. |
| `AiOrb.tsx` | 35 | Ribbons of light that turn slowly around the sphere, and faster while it thinks. |
| `AiWidgets.tsx` | 368 | Pictures inside NEXUS AI answers. |
| `CoreGraph.tsx` | 171 | Every core as its own little history, like the CPU History window of Activity Monitor: one cell per core, the last `span` milliseconds as thin bars that rise from the bottom, the newest on the right,  |
| `CountryFlag.tsx` | 91 | Bundled country-flag assets (user-provided, ). |
| `CreditsFace.tsx` | 92 | The icons of the credits answer the hand: they grow when it comes near, like a Dock, lean towards it, give way when pressed and turn over when let go. |
| `creditsFilm.ts` | 117 | The clock of the credits. |
| `CreditsShow.tsx` | 89 | The words of the credits, over the flight through space (tool3d/cosmos.ts). |
| `DropAnywhere.tsx` | 112 | Files or a link let go on a page that has no use for them. |
| `GlassLights.tsx` | 28 | The soft lights behind the glass theme. |
| `GlassUI.tsx` | 2150 | The shared pieces: GlassButton, GlassModal, ConfirmDialog, SegmentedGlassBar, page transitions and the error guard. |
| `LiveChart.tsx` | 605 | Live chart of one or more measurements over time. |
| `MediaTransport.tsx` | 327 | MediaTransport — custom video/audio playback controls wired to the real HTMLMediaElement state (no simulated playback, no fake buffering). |
| `Moment.tsx` | 139 | The moment when something ends: a small stage at the bottom of the window plays what was done, its ring closes, a spark, a check, and it flies up into the island. |
| `MomentScenes.tsx` | 94 | The small scenes of Moment.tsx, one for each kind of work. |
| `motionKit.tsx` | 215 | Small shared helpers for motion: sizes that follow content, visibility, springs. |
| `NextSteps.tsx` | 38 | What to do next with a finished file: a few buttons under the newest one, and the same in every "more" menu. |
| `NexusSlider.tsx` | 381 | NexusSlider () — the shared continuous-slider architecture. |
| `NotificationPanel.tsx` | 90 | Comes in from the side of the bell and leaves the page usable behind it. |
| `PageHead.tsx` | 30 | The name of a tool, the same in the sidebar and on its page: also when you gave it a name of your own in Settings › Sidebar. |
| `PdfPages.tsx` | 94 | One page, drawn when it comes near the visible part of the list. |
| `QuickLook.tsx` | 106 | Look at a finished file without leaving the page. |
| `Rows.tsx` | 125 | Rows in one rounded box, with a title above and a remark below. |
| `sea.tsx` | 61 | The sea details (utils/sea.ts): compass, water, boat and flag, for every tool. |
| `ShaderView.tsx` | 69 | One small fragment shader on a canvas: a light that lives. |
| `Shortcuts.tsx` | 48 | Every key that does something, on one sheet: the ones that work everywhere, then those of the tools that have their own. |
| `Showcase.tsx` | 91 | What a tool can do, shown instead of told: one small scene for each thing. |
| `showcaseScenes.tsx` | 278 | The small scenes of Showcase. |
| `showcaseTools.tsx` | 364 | The scenes of the tools that had none: NEXUS Security, ImgWorkshop, Transfers, the Download Manager, Temp Mail, Temp Number and NEXUS LIVE. |
| `SidebarNav.tsx` | 151 | The pages of the app. |
| `Spotlight.tsx` | 260 | Ctrl+K. Everything is reachable without the mouse: arrows move, Enter opens. |
| `Tips.tsx` | 91 | One small label for every element with a `title`. |
| `Waveform.tsx` | 51 | The sound itself, drawn: loud and quiet as they are in the file. |
| `Win.tsx` | 18 | A page that is one window, like Mail or Passwords on a Mac: a bar with the controls, then the panes. |
| `WindowLights.tsx` | 42 | True in the NEXUS window of Windows, where the buttons can move the window. |

### Page: Dynamic Island

`application/frontend/src/island/`

| File | Lines | What it is |
|---|---:|---|
| `engine.ts` | 333 | The engine of the island: what is shown, for how long, and what waits. |
| `Face.tsx` | 159 | A picture only once it is complete; until then, or if it never comes, the icon. |
| `index.ts` | 8 | The one island of the app. |
| `IslandView.tsx` | 289 | The island. The engine says what to show; here the springs take the black body from one size to the next. |
| `kinds.ts` | 62 | How each kind of message looks and how much it matters. |
| `Shape.tsx` | 34 | The black body. |
| `sources.ts` | 92 | What NEXUS itself tells the island: work that goes on, its end, the AI, the clipboard. |
| `spring.ts` | 79 | Springs as iOS describes them: `response` is how long one swing takes, `damping` 1 stops without going past, less goes past and comes back. |
| `TestBar.tsx` | 77 | Made-up messages, to see the island at work. |

### Page: state shared by several pages

`application/frontend/src/state/`

| File | Lines | What it is |
|---|---:|---|
| `activity.ts` | 177 | One thing NEXUS is working on, whatever module started it. |
| `activityLook.ts` | 17 | Second line of a row: what is happening, how fast, how long still. |
| `graphics.ts` | 71 | Which graphics card the app talks about. |

### Page: themes

`application/frontend/src/theme/`

| File | Lines | What it is |
|---|---:|---|
| `themeRegistry.ts` | 1653 | The four themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark: every colour and surface as CSS variables. |

### Page: styles

`application/frontend/src/styles/`

| File | Lines | What it is |
|---|---:|---|
| `access.css` | 31 | What the system asks for on top of the theme (Apple: Reduce Transparency, Increase Contrast), and the marks of the browser in the colours of the theme. |
| `ai.css` | 230 | NEXUS AI: one window, from the bar above to the bottom edge. |
| `analyzer.css` | 288 | the drawing of the computer |
| `classic.css` | 56 | Apple Classic: the look of a Mac app. |
| `cleaner.css` | 190 | System Cleaner |
| `count.css` | 318 | NX COUNT (modules/NxCount.tsx). |
| `credits.css` | 150 | The credits: a dark room in every theme, space behind (tool3d/cosmos.ts) and the words in front. |
| `documents.css` | 159 | Private Vault › DOCUMENTS (modules/vault/Documents.tsx). |
| `files.css` | 208 | Converter and Compressor: one bench for both |
| `font.css` | 18 | Inter (SIL Open Font License), inside the app: the same letters on every computer. |
| `glass.css` | 102 | Glassmorphism. |
| `home-widgets.css` | 122 | Widgets in Home (modules/home/Widgets.tsx): small is one square, medium two, large four. |
| `home.css` | 298 | Home. Every size below follows the width of the page itself, not of the window: with the sidebar open and closed the same window is two layouts. |
| `humanizer.css` | 49 | Humanizer uses the current theme; a change is identified by markup as well as colour. |
| `imgworkshop.css` | 148 | NEXUS ImgWorkshop (modules/ImgWorkshop.tsx): a before/after viewer like Photos, and a poster editor laid out like Keynote: tools on top, canvas in the middle, inspector right. |
| `island.css` | 96 | The island. The parts of its body are moved and scaled by IslandView.tsx; nothing here may animate a width, a height or a place in the page. |
| `materials.css` | 168 | The materials every page shares (glass that bends, corners like Apple's, digits that roll) and one drawing for each tool. |
| `media-stage.css` | 88 | Media Downloader: the stage with the link, the shelf of cards, and the cover while its file arrives. |
| `media.css` | 414 | Media Downloader. |
| `micro.css` | 199 | Small answers of the interface, the same on every page and in every theme. |
| `moment.css` | 115 | the moment when something ends (components/Moment.tsx) |
| `pages.css` | 457 | Rows in a box: Settings, Temp Mail, Temp Number, NEXUS LIVE, NEXUS AI |
| `pdf.css` | 158 | PDF Studio: pages on the left, one column of choices on the right |
| `phone.css` | 46 | NEXUS on a phone: touch screens under 1024px, and above all the iPhone in Safari or from its Home Screen (`utils/phone.ts`, `platform.ts`). |
| `player.css` | 63 | The player (components/MediaTransport.tsx): glass over a film, the cover as the page for music. |
| `root.css` | 2037 | The theme variables and the shared surfaces (they were the second part of index.css). |
| `sea.css` | 54 | the sea details (components/sea.tsx) |
| `security.css` | 130 | NEXUS Security (modules/Security.tsx): Hide, an editor like Preview's markup bar, and Lock, a sheet like the password fields of macOS. |
| `shared.css` | 158 | shared parts: live chart, rings, activity pill, search, dialogs |
| `shell.css` | 236 | The frame: the bar on the left, the bar above, the colour of each page. |
| `showcase.css` | 175 | Small scenes that show what a tool can do (components/Showcase.tsx). |
| `sidebar-editor.css` | 25 | Settings › Sidebar: rows like the list editors of iOS |
| `tokens.css` | 43 | The measures of NEXUS. |
| `tool3d.css` | 21 | The 3D pictures of the tools (tool3d/). |
| `tools.css` | 145 | Kinds, the form, the code: three panes of one window. |
| `transfers.css` | 79 | Transfers window: a quiet send form, followed by real transfer receipts. |
| `vault.css` | 200 | Private Vault |
| `widgets.css` | 76 | Pictures inside NEXUS AI answers (components/AiWidgets.tsx). |

### Page: texts and data

`application/frontend/src/content/`

| File | Lines | What it is |
|---|---:|---|
| `credits.ts` | 87 | CREDITS: everything you can read or see there is in this file. |

### Page: types of what the engine sends

`application/frontend/src/types/`

| File | Lines | What it is |
|---|---:|---|
| `nexus.ts` | 1647 | Types of everything the engine sends to the page. |
| `sidebar.ts` | 68 | Your own sidebar: the order of the pages, their names and subtitles, the sections and their titles. |

### Page: small helpers

`application/frontend/src/utils/`

| File | Lines | What it is |
|---|---:|---|
| `ask.ts` | 113 | What a line written in the search can mean, before anything is looked up: a sum, a measure in another unit, the other names of a tool (English and Italian), and a word with one letter wrong. |
| `buttonFx.ts` | 252 | Button FX — per-button signature click animations (). |
| `choices.ts` | 44 | Groups of choices (`role="radiogroup"`) under the keyboard, as in every Mac and Windows app: Tab goes into the group once, on the one that is chosen, and the arrows go from one to the next. |
| `copied.ts` | 19 | The button that copied something says so itself, in every tool: its icon turns into a check for a moment. |
| `finish.ts` | 88 | Something has really ended: a download, a conversion, a clean-up, a countdown. |
| `handoff.ts` | 51 | Passes files or a link from one page to another inside the window, so a file dropped on Home is already loaded when the Converter opens. |
| `hardware.ts` | 87 | Names the way people say them: "Intel(R) Core(TM) i7-12700K CPU @ 3.60GHz" is an Intel Core i7-12700K. |
| `lang.ts` | 7 | The words of NEXUS are English, and so are the names of days and months: with the language of the system one line said "Changed on 23 dicembre" and the next "Changed on 23 December". |
| `lettering.ts` | 13 | The text of a file in whatever alphabet it was saved: UTF-8, UTF-16, or the one of old Windows, which Excel still writes. |
| `links.ts` | 13 | The address in a piece of text, when the text is an address and nothing else. |
| `liquid.ts` | 117 | Liquid Glass: the edge of a small pane bends what passes behind it, as thick glass does. |
| `missing.ts` | 22 | A piece of the page that did not arrive. |
| `motion.ts` | 63 | The one answer to "may this move?". |
| `next.ts` | 49 | What makes sense next with a file, whichever tool it comes from: one list for Home, for finished jobs, for the library and for the search. |
| `ocr.ts` | 81 | OCR in the page with Tesseract (tesseract.js), Italian and English, fully offline: the engine and the language data are in public/ocr. |
| `pdfRenderer.ts` | 199 | Has: RenderedPageThumbnail, HighDpiRenderedPage, loadPdfDocument, renderPdfPageThumbnail, renderPdfPageHighDpi, parsePageRangeSpec |
| `phone.ts` | 7 | NEXUS opened from a phone, through the address of the computer on the Wi-Fi, and not inside its own window on the computer. |
| `platformDetect.ts` | 304 | Returns `true` only when `rawInput` contains a valid HTTP(S)/domain host explicitly followed by `/` (e.g. |
| `pointerLight.ts` | 57 | Where the pointer is, for two things: - the edge of the glass under it lights up (`--gx`, `--gy`, see glass.css); - windows and theme changes start from the last press (`lastPress`). |
| `reveal.ts` | 45 | Changes the look of the whole window: the new one opens as a circle from the place that was clicked. |
| `sea.ts` | 31 | The sea details: a compass while something is looked for, water that rises while something is made, a small boat on the way there, a flag where it lands. |
| `settledMoment.ts` | 23 | A job of the engine that has ended (state/activity.ts), as a moment to look at. |
| `sparks.ts` | 117 | Small light, drawn on a canvas: the sparks of a finished job, and the fireworks of a day that has come. |
| `zoom.ts` | 20 | A window that grows out of the picture that was pressed, and goes back into it. |

### Page: living scenes of the Home

`application/frontend/src/livingArt/`

| File | Lines | What it is |
|---|---:|---|
| `laEngine.ts` | 955 | Living Art engine (/core, NVT integration). |
| `laSettings.ts` | 115 | Living Art preferences — persisted in localStorage (no backend schema change). |
| `laTypes.ts` | 140 | NEXUS PROJECT HOMING — Living Art type contracts. |
| `laUtils.ts` | 408 | Living Art shared procedural utilities — seeded RNG, value noise, glow sprites, starfields and theme-aware backdrop painting. |
| `LivingArtStage.tsx` | 276 | Living Art — compact living signature (). |
| `nvt/nvt3d/common.ts` | 185 | NVT-3D shared helpers () — starfields, sprite textures, disposal and camera-rig math used by every 3D scene. |
| `nvt/nvt3d/glsl.ts` | 81 | NVT-3D shared GLSL chunks () — compact, WebGL1-compatible GLSL used by the procedural scene shaders. |
| `nvt/nvt3d/jellyfish3d.ts` | 472 | NVT-3D reference scene — Jellyfish (). |
| `nvt/nvt3d/moon3d.ts` | 351 | NVT-3D scene — Moon (). |
| `nvt/nvt3d/nvt3dEngine.ts` | 299 | NVT-3D engine owner () — the single WebGL2 renderer for the Home stage. |
| `nvt/nvt3d/planets3d.ts` | 380 | NVT-3D scene — Planets (). |
| `nvt/nvt3d/sun3d.ts` | 341 | NVT-3D scene — Sun (). |
| `nvt/nvtChoreo.ts` | 455 | NVT choreography engine () — the phase-based visual choreography state machine (§23.1). |
| `nvt/nvtMoods.ts` | 145 | NVT mood system () — a small, expressive library of coordinated visual languages. |
| `nvt/nvtMotion.ts` | 86 | NVT motion mathematics () — shared, bounded, frame-rate-independent primitives used by both the 2D and 3D scene adapters. |
| `nvt/nvtPhaseGraphs.ts` | 888 | NVT phase graphs () — the authored per-scene choreography data (§24). |
| `nvt/nvtTypes.ts` | 217 | NVT — NEXUS VISUAL TECHNOLOGY () — core type contracts. |
| `scenes/aurora.ts` | 117 | Living Art — Aurora (hyperdetail edition). |
| `scenes/butterflies.ts` | 305 | Living Art — Butterflies (hyperdetail edition). |
| `scenes/crystal.ts` | 186 | Living Art — Crystal. |
| `scenes/flatWorld.ts` | 41 | What a 3D world shows on a computer without 3D: its sky and ground in two colours, and slow specks of light. |
| `scenes/forest.ts` | 232 | Living Art — Night forest. |
| `scenes/index.ts` | 112 | Living Art scene registry — definitions for the PROJECT HOMING collection. |
| `scenes/jellyfish.ts` | 436 | Living Art — Jellyfish (hyperdetail edition). |
| `scenes/koi.ts` | 296 | Living Art — Koi pond. |
| `scenes/lifeforms.ts` | 338 | Living Art — Lifeforms (hyperdetail edition). |
| `scenes/moon.ts` | 183 | Living Art — Moon (hyperdetail edition). |
| `scenes/nebula.ts` | 266 | Living Art — Nebula (hyperdetail edition). |
| `scenes/planets.ts` | 393 | Living Art — Planets (hyperdetail edition). |
| `scenes/stardust.ts` | 179 | Living Art — Stardust. |
| `scenes/starlings.ts` | 166 | Living Art — Starlings. |
| `scenes/sun.ts` | 310 | Living Art — Sun (hyperdetail edition). |
| `scenes/textureKit.ts` | 573 | Living Art texture kit — procedurally generated, horizontally-wrapping textures for celestial bodies and clouds. |
| `scenes/whale.ts` | 251 | Living Art — Humpback. |
| `worlds/blackhole.ts` | 203 | Black hole: every pixel follows its own ray of light on the curved path that a mass bends (Schwarzschild, radius 1), so the ring, the far side of the disc seen above and below, and the brighter side t |
| `worlds/clockwork.ts` | 463 | Clockwork: the works of a watch that is right. |
| `worlds/kit.ts` | 661 | What every world of Living Art is built with: the contract, the real sky of this moment, ground, falling things, light, and an animal that lives in the scene. |
| `worlds/list.ts` | 33 | The worlds of Living Art: scenes made in real 3D, each in its own file and loaded only when it is chosen. |
| `worlds/plants.ts` | 69 | Trees shared by the worlds: pines, each a trunk and tiers of drooping boughs, drawn in one go. |
| `worlds/wolf.ts` | 152 | Wolf: a ridge of snow, pines and hills behind, the real moon of tonight. |

### Engine (Rust): all the work

`application/backend/nexus-core/src/`

| File | Lines | What it is |
|---|---:|---|
| `activity.rs` | 374 | everything NEXUS is working on right now, in one list. |
| `ai.rs` | 5189 | NEXUS AI: talks to Ollama, keeps the conversations, streams the answers, gives the thinking its own room and stops it when it goes in circles. |
| `analyzer.rs` | 4113 | PC Analyzer: processor, memory, disks, graphics cards and temperatures, the programs that start with the computer, and the speed test. |
| `archives.rs` | 532 | archives for the converter: ZIP, TAR and 7Z, unpacked safely and repacked without reading whole files into memory. |
| `cleaner.rs` | 6633 | System Cleaner: finds caches, leftovers, duplicates and big folders, moves them to the Recycle Bin and can bring them back. |
| `clipboard.rs` | 200 | passwords on the clipboard. |
| `compressor.rs` | 2988 | Compressor: smaller pictures, videos and PDFs, and folders packed into a ZIP on every core. |
| `converter.rs` | 1374 | File converter. |
| `count/movies.rs` | 389 | NX COUNT: films, from the official API of TMDB (developer.themoviedb.org) and nothing else. |
| `count/when.rs` | 399 | NX COUNT: from a date on paper to a moment in time. |
| `count.rs` | 928 | NX COUNT: countdowns to the dates the user chooses. |
| `db/repair.rs` | 351 | A damaged database (a power cut, a full disk, a dying drive) must not close NEXUS for ever. |
| `db.rs` | 719 | The SQLite database: opening it, its tables, and the log of notifications. |
| `disk.rs` | 96 | How much room a disk still has, asked before something large is written. |
| `documents.rs` | 738 | text, tables, Word files and simple PDF pages for the converter. |
| `downloader.rs` | 2064 | Download Manager: the queue, pause and resume, speed limit, schedule and the SHA-256 of each file. |
| `error.rs` | 348 | The one error type of the engine, and how it is sent to the page. |
| `ffmpeg.rs` | 540 | one way to look into media files and to run FFmpeg. |
| `gallery.rs` | 237 | Anonymous post enumeration. |
| `gpu_counter.rs` | 758 | Load of every graphics card on Windows, each one on its own. |
| `humanizer.rs` | 755 | Local prose editing with a literal preservation check. |
| `lib.rs` | 3206 | The engine as one object (`NexusEngine`): it starts every part and answers every command of the page in `dispatch`. |
| `live.rs` | 2943 | NEXUS LIVE — Part B. |
| `logging.rs` | 122 | Logs of the engine, with passwords, keys and recovery keys removed before writing. |
| `many.rs` | 442 | One file over several connections. |
| `media_engine.rs` | 696 | the tools behind the Media Downloader, managed in one place. |
| `media_jobs.rs` | 1095 | job control and format facts for the Media Downloader. |
| `media_runner.rs` | 2153 | lifecycle of a media download: queue, run, cancel, retry, library. |
| `media.rs` | 3353 | Media Downloader, reading side: what a link contains (formats, playlists, subtitles), through yt-dlp, kept ten minutes so the download does not read it again. |
| `names.rs` | 120 | Names of files that come from outside: an address, a server, a mail, a title. |
| `ocr_layer.rs` | 385 | Searchable PDFs: puts the words read by OCR (in the page, with Tesseract) under the original pages as invisible text, so the PDF can be searched, selected and copied while every page looks exactly as before. |
| `omnibrain_chemistry.rs` | 222 | Table-based neutral-formula calculator. |
| `omnibrain_network.rs` | 177 | Purely local network arithmetic and POSIX mode translation. |
| `omnibrain_policy.rs` | 2332 | NEXUS OMNIBRAIN — DYNAMIC RESPONSE INTELLIGENCE POLICY ENGINE () Implements the "Dynamic Response Intelligence" engineering master prompt (REISON VISION) as REAL internal behaviour, not prompt-only ch |
| `omnibrain_router.rs` | 1104 | NEXUS AI: chooses the model and the tools for a question, keeps the remembered facts, and checks how much memory the computer has free. |
| `omnibrain_tools.rs` | 4422 | NEXUS AI's exact tools (calculator, dates, letters of a word, JSON, units, code reading and more). |
| `omnibrain_verifier.rs` | 831 | NEXUS AI: compares the answer with what the tools computed, and marks it checked, corrected or written by the model alone. |
| `oneshot.rs` | 196 | One question, one JSON answer, from the model chosen in NEXUS AI (the local one, or one of your AIs with the others as backups). |
| `pdf_studio.rs` | 2898 | PDF Studio: join and cut, pictures to PDF, PDF to pictures, smaller PDFs, watermark and removal of hidden details. |
| `phone.rs` | 276 | Use NEXUS from a phone on the same Wi-Fi. |
| `pictures.rs` | 1014 | opening a picture the way it is meant to be seen. |
| `qr.rs` | 1898 | QR Studio: makes QR codes, reads each back to check it, reads codes from pictures, and keeps the list. |
| `readings.rs` | 690 | what the machine says about itself: memory modules, programs and, on Windows, processor layout, network traffic, graphics cards and firmware. |
| `science/bio.rs` | 99 | Biology: DNA and RNA sequences — complement, transcription, translation with the standard genetic code (NCBI translation table 1), GC content. |
| `science/chem.rs` | 680 | Chemistry: balancing, moles and grams, ideal gas, pH of strong acids and bases, dilution, element facts. |
| `science/data.rs` | 348 | Reference data (data/science/*.json) and the lookup tool for constants, materials, planets, the Mohs scale and the layers of the Earth. |
| `science/it.rs` | 656 | Computing and defensive security: identify and compute hashes, decode a JWT (without trusting it), estimate the strength of your own password, ports, HTTP codes, CVSS v3.1 base scores and regular expressions. |
| `science/math.rs` | 1362 | Maths: equations of degree 1-4, linear systems up to 4×4, symbolic derivatives, integrals of polynomials and basic functions, exact fractions. |
| `science/mod.rs` | 947 | Exact science tools for NEXUS AI. |
| `science/phys.rs` | 1061 | Physics, electrical, mechanics, logistics, Earth science and astronomy formulas. |
| `science/review.rs` | 241 | Senior review: after a technical answer, the same local model reads its draft again as a senior reviewer, against the verified tool results. |
| `science/tests.rs` | 224 |  |
| `security.rs` | 949 | NEXUS Security › Lock: files and folders sealed with a password (and, if you want, a key file) into one `.nxsafe` file. |
| `services.rs` | 485 | Your own AI services for NEXUS AI ("My AIs"): any OpenAI-compatible API — NVIDIA, OpenRouter, Groq, Mistral, OpenAI, Gemini, xAI, DeepSeek, Together, Ollama or a custom address. |
| `settings.rs` | 743 | Settings: the saved choices of the user, with their limits checked. |
| `sponsorblock.rs` | 192 | User-controlled yt-dlp chapter marking or removal, restricted to YouTube video jobs. |
| `tempmail/blocklist.rs` | 219 | Disposable-Domain Blocklist Radar Embeds a snapshot of the widely-replicated open-source disposable email domain blocklist (11,098 entries, snapshot of `disposable-email-domains/disposable-email-domai |
| `tempmail/keyring.rs` | 382 | OS-Backed Secret & Session Credential Vault for TEMP MAIL. |
| `tempmail/mime.rs` | 589 | Untrusted RFC 5322 / 2045 / 2047 MIME Parser for TEMP MAIL. |
| `tempmail/mod.rs` | 2910 | TEMP MAIL Core Engine (`REISON VISION`). |
| `tempmail/models.rs` | 245 | Temp Mail: the shapes of mailboxes, messages and codes shared by the other files. |
| `tempmail/otp.rs` | 911 | Smart Contextual OTP & Confirmation Link Detection Engine. |
| `tempmail/providers.rs` | 4097 | Multi-Provider Temporary Email Abstraction, Circuit Breakers, Rate Limiters, and Verified 2026 Provider Adapters (`Mail.tm`, `DropMail.me`, `Guerrilla Mail`, `Mail.gw`, and Opt-In `Maildrop.cc`). |
| `tempmail/security.rs` | 746 | Defense-in-Depth HTML5 AST Email Sanitizer & Remote Tracker Blocker. |
| `tempnumber/mod.rs` | 1732 | TEMP NUMBER — free public-SMS aggregator manager. |
| `tempnumber/models.rs` | 168 | TEMP NUMBER — free public-SMS aggregator DTOs. |
| `tempnumber/sources.rs` | 682 | TEMP NUMBER — free public SMS sources (adapters). |
| `tempnumber/tests.rs` | 1066 | Temp Number (free public-SMS aggregator) tests — mock sources, no real network. |
| `transfers/jobs.rs` | 365 | Persistent transfer jobs; live counters and cancellation handles are process-local. |
| `transfers.rs` | 484 | Streaming file delivery to Litterbox and Pixeldrain; no credentials in transfer records. |
| `vault/documents.rs` | 1001 | Private Vault › DOCUMENTS: identity cards, passports and the like, with their pictures. |
| `vault.rs` | 2996 | Private Vault: key from the password with Argon2id, each entry sealed with XChaCha20-Poly1305, recovery key, automatic lock, copies and import. |

### Program (Rust): local server and Windows window

`application/backend/nexus-host/src/`

| File | Lines | What it is |
|---|---:|---|
| `main.rs` | 1898 | The NEXUS program: starts the engine, serves the page and its addresses on 127.0.0.1, and on Windows opens the window (`win32_webview.rs`). |
| `win32_webview.rs` | 2257 | Native Win32 + WebView2 COM Desktop Window for NEXUS on Windows 11. |

### Tests in a real browser

`qa/`

| File | Lines | What it is |
|---|---:|---|
| `access.mjs` | 53 | What the system can ask for: less transparency, more contrast, the high-contrast colours of Windows, and no button inside another button. |
| `ai_widgets.mjs` | 98 | NEXUS AI widgets: an answer with every widget, one with broken JSON and one with a wrong shape. |
| `analyzer.mjs` | 27 | PC Analyzer and the graphics tile of Home with a laptop that has two cards (made-up readings). |
| `art.py` | 52 | round covers for songs |
| `audit.mjs` | 39 | Helper of the tests |
| `big67.mjs` | 28 | 1.0.0.67: the worlds inside the app (Home, whole window, back) and the press with a real compression. |
| `broken.mjs` | 24 | Every page when the engine does not help: it refuses everything, answers after seconds, says nothing useful, dies and comes back. |
| `clean_look.mjs` | 10 | Helper of the tests |
| `clean_real.mjs` | 33 | own files need a second yes |
| `count.mjs` | 289 | NX COUNT through the real engine: adds every kind by hand, finds a film (qa/mock_tmdb.mjs in the place of TMDB), changes, copies, pins, orders, searches, deletes; the clock, the moment itself with its |
| `credits_film.mjs` | 27 | The whole film of the credits in 3D, picture by picture, with a clock the test moves: no flash, no black picture, no jump, neither when it runs by itself nor when the parts are pressed one after the o |
| `credits_life.mjs` | 40 | The credits as a thing that lives: opened again and again, paused, hidden, pressed like mad, resized, without 3D, without its pictures, with the graphics card taken away. |
| `credits_stills.mjs` | 11 | The four standing pictures of the credits (application/frontend/public/credits/scene-N.webp and -gold), taken from the 3D itself: seen while it gets ready, and the whole film on a computer without 3D. |
| `credits.mjs` | 25 | Verify the editorial sequence, keyboard controls and actual visible dimensions of the original logos. |
| `css_order.mjs` | 14 | Rules for a narrow window that a later rule for every width takes back: the page is right in a large window and broken in a small one. |
| `cv_old.mjs` | 8 | Helper of the tests |
| `cv_probe.mjs` | 7 | Has: conv, sh, px |
| `demo_data.mjs` | 36 | Made-up answers for mail, numbers, TV and chat. |
| `demo_record.mjs` | 27 | Writes demo_answers.json: what a fresh NEXUS answers to every page. |
| `dl_real.mjs` | 31 | browser button |
| `documents.mjs` | 255 | Private Vault › DOCUMENTS through the real engine: new documents with pictures and a PDF, facts, zoom, order, replace, remove, search, groups, expiry, the countdown it may make, export with its warnin |
| `drops.mjs` | 24 | A file or a link let go on any page: the page that takes files takes them, everywhere else NEXUS asks what to do, and the browser never opens the file in place of NEXUS. |
| `engine_fuzz.mjs` | 51 | Every command of the engine with bad values: letters that take more than one byte, huge and negative numbers, wrong kinds, files that are not there, broken files. |
| `engine_known.mjs` | 54 | Second half of engine_fuzz: requests that work, then the same with one thing wrong at a time, at any depth; then broken files of every kind through every tool. |
| `explain_test.mjs` | 19 | The words for a download that went wrong, and the small rules of the page (links, sizes, groups). |
| `fakepc.mjs` | 47 | Answers the analyzer's questions the way a Windows gaming PC would. |
| `files_look.mjs` | 23 | node files_look.mjs <theme-mode> <w>x<h> <outprefix> |
| `files_real.mjs` | 74 | The converter and the compressor, used like a person would, against the real engine. |
| `gl.mjs` | 18 | Helper of the tests |
| `hard.mjs` | 60 | Every page with data that is right but awkward: very long names without a space, letters that go from right to left, emoji, enormous numbers, empty texts. |
| `humanizer.mjs` | 79 | English/Italian edits go through the real local-model client. |
| `imgworkshop.mjs` | 111 | NEXUS ImgWorkshop through the real host: the background of a made-up photo goes away with the real model (shipped in the app, no internet), the slider, export, the cutout sent to Poster Studio; there  |
| `island.mjs` | 37 | The island: first its engine alone with a clock of our own, then the real page. |
| `jelly.mjs` | 2 | Helper of the tests |
| `leaks.mjs` | 10 | Does NEXUS grow when it is used for hours? |
| `lib.mjs` | 52 | SLOW=8: every page on a processor eight times slower, like the worst computer of GitHub. |
| `living.mjs` | 66 | The living scenes: do they start, also with Windows animations off, and do they ever jump? |
| `look.mjs` | 16 | Pages with made-up data. |
| `media_anim.mjs` | 10 | What the stage does, frame by frame, when the address of a platform is typed. |
| `media_api.mjs` | 65 | engine job through the throttled server |
| `media_build.mjs` | 20 | The cover under frosted glass while a download runs, with made-up numbers: does it follow them, and leave the page as it was? |
| `media_extras.mjs` | 48 | Change the real host preference without contacting YouTube or SponsorBlock. |
| `media_real.mjs` | 50 | Helper of the tests |
| `menu.mjs` | 13 | The "more" menu of a row: it goes with its button when the page moves, closes when the button has left, or at a click beside it. |
| `mkauto.sh` | 9 | Helper of the tests |
| `mkfiles.mjs` | 25 | Helper of the tests |
| `mkhome.py` | 33 | A made-up home folder for the cleaner: caches, downloads, copies, projects. |
| `mock_ollama.mjs` | 31 | A pretend Ollama for the tests: it answers slowly, like a real model, and gets stuck in its thinking on an exam, like a 9B model did. |
| `mock_services.mjs` | 127 | Loopback-only provider fixtures: exercise the real host, without accounts or external traffic. |
| `mock_tmdb.mjs` | 51 | A stand-in for TMDB with invented films, for tests: search, details, pictures, and the ways it can fail. |
| `mockmedia.mjs` | 41 | Made-up media data for looking at the design. |
| `monkey.mjs` | 55 | Opens every page and presses every button, tab and menu that is there, one after the other. |
| `mu.mjs` | 29 | node mu.mjs <theme-mode> <w>x<h> <outprefix> <steps,...> |
| `myai.mjs` | 133 | NEXUS AI › My AIs through the real host: a service with its own key (a wrong key is told plainly), models chosen from its list, an answer in NEXUS AI from that model, the key never back in the page, a |
| `next.mjs` | 54 | What to do next with a file, the search that understands, the sea details and the small answers. |
| `ocr.mjs` | 91 | PDF Studio › Searchable: a photo of a page with Italian text becomes a searchable PDF, read in the page by the bundled OCR (no network). |
| `odd.mjs` | 34 | Odd files, the way they come from phones, mail and half finished downloads: the engine makes the right thing of them or says in words why not; the pages that open files themselves (Image Editor, Hide) |
| `ov.mjs` | 6 | Helper of the tests |
| `overlays.mjs` | 26 | Pictures of everything that opens over a page: menus, panels, windows. |
| `pages.mjs` | 36 | The five new pages with made-up data: does every part answer? |
| `pc_dbg.mjs` | 7 | Helper of the tests |
| `pc_look.mjs` | 12 | Helper of the tests |
| `pc_real.mjs` | 33 | The analyzer against the real engine (host 4186, made-up home). |
| `pdf_look.mjs` | 13 | Helper of the tests |
| `pdf_real.mjs` | 39 | PDF Studio used like a person would, against the real engine. |
| `phone.mjs` | 65 | Use from a phone: the door is shut until switched on, only a paired phone gets in, a code works once, the phone gets the phone layout, removing it shuts it out. |
| `pieces.mjs` | 36 | A part of the page that does not arrive: NEXUS was updated while a phone still shows the page of before, or it was closed. |
| `qr_look.mjs` | 15 | Helper of the tests |
| `qr_real.mjs` | 51 | Every kind of code, made and saved in the window, then read by OpenCV and by NEXUS. |
| `quiet.mjs` | 30 | How much the app costs while nobody touches it: drawings per second, endless animations, blurred area, and the processor time of the browser's drawing process. |
| `reach.mjs` | 18 | Can the wheel bring the last thing of every page into the window? |
| `rest_look.mjs` | 6 | Helper of the tests |
| `rpc.py` | 20 | Helper of the tests |
| `scenes.mjs` | 12 | Helper of the tests |
| `security.mjs` | 155 | NEXUS Security through the real host: Hide (blur, black out, arrow, undo, hide a word read by OCR, save) and Lock (weak password refused, strong one suggested, a folder locked, the .nxsafe dropped bac |
| `seed.mjs` | 5 | Helper of the tests |
| `shaders.mjs` | 32 | A real graphics card has no answer for pow(x, y) when x is below zero: the point becomes "not a number" and disappears. |
| `share_page.mjs` | 81 | Static receiver on touch and desktop devices, without requests to any real file service. |
| `sheet.py` | 8 | Helper of the tests |
| `shot.mjs` | 16 | node shot.mjs <module> <theme-mode> <w>x<h> <out> [js-file/-] [wait] |
| `slow.py` | 43 | tiny range-capable server with a speed limit: /slow/<kbps>/<file> |
| `smoke.mjs` | 41 | Opens every page: no errors, nothing outside the edges, not empty. |
| `speed.mjs` | 8 | How long from a click to a page that can be used, and which questions to the engine are slow. |
| `start.sh` | 10 | start.sh <port> <datadir> [webdir] -> prints pid |
| `start3.sh` | 4 | Helper of the tests |
| `stopped_clock.js` | 40 | A clock that a test can stop: the page sees it as time. |
| `switch.mjs` | 28 | How smooth it is to go from one tool to the next with the sidebar: the longest pause between two pictures and the work that blocked the page, in the second after the click. |
| `together.mjs` | 20 | The computer and a phone have NEXUS open at the same time: what one changes stays, whatever the other does afterwards. |
| `tool3d.mjs` | 18 | Pictures of the 3D scenes of the tools, step by step: node qa/tool3d.mjs press WxH '[[data, seconds], ...]' [background] Needs vite on 5199, like world.mjs. |
| `transfers.mjs` | 96 | Upload, byte progress, cancellation, expiry and deletion through the real host and local providers. |
| `twice.mjs` | 21 | A double click, or a second click while the engine is still busy, must not do things twice. |
| `ui_contrast.py` | 26 | Text that is hard to read, measured on the pictures of ui.mjs (WCAG: 4.5, or 3 for big text). |
| `ui.mjs` | 109 | Looks for mistakes of the interface on every page, theme and size, with made-up data. |
| `vault_look.mjs` | 10 | Helper of the tests |
| `vault_real.mjs` | 70 | The whole life of a vault, by hand: make, fill, check, lock, recover, copy, restore, import. |
| `wallet.mjs` | 55 | Private Vault › DOCUMENTS as a wallet: every kind with its own form, cards that turn over (also pressed fast, interrupted, with the keyboard, in the list), pages, the missing back, the lock in the mid |
| `widgets.mjs` | 75 | Widgets in Home: the nearest event by itself, add from the gallery, move, another size, take away, kept. |
| `world_cost.mjs` | 24 | What each world of Living Art costs, on this computer's processor: node qa/world_cost.mjs [ids] [WxH] [tier] [name of the pictures] Needs vite on 5199, like world.mjs. |
| `world_steps.mjs` | 15 | The jump test at an exact 60 pictures a second, whatever the speed of this computer: node world_steps.mjs wolf,clockwork (vite on 5199, like world.mjs) |
| `world.mjs` | 28 | Pictures of the worlds of Living Art, frame by frame, without the app and without a graphics card. |

### Scripts

`scripts/`

| File | Lines | What it is |
|---|---:|---|
| `ai_exam.py` | 271 | ── math (≥12) |
| `build-opener.mjs` | 21 | Builds the page that opens a locked file anywhere (application/frontend/opener/) into the one file the engine puts around the locked content. |
| `ci/apt.sh` | 15 | Installs packages on GitHub's computers: bash scripts/ci/apt.sh name name… A mirror that stops answering once held a release for three quarters of an hour. |
| `ci/browser_e2e.sh` | 223 | browser_e2e.sh <repo-root> [suite] (simpler: ./nexus test [suite]) Runs the browser suites of qa/ (all pages except PC Analyzer) against the debug host. |
| `ci/changed.sh` | 46 | changed.sh <files.txt>: from the changed files to PAGES (pictures), SUITES (tests), RUST (yes/no). |
| `ci/mkfixtures.sh` | 163 | mkfixtures.sh <qa-dir> Rebuilds the QA fixtures that existed only on Claude's machine: 1. |
| `ci/official_shots.mjs` | 103 | Screenshot ufficiali per il repo GitHub (documentation/screenshots/current), fatte a ogni release. |
| `ci/qa_copy.sh` | 13 | Copies qa/ to .run/qa with the paths of this machine, and prints where it is. |
| `ci/report.sh` | 23 | report.sh <folder> <running/green/red>: puts the folder on the branch ci-reports, where ./nexus wait reads it with git alone. |
| `ci/shots_proxy.mjs` | 102 | Proxy di sanitizzazione per screenshot ufficiali: ascolta :4177, inoltra a nexus-host reale su :4178 e riscrive i dati di sistema REALI (hostname, OS, kernel, CPU, RAM, storage, uptime, path) con valo |
| `ci/wine_shutdown.sh` | 157 | wine_shutdown.sh <wine-qa-dir> <path-to-nexus-exe> Runs the README 1.0.0.42 point-1 protocol (window close / restart / tray / folder dialog) under Wine + Xvfb and prints a PASS/FAIL line per check. |
| `codemap.mjs` | 113 | Writes documentation/CODE_MAP.md: every source file with its size and what it is, and every command of the engine with the files of the page that call it. |
| `credits-logos.mjs` | 26 | Measure alpha bounds with ImageMagick; update optical placement without touching source artwork. |
| `demo.mjs` | 73 | ./nexus demo: the real pages with made-up answers. |
| `nexus_setup.nsi` | 90 |  |
| `ocr-assets.mjs` | 28 | Copies the OCR engine (tesseract.js, Apache-2.0) and the Italian and English data (tessdata best_int via @tesseract.js-data, Apache-2.0 data, MIT packaging) into application/frontend/public/ocr, so OC |

### GitHub: checks, exe, release

`.github/workflows/`

| File | Lines | What it is |
|---|---:|---|
| `check.yml` | 165 | The quick control, on every push (a few minutes). |
| `pages.yml` | 28 | Publish only the recipient page; file metadata is never part of this site. |
| `release.yml` | 564 | Runs only when the message of the last commit has [release]: ./nexus release "..." Tests everything, builds the packages and commits them to the same branch, then writes the result on ci-reports (./nexus wait). |
| `warm.yml` | 35 | Keeps the compiled engine ready on main, so that the check of a new branch does not wait for Rust. |
| `windows-tools.yml` | 57 | The commands that Antigravity uses on a Windows PC, tried on a real Windows from PowerShell: doctor, setup, find, check, demo. |
| `windows.yml` | 50 | The Windows half of NEXUS on a real Windows: it compiles, its window talks to the system, and the tests of the engine pass there too. |

## 7. Every command of the engine

The page calls `nexusRpc('command', { … })` (`api/client.ts`); the engine answers in `dispatch`, in `nexus-core/src/lib.rs`. Search `"command" =>` there to find the code. 220 commands.

Besides `/api/rpc`, the program has its own addresses in `nexus-host/src/main.rs`: `/api/ai/chat/stream` and `/api/ai/pull/stream` (answers of NEXUS AI word by word), `/api/upload`, `/api/file`, `/api/ws` (live events), `/capture` and `/api/browser-capture` (the browser button), `/api/live/hls` and `/api/live/logo` (NEXUS LIVE).

| Command | Called from (page) |
|---|---|
| `activity` | `state/activity.ts` |
| `ai_status` | `api/aiService.ts` |
| `ai_get_config` | `api/aiService.ts` |
| `ai_save_config` | `api/aiService.ts` |
| `ai_inspect_model` | `modules/AiAssistant.tsx` |
| `ai_load_model` | `api/aiService.ts` |
| `ai_unload_model` | `api/aiService.ts` |
| `ai_cancel_stream` | `api/aiService.ts` |
| `ai_tools_list` | not called by name: built at run time, or for tests and other programs |
| `ai_tool_execute` | `modules/AiAssistant.tsx` |
| `ai_memory_list` | `api/aiService.ts` |
| `ai_memory_upsert` | `api/aiService.ts` |
| `ai_memory_delete` | `api/aiService.ts` |
| `ai_memory_clear` | `api/aiService.ts` |
| `ai_telemetry_summary` | `api/aiService.ts` |
| `ai_list_conversations` | `api/aiService.ts` |
| `ai_get_conversation` | `api/aiService.ts` |
| `ai_create_conversation` | not called by name: built at run time, or for tests and other programs |
| `ai_rename_conversation` | `api/aiService.ts` |
| `ai_delete_conversation` | `api/aiService.ts` |
| `ai_delete_message` | `api/aiService.ts` |
| `ai_prepare_attachment` | `api/aiService.ts` |
| `ai_save_code_snippet` | `api/aiService.ts` |
| `ai_chat_sync` | `api/aiService.ts` |
| `ai_style` | `modules/imgworkshop/PosterStudio.tsx` |
| `analyzer_snapshot` | `modules/AiAssistant.tsx`, `modules/PcAnalyzer.tsx` |
| `analyzer_startup_apps` | `modules/analyzer/Startup.tsx` |
| `analyzer_open_task_manager` | `modules/analyzer/Startup.tsx` |
| `analyzer_toggle_startup` | `modules/analyzer/Startup.tsx` |
| `analyzer_benchmark_phase` | `modules/analyzer/Speed.tsx` |
| `analyzer_run_benchmark` | `modules/analyzer/Speed.tsx` |
| `analyzer_list_benchmarks` | `modules/analyzer/Speed.tsx` |
| `analyzer_delete_benchmark` | `modules/analyzer/Speed.tsx` |
| `analyzer_diagnostics` | `modules/analyzer/Health.tsx` |
| `analyzer_export_dna_report` | `modules/PcAnalyzer.tsx` |
| `app_info` | `modules/SettingsCenter.tsx`, `components/AboutModal.tsx` |
| `cleaner_scan` | `modules/cleaner/useCleaner.ts` |
| `cleaner_scan_progress` | `modules/cleaner/useCleaner.ts` |
| `cleaner_cancel_scan` | `modules/cleaner/useCleaner.ts` |
| `cleaner_latest_report` | not called by name: built at run time, or for tests and other programs |
| `cleaner_calculate_selection` | not called by name: built at run time, or for tests and other programs |
| `cleaner_execute_trash` | `modules/cleaner/useCleaner.ts` |
| `cleaner_execute_progress` | `modules/cleaner/useCleaner.ts` |
| `cleaner_cancel_execute` | `modules/cleaner/useCleaner.ts` |
| `cleaner_history` | not called by name: built at run time, or for tests and other programs |
| `cleaner_restore` | `modules/cleaner/BinTab.tsx` |
| `cleaner_batches` | `modules/cleaner/useCleaner.ts` |
| `cleaner_places` | `modules/cleaner/XrayTab.tsx` |
| `cleaner_show` | `modules/cleaner/CleanTab.tsx`, `modules/cleaner/TwinsTab.tsx`, `modules/cleaner/XrayTab.tsx` |
| `cleaner_restore_batch` | `modules/cleaner/useCleaner.ts` |
| `cleaner_bin` | `modules/cleaner/useCleaner.ts` |
| `cleaner_empty_bin` | `modules/cleaner/useCleaner.ts` |
| `clipboard_copy_secret` | `App.tsx` |
| `clipboard_clear_secret` | `App.tsx` |
| `compressor_list` | `modules/UniversalCompressor.tsx`, `utils/settledMoment.ts` |
| `compressor_batch_enqueue` | `modules/UniversalCompressor.tsx` |
| `compressor_cancel` | `state/activity.ts` |
| `compressor_retry` | not called by name: built at run time, or for tests and other programs |
| `compressor_zip_bundle` | `modules/UniversalCompressor.tsx` |
| `compressor_delete` | not called by name: built at run time, or for tests and other programs |
| `compressor_clear_history` | not called by name: built at run time, or for tests and other programs |
| `converter_formats` | `modules/FileConverter.tsx` |
| `converter_list` | `modules/FileConverter.tsx` |
| `converter_enqueue` | not called by name: built at run time, or for tests and other programs |
| `converter_batch_enqueue` | `modules/FileConverter.tsx` |
| `converter_retry` | not called by name: built at run time, or for tests and other programs |
| `converter_cancel` | `state/activity.ts` |
| `converter_delete` | not called by name: built at run time, or for tests and other programs |
| `converter_clear_history` | not called by name: built at run time, or for tests and other programs |
| `converter_stage_base64_file` | `api/client.ts` |
| `count_list` | `modules/count/reminders.ts`, `modules/home/Widgets.tsx`, `modules/NxCount.tsx`, `modules/settings/TmdbAccount.tsx` |
| `count_save` | `modules/count/Editor.tsx`, `modules/NxCount.tsx`, `components/Spotlight.tsx` |
| `count_delete` | `modules/NxCount.tsx` |
| `count_duplicate` | `modules/NxCount.tsx` |
| `count_pin` | `modules/NxCount.tsx` |
| `count_order` | `modules/NxCount.tsx` |
| `count_prefs` | `modules/home/Widgets.tsx`, `modules/NxCount.tsx` |
| `count_tick` | `modules/count/reminders.ts` |
| `count_picture` | `modules/count/Editor.tsx` |
| `count_movie_key` | `modules/count/FilmPicker.tsx` |
| `count_movie_search` | `modules/count/FilmPicker.tsx` |
| `count_movies_coming` | `modules/count/FilmPicker.tsx` |
| `count_movie` | `modules/count/FilmPicker.tsx` |
| `dashboard_overview` | `App.tsx` |
| `downloads_overview` | `modules/DownloadManager.tsx`, `modules/Transfers.tsx` |
| `downloads_enqueue` | `modules/DownloadManager.tsx` |
| `downloads_pause` | `modules/DownloadManager.tsx` |
| `downloads_resume` | `modules/DownloadManager.tsx` |
| `downloads_cancel` | `modules/DownloadManager.tsx`, `state/activity.ts` |
| `downloads_delete` | `modules/DownloadManager.tsx` |
| `downloads_clear_completed` | `modules/DownloadManager.tsx` |
| `file_preview_text` | `components/QuickLook.tsx` |
| `global_search` | `components/Spotlight.tsx` |
| `humanize` | `modules/AiAssistant.tsx`, `modules/HumanizeDialog.tsx`, `components/Spotlight.tsx` |
| `humanize_progress` | `modules/HumanizeDialog.tsx` |
| `humanize_cancel` | `modules/HumanizeDialog.tsx` |
| `live_playlists_list` | `modules/NexusLive.tsx` |
| `live_playlist_import_m3u` | `modules/NexusLive.tsx` |
| `live_playlist_import_xtream` | `modules/NexusLive.tsx` |
| `live_playlist_update` | `modules/NexusLive.tsx` |
| `live_playlist_set_enabled` | `modules/NexusLive.tsx` |
| `live_playlist_refresh` | `modules/NexusLive.tsx` |
| `live_playlist_remove` | `modules/NexusLive.tsx` |
| `live_refresh_due` | `modules/NexusLive.tsx` |
| `live_channels` | `modules/NexusLive.tsx` |
| `live_channel_favorite` | `modules/NexusLive.tsx` |
| `live_channel_played` | `modules/NexusLive.tsx` |
| `live_channel_resolve` | `modules/NexusLive.tsx` |
| `live_channel_check` | `modules/NexusLive.tsx` |
| `live_channel_diag` | `modules/NexusLive.tsx` |
| `live_playlist_health_report` | `modules/NexusLive.tsx` |
| `live_groups` | `modules/NexusLive.tsx` |
| `live_facets` | `modules/NexusLive.tsx` |
| `live_group_set_hidden` | `modules/NexusLive.tsx` |
| `live_epg_import` | `modules/NexusLive.tsx` |
| `live_epg_now` | `modules/NexusLive.tsx` |
| `live_reset_all` | not called by name: built at run time, or for tests and other programs |
| `logs_recent` | `modules/SettingsCenter.tsx` |
| `media_inspect` | `modules/MediaDownloader.tsx` |
| `media_download` | `modules/media/ResultCard.tsx` |
| `media_batch_download` | `modules/media/BatchPanel.tsx` |
| `media_engine_status` | `modules/media/mediaStore.ts` |
| `media_install_engine` | `modules/media/mediaStore.ts` |
| `media_activity` | `modules/media/mediaStore.ts` |
| `media_history` | `modules/media/mediaStore.ts`, `modules/Transfers.tsx` |
| `media_cancel` | `modules/media/mediaStore.ts`, `state/activity.ts` |
| `media_retry` | `modules/media/mediaStore.ts` |
| `media_remove` | `modules/media/mediaStore.ts` |
| `media_clear_history` | `modules/media/mediaStore.ts` |
| `media_sponsor_get` | `modules/media/SponsorOptions.tsx` |
| `media_sponsor_set` | `modules/media/SponsorOptions.tsx` |
| `notifications_list` | `App.tsx` |
| `notifications_mark_read` | `App.tsx` |
| `notifications_clear` | `App.tsx` |
| `open_in_file_explorer` | `api/client.ts` |
| `open_file` | `api/client.ts` |
| `open_media_folder` | not called by name: built at run time, or for tests and other programs |
| `open_external_url` | not called by name: built at run time, or for tests and other programs |
| `pdf_images_merge` | `modules/imgworkshop/PosterStudio.tsx`, `modules/pdf/PicturesTab.tsx`, `modules/pdf/SearchTab.tsx`, `modules/security/Redact.tsx` |
| `pdf_images_history` | `modules/PdfStudio.tsx` |
| `pdf_inspect` | `modules/pdf/doc.ts` |
| `pdf_compress_direct` | `modules/pdf/SmallerTab.tsx` |
| `pdf_merge_split` | `modules/pdf/PagesTab.tsx` |
| `pdf_bundle_images` | `modules/pdf/ExportTab.tsx` |
| `pdf_watermark_clean` | `modules/pdf/MarkTab.tsx` |
| `pdf_ocr_layer` | `modules/pdf/SearchTab.tsx` |
| `pdf_studio_history` | `modules/PdfStudio.tsx` |
| `pdf_studio_clear_history` | `modules/PdfStudio.tsx` |
| `phone_status` | `modules/settings/PhonePanel.tsx` |
| `phone_new_code` | `modules/settings/PhonePanel.tsx` |
| `phone_forget` | `modules/settings/PhonePanel.tsx` |
| `qr_generate` | `modules/QrStudio.tsx` |
| `qr_export` | `modules/QrStudio.tsx` |
| `qr_scan_base64` | `modules/QrStudio.tsx` |
| `qr_evaluate_safety` | `modules/QrStudio.tsx` |
| `qr_history` | `modules/QrStudio.tsx` |
| `qr_toggle_favorite` | `modules/QrStudio.tsx` |
| `qr_rename_history` | `modules/QrStudio.tsx` |
| `qr_delete_history` | `modules/QrStudio.tsx` |
| `settings_get` | `App.tsx`, `modules/SettingsCenter.tsx` |
| `settings_save` | not called by name: built at run time, or for tests and other programs |
| `settings_change` | `App.tsx`, `modules/DownloadManager.tsx`, `modules/SettingsCenter.tsx` |
| `settings_reset` | `modules/SettingsCenter.tsx` |
| `tempmail_get_state` | `modules/TempMail.tsx` |
| `tempmail_refresh_providers` | `modules/TempMail.tsx` |
| `tempmail_set_provider_api_key` | `modules/TempMail.tsx` |
| `tempmail_refresh_blocklist` | `modules/TempMail.tsx` |
| `tempmail_create_mailbox` | `modules/TempMail.tsx` |
| `tempmail_switch_mailbox` | `App.tsx`, `modules/TempMail.tsx` |
| `tempmail_sync_mailbox` | `modules/TempMail.tsx` |
| `tempmail_keepalive_mailbox` | not called by name: built at run time, or for tests and other programs |
| `tempmail_get_message` | `modules/TempMail.tsx` |
| `tempmail_delete_message` | `modules/TempMail.tsx` |
| `tempmail_delete_mailbox` | `modules/TempMail.tsx` |
| `tempmail_download_attachment` | `modules/TempMail.tsx` |
| `tempnumber_get_state` | `modules/TempNumber.tsx` |
| `tempnumber_auto_pick` | `modules/TempNumber.tsx` |
| `tempnumber_countries` | `modules/TempNumber.tsx` |
| `tempnumber_numbers` | `modules/TempNumber.tsx` |
| `tempnumber_messages` | `modules/TempNumber.tsx` |
| `tempnumber_toggle_favorite` | `modules/TempNumber.tsx` |
| `tempnumber_clear_history` | `modules/TempNumber.tsx` |
| `tempnumber_search_messages` | `modules/TempNumber.tsx` |
| `tempnumber_delete_cached_messages` | `modules/TempNumber.tsx` |
| `tempnumber_set_source_enabled` | `modules/TempNumber.tsx` |
| `transfers_send` | `modules/Transfers.tsx` |
| `transfers_cancel` | `modules/Transfers.tsx`, `state/activity.ts` |
| `transfers_list` | `modules/Transfers.tsx` |
| `transfers_delete` | `modules/Transfers.tsx` |
| `transfers_qr` | `modules/Transfers.tsx` |
| `transfers_set_key` | `modules/settings/PixelAccount.tsx` |
| `transfers_forget_key` | `modules/settings/PixelAccount.tsx` |
| `transfers_status` | `modules/settings/PixelAccount.tsx`, `modules/Transfers.tsx` |
| `vault_status` | `App.tsx`, `modules/PrivateVault.tsx` |
| `vault_initialize` | `modules/vault/Gate.tsx` |
| `vault_unlock` | `modules/vault/Gate.tsx` |
| `vault_initialize_method` | not called by name: built at run time, or for tests and other programs |
| `vault_unlock_credentials` | not called by name: built at run time, or for tests and other programs |
| `vault_change_auth_method` | not called by name: built at run time, or for tests and other programs |
| `vault_lock` | `modules/HomeDashboard.tsx`, `modules/PrivateVault.tsx`, `components/Spotlight.tsx` |
| `vault_change_password` | `modules/vault/Sheets.tsx` |
| `vault_recover` | `modules/vault/Gate.tsx` |
| `vault_add_category` | `modules/vault/Sheets.tsx` |
| `vault_list_items` | `modules/PrivateVault.tsx` |
| `vault_upsert_item` | `modules/PrivateVault.tsx`, `modules/vault/Editor.tsx` |
| `vault_delete_item` | `modules/PrivateVault.tsx` |
| `vault_generate_password` | `modules/vault/Editor.tsx`, `components/Spotlight.tsx` |
| `vault_export_backup` | `modules/vault/Sheets.tsx` |
| `vault_restore_backup` | `modules/vault/Sheets.tsx` |
| `vault_documents_list` | `modules/vault/Documents.tsx` |
| `vault_document_save` | `modules/vault/DocumentEditor.tsx`, `modules/vault/Documents.tsx` |
| `vault_document_add_page` | `modules/vault/docs.ts` |
| `vault_document_arrange` | `modules/vault/Documents.tsx` |
| `vault_document_page` | `modules/vault/docs.ts` |
| `vault_document_delete` | `modules/vault/Documents.tsx` |
| `vault_document_export` | `modules/vault/Documents.tsx` |
| `vault_document_count` | `modules/vault/Documents.tsx` |
| `vault_touch` | `modules/PrivateVault.tsx` |
| `vault_new_recovery_key` | `modules/vault/Sheets.tsx` |
| `vault_import_items` | `modules/vault/Sheets.tsx` |

---

493 files, 164,738 lines. Made from the code of version 1.0.0.72.
