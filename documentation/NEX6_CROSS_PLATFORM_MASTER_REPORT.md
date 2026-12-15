# NEX-6 — NEXUS CROSS-PLATFORM MASTER REPORT
**Data:** 2026-12-12 · **Issue:** NEX-6 `20aa136a-6708-4367-86d1-a1dbbd083100` · **Stato:** implementazione completa nel sandbox, test emulati verdi, deploy NON eseguito

---

## §1 — MODIFICHE ARCHITETTURA

**Modello a tre edizioni (nessuna rimozione, nessun downgrade desktop):**

| Edizione | Runtime | Backend | Stato |
|---|---|---|---|
| **Windows Desktop** (FLAGSHIP) | Tauri/WebView2 `nexus-desktop` | in-process `nexus-core` | INTATTA — zero modifiche; resta primaria |
| **Web connessa** | browser → `nexus-host` HTTP (attuale :4173) | `nexus-core` completo via `/api/rpc` | full capability |
| **Web statica (CDN/Netlify)** | browser solo | **nessuno** — detection onesta | capability limitate dichiarate |

- `frontend/src/api/client.ts`: nuovo `NexusBackendMode` (`'tauri' | 'rpc' | 'static'`), `getBackendMode()` fa probe **una sola volta** su `GET ./api/health` (richiede JSON oggetto); `nexusRpc` su static fa **fail-fast** con `BACKEND_UNAVAILABLE` e messaggio onesto ("serve NEXUS Desktop, oppure connetti l'edizione web a un engine attivo") invece di 3 retry contro il vuoto. Su `rpc` resta la retry-ladder 0/350/900 ms esistente. Nessun flusso desktop toccato (`isTauriDesktop()` primo branch).
- **Vault RPC estese** (`nexus-core/src/lib.rs`, prima di `vault_lock`): `vault_initialize_method`, `vault_unlock_credentials`, `vault_change_auth_method`.
- **DB** (`nexus-core/src/db.rs`): 9 `ALTER TABLE vault_meta` in `Database::open` (migration additive, idempotenti).
- **Host** (`nexus-host`): ora supporta `NEXUS_WEB_DIR` per servire il bundle da disco (dev) invece dell'embed; embed invariato per il binario Windows. SPA fallback già presente.
- **FE**: bundle `index-CiSsRv6j.js`; web-bundle include ora `_redirects` + `_headers` per Netlify.
- Routing: **hash-based** (`#/modulo`) → funziona su qualunque host statico senza rewrites lato server.

## §2 — MATRICE BROWSER (ENGINE-LEVEL)

| Capacità | Chrome/Chromium desktop | Firefox desktop | Safari iOS (WebKit) | Chrome iOS (WebKit) | Windows app |
|---|---|---|---|---|---|
| Boot app + nav 14 moduli | ✅ | ✅ | ✅ | ✅ (stesso WK) | ✅ |
| Temi (6: nexus/glass/gold × dark/light) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Liquid glass + `-webkit-backdrop-filter` | ✅ | ✅ (prefissi accoppiati) | ✅ | ✅ | ✅ |
| Reduced motion (OS + toggle) | ✅ JS-driven | ✅ | ✅ | ✅ | ✅ |
| Clipboard **write** | ✅ | ✅ | ✅ (guard + fallback execCommand) | ✅ (guard) | ✅ |
| Clipboard **read** (paste URL) | ✅ gesture | ✅ gesture | ⚠️ richiede gesture+secure ctx (già in try/catch con messaggio) | ⚠️ idem | ✅ |
| Upload file/Blob (octet-stream) | ✅ | ✅ | ✅ | ✅ | n/a (IPC) |
| `100dvh` + safe-area (Dynamic Island/home indicator) | ✅ | ✅ | ✅ (`viewport-fit=cover`) | ✅ | n/a |
| Tab bar mobile + sheet More | ✅ | ✅ | ✅ | ✅ | sidebar desktop |
| Storage engine (SQLite lato host) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Persistenza segreti Vault | ✅ engine | ✅ engine | ✅ engine | ✅ engine | ✅ |

**Nessuna API critica senza feature-check**: clipboard ora con `navigator.clipboard && window.isSecureContext` + fallback `execCommand('copy')`; probe health con check content-type JSON.

## §3 — MIGLIORAMENTI iOS/WEBKIT, FIREFOX, CHROME

**iOS/WebKit (fase ②③):**
- `index.html`: `viewport-fit=cover` + `<meta name="theme-color" content="#0b1120">`.
- Root `100dvh` inline (niente altezze fisse con 100vh che taglia sotto la toolbar iOS).
- `index.css`: blocco mobile — `--nexus-tabbar-h:62px`, `.nexus-mobile-tabbar` (posizione fixed + `env(safe-area-inset-bottom)` + blur leggero), `.nexus-safe-top`, `@media (max-width:1023px)`: input/textarea/select `font-size:16px` (anti-zoom iOS), `.nexus-scroll-y`.
- **61/61** dichiarazioni `backdrop-filter` con gemello `-webkit-` (da 41: trovate e prefissate le 22 su var-material/none/guard, +2 falsi-positivi in commenti riparati).
- Sidebar `hidden lg:flex` → sotto 1024px nav dedicata: `MobileTabBar` (5 tab fisse **home/ai/media/downloads/vault** + sheet "More" `LayoutGrid` con le 10 voci raggruppate per `NAV_GROUPS`, chiusura al navigate). Testids: `nexus-mobile-tabbar`, `mobile-tab-{id}`, `mobile-tab-more`, `nexus-more-grid` (GlassModal), `mobile-more-{id}`.
- Clipboard guard `copyTextToClipboard()` in `client.ts`, usata in AiMarkdown (code + CSV), DownloadManager (SHA-256 + bookmarklet) — i restanti call-site già toléranti (`?.` + `.catch`).
- Nessun hover-only nelle nuove UI (stati `active:` su tab).

**Firefox (fase ④):**
- Verificato con firefox-1543 reale (headless): boot, temi, tabbar, vault flow completo — vedi §10.
- CSS già a 61/61 prefissi; nota: su Firefox blur multipli restano selettivi (nessuna regressione riscontrata nello smoke).

**Chrome desktop:** regression suite completa verde (§10); nessuna modifica comportamentale.

## §4 — CONFIG NETLIFY (COMPLETA, IN `frontend/`)

- **`netlify.toml`**: `base = "application/frontend/"`, `command = "npm run build"`, `publish = "application/frontend/web-bundle"`, `NODE_VERSION=20`.
- **`public/_redirects`**: `/*  /index.html  200` (SPA fallback; `#`-routing già self-contained; `/api/*` cade nel fallback → la probe health risponde non-JSON → static edition detection).
- **`public/_headers`** su `/*`: `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` (camera/mic/geo/payment negati), **CSP** (`default-src 'self'`, `style-src 'self' 'unsafe-inline'` per gli inline styles del design system, `img/media https:` per preview media, `connect-src 'self' https: http:` per un eventuale engine remoto, `object-src 'none'`); su `/assets/*` cache `max-age=31536000 immutable`, su `/index.html` `no-cache`.

**Architettura consigliata per op lunghe (dichiarata, non implementata):** FE statico su Netlify; op brevi/stateless (es. health, OGP fetch) come Netlify Functions facoltative; **backend Rust `nexus-host` hostato separato** per lavoro lungo (conversioni, download, AI) raggiunto via `connect-src` — mai forzare Rust in serverless.

## §5 — STATUS REALE DEPLOY: **NON ESEGUITO** ⚠️

Nessun deploy Netlify è stato fatto: **nessun accesso autorizzato esiste** (connector disponibili: google_drive, linear, notion, vercel — **Netlify assente**). Config, redirect, headers e detection static-edition sono pronti e testati in locale servendo lo stesso bundle via `NEXUS_WEB_DIR`. Istruzioni per il deploy quando autorizzato: `cd application/frontend && netlify deploy --prod --dir web-bundle` (o UI Netlify con i setting del toml, repo push). **Dichiarazioni di deploy in questo report: zero.**

## §6 — MATRICE MODULO-PER-MODULO (classi: FULL browser / WEB-IMPL / RICHIEDE ENGINE / RICHIEDE WINDOWS / N.D.)

| Modulo | Chrome/Firefox desktop (engine attivo) | iOS WebKit (engine attivo) | CDN statico (no engine) | Windows app |
|---|---|---|---|---|
| Home Command Center | RICHIEDE ENGINE (telemetry RPC) | RICHIEDE ENGINE | shell + navigazione (telemetry card con stato onesto) | ✅ full |
| AI Assistant (OmniBrain) | RICHIEDE ENGINE (+Ollama locale) | RICHIEDE ENGINE | N.D. onesto | ✅ full |
| Media Downloader | RICHIEDE ENGINE | RICHIEDE ENGINE | N.D. | ✅ full |
| Download Manager | RICHIEDE ENGINE | RICHIEDE ENGINE | N.D. | ✅ full |
| File Converter | RICHIEDE ENGINE (ffmpeg/lopdf) | RICHIEDE ENGINE | N.D. | ✅ full |
| Compressor | RICHIEDE ENGINE | RICHIEDE ENGINE | N.D. | ✅ full |
| Images→PDF Studio | WEB-IMPL (pdfjs client-side) | WEB-IMPL | **FUNZIONA** | ✅ full |
| QR Studio | RICHIEDE ENGINE (gen/decode) | RICHIEDE ENGINE | N.D. | ✅ full |
| **Private Vault** | RICHIEDE ENGINE (crypto Argon2id lato engine) | RICHIEDE ENGINE | N.D. — mai crypto nel browser statico | ✅ full |
| Temp Mail | RICHIEDE ENGINE (API esterne) | RICHIEDE ENGINE | N.D. | ✅ full |
| Temp Number | RICHIEDE ENGINE | RICHIEDE ENGINE | N.D. | ✅ full |
| PC Analyzer | RICHIEDE ENGINE (sysinfo) | RICHIEDE ENGINE | N.D. | ✅ full |
| Cleaner & X-Ray | RICHIEDE ENGINE (filesystem host) | RICHIEDE ENGINE | N.D. | ✅ full |
| Settings | WEB-IMPL (temi/prefs localStorage) + engine per settings salvate | WEB-IMPL | temi/prefs OK | ✅ full |

Nessuna rimozione silenziosa: su CDN i moduli engine-dependent rispondono `BACKEND_UNAVAILABLE` con messaggio che rimanda a NEXUS Desktop. (I card UI "static-honest" per singolo modulo sono lavoro futuro, §13.)

## §7 — IMPLEMENTAZIONE VAULT (DESIGN CORRETTO UTENTE, 12 DIC)

**Correzione ricevuta dall'utente:** i 3 tipi di accesso NON sono modi di sblocco — il Vault si apre **SOLO con Master Password**; i 3 tipi sono **credenziali che si salvano DENTRO** il vault. Implementato così:

**Sblocco vault = password only (revert allo schema NEX-5):**
- Setup card: Master Password + conferma (niente selector 3 metodi, niente schermate PIN/Code/email/key). Nota informativa: "dentro il Vault puoi salvare 3 tipi di access credential".
- Unlock card: solo campo Master Password (niente PIN/code/email/key fields).
- RPC usate: `vault_initialize {master_password}` / `vault_unlock {master_password}` (legacy). Le RPC NEX-6 a 3 metodi restano nel backend come codice testato MA non esposte in UI (il metodo del vault è sempre `password`).
- Rimossi dall'UI: modal change-method, modal access-key-issued, card auth-method nel workspace.

**3 tipi di accesso salvati DENTRO il vault** (record cifrati come tutto il resto, campo `credential_type` nel payload cifrato — zero migration DB, serde default per item legacy):
1. **Email + Password** (`email_password`) → email nel campo `email`, password nel campo `password`; badge Mail.
2. **Code + Password** (`code_password`) → code/PIN nel campo `username`, password nel campo `password` — ENTRAMBI salvati insieme, come il servizio li richiede; badge Hash.
3. **Access Key** (`access_key`) → chiave nel campo `password` (API key, token, license key); badge Fingerprint. "Perderla = perdere quell'accesso" dichiarato in UI.
Più tipo **Generic** (default, form completo legacy username/email/password/url/notes).

**UI**: nel modal New/Edit Record il selector "Saved access type" (4 opzioni, testids `vault-cred-type-generic|email|code|key`) mostra SOLO i campi pertinenti (email per Email+Pass, Code/PIN per Code+Pass, chiave per Key) e le card in lista mostrano il badge del tipo (`vault-item-type-badge`). Validazioni per tipo: email regex, code non vuoto, key non vuota. Il crypto NON cambia: tutto il payload resta cifrato XChaCha20-Poly1305 sotto il DEK.

## §8 — TEST CRYPTO/SECURITY (RUN REALI)

`cargo test -p nexus-core --lib` → **95/95 PASS** (88 legacy + 7 NEX-6):
- `nex6_email_password_method_lifecycle` — init/unlock/change/status per email+password;
- `nex6_pin_password_requires_both_factors` — PIN da solo rifiutato, password da sola rifiutata, entrambi OK; throttle `pinpw` dopo il 3° fallimento;
- `nex6_access_key_method_lifecycle_and_generation` — generazione 30char, unlock, import;
- `nex6_change_method_preserves_data_and_recovery` — item criptato sopravvive al cambio metodo, recovery key resta valida, DEK invariato;
- `nex6_recovery_resets_method_and_data_survives` — reset a password, dati intatti;
- `nex6_legacy_vault_still_reports_password_method` — vault pre-NEX6 → `auth_method:"password"` senza migration destructive.
Più: `nex6b_saved_credential_types_inside_password_vault` — i 3 tipi salvati dentro il vault (email_password/code_password/access_key), tipo non supportato rifiutato, lock+unlock password-only, valori sopravvivono al round-trip. E: tamper/recovery/throttle legacy verdi (`vault_full_lifecycle_tamper_and_recovery`, `r20_*_throttle_*`). **Security sweep UI**: sandboxing `/api/file` (403 su `/etc/passwd` e DB interni) confermato dalla battery.

## §9 — STORAGE E PERSISTENZA ONESTA

- **Dati utente (tutti i moduli + Vault cifrato)**: vivono nel **SQLite dell'engine** sulla macchina che gira `nexus-core` (nel desktop = PC utente; in web-connessa = macchina host). **Clear site data del browser NON tocca questi dati**; cambiare browser/dispositivo verso lo stesso host = stessi dati (stato server-side); dopo clear-data l'utente si ri-autentica al Vault.
- **localStorage browser**: solo preferenze UI (tema, snapshot boot tema, prefs dashboard, drafts). **Nessun segreto** — le chiavi Vault non esistono mai nel browser.
- **CDN statico**: nessuna persistenza dati utente per design (non c'è engine); app funziona come shell + moduli client-side.
- Desktop Windows: indipendente da sito/backend (ferro regola mantenuta).

## §10 — TEST CAMPAGNA: RISULTATI NUMERICI (tutte eseguite oggi, exit code reali)

| Suite | Engine | Risultato |
|---|---|---|
| `cargo test -p nexus-core --lib` (full) | — | **95/95** (2 run consecutivi puliti) |
| Vault subset (`vault::tests::`) | — | **10/10** |
| `e2e_playwright_suite.py` | Chromium | **37/37** (doppio run; vault test aggiornato al design corretto: setup password-only + salvataggio item Email+Password con badge) |
| `followup_verification_suite.py` | Chromium | **7/7** |
| `nex6_multiengine_smoke.py` (boot+render+tabbar+no-overflow-x @390×844) | **Chromium + Firefox + WebKit** | **3/3 PASS** |
| `nex6_vault_ui_webkit.py` CORRETTO (setup password-only → unlock password-only → salva Email+Pass / Code+Pass / Key dentro il vault → badge → lock → re-unlock → record sopravvivono, 13 step) | WebKit **e** Firefox **e** Chromium (host puliti separati) | **3/3 PASS 13/13 step** |
| tsc `--noEmit` | — | **CLEAN** |

Ambiente engine sbloccato in sandbox: firefox-1543 + webkit-2359 lanciabili via GTK3/gstreamer/codec libs estratti da .deb (`/var/tmp/gtk-libs`), wrapper webkit patchato (`minibrowser-wpe/MiniBrowser` prepend `LD_LIBRARY_PATH`+`GST_PLUGIN_PATH`), `HOME=/var/tmp/ffhome` (workaround "Could not find profile folder"), `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` solo per WebKit (check ldconfig di libx264), symlink `libSvtAv1Enc.so.4→2.3.0` (glibc 2.41 vs 2.43). Ricetta in `tests/nex6_multiengine_smoke.py` docstring + `/var/tmp/pw-browsers/ENGINE_ENV_SETUP.md`.

## §11 — EMULATO vs FISICO (dichiarazione onesta)

**Tutto quanto sopra è EMULATO su desktop Linux headless**: chromium-1243, firefox-1543, webkit-2359 (WPE MiniBrowser). Questi verificano logica app, CSS engine-level e flussi, **NON** sostituiscono il dispositivo fisico: iOS Safari reale ha tastiera virtuale, safe-area reale (Dynamic Island), gesture competition, WKWebView data-clamping (7 giorni), ITP; Windows Firefox/Chrome reali hanno GPU/driver diversi. **Campagna su dispositivi fisici ancora DA FARE** (checklist in §13). Nessun risultato di questa sezione va letto come "verificato su iPhone/PC Windows".

## §12 — LIMITAZIONI

1. Feature engine-dependent non disponibili su CDN statico (per design, messaggi onesti).
2. Verifica email non inclusa nell'edizione attuale (dichiarato in UI).
3. Clipboard **read** su iOS richiede user gesture + secure context (già gestito con messaggio; non bypassabile).
4. No Service Worker/PWA (nessun file sw.js; fuori scope NEX-6).
5. `showOpenFilePicker/showSaveFilePicker` non usati (compat); drag&drop standard.
6. Bundle embedded nel binario host: il FE su 4173 segue il binario o `NEXUS_WEB_DIR`; packaging 1.0.0.23 consegnato (§16).
7. Test fisici iOS/Windows non eseguiti (§11).

## §13 — LAVORO RESTANTE

1. ~~Packaging 1.0.0.23~~ **CONSEGNATO 12 DIC** (§16): trio Setup/Portable/Linux con backend credential_type + UI J_8Q-7JS, SHA256SUMS 21 righe verificato.
2. **Campagna fisica**: iPhone (Safari + Chrome iOS) e PC Windows (Firefox + Chrome): safe-area, tastiera, tab bar, clipboard, vault e2e, temi — compilare la matrice §2 con esiti reali.
3. **Deploy Netlify reale** quando autorizzato (§4/§5).
4. Facoltativo: Netlify Functions per op brevi + engine Rust hostato per op lunghe (architettura già dichiarata §4).
5. Facoltativo: card UI per-modulo "static-unavailable" stilizzate (oggi: errore RPC onesto via toast/bottone).
6. NEX-4 (pending su PC utente), NEX-3 (non ordinata). Installer r22 ora supersati dal trio 1.0.0.23 (§16), restano archiviati.

## §14 — FERRO REGOLA (VERIFICATO)

**Windows desktop = PRIMARY FLAGSHIP, intatto**: nessuna modifica a codice/primitive crypto di `nexus-desktop/` (solo metadata packaging per r23: versione in `tauri.conf.json`/`nsi`/`build.rs` PE-stamp, override opt `windows` crate in `Cargo.toml`), desktop operativo indipendente dal sito/backend. **Il web è edizione aggiuntiva, mai replacement**: nessuna feature desktop rimossa o degradata per limiti browser; le capability web aggiunte sono additive (detection statica, clipboard guard, nav mobile, prefissi CSS).

## §15 — DELIVERABLE

- Codice: `backend/nexus-core/src/{vault.rs,db.rs,lib.rs}` · `backend/nexus-host/` (NEXUS_WEB_DIR) · `frontend/src/{App.tsx,api/client.ts,modules/PrivateVault.tsx,components/AiMarkdown.tsx,modules/DownloadManager.tsx,index.css,index.html,types/nexus.ts}` · `frontend/{netlify.toml,public/_redirects,public/_headers}`.
- Bundle: `frontend/web-bundle/` → `index-J_8Q-7JS.js` (live su 4173 via NEXUS_WEB_DIR, embeddato nel trio 23).
- Test: `tests/nex6_multiengine_smoke.py`, `tests/nex6_vault_ui_webkit.py` (param `NEX6_BASE_URL`), e2e suite aggiornata al flusso Vault NEX-6.
- Host: pid 4173 con data dir `/var/tmp/nexus-reg-data`; engine env ricetta §10.
- **Installatori: trio 1.0.0.23 in `NEXUS/installers/` (§16) + SHA256SUMS.txt 21 righe.**
- NEX-5 standing: installer r22 archiviati in `/var/tmp/installers-archive/`.

## §16 — PACKAGING 1.0.0.23 (12 DIC, "dammi exe")

**Trio consegnato in `NEXUS/installers/`, tutti con backend NEX-6 (`credential_type`) e UI corretta `index-J_8Q-7JS.js` embeddata:**

| Artifact | Size (B) | SHA-256 (prefisso) |
|---|---|---|
| `NEXUS-Setup-1.0.0.23.exe` (NSIS, WebView2 bootstrap + taskkill pre-upgrade) | 8,559,601 | (vedi SHA256SUMS.txt) |
| `NEXUS-Portable-1.0.0.23.zip` (NEXUS.exe + marker + launcher bat) | 11,005,460 | (vedi SHA256SUMS.txt) |
| `NEXUS-Linux-1.0.0.23.zip` (nexus-host binario Linux) | 12,306,804 | (vedi SHA256SUMS.txt) |

Verifiche eseguite:
- **SHA256SUMS.txt**: 21 righe (17–22 storiche + trio 23 append-only); `sha256sum -c` → **6 OK** sulle righe presenti (trio 22 + trio 23), 15 righe storiche = file in `/var/tmp/installers-archive/` (atteso).
- **Stamp PE** dell'exe MSVC: `1.0.0.23` (risorsa VERSIONINFO via `llvm-rc`, corretta in `build.rs` — era ancora `.22`).
- **Stamp embed bundle**: `apex-70918ad6f073dae2` **identica** tra `nexus-host.exe` (Windows) e `nexus-host` (Linux) → stesso contenuto bundle embeddato byte-per-byte; `strings` conferma `index-J_8Q-7JS.js` in entrambi.
- **NEXUS.exe nel Portable zip** = hash identico al `nexus-host.exe` freshly cross-built (`7ed8eeac…`).
- Setup NSIS: VIProductVersion `1.0.0.23`, FileDescription "Final-r23"; OutFile 8,559,601 B; sezioni invariate (LICENSE, README-FIRST-RUN, icon.ico, bin/README-TOOLS.txt, registry uninstall, WebView2 check).

**Lezione cross-build (documentata, ripetibile):**
- Il flagship Windows **NEXUS.exe è `nexus-host` MSVC** con UI embeddata via `build.rs` (`include_bytes!` su `frontend/web-bundle`, stamp FNV1a `apex-…`) + icona/VERSIONINFO PE — NON il binario Tauri.
- `cargo xwin build -p nexus-desktop` (Tauri) **OOM-SIGKILL sul crate `windows` 0.62** in sandbox 2GB: provato -j1, opt-level=0, cgu=1, LLVM --threads=1, server fermi → 4/4 SIGKILL (picco >2GB del crate, non riducibile). NON ritentare in questa sandbox; su PC con ≥8GB RAM il comando funziona.
- Ricetta host MSVC (funziona, ~10 min): `cargo xwin build --release -j 1 --target x86_64-pc-windows-msvc -p nexus-host` con `XWIN_CACHE_DIR=/var/tmp/xwin-cache`, `/var/tmp/llvm19/bin` nel PATH (`clang-cl`, `lld-link`, `llvm-lib`, `llvm-rc`), shim `link.exe`/`lib.exe` in `/var/tmp/msvc-shims`.
- Versione PE: hardcoded in `nexus-host/build.rs` (FILEVERSION/FileVersion) — bumpare lì a ogni release, oltre a `tauri.conf.json` + `nexus-installer.nsi`.
- makensis: `NSISDIR=/var/tmp/nsis-debs/root/usr/share/nsis`, define assoluti `-DBIN_EXE -DASSETS_DIR -DLICENSE_FILE -DFIRST_RUN_README -DOUT_EXE`.

## §17 — R24: TAB BAR GLASS SLIDABILE + PLATFORM AUTO-RECOGNITION + SECURITY HARDENING (12 DIC)

**1. Tab bar mobile glass slidable** (`App.tsx` + `index.css`):
- Orizzontalmente **slidable** (touch swipe + trackpad) con scroll-snap, scrollbar nascosta, momentum iOS
- **Glassmorphism**: blur(22px) saturate(160%) + gemello -webkit-, hairline border, glow shadow
- **Indicatore attivo animato**: pill che scivola tra i tab (transform 420ms cubic-bezier(0.22,1,0.36,1), solo GPU)
- Auto-centering del tab attivo, press-scale feedback, labels intere (DOWNLOADS non più troncato)
- prefers-reduced-motion → transizioni 1ms; iOS: touch-callout none
- **Verificato 3/3 engine** (chromium+firefox+webkit: tabbar=True, no-overflow-x=True)

**2. Platform auto-recognition** (`src/platform.ts` + `main.tsx` boot):
- Rileva iOS/iPadOS/Android/Windows/macOS/Linux + input modality (touch vs fine pointer) + reduced-motion
- Esposizione CSS: `html[data-platform=…]`, `.nexus-touch`/`.nexus-fine-pointer` — hover solo su PC, safe-area su iOS
- Campi password vault: autoComplete new/current-password + spellCheck off

**3. Security hardening (nexus-host, flagship-safe — solo transport, nexus-core intatto)**:
- **CSP hash-based** con sha256 dell'inline theme-script (no unsafe-inline nel documento principale), computato a build-time in `build.rs`
- **Sandbox JS dedicata** `/sandbox.html` (null-origin, propria meta CSP permissiva) — la vecchia srcdoc ereditava la CSP del padre e il runner veniva bloccato; host esente header CSP su quella pagina
- Headers su ogni risposta: nosniff, Referrer-Policy, Permissions-Policy, COOP, CSP; frame-ancestors 'self' + preview sandbox
- **Guardia CSRF**: POST con Origin non permesso → 403 (verificato: evil.example.com → 403, same-origin → OK)
- **Rate limit per-IP**: 3000/min /api/rpc, 6000/min resto /api/* → 429 + Retry-After (verificato con burst; brute-force vault resta coperto dal throttle dedicato pre-Argon2 in nexus-core)
- ServeDir con ConnectInfo per IP reale; body limit: upload 512MB, RPC 4MB
- `_headers` Netlify corretto (era rotto: script-src senza hash bloccava il theme boot + sandbox)

**4. Verifica (tutte eseguite):** tsc CLEAN · e2e **37/37** (con security stack live) · followup **7/7** · smoke **3/3 engine** · 403/429 verificati via curl · CSP console-error-free

**5. Packaging 1.0.0.24** (trio refresh in `NEXUS/installers/`):
| Artifact | Size (B) | Verifica |
|---|---|---|
| `NEXUS-Setup-1.0.0.24.exe` | 8,567,979 | VI .24 Final-r24; NSIS ok |
| `NEXUS-Portable-1.0.0.24.zip` | 11,017,693 | NEXUS.exe hash = exe cross-built ✓ |
| `NEXUS-Linux-1.0.0.24.zip` | 12,335,853 | embed B4YHB8oT ✓ |

Stamp PE exe MSVC = `1.0.0.24`; stamp bundle `apex-337a54bf220d6acb` identica win/linux; SHA256SUMS 24 righe (append-only) → 9/9 OK sui file presenti. Bundle UI: `index-B4YHB8oT.js` (371.53 kB gzip 140.52).
