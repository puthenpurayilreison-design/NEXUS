# Quality register

Kept from version to version: what was found, how sure we are, what is still open and what comes next. Every version updates it.

**VERIFIED** seen and reproduced, or proved by a test · **OBSERVED** read in the code or seen once · **HYPOTHESIS** likely, not proved · **BLOCKED** cannot be tried from here · **NOT TESTED** nobody has tried.

## 1.0.0.83

### Closed

| What | How sure |
|---|---|
| Virus Total wrote "Safe" on a ZIP that 8 of 66 antiviruses of seven makers speak against: only fourteen makers were counted, and a few voices cleared everything else | VERIFIED: that answer is a fixed case (`the_file_that_was_called_safe`) and a browser test; 1,500 random mixtures of engines: one more voice never makes a file better and never leaves "Safe" |
| Archives were judged by their names alone | VERIFIED for ZIP, 7Z, TAR, GZ, RAR, nested and locked ones, with harmless stand-ins |
| Files NEXUS cannot read (`.com`, `.cab`, `.chm`, web pages…) were "Safe" because they "cannot do anything" | VERIFIED, 18 kinds |
| A file trusted by the user was red again at the next look when only VirusTotal spoke against it | VERIFIED |
| False alarms after all this | MEASURED on Linux: 14,427 files and 31,101 more inside archives, 0 alarms, 0 doubts. On GitHub's Windows: 11,393 files (6,421 signed) and 122,793 inside archives, 0 alarms, 0 doubts; the quarter of an hour it has was used up, so not every folder was reached |

### Open

| What | How sure |
|---|---|
| A new virus that nobody knows and that hides well | No antivirus can promise to find it |
| "Look again" with the real VirusTotal; RAR on Reison's Windows | NOT TESTED, only a stand-in and Linux |

## 1.0.0.82

### Closed

| What | How sure |
|---|---|
| Living Art stays tilted after the whole window is closed: the mouse over the whole window leaned the small pane | VERIFIED, reproduced on 1.0.0.81 (-1.147, 0.866), flat now; `living` checks it for every scene |
| Private Vault: recovery codes in the field of the 2FA key were only refused, and those without 0, 1, 8, 9 would have been taken for a key | VERIFIED, engine test and `vault_codes` |
| Virus Total: false alarms. One odd sign, one guess of Defender or one maker under many names was enough for red | MEASURED on GitHub's Windows: 12,490 files of Program Files, Windows and the tools (12,017 can act, 8,062 signed), 0 false alarms, 0 doubts; on Linux, without signatures, 15,203 files, the same. Repeated at every change of the engine (`no_false_alarm`) |
| Home put in order with «small»: a hole stayed on some computers, where the blocks of NEXUS are higher | MEASURED on 1,134 sets of heights of the everyday page: 75 had more than 6% empty (worst 11.7%), now none (worst 2.5%); fixed test in `tidy` |
| Virus Total: the twenty kinds of threat | 111 cases in `virus/cases.rs`, made with the names that antivirus makers use and with harmless stand-in files. No real malware was run or read |

### Open

| What | Why |
|---|---|
| Virus Total: Windows Defender on a PC where it is switched on | On GitHub's Windows signatures (good, changed, none), planned tasks, services and running programs are read for real, and Defender never said "nothing" of the trial file; what it says on a normal PC was not seen |
| Virus Total: a virus that nobody knows yet | No antivirus can promise to find it. NEXUS says «Looks safe» and not «Safe» when nobody vouches for a file |
| Virus Total: the real VirusTotal and CIRCL | Tried with stand-ins: the real ones cannot be reached from here |

## 1.0.0.81 

Asked by Reison on 28 December: Muse in the credits, then the whole application read and tried again. The release comes when he says so.

### Closed

| What | How sure |
|---|---|
| NEXUS AI: sums shown as checked and wrong ("3,5 × 2" = 70, "0,1 + 0,2" = 3, "1.250 + 750" = 751.25, "-5 + 3" = 8, the last digits of long products) | VERIFIED, engine tests (`calc.rs`), 6000 texts made by chance |
| NEXUS AI: formulas on numbers read wrong ("1.200 kg" = 1.2 kg, "5 MW" = 5 mW, "× 10^24 kg" = 24 kg, "da 20 a 100 gradi" = 100 degrees, braking that speeds up, "2 resistenze da 10 ohm" = 12) | VERIFIED, engine test `right_or_nothing`: 59 questions with their answer |
| NEXUS AI: tools that answered something else and, for a short question, were the whole answer (network port 25 for "trasporta 25 tonnellate", a protein for "attacca", the mass of the Moon) | VERIFIED, 91 questions that must get no tool, 106 with their answer |
| NEXUS AI: a tool of 900 lines that guessed which number was the battery, the load or the time, and wrote "verified" (any percentage was the part that can be used; "ha ancora 40 Wh" was what had been used; MW read as mW) | VERIFIED, taken out; six exact ones in `science/daily.rs`, and `quantities.rs` for "12 kWh / 350 W" |
| NEXUS AI: the model was told to answer as an expert of the wrong field ("serie TV" electrical engineer, "giornata" biologist, "cv" mechanic) | VERIFIED, `field.rs`: 33 everyday sentences with no field, the 202 of the exam with theirs |
| NEXUS AI: "confirmed defect" on right code (docstrings, JSX, apostrophes in a log), Python flattened by the "formatter" | VERIFIED, `code_audit.rs`: 21 right pieces of code, some in languages it must leave alone, and 28000 texts made by chance |
| NEXUS AI: lists, links, formulas and prices drawn wrong; "Checked" on any title that began with "Verified" | VERIFIED, `ai_text` |
| NEXUS AI: "Checked by calculation" under answers that nothing had been compared with (every question with a picture, with code, or with numbers and no sum); a check that passed any answer with "920" in it | VERIFIED, engine test `nothing_is_called_checked_that_was_not` |
| NEXUS AI: under every answer about a picture a page of measures in English, "Visual Defect: highlight clipping" for any white page; the size said was the one of the smaller copy | VERIFIED, `omnibrain_picture.rs`: only what was asked |
| NEXUS AI: a photo taken upright reached the model lying on its side, a drawing without background black; old texts without accents, deleted words of a Word file, "aﬃtto" of a PDF | VERIFIED, engine test `a_file_given_to_the_ai_is_read_as_it_is_seen` |
| NEXUS AI: of a page of the web the menus were read, not the article, and `&egrave;` as it is | VERIFIED, engine test `a_page_is_read_for_what_it_says` |
| Temp Mail: letters in other alphabets unreadable, € and ’ of Windows lost, a boundary that begins like another one, parts without headers, long names of files in pieces, two padded pieces of base64 | VERIFIED, three engine tests in `mime.rs` |
| Words and icons that touch the border of their button (NEXUS AI) | VERIFIED, looked for on every page, tab and menu at 1280 and 390 |
| Late answers that took the place of the last thing asked for (Temp Number, NEXUS LIVE, Temp Mail, Download Manager, Study, System Cleaner) | VERIFIED, `late`: fails on 1.0.0.80, passes here |
| Security: a file no longer chosen stayed blue, "Save" white on white; colours beyond the screen | VERIFIED, `glass`: 115 wrong panes on 5 pages of 1.0.0.80, none here |
| Texts and signs hard to read on glass (Gold dark, Classic, the small print of what is chosen) | VERIFIED on pictures: every page in eight themes at 1440, four themes at 1024 and 390, three with the buttons that wait for the mouse |
| Credits: a title that fell to the bottom beside the last page, two titles read at once | VERIFIED, `credits_film` 45 checks (1.0.0.80: 5 fail) |
| NEXUS LIVE: `live_channel_resolve`, used by no page, gave out the address of a channel with name and password | VERIFIED, removed |
| Media Downloader: a finished video downloaded again lost its place in the list | VERIFIED, `media_api` |
| A page of the web given to NEXUS AI was downloaded whole, and could send to an address of the house | VERIFIED in code, the first 192 KB and no way home |
| Windows: what is shown whole (a channel, a count) filled only the window: WebView2 leaves the rest to the program, and nobody did it | VERIFIED on the Windows of GitHub (29 December): a click of the mouse, the page asks, the window takes the whole screen and comes back as it was, from a normal window and from a maximised one; test `the_window_talks_to_windows` |
| Windows: started twice at once, or again while it was closing, a second NEXUS worked on the same files, or the browser opened on one that was going away | `another_nexus` in `main.rs`; the workflow `windows` starts four on a real Windows and counts them |
| Windows: the setup stopped when NEXUS was open, also only beside the clock; its start with Windows stayed after uninstalling | VERIFIED in Wine with the real script and a program that stands for NEXUS: asked to close, waited for, replaced, removed. The forced end of one that does not answer needs PowerShell: NOT TESTED. VERIFIED on the Windows of GitHub (29 December) over the real 1.0.0.80 while it was open: two seconds, and two to take it away; `scripts/ci/setup_windows.sh`, in every release with its own Setup |
| Temp Mail: the sheet of an open mail grew by itself, 20 pixels at a time, up to 1,800 under three lines (it measured the frame it stood in) | VERIFIED: 216 pixels at once and still for seven seconds; a mail of 90 lines is 3,283, and the short one after it is short again; `pages.mjs` |
| Living Art with animations off: wolf, black hole and clockwork were a black pane, because nobody drew them when they were ready | VERIFIED: every one of the 17 scenes is a picture when it stands still; `living.mjs` |
| Living Art: three.js 0.188 dropped a function, and the wolf was no longer drawn (only in this version, never released) | VERIFIED: 17 pictures of every 3D scene, the same with 0.187 and 0.188; a refused shader now fails any test (`lib.mjs`) |
| Windows: the Setup was blurred on a screen that Windows enlarges, and showed the picture of another program from the nineties | VERIFIED in Wine at 100% and 150% on every page; `scripts/setup_pictures.mjs` draws the side |
| The small pages outside the window (a phone that is not paired, a link given by the bookmark) had an empty square for the mark, one was always dark, on a phone the words touched the edge | VERIFIED on pictures, light and dark, 320 to 1100 wide |
| Checks: a change in a page or a list of the engine that is not Rust was tried on the engine of before, and the engine kept warm on `main` was never found | VERIFIED in the keys, `check.yml` and `warm.yml` have the same |
| Windows: `http://127.0.0.1:4173@other.site` opened inside the window | VERIFIED, engine test `only_nexus_stays_in_its_window` |
| Windows: every click in Settings started `reg` and waited for it | VERIFIED in code, only when the start with Windows changes |
| PC Analyzer: a program that could not be looked at left a window with two dead buttons and no word | VERIFIED, found by `monkey` (every button of every page), says why now |
| PC Analyzer, Start-up: a variable that names itself (`PATH=%PATH%;…`) was opened again and again for ever, and the memory grew | VERIFIED in code, engine test `a_program_is_found_in_its_command_line`: each name is opened once |
| NEXUS AI: a long row of open brackets was read from each of them to the end of the question | VERIFIED, 120000 brackets in no time; `a_very_long_question_keeps_no_tool_busy` gives every tool 325 questions of 20000 letters, tried once with half a million: two seconds at most |
| Switches nobody used: the engine sent the cleaner's files to the folder named by `NEXUS_TRASH_DIR`, and `NEXUS_OMNIBRAIN_POLICY_OFF` turned off how long an answer may be | Taken out, with nine tests that changed the environment of all the others |
| QR codes: a large one was drawn, written and read back on the thread that answers everybody (16 s for the largest in a build for tests) | VERIFIED in code, `spawn_blocking` for making, saving and reading |
| Tests that waited for a time instead of a fact were red on the slow computers of GitHub: `glass`, `moves`, `next`, `credits_life`, `clip`, `island`, `hard`; `pc_real` believed that a computer of GitHub has no graphics card; `ui` took a row that is off for one read through the bar | VERIFIED: with the processor taken by other work the old ones fail in the same way and the new ones pass; `glass` still finds a broken theme change made on purpose |
| `pc_real` (PC Analyzer on the real engine) was run by nobody since 1.0.0.42 | 36 checks, runs again with `computer` |
| Credits: on a slow computer the words of a part were taken away in the middle of their fade, and for a moment there was nothing to read: they went by a clock that began before their animation did | VERIFIED, `credits_life` "no moment without words": red on GitHub, and here with the processor taken by other work; they go now when their fade says that it is over |
| Credits: a part called back in the middle of its fade was whole again in a single picture (0.38 to 1): for the browser it is the same animation, already at its end | VERIFIED by measuring it, `credits_life` "called back in the middle of its fade" |
| 3D pictures (credits, Compressor, NX COUNT): after the window was minimised for three seconds, or the computer slept, the 3D was given up until NEXUS was opened again | VERIFIED by stopping the page for three seconds; one rule, `slowness` in `pace.ts`, tried in `credits_path`; tried again after five minutes when it really was too slow |
| Home: words cut or on top of each other in widgets: AM/PM beside a long hour, a narrow tall weather, six places in a low card, the ring of a countdown, tools, drives, mail, "10 cores, 4.0 …" | VERIFIED, `faces`: every widget in every size it is offered in, in two windows, empty and full; `ANY=1` 2100 of them in every size a hand can give, two themes |
| Home: the round clock and the Focus timer became an egg in a widget higher than wide (Focus a little also in its normal small size), the hands came out of the card | VERIFIED, `faces` ("is an egg"); the same question is asked on every page by `ui`: nothing else |
| Home: the drawing of a countdown cut: no candles on the cake in a wide card, half a reel in a narrow one, the night of a trip ending on a line in the large one, the 3D hourglass on the name | VERIFIED, `faces` with every kind of countdown in 210 shapes, and by eye with and without 3D |
| NEXUS AI, Study: in every window under 1140 pixels (NEXUS on half of the screen) the page stood on the right with an empty half: a rule of the chat for its list put it in a second column that is not there | VERIFIED, `ui` ("ASIDE"), on every page in five sizes |
| Glassmorphism: no window that floats was frosted since 1.0.0.62: `-webkit-backdrop-filter` written after `backdrop-filter` made the build keep only the first, which Chrome does not know | VERIFIED, `built`: 54,068 declarations of `src/styles` looked for in the built page, none lost (16 rules before); `ui` ("THROUGH") on what opens over a page |
| IPTV: the words of a channel that does not play lay on the programme and under the buttons in a low picture | VERIFIED, `ui` (`live.shut`) in three sizes |
| IPTV: checking the channels kept the sentence of the network library for one that does not answer, with the whole address in it (name and password of the subscription), and showed it over the red dot | VERIFIED, engine test `a_check_never_tells_the_address`: said in words, and what an earlier version kept is cleaned at the start |
| IPTV: the name of a site was looked up on the threads that answer. A page of logos of a site that is gone could hold all of them, and NEXUS with them | VERIFIED in code, `public_url` in `live.rs`; what is kept is given without looking, a silent site is left alone for a minute |
| IPTV: why a channel does not play was looked for step by step and never shown; the provider's name not found counted as a private address | VERIFIED, `live` and the engine test above |
| Sentences for programmers on the screen: a damaged vault, a poisoned lock, a page of a PDF, the services of Temp Mail | VERIFIED, engine test `errors_of_the_system_are_said_in_plain_words`; the name of what broke stays in brackets for who repairs it |
| After one mistake inside, a lock stayed "poisoned": PC Analyzer, Temp Mail, recordings, the speed test, photos and the look for leaks answered with an error until NEXUS was opened again | VERIFIED in code: the lock is taken all the same, as everywhere else |
| System Cleaner: while a full Recycle Bin was emptied, or a clean-up brought back, the page showed nothing and the button could be pressed again | VERIFIED, `clean_real` holds the answer and looks |
| Phones 360 and 320 wide: "Downlo…" in the bar at the bottom, the choice of Transfers on two lines | VERIFIED, `ui` at 360 finds nothing; `see.mjs` looks for the words of NEXUS cut with dots (`DOTS`) |
| IPTV, light themes: white signs on light grey buttons over the black picture (2.8 to 1), also in the small window | VERIFIED, dark glass; `see.mjs` looks for it in every page (`PALE`) |
| What is chosen looked like the rest, or quieter: the kind of code in QR Studio, the tile of Home in Glassmorphism light and Gold dark, a list of IPTV and the ways of Security in Apple Classic | VERIFIED, on pictures of every page in eight looks: `ui_contrast.py` measures fill and edge of what is chosen against what is not (`SAME`), now on GitHub too |
| Glass as wide as the words in it: the table of Security, and under the mouse every link that is a button | VERIFIED, `see.mjs` looks for it on every page to its end (`TIGHT`) |
| Sidebar: the page one is on, opened from elsewhere, half under the lower edge of a list longer than the window | VERIFIED, `reach`: whole in a window 600 high, and a list rolled by hand is left alone |
| Poster Studio: nine backgrounds without a name, and never one marked as chosen | VERIFIED, `ui` opens the empty poster |
| QR Studio, Many: in a narrow window the button had its words on two lines and the pictures half of the room | VERIFIED, `ui` ("LINES") and by eye |
| NX COUNT: the large view in a window higher than wide (NEXUS on half of the screen, a screen turned upright) had the drawing under the words, too large; the 3D ship cut at bow and stern | VERIFIED by eye in six windows, with and without 3D |
| Home: with motion off every icon of "All tools" stood 19 to 31 px from the middle: a list of selectors had lost its rule and took the next one's | VERIFIED; `css_order` looks for such lists, and `ui` for a sign that is not in the middle of its box, on every page |
| Clocks of Home began empty, and with many of them the digits kept the size of another hour for up to three seconds | VERIFIED by measuring, written before they are drawn |
| High contrast of Windows: what is chosen in a bar, every switch and every swatch could not be seen | VERIFIED on pictures, light and dark; `access` looks at the pixels |
| Temp Mail: two frames around the mail that is open; addresses with a different glass by their height | VERIFIED in pictures, four themes, and looked for on every page |

### Open

| What | How sure |
|---|---|
| `npm audit`: two warnings for `zod` below 4.6.6 inside `@imgly/background-removal` 1.7.0, which has no newer version. It checks only the settings NEXUS writes itself | VERIFIED, not reachable from outside |
| Left behind on purpose, out for less than three days: flate2 1.2.0, tokio 1.55.1, syn, thiserror, zbus, @fontsource 6.0.x; sevenz-rust2 0.30 needs lzma-rust2 0.27, another major version | OBSERVED |
| A PDF that is only pictures of pages (a scan) cannot be given to NEXUS AI: it says so, and sends to PDF Studio for the pages as pictures | OBSERVED |
| How many pictures per second the credits make on a real graphics card | NOT TESTED, here there is none: `credits_film` looks at each picture, not at the pace |

## 1.0.0.80 (in preparation, not released)

Ordered ≠ done ≠ proved. The version is not out. Commit `03ed8f28` (27 Dec 18:12) full report 19:47 RED: group 3 + pages (liquid `tired`, hand count, css_order, smoke cleaner 39px, hard 390, broken slow, moves 115/154); groups 1/2/4/5, engine and pictures green, `credits_life` resolved in CI. Fixes for all reds are local, in the one-browser queue (world8, smoke, hard 390, sliders glassmorphism dark, moves, broken, 3 hard themes); no test removed, skipped or softened. `release.yml` online says `V: 1.0.0.80` (Reison, commit `2e376230`); never touch it, 1.0.0.79 must not be overwritten.

### Closed / proved in 1.0.0.80 so far

| What | How sure |
|---|---|
| Glass recipe at 78%: edge alpha 0.78, centre under the words alpha 0.851, transparency strongest at the edges, centre fuller, real edge bend on hero buttons, no near-brown bottom, saturation of what passes behind raised instead of opacity so YouTube red stays red (centre on white `rgb(188, 11, 44)`) | VERIFIED in real-app pictures (Media Downloader, Glassmorphism light+dark, 5 sites; link data invented by the demo mock, app/components/CSS/browser real) and computed values; 78% chosen by Reison over 60/70% |
| Text contrast measured from computed centre colour, worst case on white: YouTube 6.53, TikTok 12.18, Instagram 6.64, Facebook 5.66, X dark 12.83 on black / 18.27 on white, X light 12.18 | VERIFIED as computed-colour measure only; NOT yet measured on real pixels including the white veil and `em` opacity 0.86 — Facebook margin is the thinnest |
| Faithful subset of `hand` on the demo: 372 buttons, 19 pages, `bad=0` (full 88, thin 174, rim 57, none 53), sidebar untouched, 17 heroes, hero home bends, bend-off ok, fresh `#345` and red `#D9262B` become translucent panes; 6 checks ok, 0 failed. Two real app defects found and fixed by it: `transition-colors` interpolated the flat colour into the pane, and non-primary variants registered a hero veto that left Home without a hero | VERIFIED on the demo subset; full `hand` NOT run (it needs the real engine: `vault_initialize` answers DEMO) |
| `sliders` Gold light, Settings, on the demo: 8 bars, 1 slider, 81 ok, 0 failed, no boundingBox timeout | VERIFIED on the demo; NOT yet confirmed on GitHub |
| Sidebar is never tagged/lensed; no mouse-following light came back | VERIFIED by exclusion in pointerLight + CSS, reviewer static check, `hand` subset |
| Gold: no bend, no edge transparency, polished edge only; reduced-transparency: solid buttons, hero backdrop removed | OBSERVED in code (reviewer); NOT yet proved in pictures of every theme |
| Credits code fixes: camera ward around the star (math simulation: pressed-fast minimum distance 5.4 → 9.4, other scenarios unchanged), final drift is a finite transform-only transition instead of `cr-drift 16s infinite alternate`, `credits_life` waits for the fact (`soon`) instead of fixed times, no assertion removed or softened | OBSERVED in code + simulation only; NOT proved in browser or CI — see Open |
| Pages code fixes: System Cleaner says why the bin refresh failed (`binWrong`, cleared on first success, no auto-scan added), Home long tab names ellipsis, Home list rows share the height there is, study day/percent ellipsis | OBSERVED in code, `tsc -b` exit 0; NOT proved in browser pictures or CI |

| X white with dark words light+dark; TikTok cyan/pink split in glass; Download press squash with same-shape lens, morph to ring then Open; contrast on real pixels label+em all ≥4.96:1 | VERIFIED real-app pictures + pixel measure |
| Grey dash above site bar: unplaced liquid-active-pill when platform became non-null without strip resize; fix place immediately, opacity 0 until placed | VERIFIED before/after real pictures, site taps + Paste work, 0 pageerrors |
| Poster Studio grey corners (border painted as two stacked boxes mid-height) fixed with inset shadow ring; PNG/JPG/PDF blue glass on the buttons, contrast dark 8.51 light 5.14 gold-dark 6.40 gold-light 5.36 | VERIFIED real pictures + pixel contrast; export click NOT TESTED |
| `tired` rests only cards + new hero lenses, never capsule/bars/sliders/.nx-press; Strong/Soft choice wins (as v1.0.0.79); hidden/unfocused frames not counted; auto→Strong/Soft during watch bails | VERIFIED CPU throttle 8x probe: auto-slow rested heroes0 capsule/slider/press url(...), strong/soft rested=null heroes1, hidden→visible no false rest |
| Arrival container clip only during arrival (onfinish/oncancel/unmount/safety duration+300 cancels slide first; motion-off never clips) | VERIFIED rate1 19/19 pages 50ms maxOver0 rest clip removed; rate5 worst 6 maxOver0; 12 rapid switches clip gone, edge menu visible/hit, motion-off never |
| Home 390 widgets cut (card 140 vs content 174/168) container fix; Security X covering file name, reserved column + nth-child(3) arriving-error | VERIFIED 390/1024/1440 cuts 0; security 390/1280 overlap negative. World8 browser NOT TESTED yet, hard themes in queue |
| Short local queue 27 Dec build 21:41:42: sliders glassmorphism dark home,media,settings RED (home drop still=false off0.304; browser closed at settings), hard long nexus-dark 390x844 home GREEN 1 page 0 failed, Next up card140 digits minFree 11px | VERIFIED local demo; sliders NOT green |
| sliders, moves 115/154, broken slow compressor | RED in locale 27 Dec, causa non dimostrata (hero off 113/154, hero+retag off 119/154: bottoni innocenti); plain glassmorphism-light 1000x640 non provata in locale; GitHub prova di notte |
| Hand count: total counted exactly as 1.0.0.79 (sidebar included) >300, glass checked outside sidebar, ≥1 checked/page; subset 19 pages glassmorphism dark total775 checked326 plain0 | VERIFIED subset + line-by-line diff vs v1.0.0.79; full hand needs real engine, GitHub only |

### Open in 1.0.0.80

| What | How sure |
|---|---|
| Credits: `credits_life` resolved in CI on `03ed8f28`; real video 57.7s + final cast picture taken. Local 12-openings block passes empty (Tool3D tooSlow, 3D never returns) | VERIFIED CI/video; 12-openings local note for 1.0.0.81 |
| Real backdrop bend only on hero buttons (max 4); thin/none/tinted buttons are drawn glass. "Every button 78% + real bend" is not true as it stands | VERIFIED in code (art director), open |
| Whole-app pictures: nexus/classic/gold themes, pressed state, keyboard/mouse focus, motion-off stillness, pages/Home | NOT TESTED |
| Binary installers of 1.0.0.79 not yet moved to `installers/old/` online (the snapshot route does not support binaries/deletions); only the new `SHA256SUMS` there is saved | VERIFIED |

### For 1.0.0.81 (Reison, 27 December, local note only)

| What | How sure |
|---|---|
| `credits_life` 12 openings locally pass empty: Tool3D `tooSlow` session flag, `askedFor()` bypass does not cover it, on=false every opening, heap flat | VERIFIED locally 10 ok 0 failed but empty pass; fix in 1.0.0.81 |
| Hero/lens bend rests on slow software renderers (frame watchdog in `liquid.ts`), so local SwiftShader pictures show no true bend at rest; full `hand` subset to rerun on an unloaded machine; ring frame `seq-3` to recapture | VERIFIED locally; note for 1.0.0.81 |

### Doubtful CI errors — origine non verificata

The comparison agent was closed on Reison's order; nobody classified these directly against the 1.0.0.79 reports. Until CI proves otherwise, every one below is **origine non verificata** (pre-existing in 1.0.0.79, new in 1.0.0.80, or a knock-on of the button performance work — not decided, and "slowness" is not accepted without proof of the exact element):

| Failure | Origin |
|---|---|
| `credits_film` pressed-fast (41.0 vs 11.6) | origine non verificata |
| `hand` opaque/alpha/hero/inline-red | origine non verificata (app defects found locally, full test still to run in CI) |
| `credits_life` one-text empty, replay `["3","5"]` | origine non verificata |
| `credits` timeout 30000 ms | origine non verificata |
| smoke: compressor 12 / imgworkshop 15 / tempnumber 36 outside edge | origine non verificata |
| refuse cleaner: nobody says why | origine non verificata (app defect fixed in code, not proved in CI) |
| `sliders` gold light boundingBox timeout | origine non verificata (81 ok on the demo, CI to confirm) |
| `moves`: ~20 animations never seen | origine non verificata |
| `hard` glassmorphism-light 1000×640 cut texts; nexus-dark 390×844 too wide/cut | origine non verificata (layout fixes in code, not proved in CI) |

## Closed in 1.0.0.79

| What | How sure |
|---|---|
| Vault: category, folder and tags could be read in the database without the password | VERIFIED, engine test |
| Vault: after the time of the auto-lock the key stayed in memory until the next command | VERIFIED, engine test |
| Vault: deleted entries could remain in free pages and in the journal of the database | VERIFIED, engine test |
| Vault: one damaged entry or page stopped a whole backup; a backup was not read back | VERIFIED, engine test |
| Vault: restoring kept the damaged entry instead of the good one of the copy | VERIFIED, engine test |
| Media Downloader: a plain link that answers with something else was "completed" | VERIFIED, engine test |
| Media Downloader: only the sound of a silent video saved the film and was "completed" | VERIFIED on Instagram by `sites`, engine test |
| Media Downloader: only the sound of a TikTok was the song (13 s of a 27 s video), AAC inside a file called .mp3 | VERIFIED on TikTok by `sites` |
| Media Downloader: X did not offer only the sound | VERIFIED on X by `sites` |
| Glass: the drop vanished when a bar was still | VERIFIED, `sliders` |
| Sidebar: a lens higher than its row bent the icons, the rows beside it and the space between two groups; the drop went about 10 px past its place | VERIFIED picture by picture, `hand` |
| Tests: `sliders`, `hard` and `monkey` put the theme in an address that nobody reads; `sliders` had only ever seen Glassmorphism dark, also when 1.0.0.77 and 1.0.0.78 said four themes | VERIFIED, now `wear` in `qa/lib.mjs` |

## Open

| What | How sure |
|---|---|
| VLC stumbles on Reison's PC, also when the processor decodes. Missing: another video output, the statistics of VLC, the rate of the screen, the file | BLOCKED, it does not happen here |
| How smooth the glass is on the Intel graphics of a real PC | NOT TESTED, the window is tried in Wine |
| Vault: number of entries, dates and favourites can be read without the password | VERIFIED, a limit told in `SECURITY_ARCHITECTURE.md` |
| Vault: only pictures and PDF as documents, no other files on an entry | VERIFIED |

## The sites of the Media Downloader

The whole way (video, sound, quality, progress, stop, retry, list) is tried at every version against made-up sites on this computer (`media_api`, `media_real`). The real ones answer only from outside: `qa/sites.mjs`, workflow "sites". A site that refuses the computers of GitHub is BLOCKED: it says nothing about a home connection. NEXUS never signs in and never goes around a refusal.

27 December 2026, yt-dlp 2026.12.12, one public video each, in a low quality; every file was read to its end:

| Site | Video | Only the sound |
|---|---|---|
| TikTok | VERIFIED | VERIFIED |
| Facebook | VERIFIED | VERIFIED |
| X | VERIFIED | VERIFIED |
| Internet Archive | VERIFIED | VERIFIED |
| Instagram | VERIFIED | NOT TESTED, the video that was tried is silent |
| YouTube | BLOCKED, "confirm you're not a bot" | BLOCKED |
| Vimeo | BLOCKED | BLOCKED |

Lists of a real site: NOT TESTED.

## Next versions

1. **1.0.0.81 Media Downloader:** what `sites` finds, and retry without losing the first file.
2. **1.0.0.81 Private Vault:** other files on an entry, encrypted dates.
3. **1.0.0.82 Player and films:** VLC with the data from the real PC, sound and picture in time.
4. **1.0.0.83 Home and Dynamic Island:** same words, same states, same answers in every tool.
5. **1.0.0.84 Converter, Compressor, PDF:** every main path with real files, errors that say what to do.
6. **1.0.0.85 Weight:** starting time and memory, measured before and after.

The order follows what is found, not this list.
