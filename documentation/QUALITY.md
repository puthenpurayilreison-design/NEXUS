# Quality register

Kept from version to version: what was found, how sure we are, what is still open and what comes next. Every version updates it.

**VERIFIED** seen and reproduced, or proved by a test · **OBSERVED** read in the code or seen once · **HYPOTHESIS** likely, not proved · **BLOCKED** cannot be tried from here · **NOT TESTED** nobody has tried.

## Closed in 1.0.0.80

| What | How sure |
|---|---|
| Buttons were flat coloured blocks with only an edge shadow; now every button is a translucent pane of its own colour, hero buttons bend the backdrop | OBSERVED in code, `hand` glass test; pictures from GitHub |
| Sidebar could still be tagged/lensed in its brand/about/header buttons | VERIFIED by exclusion in pointerLight + CSS, `hand` sidebar snapshot |
| Orange outline stayed on Video when Audio was chosen with the mouse (focus ring left after drag/wheel) | OBSERVED in code, keyboard ring kept |
| Credits: ~0.94 s with no words between parts, leaving direction never flipped backwards, same-act click snapped camera, fast presses unmounted leaving words mid-fade, galaxy/ring/pair/sweep state snapped on interrupt | OBSERVED in code, `credits_film`/`credits_life` extended |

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
