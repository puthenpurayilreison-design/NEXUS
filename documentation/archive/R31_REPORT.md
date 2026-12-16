# NEXUS R31 — Report finale (§18)

**Versione**: 1.0.0.30 (build.rs e NSIS NON toccati — nessun bump senza autorizzazione, protezione release funzionante rispettata)
**Data**: 2026-12-13 · **Spec**: `uploads/NEXUS_Sidebar_and_Live_Master_Prompt.txt` (743 righe, Parte A–E)
**Regola §30**: nessun P0/P1 aperto. Nessun artefatto distribuito/packaging in questa release.

---

## 1. Modifiche e file toccati

### Parte A — Sidebar (Altro + NEXUS LIVE)
| File | Modifica |
|---|---|
| `frontend/src/App.tsx` | `ModuleId 'live'` + voce nav NEXUS LIVE in Media & Transfers; QR/TEMP MAIL/TEMP NUMBER spostati nel nuovo gruppo `Altro`; NAV_GROUPS + 'Altro'; hash route `live|nexus-live|iptv`; `toggleAltro()` persistito via `settings_save` (stesso canale di `sidebar_collapsed`, nessuno storage parallelo); auto-expand Altro su navigazione da sezione chiusa; `SidebarNav` riceve `altroOpen/onToggleAltro`; case render `<NexusLive>` con lazy loader `MODULE_LOADERS.live` |
| `frontend/src/components/SidebarNav.tsx` | `NavGroupKey + 'Altro'`; `renderNavItem()` estratto (markup identico tra gruppi e Altro: pill attiva, hover, hold-edge, aria, tooltip collapsed); sezione Altro con chevron animato, `aria-expanded`/`aria-controls`, transizione 0.18s con `disableMotion` respected, persist collapsed→divider; footer sempre raggiungibile |
| `frontend/src/types/nexus.ts` | `ModuleId` + `'live'`; `AppSettings.sidebar_altro_open: boolean` |
| `backend/nexus-core/src/settings.rs` | campo `sidebar_altro_open` (serde default=false), default `false` |

### Parte B — NEXUS LIVE
| File | Contenuto |
|---|---|
| `backend/nexus-core/src/live.rs` (NUOVO, ~1900 righe) | `LiveManager`: import M3U (URL/file) con report scarti per riga; import Xtream Codes (validazione player_api, password SOLO nel CredentialVault, URL template con `{LIVE_U}/{LIVE_P}`); refresh manuale/auto (`refresh_due`); catalogo con filtri (search/country/language/group/view/sort) e paginazione server-side; favorites; `record_play` (cronologia limitata a 500); `resolve_channel_url` (sostituzione segreto transiente, mai loggato); Health Engine (`check_channel` ranged GET, `classify_probe`, report per stato, NESSUNA auto-rimozione); gruppi nascosti per playlist; EPG XMLTV (quick-xml, mapping tvg-id, now/next UTC/local DST-safe); redaction URL (`redact_url_for_log`); SSRF guard (`validate_public_http_url`: scheme allow-list, DNS resolve tutti gli IP pubblici, redirect policy per-hop, limiti 25MB/5 redirect/30s); `remove_playlist` cancella tutto (canali+EPG+cronologia+segreto+row); `reset_all`; `decode_playlist_bytes` UTF-16LE/BE BOM |
| `backend/nexus-core/src/db.rs` | 5 tabelle additive `live_*` (playlists, channels, hidden_groups, epg_entries, play_history) + 5 indici — nessuna migrazione distruttiva |
| `backend/nexus-core/src/lib.rs` | `mod live;` + campo `LiveManager` + costruttore + 21 comandi dispatch `live_*` |
| `frontend/src/modules/NexusLive.tsx` (NUOVO, ~1500 righe) | gestore playlist (add/edit/remove/disable/refresh/interval), import modal 3 tab (Xtream con reveal temporaneo, M3U URL, M3U file via `stageWorkspaceFile`), catalogo con logo lazy + fallback iniziali, bandiera emoji ISO-2 + globo "Paese non specificato", viste Tutti/Preferiti/Recenti, filtri+categorie+preset ordinamento, ricerca debounced, infinite scroll (IntersectionObserver, pagine da 300), player reale HLS (hls.js lazy chunk + fallback nativo), favorite, health per-canale e "Check visible", report disponibilità, gruppi nascosti, EPG import URL/file + Now/Next, IT/EN toggle, empty state con playlist di prova iptv-org SOLO su click esplicito |

### Parte C — Media Downloader (bloccante)
| File | Modifica |
|---|---|
| `backend/nexus-core/src/media.rs` | staging per-job `out_dir.parent()/.staging/<hist_id>` (fallback `out_dir/.tmp-<hist_id>`), template `-o` puntato allo staging; success branch: printed path accettato SOLO se dentro staging canonicalizzato → `candidate_media_files` (14 estensioni media, esclude .part/.tmp/.txt/log/anteprime ytdl) → `file_nonempty` → `probe_media_file` (ffprobe, skip graceful se assente) → `unique_destination` ("Name (2).ext") → commit atomico (rename, fallback copy+remove) → DB `output_path`=dest finale; failure: exit code + `classify_staging_artifacts` (.part con MB, unmerged f137+f140) + stderr tail redatto; cleanup staging a fine job; 6 helper + 8 test `r31_media_pipeline_tests` |
| `frontend/src/modules/MediaDownloader.tsx` | label onesta "Stream Ready" → **"Formats detected"** (ispezione ≠ download) |

### Parte E — Brand-aware Media Downloader
| File | Modifica |
|---|---|
| `frontend/src/modules/mediaProviderTheme.ts` (NUOVO) | token tipizzati per provider dal BACKEND (`meta.platform`): YouTube #FF0000, Instagram #D62976+gradient, TikTok #EE1D52, Facebook #1877F2, X #2A2A2E, fallback NEXUS #1E5FCC; `providerThemeStyleVars` (--mdp-accent/-hover/-pressed/-soft/-gradient/-focus-ring/-cta-text) |
| `frontend/src/modules/MediaDownloader.tsx` | memo `providerTheme` dal platform backend (nessun text-match URL); segmented Download Mode con accent provider (rimossi #0D9488/#ffd479/#7C3AED fissi); qualità selezionata: bordo+soft accent provider (indicatore UNICO); check-circle accent; CTA con gradient/solid provider + `md-provider-cta` (hover brightness, focus-ring var, zero colore residuo al cambio provider); tema locale al modulo |
| `frontend/src/components/GlassUI.tsx` | fix doppio indicatore segmented: pill con classe condizionale `seg-accent-active` quando l'opzione ha accent → ring accent come UNICO marcatore |
| `frontend/src/index.css` | `.liquid-active-pill.seg-accent-active { border-color: transparent }` + stili `.md-provider-cta` |

### Dipendenze
- `package.json`: aggiunto `hls.js ^1.5.13` (chunk lazy `hls-*.js` 396 kB caricato solo a playback).

---

## 2. Gerarchia sidebar (finale)

```
Core & Intelligence:      NEXUS AI | PC Analyzer
Media & Transfers:        MEDIA DOWNLOADER | NEXUS LIVE | DOWNLOAD MANAGER
File & Document Studio:   Universal Converter | Universal Compressor | PDF Studio | Images→PDF
System & Security:        Private Vault | System Cleaner | Settings
Altro (espandibile):      QR STUDIO | TEMP MAIL | TEMP NUMBER
Footer:                   Collapse (invariato)
```
- Stato Altro persistito in settings (`sidebar_altro_open`), default chiuso.
- Voce attiva in Altro sempre individuabile: auto-expand alla navigazione (`navigateToModule`).
- Collapsed: chevron icon-only con tooltip "Altro — QR Studio, Temp Mail, Temp Number"; divider sopra.
- Badge Locked/X-Ray e subtitle invariati; zero duplicati di route.

## 3. Funzioni — COMPLETE / PARZIALI / NON IMPLEMENTATE

**COMPLETE (verificate)**: import M3U da URL e file locale; parser robusto (EXTINF attrs tvg-*, EXTGRP entrambi gli ordini, CRLF/LF, UTF-16 BOM, query string, scarti con riga+motivo); multi-playlist add/edit/remove(confirm)/disable/refresh manuale+auto; catalogo logo+bandiera con fallback; viste Tutti/Preferiti/Recenti; filtri paese/lingua/categoria/playlist; ricerca; ordinamento; nascondi gruppi senza cancellare (ripristino dal pannello); paginazione incrementale 300/pagina; preferiti su DB NEXUS; player HLS reale (play/volume/mute/fullscreen/PiP reale feature-detected/buffering/errore/retry con backoff esponenziale 1-2-4s, teardown ordinato su switch/unmount); EPG XMLTV import + now/next con fuso locale; Health Engine su probe reali con 5 stati; report disponibilità; segreti Xtream in CredentialVault; redaction URL nei report/log; SSRF guard con redirect policy; limiti 25MB/50MB file/redirect/timeout; sanitizzazione metadati; cancellazione completa playlist; import file via staging workspace; impostazioni playlist (nome/EPG/intervallo).

**PARZIALI**: timeline EPG — fornita come Now/Next per canale (non timeline grafica a barre; i dati XMLTV sono persistiti e interrogabili); "virtualizzazione" — realizzata come paginazione incrementale server-side + infinite scroll (equivalente funzionale per playlist da 10k+; il DOM non monta 10k card contemporaneamente); auto-refresh backend — `live_refresh_due` è invocato da timer frontend ogni 60s (nessun cron server-side nel host: documentato, comportamento identico con app aperta); catch-up/DVR non gestiti (fuori spec).

**NON IMPLEMENTATE (per decisione CTO documentata)**: Twitch/Vimeo temizzati in Parte E (nessun adapter backend, la spec vieta provider inventati — l'applica fallback NEXUS); PiP su browser senza supporto (bottone nascosto, mai finto); DRM/geoblock bypass mai implementati (esplicitamente vietati); canali preinseriti mai (solo import utente + opzione iptv-org su click).

## 4. Protocolli e limiti player

- HLS (.m3u8) via hls.js 1.5.13 (buffer 30s, retry manifest 2, timeout frag 20s); fallback nativo `video.canPlayType('application/vnd.apple.mpegurl')` (Safari).
- Progressivi MP4/WebM/MKV via URL diretto (src nativo).
- Non riproducibili: rtmp/rtp/udp (stato Health `unsupported`, messaggio esplicito); DRM (Widevine/FairPlay) non supportato e NON bypassato; stream geo-bloccati si presentano come `unavailable`/`temporary_error` reali.
- URL risolti transienti: le password Xtream vivono nel vault; il player riceve l'URL sostituito al volo (mai persistito, mai loggato).

## 5. Logo e bandiere — fonti

- Logo canale: `tvg-logo` / `stream_icon` della playlist dell'utente (nessuna directory esterna); `loading="lazy"` + `decoding="async"` + contenitore a altezza fissa (no layout shift) + fallback iniziali calcolate dal nome.
- Bandiera: codice paese da `tvg-country`/metadati (primo codice ISO-2 di liste tipo "it;en"), renderizzato emoji regional indicator — nessuna immagine esterna; assente → globo neutro con tooltip "Paese non specificato".

## 6. Schema DB/storage (additivo)

```
live_playlists(id PK, name, kind m3u|xtream, source_url REDACTED, file_path, host,
               username, epg_url REDACTED, refresh_interval_mins, enabled,
               channel_count, last_refresh_at, last_refresh_report JSON, created_at, updated_at)
live_channels(id PK, playlist_id FK, name, tvg_id, tvg_name, logo_url, group_name,
              country, language, url_template {LIVE_U}/{LIVE_P} per xtream, url_scheme,
              state untested|reachable|unavailable|temporary_error|unsupported,
              state_detail, last_checked_at, favorite, play_count, last_played_at, created_at)
              UNIQUE(playlist_id, url_template)
live_hidden_groups(playlist_id, group_name) PK doppia
live_epg_entries(id PK, playlist_id, tvg_id, start_utc, stop_utc, title, description)
live_play_history(id PK, channel_id, playlist_id, played_at)  — prune >500
Indici: playlist(name), (playlist,group), (tvg_id), epg(playlist,tvg,start), history(time DESC)
```
Segreti: `CredentialVault` (Windows Credential Manager / keyring sigillato XChaCha20 0600) chiave `live_xtream:<playlist_id>`. Nessun plaintext su disco.

## 7. Test — comandi e conteggi

| Suite | Comando | Esito |
|---|---|---|
| Type-check frontend | `npx tsc --noEmit -p tsconfig.json` | **PASS** (0 errori) |
| Build frontend | `npm run build` (vite) | **PASS** (NexusLive chunk + hls chunk lazy) |
| cargo check lib | `cargo check -p nexus-core -j1` | **PASS** (0 errori/warning, deny(warnings) attivo) |
| Test r31 Parte C+B | `cargo test -p nexus-core r31_ -j1` | **16/16 PASS** (8 media pipeline + 8 live) |
| Suite completa | `cargo test -p nexus-core -j1` | **159 passed, 0 failed, 1 ignored** (ignorato pre-esistente) |
| Build binario E2E | `cargo build -p nexus-host -j1` | **PASS** (dev profile) |
| E2E NEXUS LIVE live-network | RPC su :4173 | **PASS** (vedi §8) |
| E2E Media Downloader | RPC su :4173 | **PASS** (vedi §8) |

Test r31 (argomento verificato): m3u attrs/CRLF · m3u malformed/non-http con report · UTF-16 BOM · redaction userinfo+query · SSRF 7 blocchi · XMLTV offset +0100 · probe classification 6 casi · EXTGRP entrambi gli ordini · unique_destination collisioni · scan esclude .part/.tmp/.txt · classify partials/merge/empty · file_nonempty zero-byte/dir · probe rifiuta non-media · redact media.rs ×2.

## 8. E2E su backend reale (:4173, dati /var/tmp/nexus-reg-data)

**NEXUS LIVE**: import reale iptv-org IT → **350 canali** (report 0 scarti) · catalogo paginato total=350 con gruppi (Undefined 92, General 77, Movies 24, Sports 21) e logo · `live_channel_resolve` ok https · `live_channel_check` REALE su 111 TV → **reachable in 0.76s** · favorite+played+view Preferiti=1 · hide "Movies" → catalogo 326 (350−24) e pannello gruppi mostra hidden · search "TV" → 128 match · report stato: reachable 1 / untested 349 · SSRF `http://127.0.0.1:4173` → **BLOCKED** · remove senza confirm → **rifiutato**; con confirm → canali+cronologia cancellati · import file locale malformata (CRLF) → 2 importati, 3 scarti con riga+motivo (EXTINF senza nome, rtmp, URL orfano) · Xtream host inesistente → NETWORK_ERROR pulito (nessun crash).

**Media Downloader (Parte C)**: `media_inspect` YouTube "Me at the zoo" → platform YouTube, 6 formati, no DRM · `media_download` res-240 → job → **completed** · file reale `/var/tmp/nexus-reg-data/Downloads/NEXUS/Media/Video/Me at the zoo.mp4` **533.915 B**, `file(1)`: ISO Media MP4 · staging `.staging/<job>` rimossi a fine job (solo root vuota) · **zero** .txt/.part/preview nella cartella output · DB output_path = file reale.

**UI build**: bundle servito da :4173 contiene tutti i marker r31 (`nav-altro-toggle`, `sidebar_altro_open`, "Formats detected", `md-provider-cta`, `seg-accent-active`, `live-import-submit`, chunk `NexusLive-*.js` + `hls-*.js`).

## 9. NON ESEGUITI e perché

- **E2E UI cliccabile del player video nel browser sandbox** (play/pause reali su stream HLS): richiede un browser driver non presente nel sandbox; il player è verificato a livello di codice (eventi hls.js, teardown, retry) e la pipeline URL→stream è E2E reale via RPC. Serve: sessione utente reale o Playwright per completarlo.
- **E2E Xtream Codes con portale reale**: nessuna credenziale/portale disponibile in sandbox (vietato inventare/usa credenziali reali); verificati validation error reale + flusso URL-template testato in unità.
- **E2E EPG XMLTV da rete**: unit test coprono parser e mapping; nessun endpoint EPG pubblico stabile testato via rete.
- **Test dei 14 moduli pre-esistenti caso per caso via UI**: copertura statica (tsc + build + 159 test + 45/45 comandi RPC mappati al dispatch, 154 arms) — l'audit per-modulo UI puntuale è registrato NOT RUN per tempo/ambiente.
- **Windows/PE packaging r31**: vietato senza autorizzazione (protezione .30); nessun bump versione.

## 10. Priorità residua (nessun P0/P1)

- **P2**: timeline EPG grafica; cron engine server-side per auto-refresh a backend spento.
- **P3**: virtualizzazione a finestra (oggi paginazione incrementale); tema provider per Twitch/Vimeo se adapter futuri.

## 11. Rischi

1. Le playlist utente possono contenere migliaia di canali: paginazione a 300 riduce il carico; per oltre ~50k canali serve virtual window (P3).
2. Health probe su playlist enormi è sequenziale dal client (Check visible): consigliato eseguire a pagine, già imposto dal design.
3. hls.js chunk 396 kB lazy: primo playback scarica il chunk (una sola volta, poi cache).
4. Alcuni host Xtream bloccano ranged GET → il probe può dare temporary_error anche con stream funzionante (messaggio esplicito nel dettaglio stato).

## 12. Sicurezza

Zero credenziali reali nel repo/report/E2E (playlist di prova pubblica iptv-org, host fittizi). Password Xtream mai in DB/log/report. SSRF: loopback/private/link-local/CGNAT bloccati (test 7 casi). Limiti dimensione/redirect/timeout applicati a ogni fetch. Redaction su source_url/epg_url persistite e su ogni stderr loggato.
