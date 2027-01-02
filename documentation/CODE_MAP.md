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
| Ask NEXUS AI | `modules/AiAssistant.tsx` → `api/aiService.ts` → POST `/api/ai/chat/stream` (`nexus-host/src/main.rs`) → `ai.rs` talks to Ollama; `omnibrain_router.rs` decides whether an exact tool is enough by itself, `calc.rs`, `units.rs`, `science/`, `code_audit.rs` and `omnibrain_tools.rs` are the tools, `omnibrain_policy.rs` limits the thinking, `omnibrain_verifier.rs` checks the answer against the tools |
| Save a password | `modules/vault/Editor.tsx` → `vault_upsert_item` → `vault.rs` (Argon2id key, XChaCha20-Poly1305 per entry) → `db.rs`. Nothing readable is stored |
| Look for viruses | `modules/VirusTotal.tsx` → `virus_check` (files) or `virus_sweep` (this computer) → `virus.rs`: signs in the file, its signature, Windows Defender without touching anything, then CIRCL and VirusTotal with the fingerprint alone. `virus_send` uploads one file after a yes, `virus_bin` moves one to the Recycle Bin |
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
| `App.tsx` | 1891 | The shell of the app: sidebar, top bar, Dynamic Island, the page that is open, search (Ctrl+K) and messages. |
| `index.css` | 47 | Base of the styles: Tailwind, the theme variables and the shared surfaces. |
| `main.tsx` | 51 | Start of the page: reads the theme before the first paint and mounts App. |
| `navItems.ts` | 44 | The pages of NEXUS as they ship: the sidebar, search and the phone bar read this list. |
| `platform.ts` | 67 | NEX-6 — Platform auto-recognition (site / iOS / PC). |

### Page: talking to the engine

`application/frontend/src/api/`

| File | Lines | What it is |
|---|---:|---|
| `aiService.ts` | 1196 | NEXUS AI on the page side: conversations, models, the answer that arrives word by word from /api/ai/chat/stream. |
| `client.ts` | 322 | nexusRpc(): how the page asks the engine, over /api/rpc. |

### Page: the tools (one file per page, parts in a folder of the same name)

`application/frontend/src/modules/`

| File | Lines | What it is |
|---|---:|---|
| `AiAssistant.tsx` | 882 | NEXUS AI page: list of conversations, the chat, the box to write in, and the settings of the AI. |
| `analyzer/Board.tsx` | 188 | Drives that belong to the computer, the fullest first only where there are too many. |
| `analyzer/CoreHeat.tsx` | 103 | Every core over the last two minutes: one line for each, darker where it had more to do. |
| `analyzer/coreLog.ts` | 17 | The last two minutes of every core, kept while the app is open. |
| `analyzer/Details.tsx` | 180 | PC Analyzer, Details: everything the system says about each part. |
| `analyzer/Dial.tsx` | 23 | One share of a whole as a ring, with its number inside. |
| `analyzer/gpuTest.ts` | 112 | How many pixels the graphics card works out in a second. |
| `analyzer/Health.tsx` | 118 | PC Analyzer, Health: checks of the computer with what to do about each. |
| `analyzer/Internet.tsx` | 127 | PC Analyzer, Speed › Internet: how fast the line is, how quickly it answers, also while it is full, and what that is enough for. |
| `analyzer/Live.tsx` | 94 | PC Analyzer, Live: the computer as a map that moves with its readings (liveMap.ts), and the programs in words beside it. |
| `analyzer/liveMap.ts` | 363 | The computer as a living map, drawn on one canvas. |
| `analyzer/MemoryMap.tsx` | 98 | Squarified treemap: tiles as close to squares as their sizes allow. |
| `analyzer/Overview.tsx` | 295 | PC Analyzer, Overview: the computer drawn, the loads and the programs behind them. |
| `analyzer/ProgramSheet.tsx` | 58 | PC Analyzer: one program, closed like with its own cross, or ended when it does not listen any more. |
| `analyzer/Speed.tsx` | 214 | The value as a bar from zero, with a mark for every other run. |
| `analyzer/Startup.tsx` | 135 | PC Analyzer, Startup: the programs that start with the computer, switch them off or on. |
| `analyzer/Vitals.tsx` | 44 | PC Analyzer, Health: what the drives and the battery write down about themselves. |
| `cleaner/BinTab.tsx` | 121 | What was removed, what still lies in the bin, and the way back. |
| `cleaner/CleanTab.tsx` | 371 | One kind of file: a tick for all, and the single files behind the arrow. |
| `cleaner/kinds.ts` | 71 | Files that share their data on the disk count once. |
| `cleaner/order.ts` | 109 | System Cleaner › Tidy and Rename: the plan. |
| `cleaner/Places.tsx` | 98 | Tidy and Rename: which folder, and the rounds that were done there, each with its way back. |
| `cleaner/RenameTab.tsx` | 97 | System Cleaner › Rename: many files get new names at once. |
| `cleaner/Ring.tsx` | 100 | Dust drawn into the middle for as long as files are really being taken away. |
| `cleaner/TidyTab.tsx` | 100 | System Cleaner › Tidy: the files of a folder go into folders by kind, by month or by your own rules. |
| `cleaner/TwinsTab.tsx` | 115 | The same file in several places. |
| `cleaner/useCleaner.ts` | 158 | Takes what was moved out of a list, so the page needs no new scan. |
| `cleaner/XrayTab.tsx` | 263 | Fills a rectangle with pieces as square as they can be, the largest first. |
| `count/Clock.tsx` | 55 | NX COUNT: the digits. |
| `count/Dates.tsx` | 128 | NX COUNT and calendars: dates from a calendar, a list of contacts or a table, to choose from; and a calendar file with your own. |
| `count/Editor.tsx` | 278 | NX COUNT: makes a countdown or changes one. |
| `count/FilmPicker.tsx` | 193 | NX COUNT: finds a film on TMDB. |
| `count/icons.ts` | 6 | NX COUNT: the sign of each kind. |
| `count/Immersive.tsx` | 161 | NX COUNT: one countdown over the whole window, with everything that belongs to it. |
| `count/model.ts` | 221 | NX COUNT: what a countdown is, how far away it is, and the one clock all of them share. |
| `count/party.ts` | 52 | NX COUNT: a few seconds of confetti when the moment comes. |
| `count/quick.ts` | 73 | NX COUNT: a countdown out of one line: "Lisbon 14 Jan 7:40", "esame tra 5 giorni", "Sofia's birthday 21/6". |
| `count/reminders.ts` | 116 | NX COUNT: tells the reminders. |
| `count/Scene.tsx` | 247 | NX COUNT: the picture behind each countdown, one for every kind. |
| `count/school.ts` | 34 | NX COUNT, School: the dates of the year to choose from, and how many days of lessons are left. |
| `count/tilt.ts` | 58 | NX COUNT: the drawing of a card follows the pointer a little, near things more than far ones (utils/lean.ts). |
| `DownloadManager.tsx` | 657 | Download Manager page: new download, the list with pause, resume and stop, fingerprints, the browser button. |
| `downloads/PageFiles.tsx` | 44 | Download Manager: every file one web page leads to, to choose from. |
| `FileConverter.tsx` | 444 | File Converter page: choose files, choose what each becomes, convert. |
| `files/bench.ts` | 267 | A file as it comes from a drop or a dialog, with its place in the folder. |
| `files/ClipEditor.tsx` | 255 | The window of the scissors: a piece of a film or a sound, its size, its turn, its speed. |
| `files/CompareView.tsx` | 109 | The original and the smaller picture in one frame. |
| `files/DropCard.tsx` | 95 | The empty bench: what goes in, and the buttons for who does not drag. |
| `files/edit.ts` | 71 | What is changed in a film, a sound or a picture while it is converted (engine: clip.rs), and how it is said. |
| `files/FileNav.tsx` | 27 | The three file tools are one step apart from each other. |
| `files/FileThumb.tsx` | 33 | A small picture of a file: the picture itself, or a sheet with its format. |
| `files/FormatPicker.tsx` | 143 | The button that says what a file becomes, and the sheet it opens. |
| `files/formats.ts` | 105 | What a format is good for, in a few words. |
| `files/HeldRow.tsx` | 55 | A chosen file before the work starts. |
| `files/JobList.tsx` | 247 | `as`: the sign and the title it has in the island, for what is not just "done". |
| `files/MorphLive.tsx` | 75 | File Converter at work: what the file was runs out as what it becomes fills up, as far as the engine really is. |
| `files/PressLive.tsx` | 71 | how long the finished file stays between the plates |
| `files/Scenes.tsx` | 158 | A step every `ms`, as long as somebody can see it. |
| `files/Unpack.tsx` | 143 | What is in an archive, before anything comes out of it: through its folders, with a search, and its password when it has one. |
| `home/ActivityPanel.tsx` | 104 | Everything that is running, from every page, with a way to stop it. |
| `home/Backdrop.tsx` | 68 | What lies behind the tools, also behind the sidebar: the background of the tool that is open, or of the whole app (Settings › Background). |
| `home/Bar.tsx` | 53 | Under the page while it is arranged: the four ways to put it in order, seen at once, and what else can be done. |
| `home/board.ts` | 165 | Home: what it is made of. |
| `home/coming.ts` | 6 | Which countdowns are still to come. |
| `home/faces/Art.tsx` | 19 | Living Art on Home: only the picture, a pane with round corners that leans toward the hand. |
| `home/faces/Computer.tsx` | 122 | Widgets about this computer. |
| `home/faces/Count.tsx` | 158 | The three widgets of NX COUNT for Home, each in the sizes it can have. |
| `home/faces/parts.tsx` | 76 | What the widgets of Home have in common: what each one is given, its heading, and small readers of the clock. |
| `home/faces/Time.tsx` | 254 | Widgets about time: a clock, the clocks of other places, the month, how much is gone of the year, the study timer, the timetable. |
| `home/faces/Weather.tsx` | 79 | The weather of the city you choose. |
| `home/faces/Yours.tsx` | 208 | Widgets of your own things: a note, things to do, pictures, the tools you choose, a question for the AI, the throwaway mailbox. |
| `home/forms.tsx` | 212 | What can be chosen for each kind of widget. |
| `home/Gallery.tsx` | 64 | What there is to put on Home, shown with your own data. |
| `home/grid.ts` | 93 | The grid of Home: where everything lies, what makes room, and nothing on top of anything else. |
| `home/HomeGrid.tsx` | 680 | The page of Home on which the widgets lie. |
| `home/icons.tsx` | 7 | The pictures a page of Home can have. |
| `home/Inspector.tsx` | 108 | One widget, up close: its size, what it shows, its material and its colour. |
| `home/IntakeBar.tsx` | 205 | The shortest way into NEXUS: a link or some files, and it offers what it can do with them. |
| `home/kinds.tsx` | 86 | Everything that can lie on Home: what it is called, the sizes it can have, how much it matters, and who draws it. |
| `home/Launchpad.tsx` | 74 | All pages as a dock. |
| `home/model.ts` | 182 | The sentence at the top of Home. |
| `home/Pages.tsx` | 41 | The pages of Home, and a new one. |
| `home/PerformancePanel.tsx` | 314 | Tiles, chart and detail of one resource. |
| `home/RecentShelf.tsx` | 133 | The last finished files, with a picture where there is one. |
| `home/Sheet.tsx` | 71 | A panel at the side of Home: what is changed in it is seen at once on the page behind, which goes on working. |
| `home/store.ts` | 184 | Home as it is now, for whoever draws a part of it. |
| `home/tidy.ts` | 165 | The button that puts Home in order. |
| `home/tools.ts` | 42 | Every tool as it is called on Home, in the groups of the dock. |
| `home/VaultPanel.tsx` | 64 | Is the vault open, and for how long still. |
| `HomeDashboard.tsx` | 338 | What the blocks can do. |
| `HumanizeDialog.tsx` | 225 | A private editing sheet. |
| `imgworkshop/BgRemover.tsx` | 216 | NEXUS ImgWorkshop › Remove background: drop one picture or many, the background goes on this computer, a slider shows before and after, a brush puts right what the model got wrong, then save, copy or  |
| `imgworkshop/cutout.ts` | 46 | Background removal on this computer: IMG.LY's model (isnet_quint8) and ONNX Runtime Web (WebGPU or CPU), both shipped inside NEXUS under /imgly/ (scripts/imgly-assets.mjs), run in a Web Worker so the window never freezes. |
| `imgworkshop/cutout.worker.ts` | 93 | <reference lib="webworker" /> |
| `imgworkshop/cuts.ts` | 87 | Image Editor › BG Remover: the pictures on the bench. |
| `imgworkshop/draft.ts` | 19 | Poster Studio: the poster waits, with its pictures, while another tool is open and after NEXUS was closed. |
| `imgworkshop/fonts.css` | 547 | Fonts of Poster Studio: latin and latin-ext only, bundled (no Google, no internet). |
| `imgworkshop/fonts.ts` | 56 | The fonts of Poster Studio, all inside the app (fonts.css). |
| `imgworkshop/frame.ts` | 47 | Poster Studio: a place for a photo. |
| `imgworkshop/fx.ts` | 194 | Text that stays editable while it glows, stands out in 3D or shines like chrome: a Fabric Textbox that draws its effect under itself. |
| `imgworkshop/photo/edit.ts` | 92 | Image Editor › Photo: what can be changed, the filters, and how it is told to the engine. |
| `imgworkshop/photo/Frame.tsx` | 58 | Image Editor › Photo: the frame of the crop. |
| `imgworkshop/photo/gl.ts` | 152 | Image Editor › Photo: the picture while one works on it. |
| `imgworkshop/photo/parts.tsx` | 65 | Image Editor › Photo: the slider that starts in its middle, the curve of the light, the small pictures of the filters. |
| `imgworkshop/photo/Photo.tsx` | 283 | Image Editor › Photo: light, colour, filters and crop of one photo or many, seen while the slider moves, saved by the engine from the original. |
| `imgworkshop/PosterStudio.tsx` | 751 | NEXUS ImgWorkshop › Poster Studio: a canvas like Canva's, in the look of a Mac app. |
| `imgworkshop/templates.ts` | 210 | Poster Studio: posters to start from. |
| `imgworkshop/TemplateSheet.tsx` | 33 | Poster Studio: the sheet with the posters to start from. |
| `imgworkshop/Touch.tsx` | 111 | Image Editor › BG Remover: what the model got wrong is put right by hand, with a brush that brings back or takes away. |
| `ImgWorkshop.tsx` | 56 | NEXUS ImgWorkshop: light, colours and crop of photos, the background taken off, and posters made with them. |
| `live/Dock.tsx` | 65 | NEXUS LIVE over the other tools: the channel with sound in a small window. |
| `live/DockHost.tsx` | 10 | Puts the small window of NEXUS LIVE on the screen while another tool is open. |
| `live/failure.ts` | 99 | NEXUS LIVE: why a channel does not play, in words, and whether it is worth trying again. |
| `live/Recorded.tsx` | 81 | NEXUS LIVE: the films made from channels: what is planned, what runs, what is there. |
| `live/recordings.ts` | 32 | NEXUS LIVE: the films made from channels. |
| `live/Stage.tsx` | 149 | NEXUS LIVE: the wall with one to four channels, and everything that is done to them: pause, sound, the next channel, record, switch off by itself, small window, full screen. |
| `live/types.ts` | 54 | NEXUS LIVE: what a channel, a programme and a recording are (the engine's own words). |
| `live/wall.ts` | 315 | NEXUS LIVE: the screens. |
| `media/actions.tsx` | 67 | Everything that can be done with one entry, in the order of use. |
| `media/BatchPanel.tsx` | 278 | Media Downloader, Several links: many links pasted at once, each read and saved. |
| `media/Cover.tsx` | 84 | A picture that never leaves a broken frame. |
| `media/CoverBuild.tsx` | 81 | The cover while its file arrives: under frosted glass, that draws back as far as the download really is. |
| `media/EngineDialog.tsx` | 128 | The programs behind the downloader: what they are for and how old they are. |
| `media/Extras.tsx` | 81 | Media Downloader, beside the quality: only a piece of the video, its subtitles, one file for each chapter. |
| `media/GetButton.tsx` | 177 | One answer for one or many files asked for together. |
| `media/Library.tsx` | 227 | The last things saved, in one row, under an empty link field. |
| `media/LinkStage.tsx` | 346 | Media Downloader: the link field, Paste, and the stage that recognises the platform. |
| `media/mediaStore.ts` | 181 | What the Media Downloader knows. |
| `media/model.ts` | 268 | Media Downloader helpers: names of formats and qualities, the last choice, and errors of sites in plain words. |
| `media/PlaylistPicker.tsx` | 132 | Every item of a playlist, or every picture of a page. |
| `media/QueuePanel.tsx` | 210 | The ring of a download in the colour of where it comes from. |
| `media/ResultCard.tsx` | 443 | Media Downloader: what was found at a link, with the choice of format and quality. |
| `media/SponsorOptions.tsx` | 98 | One saved YouTube chapter preference shared by the media card and Settings. |
| `media/StageScene.tsx` | 126 | Media Downloader: the shelf behind the link. |
| `media/stageThemes.ts` | 117 | Media Downloader: what the link stage says and wears for each platform. |
| `MediaDownloader.tsx` | 391 | Media Downloader page: the link, the world of its platform, the options, the queue and the library. |
| `MyAis.tsx` | 168 | My AIs: your own AI services with their API key. |
| `NexusLive.tsx` | 1017 | NEXUS LIVE — Part B (frontend). |
| `NxCount.tsx` | 414 | NX COUNT page: the next moment large, then all the others. |
| `PcAnalyzer.tsx` | 164 | PC Analyzer page: overview, details, startup programs, health and speed test. |
| `pdf/AskPassword.tsx` | 25 | PDF Studio: a locked PDF was dropped on one of its tools. |
| `pdf/doc.ts` | 81 | The pages of one file as small pictures, drawn one after the other on demand. |
| `pdf/ExportTab.tsx` | 266 | PDF Studio, To pictures: chosen pages become PNG, JPG or WEBP at the chosen sharpness. |
| `pdf/InkScene.tsx` | 23 | What three of the tabs are for, drawn: a page that is signed, pages that get their number, a page that gets a lock. |
| `pdf/LockTab.tsx` | 107 | PDF Studio, Password: a copy that opens only with a password, or with limits; and one without, for who knows it. |
| `pdf/mark.ts` | 44 | Where a watermark goes. |
| `pdf/MarkTab.tsx` | 397 | PDF Studio, Watermark: text on the pages, exactly as shown, and removal of hidden details. |
| `pdf/NumbersTab.tsx` | 137 | PDF Studio, Numbers: the number of the page, and a line of words such as your name and class, on every page. |
| `pdf/PageGrid.tsx` | 153 | A page as a small sheet of paper. |
| `pdf/PagesTab.tsx` | 286 | PDF Studio, Join and cut: several PDFs into one, or one cut into parts, page by page. |
| `pdf/PicturesTab.tsx` | 318 | Where the picture lands on its page, by the same rule the engine uses. |
| `pdf/ResultBar.tsx` | 53 | What has just been made, with the one thing people do next. |
| `pdf/SearchTab.tsx` | 329 | PDF Studio, Searchable: scanned pages and photos of pages get their text read (OCR, in this page, offline) and put under the page, so the PDF can be searched and copied. |
| `pdf/SmallerTab.tsx` | 219 | PDF Studio, Make smaller: a lighter PDF at the chosen strength. |
| `pdf/StackScene.tsx` | 41 | Four pages that change places: what this tab is for. |
| `pdf/StampScene.tsx` | 36 | A sheet that gets its stamp. |
| `pdf/types.ts` | 17 | What every tab of PDF Studio gets. |
| `pdf/write/ink.ts` | 123 | Sign and write: lines drawn by hand, and the small signs of a form, as shapes that look the same on the screen and in the PDF. |
| `pdf/write/model.ts` | 39 | Sign and write: what can lie on a page, in points from its top left corner, and how it is told to the engine. |
| `pdf/write/PageCanvas.tsx` | 32 | One page as large as it is needed, drawn sharp for this screen; the old picture stays, stretched, until the new one is ready. |
| `pdf/write/SignPad.tsx` | 99 | Sign and write: a signature, drawn with the mouse, a finger or a pen, written in letters, or taken from a photo; kept for the next time. |
| `pdf/WriteTab.tsx` | 359 | PDF Studio, Sign and write: fill in a form, write anywhere, tick, sign, mark and cover, and save it as a new PDF. |
| `PdfStudio.tsx` | 198 | PDF Studio page: the tabs (join and cut, sign and write, from pictures, smaller, to pictures, numbers, password, watermark, searchable). |
| `PrivateVault.tsx` | 477 | Private Vault page: the closed gate, then the passwords (groups, list, detail) the DOCUMENTS or the files. |
| `qr/Fields.tsx` | 80 | The form of each kind of code. |
| `qr/kinds.ts` | 113 | What a code can hold, the answers of its form, and how they are told to the engine (nexus-core/src/qr.rs). |
| `qr/LookPane.tsx` | 56 | The look of the code: shape, colours, a logo. |
| `qr/Many.tsx` | 182 | Many codes at once: from a list, from a table, or counted up. |
| `qr/Morph.tsx` | 89 | QR Studio: the code on screen, changing square by square while you write. |
| `qr/read.ts` | 163 | What a scanned code says, in lines a person can read. |
| `qr/Reader.tsx` | 131 | Reading: a picture, what is copied, the camera, or what stands on the screen. |
| `qr/shape.ts` | 51 | The same outlines the engine draws, for the small pictures of the looks. |
| `QrStudio.tsx` | 448 | QR Studio page: make a code (kind, fields, look), many at once, read codes of every kind, and the saved list. |
| `security/AiCheck.tsx` | 156 | AI check: what in a text, a piece of code or a picture comes from models more often than from people, and the other way round. |
| `security/Clean.tsx` | 191 | Clean: what the files give away, what you want to take out, how it will look, and then the proof. |
| `security/Extract.tsx` | 168 | Extract: everything that can be taken out of a file on this computer, and what a public page of the web says. |
| `security/Files.tsx` | 144 | The files on the table, beside whatever you are doing with them. |
| `security/LockTab.tsx` | 283 | NEXUS Security › Lock: a file, many files or a folder sealed with a password (and, if you want, a key file) into one .nxsafe file; a .nxsafe dropped here opens again. |
| `security/Metadata.tsx` | 288 | Metadata: first the four things that say most about you (when, with what, who, where), then everything else. |
| `security/Redact.tsx` | 656 | NEXUS Security › Hide: blur, pixelate or cover what is private in pictures and PDFs, add arrows and notes, then copy or save. |
| `security/scenes.tsx` | 50 | The drawings of the empty table, one for each part. |
| `security/table.ts` | 249 | The table of NEXUS Security: the files you put on it, what the engine is doing with them, and what it found. |
| `security/WebPages.tsx` | 141 | Extract › Web page: what a public page says about itself. |
| `security/words.ts` | 71 | The words of NEXUS Security for what the engine calls by a short name. |
| `security/WorldMap.tsx` | 364 | A map that works without a connection: coasts and borders, the towns nearest to the point, how far they are. |
| `security/worldShapes.ts` | 76 | The shape of the world for the map without a connection: borders of Natural Earth (public domain) at 1:50 million, taken from world-atlas (ISC), written short. |
| `Security.tsx` | 182 | NEXUS Security. |
| `settings/Background.tsx` | 93 | Settings › Background: a picture or colours behind the whole app, or behind one tool. |
| `settings/Copies.tsx` | 172 | Settings › Copies: everything NEXUS knows in one locked file, made by hand or by itself, and put back here or on another computer. |
| `settings/Outside.tsx` | 91 | Settings › App: what NEXUS does outside its window. |
| `settings/PhonePanel.tsx` | 105 | Settings, Phone: switch on the door for phones, show the QR to pair one, list and remove phones. |
| `settings/PixelAccount.tsx` | 78 | Pixeldrain credentials belong in the host's sealed account vault. |
| `settings/SidebarEditor.tsx` | 139 | Settings › Sidebar: drag pages into the order you like, rename them and their subtitles, move them to another section, rename and reorder the sections. |
| `settings/Smooth.tsx` | 83 | Settings › Smoothness: a test that counts the pictures this computer really shows, and what would make it better. |
| `settings/TmdbAccount.tsx` | 22 | The TMDB key, also here: this is where people look for accounts. |
| `SettingsCenter.tsx` | 445 | Settings page: appearance, living art, downloads, conversions, vault and privacy, and the rest. |
| `study/api.ts` | 66 | Study: what a set and a question are (engine: study/mod.rs), and what the page asks. |
| `study/ChatHits.tsx` | 33 | NEXUS AI: what was looked for, inside every conversation, with the words marked. |
| `study/Flip.tsx` | 50 | Study: the questions as cards to turn over, for who wants to go through them fast. |
| `study/Gauge.tsx` | 13 | Study: how much of something is known, as a ring that fills. |
| `study/NewSet.tsx` | 96 | Study: where questions come from: your notes, files, photos, or only the name of a subject. |
| `study/Session.tsx` | 166 | Study: one question at a time. |
| `study/Study.tsx` | 215 | NEXUS AI › Study: your sets of questions, what waits today, and the days before a test. |
| `study/take.ts` | 40 | The words of a file for Study: documents by the engine, photos and scanned pages read here, on this computer. |
| `SystemCleaner.tsx` | 269 | System Cleaner page: clean, X-ray of the disk, duplicates, tidy a folder, rename many files, and what was moved to the bin. |
| `TempMail.tsx` | 1463 | Temp Mail page: disposable addresses, their mail, codes found in it, and the services behind them. |
| `TempNumber.tsx` | 837 | Temp Number page: public numbers that receive SMS, the messages, and the sources they come from. |
| `transfers/Jobs.tsx` | 50 | Every link that was made: what it holds, until when, and what can be done with it. |
| `transfers/LinkForm.tsx` | 50 | How the link is made: how long it lives, whether a password opens it, and which service keeps it. |
| `transfers/model.ts` | 57 | What Transfers sends and what it knows about it. |
| `transfers/Nearby.tsx` | 131 | Files to and from a phone on the same Wi-Fi: it scans a code, nothing to install, nothing over the internet (nexus-core/src/nearby.rs). |
| `transfers/Picker.tsx` | 76 | What to send: files and folders, dropped or chosen, with their names and sizes. |
| `Transfers.tsx` | 194 | Files on their way to somebody: as a link that expires, or straight to a phone on the same Wi-Fi. |
| `UniversalCompressor.tsx` | 420 | Compressor page: pictures, videos and PDFs made smaller, folders packed, archives taken apart. |
| `vault/Beads.tsx` | 76 | The password while it is written: a bead of glass for every character, never the character itself. |
| `vault/Checkup.tsx` | 69 | Private Vault: what is worth changing. |
| `vault/Codes.tsx` | 174 | Private Vault: the codes with six numbers. |
| `vault/Detail.tsx` | 179 | Digits and signs in their own colour, so O and 0 cannot be mixed up. |
| `vault/Dial.tsx` | 79 | The lock of the vault. |
| `vault/docs.ts` | 206 | Private Vault › DOCUMENTS: what a document is, when it expires, and its pictures, which live only in memory. |
| `vault/DocumentEditor.tsx` | 184 | Private Vault › DOCUMENTS: writes a new document or changes one. |
| `vault/Documents.tsx` | 399 | Private Vault › DOCUMENTS: all documents as cards with their front, by person and by kind; opens one, exports, deletes. |
| `vault/DocumentView.tsx` | 506 | Private Vault › DOCUMENTS: one document. |
| `vault/Doors.tsx` | 73 | The door of the vault: the dial of the gate grows into a round steel hatch in a wall. |
| `vault/Editor.tsx` | 232 | Makes a new entry or changes one. |
| `vault/Files.tsx` | 225 | Private Vault › FILES: pictures, files and folders with a title, a name and a description, all encrypted. |
| `vault/Gate.tsx` | 164 | The vault while it is closed: make one, open it, or get back in. |
| `vault/kept.ts` | 58 | Private Vault › FILES: what is kept, the way in (piece by piece, in memory) and the pictures out of it. |
| `vault/kindIcons.ts` | 6 | Private Vault › DOCUMENTS: the drawing of each kind. |
| `vault/model.ts` | 202 | What is written on the entry, without the parts nobody types. |
| `vault/SafeScene.tsx` | 26 | Private Vault › Files, with nothing in it yet: a picture, a page and a folder go into the safe, its door falls shut and the wheel turns. |
| `vault/Sheets.tsx` | 296 | The key for the day the password is forgotten. |
| `virus/Detail.tsx` | 88 | Virus Total › one file: what NEXUS saw in it, who else was asked and what they said, and what can be done with it. |
| `virus/InsideCard.tsx` | 46 | Virus Total › what lies in an archive: every file that can run with what was seen in it, and the field for the password of a locked one. |
| `virus/KeySheet.tsx` | 44 | Virus Total › the key of VirusTotal: where it comes from, and the field for it. |
| `virus/look.ts` | 85 | Virus Total on the page side: what the engine found (`virus.rs`), asked for while it works, and the files on their way to it. |
| `virus/scenes.tsx` | 85 | The drawings of Virus Total. |
| `virus/threats.ts` | 27 | Virus Total: the twenty kinds of bad things, each with its picture and one sentence that a person understands. |
| `VirusTotal.tsx` | 208 | Virus Total: files, folders and this computer looked through for viruses, trojans and miners. |

### Page: shared pieces

`application/frontend/src/components/`

| File | Lines | What it is |
|---|---:|---|
| `AboutModal.tsx` | 172 | The credits: a film in four parts through space, with its controls. |
| `ActionMenu.tsx` | 226 | The "more" button of a row. |
| `ActivityRing.tsx` | 34 | A ring like the Activity rings on a Mac or an Apple Watch, made for NEXUS: a soft track, a gradient arc with round ends that fills on a spring, and the end of the arc a little brighter so the direction reads at a glance. |
| `AiMarkdown.tsx` | 247 | The answers of NEXUS AI as text: titles, lists, tables, formulas, code to copy, save and try. |
| `AiOrb.tsx` | 35 | Ribbons of light that turn slowly around the sphere, and faster while it thinks. |
| `AiWidgets.tsx` | 369 | Pictures inside NEXUS AI answers. |
| `AsCode.tsx` | 27 | An address or a number as a QR code: the camera of the phone reads it, and nothing has to be typed there. |
| `Bits.tsx` | 10 | Short facts on one line ("10 cores, 3.9 GHz"): what there is no room for goes away whole, never half a number. |
| `CodeOptions.tsx` | 20 | What happens when a code arrives by mail or message. |
| `CoreGraph.tsx` | 171 | Every core as its own little history, like the CPU History window of Activity Monitor: one cell per core, the last `span` milliseconds as thin bars that rise from the bottom, the newest on the right,  |
| `CountryFlag.tsx` | 87 | Bundled country-flag assets (user-provided, ). |
| `CreditsFace.tsx` | 92 | The icons of the credits answer the hand: they grow when it comes near, like a Dock, lean towards it, give way when pressed and turn over when let go. |
| `creditsFilm.ts` | 228 | The clock of the credits. |
| `creditsShape.ts` | 31 | What the words of the credits (CreditsShow.tsx, credits.css), their clock (creditsFilm.ts) and the flight behind them (tool3d/cosmos.ts) have to agree on: how long a passage takes, when its light cros |
| `CreditsShow.tsx` | 130 | The words of the credits, over the flight through space (tool3d/cosmos.ts). |
| `DropAnywhere.tsx` | 178 | "What to do with it?" for everything that arrives and belongs to no page: files, a link or words let go or pasted anywhere, files and folders sent from Explorer, what was copied in another program. |
| `GlassLights.tsx` | 28 | The soft lights behind the glass theme. |
| `GlassUI.tsx` | 1731 | The shared pieces: GlassButton, GlassModal, ConfirmDialog, SegmentedGlassBar, page transitions and the error guard. |
| `LiveChart.tsx` | 690 | Live chart of one or more measurements over time. |
| `MediaTransport.tsx` | 384 | MediaTransport — custom video/audio playback controls wired to the real HTMLMediaElement state (no simulated playback, no fake buffering). |
| `Moment.tsx` | 140 | The moment when something ends: a small stage at the bottom of the window shows the file itself and what was done to it, in depth; a spark, a check, and it is drawn up into the island, which swallows it. |
| `MomentScenes.tsx` | 49 | The twelve scenes of Moment.tsx, one for each kind of work: the file itself, as a thing with a front, a back and a thickness, and what was done to it. |
| `motionKit.tsx` | 215 | Small shared helpers for motion: sizes that follow content, visibility, springs. |
| `NextSteps.tsx` | 38 | What to do next with a finished file: a few buttons under the newest one, and the same in every "more" menu. |
| `NexusSlider.tsx` | 383 | NexusSlider () — the shared continuous-slider architecture. |
| `NotificationPanel.tsx` | 90 | Comes in from the side of the bell and leaves the page usable behind it. |
| `PageHead.tsx` | 30 | The name of a tool, the same in the sidebar and on its page: also when you gave it a name of your own in Settings › Sidebar. |
| `PdfPages.tsx` | 94 | One page, drawn when it comes near the visible part of the list. |
| `QuickLook.tsx` | 106 | Look at a finished file without leaving the page. |
| `Rows.tsx` | 125 | Rows in one rounded box, with a title above and a remark below. |
| `sea.tsx` | 61 | The sea details (utils/sea.ts): compass, water, boat and flag, for every tool. |
| `Secret.tsx` | 17 | A field for a password, with an eye to look at it, and how long somebody would need to guess it. |
| `ShaderView.tsx` | 73 | One small fragment shader on a canvas: a light that lives. |
| `Shortcuts.tsx` | 50 | Every key that does something, on one sheet: the ones that work everywhere, then those of the tools that have their own. |
| `Showcase.tsx` | 91 | What a tool can do, shown instead of told: one small scene for each thing. |
| `showcaseScenes.tsx` | 334 | The small scenes of Showcase. |
| `showcaseTools.tsx` | 364 | The scenes of the tools that had none: NEXUS Security, ImgWorkshop, Transfers, the Download Manager, Temp Mail, Temp Number and NEXUS LIVE. |
| `SidebarNav.tsx` | 171 | The pages of the app. |
| `SmoothTest.tsx` | 117 | The smoothness test: about fifteen seconds in which NEXUS moves as it does every day, and every picture is counted. |
| `Spotlight.tsx` | 273 | Ctrl+K. Everything is reachable without the mouse: arrows move, Enter opens. |
| `Tips.tsx` | 101 | One small label for every element with a `title`. |
| `Waveform.tsx` | 51 | The sound itself, drawn: loud and quiet as they are in the file. |
| `WhenDone.tsx` | 60 | Beside the bell while something runs: what the computer does when everything is finished. |
| `Win.tsx` | 18 | A page that is one window, like Mail or Passwords on a Mac: a bar with the controls, then the panes. |
| `WindowLights.tsx` | 42 | True in the NEXUS window of Windows, where the buttons can move the window. |

### Page: Dynamic Island

`application/frontend/src/island/`

| File | Lines | What it is |
|---|---:|---|
| `codes.ts` | 61 | A code or a mail that arrives, told wherever one is: in the island with "Copy", and by the system when NEXUS is behind another window. |
| `engine.ts` | 333 | The engine of the island: what is shown, for how long, and what waits. |
| `Face.tsx` | 168 | A picture only once it is complete; until then, or if it never comes, the icon. |
| `index.ts` | 6 | The one island of the app. |
| `IslandView.tsx` | 343 | The island. The engine says what to show; here the springs take the black body from one size to the next. |
| `kinds.ts` | 62 | How each kind of message looks and how much it matters. |
| `Shape.tsx` | 34 | The black body. |
| `sources.ts` | 92 | What NEXUS itself tells the island: work that goes on, its end, the AI, the clipboard. |
| `spring.ts` | 79 | Springs as iOS describes them: `response` is how long one swing takes, `damping` 1 stops without going past, less goes past and comes back. |
| `TestBar.tsx` | 77 | Made-up messages, to see the island at work. |

### Page: state shared by several pages

`application/frontend/src/state/`

| File | Lines | What it is |
|---|---:|---|
| `activity.ts` | 187 | One thing NEXUS is working on, whatever module started it. |
| `activityLook.ts` | 17 | Second line of a row: what is happening, how fast, how long still. |
| `focus.ts` | 119 | The study timer: work, a break, work again. |
| `graphics.ts` | 71 | Which graphics card the app talks about. |
| `overview.ts` | 55 | The last reading of this computer, for Home and for the padlock in the sidebar. |
| `power.ts` | 49 | What happens to the computer when everything is finished: asked for once, here or in the search, and told by the engine. |

### Page: themes

`application/frontend/src/theme/`

| File | Lines | What it is |
|---|---:|---|
| `themeRegistry.ts` | 1523 | The four themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark: every colour and surface as CSS variables. |

### Page: styles

`application/frontend/src/styles/`

| File | Lines | What it is |
|---|---:|---|
| `access.css` | 58 | What the system asks for on top of the theme (Apple: Reduce Transparency, Increase Contrast), and the marks of the browser in the colours of the theme. |
| `ai.css` | 228 | NEXUS AI: one window, from the bar above to the bottom edge. |
| `analyzer.css` | 336 | the drawing of the computer |
| `answer.css` | 99 | An answer of NEXUS AI (components/AiMarkdown.tsx): text one reads for minutes, in every theme. |
| `buttons.css` | 282 | Every button is a piece of coloured glass, keeping its own colour. |
| `classic.css` | 56 | Apple Classic: the look of a Mac app. |
| `cleaner.css` | 211 | System Cleaner |
| `clip.css` | 49 | The scissors of the Converter (modules/files/ClipEditor.tsx): the film, its strip with two handles, the choices. |
| `count.css` | 349 | NX COUNT (modules/NxCount.tsx). |
| `credits.css` | 186 | The credits: a dark room in every theme, space behind (tool3d/cosmos.ts) and the words in front. |
| `documents.css` | 198 | Private Vault › DOCUMENTS (modules/vault/Documents.tsx). |
| `files.css` | 262 | Converter and Compressor: one bench for both |
| `font.css` | 18 | Inter (SIL Open Font License), inside the app: the same letters on every computer. |
| `glass.css` | 89 | Glassmorphism. |
| `home-widgets.css` | 730 | Home (modules/home/): the page the widgets lie on, their materials, and what is in them. |
| `home.css` | 268 | Home. Every size below follows the width of the page itself, not of the window: with the sidebar open and closed the same window is two layouts. |
| `humanizer.css` | 49 | Humanizer uses the current theme; a change is identified by markup as well as colour. |
| `imgworkshop.css` | 202 | NEXUS ImgWorkshop (modules/ImgWorkshop.tsx): a before/after viewer like Photos, and a poster editor laid out like Keynote: tools on top, canvas in the middle, inspector right. |
| `island.css` | 114 | The island. The parts of its body are moved and scaled by IslandView.tsx; nothing here may animate a width, a height or a place in the page. |
| `live-dock.css` | 23 | NEXUS LIVE over the other tools (modules/live/Dock.tsx): a film in a corner. |
| `materials.css` | 181 | The materials every page shares (glass that bends, corners like Apple's, digits that roll) and one drawing for each tool. |
| `media-stage.css` | 88 | Media Downloader: the stage with the link, the shelf of cards, and the cover while its file arrives. |
| `media.css` | 453 | Media Downloader. |
| `micro.css` | 210 | Small answers of the interface, the same on every page and in every theme. |
| `moment.css` | 179 | the moment when something ends (components/Moment.tsx) |
| `moves.css` | 207 | Every thing that comes into view does it in its own way. |
| `order.css` | 114 | System Cleaner › Tidy and Rename (modules/cleaner/TidyTab.tsx, RenameTab.tsx, Places.tsx). |
| `pages.css` | 616 | Rows in a box: Settings, Temp Mail, Temp Number, NEXUS LIVE, NEXUS AI |
| `pdf-write.css` | 154 | PDF Studio › Sign and write, Numbers, Password (modules/pdf/WriteTab.tsx, NumbersTab.tsx, LockTab.tsx). |
| `pdf.css` | 158 | PDF Studio: pages on the left, one column of choices on the right |
| `phone.css` | 53 | NEXUS on a phone: touch screens under 1024px, and above all the iPhone in Safari or from its Home Screen (`utils/phone.ts`, `platform.ts`). |
| `photo.css` | 91 | Image Editor › Photo (modules/imgworkshop/photo/). |
| `player.css` | 72 | The player (components/MediaTransport.tsx): glass over a film, the cover as the page for music. |
| `root.css` | 1580 | The theme variables and the shared surfaces (they were the second part of index.css). |
| `sea.css` | 53 | the sea details (components/sea.tsx) |
| `security-table.css` | 494 | NEXUS Security › Metadata, Clean, Extract, AI check: the table of files and what is said about them. |
| `security.css` | 130 | NEXUS Security (modules/Security.tsx): Hide, an editor like Preview's markup bar, and Lock, a sheet like the password fields of macOS. |
| `shared.css` | 172 | shared parts: live chart, rings, activity pill, search, dialogs |
| `shell.css` | 239 | The frame: the bar on the left, the bar above, the colour of each page. |
| `showcase.css` | 174 | Small scenes that show what a tool can do (components/Showcase.tsx). |
| `sidebar-editor.css` | 25 | Settings › Sidebar: rows like the list editors of iOS |
| `smooth.css` | 51 | The smoothness test fills the window, so that what is counted is what NEXUS really draws. |
| `study.css` | 187 | NEXUS AI › Study (modules/study/). |
| `tokens.css` | 35 | The measures of NEXUS. |
| `tool3d.css` | 21 | The 3D pictures of the tools (tool3d/). |
| `tools.css` | 198 | Kinds, the form, the code: three panes of one window. |
| `transfers.css` | 61 | Transfers: what goes out on the left, what became of it on the right. |
| `vault-codes.css` | 84 | Private Vault: 2FA codes, the check-up, the passwords before (modules/vault/Codes.tsx, Checkup.tsx). |
| `vault-door.css` | 83 | The hatch of the vault (modules/vault/Doors.tsx). |
| `vault-files.css` | 58 | Private Vault › FILES: the cards, the form for a new one, and one thing open. |
| `vault.css` | 223 | Private Vault |
| `virus.css` | 136 | Virus Total: the verdict on top, the nine places of a computer, one file and what everybody says about it. |
| `widgets.css` | 76 | Pictures inside NEXUS AI answers (components/AiWidgets.tsx). |

### Page: texts and data

`application/frontend/src/content/`

| File | Lines | What it is |
|---|---:|---|
| `credits.ts` | 97 | CREDITS: everything you can read or see there is in this file. |

### Page: types of what the engine sends

`application/frontend/src/types/`

| File | Lines | What it is |
|---|---:|---|
| `nexus.ts` | 1656 | Types of everything the engine sends to the page. |
| `sidebar.ts` | 68 | Your own sidebar: the order of the pages, their names and subtitles, the sections and their titles. |

### Page: small helpers

`application/frontend/src/utils/`

| File | Lines | What it is |
|---|---:|---|
| `archives.ts` | 4 | Names of files that hold others: ZIP and its relatives, and the first piece of one that was cut. |
| `around.ts` | 146 | The computer around the window. |
| `arrivals.ts` | 38 | How each tool comes in: one movement of the whole page, its own, that says what the tool does. |
| `ask.ts` | 113 | What a line written in the search can mean, before anything is looked up: a sum, a measure in another unit, the other names of a tool (English and Italian), and a word with one letter wrong. |
| `buttonFx.ts` | 252 | Button FX — per-button signature click animations (). |
| `card.ts` | 20 | Which graphics card draws this window, asked once: the driver tells it to a picture that is never shown. |
| `choices.ts` | 44 | Groups of choices (`role="radiogroup"`) under the keyboard, as in every Mac and Windows app: Tab goes into the group once, on the one that is chosen, and the arrows go from one to the next. |
| `copied.ts` | 26 | The button that copied something says so itself, in every tool: its icon turns into a check for a moment. |
| `deeds.ts` | 76 | Things one can do, each a part of some tool: found with Ctrl+K by what somebody would call them, in English and in Italian ("firmare un pdf", "togli lo sfondo", "spegni il computer quando hai finito"). |
| `drop.ts` | 97 | The drop of glass under the hand, on every slider of NEXUS: the ones of components/NexusSlider.tsx, every plain `<input type="range">`, and whatever else says `role="slider"`. |
| `finish.ts` | 96 | Something has really ended: a download, a conversion, a clean-up, a countdown. |
| `given.ts` | 57 | Files that are on this computer already: given from outside the window (right click › Send to, copied in Explorer) or made by another tool. |
| `handoff.ts` | 51 | Passes files or a link from one page to another inside the window, so a file dropped on Home is already loaded when the Converter opens. |
| `hardware.ts` | 86 | Names the way people say them: "Intel(R) Core(TM) i7-12700K CPU @ 3.60GHz" is an Intel Core i7-12700K. |
| `inTime.ts` | 74 | Sound and pictures together. |
| `lang.ts` | 15 | The words of NEXUS are English, and so are the names of days and months: with the language of the system one line said "Changed on 23 dicembre" and the next "Changed on 23 December". |
| `latex.ts` | 209 | A formula in LaTeX, as AIs write them, turned into MathML: the browser itself draws it, with fractions, roots and powers in their place. |
| `lean.ts` | 67 | Things that lean a little toward the pointer, near ones more than far ones. |
| `lettering.ts` | 13 | The text of a file in whatever alphabet it was saved: UTF-8, UTF-16, or the one of old Windows, which Excel still writes. |
| `links.ts` | 13 | The address in a piece of text, when the text is an address and nothing else. |
| `liquid.ts` | 433 | Liquid Glass: the edge of a small pane bends what passes behind it, as thick glass does. |
| `markdown.ts` | 212 | The text of an answer, cut into its pieces: titles, lists inside lists, tables, code, formulas; and a line of it into words, links and signs. |
| `missing.ts` | 22 | A piece of the page that did not arrive. |
| `motion.ts` | 65 | The one answer to "may this move?". |
| `next.ts` | 50 | What makes sense next with a file, whichever tool it comes from: one list for Home, for finished jobs, for the library and for the search. |
| `ocr.ts` | 81 | OCR in the page with Tesseract (tesseract.js), Italian and English, fully offline: the engine and the language data are in public/ocr. |
| `offer.ts` | 20 | Something arrived that belongs to no page yet: files or a link let go or pasted anywhere, files sent from Explorer. |
| `pace.ts` | 243 | The rhythm of the screen, and how much of it a drawing may take. |
| `pdfRenderer.ts` | 199 | Has: RenderedPageThumbnail, HighDpiRenderedPage, loadPdfDocument, renderPdfPageThumbnail, renderPdfPageHighDpi, parsePageRangeSpec |
| `phone.ts` | 5 | NEXUS opened from a phone, through the address of the computer on the Wi-Fi, and not inside its own window on the computer. |
| `places.ts` | 8 | A File that stands for a file of this computer: its place is known, so its bytes need not pass through the window. |
| `platformDetect.ts` | 229 | Returns `true` only when `rawInput` contains a valid HTTP(S)/domain host explicitly followed by `/` (e.g. |
| `pointerLight.ts` | 643 | What answers the hand, once for the whole window: - a pressed button is held in a lens, that bends its edge and leans to the finger (`.nx-press`); - every button is told what kind of glass it is (`dat |
| `poll.ts` | 45 | Asks the engine again and again while something goes on. |
| `power.ts` | 18 | Plugged in or on battery: on battery what only decorates rests sooner, and the small graphics card is asked for. |
| `restart.ts` | 23 | NEXUS closes and opens again by itself. |
| `reveal.ts` | 45 | Changes the look of the whole window: the new one opens as a circle from the place that was clicked. |
| `sea.ts` | 31 | The sea details: a compass while something is looked for, water that rises while something is made, a small boat on the way there, a flag where it lands. |
| `settledMoment.ts` | 32 | A job of the engine that has ended (state/activity.ts), as a moment to look at. |
| `smooth.ts` | 97 | Is NEXUS smooth on this computer? |
| `sparks.ts` | 117 | Small light, drawn on a canvas: the sparks of a finished job, and the fireworks of a day that has come. |
| `speak.ts` | 79 | Reads a text aloud with the voices of this computer. |
| `system.ts` | 32 | Notifications of the system: only after the person allowed them, and only said to be shown when the system says so. |
| `there.ts` | 16 | Something for an element that is about to come: done as soon as it is on the page. |
| `upright.ts` | 62 | Pictures that a window does not show as they are. |
| `zoom.ts` | 20 | A window that grows out of the picture that was pressed, and goes back into it. |

### Page: living scenes of the Home

`application/frontend/src/livingArt/`

| File | Lines | What it is |
|---|---:|---|
| `laEngine.ts` | 951 | Living Art engine (/core, NVT integration). |
| `laSettings.ts` | 94 | What was chosen for Living Art, kept in this window's storage. |
| `laTypes.ts` | 132 | NEXUS PROJECT HOMING — Living Art type contracts. |
| `laUtils.ts` | 361 | Living Art shared procedural utilities — seeded RNG, value noise, glow sprites, starfields and theme-aware backdrop painting. |
| `LivingArtStage.tsx` | 279 | Living Art: one pane with round corners, and nothing around it. |
| `nvt/nvt3d/common.ts` | 159 | NVT-3D shared helpers () — starfields, sprite textures, disposal and camera-rig math used by every 3D scene. |
| `nvt/nvt3d/glsl.ts` | 70 | NVT-3D shared GLSL chunks () — compact, WebGL1-compatible GLSL used by the procedural scene shaders. |
| `nvt/nvt3d/jellyfish3d.ts` | 472 | NVT-3D reference scene — Jellyfish (). |
| `nvt/nvt3d/moon3d.ts` | 351 | NVT-3D scene — Moon (). |
| `nvt/nvt3d/nvt3dEngine.ts` | 328 | NVT-3D engine owner () — the single WebGL2 renderer for the Home stage. |
| `nvt/nvt3d/planets3d.ts` | 380 | NVT-3D scene — Planets (). |
| `nvt/nvt3d/sun3d.ts` | 341 | NVT-3D scene — Sun (). |
| `nvt/nvtChoreo.ts` | 403 | NVT choreography engine () — the phase-based visual choreography state machine (§23.1). |
| `nvt/nvtMoods.ts` | 134 | NVT mood system () — a small, expressive library of coordinated visual languages. |
| `nvt/nvtPhaseGraphs.ts` | 888 | NVT phase graphs () — the authored per-scene choreography data (§24). |
| `nvt/nvtTypes.ts` | 206 | NVT — NEXUS VISUAL TECHNOLOGY () — core type contracts. |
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
| `scenes/textureKit.ts` | 571 | Living Art texture kit — procedurally generated, horizontally-wrapping textures for celestial bodies and clouds. |
| `scenes/whale.ts` | 251 | Living Art — Humpback. |
| `worlds/blackhole.ts` | 203 | Black hole: every pixel follows its own ray of light on the curved path that a mass bends (Schwarzschild, radius 1), so the ring, the far side of the disc seen above and below, and the brighter side t |
| `worlds/clockwork.ts` | 463 | Clockwork: the works of a watch that is right. |
| `worlds/kit.ts` | 669 | What every world of Living Art is built with: the contract, the real sky of this moment, ground, falling things, light, and an animal that lives in the scene. |
| `worlds/list.ts` | 33 | The worlds of Living Art: scenes made in real 3D, each in its own file and loaded only when it is chosen. |
| `worlds/plants.ts` | 69 | Trees shared by the worlds: pines, each a trunk and tiers of drooping boughs, drawn in one go. |
| `worlds/wolf.ts` | 154 | Wolf: a ridge of snow, pines and hills behind, the real moon of tonight. |

### Engine (Rust): all the work

`application/backend/nexus-core/src/`

| File | Lines | What it is |
|---|---:|---|
| `activity.rs` | 417 | everything NEXUS is working on right now, in one list. |
| `ai.rs` | 5238 | NEXUS AI: talks to Ollama, keeps the conversations, streams the answers, gives the thinking its own room and stops it when it goes in circles. |
| `analyzer.rs` | 4221 | PC Analyzer: processor, memory, disks, graphics cards and temperatures, the programs that start with the computer, and the speed test. |
| `archives.rs` | 532 | archives for the converter: ZIP, TAR and 7Z, unpacked safely and repacked without reading whole files into memory. |
| `calc.rs` | 1485 | NEXUS AI's sums, read the way people write them: "3,5 * 2", "1.250 + 750", "il 15% di 240", "radice quadrata di 144", "media di 7, 8 e 6". |
| `cleaner.rs` | 6531 | System Cleaner: finds caches, leftovers, duplicates and big folders, moves them to the Recycle Bin and can bring them back. |
| `clip.rs` | 431 | A film, a sound or a picture before it is converted: how it looks (a strip of small pictures, its wave, one single moment) and what is changed on the way: only a piece of it, its size, its turn, its s |
| `clipboard.rs` | 419 | passwords on the clipboard. |
| `code_audit.rs` | 538 | A reading of code that does not run it: quotes and brackets that are never closed, and the few mistakes that are mistakes for sure. |
| `compressor.rs` | 3151 | Compressor: smaller pictures, videos and PDFs, and folders packed into a ZIP on every core. |
| `converter.rs` | 1637 | File converter. |
| `copies/tests.rs` | 343 |  |
| `copies.rs` | 841 | A whole copy of NEXUS in one locked file: countdowns, the vault, chats, lists, pictures, settings and the keys of your services. |
| `count/calendar.rs` | 1180 | NX COUNT: dates from elsewhere, and out again. |
| `count/clocks.rs` | 98 | How far a clock is from UTC, with what countries decided after the time zones of chrono-tz were printed (IANA 2025b): taken from IANA 2026f. |
| `count/movies.rs` | 389 | NX COUNT: films, from the official API of TMDB (developer.themoviedb.org) and nothing else. |
| `count/when.rs` | 423 | NX COUNT: from a date on paper to a moment in time. |
| `count.rs` | 1052 | NX COUNT: countdowns to the dates the user chooses. |
| `db/repair.rs` | 351 | A damaged database (a power cut, a full disk, a dying drive) must not close NEXUS for ever. |
| `db.rs` | 746 | The SQLite database: opening it, its tables, and the log of notifications. |
| `disk.rs` | 210 | How much room a disk still has, asked before something large is written. |
| `documents.rs` | 745 | text, tables, Word files and simple PDF pages for the converter. |
| `downloader.rs` | 2304 | Download Manager: the queue, pause and resume, speed limit, schedule and the SHA-256 of each file. |
| `error.rs` | 365 | The one error type of the engine, and how it is sent to the page. |
| `ffmpeg.rs` | 606 | one way to look into media files and to run FFmpeg. |
| `fit.rs` | 370 | Compressor › "At most": a film, a picture or a PDF made to fit under a given weight, as good as it can still be. |
| `gallery.rs` | 237 | Anonymous post enumeration. |
| `given.rs` | 299 | Files that somebody gives to NEXUS from outside its window: right click › Send to › NEXUS, files let go on its icon, files copied in Explorer. |
| `gpu_counter.rs` | 758 | Load of every graphics card on Windows, each one on its own. |
| `home.rs` | 388 | Home: its pages, the widgets that lie on each one, how they look, and the pictures you put there. |
| `hotkey.rs` | 88 | The keys that open NEXUS from any program: "Ctrl+Alt+N". |
| `humanizer.rs` | 756 | Local prose editing with a literal preservation check. |
| `inspect/ai/code.rs` | 742 | Code. The same two kinds of signs as for texts: what only a chat leaves behind, and habits (comments, names, spaces, empty lines) measured against thousands of files of people and of models, in eight languages. |
| `inspect/ai/file.rs` | 239 | A whole file: a picture is looked at as a picture, code as code, a document as its words and every picture in it. |
| `inspect/ai/mark.rs` | 164 | The invisible mark that the open picture models write into what they draw (the `invisible-watermark` way: Stable Diffusion 1 and 2, SDXL, FLUX, InvokeAI). |
| `inspect/ai/mod.rs` | 116 | AI check: what in a text, a piece of code or a picture is known to come from machines more often than from people, and what is known to come from people. |
| `inspect/ai/picture.rs` | 250 | Pictures. Where a picture comes from is read, never guessed from how it looks: a checked seal, what the program wrote into the file, the invisible mark of the open models, the name, the data of a camera. |
| `inspect/ai/text.rs` | 599 | Texts. Two kinds of signs, kept apart: leftovers that only a machine leaves (its own words about itself, the numbers of its sources), and the way of writing, measured against thousands of texts of people and of models. |
| `inspect/ai/words.rs` | 262 | Words, sentences and languages, for the check of texts. |
| `inspect/archive.rs` | 239 | Archives: what is in them, without unpacking anything. |
| `inspect/c2pa.rs` | 637 | Sealed provenance (C2PA, "Content Credentials"): who signed the picture, with what it was made, and whether it is still the picture that was signed. |
| `inspect/cbor.rs` | 190 | CBOR, as much of it as sealed provenance uses. |
| `inspect/clean/document.rs` | 709 | Taking data out of PDFs, Office documents, archives, drawings and text. |
| `inspect/clean/media.rs` | 626 | Taking data out of films and sounds. |
| `inspect/clean/mod.rs` | 464 | A copy without the data you choose, and the proof of it: the copy is read again from nothing, the picture is compared with the one before, and the whole file is searched for the words that were taken out. |
| `inspect/clean/picture.rs` | 447 | Taking data out of pictures. |
| `inspect/desk.rs` | 1025 | The table of NEXUS Security. |
| `inspect/exif.rs` | 350 | What the camera wrote (EXIF), put into words. |
| `inspect/extract/file.rs` | 1271 | What is in one of your files: words by page, headings, tables, links, pictures, files inside it, codes to scan. |
| `inspect/extract/mod.rs` | 7 | Data Scraper: what is in a file or on a public page, in an order a program can use. |
| `inspect/extract/patterns.rs` | 126 | Things with a shape of their own in a text: addresses, numbers of telephones, dates, amounts, accounts. |
| `inspect/extract/web.rs` | 1222 | One public page, looked at the way a polite visitor would: first what the site allows (robots.txt), then the page, once, with our name on the door. |
| `inspect/found.rs` | 355 | What is found in a file, in the shape the page shows: single fields, and the four things that matter most (when, with what, by whom, where). |
| `inspect/iptc.rs` | 147 | What newspapers write into photos (IPTC, inside a Photoshop block): who, where, what for. |
| `inspect/kind.rs` | 348 | What a file really is: from its first bytes, never from its name. |
| `inspect/look.rs` | 201 | One file, looked at whole: what it really is, its print, and everything that is written in it. |
| `inspect/media.rs` | 974 | Films and sounds: what is written in them, never what is seen or heard. |
| `inspect/mod.rs` | 27 | NEXUS Security › Metadata, Clean, Extract, AI check: what files say about you, taken out of them when you want. |
| `inspect/office.rs` | 484 | Word, Excel, PowerPoint, OpenDocument, EPUB, and the older Office files: who wrote it, for whom, how long, and what was left inside. |
| `inspect/parts.rs` | 408 | The parts a picture file is made of. |
| `inspect/pdf.rs` | 273 | PDF: the properties, the sheet of XMP, what is hidden, and what is left over from before. |
| `inspect/photo.rs` | 636 | Pictures: what is written in them besides the picture. |
| `inspect/places.rs` | 148 | The nearest town to a point, without a connection: 144 563 places of the world with their region and country. |
| `inspect/report.rs` | 373 | What was found, as a file to keep or to give to somebody. |
| `inspect/text.rs` | 320 | Text, web pages, drawings and code: how it is written, who says to have written it, and what cannot be seen in it. |
| `inspect/tiff.rs` | 445 | Takes fields out of a block of camera data (EXIF, or a TIFF and the raw photos made like one) without moving anything else: the entry disappears from its list and its bytes become zeros. |
| `inspect/xmp.rs` | 359 | XMP: the sheet of paper that programs keep inside pictures, PDFs and films. |
| `lib.rs` | 3588 | The engine as one object (`NexusEngine`): it starts every part and answers every command of the page in `dispatch`. |
| `live_record.rs` | 682 | NEXUS LIVE, with FFmpeg: a channel filmed now or when a programme begins, as it comes and without encoding it again; and a channel handed to the page in the one form every browser plays, when its own  |
| `live.rs` | 2667 | NEXUS LIVE — Part B. |
| `logging.rs` | 122 | Logs of the engine, with passwords, keys and recovery keys removed before writing. |
| `many.rs` | 442 | One file over several connections. |
| `media_engine.rs` | 696 | the tools behind the Media Downloader, managed in one place. |
| `media_extras.rs` | 373 | Media Downloader, what can be asked beside the quality: only a piece of a video, its subtitles, one file for each chapter. |
| `media_jobs.rs` | 1116 | job control and format facts for the Media Downloader. |
| `media_runner.rs` | 2350 | lifecycle of a media download: queue, run, cancel, retry, library. |
| `media.rs` | 3425 | Media Downloader, reading side: what a link contains (formats, playlists, subtitles), through yt-dlp, kept ten minutes so the download does not read it again. |
| `names.rs` | 120 | Names of files that come from outside: an address, a server, a mail, a title. |
| `nearby.rs` | 426 | Files handed to a phone, or to any device, on the same Wi-Fi, and taken from it. |
| `netspeed/tests.rs` | 97 |  |
| `netspeed.rs` | 333 | PC Analyzer › Speed › Internet: how fast the line is down and up, how quickly it answers, and how quickly it still answers while it is full. |
| `ocr_layer.rs` | 385 | Searchable PDFs: puts the words read by OCR (in the page, with Tesseract) under the original pages as invisible text, so the PDF can be searched, selected and copied while every page looks exactly as before. |
| `omnibrain_chemistry.rs` | 222 | Table-based neutral-formula calculator. |
| `omnibrain_network.rs` | 177 | Purely local network arithmetic and POSIX mode translation. |
| `omnibrain_picture.rs` | 216 | What NEXUS measures by itself in the pictures of a question: their size, the QR codes in them, how light and dark they are, and what changes between two. |
| `omnibrain_policy.rs` | 2316 | NEXUS OMNIBRAIN — DYNAMIC RESPONSE INTELLIGENCE POLICY ENGINE () Implements the "Dynamic Response Intelligence" engineering master prompt (REISON VISION) as REAL internal behaviour, not prompt-only ch |
| `omnibrain_router.rs` | 1007 | NEXUS AI: chooses the model and the tools for a question, keeps the remembered facts, and checks how much memory the computer has free. |
| `omnibrain_tools.rs` | 2003 | NEXUS AI's exact tools (calculator, dates, letters of a word, JSON, units, code reading and more). |
| `omnibrain_verifier.rs` | 657 | NEXUS AI: compares the answer with what the tools computed, and marks it checked, corrected or written by the model alone. |
| `oneshot.rs` | 211 | One question, one JSON answer, from the model chosen in NEXUS AI (the local one, or one of your AIs with the others as backups). |
| `online.rs` | 93 | Is there a way to the internet right now, and does every megabyte cost? |
| `order/tests.rs` | 161 |  |
| `order.rs` | 548 | System Cleaner › Tidy and Rename: puts the files of one folder into folders, or gives many files new names. |
| `pages.rs` | 688 | A text with headings, lists, tables and code (Markdown, as NEXUS AI writes it) as a Word file or a PDF: for a conversation, the questions of Study, a report. |
| `pdf_lock.rs` | 263 | PDF Studio › Password: a PDF only who knows the password opens (AES-256, the strongest a PDF has), and a copy without it for who knows it. |
| `pdf_studio.rs` | 2921 | PDF Studio: join and cut, pictures to PDF, PDF to pictures, smaller PDFs, watermark and removal of hidden details. |
| `pdf_write/tests.rs` | 157 |  |
| `pdf_write.rs` | 765 | PDF Studio › Sign and write: words, drawings, signatures and the fields of a form, exactly where they were put on the screen. |
| `phone.rs` | 276 | Use NEXUS from a phone on the same Wi-Fi. |
| `photo/tests.rs` | 139 |  |
| `photo.rs` | 531 | Image Editor › Photo: light, colour, filters and crop of a photo. |
| `pictures.rs` | 1163 | opening a picture the way it is meant to be seen. |
| `play.rs` | 180 | While a game fills the screen NEXUS steps back. |
| `player.rs` | 64 | A film that is opened from NEXUS in VLC. |
| `power.rs` | 514 | The computer while NEXUS works. |
| `programs/tests.rs` | 61 |  |
| `programs.rs` | 256 | PC Analyzer: one running program, closed the way its own cross does it, or ended when it no longer listens. |
| `qr/bars.rs` | 356 | Bar codes. The ones of shops (EAN), of cartons (ITF-14), of pallets (GS1-128) and the free one (Code 128), with their check digit counted here; and everything that is no QR code but comes before a cam |
| `qr/contents.rs` | 217 | What goes into a code: a date for the calendar, a ready message, a bank transfer. |
| `qr/many.rs` | 453 | Many codes at once: from a list, from a table, or counted up ("{A..C}-{01..24}" for the places of a shelf). |
| `qr.rs` | 1991 | QR Studio: makes QR codes, reads each back to check it, reads codes from pictures, and keeps the list. |
| `quantities.rs` | 322 | Quantities worked out together: "12 kWh / 350 W" is 34 hours and a bit, "100 km / 80 km/h" is 1 h 15 min, "2 m × 3 m" is 6 m². |
| `readings.rs` | 717 | what the machine says about itself: memory modules, programs and, on Windows, processor layout, network traffic, graphics cards and firmware. |
| `science/bio.rs` | 87 | Biology: DNA and RNA sequences — complement, transcription, translation with the standard genetic code (NCBI translation table 1), GC content. |
| `science/chem.rs` | 695 | Chemistry: balancing, moles and grams, ideal gas, pH of strong acids and bases, dilution, element facts. |
| `science/daily.rs` | 426 | Questions of every day with one formula behind them: how long a battery lasts and what is left in it, what something consumes and costs, how long a download takes, how long a satellite needs for a tur |
| `science/data.rs` | 364 | Reference data (data/science/*.json) and the lookup tool for constants, materials, planets, the Mohs scale and the layers of the Earth. |
| `science/field.rs` | 157 | The field a question belongs to, and how somebody of that field answers. |
| `science/it.rs` | 665 | Computing and defensive security: identify and compute hashes, decode a JWT (without trusting it), estimate the strength of your own password, ports, HTTP codes, CVSS v3.1 base scores and regular expressions. |
| `science/math.rs` | 1420 | Maths: equations of degree 1-4, linear systems up to 4×4, symbolic derivatives, integrals of polynomials and basic functions, exact fractions. |
| `science/mod.rs` | 755 | Exact science tools for NEXUS AI. |
| `science/phys.rs` | 797 | Physics, electrical, mechanics, logistics, Earth science and astronomy formulas. |
| `science/review.rs` | 241 | Senior review: after a technical answer, the same local model reads its draft again as a senior reviewer, against the verified tool results. |
| `science/tests.rs` | 479 |  |
| `screens.rs` | 152 | The screens of this computer: how many pictures a second Windows sends to each, and how many it could show at the same size. |
| `security.rs` | 1044 | NEXUS Security › Lock: files and folders sealed with a password (and, if you want, a key file) into one `.nxsafe` file. |
| `services.rs` | 485 | Your own AI services for NEXUS AI ("My AIs"): any OpenAI-compatible API — NVIDIA, OpenRouter, Groq, Mistral, OpenAI, Gemini, xAI, DeepSeek, Together, Ollama or a custom address. |
| `settings.rs` | 806 | Settings: the saved choices of the user, with their limits checked. |
| `smooth.rs` | 253 | A video that has been downloaded is looked at before anybody is told that it is ready. |
| `sponsorblock.rs` | 192 | User-controlled yt-dlp chapter marking or removal, restricted to YouTube video jobs. |
| `study/ask.rs` | 172 | What NEXUS asks a model for Study, and what of its answers is kept: only what is in the notes. |
| `study/memory.rs` | 93 | When a question comes back: FSRS-6, the open method (MIT, Open Spaced Repetition) that Anki uses too, with its published numbers. |
| `study/mod.rs` | 751 | NEXUS AI › Study: notes, a PDF or a photo become questions, asked one at a time. |
| `study/plain.rs` | 240 | Questions made without any AI, from what notes always have: definitions, lists, dates and numbers, words that come back often. |
| `study/tests.rs` | 181 |  |
| `study/words.rs` | 204 | What a sentence is about, and whether two say the same: without a model, so that Study also works with none. |
| `tempmail/blocklist.rs` | 208 | Disposable-Domain Blocklist Radar Embeds a snapshot of the widely-replicated open-source disposable email domain blocklist (11,098 entries, snapshot of `disposable-email-domains/disposable-email-domai |
| `tempmail/keyring.rs` | 443 | OS-Backed Secret & Session Credential Vault for TEMP MAIL. |
| `tempmail/mime.rs` | 690 | Untrusted RFC 5322 / 2045 / 2047 MIME Parser for TEMP MAIL. |
| `tempmail/mod.rs` | 2944 | TEMP MAIL Core Engine (`REISON VISION`). |
| `tempmail/models.rs` | 242 | Temp Mail: the shapes of mailboxes, messages and codes shared by the other files. |
| `tempmail/otp.rs` | 911 | Smart Contextual OTP & Confirmation Link Detection Engine. |
| `tempmail/providers.rs` | 3962 | Multi-Provider Temporary Email Abstraction, Circuit Breakers, Rate Limiters, and Verified 2026 Provider Adapters (`Mail.tm`, `DropMail.me`, `Guerrilla Mail`, `Mail.gw`, and Opt-In `Maildrop.cc`). |
| `tempmail/security.rs` | 746 | Defense-in-Depth HTML5 AST Email Sanitizer & Remote Tracker Blocker. |
| `tempmail/waiting.rs` | 160 | Somebody waits for a mail: the engine looks by itself, whatever page or program is in front. |
| `tempnumber/mod.rs` | 1748 | TEMP NUMBER — free public-SMS aggregator manager. |
| `tempnumber/models.rs` | 151 | TEMP NUMBER — free public-SMS aggregator DTOs. |
| `tempnumber/sources.rs` | 682 | TEMP NUMBER — free public SMS sources (adapters). |
| `tempnumber/tests.rs` | 1078 | Temp Number (free public-SMS aggregator) tests — mock sources, no real network. |
| `tempnumber/wait.rs` | 138 | Waiting for one message among those for everybody else. |
| `transfers/jobs.rs` | 446 | Persistent transfer jobs; live counters and cancellation handles are process-local. |
| `transfers/parcel.rs` | 206 | One file out of many: a ZIP of what was chosen or, with a password, one locked file (`security.rs`: any browser opens it, and nobody on the way can read it, not even the names). |
| `transfers.rs` | 456 | Streaming file delivery to Litterbox and Pixeldrain; no credentials in transfer records. |
| `units.rs` | 469 | NEXUS AI's units: "converti 100 km/h in m/s", "quanti cm sono 6 ft?", "30 gradi celsius in fahrenheit", in Italian and English. |
| `unpack/outside.rs` | 398 | What NEXUS does not read itself (RAR, ISO, CAB, archives cut into pieces, kinds nobody meets any more) through a program the computer has: 7-Zip or WinRAR when somebody installed them, else the tar th |
| `unpack.rs` | 1129 | What is in an archive, and all or some of it taken out: ZIP, 7Z, TAR (also packed with GZ, BZ2 or XZ), one packed file, and with the help of other programs of the computer (`outside`) RAR, ISO, CAB an |
| `vault/codes.rs` | 416 | Private Vault: the codes with six numbers that change every thirty seconds (2FA, RFC 6238). |
| `vault/documents.rs` | 1006 | Private Vault › DOCUMENTS: identity cards, passports and the like, with their pictures. |
| `vault/files.rs` | 681 | Private Vault › FILES: pictures, files and whole folders, each with a title, a name and a description. |
| `vault/leaks.rs` | 181 | Private Vault: are my passwords in the list of known leaks? |
| `vault.rs` | 3430 | Private Vault: key from the password with Argon2id, each entry sealed with XChaCha20-Poly1305, recovery key, automatic lock, copies and import. |
| `virus/cases.rs` | 467 | More than a hundred things that lie in the Downloads of somebody who tries out a lot, each with the answer it must get. |
| `virus/defender.rs` | 96 | Virus Total › Windows Defender, asked to look at one place and to touch nothing (`-DisableRemediation`). |
| `virus/inside.rs` | 308 | Virus Total › what lies in an archive. |
| `virus/judge.rs` | 274 | Virus Total › who is believed. |
| `virus/online.rs` | 230 | Virus Total › who else knows this file. |
| `virus/places.rs` | 532 | Virus Total › Check this PC: the places where viruses, trojans and miners settle down. |
| `virus/signs.rs` | 615 | Virus Total › what a file shows by itself, without running it and without the internet: what it really is, what its name hides, and the words that only a miner, a downloader or a locker has a reason to hold. |
| `virus/tests.rs` | 182 |  |
| `virus/threat.rs` | 52 | Virus Total › what kind of thing it is, in the words of the antiviruses. |
| `virus/trust.rs` | 100 | Virus Total › who signed a program. |
| `virus.rs` | 811 | Virus Total: is this file, this folder or this computer carrying something bad? |
| `vitals/tests.rs` | 51 |  |
| `vitals.rs` | 268 | PC Analyzer › Health: how worn the drives and the battery are. |
| `weather.rs` | 263 | The weather of a place you choose, for Home. |

### Program (Rust): local server and Windows window

`application/backend/nexus-host/src/`

| File | Lines | What it is |
|---|---:|---|
| `main.rs` | 2160 | The NEXUS program: starts the engine, serves the page and its addresses on 127.0.0.1, and on Windows opens the window (`win32_webview.rs`). |
| `nearby.js` | 118 | The page a phone opens: nearby.html. |
| `nearby.rs` | 153 | The pages a phone opens after it scanned the code of Transfers › Nearby. |
| `win32_around.rs` | 259 | What Windows does for NEXUS outside its page: the keys that open it from any program, its place in the "Send to" menu of the files, the files that a second start hands to the first one, and waiting fo |
| `win32_webview.rs` | 2956 | Native Win32 + WebView2 COM Desktop Window for NEXUS on Windows 11. |

### Tests in a real browser

`qa/`

| File | Lines | What it is |
|---|---:|---|
| `access.mjs` | 59 | What the system can ask for: less transparency, more contrast, the high-contrast colours of Windows, and no button inside another button. |
| `ai_store.mjs` | 69 | What NEXUS AI keeps on the page (api/aiService.ts), without a browser and without a model: answers that come late, a stop, a line that breaks, two settings changed at once. |
| `ai_text.mjs` | 108 | How an answer of NEXUS AI is read (utils/markdown.ts, utils/latex.ts) and drawn (components/AiMarkdown.tsx): numbered lists that go on counting, lists inside lists, tables, prices that are not formulas, formulas that are. |
| `ai_widgets.mjs` | 98 | NEXUS AI widgets: an answer with every widget, one with broken JSON and one with a wrong shape. |
| `analyzer.mjs` | 22 | PC Analyzer and the graphics tile of Home with a laptop that has two cards (made-up readings). |
| `around.mjs` | 243 | The computer around NEXUS: files sent to it from outside, what was copied elsewhere, paste anywhere, the keys that open it, the computer that goes off when everything is finished, and a game that fills the screen. |
| `bars.mjs` | 22 | The bar at the top of every page: nothing in it lies on its neighbour, at any width. |
| `broken.mjs` | 24 | Every page when the engine does not help: it refuses everything, answers after seconds, says nothing useful, dies and comes back. |
| `built.mjs` | 23 | What the build takes away from the styles. |
| `calendars.mjs` | 101 | NX COUNT and calendars: dates in from a calendar, contacts, a table, an address and a code; a calendar file out, read by another program (python icalendar and recurring_ical_events) that has to find t |
| `clean_real.mjs` | 37 | own files need a second yes |
| `clip.mjs` | 91 | Converter and Compressor, the scissors: a piece of a film, smaller, faster, turned; several files as one; a GIF; a photo turned and made smaller; and "at most so many MB". |
| `codes.mjs` | 55 | Temp Mail and Temp Number: a code finds the person wherever they are. |
| `computer.mjs` | 30 | PC Analyzer: the speed of the internet against a line that is known, a program closed or ended, and what drives and battery say. |
| `copies.mjs` | 144 | Settings › Copies: everything in one locked file, put back here and on another computer, and back again. |
| `count.mjs` | 288 | NX COUNT through the real engine: adds every kind by hand, finds a film (qa/mock_tmdb.mjs in the place of TMDB), changes, copies, pins, orders, searches, deletes; the clock, the moment itself with its |
| `credits_film.mjs` | 39 | The whole film of the credits in 3D, picture by picture, with a clock the test moves: no flash, no black picture, no jump, neither when it runs by itself nor when the parts are pressed one after the o |
| `credits_life.mjs` | 118 | The credits as a thing that lives: opened again and again, paused, hidden, pressed like mad, resized, without 3D, without its pictures, with the graphics card taken away. |
| `credits_path.mjs` | 43 | The flight of the credits as numbers, without a graphics card and in a few seconds: tool3d/cosmos.ts itself, asked where everything is. |
| `credits_stills.mjs` | 18 | The four standing pictures of the credits (application/frontend/public/credits/scene-N.webp and -gold), drawn by the 3D itself, whole and in full quality however slow this computer is: seen while the  |
| `credits.mjs` | 25 | Verify the editorial sequence, keyboard controls and actual visible dimensions of the original logos. |
| `css_order.mjs` | 28 | Rules for a narrow window that a later rule for every width takes back: the page is right in a large window and broken in a small one. |
| `deeds.mjs` | 75 | The search as a list of things to do (utils/deeds.ts): how people would ask for each, in Italian and in English, and that every one of them really opens its part of the tool. |
| `demo_around.mjs` | 46 | Made-up answers for what is around NEXUS: copies of it, the computer that goes off by itself, the screens, what was copied, given and paired. |
| `demo_data.mjs` | 97 | Made-up answers for mail, numbers, TV and chat. |
| `demo_record.mjs` | 27 | Writes demo_answers.json: what a fresh NEXUS answers to every page. |
| `demo_security.mjs` | 31 | The answers of NEXUS Security for the demo, asked once of the real engine with the files of files.mjs, whose data belong to nobody. |
| `dl_more.mjs` | 48 | Download Manager: every file of a page, a line that breaks and comes back, a busy server, a folder of one's own, which one is next. |
| `dl_real.mjs` | 31 | browser button |
| `documents.mjs` | 255 | Private Vault › DOCUMENTS through the real engine: new documents with pictures and a PDF, facts, zoom, order, replace, remove, search, groups, expiry, the countdown it may make, export with its warnin |
| `drops_real.mjs` | 23 | Sliders that only come with a file or a safe: cutting a film, the image editor, the watermark, comparing two pictures, a password. |
| `drops.mjs` | 27 | A file or a link let go on any page: the page that takes files takes them, everywhere else NEXUS asks what to do, and the browser never opens the file in place of NEXUS. |
| `engine_fuzz.mjs` | 51 | Every command of the engine with bad values: letters that take more than one byte, huge and negative numbers, wrong kinds, files that are not there, broken files. |
| `engine_known.mjs` | 54 | Second half of engine_fuzz: requests that work, then the same with one thing wrong at a time, at any depth; then broken files of every kind through every tool. |
| `explain_test.mjs` | 19 | The words for a download that went wrong, and the small rules of the page (links, sizes, groups). |
| `faces.mjs` | 71 | Every widget of Home in each of the sizes it is offered in, and in its smallest one, empty and full: nothing is cut by its edge, nothing goes out of it, nothing lies on something else, and its own wor |
| `fakepc.mjs` | 47 | Answers the analyzer's questions the way a Windows gaming PC would. |
| `files_real.mjs` | 74 | The converter and the compressor, used like a person would, against the real engine. |
| `files.mjs` | 107 | Files made here, with data that belong to nobody, for the tests of NEXUS Security. |
| `glass.mjs` | 57 | The glass of every button is that of the button as it is NOW: not the one it wore before it was pressed, nor a colour caught half-way through a change (a row of files that was no longer chosen stayed  |
| `hand.mjs` | 163 | The hand: every button is glass, no light follows the pointer, a pressed one is held in a lens, the picture of Living Art does not get brighter, and the password of the vault is beads that never say what they stand for. |
| `hard.mjs` | 63 | Every page with data that is right but awkward: very long names without a space, letters that go from right to left, emoji, enormous numbers, empty texts. |
| `humanizer.mjs` | 79 | English/Italian edits go through the real local-model client. |
| `imgworkshop.mjs` | 112 | NEXUS ImgWorkshop through the real host: the background of a made-up photo goes away with the real model (shipped in the app, no internet), the slider, export, the cutout sent to Poster Studio; there  |
| `island.mjs` | 48 | The island: first its engine alone with a clock of our own, then the real page. |
| `late.mjs` | 54 | The engine answers late, in another order, or not at all, and the page is asked for something else meanwhile: what is seen is always the last thing that was asked for. |
| `leaks.mjs` | 15 | Does NEXUS grow when it is used for hours? |
| `lib.mjs` | 131 | THEME_ID=glassmorphism: every test in this theme, whatever it asks for. |
| `live.mjs` | 55 | NEXUS LIVE against a made-up provider (mock_tv.mjs): plays what the page can play and, through the engine, what it cannot; two channels beside each other; the small window over other tools; the timer; |
| `living.mjs` | 77 | The living scenes: do they start, also with Windows animations off, and do they ever jump? |
| `look.mjs` | 16 | Pages with made-up data. |
| `looks.mjs` | 11 | The parts of the pages that begin with a file or a password, photographed with the real engine behind them (ui.mjs does the rest of the pages with the demo): an archive from inside, a form to fill in, |
| `media_api.mjs` | 70 | engine job through the throttled server |
| `media_extras.mjs` | 48 | Change the real host preference without contacting YouTube or SponsorBlock. |
| `media_real.mjs` | 62 | Helper of the tests |
| `menu.mjs` | 13 | The "more" menu of a row: it goes with its button when the page moves, closes when the button has left, or at a click beside it. |
| `mkauto.sh` | 9 | Helper of the tests |
| `mkfiles.mjs` | 25 | Helper of the tests |
| `mkhome.py` | 33 | A made-up home folder for the cleaner: caches, downloads, copies, projects. |
| `mock_codes.mjs` | 32 | Stand-ins for a service of throwaway mail (the way Guerrilla Mail answers) and for a site with public numbers (the pages of SMSToMe). |
| `mock_map.mjs` | 29 | Stand-ins for what NEXUS Security asks outside: OpenStreetMap (an address, pieces of map) and a small web site with rules. |
| `mock_services.mjs` | 143 | Loopback-only provider fixtures: exercise the real host, without accounts or external traffic. |
| `mock_speed.mjs` | 22 | A line to measure: so many megabits down and up, however many share it, and so many milliseconds away. |
| `mock_teacher.mjs` | 38 | A pretend Ollama for Study: it makes questions out of the notes it is given (and invents one, as models do), checks answers and explains. |
| `mock_tmdb.mjs` | 51 | A stand-in for TMDB with invented films, for tests: search, details, pictures, and the ways it can fail. |
| `mock_tv.mjs` | 39 | A provider of television for the tests, on this computer (127.0.0.1:4195): a live HLS channel with two pictures of the same name as a real one, one that sends a raw MPEG-TS, one with MPEG-2 and AC-3,  |
| `mock_weather.mjs` | 26 | A stand-in for Open-Meteo, for the tests of Home: two cities, one forecast, and a place where it never answers well. |
| `monkey.mjs` | 55 | Opens every page and presses every button, tab and menu that is there, one after the other. |
| `moves_vault.mjs` | 3 | The movements of the vault, on the real engine (qa/moves.mjs does the others on the demo). |
| `moves.mjs` | 120 | The movements with a name (t-…): counted in the code, and seen really happening. |
| `myai.mjs` | 133 | NEXUS AI › My AIs through the real host: a service with its own key (a wrong key is told plainly), models chosen from its list, an answer in NEXUS AI from that model, the key never back in the page, a |
| `next.mjs` | 54 | What to do next with a file, the search that understands, the sea details and the small answers. |
| `ocr.mjs` | 91 | PDF Studio › Searchable: a photo of a page with Italian text becomes a searchable PDF, read in the page by the bundled OCR (no network). |
| `odd.mjs` | 34 | Odd files, the way they come from phones, mail and half finished downloads: the engine makes the right thing of them or says in words why not; the pages that open files themselves (Image Editor, Hide) |
| `order.mjs` | 36 | System Cleaner › Tidy and Rename with real files: what is shown is what is done, nothing is written over, and everything can be taken back. |
| `overlays.mjs` | 29 | Everything that opens over a page: menus, panels, windows. |
| `pages.mjs` | 42 | The five new pages with made-up data: does every part answer? |
| `pc_real.mjs` | 33 | The analyzer against the real engine (host 4186, made-up home). |
| `pdf_real.mjs` | 39 | PDF Studio used like a person would, against the real engine. |
| `pdf_write.mjs` | 56 | PDF Studio › Sign and write, Numbers, Password, like a person: a form is filled in, words, ticks, a signature and a marker are put on the page; then the file is read by other programs (poppler, pypdf) |
| `phone_photo.mjs` | 43 | The photo of a telephone, HEIC and lying on its side as an iPhone writes it, wherever a photo can be given: it opens upright with its details. |
| `phone.mjs` | 74 | Use from a phone: the door is shut until switched on, only a paired phone gets in, a code works once, the phone gets the phone layout, removing it shuts it out. |
| `photo.mjs` | 70 | Image Editor with real files: what the screen shows of a photo is what is saved, many photos at once, photos handed on, posters from templates, many backgrounds and the brush. |
| `pieces.mjs` | 37 | A part of the page that does not arrive: NEXUS was updated while a phone still shows the page of before, or it was closed. |
| `qr_more.mjs` | 95 | QR Studio, the newer kinds: events, messages, transfers, bar codes, many at once, and reading every kind of code. |
| `qr_real.mjs` | 51 | Every kind of code, made and saved in the window, then read by OpenCV and by NEXUS. |
| `quiet.mjs` | 30 | How much the app costs while nobody touches it: drawings per second, endless animations, blurred area, and the processor time of the browser's drawing process. |
| `reach.mjs` | 24 | Can the wheel bring the last thing of every page into the window? |
| `rpc.py` | 20 | Helper of the tests |
| `rules.py` | 42 | Random rules of repetition, and the days python-dateutil finds for them. |
| `scenes.mjs` | 12 | Helper of the tests |
| `security.mjs` | 172 | NEXUS Security through the real host: Hide (blur, black out, arrow, undo, hide a word read by OCR, save) and Lock (weak password refused, strong one suggested, a folder locked, the .nxsafe dropped bac |
| `see.mjs` | 132 | What is wrong with what is on the screen now, seen from inside the page: things outside the edge, cut texts, texts one over the other, buttons without a name, buttons and letters too small; and where  |
| `seed.mjs` | 5 | Helper of the tests |
| `send_more.mjs` | 48 | Transfers: many files and a folder in one link, a password that opens it in any browser, a line that breaks, and a phone nearby. |
| `shaders.mjs` | 32 | A real graphics card has no answer for pow(x, y) when x is below zero: the point becomes "not a number" and disappears. |
| `share_page.mjs` | 81 | Static receiver on touch and desktop devices, without requests to any real file service. |
| `sites.mjs` | 53 | The real sites, with the real NEXUS: from one public, short video of each it takes the video and the sound, and looks inside of what was saved. |
| `sliders.mjs` | 57 | The drop of glass on every bar and every slider of NEXUS, picture by picture: it is one piece with what is chosen, it never stops half way, never jumps, and is gone when it has arrived. |
| `slow.py` | 43 | tiny range-capable server with a speed limit: /slow/<kbps>/<file> |
| `smoke.mjs` | 41 | Opens every page: no errors, nothing outside the edges, not empty. |
| `smooth.mjs` | 117 | Settings › Smoothness: the numbers of the test against pictures counted on the side, a slow computer that is told so, a screen that Windows does not use fully, stopping in the middle, and nothing to t |
| `speed.mjs` | 8 | How long from a click to a page that can be used, and which questions to the engine are slow. |
| `start.sh` | 10 | start.sh <port> <datadir> [webdir] -> prints pid |
| `start3.sh` | 4 | Helper of the tests |
| `stopped_clock.js` | 40 | A clock that a test can stop: the page sees it as time. |
| `study.mjs` | 53 | NEXUS AI › Study with a pretend teacher (mock_teacher.mjs) and without any: notes, a photo and a list of questions become a set, one question at a time, "non so" explained, the day it comes back, card |
| `switch.mjs` | 28 | How smooth it is to go from one tool to the next with the sidebar: the longest pause between two pictures and the work that blocked the page, in the second after the click. |
| `table.mjs` | 208 | NEXUS Security: Metadata, Clean, Extract and AI check, with files whose data are known (files.mjs) and stand-ins for the web and for OpenStreetMap (mock_map.mjs). |
| `tidy.mjs` | 50 | The button that puts Home in order (modules/home/tidy.ts), without a browser: many made-up Homes, and for each of the four ways nothing may lie on anything, nothing outside, nothing lost, and always the same answer. |
| `together.mjs` | 20 | The computer and a phone have NEXUS open at the same time: what one changes stays, whatever the other does afterwards. |
| `tool3d.mjs` | 18 | Pictures of the 3D scenes of the tools, step by step: node qa/tool3d.mjs press WxH '[[data, seconds], ...]' [background] Needs vite on 5199, like world.mjs. |
| `transfers.mjs` | 96 | Upload, byte progress, cancellation, expiry and deletion through the real host and local providers. |
| `ts.mjs` | 14 | Lets node read the page's own .ts files as they are: `import './grid'` finds grid.ts. |
| `twice.mjs` | 21 | A double click, or a second click while the engine is still busy, must not do things twice. |
| `ui_contrast.py` | 42 | Text and signs of buttons that are hard to read, measured on the pictures of ui.mjs (WCAG: 4.5, or 3 for big text and for signs); and what is chosen among others, when its fill and its edge are nearly theirs. |
| `ui.mjs` | 203 | Looks for mistakes of the interface on every page, theme and size, with made-up data. |
| `unpack.mjs` | 155 | Archives taken apart in the Compressor, as somebody would: everything, a few files, with a password, several at once, damaged, cut into pieces, from a finished download, and the folder thrown away again. |
| `vault_codes.mjs` | 42 | Private Vault: 2FA codes held against the arithmetic of the standard, keys from letters, links, pictures and Google Authenticator, the check-up, the look into known leaks (a stand-in answers and keeps |
| `vault_files.mjs` | 29 | Private Vault › Files: a picture, a folder and a large file go in with their words, can be seen, changed, brought out the same, and nothing of them lies readable on the disk. |
| `vault_real.mjs` | 70 | The whole life of a vault, by hand: make, fill, check, lock, recover, copy, restore, import. |
| `virus_defender.sh` | 12 | Stands in for MpCmdRun.exe: a file with DEFENDERFIND in it is a find, one with DEFENDERGUESS only a guess ("!ml"), everything else is clean. |
| `virus.mjs` | 65 | Virus Total: files, a folder and this computer, with a VirusTotal, a CIRCL and a Windows Defender that stand in for the real ones and keep what they were asked. |
| `wallet.mjs` | 55 | Private Vault › DOCUMENTS as a wallet: every kind with its own form, cards that turn over (also pressed fast, interrupted, with the keyboard, in the list), pages, the missing back, the lock in the mid |
| `walls.mjs` | 68 | Backgrounds (Settings), Living Art as a plain pane, glass that bends, and the player that brings its sound back. |
| `widgets.mjs` | 140 | Home: its pages and widgets. |
| `world_cost.mjs` | 24 | What each world of Living Art costs, on this computer's processor: node qa/world_cost.mjs [ids] [WxH] [tier] [name of the pictures] Needs vite on 5199, like world.mjs. |
| `world_steps.mjs` | 15 | The jump test at an exact 60 pictures a second, whatever the speed of this computer: node world_steps.mjs wolf,clockwork (vite on 5199, like world.mjs) |
| `world.mjs` | 28 | Pictures of the worlds of Living Art, frame by frame, without the app and without a graphics card. |

### Scripts

`scripts/`

| File | Lines | What it is |
|---|---:|---|
| `ai/code_train.py` | 124 |  |
| `ai/codes.py` | 53 |  |
| `ai/people.py` | 48 |  |
| `ai/pictures_sets.py` | 17 | In these two collections there are pictures of windows of programs too: what the models made is what is left after them. |
| `ai/pictures.py` | 113 | residual kinds: 0 h1,1 v1 (merged) ; 2 second order h/v ; 3 square 3x3 ; 4 5x5 |
| `ai/text_test.py` | 56 |  |
| `ai/text_train.py` | 157 | Italian has no large collection of texts by models: phrases that they like, chosen by hand, help the way of writing. |
| `ai/texts.py` | 126 | The same text of a person stands beside every model: once is enough. |
| `ai_exam.py` | 271 | ── math (≥12) |
| `build-opener.mjs` | 32 | Builds the two pages that open a locked file (application/frontend/opener/): the one the engine puts around the locked content ("Opens anywhere"), and share/open.html, where a link with a password leads. |
| `ci/apt.sh` | 15 | Installs packages on GitHub's computers: bash scripts/ci/apt.sh name name… A mirror that stops answering once held a release for three quarters of an hour. |
| `ci/browser_e2e.sh` | 314 | browser_e2e.sh <repo-root> [suite] (simpler: ./nexus test [suite]) Runs the browser suites of qa/ (all pages except PC Analyzer) against the debug host. |
| `ci/changed.sh` | 59 | changed.sh <files.txt>: from the changed files to PAGES (pictures), SUITES (tests), RUST (yes/no). |
| `ci/mkfixtures.sh` | 181 | mkfixtures.sh <qa-dir> Rebuilds the QA fixtures that existed only on Claude's machine: 1. |
| `ci/official_shots.mjs` | 105 | Screenshot ufficiali per il repo GitHub (documentation/screenshots/current), fatte a ogni release. |
| `ci/qa_copy.sh` | 13 | Copies qa/ to .run/qa with the paths of this machine, and prints where it is. |
| `ci/report.sh` | 23 | report.sh <folder> <running/green/red>: puts the folder on the branch ci-reports, where ./nexus wait reads it with git alone. |
| `ci/say.sh` | 10 | say.sh <name> <command…>: runs it, and when it fails writes what is wrong also as a note of the run. |
| `ci/setup_windows.sh` | 33 | setup_windows.sh [<new Setup.exe> <the NEXUS.exe in it>]: what a person does, on a real Windows (Git Bash). |
| `ci/shard.mjs` | 20 | node scripts/ci/shard.mjs <part> <parts> [suites…]: which browser suites one of several computers of GitHub runs, so that all of them together take as long as the longest part. |
| `ci/shots_proxy.mjs` | 102 | Proxy di sanitizzazione per screenshot ufficiali: ascolta :4177, inoltra a nexus-host reale su :4178 e riscrive i dati di sistema REALI (hostname, OS, kernel, CPU, RAM, storage, uptime, path) con valo |
| `ci/wine_shutdown.sh` | 157 | wine_shutdown.sh <wine-qa-dir> <path-to-nexus-exe> Runs the README 1.0.0.42 point-1 protocol (window close / restart / tray / folder dialog) under Wine + Xvfb and prints a PASS/FAIL line per check. |
| `codemap.mjs` | 113 | Writes documentation/CODE_MAP.md: every source file with its size and what it is, and every command of the engine with the files of the page that call it. |
| `credits-logos.mjs` | 26 | Measure alpha bounds with ImageMagick; update optical placement without touching source artwork. |
| `demo.mjs` | 79 | ./nexus demo: the real pages with made-up answers. |
| `nexus_setup.nsi` | 161 |  |
| `ocr-assets.mjs` | 28 | Copies the OCR engine (tesseract.js, Apache-2.0) and the Italian and English data (tessdata best_int via @tesseract.js-data, Apache-2.0 data, MIT packaging) into application/frontend/public/ocr, so OC |
| `setup_pictures.mjs` | 45 | node scripts/setup_pictures.mjs: draws the side of the Windows Setup (application/assets/setup/), only when the mark or its colours change. |

### GitHub: checks, exe, release

`.github/workflows/`

| File | Lines | What it is |
|---|---:|---|
| `check.yml` | 288 | The quick control, on every push. |
| `pages.yml` | 28 | Publish only the recipient page; file metadata is never part of this site. |
| `release.yml` | 579 | Runs only when the message of the last commit has [release]: ./nexus release "..." Tests everything, builds the packages and commits them to the same branch, then writes the result on ci-reports (./nexus wait). |
| `sites.yml` | 44 | The real sites of the Media Downloader (qa/sites.mjs). |
| `warm.yml` | 36 | Keeps the compiled engine ready on main, so that the check of a new branch does not wait for Rust. |
| `windows-tools.yml` | 57 | The commands that Antigravity uses on a Windows PC, tried on a real Windows from PowerShell: doctor, setup, find, check, demo. |
| `windows.yml` | 72 | The Windows half of NEXUS on a real Windows: it compiles, its window talks to the system, and the tests of the engine pass there too. |

## 7. Every command of the engine

The page calls `nexusRpc('command', { … })` (`api/client.ts`); the engine answers in `dispatch`, in `nexus-core/src/lib.rs`. Search `"command" =>` there to find the code. 304 commands.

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
| `ai_search` | `modules/study/ChatHits.tsx` |
| `ai_save` | `modules/AiAssistant.tsx` |
| `ai_save_code_snippet` | `api/aiService.ts` |
| `ai_style` | `modules/imgworkshop/PosterStudio.tsx` |
| `analyzer_snapshot` | `modules/AiAssistant.tsx`, `modules/PcAnalyzer.tsx`, `modules/settings/Smooth.tsx` |
| `analyzer_vitals` | `modules/analyzer/Health.tsx` |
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
| `cleaner_latest_report` | `modules/home/faces/Computer.tsx` |
| `cleaner_execute_trash` | `modules/cleaner/useCleaner.ts` |
| `cleaner_execute_progress` | `modules/cleaner/useCleaner.ts` |
| `cleaner_cancel_execute` | `modules/cleaner/useCleaner.ts` |
| `cleaner_restore` | `modules/cleaner/BinTab.tsx` |
| `cleaner_batches` | `modules/cleaner/useCleaner.ts` |
| `cleaner_places` | `modules/cleaner/Places.tsx`, `modules/cleaner/XrayTab.tsx` |
| `cleaner_show` | `modules/cleaner/CleanTab.tsx`, `modules/cleaner/TwinsTab.tsx`, `modules/cleaner/XrayTab.tsx` |
| `cleaner_restore_batch` | `modules/cleaner/useCleaner.ts` |
| `cleaner_bin` | `modules/cleaner/useCleaner.ts` |
| `cleaner_empty_bin` | `modules/cleaner/useCleaner.ts` |
| `clip_look` | `modules/files/ClipEditor.tsx` |
| `clip_still` | `modules/files/ClipEditor.tsx`, `modules/live/Recorded.tsx` |
| `clipboard_copy_secret` | `App.tsx` |
| `clipboard_clear_secret` | `App.tsx` |
| `clipboard_look` | `utils/around.ts` |
| `clipboard_files` | `utils/around.ts` |
| `clipboard_picture` | `utils/around.ts` |
| `compressor_list` | `modules/UniversalCompressor.tsx`, `utils/settledMoment.ts` |
| `compressor_batch_enqueue` | `modules/UniversalCompressor.tsx` |
| `compressor_cancel` | `state/activity.ts` |
| `compressor_retry` | not called by name: built at run time, or for tests and other programs |
| `compressor_zip_bundle` | `modules/UniversalCompressor.tsx` |
| `compressor_delete` | not called by name: built at run time, or for tests and other programs |
| `compressor_clear_history` | not called by name: built at run time, or for tests and other programs |
| `converter_formats` | `modules/FileConverter.tsx` |
| `converter_list` | `modules/FileConverter.tsx` |
| `converter_batch_enqueue` | `modules/FileConverter.tsx` |
| `converter_retry` | not called by name: built at run time, or for tests and other programs |
| `converter_cancel` | `state/activity.ts` |
| `converter_delete` | not called by name: built at run time, or for tests and other programs |
| `converter_clear_history` | not called by name: built at run time, or for tests and other programs |
| `count_list` | `modules/count/reminders.ts`, `modules/home/store.ts`, `modules/NxCount.tsx`, `modules/settings/TmdbAccount.tsx` |
| `count_save` | `modules/count/Editor.tsx`, `modules/NxCount.tsx`, `components/Spotlight.tsx` |
| `count_delete` | `modules/NxCount.tsx` |
| `count_duplicate` | `modules/NxCount.tsx` |
| `count_pin` | `modules/NxCount.tsx` |
| `count_order` | `modules/NxCount.tsx` |
| `count_prefs` | `modules/NxCount.tsx` |
| `count_tick` | `modules/count/reminders.ts` |
| `count_dates` | `modules/count/Dates.tsx`, `modules/NxCount.tsx` |
| `count_add_many` | `modules/count/Dates.tsx` |
| `count_delete_many` | `modules/count/Dates.tsx` |
| `count_calendar` | `modules/NxCount.tsx` |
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
| `downloads_first` | `modules/DownloadManager.tsx` |
| `downloads_page` | `modules/DownloadManager.tsx` |
| `downloads_clear_completed` | `modules/DownloadManager.tsx` |
| `file_preview_text` | `components/QuickLook.tsx` |
| `given_take` | `utils/around.ts` |
| `given_inside` | `utils/given.ts` |
| `given_copy` | `api/client.ts` |
| `global_search` | `components/Spotlight.tsx` |
| `home_get` | `modules/home/store.ts` |
| `home_save` | `modules/home/store.ts` |
| `home_picture` | `modules/home/faces/Yours.tsx` |
| `humanize` | `modules/AiAssistant.tsx`, `modules/HumanizeDialog.tsx`, `components/DropAnywhere.tsx`, `components/Spotlight.tsx` |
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
| `live_channel_played` | `modules/live/wall.ts` |
| `live_channel_check` | `modules/NexusLive.tsx` |
| `live_record_start` | `modules/live/recordings.ts` |
| `live_record_stop` | `modules/live/recordings.ts`, `state/activity.ts` |
| `live_record_list` | `modules/live/recordings.ts` |
| `live_film_delete` | `modules/live/Recorded.tsx` |
| `live_record_forget` | `modules/live/recordings.ts` |
| `live_channel_diag` | `modules/live/Stage.tsx` |
| `live_playlist_health_report` | `modules/NexusLive.tsx` |
| `live_groups` | `modules/NexusLive.tsx` |
| `live_facets` | `modules/NexusLive.tsx` |
| `live_group_set_hidden` | `modules/NexusLive.tsx` |
| `live_epg_import` | `modules/NexusLive.tsx` |
| `live_epg_now` | `modules/NexusLive.tsx` |
| `logs_recent` | `modules/SettingsCenter.tsx` |
| `media_inspect` | `modules/MediaDownloader.tsx` |
| `media_download` | `modules/media/ResultCard.tsx` |
| `media_batch_download` | `modules/media/BatchPanel.tsx` |
| `media_engine_status` | `modules/media/mediaStore.ts` |
| `media_install_engine` | `modules/media/mediaStore.ts` |
| `media_activity` | `modules/media/mediaStore.ts` |
| `media_history` | `modules/media/mediaStore.ts`, `modules/Transfers.tsx`, `utils/settledMoment.ts` |
| `media_cancel` | `modules/media/mediaStore.ts`, `state/activity.ts` |
| `media_retry` | `modules/media/mediaStore.ts` |
| `media_remove` | `modules/media/mediaStore.ts` |
| `media_clear_history` | `modules/media/mediaStore.ts` |
| `media_sponsor_get` | `modules/media/SponsorOptions.tsx` |
| `media_sponsor_set` | `modules/media/SponsorOptions.tsx` |
| `nearby_open` | `modules/transfers/Nearby.tsx` |
| `nearby_state` | `modules/transfers/Nearby.tsx` |
| `nearby_close` | `modules/transfers/Nearby.tsx` |
| `netspeed_start` | `modules/analyzer/Internet.tsx` |
| `netspeed_now` | `modules/analyzer/Internet.tsx` |
| `netspeed_stop` | `modules/analyzer/Internet.tsx` |
| `netspeed_runs` | `modules/analyzer/Internet.tsx` |
| `netspeed_forget` | `modules/analyzer/Internet.tsx` |
| `network_state` | `modules/analyzer/Internet.tsx` |
| `notifications_list` | `App.tsx` |
| `notifications_mark_read` | `App.tsx` |
| `notifications_clear` | `App.tsx` |
| `open_system_page` | `modules/settings/Smooth.tsx` |
| `open_in_file_explorer` | `api/client.ts` |
| `open_file` | `api/client.ts` |
| `order_open` | `modules/cleaner/TidyTab.tsx` |
| `order_look` | `modules/cleaner/Places.tsx` |
| `order_apply` | `modules/cleaner/RenameTab.tsx`, `modules/cleaner/TidyTab.tsx` |
| `order_undo` | `modules/cleaner/Places.tsx`, `modules/cleaner/RenameTab.tsx`, `modules/cleaner/TidyTab.tsx` |
| `order_rounds` | `modules/cleaner/Places.tsx` |
| `order_rules` | `modules/cleaner/TidyTab.tsx` |
| `order_progress` | `modules/cleaner/TidyTab.tsx` |
| `order_stop` | `modules/cleaner/TidyTab.tsx` |
| `page_memory` | `utils/around.ts` |
| `page_memory_back` | `utils/around.ts` |
| `pdf_images_merge` | `modules/imgworkshop/PosterStudio.tsx`, `modules/pdf/PicturesTab.tsx`, `modules/pdf/SearchTab.tsx`, `modules/security/Redact.tsx` |
| `pdf_images_history` | `modules/PdfStudio.tsx` |
| `pdf_inspect` | `modules/pdf/doc.ts`, `modules/pdf/LockTab.tsx` |
| `pdf_compress_direct` | `modules/pdf/SmallerTab.tsx` |
| `pdf_merge_split` | `modules/pdf/PagesTab.tsx` |
| `pdf_bundle_images` | `modules/pdf/ExportTab.tsx` |
| `pdf_watermark_clean` | `modules/pdf/MarkTab.tsx` |
| `pdf_ocr_layer` | `modules/pdf/SearchTab.tsx` |
| `pdf_fields` | `modules/pdf/WriteTab.tsx` |
| `pdf_write` | `modules/pdf/NumbersTab.tsx`, `modules/pdf/WriteTab.tsx` |
| `pdf_lock` | `modules/pdf/LockTab.tsx` |
| `pdf_unlock` | `modules/pdf/LockTab.tsx` |
| `pdf_open_locked` | `modules/pdf/doc.ts` |
| `pdf_signs` | `modules/pdf/write/SignPad.tsx` |
| `pdf_sign_keep` | `modules/pdf/write/SignPad.tsx` |
| `pdf_sign_drop` | `modules/pdf/write/SignPad.tsx` |
| `pdf_studio_history` | `modules/PdfStudio.tsx` |
| `pdf_studio_clear_history` | `modules/PdfStudio.tsx` |
| `phone_status` | `modules/settings/PhonePanel.tsx` |
| `phone_new_code` | `modules/settings/PhonePanel.tsx` |
| `phone_forget` | `modules/settings/PhonePanel.tsx` |
| `photo_open` | `modules/imgworkshop/photo/Photo.tsx` |
| `photo_plain` | `utils/upright.ts` |
| `photo_save` | `modules/imgworkshop/photo/Photo.tsx` |
| `photo_job` | `modules/imgworkshop/photo/Photo.tsx` |
| `photo_stop` | `modules/imgworkshop/photo/Photo.tsx` |
| `power_state` | `state/power.ts` |
| `power_after` | `state/power.ts` |
| `power_now` | `state/power.ts` |
| `program_look` | `modules/analyzer/ProgramSheet.tsx` |
| `program_close` | `modules/analyzer/ProgramSheet.tsx` |
| `program_end` | `modules/analyzer/ProgramSheet.tsx` |
| `qr_generate` | `modules/QrStudio.tsx`, `components/AsCode.tsx` |
| `qr_export` | `modules/QrStudio.tsx` |
| `qr_many_count` | `modules/qr/Many.tsx` |
| `qr_many_table` | `modules/qr/Many.tsx` |
| `qr_many_preview` | `modules/qr/Many.tsx` |
| `qr_many_start` | `modules/qr/Many.tsx` |
| `qr_many_state` | `modules/qr/Many.tsx` |
| `qr_many_stop` | `modules/qr/Many.tsx` |
| `qr_scan_base64` | `modules/qr/Reader.tsx`, `modules/QrStudio.tsx` |
| `qr_evaluate_safety` | `modules/qr/Reader.tsx`, `modules/QrStudio.tsx` |
| `qr_history` | `modules/QrStudio.tsx` |
| `qr_toggle_favorite` | `modules/QrStudio.tsx` |
| `qr_rename_history` | `modules/QrStudio.tsx` |
| `qr_delete_history` | `modules/QrStudio.tsx` |
| `screens` | `modules/settings/Smooth.tsx`, `components/SmoothTest.tsx` |
| `settings_get` | `App.tsx`, `modules/SettingsCenter.tsx` |
| `settings_save` | not called by name: built at run time, or for tests and other programs |
| `settings_change` | `App.tsx`, `modules/DownloadManager.tsx`, `modules/SettingsCenter.tsx`, `components/CodeOptions.tsx` |
| `settings_reset` | `modules/SettingsCenter.tsx` |
| `tempmail_get_state` | `modules/home/faces/Yours.tsx`, `modules/TempMail.tsx` |
| `tempmail_refresh_providers` | `modules/TempMail.tsx` |
| `tempmail_watch` | `modules/TempMail.tsx` |
| `tempmail_set_provider_api_key` | `modules/TempMail.tsx` |
| `tempmail_refresh_blocklist` | `modules/TempMail.tsx` |
| `tempmail_create_mailbox` | `modules/TempMail.tsx` |
| `tempmail_switch_mailbox` | `App.tsx`, `modules/TempMail.tsx` |
| `tempmail_sync_mailbox` | `modules/TempMail.tsx` |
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
| `tempnumber_wait_start` | `modules/TempNumber.tsx` |
| `tempnumber_wait_state` | `modules/TempNumber.tsx` |
| `tempnumber_wait_stop` | `modules/TempNumber.tsx` |
| `transfers_send` | `modules/Transfers.tsx` |
| `transfers_again` | `modules/Transfers.tsx` |
| `transfers_cancel` | `modules/transfers/Jobs.tsx`, `state/activity.ts` |
| `transfers_list` | `modules/Transfers.tsx` |
| `transfers_delete` | `modules/Transfers.tsx` |
| `transfers_qr` | `modules/Transfers.tsx` |
| `transfers_set_key` | `modules/settings/PixelAccount.tsx` |
| `transfers_forget_key` | `modules/settings/PixelAccount.tsx` |
| `transfers_status` | `modules/settings/PixelAccount.tsx`, `modules/Transfers.tsx` |
| `unpack_look` | `modules/files/Unpack.tsx` |
| `unpack_start` | `modules/UniversalCompressor.tsx` |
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
| `vault_upsert_item` | `modules/PrivateVault.tsx`, `modules/vault/Codes.tsx`, `modules/vault/Editor.tsx` |
| `vault_delete_item` | `modules/PrivateVault.tsx` |
| `vault_codes` | `modules/vault/Codes.tsx` |
| `vault_code_read` | `modules/vault/Codes.tsx` |
| `vault_leaks_start` | `modules/vault/Checkup.tsx` |
| `vault_leaks_status` | `modules/vault/Checkup.tsx` |
| `vault_leaks_stop` | `modules/vault/Checkup.tsx` |
| `vault_generate_password` | `modules/transfers/LinkForm.tsx`, `modules/vault/Editor.tsx`, `components/Spotlight.tsx` |
| `vault_export_backup` | `modules/vault/Sheets.tsx` |
| `vault_restore_backup` | `modules/vault/Sheets.tsx` |
| `vault_files_list` | `modules/vault/Files.tsx` |
| `vault_files_save` | `modules/vault/Files.tsx` |
| `vault_files_begin` | `modules/vault/kept.ts` |
| `vault_files_piece` | `modules/vault/kept.ts` |
| `vault_files_stop` | `modules/vault/kept.ts` |
| `vault_files_picture` | `modules/vault/kept.ts` |
| `vault_files_export` | `modules/vault/Files.tsx` |
| `vault_files_delete` | `modules/vault/Files.tsx` |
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
| `virus_check` | `modules/VirusTotal.tsx` |
| `virus_show` | `modules/VirusTotal.tsx` |
| `weather_find` | `modules/home/forms.tsx` |
| `weather_at` | `modules/home/faces/Weather.tsx` |

---

793 files, 227,053 lines. Made from the code of version 1.0.0.83.
