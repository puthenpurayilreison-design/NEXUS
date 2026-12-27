# Quality register

Kept from version to version: what was found, how sure we are, what is still open and what comes next. Every version updates it.

**VERIFIED** seen and reproduced, or proved by a test · **OBSERVED** read in the code or seen once · **HYPOTHESIS** likely, not proved · **BLOCKED** cannot be tried from here · **NOT TESTED** nobody has tried.

## 1.0.0.80 (in preparation, not released)

Ordered ≠ done ≠ proved. The version is not out, the full GitHub suites are not green yet (suites 1/2/3 were red on commit `49b2b45`), and no test was removed, skipped or softened. A checkpoint of buttons+credits+pages is saved online on branch `muse-1.0.0.80` (commit `8921198`); that is a save, not a release. The reviewer approved that checkpoint statically; the art director did **not** approve it for release. Both approvals are required.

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

### Open in 1.0.0.80

| What | How sure |
|---|---|
| Credits in the browser and on GitHub: `credits`, `credits_film` (pressed-fast), `credits_life`, `credits_stills` after the `cosmos.ts` change; no stills/video of the single camera move yet, final rest not seen | NOT TESTED |
| X in light theme is still a black button with white words (`stageThemes.ts`); ordered white with dark words in both themes | VERIFIED in pictures (`app-x-light.png`), fix ordered, not done/proved |
| TikTok button is a plain black pill with no cyan/pink identity; its accent is not used in the button | VERIFIED in pictures, fix ordered, not done/proved |
| Real backdrop bend only on hero buttons (max 4); thin/none/tinted buttons are drawn glass. "Every button 78% + real bend" is not true as it stands | VERIFIED in code (art director), open |
| Wide Download button (507×56) is excluded from the press lens/squash (`width>340 \|\| height>60`); Download → ring → Open states not proved in pictures; the morph was instant because the pane transition dropped `width` | OBSERVED in code, fix ordered, not proved |
| Contrast on real pixels including veil + `em` opacity 0.86, all platforms/themes | NOT TESTED |
| Orange outline on Video/Audio/Cover: removed in code, keyboard ring kept | OBSERVED in code; NOT proved in pictures |
| Whole-app pictures: nexus/classic/gold themes, pressed state, keyboard/mouse focus, motion-off stillness, pages/Home | NOT TESTED |
| `release.yml` online still says `V: 1.0.0.79`: pushing it was refused, exact errors: snapshot `403 Resource not accessible by integration` (git/trees) and single file `403 refusing to allow a GitHub App to create or update workflow \`.github/workflows/release.yml\` without \`workflows\` permission`. Never work around it; do not launch the release while online still says 1.0.0.79 (it would overwrite the published 1.0.0.79) | VERIFIED, BLOCKED on the `workflows` permission Reison is granting |
| Binary installers of 1.0.0.79 not yet moved to `installers/old/` online (the snapshot route does not support binaries/deletions); only the new `SHA256SUMS` there is saved | VERIFIED |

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
| Retrying a finished download forgets where the first file is before the second is ready (the file itself stays) | OBSERVED |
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
