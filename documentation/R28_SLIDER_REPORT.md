# r28 — Universal Slider & Liquid Glass Experience · REPORT FINALE

**Data**: 2026-12-13 · **Versione consegnata**: 1.0.0.28 · **Label verifiche**: AUTOMATED TEST / LIVE EXECUTION dove marcato

---

## 1. Ogni slider/controllo scoperto e aggiornato

### Slider continui (7/7 migrati a NexusSlider — zero `type="range"` rimasti nell'app)
| Controllo | Modulo | Identità assegnata | Note |
|---|---|---|---|
| AI Temperature (0–2 ×0.05) | AiAssistant | **Energy** | gradiente teal→blu→gold, shimmer solo in interazione/hover; testid `ai-temp-input` preservato |
| Encoder Quality (60–100%) | PdfStudio (page-to-image) | **Crystal** | thumb ottico traslucido con specular; unico blur dell'intera famiglia |
| Watermark Opacity (5–100%) | PdfStudio | **Mechanical** | rail tecnico, thumb grigio-ingegneristico |
| Watermark Angle (−90–90°) | PdfStudio | **Mechanical + centerMark** | tacca centrale al nulla di rotazione |
| Watermark Scale (25–200% ×5) | PdfStudio | **Mechanical** | step discreto 5% |
| Logo Size (10–20%) | QrStudio | **Precision** | rail con 11 tacche renderizzate, passate→accent |
| Logo Padding (2–6 modules) | QrStudio | **Precision** | rail con 5 tacche |

### Controlli video/audio (2 player custom)
| Controllo | Modulo | Identità | Integrazione reale |
|---|---|---|---|
| Scrubber timeline + buffered | FileConverter preview video/audio | **Cinematic** | `HTMLMediaElement.currentTime` — seek solo al rilascio; buffered range reale dal browser (`m.buffered`), niente fake |
| Volume (0–1) + mute | FileConverter preview video/audio | **Waveform** | 12 barre legate a `m.volume`/`m.muted` reali; clear feedback mute/0/100% |
| Play/Pause/Replay, ±5s, time text | FileConverter preview | GlassButton + trasporto | eventi play/pause/ended/loadedmetadata/seeked/volumechange; `0:MM / MM:SS` allineato |

### Controlli segmentati (8 strip migrate alla pill spring condivisa)
1. MediaDownloader Download Mode (Video+Audio / Audio Only / Cover Image) — **disabled reale** per availability formati, accent per opzione
2. MediaDownloader playlist List/Grid view (icon-only con tooltip)
3. SystemCleaner unit SI/IEC toggle
4. SystemCleaner Storage X-Ray drive selector
5. FileConverter nav strip (Format Converter / Compressor / PDF Studio)
6. UniversalCompressor nav strip
7. PdfStudio nav strip

Già su SegmentedGlassBar e non toccati (subsystem corretto, "leave it alone"): MediaDownloader tabs, MD platform strip, PdfStudio 5-tool subtab, PcAnalyzer, SystemCleaner tab, FileConverter quality.

### Altro esaminato e volontariamente NON modificato
- DownloadManager: nessuno slider; progress bars gestite dal layer esistente.
- SettingsCenter: select (dropdown) per limiti/qualità — non slider; nessun range presente.
- HomeDashboard, PcAnalyzer: nessun controllo slider reale (Sliders* è solo iconografia lucide).

## 2. Stile e animazione assegnati
6 identità su un solo linguaggio Liquid Glass (rail glass, fill accent-NEXUS, thumb white-core):
- **Mechanical**: pieno inox/ghiaccio, marca centrale, nessuna decorazione → controlli numerici di sistema.
- **Precision**: tacche misurate al valore di step, illuminazione passata → controlli discreti.
- **Energy**: gradiente flusso + shimmer a 900ms **solo durante hover/drag** (zero loop a riposo) → inferenza AI.
- **Crystal**: traslucido ottico + specular highlight; **matte su gold theme** (blur rimosso via `[data-nexus-theme="gold"] .nxsl--crystal`, regola verificata nel CSS compilato).
- **Cinematic**: underlay buffered sotto il fill, playhead slittato → timeline media.
- **Waveform**: barre scalate al livello reale → audio.
Interazioni distinte ma coerenti: compressione thumb al press, spring 340ms cubic-bezier(0.22,1,0.36,1) al settle (annullata durante il drag per precisione assoluta), nessun neon eccessivo, palette royal-blue + gold NEXUS.

## 3. Architettura condivisa
- `src/components/NexusSlider.tsx` — unico componente slider; props `variant`, `ticks`, `centerMark`, `buffered`, `onScrubStart/End`, `formatValue`, `size`, `testId`; nessuna dipendenza aggiunta (0 new packages).
- `src/components/MediaTransport.tsx` — unico player; sostituisce `<video controls>`/`<audio controls>` nel preview; stesso schema testid `converter-preview-*`.
- `components/GlassUI.tsx` — SegmentedGlassBar esteso (disabled + title); nessun cambio a GlassCard/GlassButton (revert del widening temporaneo di GlassCard.onClick: il tipo era già corretto).
- CSS in `index.css` prefissato `nxsl-` (~330 righe) + tema gold override + reduced-motion.

## 4. Geometria e allineamento
- Track misurato via ResizeObserver; `railW = trackW − thumb`, `pad = thumb/2`.
- Mappatura normalizzata: `center_x = pad + t·(railW)`; fill width = center_x → **il fill termina esattamente al centro del thumb**.
- Snap a devicePixelRatio al settle (`Math.round(x·dpr)/dpr`) — pulito su HiDPI, senza errori percettibili durante il drag.
- Tacche: `left = i/(n−1)·100%` matematiche, non a mano.
- **AUTOMATED TEST**: `delta = thumbCenter − fillRight = 0` su 6/6 combinazioni tema e dopo drag (valore 1.55 → delta 0).

## 5. Integrazione video/audio
- Scrubber → `currentTime` al solo rilascio (niente flood di seek in drag); visual preview continuo durante il drag.
- Buffered → range reale che contiene `currentTime`.
- Volume/mute → `m.volume`/`m.muted` con feedback aria-valuetext "38%".
- **LIVE EXECUTION** (file MP3 reale convertito dal backend e preview aperto): play→label Pause; mid-drag 0:21/0:30; rilascio al 70% → `currentTime=22.2s` e playback continua da lì (23.2s dopo 1s); Pause ok; volume drag 90%→40% → `aria 0.38` **e `m.volume=0.38`**.
- **FIX BACKEND pre-esistente scoperto dal probe**: `/api/file` non supportava HTTP Range → ogni seek resettava a 0 (anche con il vecchio `<video controls>`). Ora 206 Partial Content (verificato curl: `206 / content-range: bytes 100-199/61693`).
- **NOT RUN live (dichiarato)**: transport VIDEO — il sandbox non ha encoder video (ffmpeg Playwright senza lavfi/image2); il path video condivide il codice audio (unica differenza: elemento `<video>` + click-to-toggle). Non simulabile onestamente → documentato, non fake.

## 6. Performance e fallback
- Zero loop a riposo: shimmer energy pausato; nessun rAF fuori dal drag; drag = direct DOM writes senza re-render React.
- Nessun WebGL, nessun canvas, nessuna dipendenza runtime aggiunta; observers/listeners/RAF tutti ripuliti all'unmount.
- Reduced-motion: flag NEXUS `data-user-motion-off` **e** `prefers-reduced-motion` → transizioni e shimmer disattivati, il controllo resta pienamente operativo (probe: drag funziona).
- Gold matte: `backdrop-filter:none !important` sull'unica variante blur (crystal).
- Keyboard: arrows ±step, Shift ×10, PageUp/Down ×big, Home/End; ARIA slider completo (valuemin/max/now/text, label, disabled).
- Convessità "liquid" del reference: replicata con CSS (gradiente + specular) — il loop WebGL2 del reference resta demo, non produzione (performance-first).

## 7. Test eseguiti e risultati reali
| Test | Esito |
|---|---|
| `npm run build` (tsc + vite) | ✅ verde ×2 (bundle `index-CO_W1RnY.js` 372 kB, hash stabile dopo revert tipi) |
| `cargo check -p nexus-host` | ✅ verde (dopo fix Body::From + unused import) |
| `cargo build --release` ELF Linux | ✅ 35.965.112 B (-j1) |
| `cargo xwin build` PE Windows | ✅ 28.276.736 B; version UTF-16 `1.0.0.28` + marker `nexus-particle-field` + bundle `index-CO_W1RnY.js` verificati nel binario |
| Geometria slider (probe Playwright, click reali) | ✅ delta=0 su 6/6 temi; drag→1.55 esatto; keyboard +0.05 |
| Gold matte rule | ✅ presente nel CSS compilato; token gold `#D4A853`/`#9A6B12` propagati |
| Transport audio LIVE | ✅ scrub→22.2s, volume reale 0.38, pause, buffered, 0 console error |
| Range server (curl) | ✅ `206 Partial Content` |
| Regression r27d particles | ✅ 51 span, reversals=0, geometria stage ok |
| Reduced-motion | ✅ drag operativo, transizioni off |
| makensis Setup .28 | ✅ 8.577.451 B; SHA256SUMS verify **3/3 OK** |
| Cleanup | ✅ 0 strip raw residue, 0 import orfani, 0 range nativi, CSS dead-check ok |

## 8. Limitazioni rimanenti (onesto)
1. **Transport video non testato live** (no encoder nel sandbox) — stesso codice dell'audio, validato per build e per condivisione di path; da verificare su macchina target con un file reale.
2. **Tauri/WebView2** non testato live su Windows (probe su Chromium headless); nessuna API fuori standard usata.
3. Il temo flip "sintetico" (setAttribute) non ricalcola i token — la matrice 6/6 è stata quindi eseguita **via flow reale di Settings** (persist → applyThemeToDocument).
4. Il flag `nexus-preview-*` su :4173 gira con backend r28 — per NEX-8 (A/B Qwen) resta valida la procedura esistente.
5. Multi-range Range requests non supportati dal server (fallback 200 full) — i browser media non li richiedono.

**Deliverable su Drive (cartella releases `0ABHCZPtUOydBUk9PVA`)**
- `NEXUS-Setup-1.0.0.28.exe` — 8.577.451 B — id `1Y04dVY_RlnSZeES8K9zyq5gMpw9k_EEn`
- `NEXUS-Portable-1.0.0.28.zip` — 11.053.386 B — id `10AFpMLX2toazjTWowTixhnP_FC0ELbwL`
- `NEXUS-Linux-1.0.0.28.zip` — 12.366.200 B — id `1AzzlAMIOGViuZhjE7KvWW0XfWcIyjbfF`
- SHA256SUMS.txt aggiornato (36 righe totali; verify 3/3 OK per .28)

**Connettori**: Linear NEX-10 Done · Notion sezione r28 (5 blocchi) · Figma release-note `2044936081` · Vercel check read-only (0 progetti, nessun deploy senza autorizzazione).
