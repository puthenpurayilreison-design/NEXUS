# PROGRESS: memoria del lavoro

Aggiornata il 2 gennaio 2027: `main` è la 1.0.0.82, pubblicata. Chi lavora a NEXUS (Arena, Claude, Antigravity o Muse) legge questa pagina all'inizio e la aggiorna dopo ogni passo.
La memoria vecchia della 1.0.0.51 (parti A–M) e il suo prompt sono in `archive/arena/`: è storia, non serve per lavorare.

## Chi ci sta lavorando

Una AI alla volta (Arena, Claude o Antigravity). Chi comincia scrive qui nome, versione e branch; chi ha finito `./nexus deliver` rimette "nessuno" nel commit della versione.

- **Adesso:** nessuno. La 1.0.0.83 (Claude) è uscita il 2 gennaio 2027. Sul ramo `muse-1.0.0.81` c'è una versione dei soli crediti inviata da Muse il 28 dicembre alle 19:02: non è unita, decide Reison.

## Dove siamo

- **1.0.0.83 (Claude), branch `claude-1.0.0.83`, parte dalla 1.0.0.82.** Richiesta di Reison (2 gennaio): uno zip segnalato da 8 antivirus su 66 era «Safe»; correggere, andare oltre e provare anche l'improbabile.
  - **Regola nata da qui:** un falso «Safe» è peggio di un falso allarme. «Safe» mai accanto a una voce contraria; in mezzo c'è `Word::Some` («Not sure yet»). Solo chi non ha trovato niente scagiona, mai chi ha trovato poco. Chi nasconde (`Sign.hides`: password, file gonfiato) non è mai pulito.
  - `virus/inside.rs` legge gli archivi, anche uno dentro l'altro, con limiti di tempo e di byte; RAR, ISO e CAB passano da `unpack::take` in una cartella temporanea. `unwrapped` in `signs.rs` scioglie i comandi in codice.

- **1.0.0.82 (Claude), branch `claude-1.0.0.82`, parte dalla 1.0.0.81.** Richieste di Reison (1 gennaio): Virus Total in versione NEXUS, immagini/file/cartelle nel Vault, Living Art storto dopo la chiusura, chiave 2FA rifiutata (erano codici di recupero). Niente di speciale per i cookies: l'ha tolto lui.
  - **Virus Total, regola di Reison: mai un falso allarme.** Chi decide è `virus/judge.rs`: rosso solo se riconosciuto da più case diverse, da Defender con un nome vero, o se non può essere altro. Due stranezze insieme sono una domanda, non un allarme. «Safe» solo se qualcuno garantisce (`safe`). Ogni cambio passa da `virus/cases.rs` (111 casi) e da `no_false_alarm` (su Windows vero, in `windows.yml`: 12.490 file, 0 falsi allarmi, 0 dubbi). Le parole cercate stanno nel programma girate di un numero (`words!` in `virus/signs.rs`), altrimenti un antivirus prenderebbe NEXUS per un virus. Il 2 di `MpCmdRun` vale solo se dà un nome. Il file va a VirusTotal solo con `virus_send` e un sì.
  - **Windows vero (GitHub):** firme, attività, servizi e processi provati da `windows_itself_answers`. Da vedere sul PC di Reison: Defender acceso, VirusTotal con una chiave vera.
  - **Vault › Files:** i pezzi stanno in `VaultFiles` accanto al database; la copia intera di NEXUS li porta tutti, quella del solo Vault fino a 300 MB.

- **1.0.0.81 (Claude), branch `claude-1.0.0.81`, parte dalla 1.0.0.80.** Richieste di Reison: Muse nei crediti con la sua icona e passaggi più belli; poi controllare tutta l'app in ogni angolo, togliere il codice morto, correggere bug interni e grafici, aggiornare i componenti stabili. Difetti chiusi e aperti: `documentation/QUALITY.md`.
  - **Regola nata da qui, la più importante:** quello che uno strumento di NEXUS AI dice è mostrato come controllato, e per una domanda corta è tutta la risposta (`science::is_exact`). Quindi: **giusto o niente**. Uno strumento nuovo legge i numeri solo con `Ask` (`science/mod.rs`) o `calc.rs`, tace se una grandezza non è chiara, ed entra in `right_or_nothing` (`science/tests.rs`) con domande che deve capire e domande a cui deve tacere.
  - Il codice nelle domande e nelle risposte si legge con `code_audit.rs`: un linguaggio che non conosce non si giudica.
  - **«Controllato» si dice solo di una risposta confrontata con qualcosa:** in `omnibrain_verifier.rs` uno strumento a cui non è stato chiesto niente dà `None`, non `true`. Quello che NEXUS aggiunge sta sotto il titolo «Controllato da NEXUS» / «Checked by NEXUS», che la pagina (`AiMarkdown.tsx`) disegna in un riquadro. Gli strumenti parlano nella lingua della domanda (`tongue`, `point_said` in `omnibrain_tools.rs`).
  - Allegati dell'AI: `prepare_staged_attachment` in `ai.rs` tiene quello che il modello vede (foto dritte, carta sotto i trasparenti) e l'impronta del file vero.
  - Vetro: `utils/pointerLight.ts` legge il colore di un bottone **alla fine** delle transizioni in corso, non a metà. Una stanza scura in ogni tema (crediti, conto a tutto schermo, schede di NX COUNT, quello che sta sopra un canale) porta la classe `nx-night`; non la stanza dove si apre un menu, che ha i colori del tema. `see.mjs` lo cerca (`PALE`). Un bottone scelto senza un colore suo prende il velo d'accento (`WASH`); la carta bianca in un tema scuro no. Lo misura sulle foto `ui_contrast.py` (`SAME`). Parole che fanno da bottone (`.home-more`, `.md-link`, `.vt-link`…) hanno 9 px di margine finto ai lati, in `buttons.css`: una famiglia nuova va aggiunta lì (`TIGHT`). I colori delle parole sul vetro (`--pane-ink`) nascono in `themeRegistry.ts`.
  - Crediti: misure e tempi comuni a parole e camera stanno solo in `components/creditsShape.ts`. Dopo una modifica: `credits_path`, `credits_film`, `credits_life`. Una parte esce quando la **sua dissolvenza** è finita (`onGone` in `CreditsShow.tsx`), non a tempo: su un computer lento le animazioni partono dopo l'orologio del film. Un titolo che esce è svanito all'83% della sua uscita (`cr-past`, `cr-aside`, `cr-below`, `cr-back`): più tardi se ne leggono due insieme (`credits_film`), prima resta un vuoto (`credits_life`). Per girare un'animazione CSS a metà: prima il nuovo `animation-delay`, poi `getAnimations()`, poi `currentTime = 0`.
  - 3D (`tool3d/Tool3D.tsx`): se un computer è troppo lento lo decide solo `slowness` in `utils/pace.ts`; una pausa lunga non conta. Nelle prove `nexus.tool3d=always` non si arrende mai.
  - **Aggiornare three.js può togliere un pezzo a un disegno senza un errore:** la 0.188 ha tolto `shGetIrradianceAt`, lo shader del lupo non si compilava più e il lupo spariva, con tutte le prove verdi. Ora `qa/lib.mjs` ascolta la scheda grafica («program not valid») e fa finire rossa qualsiasi prova. Dopo un aggiornamento: le stesse scene con la versione di prima e quella nuova, da `dev/world.html`, passo per passo, e il confronto delle foto.
  - Living Art (`laEngine.ts`): un canvas vuoto è nero, quindi si vede solo dopo che ha disegnato (`front`); prima c'è il cielo del mondo. Con le animazioni spente c'è un solo disegno: chi arriva dopo (un mondo pronto, il suo animale) lo chiede con `changed` / `kit.redraw()`, e chi cammina è già al suo posto (`kit.still`). Lo prova `living.mjs`, scena per scena.
  - **Una cosa che si misura da sola non si misura con `scrollHeight`:** non è mai meno della finestra che la contiene, e il foglio di Temp Mail cresceva di 20 pixel alla volta. Si misura quello che c'è scritto, e quando viene disegnato (`ResizeObserver`), non quando è letto: su un computer lento il foglio nasce alto zero. Lo script del foglio ha un'impronta in due posti (`TempMail.tsx` e `nexus-host/build.rs`).
  - Widget della Home: `node faces.mjs` li guarda in ogni misura offerta, `ANY=1` in ogni misura possibile (`SHOTS=cartella` tiene le foto). Una lista che deve starci ha `hx-fit` (solo righe intere); più fatti su una riga sola: `components/Bits.tsx`. Chi scrive ore ogni secondo usa `useTick`, che scrive prima del primo disegno.
  - Disegni dei conti (`modules/count/Scene.tsx`): la scatola `.nc-scene` è un contenitore (`ncscene`), e la forma del disegno si decide lì, per proporzione (`count.css`, `home-widgets.css`), non per misura della finestra. Un disegno nuovo va provato con `faces.mjs next` e guardato largo, alto e a metà schermo (960×1040). Una cosa tonda ha una misura sola, il suo lato più corto (`min(…cqw, …cqh)`): con la sola altezza diventa un uovo.
  - **Quello che si scrive non è per forza quello che esce:** Vite toglie le regole che gli sembrano doppie. `backdrop-filter` scritto prima di `-webkit-backdrop-filter` spariva, e il vetro delle finestre con lui (dalla 1.0.0.62). Lo prova `qa/built.mjs`. Le schede non sfocano apposta (stanno su un fondo fermo); sfoca solo quello che galleggia: `.nexus-floating-surface`, `.nx-menu`, la barra in alto.
  - Contrasto elevato di Windows: `styles/access.css`. Quello che è solo un colore (elementi `i`, `em`, `b`, `u` vuoti, campioni, cursori) lo tiene; un interruttore o una barra nuovi vanno provati con `access`.
  - Una risposta del motore può arrivare tardi: chi la aspetta controlla di essere ancora l'ultimo che ha chiesto (`utils/poll.ts`, numeri di sequenza). Lo prova `qa/late.mjs`.
  - Prove: su GitHub le pagine girano su tre computer. `TOUCH=1 node ui.mjs` guarda anche i bottoni che di solito aspettano il mouse.
  - **Una prova aspetta il fatto, non un tempo** (con un limite dichiarato, 15 s): i computer di GitHub a volte disegnano pochi fotogrammi al secondo. `glass.mjs` guarda un bottone quando è uguale da due fotogrammi, `moves.mjs` toglie il pezzo finto solo dopo averne visto i movimenti. Per vederlo qui: `SLOW=3` e il processore occupato da altro.
  - **Un errore di rete non si scrive mai com'è:** quello di `reqwest` ha dentro l'indirizzo, e in IPTV l'indirizzo ha nome e password. Si usa `crate::error::net(&e)`. Cercare un nome (`to_socket_addrs`) può durare dieci secondi: solo con `crate::apart` o `public_url` (`live.rs`), mai in una funzione che risponde.
  - Un errore per una persona è una frase che finisce con il punto; `NexusError::said()` mostra così com'è solo quella, e per il resto dice che cosa si può fare. Un lucchetto si prende con `unwrap_or_else(|p| p.into_inner())`: con un errore al suo posto, dopo un panico lo strumento resta fermo fino alla riapertura.
  - Setup: `scripts/nexus_setup.nsi`, provato qui con Wine e su un Windows vero da `scripts/ci/setup_windows.sh`: mette il Setup dell'ultima versione uscita, apre NEXUS, ci mette sopra quello nuovo mentre è aperto, e lo toglie. In `windows.yml` ne fa uno al momento (tre minuti; anche a mano, dal lavoro `setup`); in `release.yml` prova proprio quello che viene pubblicato, prima di pubblicarlo. Le paginette del motore fuori dalla finestra nascono da `words_page` in `nexus-host/src/main.rs`.
  - `pc_real` (PC Analyzer col motore vero) era ferma da tempo e nessuno la lanciava: rimessa a posto, parte con `computer`.

- **1.0.0.80 (Muse), branch `muse-1.0.0.80`, parte dalla 1.0.0.79.** Richieste di Reison: ogni bottone in vetro liquido colorato vero (colore suo, barra laterale intoccata, niente luce del mouse), difetto del contorno arancione su Video/Audio/Cover, transizioni dei crediti come un solo movimento di telecamera. Commit `49b2b45` da tenere: niente force/reset, `main` a mano mai, un solo scrittore.
  - **Provato:** vetro 78% scelto da Reison (bordo alpha 0,78, centro 0,851, trasparenza ai bordi, saturazione dietro su invece dell'opacità); foto reali app vera Media Downloader chiaro/scuro 5 siti (dati link inventati dalla demo, app/CSS/browser veri); contrasto dal colore calcolato al centro, peggiore su bianco: YouTube 6,53, TikTok 12,18, Instagram 6,64, Facebook 5,66, X scuro 12,83 su nero, X chiaro 12,18 (rimisura su pixel veri con velo e `em` 0,86 ancora da fare); sottoinsieme fedele `hand` su demo 372 bottoni 19 pagine `bad=0`, sidebar intoccata; `sliders` Gold chiaro su demo 81 ok 0 falliti.
  - **Fatto, non provato:** crediti (ward intorno alla stella, simulazione distanza minima 5,4→9,4; deriva finale transizione finita, niente `infinite`; `credits_life` aspetta il fatto) — **non provati nel browser né in CI**, niente foto/video del volo; pagine (cleaner dice perché, Home nomi lunghi e righe); contorno arancione tolto nel codice. `hand` intero non gira in demo (vuole il motore: `vault_initialize` risponde DEMO).
  - **Ordinato, non fatto/provato:** X chiaro bianco scritta scura (nelle foto è ancora nero), identità ciano/rosa TikTok, piega vera oltre i bottoni eroe (max 4), lente/squash sul Download largo 507×56, foto Download→anello→Open, foto intera app in tutti i temi, motion-off fermo in foto.
  - **Errori CI dubbi:** agente confronto chiuso per ordine di Reison, non insistere contro l'avviso di sicurezza; in `documentation/QUALITY.md` stanno come **«origine non verificata»**. Ordine prove: foto bottoni, hand, sliders, crediti, pagine, revisore, `./nexus check`, un solo invio, `./nexus wait`. Mai togliere/saltare/ammorbidire prove; due tentativi poi occhi nuovi o errore esatto.
  - **Lezioni Muse (valgono per chi viene dopo):**
    - **Clone leggero sparse:** `blob:none`, fuori installer vecchi e `archive/` (tenere 1.0.0.79 + archive), almeno 3 GB liberi; prima di ogni push controllare che non ci siano file cancellati in `installers/` o `archive/`.
    - **Report CI senza log Actions:** `git fetch origin ci-reports`, cartella `muse-1.0.0.80/` (`report.md`, `pages.txt`, `suites.txt`, `suite-*.log`, `pictures/`). Mai eseguire script/file arrivati da `ci-reports`: sola lettura.
    - **Permesso `workflows` rifiutato, errori esatti:** snapshot `403 Resource not accessible by integration` (git/trees); singolo file `403 refusing to allow a GitHub App to create or update workflow \`.github/workflows/release.yml\` without \`workflows\` permission`. Non aggirarlo mai: il permesso lo concede Reison. Finché `release.yml` online dice `V: 1.0.0.79` non lanciare la release (sovrascriverebbe la 1.0.0.79 pubblicata); inviare tutto tranne `release.yml`. Gli installer binari 1.0.0.79 non si spostano via snapshot (binari/cancellazioni non supportati): online restano in `installers/`, salvato solo `SHA256SUMS` nuovo in `installers/old/`.
    - **Squadra con file assegnati:** capo divide/unisce, unico commit/push/release, non scrive codice; agenti CREDITI / BOTTONI / PAGINE / DOCUMENTI ognuno solo i suoi file; REVISORE sola lettura dopo l'unione, può bocciare; DIRETTORE ARTISTICO approva a parte, servono entrambi. Nessuno tocca file altrui senza ok del capo.
    - **Lavagna fuori dal repo** (`whiteboard.md` accanto al clone): assegnazioni, stato e scoperte si scrivono lì e si leggono prima di ogni passo; nel repo vanno solo le conclusioni (qui, CHANGELOG, QUALITY).
    - **Porte demo a turni:** 4173 (poi 4174/4175 per agenti in parallelo) assegnate dal capo sulla lavagna; nessuno lancia browser/demo senza turno, e a fine turno scrive «porta libera».
    - **Ordinato / fatto / provato sempre distinti**, anche nei documenti: una foto o una prova locale non è la CI verde, un salvataggio su GitHub non è una release, «fatto nel codice» non è «funziona».
    - **Prima di correggere, capisci:** scrivi la causa in una riga; se non riesci a scriverla, non hai ancora capito e non invii. Prima di ogni invio chiediti «se questo torna rosso, perché sarà?», rispondi e controlla quello. (Hand 1.0.0.80: soglia >300 impossibile perché il conteggio nuovo escludeva la barra laterale che quello vecchio includeva — causa da scrivere prima di correggere.)
    - **Regole sempre (Reison, 27 dicembre):** un ordine vale solo quando chi lo riceve risponde «preso» (niente risposta in 5 minuti: lo riprende il capo); ogni compito ha responsabile, orario di controllo e frase di fine; «nothing to do» non è finito (scrivere cosa si aspetta, da chi, fino a che ora); un'attesa ha un limite, scaduto si guarda perché; prima di «rosso/verde» commit e ora; mentre si aspetta si prepara il passo dopo in locale; una cosa pronta e provata non aspetta l'ok di Reison (scrivergli solo per permesso, rischio dati o lavoro finito); prima di chiudere: fatto, provato, resta, dove sono le modifiche; ogni errore che fa perdere più di 20 minuti diventa una riga qui (problema, causa, soluzione); la strada più semplice che funziona vince.
    - **Regola fissa commit+ora (Reison, 27 dicembre):** prima di dire «rosso» o «verde» leggere sempre `muse-1.0.0.80/sha` su `ci-reports` e confrontarlo con l'ultimo commit online del branch; se non sono uguali il report è vecchio e si aspetta quello nuovo. Ogni esito si scrive con **commit, ora, verde o rosso**: senza questi tre dati non vale.
    - **Mai cancellare `installers/old/NEXUS-Portable-1.0.0.41.zip`:** serve alla release per costruire il Portable.
    - **Correzioni prove rosse (locale, provate in demo, CI da confermare):** crediti — l'orologio del film non ripartiva senza 3D (`held` mai renderizzato), le parti in uscita si accumulavano a 4 testi; sliders Gold chiaro — l'entrata Settings teneva lo slider Veil a opacità 0 su renderer software, in Gold i gruppi/righe Settings entrano fermi; smoke — l'arrivo di Compressor/ImgWorkshop spingeva la pagina fuori bordo, clip orizzontale sulle loro viste; `hand` — attesa fissa 1300 ms contava pagine a metà (222/240 bottoni, nessuno non-vetro), ora aspetta il conteggio stabile, soglia >300 e controllo plain invariati.

- **1.0.0.79 (Claude), branch `claude-1.0.0.79`, parte dalla 1.0.0.78.** Richieste di Reison: qualità invece di funzioni, Vault e Media Downloader per primi; goccia di vetro anche da ferma; via la luce del mouse; barra laterale e cursori senza difetti. **Il registro dei difetti e i prossimi passi stanno in `documentation/QUALITY.md`: si aggiorna a ogni versione.**
  - Vault: ogni sessione nasce in `open_session`; categoria, cartella ed etichette stanno nel contenuto cifrato (`Place`), le colonne dicono `sealed`. Dopo una cancellazione si chiama `db.settle()`.
  - Goccia: `data-chosen` sulla barra e `data-drop` sul bottone scelto. Nella barra laterale niente lente, niente allungamento, niente rimbalzo: le righe si toccano e tra i gruppi c'è vuoto.
  - **Nella demo `?theme=` non fa niente:** per un tema si usa `wear` di `qa/lib.mjs`, che controlla.
  - Siti veri: `qa/sites.mjs` con `.github/workflows/sites.yml`; il risultato è nelle annotazioni. Non ferma una versione.

- **1.0.0.78 (Claude), branch `claude-1.0.0.78`, parte dalla 1.0.0.77.** Richieste di Reison: bottoni tutti di vetro, luce piccola che segue il mouse, Living Art che non abbaglia, isola e Vault più vivi, Cleaner che parte da un bottone.
  - `utils/pointerLight.ts` fa tutto quello che risponde alla mano e scrive `data-g` su ogni bottone; il vetro è una sola ombra in `styles/buttons.css`, niente sfocature. Un bottone con un'ombra sua che indica "scelto" usa `aria-checked/selected/pressed` e la tiene.
  - Perle della password: `modules/vault/Beads.tsx`. Luce sul bordo dell'isola: `is-orbit` in `IslandView.tsx`.
  - **VLC resta aperto:** a Reison scatta anche con la decodifica sul processore ("Planar 4:2:0 YUV" confermato), quindi `player.rs` non risolve. Da provare: uscita video, Hz del monitor, il suo file.
  - Prova del motore `order::tests::a_folder_is_looked_at`: dipende dall'ordine dei file sul disco, a volte cade.

- **1.0.0.77 (Claude), branch `claude-1.0.0.77`, parte dalla 1.0.0.76.** Richieste di Reison: suono prima delle immagini nel player, scatti in VLC, vetro in ritardo quando si cambia strumento, goccia di vetro perfetta su ogni cursore.
  - Suono: `utils/inTime.ts` misura con `requestVideoFrameCallback` e ritarda con WebAudio. Il file non c'entra: prima e dopo la conversione lo scarto è 0 ms. `html[data-film]` ferma quello che sta dietro.
  - VLC: `player.rs`. Qui VLC 3.0.20 con il processore suona i file senza fotogrammi in ritardo; il difetto con la scheda grafica di Reison (Intel + NVIDIA) non si è potuto vedere, è l'ipotesi più probabile.
  - Goccia: `utils/drop.ts` (una per la finestra, per ogni `input[type=range]` e `role=slider`) e `SegmentedGlassBar` in `GlassUI.tsx`: goccia e voce si disegnano nella stessa funzione, `applyPill`, mai separate.
  - Un pezzo con opacità sotto 1 non lascia vedere lo sfondo al vetro che ha dentro: una pagina che entra sfuma i suoi riquadri, non sé stessa.

- **1.0.0.76 (Claude), branch `claude-1.0.0.76`, parte dalla 1.0.0.75.** Richieste di Reison: audio del player interno, Living Art solo come rettangolo 3D, vetro liquido con distorsione vera, sfondi propri per ogni pagina.
  - Sfondi: `modules/settings/Background.tsx` (scelta), `modules/home/Backdrop.tsx` (uno solo, in `App.tsx`), `backs` e `shelf` in `home.rs`; le immagini stanno in `Home/` come quelle dei widget. `veilOf` calcola il velo che serve alle parole: mai toglierlo.
  - Vetro: `utils/liquid.ts` (`lens`, `bendCards`). Si applica solo ai riquadri più esterni e solo con uno sfondo (`html[data-wall]`): un riquadro dentro un altro non vede niente dietro di sé. `split` (frange di colore) solo poco e solo su pezzi piccoli.
  - Living Art: `modules/home/faces/Art.tsx` + `LivingArtStage.tsx`. La misura è quella del widget (`ART` in `kinds.tsx`), non più nelle impostazioni dell'arte.
  - Audio del player: il difetto non si è potuto riprodurre qui (provati in Chrome file con buchi, salti e pacchetti lontani, fino a 45 Mb/s). Il rimedio in `MediaTransport.tsx` guarda `webkitAudioDecodedByteCount`. Se succede ancora, chiedere a Reison il file e se cambiano le cuffie o l'uscita audio.
  - Da vedere su un PC vero: la fluidità del vetro con la grafica Intel.

- **1.0.0.75 (Claude), branch `claude-1.0.0.75`, parte dalla 1.0.0.74.** Richiesta di Reison: i TikTok scaricati andavano a scatti in VLC e alla fine compariva il logo di YouTube. `smooth.rs` guarda ogni video scaricato e lo rifà in H.264 se serve; `settledMoment.ts` + `MomentScenes.tsx` mostrano il sito giusto; `tiktok_photos` in `media.rs`. TikTok da qui non si raggiunge: provato con video finti uguali per formato, non con un TikTok vero.

- **1.0.0.74 (Claude), branch `claude-1.0.0.74`, parte dalla 1.0.0.73.** Richiesta di Reison: solo animazioni e transizioni, almeno cento nuove. Sono 193, nome `t-…`.
  - Dove: `styles/moves.css` (tutta l'app, in uno strato `@layer moves`: un'animazione scritta altrove vince sempre), `styles/vault-door.css` + `vault/Doors.tsx` (portello), `styles/documents.css` + `DocumentView.tsx`, `styles/moment.css` + `MomentScenes.tsx` (fine lavoro), `utils/arrivals.ts` (entrata di ogni strumento), `HomeGrid.tsx` (widget in mano).
  - Regole nate da qui: un movimento nuovo ha un nome `t-…` ed entra da solo in `qa/moves.mjs` (demo) o `moves_vault` (motore); **mai animare l'opacità di un pezzo con due facce** (`preserve-3d`): il browser lo appiattisce e il retro diventa il davanti allo specchio.

- **1.0.0.73 (Claude), branch `claude-1.0.0.73`, parte dalla 1.0.0.72.** Richieste di Reison: correggere tutto quello che è rimasto aperto e ottimizzare tutta l'app alla velocità vera dello schermo che c'è; Home dieci volte migliore; NEXUS Security con lettura, pulizia, estrazione e controllo dei file; ogni strumento nettamente migliore, con tutti i casi possibili pensati prima; tutto in una versione sola. Il dettaglio è in `CHANGELOG.md`, dove sta ogni cosa in `ARENA.md` (sezione 4), le regole di sicurezza in `documentation/SECURITY_ARCHITECTURE.md` (sezione 5).
  - Pezzi nuovi, ognuno con la sua spiegazione in cima al file: `inspect/` (Security), `home.rs` + `modules/home/`, `study/`, `clip.rs`, `fit.rs`, `unpack.rs`, `live_record.rs`, `media_extras.rs`, `pdf_write.rs`, `pdf_lock.rs`, `photo.rs`, `order.rs`, `netspeed.rs`, `vitals.rs`, `programs.rs`, `online.rs`, `nearby.rs`, `transfers/parcel.rs`, `qr/`, `count/calendar.rs`, `count/clocks.rs`, `tempmail/waiting.rs`, `tempnumber/wait.rs`, `vault/codes.rs`, `vault/leaks.rs`, `copies.rs`, `power.rs`, `given.rs`, `clipboard.rs`, `play.rs`, `hotkey.rs`, `screens.rs`.
  - Regole nate da qui:
    - **mai scrivere a ogni movimento una variabile CSS ereditata su un contenitore**; si registra con `inherits: false` oppure si muove direttamente il pezzo (`utils/lean.ts`);
    - un disegno che continua chiede il passo a `utils/pace.ts` (la velocità dello schermo, mai un tetto scritto a mano);
    - **ogni pezzo ha un nome di classe suo**: due fogli con la stessa radice si rovinano a vicenda quando il secondo viene caricato (la mappa di Security e la prova di fluidità si chiamavano tutte e due `sm`). Lo controlla `qa/css_order.mjs`;
    - un lavoro lungo usa `disk::Guard`; un file che arriva da fuori passa da `given.rs`; un comando che riguarda solo il computer va in `only_here`;
    - una cosa nuova che si può fare entra in `utils/deeds.ts` con le parole italiane e inglesi;
    - `count/clocks.rs` corregge i fusi cambiati dopo l'edizione di chrono-tz: quando la libreria si aggiorna, il suo test dice quali togliere;
    - una foto passa da `openable()` (`utils/upright.ts`) prima di essere disegnata: HEIC e TIFF li apre il motore. Quello che entra nel Vault no: resterebbe un attimo aperto sul disco;
    - una riga nuova di FFmpeg si prova anche con quello di oggi, che è quello di Windows (ARENA.md, sezione 6): `-pass 2` senza `:v` faceva fallire «al massimo tot MB» solo lì;
    - l'AI check non mostra mai una percentuale: dice i segni e quante volte ha sbagliato. I numeri si rifanno con `scripts/ai/`.
  - Codice che gira solo su Windows: qui si controllano i tipi, su GitHub lo compila e lo prova il lavoro `windows`. Su un PC vero restano da vedere: tasti da un altro programma, Invia a, spegnimento, gioco a schermo intero, RAR con Windows, firewall con Nearby, Hz degli schermi.
  - Non fatto apposta: l'AI check non giudica l'aspetto di un'immagine (provato: con una compressione JPEG ne trovava meno di 5 su 100).

- **1.0.0.72 (Claude), branch `claude-1.0.0.72`, parte dalla 1.0.0.71.** Richiesta di Reison: l'aggiornamento più grande di sole correzioni, con tutte le prove possibili. Il dettaglio è in `CHANGELOG.md`.
  - Pezzi nuovi del motore: `db/repair.rs` (copia al giorno `nexus.db.safe`, riparazione all'avvio), `names.rs` (**ogni nome che arriva da fuori passa da `names::safe`**), `disk.rs` (`room_for` **prima** di scrivere qualcosa di grande). Le parole degli errori nascono in `error.rs`: per la rete `net(&e)` o `From`, mai `e.to_string()` di reqwest (mostra l'indirizzo, che può avere una password). Nelle ricerche `has_text(colonna, ?)`, mai `LIKE`.
  - Pagina: date e numeri con `LANG` (`utils/lang.ts`), mai `undefined` o `'en-GB'`; un comando che crea o cancella non parte due volte uguale (`ONCE` in `api/client.ts`); lo stato di errore o di attesa di una pagina sta **dentro** `Win`, non sotto; `display: grid` senza colonne si allarga con un testo lungo: `minmax(0, 1fr)`.
  - Prove nuove sulla demo, nel controllo di GitHub: `hard` (dati scomodi), `broken` (motore che rifiuta, lento, morto), `twice` (doppio clic), `leaks` (memoria), `explain_test` (non girava più dal passaggio a TypeScript 7).
  - `odd` (file rovinati in ogni strumento), `together` (telefono e PC aperti insieme), `css_order`, `reach` (tutto si raggiunge a 15 larghezze), `pieces` (un pezzo della pagina che non arriva). `SLOW=5` davanti a una prova rallenta il processore: così si vedono qui i difetti che GitHub trova solo ogni tanto.
  - **Aggiunto il 23 dicembre su richiesta di Reison:** crediti rifatti (regola: la telecamera dipende solo dall'orologio di `creditsFilm.ts`, mai dal numero di immagini; le parole si muovono solo con animazioni CSS di opacità e transform) e portafoglio dei documenti (i tipi e i loro campi stanno in `KIND`, `vault/docs.ts`; il giro è un angolo con una transizione, così si interrompe). Prove: `credits_life`, `credits_film`, `wallet`. `qa/stopped_clock.js` ferma il tempo di una pagina: serve per guardare un'animazione immagine per immagine.
  - Nelle prove si aspetta il fatto (`soon` in `qa/lib.mjs`), mai un tempo fisso.
  - Le impostazioni si salvano con `settings_change` (solo quello che cambia), mai tutte insieme. Una mail con i suoi colori sta su carta bianca (`SHEETS.paper` in `TempMail.tsx`).
  - Non corretto apposta: `npm audit` segnala parse5 (solo Node, non entra nel programma) e zod (legge solo la configurazione scritta da noi).

- **1.0.0.71 (Claude), branch locale `work-71`, parte dopo la consegna della 1.0.0.70.** Richiesta di Reison: ricerca profonda, poi NEXUS migliore in tutto, con misure. Il dettaglio è in `CHANGELOG.md`.
  - Regole nate da qui: niente `offsetWidth`/`getBoundingClientRect` in un `useLayoutEffect` che parte a ogni clic, si usa `ResizeObserver` (parla da solo prima dell'immagine); `pointer-events: none` si eredita, su una pagina intera costa il ricalcolo di tutto; una posizione (`transform`) e un'animazione con `transform` mai sullo stesso `<g>` (`qa/shaders.mjs` controlla); la pagina ascolta i file lasciati su `document`, solo `DropAnywhere` su `window`.
  - Il titolo di una pagina si scrive con `PageHead` o `PageTitle` (`components/PageHead.tsx`), mai a mano.
  - `index.html` ha i colori d'avvio degli 8 temi: se cambi un tema, `qa/access.mjs` dice se non sono più uguali. L'impronta di quello script è nel motore: cambiato `index.html`, il motore va ricompilato.
  - Prove nuove: `drops`, `menu`, `access` (11), e `windows.yml`: su un Windows vero compila, apre la finestra con WebView2 e prova il motore.
  - Non provato: un PC vero con scheda grafica, la barra delle applicazioni vista a occhio.

- **23 dicembre, notte, 1.0.0.70:** la corsa di `dbc4578` e stata interrotta dal limite di 85 minuti (Living Art ripetuta), nessuna prova rossa alla fine. In `files_real` pero il menu «…» si chiudeva da solo quando la riga si spostava: ora segue il suo pulsante (`ActionMenu.tsx`, prova `qa/menu.mjs`). Limite portato a 130 minuti; al primo tentativo fallito ora si legge cosa e fallito.

- **23 dicembre, 1.0.0.70:** sulla corsa di `06d1a8b` era rossa solo la prova `next` («a flag where it landed»): un file pronto prima che l'elenco lo mostrasse al lavoro non riceveva la bandierina. Corretto in `useLanded` (`components/sea.tsx`), che ora guarda anche quando il lavoro è stato avviato. Provato qui senza e con la correzione: 0 e 1.

- **1.0.0.70 (Claude): materiali nuovi e un disegno per ogni strumento al lavoro.** Reison ha dato una lista di repository (vetro, squircle, number-flow, uPlot, ECharts, Lottie, wavesurfer…). Scelta: idee prese, codice scritto qui, nessuna dipendenza nuova. ECharts e Lottie pesano troppo, uPlot è un doppione dei nostri grafici, Mica l'aveva già esclusa lui.
  - **Dentro anche NX COUNT e Private Vault › DOCUMENTS** (prompt di Reison "la vera 1.0.0.70"). Motore: `count.rs`, `count/`, `vault/documents.rs`; pagine: `modules/count/`, `modules/vault/Doc*`. Prove: `qa/count.mjs` (con `qa/mock_tmdb.mjs` al posto di TMDB) e `qa/documents.mjs` (alla fine cerca parole e immagini in chiaro in tutta la cartella dati).
  - Regole nate da qui: un documento non passa mai da `/api/upload` (scrive in chiaro su disco); l'unico orologio dei conti è `everySecond`; una data che si ripete si calcola sempre dalla prima, mai dall'ultima.
  - **Aggiunto il 22 dicembre su richiesta di Reison:** scuola e scene 3D in NX COUNT, widget nella Home (`modules/home/Widgets.tsx`), nomi corti nella sidebar, crediti nello spazio (`tool3d/cosmos.ts`), isola con tre misure, file di Security che si aprono ovunque (`application/frontend/opener/`), Cleaner che cancella per sempre ciò che è GREEN, Temp Number che sceglie leggendo i siti (`pick_number`), Temp Mail senza testo lungo, porta del vault nuova, cambio pagina con `startTransition`, buco nero senza luccichio.
  - Regole nate da qui: dopo una modifica a `opener/` va lanciato `node scripts/build-opener.mjs` e ricompilato il motore (`include_str!`); solo il motore decide cosa è sicuro da cancellare per sempre, mai la pagina; prima di un foglio di stile nuovo controllare che il nome non esista (`widgets.css` è dell'AI, `home-widgets.css` della Home); `qa/switch.mjs [quanto più lento]` misura il cambio di strumento.
  - Non provato qui: i siti dei numeri dal motore (la rete di qui li blocca; le pagine sono state lette a mano e hanno la forma attesa), il Cleaner su un Windows vero, la fluidità su una scheda grafica vera.
  - **Sera del 22 dicembre:** Home libera (`LayoutEditor` e la voce "Side" delle impostazioni non ci sono più), dettagli di mare al posto di rotelle e barre, "cosa fare dopo" sui file, Ctrl+K che capisce, indirizzo che segue la pagina, contrasto e impostazioni di accessibilità del sistema (`styles/access.css`, `qa/access.mjs`). Prove nuove: `qa/widgets.mjs`, `qa/next.mjs`, `qa/shaders.mjs`.
  - **Ultimo giro:** `components/Moment.tsx` (la scena quando un lavoro finisce, `utils/finish.ts` dice quali comandi contano; fuochi d'artificio per un conto che arriva), PC Analyzer › Live (`modules/analyzer/liveMap.ts`), film in arrivo da TMDB, chiave TMDB anche in Settings › Accounts.
  - Regola nata da qui: negli shader **mai `pow(x, 2.0)`** e mai una potenza di un numero che può andare sotto zero: su una scheda vera il punto sparisce, sulla grafica software dei test no. Il buco nero era senza disco su ogni PC vero. `qa/shaders.mjs` lo controlla a ogni compilazione.
  - Regola nata da qui: personaggi, simboli e navi di serie o film non entrano nell'app; il mare di NEXUS è un disegno suo.
  - Non provato: TMDB vero (qui non è raggiungibile), le notifiche di Windows, un PC vero. OCR dei documenti: non fatto, i dati si scrivono a mano.
  - Non hanno ancora un disegno nuovo loro: Home, Compressor (ha la pressa 3D), QR Studio, NEXUS LIVE, Temp Mail, Temp Number, Settings. Dal piano della 1.0.0.67 restano 33 scene Living Art, icone e logo, foto 3D.
  - Prove locali: robot `qa/monkey.mjs` su Glassmorphism scuro 1280 e Classic chiaro 1440 (0 difetti), NEXUS scuro 1024 e Gold chiaro 390 (solo il velo voluto della lista chat e i messaggi dell'isola sopra la barra).

- **1.0.0.69 (Claude): Media Downloader rifatto pulito, player nuovo, Living Art più leggera.** Richiesta di Reison: i blocchi 3D dietro il link non gli piacevano ("perfect clean like Apple"); "lighter" per le scene vuol dire più leggere da far girare, non più chiare.
  - Tolti: `stage3d.ts`, `PlatformShow.tsx`, `DownloadFlow.tsx`, `tool3d/cover.ts`. Nuovi: `styles/media-stage.css`, `styles/player.css`, `utils/zoom.ts`, `qa/world_cost.mjs` (quanto costa ogni mondo: da lanciare prima e dopo ogni modifica a un mondo).
  - Regole nate da qui: un mondo nuovo chiama a ogni immagine la funzione che torna da `castShadows`; un animale ha 11 strati di pelo al massimo; il cielo si disegna per ultimo; niente rumore calcolato con `sin` dentro un ciclo, si usa una texture.
  - [x] `ship` + `wait` (`03a6a5d`): **verde**, 0 cose da guardare, 639 foto.
  - Ancora da fare dal piano della 1.0.0.67: pezzi 2–5. La fluidità su una scheda grafica vera la dice Reison.

- **1.0.0.68 (Claude): caccia ai bug, sopra il pezzo 1 della 1.0.0.67.** La 1.0.0.67 non è mai uscita da sola: i pezzi 2–5 del suo piano (sotto) restano da fare in una versione dopo.
  - Prove nuove, da rifare quando si tocca il motore o una pagina: `qa/engine_fuzz.mjs` (ogni comando con dati cattivi), `qa/engine_known.mjs` (richieste giuste con una cosa sbagliata alla volta, più 171 file rotti in ogni strumento), `qa/monkey.mjs` (preme ogni pulsante della demo e cerca errori, testi tagliati, cose coperte, rifiuti che nessuno dice). Come si lanciano: prima riga di ogni file. Le prime due vogliono un motore con `NEXUS_PORT` e `NEXUS_DATA_DIR` usa e getta.
  - Regola nata da qui: nel motore mai tagliare un testo con `&s[..n]` se `n` non viene da `find` sullo stesso testo; `s.get(..n)`. Per cercare in minuscolo e tagliare l'originale: `lower_same_length` o `to_ascii_lowercase`. Un lavoro in sottofondo gira dentro `error::guarded`.

- **Versione:** 1.0.0.66 in corso, branch `arena/4f726b80-nexus` (sessione Arena), portato su `main` (1.0.0.65, `b70ce44`) con `./nexus setup` + `./nexus new 1.0.0.66`. Obiettivo: solo correzioni visive e interne, niente funzioni nuove, niente cambi di stile. Audit: 18 pagine × 4 temi chiaro/scuro × 1440/1024/390, 14 scene Living Art, mondi 3D Media Downloader. Qui niente Rust/browser (normale): foto e test arrivano da GitHub con `ship`/`wait`.
  - [x] Lettura AGENTS.md, questa pagina, ARENA.md punti 0–5, CODE_MAP 1–5.
  - [x] `./nexus setup`, `./nexus new 1.0.0.66`.
  - [x] Baseline GitHub (`acde32c`): `./nexus wait` **verde** (tipi/build, motore, suite `pages` 54 ok). Smoke: 18 pagine, 0 errori console, 0 fuori bordo a 1280. Foto in `.run/report/pictures/` (448) guardate: 18 pagine a 1440 (4 temi a campione) e 390, mondi YouTube/TikTok, scene Living Art rotanti in Home (Sun, Moon, Butterflies, Night forest…). Difetti confermati dalle foto e dal report `ui` ("5 things to look at"):
    1. **Analyzer OVER**: "10 (16 threads)" finisce sotto il toggle "All together/Core by core" (1440, tutti i temi).
    2. **ImgWorkshop a 390**: `main` 33px troppo larga; la card "Drop a picture" non impila: testo a una parola per riga sul bordo destro, bottone tagliato.
    3. **Security a 390**: `main` 26px troppo larga; stessa card "Drop a picture or a PDF" non impilata.
    4. **Temp Mail SMALL**: link "Rules of the service" e "Powered by Mail.tm" alti 18px (< 24).
    5. **`credits.css`**: `.cr-oss small` a 10,5px (< 11px, regola ARENA §5).
    Verificati e NON difetti: titolo centrale delle pagine `Win` nascosto sotto 620px di contenitore (scelta già nel CSS, `:not(:has(.tm-url))`); righe con scroll orizzontale a 390 (QR kind, LIVE pills, tab PDF) sono strisce scrollabili volute.
  - [x] Correzioni applicate (da ricontrollare con le foto del secondo `ship`):
    1. Analyzer: `.pc-view` non più con margine negativo sopra le statistiche (`analyzer.css`).
    2. ImgWorkshop/Security: contenitori radice nominati anche `fw` (`iw fw`, `sx fw`), così la `DropCard` condivisa si impila a 390 come nelle pagine File.
    3. Temp Mail: `.tm-about button` torna a `min-height: 24px` (era `0`, annullava `.md-link`).
    4. Crediti: `.cr-oss small` da 10,5px a 11px.
    5. Security › Hide: campioni colore con zona tattile 24px e disco visivo 20px (bordo trasparente + `background-clip`).
    6. Menu: `.nx-menu` con `max-height`+scroll; `ActionMenu.place` limita `top` dentro lo schermo.
    7. AI: `notify(String(err))` → messaggio vero dell'errore in `handleRunOmniTool`.
    Motore Rust: nessuna modifica (compilazione e test già verdi in baseline; nessuna segnalazione).
  - [x] Secondo `ship` + `wait` (`008ae2e`): **verde**, `ui` a **0 cose da guardare** (i 5 difetti baseline sono spariti). Foto guardate: Analyzer 1440 (toggle sotto le statistiche, corretto), ImgWorkshop e Security a 390 (card impilate, corrette).
  - [x] CHANGELOG 1.0.0.66 scritto (sezioni "Correzioni visive" / "Correzioni interne").
  - [x] Difetto trovato guardando le foto del secondo `wait`: i Crediti in tema chiaro erano quasi invisibili (sfondo chiaro, ma testo quasi bianco: la regola `.cr` di `pages.css` vinceva sul colore di `credits.css`). Corretto in `credits.css`: in `[data-theme='light'] .cr` il colore è `--text-primary` e il focus non è più bianco. Aggiunta anche la riga nel CHANGELOG.
  - [x] Terzo `ship` + `wait` (`fabe051`): **verde**, `ui` a 0 cose da guardare. Foto `over-credits-1440-nexus-light` e `over-about-1440-nexus-light` guardate: Crediti in tema chiaro di nuovo leggibili (titolo NEXUS, ruoli, schede open source).
  - [ ] Release `09ded64` (`./nexus release "1.0.0.66: correzioni visive e interne"`): al primo tentativo il job `wine-shutdown` è rimasto bloccato 60 minuti sul passo `apt-get install wine`, così è arrivato tutto il resto ma non i pacchetti. Esecuzione annullata e rilanciata da GitHub (tentativo 2, nessun cambio al codice); in attesa del verde completo (`collect` e publish compresi), poi `ship` di questa nota e `./nexus deliver`.
- **1.0.0.67, a che punto è (Claude).** Il piano ha 5 pezzi; il primo è fatto, gli altri no.
  - [x] Pezzo 1: `styles/tokens.css` e `SPRING` in `utils/motion.ts`; mondi 3D in `livingArt/worlds/` (contratto in `kit.ts`, elenco in `list.ts`: per aggiungerne uno basta un file e una riga); lupo, buco nero, orologio; finestra intera; `tool3d/` con pressa e copertina.
  - [ ] Pezzo 2: Liquid Glass, icone, logo, pagina Style.
  - [ ] Pezzo 3: gli altri 33 mondi.
  - [ ] Pezzo 4: 3D negli altri strumenti, foto 3D.
  - [ ] Pezzo 5: prove complete, prova di Reison sul suo PC, documentazione e foto, release.
  - Per guardare un mondo da solo: `npx vite --port 5199` in `application/frontend`, poi `node qa/world.mjs wolf`, `qa/tool3d.mjs`, `qa/world_steps.mjs` (scatti a 60 al secondo esatti), `qa/big67.mjs` e `qa/media_build.mjs` nell'app.
  - Non provato: la fluidità su una scheda grafica vera. Qui non c'è.
- **Versione precedente:** 1.0.0.65, branch `claude-1.0.0.65`, consegnata con `./nexus deliver`.
- **Come si fa una release:** ARENA.md punto 2, "Come si fa una release, senza sbagliare". Sempre avanti, mai rebase a mano, mai `--force`.
- **Temi:** quattro, ognuno chiaro e scuro: NEXUS, Glassmorphism, Gold, Apple Classic. Ogni pagina deve stare bene in tutti e otto.
- **Versioni degli strumenti (dalla 1.0.0.62):** React 19, Vite 8, TypeScript 7, Tailwind CSS 4, Node 24 su GitHub, Rust edizione 2024 (axum 0.8, reqwest 0.13 con rustls).
- **Pagine:** 18 (Home, NEXUS AI, PC Analyzer, Media Downloader, NEXUS Transfers, NEXUS ImgWorkshop, File Converter, Compressor, PDF Studio, NEXUS Security, Private Vault, System Cleaner, Settings, NEXUS LIVE, Temp Mail, Temp Number, QR Studio, Download Manager).
- **Living Art:** 14 scene (Jellyfish, Sun, Moon, Planets, Butterflies, Lifeforms, Aurora, Nebula, Koi pond, Humpback, Starlings, Night forest, Crystal, Stardust).

## 1.0.0.65

- [x] Correzioni di Arena (commit `544c306`): data della Home su due righe, menu dei temi sui telefoni stretti, pannelli sottili dei mondi YouTube/TikTok, versione e ripristino della demo; il test `ui` prova anche Apple Classic. Check verde su GitHub.
- [x] Il branch di Arena (`arena/0dc71192-nexus`) era vecchio: `ship` aveva copiato i commit di main, e main non poteva andare avanti. Claude ha rimesso il commit sopra main (`claude-1.0.0.65`) e ha corretto `./nexus new` e `ship`; c'è il comando nuovo `./nexus deliver`.
- [ ] Release, `wait` verde, `deliver`.

## 1.0.0.64

- [x] Stardust rifatta: galassia a spirale con bracci, stelle giovani, nubi rosa, stelle cadenti; il puntatore attira, il clic fa una supernova. Ora si sceglie come le altre scene ed è in `qa/living.mjs`. Prova `living` passata qui (Stardust e Koi: 11 ok, 0 falliti).
- [x] Orologio della Home: l'ora andava a capo e copriva il nome del PC. Ora sta fuori dal riquadro di 60 px, su una riga, con la data sotto. Foto controllate.
- [x] Documentazione: AGENTS.md, ARENA.md, README.md, ARCHITECTURE.md, BUILD_AND_INSTALL_GUIDE.md (riscritta), codemap-intro, questa pagina, CHANGELOG.
- [x] Fogli `README-FIRST-RUN` dei pacchetti nuovi in `scripts/first-run/`, usati da `release.yml` al posto di quelli copiati dalla 1.0.0.41.
- [ ] `./nexus check`, `./nexus release`, `./nexus wait` verde, `main` portato alla 1.0.0.64.

## Le versioni passate, in una riga

| Versione | Cosa |
|---|---|
| 1.0.0.63 | Tema Apple Classic; YouTube e TikTok più vivi; cinque scene nuove; orologio; menu dei temi e layer di Tailwind corretti; lucchetto della cassaforte centrato |
| 1.0.0.62 | Tutto alle ultime versioni stabili; BG Remover sulla scheda grafica; core del processore come su Mac; NEXUS Transfers |
| 1.0.0.61 | NEXUS ImgWorkshop (BG Remover, Poster Studio); NEXUS Motion; barra laterale stile Finder; anelli tipo Attività |
| 1.0.0.60 | NEXUS Security (Hide, Lock); Settings › Sidebar; crediti nuovi; tolti i modelli Omni |
| 1.0.0.59 | Animazioni in Converter, Compressor e PDF Studio |
| 1.0.0.58 | Humanizer › Human |
| 1.0.0.57 | Agent AI tolta; Le mie AI dentro NEXUS AI; primo stile Mac |
| 1.0.0.52–56 | Multibrain, Agent AI, Nexus Workflow (poi tolti nella 1.0.0.57); NEXUS AI con le tue API; Alias |

Il dettaglio di ogni versione è in `CHANGELOG.md`.

## Cose da sapere (scoperte durante il lavoro)

- **Tailwind 4 e i nostri CSS:** i nostri fogli stanno nel layer `utilities` grazie a `nexusLayer` in `vite.config.ts`. Senza, una regola come `:where(.x){position:relative}` batteva `absolute` e il menu dei temi usciva dallo schermo.
- **Nomi di classe doppi:** `.nx-ring` era usato da due componenti e spostava il lucchetto del Vault. Gli anelli della Home ora sono `.nx-aring`. Prima di un nome nuovo: `./nexus find nx-nome`.
- **Mondi 3D (`stage3d.ts`):** la rotondità di un pezzo non deve superare metà del suo spessore, se no diventa un puntino.
- **Living Art:** una scena nuova va in `laTypes.ts`, `scenes/index.ts`, `nvt/nvtPhaseGraphs.ts`, `qa/living.mjs`, `qa/scenes.mjs`. La prova vuole: nessuno scatto (peggiore < max(9, calma × 6)), mai nera (> 0,6), nessun errore. Ai clic e al puntatore la scena deve cambiare piano, non di colpo.
- **Due release sullo stesso numero** si pestano i piedi nel passo `collect` (conflitto sugli installer). Prima di un altro `[release]`: `git pull --rebase` del commit `[skip ci]` degli installer.
- **I tre pallini di Apple Classic** funzionano solo nella finestra vera di Windows (`window_act`); nel browser non si vedono. Qui sono provati con Wine e con la build di Windows su GitHub, non su un PC vero.

- CI verde 0af72071, release 1.0.0.80 in corso.
