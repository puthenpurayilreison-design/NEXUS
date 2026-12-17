# ARENA: parti da qui

Una pagina sola. Leggila fino al punto 3, poi usa il punto 4 come elenco. Se fai così, una modifica piccola prende **10 minuti**, non ore.

## 1. Il tuo computer non ha tutto, ed è normale

Nel tuo ambiente di solito **non ci sono** Rust, Wine, NSIS e un browser, e la rete apre solo GitHub e npm. **Non cercarli e non installarli**: la 1.0.0.42 ha perso ore così. Il lavoro si divide in questo modo:

| Lo fai tu | Lo fa GitHub, da solo |
|---|---|
| cambiare i file | compilare il motore Rust |
| controllare tipi e build: `./nexus check` | aprire le pagine, fare le foto, lanciare i test |
| mostrare l'app: `./nexus demo` | costruire l'exe e pubblicarlo |

Non puoi leggere i log e gli artefatti di GitHub Actions: sono su un altro sito, bloccato. **Non provarci.** `./nexus wait` ti porta qui risultato, errori e foto usando solo git.

## 2. I comandi

| Voglio… | Comando | Tempo |
|---|---|---|
| sapere cosa ho e cosa no | `./nexus doctor` | subito |
| preparare tutto, una volta sola | `./nexus setup` | 1 minuto |
| iniziare una versione nuova | `./nexus new 1.0.0.48` | subito |
| sapere quale file aprire | `./nexus find crediti` | subito |
| far vedere l'app nell'anteprima | `./nexus demo`, porta 4173, con dati finti | 30 secondi |
| controllare prima di mandare | `./nexus check` | 30 secondi |
| mandare le modifiche | `./nexus ship "cosa ho cambiato"` | 1 minuto |
| avere risultato e foto | `./nexus wait`, poi guarda `.run/report/` | 2–10 minuti |
| far costruire l'exe, **solo alla fine** | `./nexus release "cosa c'è di nuovo"`, poi `./nexus wait` | 25 minuti |

Il giro completo:

```bash
./nexus setup
./nexus new 1.0.0.48
# …modifiche, poi la riga in CHANGELOG.md…
./nexus ship "Crediti: nome cambiato"
./nexus wait                                  # rosso? correggi TUTTO quello che elenca, poi di nuovo ship
./nexus release "Crediti nuovi"               # solo quando Reison vuole l'exe
./nexus wait
```

Va bene anche restare sul branch della tua sessione (`arena/…`): `./nexus new` lo riconosce. Non serve crearne un altro.

## 3. Come non perdere tempo

**Quanto deve durare.** Se stai superando il tempo, fermati e scrivi a che punto sei.

| Lavoro | Tempo giusto | Cosa fare |
|---|---|---|
| un testo, un colore, un logo | 10 minuti | `find`, cambia, `ship`, `wait` |
| una pagina o un'animazione | 1 ora | come sopra, con `demo` per farla vedere |
| una funzione nuova nel motore | 2–3 ore | scrivi anche il test in Rust; compila GitHub |
| solo fare l'exe | 30 minuti | `release`, `wait` |

**Regole**

1. **Fai solo quello che è stato chiesto.** Niente revisioni di tutto il codice, niente controlli di cose che non hai toccato.
2. **Leggi solo i file che dice il punto 4.** Mai `archive/`, `installers/`, `web-bundle/`, i vecchi rapporti o la storia di git.
3. **Un solo invio con tutte le correzioni.** Non un push per ogni riga: ogni push fa ripartire il controllo.
4. **Due tentativi per problema.** Se il secondo non funziona, fermati e scrivi: cosa hai provato, l'errore esatto, la tua ipotesi. Non provare dieci varianti.
5. **Un test rosso su una cosa che non hai toccato** non è lavoro tuo: scrivilo e vai avanti. Non allungare i tempi e non cambiare il test per farlo passare.
6. **Prima di dire "fatto"** controlla che ci sia davvero: `git show --stat HEAD`. Nella 1.0.0.42 un commit dichiarava una correzione che non c'era.
7. **Non usare script di altre versioni** e non scriverne di nuovi se esiste già un comando.
8. **Le foto**: apri una per volta i file in `.run/report/pictures/`. Non unirle in una griglia.

**Alla fine** rispondi a Reison in 5 righe: cosa è cambiato, risultato di `./nexus wait`, cosa non hai provato, il branch. Niente tabelle e niente elenco dei passaggi.

NEXUS è fatto di due pezzi: **la pagina** (React + TypeScript), in `application/frontend/src/`, e **il motore** (Rust), in `application/backend/nexus-core/src/`. La pagina gli chiede le cose con `nexusRpc('nome_comando', { … })`.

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
| Crediti: movimento | `components/AboutModal.tsx` (testi e loghi), `components/CreditsShow.tsx` (le luci, in GLSL), `components/CreditsDots.tsx` (per chi non ha WebGL) |
| Scenette animate degli strumenti | disegni in `components/showcaseScenes.tsx`, movimenti in `styles/showcase.css`, riquadri in `components/Showcase.tsx` |
| Scelta della scheda grafica (Home e PC Analyzer) | `state/graphics.ts` |
| Disegni di PC Analyzer | `modules/analyzer/`: `Board` (il PC), `CoreHeat`, `MemoryMap`, `Dial` |
| Quando le decorazioni si fermano | `utils/motion.ts`, `isCalm()` |
| Stile di una pagina | `styles/<pagina>.css`; Settings, AI, LIVE, Temp e Crediti in `styles/pages.css` |
| Scene tonde della Home | `livingArt/` (si prova con `./nexus test living`) |

### Motore, finestra, pacchetti

| Cosa | File |
|---|---|
| Elenco dei comandi che la pagina può chiamare | `nexus-core/src/lib.rs`, funzione `dispatch` |
| Carico e temperatura di ogni scheda grafica | `nexus-core/src/gpu_counter.rs` |
| Video convertiti dalla scheda grafica | `nexus-core/src/ffmpeg.rs`, `card_encoder` |
| Finestra di Windows, icona vicino all'orologio | `nexus-host/src/win32_webview.rs`, `nexus-host/src/main.rs` |
| Installer | `scripts/nexus_setup.nsi` |
| Controllo veloce a ogni push | `.github/workflows/check.yml` |
| Exe e pagina Releases | `.github/workflows/release.yml` |
| Motore già compilato, per fare prima | `.github/workflows/warm.yml` |
| Dati finti della demo e delle foto | `qa/demo_data.mjs`, `qa/fakepc.mjs`, `qa/demo_answers.json` |

**Comando nuovo del motore**: aggiungi `"nome" => { … }` in `dispatch`, poi nella pagina `await nexusRpc<Tipo>('nome', { … })` da `api/client.ts`.

## 5. Test

Li lancia GitHub, da solo, per le pagine che hai cambiato. Sono in `qa/`. Chi ha Rust e un browser può usare anche `./nexus test <nome>`.

| Nome | Prova |
|---|---|
| `files_real` | Converter e Compressor |
| `pdf_real` | PDF Studio |
| `qr_real` | QR Studio |
| `media_real`, `media_api` | Media Downloader, con un sito finto |
| `dl_real` | Download Manager |
| `pages` | Settings, Temp Mail, Temp Number, LIVE, AI, con dati finti |
| `credits` | Crediti |
| `living` | scene tonde della Home |
| `analyzer` | PC Analyzer e Home su un portatile con due schede grafiche finte |
| `quiet` | quanto lavora l'app quando nessuno la tocca |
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
5. **Ferma vuol dire ferma**: niente animazioni infinite (`infinite`) né `backdrop-filter` sulle schede. Le sfocature costano a ogni fotogramma e su un PC portatile occupavano tutta la grafica. Si usano solo dove sotto passa qualcosa: barra in alto, menu, finestre. Lo controlla il test `quiet`.
6. **Mai numeri inventati**: percentuali, qualità e formati sono quelli che il motore ha misurato.
7. Niente DRM, paywall o contenuti privati. I file cancellati vanno nel cestino.
8. `web-bundle/` non si tocca a mano: lo crea la build, e va nel commit.
9. Cerca i colori nelle variabili (`--text-primary`, `--nexus-accent`, `--mat-standard-bg`…), non scriverli a mano: così funzionano in tutti i temi.
10. Di' solo quello che hai provato davvero. Qui la finestra si prova con Wine, non con Windows vero.

## 7. Cartelle

| Cartella | Contiene |
|---|---|
| `application/` | il programma |
| `qa/` | i test |
| `scripts/` | installer, demo e script di GitHub |
| `installers/` | i pacchetti della versione attuale, gli altri in `old/` |
| `documentation/` | architettura, sicurezza, screenshot |
| `archive/` | roba vecchia: non serve per lavorare, non leggerla |
| `.run/` | creata dai comandi (dati, foto, rapporti), non va su GitHub |

## 8. Se qualcosa non va

| Problema | Soluzione |
|---|---|
| `needs Rust` o `needs a browser` | è normale: usa il comando che ti suggerisce |
| `port 4173 is already in use` | `./nexus stop`, oppure `PORT=4175 ./nexus demo` |
| `./nexus wait` dice "Not finished yet" | fai altro, poi rilancialo |
| `./nexus wait` è rosso | leggi "What failed"; il testo completo è in `.run/report/*.txt` |
| una pagina della demo dice "The real program does this" | è giusto: quell'azione richiede il motore vero |
| push rifiutato | rilancia `./nexus ship`: prima prende le modifiche nuove |
| npm è bloccato | fermati e dillo a Reison: senza npm non si costruisce la pagina |
