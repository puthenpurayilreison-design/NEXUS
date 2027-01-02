# ARENA: parti da qui

Leggila fino al punto 3, poi usa il punto 4 come elenco. Se tocchi l'aspetto, leggi anche il punto 5.

Questa pagina vale per **Arena, Claude e Antigravity**: chi lavora dove e come si passa il lavoro è in [AGENTS.md](AGENTS.md), "Who works here". Il punto 1 parla del computer di Arena; su Windows (Antigravity) al posto di `./nexus` si scrive `.\nexus.cmd`.

Per capire il progetto intero c'è **[documentation/CODE_MAP.md](documentation/CODE_MAP.md)**, in inglese: come parlano pagina e motore, il percorso di ogni azione dal clic al disco, e l'elenco di **tutti i file** e di **tutti i comandi del motore**, rifatto dal codice a ogni `./nexus check`. Se fai così, una modifica piccola prende **10 minuti**, non ore.

## 0. Branch, versioni e memoria (leggi per primo)

- **`main` è sempre l'ultima versione buona** (il numero è in cima a `CHANGELOG.md`). Ogni versione pubblicata ha un **tag** (`v1.0.0.XX`) e la sua pagina Releases: `git checkout v1.0.0.55` la riapre. I vecchi branch `claude-1.0.0.xx` e `arena-…` sono solo storia: non partire da lì.
- **Lavora sul branch che ti dà la sessione** (per esempio `arena/…`). Non crearne un altro e non cambiarlo. Come prima cosa: `./nexus new 1.0.0.XX` (il numero dopo quello di `main`). Lo porta su `main` da solo, anche se è un branch vecchio, e cambia il numero di versione dappertutto.
- **Si va sempre avanti.** Il tuo branch deve partire da `main`, così alla fine `main` può andare avanti fino alla tua versione. Mai `git rebase` a mano, mai `git pull --rebase` su un branch vecchio, mai `--force`: `./nexus ship` e `./nexus release` fanno già il pull nel modo giusto.
- **Una AI alla volta.** In `.arena/PROGRESS.md`, "Chi ci sta lavorando": se un'altra AI non ha ancora fatto `./nexus deliver`, fermati e chiedi a Reison. Due versioni insieme si bloccano a vicenda.
- **La memoria del lavoro sta in `.arena/PROGRESS.md`** nel tuo branch, ed è di tutti e tre. A inizio sessione leggila; dopo ogni passo scrivi cosa hai fatto, cosa manca, e il branch. Una chat nuova riparte da lì senza perdere niente.
- **`main` si aggiorna solo con `./nexus deliver`**, e solo dopo una release verde su GitHub (Reison ha dato il permesso). Mai `git push` su `main` a mano, mai `--force`. Se `deliver` si rifiuta, fermati e scrivi il messaggio esatto.
- **GitHub dalla riga di comando:** `gh` funziona solo con l'API REST (`gh api repos/puthenpurayilreison-design/NEXUS/...`). GraphQL è bloccato, quindi `gh pr list` / `gh pr create` falliscono: per una pull request usa `gh api repos/puthenpurayilreison-design/NEXUS/pulls -f title=… -f head=<branch> -f base=main -F draft=true`.
- **Branch fissi:** `main` (ultima versione), `ci-reports` (dove GitHub scrive i risultati per `./nexus wait`: non toccarlo), e il branch della versione in corso.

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
| iniziare una versione nuova | `./nexus new 1.0.0.84` | subito |
| sapere quale file aprire | `./nexus find crediti` | subito |
| far vedere l'app nell'anteprima | `./nexus demo`, porta 4173, con dati finti | 30 secondi |
| controllare prima di mandare | `./nexus check` | 30 secondi |
| mandare le modifiche | `./nexus ship "cosa ho cambiato"` | 1 minuto |
| avere risultato e foto | `./nexus wait`, poi guarda `.run/report/` | 2–10 minuti |
| far costruire l'exe, **solo alla fine** | `./nexus release "cosa c'è di nuovo"`, poi `./nexus wait` | 25 minuti |
| consegnare: pagina Releases controllata e `main` alla nuova versione | `./nexus deliver`, quando `wait` è tutto verde | 1 minuto |

Il giro completo:

```bash
./nexus setup
./nexus new 1.0.0.84
# …modifiche, poi la riga in CHANGELOG.md…
./nexus ship "Crediti: nome cambiato"
./nexus wait                                  # rosso? correggi TUTTO quello che elenca, poi di nuovo ship
./nexus release "Crediti nuovi"               # quando la versione è pronta
./nexus wait                                  # ripeti finché TUTTI i passi sono verdi, compresi collect e publish
./nexus deliver                               # pagina Releases con i 4 file controllata, poi main va avanti
```

**Come si fa una release, senza sbagliare**

1. `./nexus new 1.0.0.XX` all'inizio (una volta). Scrivi le novità in `CHANGELOG.md`, sotto la versione nuova, senza righe `- ` vuote.
2. `./nexus ship "…"` e `./nexus wait` finché è verde.
3. `./nexus release "…"`: il commit deve avere `[release]` nel messaggio, e `release` lo mette da solo. Un commit senza `[release]` fa solo il controllo: niente exe.
4. `./nexus wait` finché dice tutto verde. Dopo 25 minuti di "Not finished yet" va bene: rilancialo.
5. `./nexus deliver`: porta qui il commit degli installer che GitHub ha fatto, controlla che esista la pagina Releases `v1.0.0.XX` con 4 file (Setup, Portable, Linux, SHA256SUMS), poi porta `main` alla tua versione, solo in avanti.
6. Mai due `release` di fila sullo stesso numero senza `wait` in mezzo: le due corse si pestano gli installer.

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
| Home | `modules/HomeDashboard.tsx`, `modules/home/`: pagine e widget in `board.ts` (di che cosa è fatta) e `store.ts` (com'è adesso, annulla), la griglia in `HomeGrid.tsx`, il pulsante che sistema tutto in `tidy.ts` (solo numeri, `qa/tidy.mjs`), scelte in `Inspector.tsx` e `forms.tsx`, facce in `faces/` | `home.rs`, `weather.rs`, `activity.rs`, `readings.rs` |
| NEXUS AI | `modules/AiAssistant.tsx`, `styles/ai.css` | `ai.rs` (parla col modello), `omnibrain_router.rs` (quando basta uno strumento), `calc.rs` (conti), `units.rs` (conversioni), `quantities.rs` (quantità con le loro unità), `code_audit.rs` (codice letto senza eseguirlo), `omnibrain_tools.rs` (gli altri strumenti), `omnibrain_picture.rs` (misure delle immagini), `omnibrain_verifier.rs` (controlla la risposta), `omnibrain_policy.rs` (quanto può pensare) |
| PC Analyzer | `modules/PcAnalyzer.tsx`, `modules/analyzer/` (`Internet.tsx`, `Vitals.tsx`, `ProgramSheet.tsx`) | `analyzer.rs`, `netspeed.rs` (velocità di Internet), `vitals.rs` (dischi e batteria), `programs.rs` (chiudere un programma), `screens.rs` (Hz degli schermi) |
| Media Downloader | `modules/MediaDownloader.tsx`, `modules/media/` (`Extras.tsx`: pezzo, sottotitoli, capitoli) | `media*.rs`, `media_extras.rs` |
| Download Manager | `modules/DownloadManager.tsx`, `modules/downloads/PageFiles.tsx` (i file di una pagina) | `downloader.rs`, `many.rs` (un file con più connessioni), `online.rs` (c'è la linea?) |
| Converter, Compressor | `modules/FileConverter.tsx`, `modules/UniversalCompressor.tsx`, `modules/files/` (`ClipEditor.tsx` + `edit.ts`: le forbici; `Unpack.tsx`: dentro un archivio) | `converter.rs`, `clip.rs` (tagliare, unire, girare), `compressor.rs`, `fit.rs` («al massimo tot MB»), `archives.rs`, `unpack.rs` + `unpack/outside.rs` (7-Zip, WinRAR, tar di Windows, sempre con il percorso intero) |
| PDF Studio | `modules/PdfStudio.tsx`, `modules/pdf/` (`WriteTab.tsx` + `write/`: scrivere e firmare; `NumbersTab.tsx`, `LockTab.tsx`, `AskPassword.tsx`) | `pdf_studio.rs`, `pdf_write.rs`, `pdf_lock.rs` |
| QR Studio | `modules/QrStudio.tsx`, `modules/qr/` (`kinds.ts`, `Fields.tsx`, `Many.tsx`, `Reader.tsx`), `styles/tools.css` | `qr.rs`, `qr/contents.rs` (cosa c'è scritto), `qr/bars.rs` (codici a barre), `qr/many.rs` (etichette) |
| NX COUNT | `modules/NxCount.tsx`, `modules/count/` (scene in `Scene.tsx`, l'orologio unico in `model.ts`, `Dates.tsx`: date da calendari e rubriche), `styles/count.css` | `count.rs`, `count/when.rs` (fusi, ora legale, ricorrenze), `count/clocks.rs` (fusi cambiati dopo chrono-tz: da togliere quando si aggiorna), `count/calendar.rs` (iCalendar, vCard, tabelle), `count/movies.rs` (TMDB) |
| Private Vault | `modules/PrivateVault.tsx`, `modules/vault/` (`Codes.tsx`, `Checkup.tsx`) | `vault.rs`, `vault/codes.rs` (codici a sei cifre), `vault/leaks.rs` (furti noti: escono solo cinque lettere dell'impronta), `vault/words/` (password di parole) |
| Private Vault › DOCUMENTS | `modules/vault/Documents.tsx`, `DocumentView.tsx`, `DocumentEditor.tsx`, `docs.ts`, `styles/documents.css` | `vault/documents.rs` |
| Private Vault › Files (immagini, file, cartelle) | `modules/vault/Files.tsx`, `kept.ts`, `styles/vault-files.css` | `vault/files.rs` (pezzi cifrati uno per uno in `VaultFiles`, mai in chiaro sul disco) |
| Virus Total | `modules/VirusTotal.tsx`, `modules/virus/` (`look.ts`, `Detail.tsx`, `KeySheet.tsx`, `InsideCard.tsx` (che cosa c'è in un archivio), `scenes.tsx` (disegni), `threats.ts`), `styles/virus.css` | `virus.rs`; `virus/judge.rs` (chi si crede: niente falsi allarmi), `inside.rs` (dentro gli archivi), `threat.rs` (i venti tipi), `signs.rs` (che cosa mostra un file), `places.rs` (i nove posti), `defender.rs`, `trust.rs` (firme), `online.rs` (CIRCL e VirusTotal) |
| System Cleaner | `modules/SystemCleaner.tsx`, `modules/cleaner/` (`TidyTab.tsx`, `RenameTab.tsx`, il piano in `order.ts`) | `cleaner.rs`, `order.rs` (riordina e rinomina, e torna indietro) |
| Settings | `modules/SettingsCenter.tsx`, `modules/settings/`: `Outside.tsx` (tasti, Invia a, appunti, spegnere, giochi), `Copies.tsx`, `Smooth.tsx` (la prova è `components/SmoothTest.tsx`, i conti `utils/smooth.ts`) | `settings.rs`, `copies.rs` (tutto NEXUS in un file), `hotkey.rs`, `screens.rs` |
| Settings › Sidebar (ordine, nomi, sottotitoli, sezioni) | `modules/settings/SidebarEditor.tsx`, `types/sidebar.ts` (`applyLayout`), `navItems.ts` (le pagine come escono), `styles/sidebar-editor.css` | `settings.rs` (`sidebar_layout`) |
| NEXUS Security › Hide (sfocatura, pixel, nero, frecce, note, OCR) | `modules/Security.tsx`, `modules/security/Redact.tsx` (`paint`, `privateWords`), `styles/security.css` | `security.rs` (`security_keep`), `pdf_images_merge` per i PDF piatti |
| NEXUS Security › Lock (.nxsafe) | `modules/security/LockTab.tsx` (`strength`) | `security.rs` (formato descritto in cima al file; `security_lock`, `security_unlock`, `security_inspect`, `security_password`) |
| NEXUS Security › Metadata, Clean, Extract, AI check | `modules/security/table.ts` (i file sul tavolo, uguali per le quattro parti), `Metadata.tsx`, `Clean.tsx`, `Extract.tsx`, `WebPages.tsx`, `AiCheck.tsx`, `WorldMap.tsx`, parole in `words.ts`, `styles/security-table.css` | `inspect/`: `desk.rs` (il tavolo), `look.rs` (leggere), `clean/` (copia e prova), `extract/`, `ai/`, `c2pa.rs` (sigilli). I numeri dell'AI check si rifanno con `scripts/ai/` |
| Security › Lock, "Opens anywhere" (una pagina che si apre in ogni browser) | `application/frontend/opener/` (`main.ts`, `page.html`): dopo ogni modifica `node scripts/build-opener.mjs` | `security.rs` (`wrap`, `content_of`), `security_opener.html` (generato) |
| Un widget nuovo della Home | una riga in `KINDS` (`modules/home/kinds.tsx`), la faccia in `modules/home/faces/`, il modulo in `forms.tsx`. L'ultima lettura del computer per tutti: `state/overview.ts` | `home.rs` tiene anche quelli che non conosce |
| Ctrl+K che capisce, il passo dopo di un file | `utils/deeds.ts` (le cose da fare, con le parole italiane e inglesi: una nuova è una riga), `utils/ask.ts` (conti, misure, altri nomi), `components/Spotlight.tsx`, `utils/next.ts` + `components/NextSteps.tsx` | `global_search` |
| Il computer intorno a NEXUS | `utils/around.ts`, `utils/offer.ts`, `components/DropAnywhere.tsx` (cosa farne), `components/WhenDone.tsx`, `state/power.ts`, `utils/given.ts` (file che sono già qui) | `power.rs`, `given.rs`, `clipboard.rs`, `play.rs`, `hotkey.rs`; la parte di Windows in `nexus-host/src/win32_around.rs`. Un comando che riguarda il PC va anche in `only_here` (`nexus-host/src/main.rs`): dal telefono è vietato |
| NEXUS AI › Study | `modules/study/` | `study/` (`memory.rs`: FSRS-6; `ask.rs`: cosa si chiede al modello; `plain.rs`: senza modello), `pages.rs` (Word e PDF di una conversazione) |
| Disco che si riempie | | `disk.rs`: `room_for` prima, `Guard` durante ogni lavoro lungo, `sweep` per i mezzi file |
| Bussola, acqua, barca, bandierina | `components/sea.tsx`, `utils/sea.ts`, `styles/sea.css`. Mai una rotella nuova: `<Busy />`; mai una barra nuova: `<Tide />` | |
| Studio, conto alla rovescia dei minuti | `state/focus.ts` | |
| Crediti nello spazio | `components/AboutModal.tsx`, `creditsFilm.ts` (l'orologio), `CreditsShow.tsx` (le parole), `tool3d/cosmos.ts` (il volo), `styles/credits.css` | |
| Image Editor › Photo (luce, colori, filtri, taglio, molte foto) | `modules/imgworkshop/photo/`: la scheda grafica disegna con `gl.ts` la stessa aritmetica del motore, `qa/photo.mjs` le tiene uguali | `photo.rs` |
| Image Editor › BG Remover (modello IMG.LY dentro l'app, Web Worker) | `modules/ImgWorkshop.tsx`, `modules/imgworkshop/BgRemover.tsx`, `cuts.ts` (il banco), `Touch.tsx` (il pennello), `cutout.ts`, `cutout.worker.ts`, `scripts/imgly-assets.mjs` (copia il modello in `public/imgly/`, fuori da git) | `security.rs` (`security_keep` con `place: "imgworkshop"`) |
| Image Editor › Poster Studio (Fabric.js, livelli, guide, undo, export) | `modules/imgworkshop/PosterStudio.tsx`, `templates.ts` (i modelli), `frame.ts` (il posto per una foto), `draft.ts` (il poster aspetta), `fx.ts` (testo con effetti `FxText`, preset, `applyStyle`), `fonts.ts` + `fonts.css` (35 font dentro l'app), `styles/imgworkshop.css` | `oneshot.rs` (`ai_style`: NEXUS AI risponde con uno stile JSON), `pdf_images_merge` per il PDF |
| NEXUS LIVE | `modules/NexusLive.tsx`, `modules/live/`: i canali accesi vivono in `wall.ts`, non sulla pagina; `Stage.tsx`, `Dock.tsx` (finestrella), `Recorded.tsx`, `failure.ts` (perché un canale non va) | `live.rs`, `live_record.rs` (registrare, e i canali che il browser non sa leggere) |
| Album pubblici | `modules/media/EngineDialog.tsx`, `ResultCard.tsx` | `gallery.rs`, `media_engine.rs`, `media_runner.rs` |
| SponsorBlock | `modules/media/SponsorOptions.tsx`, Settings › Downloads | `sponsorblock.rs`, `media_runner.rs` |
| Humanizer (modello locale, Auto = primo modello installato, o una delle tue AI) | `modules/HumanizeDialog.tsx`, `AiAssistant.tsx` | `humanizer.rs` (`Target`, `edited_in`, `ai_signals`, modalità Human), `data/humanizer/` (`human.md`) |
| NEXUS AI esperta: strumenti esatti di scienze e tecnica, dati di riferimento, revisore senior, esame | `components/AiMarkdown.tsx`, `utils/markdown.ts` (il testo), `utils/latex.ts` (le formule), `styles/answer.css`; prova `qa/ai_text.mjs` | `science/` (`mod.rs` legge numeri e unità, `math.rs`, `chem.rs`, `phys.rs`, `it.rs`, `bio.rs`, `daily.rs` (batterie, consumi, download), `field.rs` (la materia della domanda), `data.rs`, `review.rs`), `data/science/*.json`, esame `qa/ai_exam/questions.json` rifatto da `scripts/ai_exam.py` |
| Widget nelle risposte (grafici, passaggi, confronti, numeri, formule, linea del tempo, circuiti, molecole) | `components/AiWidgets.tsx`, `styles/widgets.css` | istruzioni al modello in `omnibrain_policy.rs` (`expert_line`) |
| PDF Studio › Searchable (OCR offline, italiano e inglese) | `modules/pdf/SearchTab.tsx`, `utils/ocr.ts`, `public/ocr/` (copiati da `scripts/ocr-assets.mjs`) | `ocr_layer.rs`, `pdf_studio.rs` (`searchable`) |
| Una foto del telefono (HEIC) o una scansione (TIFF): una finestra non le apre | `utils/upright.ts`: `openable(file)` prima di disegnarla, `isPicture`, `PICTURES` per la finestra di scelta | `pictures.rs` (`film_like`: le legge FFmpeg), `photo.rs` (`plain`). Prova: `phone_photo` |
| Un file lasciato cadere su una pagina | `modules/files/bench.ts` (`usePageDrop`): i tipi che non sono per lei vanno nel terzo posto, o si risponde `false`; allora chiede `components/DropAnywhere.tsx` | |
| Foto più leggere (mozjpeg, oxipng) | — | `pictures.rs` (`encode_jpeg`, `optimize_png`), `compressor.rs` |
| NEXUS Transfers | `modules/Transfers.tsx`, `modules/transfers/` (`Nearby.tsx`: telefono sulla stessa Wi-Fi), `modules/settings/PixelAccount.tsx`, `share/index.html`; il link con la password porta a `share/open.html` (da `application/frontend/opener/link.ts`, `node scripts/build-opener.mjs`) | `transfers.rs`, `transfers/jobs.rs`, `transfers/parcel.rs`, `nearby.rs`; pagine per il telefono in `nexus-host/src/nearby.*` |
| NEXUS AI › Le mie AI (servizi con chiave API, modelli nel menu) | `modules/MyAis.tsx`, `AiAssistant.tsx`, `styles/ai.css` | `services.rs` (comandi `myai_*`, chiavi nel portachiavi), `ai.rs` (`start_chat_stream`, modelli `api:<servizio>:<modello>`) |
| Temp Mail, Temp Number | `modules/TempMail.tsx`, `modules/TempNumber.tsx`; un codice che arriva: `island/codes.ts`, `components/CodeOptions.tsx` | `tempmail/` (`waiting.rs`: guarda da solo), `tempnumber/` (`wait.rs`: un codice fra quelli di tutti) |

### Aspetto e movimento

| Cosa | File |
|---|---|
| **Uso dal telefono** (interruttore, QR, telefoni abbinati) | pagina: `modules/settings/PhonePanel.tsx`, `utils/phone.ts` (`onPhone`, `onIos`), aspetto `styles/phone.css`; motore: `nexus-core/src/phone.rs` (codici e chiavi); la porta per i telefoni: `phone_guard_layer` e `watch_phone_door` in `nexus-host/src/main.rs` |
| **Dynamic Island** (messaggi e lavori in alto) | `island/`: `index.ts` (come si usa), `kinds.ts` (icone, colori, priorità), `engine.ts` (la coda), `sources.ts` (chi la riempie), `Face.tsx` e `styles/island.css` (come appare), `spring.ts` (le molle), `TestBar.tsx` |
| **Sfera di NEXUS AI** | l'immagine è `application/frontend/public/ai/sphere.webp`, il movimento `components/AiOrb.tsx` e `styles/showcase.css` (`.ai-orb`) |
| Finestra di una pagina: barra col nome e colonne (AI, Vault, Temp Mail, Temp Number, QR) | `components/Win.tsx`, `styles/shell.css` (`.nx-win`) |
| Colori, trasparenza e sfocatura dei 4 temi (NEXUS, Glassmorphism, Gold, Apple Classic), chiari e scuri, e i colori dei grafici | `theme/themeRegistry.ts`; nel motore `settings.rs` (`REGISTERED_THEMES`: un tema nuovo va anche lì) |
| **Apple Classic**: aspetto del Mac (grigi di sistema, blu di macOS, icone a linea, niente bagliori) | `styles/classic.css`; i tre pallini della finestra `components/WindowLights.tsx`, che chiedono `window_act` al motore (`nexus-host/src/main.rs`, `win32_webview.rs` `act`). Si vedono solo nella finestra vera di Windows |
| Menu dei temi in alto (anteprime, posizione) | `App.tsx` (`nx-theme-menu`, `nx-theme-thumb`), `styles/shell.css`; in Settings › Appearance `modules/SettingsCenter.tsx` e `.st-themes` in `styles/pages.css` |
| Ordine fra classi Tailwind e nostri CSS | `vite.config.ts`, plugin `nexusLayer` (vedi punto 7.3) |
| Vetro: bordo, luci dietro | `styles/glass.css`, `components/GlassLights.tsx` |
| Micro-interazioni (icone, messaggi, etichette) | `styles/micro.css` |
| Etichette delle icone: basta scrivere `title="…"` | `components/Tips.tsx` |
| Pulsanti, finestre, selettori, cambio pagina | `components/GlassUI.tsx` |
| Righe, interruttori, numeri delle impostazioni | `components/Rows.tsx` |
| Menu a sinistra, piastrelle colorate, barra in alto | `components/SidebarNav.tsx`, `styles/shell.css` |
| Nomi e ordine delle pagine (lista `NAV_ITEMS`), barra in alto, messaggi | `App.tsx` |
| Le cinque schede del Media Downloader (una per sito) | `modules/media/StageScene.tsx` (`Shelf`: posto, forma e movimento), colori e forma di ogni sito in `modules/media/stageThemes.ts` (`light`, `card`), aspetto in `styles/media-stage.css`. Solo CSS e framer-motion: niente WebGL, niente disegno continuo |
| La copertina che si schiarisce durante un download | `modules/media/CoverBuild.tsx`, `styles/media-stage.css` (`.md-build`) |
| Il player di video e musica | `components/MediaTransport.tsx`, `styles/player.css`; suono in tempo con le immagini: `utils/inTime.ts` |
| Aprire un video in VLC | `player.rs` |
| Vetro dei bottoni, goccia sul bottone scelto, lente del bottone premuto (mai negli elenchi di pagine) | `styles/buttons.css`, `utils/pointerLight.ts` |
| La goccia di vetro sui cursori | `utils/drop.ts`; sulle barre `SegmentedGlassBar` in `components/GlassUI.tsx` |
| **Crediti: nomi, ruoli, frasi, loghi** | `content/credits.ts`, un file solo. Le immagini sono in `application/frontend/public/credits/` |
| Crediti: movimento | `components/AboutModal.tsx`, `components/CreditsFace.tsx` (le icone che rispondono al puntatore), `components/CreditsShow.tsx` (le parole), `creditsFilm.ts` (l'orologio di tutto) |
| Scenette animate degli strumenti | disegni in `components/showcaseScenes.tsx`, movimenti in `styles/showcase.css`, riquadri in `components/Showcase.tsx` |
| Scelta della scheda grafica (Home e PC Analyzer) | `state/graphics.ts` |
| Disegni di PC Analyzer | `modules/analyzer/`: `Board` (il PC), `CoreHeat`, `MemoryMap`, `Dial` |
| Quando le decorazioni si fermano | `utils/motion.ts`, `isCalm()` |
| Stile di una pagina | `styles/<pagina>.css`; Settings, LIVE, Temp e Crediti in `styles/pages.css` |
| Scene tonde della Home (14: Jellyfish, Sun, Moon, Planets, Butterflies, Lifeforms, Aurora, Nebula, Koi pond, Humpback, Starlings, Night forest, Crystal, Stardust) | `livingArt/scenes/<scena>.ts`. Una scena nuova va scritta in quattro posti: `laTypes.ts` (`LaSceneId` e `LA_SCENE_IDS`), `scenes/index.ts` (nome), `nvt/nvtPhaseGraphs.ts` (fasi calma/vivace), e la lista di `qa/living.mjs` e `qa/scenes.mjs`. Si prova con `./nexus test living`: niente scatti, mai nera, nessun errore |
| Sfondo dell'app o di una pagina | `modules/settings/Background.tsx`, `modules/home/Backdrop.tsx`, immagini pronte in `src/assets/walls/` |
| Living Art sulla Home | `modules/home/faces/Art.tsx`, `livingArt/LivingArtStage.tsx`, `.la-pane` in `styles/root.css` |

### Motore, finestra, pacchetti

| Cosa | File |
|---|---|
| Elenco dei comandi che la pagina può chiamare | `nexus-core/src/lib.rs`, funzione `dispatch` |
| Carico e temperatura di ogni scheda grafica | `nexus-core/src/gpu_counter.rs` |
| Video convertiti dalla scheda grafica | `nexus-core/src/ffmpeg.rs`, `card_encoder` |
| Finestra di Windows, icona vicino all'orologio | `nexus-host/src/win32_webview.rs`, `nexus-host/src/main.rs` |
| Installer | `scripts/nexus_setup.nsi`; il disegno a lato lo fa `scripts/setup_pictures.mjs` (`application/assets/setup/`), solo se cambia il logo. `scripts/ci/setup_windows.sh` lo prova su un Windows vero: installa, aggiorna un NEXUS aperto, toglie |
| Controllo veloce a ogni push | `.github/workflows/check.yml` |
| Exe e pagina Releases | `.github/workflows/release.yml` |
| Motore già compilato, per fare prima | `.github/workflows/warm.yml` |
| Dati finti della demo e delle foto | `qa/demo_data.mjs`, `qa/fakepc.mjs`, `qa/demo_answers.json` |

**Comando nuovo del motore**: aggiungi `"nome" => { … }` in `dispatch`, poi nella pagina `await nexusRpc<Tipo>('nome', { … })` da `api/client.ts`.

## 5. L'aspetto: usa i pezzi pronti

**Versioni (dalla 1.0.0.62):** React 19, Vite 8 (Rolldown), TypeScript 7, Tailwind CSS 4, Rust edizione 2024. Con Tailwind 4 non c'è più `tailwind.config.js`: il tema sta in `src/index.css` dentro `@theme`, e alcune classi hanno cambiato nome (`shadow-sm` → `shadow-xs`, `rounded` → `rounded-sm`, `outline-none` → `outline-hidden`, `ring` → `ring-3`). Con React 19 `inert` è un booleano (`inert={!open}`) e i `useRef` degli elementi sono `RefObject<T | null>`. Con axum 0.8 i percorsi sono `/{id}` e `/{*rest}`, non `/:id`. Ogni client HTTP nasce da `crate::http()` (TLS rustls con ring già pronto).

Dalla 1.0.0.48 tutta l'app segue lo stesso disegno, in stile Apple. Per una cosa nuova **non inventare un altro stile**: prendi il pezzo che c'è.

| Ti serve | Usa |
|---|---|
| una pagina con barra e colonne | `<Win left={…} right={…}>` da `components/Win.tsx` |
| l'icona colorata di uno strumento | classe `nx-tile` con `data-tool="nome"`: i colori sono in `styles/shell.css` |
| un pulsante | `GlassButton`; nella barra di una pagina la classe `nx-win-do` |
| una scelta fra poche voci | `SegmentedGlassBar` |
| un menu con i tre puntini | `ActionMenu` |
| una finestra sopra la pagina | `GlassModal` o `ConfirmDialog` |
| un messaggio | `notify('testo', 'success')`, oppure l'isola qui sotto |
| un movimento | le molle di **NEXUS Motion** in `index.css`: `var(--nx-spring)` (~560 ms, un filo oltre e torna), `var(--nx-snap)` (~420 ms, senza oltre), `var(--nx-bounce)` (piccoli rimbalzi). In JS `NX_SPRING` / `NX_SNAP` da `utils/motion.ts`. Niente `cubic-bezier` nuovi |
| una percentuale da far vedere | `<ActivityRing value color />` da `components/ActivityRing.tsx` (come gli anelli di Attività) |
| il carico di ogni core nel tempo | `<CoreGraph values columns />` da `components/CoreGraph.tsx` (come la Cronologia CPU di Monitoraggio Attività; la storia viene da `modules/analyzer/coreLog.ts`) |
| far vedere cosa fa uno strumento (schermata vuota) | `<Showcase items />` da `components/Showcase.tsx` con le scene di `components/showcaseScenes.tsx` e `components/showcaseTools.tsx` (SVG 240 × 132, i movimenti sono classi di `styles/showcase.css`; niente animazioni infinite) |
| un'icona che si disegna tratto dopo tratto | la classe `nx-draw` su un'icona di lucide (`styles/player.css`); le spunte lo fanno da sole |
| vetro liquido su un pezzo piccolo che sta sopra qualcosa | `liquidRef()` o `liquid(el)` da `utils/liquid.ts`, e nel CSS `backdrop-filter: var(--liquid, blur(…))`. I riquadri grandi li tratta solo `bendCards`, mai nel tema Gold |
| un numero che cambia | `<AnimatedNumber value format />` da `components/motionKit.tsx`: le cifre rotolano, il testo resta testo vero |
| una luce fatta con uno shader | `<ShaderView body />` da `components/ShaderView.tsx`: si ferma da sola quando non si vede e non parte senza scheda grafica |
| materiali e disegni degli strumenti al lavoro | `styles/materials.css`; `modules/files/MorphLive.tsx` (Converter), `modules/vault/Doors.tsx`, `components/Waveform.tsx`, `Sonar` in `modules/Transfers.tsx`, `SpeedDial` in `modules/DownloadManager.tsx`, `Vortex` in `modules/cleaner/Ring.tsx` |
| una finestra che nasce da un'immagine e ci rientra | `zoomFrom(elemento)` da `utils/zoom.ts`, subito prima di aprire la `GlassModal` |

**Un messaggio nell'isola**

```ts
import { island } from '../island';
island.alert({ kind: 'mail', title: 'New mail', text: 'From Anna' });
```

Un tipo nuovo è una riga in `island/kinds.ts`. I lavori lunghi (download, conversioni) ci arrivano da soli da `island/sources.ts`. Per provarla: Settings, Appearance, "Open the test bar".

**Movimento**

- Si anima solo con `transform` e `opacity`: il resto fa ricalcolare la pagina e scatta.
- Una cosa entra una volta e poi sta ferma. Risponde a chi la tocca, non si muove da sola.
- Testi dell'app in inglese, corti, senza maiuscole a caso. Niente testi sotto gli 11 pixel.

**Leggibile per tutti** (dalle linee guida di Apple, dalla 1.0.0.70; prova `qa/access.mjs`)

- Contrasto del testo: almeno 4,5:1 sulla sua superficie, anche quando la riga è selezionata. Il blu `#007AFF` va bene per icone e anelli; sotto un testo bianco si usa `#0071EC`.
- Il vetro sta solo su ciò che galleggia (barre, menu, comandi sopra un video), mai sulle schede con il contenuto. Meno trasparenza, più contrasto e colori di Windows: `styles/access.css`.
- Mai un pulsante dentro un pulsante. Niente riga piccola sopra un titolo se non dice qualcosa di vero.
- Pulsanti pieni: uno o due per pagina.

**Telefono**: tutto quello che vale solo per il telefono sta in `styles/phone.css`, sotto `html.nexus-touch` e larghezza fino a 1023 px, così il computer non cambia. Nel codice, `onPhone` dice se la pagina è aperta da un telefono: lì "apri" e "mostra nella cartella" agiscono sul telefono (`openOutputFile`, `revealOutputFile` in `api/client.ts`). I comandi `phone_*` il programma li rifiuta se arrivano da un telefono: non toglierlo.

**Finestre con del testo dentro**: `GlassModal` non si chiude da sola quando c'è qualcosa di scritto (clic fuori, Esc, F5). È voluto, non toglierlo: prima nel Vault si perdeva tutto. Se il contenuto da non perdere non è testo scritto a mano, passa `unsaved`. Per una ricerca, dove non si perde niente, passa `unsaved={false}`.

## 6. Test

Li lancia GitHub, da solo, per le pagine che hai cambiato. Sono in `qa/`. Chi ha Rust e un browser può usare anche `./nexus test <nome>`.

| Nome | Prova |
|---|---|
| `files_real` | Converter e Compressor |
| `odd` | file rovinati o strani (foto a metà, icone, PDF finti, archivi rotti): il risultato giusto o una frase chiara, e Hide che lascia le pagine della loro misura |
| `phone_photo` | la foto di un iPhone (HEIC, coricata) e una scansione TIFF in ogni strumento che prende foto; con un FFmpeg vecchio la frase giusta |
| `together` | computer e telefono aperti insieme: quello che cambia uno resta, qualunque cosa faccia l'altro |
| `pdf_real` | PDF Studio |
| `qr_real` | QR Studio |
| `media_real`, `media_api` | Media Downloader, con un sito finto |
| `dl_real` | Download Manager |
| `media_extras` | Preferenza SponsorBlock (nessun contatto con YouTube) |
| `humanizer` | Riscrittura sul modello finto, confronto fatti e due lingue |
| `transfers`, `share_page` | Invio, annullamento, servizi finti; pagina pubblica bilingue |
| `myai` | NEXUS AI › Le mie AI con un servizio finto: chiave sbagliata detta chiara, modelli scelti, risposta parola per parola, chiave mai restituita; Humanizer con una tua AI, con Auto e con un modello che manca |
| `ocr` | PDF Studio › Searchable: foto di una pagina italiana → PDF cercabile, anteprima, Copy text con accenti, niente scaricato da fuori |
| `ai_widgets` | Tutti i widget delle risposte, JSON rotto mostrato come codice, "checked", nei temi, desktop e iPhone |
| `security` | NEXUS Security: Hide (sfocatura, pixel, nero, OCR, foto coricate) e Lock (.nxsafe, pagina che si apre ovunque, password sbagliata, file chiave) |
| `imgworkshop` | NEXUS ImgWorkshop: BG Remover sul modello vero e Poster Studio (livelli, testi, export) |
| `access` | meno trasparenza, più contrasto, colori di Windows (si vedono barre, interruttori e campioni), nessun pulsante dentro un altro, su ogni pagina |
| `widgets`, `tidy` | la Home: galleria, spostare, misure, annulla, pagine, meteo; il pulsante che sistema tutto, su migliaia di disposizioni |
| `built` | quello che la costruzione toglie agli stili: ogni regola di `src/styles` deve esserci anche in `web-bundle`. Il prefisso `-webkit-` va scritto **prima**, mai per ultimo |
| `faces` (demo) | ogni widget della Home in ogni misura, vuoto e pieno: niente tagliato (parole e disegni), spezzato o uno sull'altro, e ciò che è tondo resta tondo. `ANY=1` anche nelle misure fatte a mano |
| `table` | NEXUS Security: leggere, pulire con la prova, estrarre, pagine web, AI check |
| `clip`, `unpack` | le forbici del Converter e «al massimo tot MB»; gli archivi, anche rovinati, chiusi o a pezzi |
| `pdf_write` | PDF Studio: firmare, moduli, numeri, password |
| `photo` | Image Editor › Photo: la pagina e il motore danno la stessa foto |
| `order` | Cleaner: riordina, rinomina, torna indietro |
| `qr_more`, `calendars` | QR Studio: eventi, bonifici, codici a barre, molti insieme; NX COUNT: calendari dentro e fuori |
| `codes`, `vault_codes` | un codice trova chi lo aspetta in ogni strumento; codici a sei cifre e furti noti |
| `dl_more`, `send_more` | linea che cade e torna, file di una pagina; molti file in un link con password, telefono vicino |
| `live`, `study` | registrare, quattro canali, finestrella; domande dagli appunti |
| `computer` | velocità di una linea finta, salute, chiudere un programma |
| `around`, `copies`, `smooth` | file dati da fuori, appunti, spegnere, giochi; tutto NEXUS in un file e indietro; la prova di fluidità |
| `next`, `deeds` | il passo dopo di un file; Ctrl+K con le parole di tutti i giorni |
| `pages` | Settings, Temp Mail, Temp Number, LIVE, AI, con dati finti |
| `credits` | Crediti |
| `credits_life` | Crediti: pausa, finestra nascosta, 40 tasti di fila, passaggi mai vuoti e girati a metà, senza 3D, scheda grafica persa, memoria |
| `credits_film` | Crediti in 3D, un'immagine alla volta: niente lampi, buchi neri o salti (dopo una modifica a `tool3d/cosmos.ts`: `credits_stills`) |
| `wallet` | Documenti del Vault: ogni tipo, carte che si girano, blocco a metà giro, 400 documenti |
| `living` | le 14 scene tonde della Home: partono, non scattano, non diventano nere |
| `analyzer` | PC Analyzer e Home su un portatile con due schede grafiche finte |
| `quiet` | quanto lavora l'app quando nessuno la tocca |
| `island` | Dynamic Island: coda, priorità, raffiche, fotogrammi |
| `phone` | uso dal telefono: porta chiusa, abbinamento, aspetto iPhone, telefono rimosso, interruttore spento |
| `vault_real` | Private Vault |
| `vault_files` | Private Vault › Files: dentro, fuori uguale, niente di leggibile sul disco |
| `virus` | Virus Total con VirusTotal, CIRCL e Defender finti (`virus_defender.sh`) |
| `ui` | errori dell'interfaccia in tutti i temi e grandezze: bordi, testi tagliati, sovrapposti o poco leggibili. `./nexus test ui 1440x900 gold-dark media` ne prova una parte |
| `hand` | bottoni di vetro, nessuna luce che segue la mano, lente, goccia della barra laterale fotogramma per fotogramma, perle della password |
| `pc_real` | PC Analyzer col motore vero: programmi all'avvio di una casa finta, prova di velocità, salute, rapporto salvato senza indirizzi |
| `clean_real` | System Cleaner, con una cartella finta: cestino, ritorno e cancellazione definitiva |
| `switch` | quanto è fluido il cambio di strumento (misura, non passa e non fallisce) |
| `engine` | il motore Rust, con l'esame di NEXUS AI (`science::tests::exam`: 202 domande, 11 campi più domande trabocchetto) |

Se un test cerca un testo che hai cambiato apposta, correggi il test.

**Un test guarda finché la cosa c'è (`soon`), non aspetta un tempo.** Su GitHub ogni immagine può metterci dieci volte tanto: un'animazione è ancora a metà dopo un secondo, e un testo dentro `content-visibility` ha gli a capo solo dopo la prima immagine.

**Quello che deve durare fino a un certo punto lo ferma il test, non il tempo.** Un download finto di tre secondi è già finito quando un computer lento arriva a premere il pulsante che c'è solo mentre scarica: il server del test tiene la seconda metà (`hold` in `around` e `dl_more`) finché serve.

**Queste prove le fa solo la release:** la finestra in Wine (`scripts/ci/wine_shutdown.sh`), `ai_widgets`, `island`, `media_extras`, `tidy`. Se hai toccato quello che guardano (il numero che l'app dice di sé, l'isola, le regole degli strumenti dell'AI), guardale prima di `./nexus release`.

**FFmpeg non è uno solo.** Su Windows NEXUS mette quello di oggi (`ffmpeg-master-latest` di yt-dlp), su Ubuntu ce n'è uno più vecchio, e a volte capiscono la stessa riga in due modi (`-pass 2` senza `:v` ferma quello nuovo). Per provare con quello di Windows: l'archivio `linux64` della stessa pagina, con `ffmpeg` e `ffprobe` in `/var/tmp/toolchain/bin/`, che viene prima di quello del sistema.

## 7. Regole

1. **Mai lavorare su `main`, mai `--force`.** `main` va avanti solo con `./nexus deliver` dopo una release verde.
2. **Il repository è pubblico**: niente password, chiavi, email, dati personali, link IPTV veri.
3. **Gold resta opaco**: nessuna sfocatura. Il vetro vale solo per `[data-nexus-theme='glassmorphism']`.
   **Apple Classic** (`[data-nexus-theme='classic']`, `styles/classic.css`): grigi di sistema, blu di macOS, icone della barra laterale a linea, niente bagliori. Una cosa nuova deve stare bene in **tutti e quattro** i temi, chiaro e scuro: prova con il menu dei temi in alto.
   **Le classi Tailwind e i nostri fogli:** con Tailwind 4 stanno nello stesso layer `utilities` (lo fa `nexusLayer` in `vite.config.ts`), quindi vince la regola più precisa. Un nostro selettore come `:where(.x)` perde contro `absolute`, come deve.
4. **Le animazioni si spengono**: in TypeScript `isMotionDisabled()`, in CSS `html[data-user-motion-off='true']`.
5. **Ferma vuol dire ferma**: niente animazioni infinite (`infinite`) né `backdrop-filter` sulle schede. Le sfocature costano a ogni fotogramma e su un PC portatile occupavano tutta la grafica. Si usano solo dove sotto passa qualcosa: barra in alto, menu, finestre. Lo controlla il test `quiet`.
6. **Mai numeri inventati**: percentuali, qualità e formati sono quelli che il motore ha misurato.
7. Niente DRM, paywall o contenuti privati. I file cancellati vanno nel cestino.
8. `web-bundle/` non si tocca a mano: lo crea la build, e va nel commit.
9. Cerca i colori nelle variabili (`--text-primary`, `--nexus-accent`, `--mat-standard-bg`…), non scriverli a mano: così funzionano in tutti i temi.
10. Di' solo quello che hai provato davvero. Qui la finestra si prova con Wine, non con Windows vero.

## 8. Cartelle

| Cartella | Contiene |
|---|---|
| `application/` | il programma |
| `qa/` | i test |
| `scripts/` | installer, demo e script di GitHub |
| `installers/` | i pacchetti della versione attuale, gli altri in `old/` |
| `documentation/` | architettura, sicurezza, screenshot |
| `archive/` | roba vecchia: non serve per lavorare, non leggerla |
| `.run/` | creata dai comandi (dati, foto, rapporti), non va su GitHub |

## 9. Se qualcosa non va

| Problema | Soluzione |
|---|---|
| `vault_real` si ferma subito alla chiave di recupero | la porta 4180 è occupata, di solito da una demo rimasta aperta: `./nexus stop` |
| un test preme un pulsante e non succede niente | guarda se la pagina si è spostata durante il clic: è un errore vero dell'app, non del test |
| `Cargo.lock` cambiato dopo una versione nuova | devono cambiare solo i pacchetti `nexus-*`; gli altri sono librerie |
| release rifiutata per il CHANGELOG | c'è ancora una riga `- ` vuota |
| `needs Rust` o `needs a browser` | è normale: usa il comando che ti suggerisce |
| `port 4173 is already in use` | `./nexus stop`, oppure `PORT=4175 ./nexus demo` |
| `./nexus wait` dice "Not finished yet" | fai altro, poi rilancialo |
| `./nexus wait` è rosso | leggi "What failed"; il testo completo è in `.run/report/*.txt` |
| una pagina della demo dice "The real program does this" | è giusto: quell'azione richiede il motore vero |
| push rifiutato | rilancia `./nexus ship`: prima prende le modifiche nuove |
| npm è bloccato | fermati e dillo a Reison: senza npm non si costruisce la pagina |
