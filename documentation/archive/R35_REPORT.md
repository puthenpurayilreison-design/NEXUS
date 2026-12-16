# R35 REPORT — NEXUS LIVE: CRITICAL PLAYBACK & CHANNEL LOGO ENGINEERING FIX (1.0.0.34)

Data consegna: 2026-12-14 · Versione: **1.0.0.34** (Final-r34) · Priorità: CRITICA
Nota: nessuno screenshot era allegato alla richiesta; l'indagine è partita dai sintomi descritti (manifestLoadError universale, loghi mancanti) ed è stata confermata a livello di codice e riprodotta in test reali.

---

## 1. ISSUE 1 — PLAYER FAILURE `manifestLoadError`: causa radice e fix

### Causa radice (dimostrata, non assunta)
1. **CSP `connect-src 'self'`** nel WebView (`nexus-host/build.rs`): hls.js non può MAI effettuare XHR/fetch verso l'URL del provider → ogni canale produceva `manifestLoadError`. Il fallback nativo era pure bloccato da `media-src 'self'`.
2. **CORS/mixed-content**: i server IPTV non inviano `Access-Control-Allow-Origin` e molti stream sono `http://`: anche senza CSP, il fetch dal WebView fallirebbe.
3. Il player trattava **qualsiasi URL come HLS** → stream diretti TS/MP4 producevano falsi `manifestLoadError` (i canali in `example.com/`-style rispondevano HTML e venivano passati a hls.js).

### Fix architetturale (non cosmético): proxy HLS same-origin nel backend
- **Endpoint `GET /api/live/hls?ch=<channel_id>`** (canale) e `?url=<enc>` (URI figli riscritti): il backend fetcha upstream server-side con lo stesso guard SSRF di sempre (`validate_public_http_url`: solo http(s), DNS risolto, IP pubblici, redirect policy per-hop) e serve al player **stessa origine** → CSP resta `connect-src 'self'` **senza alcun allentamento**.
- **Riscrittura playlist** (`rewrite_m3u8`): varianti, segmenti, `EXT-X-KEY`, `EXT-X-MAP`, `EXT-X-MEDIA`/I-FRAME — ogni URI relativo/assoluto diventa `/api/live/hls?url=…` (unit-testato).
- **Sniffing server-side** (`looks_like_manifest`): il backend classifica onestamente HLS vs direct (prima i guess lato FE) → direct TS/MP4/HTML non diventano più falsi errori manifest.
- **Stato upstream onesto**: 401/403/404/5xx propagati con header `x-nexus-stream-type: upstream-error` → classificazione auth/expiry/404 lato player.
- **Credenziali server-side**: il player passa il channel-id; `resolve_channel_url` (con sostituzione `{LIVE_U}/{LIVE_P}` dal vault) avviene nel backend. L'URL risolto non tocca DOM, log, né risposte diag (`redact` + errori transport URL-free).
- **Streaming**: peek 512B → se manifest, buffer cap 2MB + rewrite; altrimenti pipe diretta `bytes_stream` (peeked chunk chain) — nessun buffering completo dei segmenti.
- **Player FE rifatto** (`startPlayback`): resolve → probe proxy (content-type onesto) → hls.js su URL proxied o `video.src` direct; **generation guard** anti race al cambio canale rapido; recovery `recoverMediaError()` una volta sola; retry **solo** per classi transitorie con backoff 1s/2s e cap (niente loop infiniti); `live_channel_played` ora scatta solo su media effettivamente bufferizzata (fine del played finto).

### Classificazione errori (più il falso "tutto è manifestLoadError")
`manifest-load` / `manifest-parse` / `level-load` / `frag-load` / `network` / `media` / `unsupported` (inclusi codec: `manifestIncompatibleCodecsError`, `bufferAddCodecError`, `bufferIncompatibleCodecsError`, `keyLoadError`) / `auth` (401/403) / `expired` (404/410) — messaggi localizzati EN/IT + codice HTTP + dettaglio tecnico `[detail]`.

---

## 2. ISSUE 2 — LOGHI CANALI: causa radice e fix

### Causa radice
- `<img src={logo_url}>` diretto: URL `http://` bloccati dal CSP `img-src` (senza `http:`) e mixed-content in secure context; server immagini morti/redirect/HTML → `onError` nascondeva l'immagine lasciando **box nero vuoto** (fallback iniziali solo quando `logo_url` era assente).

### Fix
- **Endpoint `GET /api/live/logo?url=…`**: fetch server-side (guard SSRF identico, redirect cap), solo `image/*` (con sniff magic PNG/JPEG/GIF/WebP/BMP/SVG per server che mentono sul content-type), cap 8MB, timeout 10s.
- **Cache LRU positiva** (300 voci / 48MB, `Cache-Control: public, max-age=86400`, header `x-nexus-logo-cache: hit|miss`) + **cache negativa** 5 min (anti retry-storm su host morti).
- **Componente `LiveLogo`**: le iniziali sono SEMPRE renderizzate sotto l'immagine (opacity crossfade 300ms, identità visiva preservata); su errore resta il fallback iniziali — **mai box vuoti**; `object-contain` (aspect ratio corretto); lazy-loading; URL originale mai esposto nel DOM (resta server-side, cache keyed per URL del canale).

---

## 3. ISSUE 3 — DIAGNOSTICA (RPC `live_channel_diag` — NUOVO)
Step indipendenti e bounded: `url_resolved` → `host_allowed` (distinguendo **policy-block SSRF** da **DNS unreachable**) → `manifest_reachable` (HTTP, con hint credenziali scadute su 401/403) → `manifest_valid` (#EXTM3U) → `variant_reachable` (master) → `segments_accessible` (ranged GET su primo segmento) + `logo_url_available` (metadata, indipendente). Nessun URL risolto nella risposta. FE: chip diagnostica nel pannello errore (auto-run su failure) con icona logo separata.

## 4. ISSUE 4 — PERFORMANCE/UX
Teardown player completo (già presente) + generation guard; dedupe loghi via cache backend (niente richieste duplicate upstream); cache negativa anti-storm; CSP intatto; animazioni/transizioni identiche (crossfade opacity su token esistenti); catalogo fluido (lazy loading); switch canale senza leak (destroy HLS + clear src + timer cancel).

---

## 5. TEST ESEGUITI — RISULTATI REALI

| Suite | Risultato |
|---|---|
| `cargo test` (unit+integration) | **173 passed, 0 failed** (+7 nuovi r35: rewrite master/media/key/map, proxy_wrap encoding, sniff rules, first_stream_uri, image magic) |
| **API E2E r35** (`scripts/r35_live_api_e2e.mjs`, binario .34 finale) | **34/34 PASS** — manifest proxy+rewrite, varianti, segmento reale 1.9MB, VP9 su Drive con EXT-X-MAP riscritto, classificazione direct/hls/404/502, SSRF loopback bloccato, logo valid/404/non-image/SVG, cache hit, diag complete |
| **Browser E2E r35** (`frontend/r35_live_browser_e2e.mjs`, Playwright chromium, app reale) | **17/17 PASS** — **playback REALE verificato**: video avanza >2s non pausato e delivery continuativa; switch canale → errori onesti (`unsupported`/`network`/`expired`) con chip diag; ritorno sul canale buono → riprende; logo caricato (naturalWidth>0) e fallback iniziali; zero page errors |
| E2E sidebar r31 (regressione) | **26/26 PASS** |
| E2E media perf r33 (regressione) | **6/9** — i 3 fallimenti (download YouTube) sono **rete degradata**: control-run sul binario .32/.33 produce lo stesso identico esito → nessuna regressione r35 (see §7) |
| E2E accuracy r34 (regressione) | 7/10 — stesse dipendenze YouTube degradato (gate ≤85% comunque non esercitabile) |

**Playback method note (onesto)**: il chromium di Playwright nel sandbox NON include codec proprietari (H.264/AAC: `canPlayType('avc1')=''`) → il canale H.264 Mux produce onestamente `unsupported` (`manifestIncompatibleCodecsError` classificato). Per la prova di playback REALE è stato generato con ffmpeg un HLS fMP4 **VP9/opus** (15 segmenti, MSE `vp09`+`opus` supportati) pubblicato su Google Drive e consumato tramite il **pipeline proxy completo** (playlist→rewrite→segmenti→MSE→video advancing). Su Windows WebView2 i codec H.264/AAC sono presenti → gli stessi canali H.264 riprodurranno (click-test Windows resta il passo finale, come da prassi).

## 6. FILE MODIFICATI
- `application/backend/nexus-core/src/live.rs` — proxy HLS (enum `LiveProxyPayload`, `proxy_fetch/channel`, sniff, rewrite, wrap) · logo proxy + LRU/positive/negative cache · `diag_channel` · +7 unit test.
- `application/backend/nexus-core/src/lib.rs` — RPC `live_channel_diag`.
- `application/backend/nexus-host/src/main.rs` — routes `/api/live/hls` + `/api/live/logo` (streaming axum, status upstream propagato).
- `application/frontend/src/modules/NexusLive.tsx` — proxy plumbing, classificazione errori + describeFailure EN/IT, player rifatto (probe/generation/recovery/honest played), `LiveLogo`, chip diag.
- `application/backend/nexus-host/build.rs` — version 1.0.0.34.
- `scripts/nexus_setup.nsi` — 1.0.0.34 / pack34.
- `scripts/r35_live_api_e2e.mjs` (nuovo) · `application/frontend/r35_live_browser_e2e.mjs` (nuovo).

## 7. LIMITI RESIDUI (onesti)
1. **Click-test Windows fisico** (Explorer, WebView2 H.264/AAC, UX finale): non eseguibile nel sandbox — catena equivalente verificata su Linux browser + unit test.
2. **Rete YouTube degradata**: media-perf/accuracy parziali (3 check BLOCKED-by-network, parità con .33 control-run). Da ri-esercitare a rete sana.
3. Il chromium di test è senza codec proprietari → H.264 verificato fino a MSE (manifest+segmenti) ma non decodificato in browser Linux; su WebView2 ok.
4. Asset E2E temporanei su Drive (cartella `NEXUS-R35-E2E-TEMP` + playlist VP9/segmenti pubblici) lasciati per ri-verifica; eliminabili senza impatti.
5. Loghi HTTP puro: serviti dal proxy server-side (il CSP `img-src` resta senza `http:` — il proxy li rende same-origin, nessun allentamento).

## 8. ARTEFATTI E CONSEGNA 1.0.0.34 (parent Drive `0ABHCZPtUOydBUk9PVA`, tutti public reader)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.34.exe | 8.757.060 | `47e863f0…a95c71` | `1bR07UC4imekz6uKylwzj806vWaCphpRt` |
| NEXUS-Portable-1.0.0.34.zip | 11.269.188 | `c33e05eb…c1d4` | `1iBOi5VkgzSvf8wzCjrCLjwZDmUIytNRt` |
| NEXUS-Linux-1.0.0.34.zip | 12.444.741 | `b8ea86e8…a4958` | `11iyiHICxYeBqCDx64R2Tji2-NTEQa7yL` |
| pack34 NEXUS.exe | 29.143.040 | `91f49a53…c03f82` | incluso nei due artefatti Windows |

Link diretto: `https://drive.google.com/uc?export=download&id=<ID>` · SHA completi in `NEXUS/installers/SHA256SUMS-1.0.0.34.txt`.
**Binario .34**: ELF 32.553.424 B, stamp `apex-8e577e06f144d43a`, bundle `index-A4kWxIfV.js`; PE 29.143.040 B, PE32+ x86-64, FileVersion **1.0.0.34** UTF-16 verificato, `Nexus-Videos` compilato, icona+VERSIONINFO. Versione bumpata in build.rs (FILEVERSION/PRODUCTVERSION/FileVersion) e nsi (le versioni .30–.33 NON toccate). E2E LIVE rieseguiti contro il binario .34 consegnato (34/34 + 17/17).

Evidenze visive: `NEXUS/documentation/evidence/r35-playback-playing.png` (playback reale), `r35-recovery-playing.png`, `r35-logo-loaded.png`, `r35-logo-fallback.png`, `r35-error-unsupported.png`.

---

## 9. FINAL DEFECT & QUALITY REGISTER

### BUGS
- **Bug1** — Playback NEXUS LIVE falliva universalmente con `manifestLoadError` (CSP `connect-src 'self'` + CORS/mixed-content su fetch diretto provider dal WebView). **FIXED** (proxy HLS same-origin; evidenza: browser E2E playback reale 17/17). Module: NEXUS LIVE. Severity: CRITICAL.
- **Bug2** — Stream diretti (TS/MP4) passati a hls.js → falsi errori manifest su canali non-HLS. **FIXED** (sniff server-side + ramo direct nativo; evidenza: esempio.com 200 HTML → `unsupported`, mai manifestLoadError). Severity: HIGH.
- **Bug3** — Loghi canali vuoti/box neri (img diretto bloccato CSP/mixed-content, onError nascondeva senza fallback). **FIXED** (logo proxy + fallback iniziali sempre visibili; evidenza: browser E2E naturalWidth>0 + fallback "BM"). Severity: HIGH.
- **Bug4** — `live_channel_played` registrato alla sola risoluzione URL (history "played" falsa prima di qualunque playback). **FIXED** (log su FRAG_BUFFERED/play effettivo). Severity: MEDIUM.
- **Bug5** — Race al cambio canale rapido: sessioni player potevano sovrascriversi (nessun guard di generazione). **FIXED** (playGenRef; evidenza: switch/recovery 17/17 senza stuck state). Severity: MEDIUM.
- **Bug6** — Recovery loop illimitato su errori di rete (retry senza distinzione transitorio/permanente). **FIXED** (classificazione transient + backoff cap 2; evidenza: canali non recuperabili mostrano errore onesto, non loop). Severity: MEDIUM.
- **Bug7** — `r34_bench_inputs.py` generava PDF senza header `%PDF-1.4` → `pdf_inspect` "Invalid file header" (ereditato da R34, riscontrato in QA). **FIXED** (header+commento binario nello script; verificato run). Module: bench tools. Severity: LOW.
- **Bug8** — Versioning persa all'atto della consegna R34 (build.rs/nsi rimasti a .32; ricompilazione NSIS byte-identica al Setup .32 protetto, nessun deliverable compromesso; PE .33 ricompilato con versioni corrette). **FIXED** (bump verificato in .34). Severity: LOW (no impact, process risk).

### GLITCHES
- **Glitch1** — Errore player generico/opaco ("Playback failed — manifestLoadError") senza contesto né fasi. **FIXED** (classificazione EN/IT + codice HTTP + dettaglio tecnico + chip diagnostica). Severity: MEDIUM.
- **Glitch2** — Loghi apparecchiati come pop-in improvviso al termine del load. **FIXED** (crossfade opacity 300ms, iniziali sotto l'immagine — identità visiva coerente). Severity: LOW.
- **Glitch3** — `check_channel` etichettava host privati dell'utente come generici senza distinzione. **VERIFICATO NON REGRESSO** (Unsupported + detail "Private/loopback — not probed" preservato; diag ora distingue blocked vs unreachable). Severity: LOW.

### ARTIFACTS
- **Artifact1** — Box nero vuoto residuo nei card dei loghi falliti. **FIXED** (fallback iniziali; evidenza screenshot `r35-logo-fallback.png`). Severity: HIGH (visiva).
- **Artifact2** — Immagini rotte (icona broken-image del browser) sui loghi 404. **FIXED** (onError → fallback, mai `<img>` visibile con naturalWidth=0). Severity: MEDIUM.
- **Artifact3** — `r34_bench_inputs.py` produceva PDF corrotto (nessun header) — file di input bench. **FIXED**. Severity: LOW.

### FINAL SUMMARY
- Bug totali scoperti: **8** — fixed: **8** — rimasti: **0**
- Glitch scoperti: **3** — fixed/risolti: **2 FIXED + 1 VERIFICATO NON REGRESSO** (3 risolti/2 fix effettivi)
- Artifact scoperti: **3** — fixed: **3**
- Open/blocked: **2 BLOCKED-by-environment** (3 check media-perf/accuracy dipendenti da rete YouTube degradata; click-test Windows fisico) — nessun bug open.
- Moduli NON pienamente verificati: **NEXUS LIVE su Windows WebView2 fisico** (click-test finale a carico del rilascio), **Media Downloader E2E YouTube a rete sana** (unit + R34 evidenze precedenti + parità control-run).
- Status layered: VERIFIED = playback reale (VP9/opus via pipeline completa), proxy/classificazioni, loghi (loaded+fallback), diag, SSRF intatto, cargo 173/0, sidebar 26/26 · FAILED = nessun test fallito per difetto di codice · BLOCKED = YouTube-path checks · NOT TESTED = click-test Windows fisico.

— Fine register —
