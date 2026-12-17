# ARENA: parti da qui

Tutto quello che serve per lavorare su NEXUS, in una pagina. I comandi sono per **Linux**: per gli exe non serve Windows, li costruisce GitHub.

## 1. In tre righe

NEXUS è un programma per Windows fatto di due pezzi:
- **la pagina** (React + TypeScript), in `application/frontend/src/`;
- **il motore** (Rust), in `application/backend/nexus-core/src/`. La pagina gli chiede le cose con `nexusRpc('nome_comando', { … })`.

## 2. I comandi

| Voglio… | Comando |
|---|---|
| preparare tutto, una volta sola | `./nexus setup` |
| aprire l'app | `./nexus run`, poi http://127.0.0.1:4173 |
| modificare e vedere subito | `./nexus dev`, poi http://127.0.0.1:5173 |
| la foto di una pagina, con dati finti | `./nexus look media glassmorphism-dark` (finisce in `.run/shots/`) |
| sapere se ho rotto qualcosa | `./nexus check` |
| provare a fondo una parte | `./nexus test pages` (gli altri nomi sono al punto 5) |
| sapere quale file aprire | `./nexus find crediti` |
| iniziare una versione nuova | `./nexus new 1.0.0.46` |
| cambiare solo il numero di versione | `./nexus bump 1.0.0.46` |
| mandare e far costruire l'exe | `./nexus ship "cosa ho cambiato"` |

## 3. Il giro di lavoro

```bash
./nexus new 1.0.0.46                       # branch arena-1.0.0.46, partendo dalla versione più nuova
./nexus setup                              # solo la prima volta
# …modifiche, poi la riga in CHANGELOG.md…
./nexus look media                         # guarda la foto prima di dire che è fatto
./nexus ship "Media: pulsante più grande"
```

Dopo il push GitHub prova tutto, costruisce i pacchetti e li mette **nello stesso branch** (circa 17 minuti). Poi `git pull`: gli exe sono in `installers/`. Se tutti i test sono verdi, GitHub li pubblica anche nella pagina Releases. Lo stato si vede nella scheda Actions.

Un push senza costruire l'exe (solo documenti): scrivi `[skip ci]` nel messaggio.

## 4. Per cambiare X apri Y

Percorsi da `application/frontend/src/`.

### Pagine

| Pagina | File | Motore (`nexus-core/src/`) |
|---|---|---|
| Home | `modules/HomeDashboard.tsx`, `modules/home/` | `activity.rs`, `readings.rs` |
| NEXUS AI | `modules/AiAssistant.tsx` | `ai.rs`, `omnibrain_*.rs` |
| PC Analyzer | `modules/PcAnalyzer.tsx`, `modules/analyzer/` | `analyzer.rs` |
| Media Downloader | `modules/MediaDownloader.tsx`, `modules/media/` | `media*.rs` |
| Download Manager | `modules/DownloadManager.tsx` | `downloader.rs` |
| Converter, Compressor | `modules/FileConverter.tsx`, `modules/UniversalCompressor.tsx`, `modules/files/` | `converter.rs`, `compressor.rs` |
| PDF Studio | `modules/PdfStudio.tsx`, `modules/pdf/` | `pdf_studio.rs` |
| QR Studio | `modules/QrStudio.tsx`, `modules/qr/` | `qr.rs` |
| Private Vault | `modules/PrivateVault.tsx`, `modules/vault/` | `vault.rs` |
| System Cleaner | `modules/SystemCleaner.tsx`, `modules/cleaner/` | `cleaner.rs` |
| Settings | `modules/SettingsCenter.tsx` | `settings.rs` |
| NEXUS LIVE | `modules/NexusLive.tsx` | `live.rs` |
| Temp Mail, Temp Number | `modules/TempMail.tsx`, `modules/TempNumber.tsx` | `tempmail/`, `tempnumber/` |

### Aspetto e movimento

| Cosa | File |
|---|---|
| Colori, trasparenza e sfocatura dei 3 temi | `theme/themeRegistry.ts` |
| Vetro: bordo, luce sotto il puntatore, luci dietro | `styles/glass.css`, `components/GlassLights.tsx` |
| Micro-interazioni (icone, messaggi, etichette) | `styles/micro.css` |
| Etichette delle icone: basta scrivere `title="…"` | `components/Tips.tsx` |
| Pulsanti, finestre, selettori, cambio pagina | `components/GlassUI.tsx` |
| Righe, interruttori, numeri delle impostazioni | `components/Rows.tsx` |
| Menu a sinistra | `components/SidebarNav.tsx` |
| Nomi e ordine delle pagine (lista `NAV_ITEMS`), barra in alto, messaggi | `App.tsx` |
| Animazione di ogni piattaforma (YouTube, TikTok…) | `modules/media/PlatformShow.tsx` |
| Volo del logo quando incolli un link | `modules/media/StageScene.tsx` |
| **Crediti: nomi, ruoli, frasi, loghi** | `content/credits.ts`, un file solo. Le immagini sono in `application/frontend/public/credits/` |
| Crediti: movimento | `components/AboutModal.tsx`, `components/CreditsShow.tsx` |
| Stile di una pagina | `styles/<pagina>.css`; Settings, AI, LIVE, Temp e Crediti in `styles/pages.css` |
| Scene tonde della Home | `livingArt/` |

### Motore, finestra, pacchetti

| Cosa | File |
|---|---|
| Elenco dei comandi che la pagina può chiamare | `nexus-core/src/lib.rs`, funzione `dispatch` |
| Finestra di Windows, icona vicino all'orologio | `nexus-host/src/win32_webview.rs`, `nexus-host/src/main.rs` |
| Installer | `scripts/nexus_setup.nsi` |
| Cosa fa GitHub | `.github/workflows/release.yml` |

**Comando nuovo del motore**: aggiungi `"nome" => { … }` in `dispatch`, poi nella pagina `await nexusRpc<Tipo>('nome', { … })` da `api/client.ts`.

## 5. Test

`./nexus test` li fa tutti, `./nexus test <nome>` uno solo. Sono in `qa/`.

| Nome | Prova |
|---|---|
| `files_real` | Converter e Compressor |
| `pdf_real` | PDF Studio |
| `qr_real` | QR Studio |
| `media_real`, `media_api` | Media Downloader, con un sito finto |
| `dl_real` | Download Manager |
| `pages` | Settings, Temp Mail, Temp Number, LIVE, AI, con dati finti |
| `credits` | Crediti |
| `vault_real` | Private Vault |
| `ui` | errori dell'interfaccia in tutti i temi e grandezze: bordi, testi tagliati, sovrapposti o poco leggibili. `./nexus test ui 1440x900 gold-dark media` ne prova una parte |
| `clean_real` | System Cleaner, con una cartella finta |
| `engine` | il motore Rust |

Se un test cerca un testo che hai cambiato apposta, correggi il test.

## 6. Regole

1. **Mai su `main`, mai `--force`.** Il merge lo decide Reison.
2. **Il repository è pubblico**: niente password, chiavi, email, dati personali, link IPTV veri.
3. **Gold resta opaco**: nessuna sfocatura. Il vetro vale solo per `[data-nexus-theme='glassmorphism']`.
4. **Le animazioni si spengono**: in TypeScript `isMotionDisabled()`, in CSS `html[data-user-motion-off='true']`.
5. **Mai numeri inventati**: percentuali, qualità e formati sono quelli che il motore ha misurato.
6. Niente DRM, paywall o contenuti privati. I file cancellati vanno nel cestino.
7. `web-bundle/` non si tocca a mano: lo crea la build, e va nel commit.
8. Cerca i colori nelle variabili (`--text-primary`, `--nexus-accent`, `--mat-standard-bg`…), non scriverli a mano: così funzionano in tutti i temi.
9. Di' solo quello che hai provato davvero. Qui la finestra si prova con Wine, non con Windows vero.

## 7. Cartelle

| Cartella | Contiene |
|---|---|
| `application/` | il programma |
| `qa/` | i test |
| `scripts/` | installer e script di GitHub |
| `installers/` | i pacchetti della versione attuale, gli altri in `old/` |
| `documentation/` | architettura, sicurezza, screenshot |
| `archive/` | roba vecchia: non serve per lavorare, non leggerla |
| `.run/` | creata dai comandi (dati, foto, log), non va su GitHub |

## 8. Se qualcosa non va

| Problema | Soluzione |
|---|---|
| `port 4173 is already in use` | `./nexus stop`, oppure `PORT=4175 ./nexus run` |
| l'app non parte | guarda `.run/host.log` |
| pagina vecchia dopo una modifica | `./nexus run` ricostruisce; con `dev` usa la porta 5173 |
| push rifiutato | `git pull --rebase`, poi di nuovo `./nexus ship` |
