NEXUS 1.0.0.51 — PROMPT PER ARENA AI (AGENT MODE, COLLEGATO A GITHUB)
Repository: puthenpurayilreison-design/NEXUS (pubblico) · Punto di partenza: main = 1.0.0.50

Indice
  1. Riassunto
  2. Come lavori
  2b. Metodo per ogni parte
  3. Avvio
  4. Come muoverti nel repository
  4b. Server finti e foto delle pagine nuove
  5. Problemi già visti e come risolverli
  6. Regole fisse
  7. Lo stile: Apple preciso + tocco Reison Vision
  8. Parte A — TempAlias
  9. Parte B — NEXUS Transfers
 10. Parte C — NEXUS Omnibrain AI a livello esperto senior
 11. Parte D — Widget delle risposte di NEXUS AI
 12. Parte E — Stile Apple su tutta l'app
 13. Parte F — Crediti
 14. Parte G — Humanizer
 15. Parte H — Media Downloader: SponsorBlock e gallery-dl
 16. Parte I — Compressor: foto più leggere
 17. Parte J — PDF Studio: testo dalle scansioni (OCR)
 18. Parte K — Test e documentazione
 19. Parte L — Rilascio
 20. Parte M — Rapporto finale


=====================================================================
1. RIASSUNTO
=====================================================================

Parti da main (1.0.0.50) e crea la 1.0.0.51 con:

A. TempAlias. La pagina Temp Mail si chiama TempAlias e ha due sezioni: "Temp Mail" (identica a oggi) e "Alias" (email alias permanenti con addy.io).
B. NEXUS Transfers. Modulo nuovo: manda un file con un link che scade. Fino a 1 GB con Litterbox (senza account), oltre 1 GB e almeno fino a 3 GB con Pixeldrain (chiave dell'utente). Chi apre il link vede una pagina facilissima, adatta anche a chi non sa usare la tecnologia.
C. NEXUS Omnibrain AI a livello esperto senior in tutti i campi scientifici e tecnici: strumenti di calcolo esatti, dati di riferimento, un revisore che ricontrolla, un esame di almeno 200 domande.
D. Widget nuovi e più belli nelle risposte di NEXUS AI.
E. Tutta l'app in stile Apple preciso e senza errori, con il tocco Reison Vision.
F. Crediti: animazioni professionali, loghi coerenti, ruoli nuovi.
G. Humanizer: in NEXUS AI un pulsante che riscrive un testo togliendo i segni tipici della scrittura AI (dalla skill open source blader/humanizer, licenza MIT), in inglese e in italiano.
H. Media Downloader: SponsorBlock (toglie sponsor e intro dai video YouTube) e gallery-dl (scarica tutte le foto dei post e degli album pubblici).
I. Compressor: foto molto più leggere a parità di qualità (oxipng per PNG, mozjpeg per JPEG).
J. PDF Studio: testo cercabile e copiabile da PDF scansionati e foto di pagine (OCR, italiano e inglese).
K-L-M. Test e documentazione, rilascio con l'exe, rapporto finale.

NON fare: webcam o telecamere di nessun tipo, moduli diversi da questi, cambi a cose non richieste.


=====================================================================
2. COME LAVORI
=====================================================================

Per chi lavori: il proprietario di NEXUS. Usa l'app su Windows (RTX 5050, 8 GB) e su iPhone. Non segue il lavoro mentre lo fai: vuole l'app finita, provata e pubblicata, poi un rapporto corto.

Dove lavori: Arena Agent Mode, collegato al repository GitHub. Il modello che ti fa girare può cambiare da una sessione all'altra e una sessione può finire in qualsiasi momento. Per questo lo stato del lavoro vive nel repository, non nella tua memoria: quello che non è committato e pushato è perso.

Autonomia
- Non fare domande, non chiedere conferme o approvazioni, non mandare aggiornamenti. Il rapporto della parte M è il messaggio finale.
- Unica eccezione: se una sessione sta per finire (lavoro molto lungo, contesto quasi pieno) fai push e chiudi con UNA riga: "Fatto fino a <punto>. Scrivi «continua» per andare avanti." Alla sessione dopo riprendi da solo (punto 3).
- Quando qualcosa non è chiaro, scegli la soluzione più ragionevole e coerente con questo prompt e con ARENA.md, e scrivila nel rapporto.
- Usa il tuo giudizio: se una richiesta non torna con il codice vero (un nome diverso, un file che non c'è, un servizio che ha cambiato API), verifica sul codice o sulla documentazione ufficiale, scegli la soluzione corretta e scrivi la differenza nel rapporto. Non sostituire un risultato con uno più piccolo (per esempio niente "Transfers solo fino a 1 GB" se Pixeldrain funziona).
- Se un controllo fallisce, cambia approccio restando dentro questo prompt e continua.
- Se un ostacolo blocca solo un punto: finisci tutto il resto. Quel punto lascialo spento in modo pulito (niente pulsanti rotti, niente errori a schermo) e spiega nel rapporto cosa manca, perché, cosa hai provato e l'errore esatto. Su questo, questo prompt vale più della regola "due tentativi poi fermati" di AGENTS.md: non ti fermi.

Qualità
- No bug, no errori. Ogni funzione nuova ha test veri.
- Non dire "fatto" o "funziona" per niente che non hai provato: nel rapporto separa "provato" da "non provato".

Memoria del lavoro (nel repository, committata)
- .arena/PROMPT-1.0.0.51.md: questo prompt, copiato parola per parola nella prima sessione. Nelle sessioni dopo rileggi da lì le sezioni che ti servono.
- .arena/PROGRESS.md: la lista di controllo di TUTTE le parti (A-J, K, L, M), ognuna divisa nei passi del metodo 2b, con [ ] e [x]. Sotto: decisioni prese, scoperte, problemi aperti con l'errore esatto. Aggiornalo a ogni passo.
- Niente segreti in .arena/: il repository è pubblico.

Salvataggi
- Dopo OGNI passo del metodo (motore, comando, pagina, test), non solo a fine parte: ./nexus check, commit, ./nexus ship "messaggio". Commit piccoli: una sessione interrotta perde al massimo un passo.
- A fine parte: ./nexus wait fino al verde.
- Branch: la sessione parte già sul branch che Arena le assegna (per esempio arena/787370c4-nexus). Lavori SOLO lì: non creare, non cambiare e non rinominare branch (niente git switch, git checkout -b, git branch). ./nexus ship pusha il branch corrente e GitHub lo controlla come gli altri.
- Il lavoro delle sessioni precedenti sta nel branch più recente che contiene .arena/PROGRESS.md: all'inizio lo unisci nel tuo (punto 3).
- Pull request: una sola aperta per la 1.0.0.51, in bozza (draft), titolo "NEXUS 1.0.0.51", dal branch della sessione verso main. Se l'ambiente non ti permette di aprirla, non insistere: la apre il proprietario con il pulsante "Create PR". Se ne esiste una da un branch precedente, chiudila con il commento "Sostituita da #N" (senza cancellare il branch). Non unirla mai: la unisce il proprietario.

Ordine di importanza (se il lavoro non entra tutto): A, B, G, E, F, H, C, I, J, D.

Quando una parte è "fatta" (tutti i punti veri):
- ./nexus check dice "Everything fine";
- i test nuovi di quella parte esistono e passano su GitHub (./nexus wait verde);
- .arena/PROGRESS.md la segna [x] con il numero del commit;
- tutte le suite che c'erano prima restano verdi;
- le foto in .run/report/ mostrano la pagina giusta in chiaro, scuro e Gold, a 1440×900 e 390×844, senza testi tagliati o elementi fuori posto;
- nessun errore nella console del browser durante i test.


=====================================================================
2b. METODO PER OGNI PARTE
=====================================================================

Per ogni parte segui sempre questi passi, in quest'ordine. Così il lavoro resta piccolo, verificabile e non si perde.

1. Piano: in .arena/PROGRESS.md scrivi in 5-10 righe i file che tocchi, i comandi nuovi del motore, i data-testid nuovi e i test che dimostreranno che funziona.
2. Motore prima: il codice Rust con i suoi test (server finti dove serve). Ogni funzione pubblica ha un test.
3. Comando: la voce in dispatch (lib.rs), con argomenti validati e errori leggibili.
4. Pagina: la parte React con i pezzi pronti del punto 7, tutti gli stati (caricamento, vuoto, errore, successo), chiaro, scuro, Gold, telefono.
5. Test nel browser e foto (punto 4b).
6. Rilettura da revisore senior prima di ogni ship, sul tuo diff (git diff): nomi chiari; nessun console.log dimenticato; nessun segreto; nessun numero inventato; nessuna animazione infinita; nessun testo tagliato; testid stabili; CHANGELOG aggiornato.
7. ./nexus check, commit, ./nexus ship, ./nexus wait. Correggi finché è verde, poi spunta la parte in .arena/PROGRESS.md.

Grandezza delle parti (per dividerle bene fra le sessioni):
  piccole: G Humanizer, H SponsorBlock e gallery-dl, I Compressor, F crediti
  medie: A TempAlias, J OCR, D widget
  grandi: B Transfers, C AI esperta, E stile su tutta l'app
Una parte grande occupa più sessioni: ogni passo del metodo è un punto a sé in PROGRESS.md. Se una parte resta bloccata a lungo, chiudila nello stato migliore e pulito che hai, scrivi cosa manca in PROGRESS.md e passa alla successiva. Torna indietro solo alla fine.

Cosa NON serve fare (resta nei confini):
- TempAlias: niente invio o risposta di email dagli alias, niente domini personalizzati, niente creazione dell'account addy dentro NEXUS.
- Transfers: niente cifratura dei file (VLC deve poterli leggere), niente cartelle o liste su Pixeldrain, niente altri servizi oltre Litterbox e Pixeldrain, niente server propri.
- AI: niente modelli nuovi scaricati, niente cambio del modello dell'utente, niente accesso a internet per rispondere.
- Humanizer: non deve "ingannare i rilevatori di AI" né promettere di farlo: migliora la scrittura e basta.
- gallery-dl: solo contenuti pubblici. Niente login, cookie o password per entrare in profili privati.
- OCR: niente servizi online, tutto sul computer.
- Niente webcam, niente moduli in più, niente rifacimenti di parti che funzionano e non sono chieste.

=====================================================================
3. AVVIO
=====================================================================

Prima di tutto: git branch --show-current (è il branch della sessione: resti lì), git fetch origin, poi cerca il lavoro già fatto: il branch remoto più recente che contiene .arena/PROGRESS.md.
  for b in $(git for-each-ref --sort=-committerdate --format='%(refname:short)' refs/remotes/origin); do git cat-file -e "$b:.arena/PROGRESS.md" 2>/dev/null && { echo "$b"; break; }; done

Se NON c'è (prima sessione):
  Controllo: application/frontend/package.json deve avere "version": "1.0.50" e CHANGELOG.md deve iniziare con "## 1.0.0.50". Se no, sei sulla copia sbagliata: riparti da origin/main.
  ./nexus setup
  ./nexus new 1.0.0.51      (il branch della sessione parte da main, quindi resta quello: lo dice "Working on <branch>")
  Crea .arena/PROMPT-1.0.0.51.md (questo prompt intero) e .arena/PROGRESS.md (la lista di controllo), committa, ./nexus ship "Start 1.0.0.51", apri la pull request in bozza.

Se c'è (sessione successiva, anche se l'utente scrive solo «continua»):
  git merge <quel branch>         (porta tutto il lavoro fatto; se ci sono conflitti tieni la versione più avanti e ricontrolla)
  ./nexus setup
  Scrivi in .arena/PROGRESS.md il nome del branch di questa sessione, poi riprendi dal primo punto non spuntato. NON ripartire da main, NON rifare ./nexus new, NON ricominciare parti già spuntate.

Nella prima sessione leggi, in quest'ordine (nelle successive solo quello che serve al punto in corso):
  1. AGENTS.md
  2. documentation/CODE_MAP.md, punti 1-5 (come parlano pagina e motore, il percorso di ogni azione, le regole). I punti 6-7 elencano TUTTI i file e TUTTI i comandi del motore: usali per trovare le cose.
  3. ARENA.md: fino al punto 3, il punto 4 come indice, il punto 5 (aspetto, pezzi pronti, telefono), il punto 9 (errori già visti).
  4. CHANGELOG.md: solo 1.0.0.48, 1.0.0.49, 1.0.0.50.
Non leggere: archive/, installers/, application/frontend/web-bundle/, node_modules/, target/.

Il ciclo di lavoro: modifica → ./nexus check → commit → ./nexus ship "messaggio" → ./nexus wait.


=====================================================================
4. COME MUOVERTI NEL REPOSITORY
=====================================================================

Rami e tag
- main: la versione ufficiale (1.0.0.50). Da qui parti. Non ci scrivi mai.
- claude-1.0.0.42 … claude-1.0.0.50: versioni passate (claude-1.0.0.50 = main). Storia: non modificarli, non cancellarli.
- arena/<id>-nexus: il branch della sessione, assegnato da Arena: l'unico su cui scrivi. arena-1.0.0.51 e gli arena/… delle sessioni prima della tua con .arena/PROGRESS.md contengono lavoro della 1.0.0.51: si uniscono, non si cancellano.
- arena-1.0.0.41, arena-prova, arena/…: sessioni vecchie di Arena. Ignorali, non partire da lì, non cancellarli.
- ci-reports: risultati dei controlli di GitHub. Lo legge ./nexus wait: non toccarlo.
- Tag v1.0.0.45 … v1.0.0.50: le versioni pubblicate, con l'exe nella pagina Releases. Il tag v1.0.0.51 lo crea ./nexus release.
- installers/ (e installers/old/): li scrive solo GitHub.

Trovare le cose in pochi minuti
- Struttura e file: documentation/CODE_MAP.md (rifatto dal codice a ogni ./nexus check).
- "Per cambiare X apri Y": ARENA.md punto 4, oppure ./nexus find <parola> (cerca in guida, mappa e codice insieme).
- Un nome nel codice: git grep -n "<nome>" -- application/ qa/ scripts/
- Un comando del motore: CODE_MAP.md punto 7; nel motore cerca "\"nome_comando\" =>" in nexus-core/src/lib.rs.
- Cosa è cambiato e perché: CHANGELOG.md, git log --oneline -30, git show <commit>.
- Fra due versioni: git diff v1.0.0.49 v1.0.0.50 --stat, poi git diff v1.0.0.49 v1.0.0.50 -- <file>.
- Com'è andato il controllo su GitHub: ./nexus wait (risultato, errori, foto in .run/report/). Le pagine Actions da qui non si aprono e non servono.

File che toccherai più spesso
- Menu e pagine: application/frontend/src/App.tsx (NAV_ITEMS, i gruppi, le route).
- Comandi del motore: application/backend/nexus-core/src/lib.rs (dispatch).
- Programmi esterni scaricati e verificati (yt-dlp, Deno, FFmpeg): nexus-core/src/media_engine.rs (enum Component, source_for, hash_from_sums). Argomenti di yt-dlp: media_runner.rs.
- Foto: nexus-core/src/pictures.rs (write_jpeg, write_png); Compressor: compressor.rs; PDF Studio: pdf_studio.rs e modules/PdfStudio.tsx + modules/pdf/.
- NEXUS AI: nexus-core/src/ai.rs + omnibrain_*.rs; pagina modules/AiAssistant.tsx; risposte components/AiMarkdown.tsx.
- Licenze dei programmi di altri: documentation/THIRD_PARTY_NOTICES.md.
- Chiavi segrete: application/backend/nexus-core/src/tempmail/keyring.rs (CredentialVault).
- Impostazioni: nexus-core/src/settings.rs + frontend/src/types/nexus.ts + modules/SettingsCenter.tsx.
- Database: nexus-core/src/db.rs.
- Test nel browser: qa/*.mjs, elenco in scripts/ci/browser_e2e.sh e nello script nexus.

Commit: in inglese, brevi e chiari ("TempAlias: alias section with addy.io"), uno per parte. Prima di ognuno: git status e git diff --stat.


=====================================================================
4b. SERVER FINTI E FOTO DELLE PAGINE NUOVE
=====================================================================

Server finti (per TempAlias e Transfers)
- Crea qa/mock_services.mjs: un solo server Node locale che imita addy.io (account, elenco, creazione, attiva/spegni, cancellazione, chiave sbagliata, limite raggiunto), Litterbox (caricamento che restituisce un link), Pixeldrain (caricamento, informazioni, cancellazione, chiave sbagliata) e risponde alla prova "pagina di condivisione online". Deve leggere davvero il corpo del caricamento (così l'avanzamento è vero) e avere un modo per rallentare (per provare Annulla) e per simulare "servizio giù".
- Il programma nei test viene avviato da scripts/ci/browser_e2e.sh (funzione really_start → qa/start.sh), che gli passa le variabili d'ambiente. Quindi: in browser_e2e.sh avvia qa/mock_services.mjs PRIMA del primo really_start (come processo in background, fermato alla fine) ed esporta NEXUS_ADDY_URL, NEXUS_LITTERBOX_URL, NEXUS_PIXELDRAIN_URL che puntano a lui. Così ogni suite trova il programma già collegato ai servizi finti.
- Nel motore queste variabili valgono solo se impostate; senza, si usano gli indirizzi veri.

Foto delle pagine nuove (le vedi con ./nexus wait)
- qa/look.mjs fotografa le pagine con dati finti: le risposte finte stanno in qa/demo_data.mjs (oggetto full, una voce per comando del motore). Aggiungi lì risposte credibili per alias_status, alias_list, transfers_status, transfers_list (alias attivi e spenti; trasferimenti pronti, in corso e scaduti), e in look.mjs, dentro act, le azioni che portano nella sezione Alias e mostrano un trasferimento finito.
- scripts/ci/official_shots.mjs fa le foto ufficiali della versione (oggi almeno 21, controllate nel workflow release.yml con "test COUNT -ge 21"). Aggiungi le foto "tempalias-alias" e "transfers" con lo stesso schema delle altre. Il numero minimo resta valido perché le foto aumentano.
- Nessun dato vero nelle foto: indirizzi alias e nomi file inventati (es. "shop.k7x2@anonaddy.me", "Vacanze 2026.mp4").

=====================================================================
5. PROBLEMI GIÀ VISTI E COME RISOLVERLI
=====================================================================

Sessione finita a metà, lavoro perso
→ Commit e ./nexus ship dopo ogni passo, PROGRESS.md sempre aggiornato. All'inizio di ogni sessione: git fetch e git status, per vedere cosa c'è davvero.

Dimenticare le regole dopo tante ore (contesto pieno)
→ Prima di ogni parte rileggi da .arena/PROMPT-1.0.0.51.md la sua sezione e le sezioni 6 e 7.

Comandi lunghi che vanno in timeout nello strumento della shell
→ ./nexus wait e i test lunghi lanciali e ricontrollali a intervalli: non aspettare in un solo comando oltre il limite. Non lasciare processi accesi a fine sessione (./nexus stop).

Nella macchina mancano Node, Rust o il browser
→ Non installarli a forza. Scrivi il codice con attenzione e fai compilare e provare GitHub con ./nexus ship e ./nexus wait.

"La sessione indica un altro branch" (vincolo di Arena)
→ Succede se crei o cambi branch: non farlo mai. Il lavoro di altri branch si porta con git merge dentro il branch della sessione, che resta sempre quello.

Più pull request aperte per la 1.0.0.51
→ Ne resta aperta una sola, quella del branch della sessione; le altre si chiudono con "Sostituita da #N".

Copia vecchia del progetto (Arena è già partita dalla 1.0.0.45 con main più avanti)
→ git fetch origin, parti da origin/main, fai il controllo della versione del punto 3.

Push rifiutato ("non fast-forward", "fetch first")
→ git pull --rebase origin <tuo-branch>, risolvi i conflitti, ./nexus check, di nuovo ./nexus ship. MAI --force. Se è un problema di credenziali o permessi: non insistere, scrivi il messaggio esatto nel rapporto e continua facendo commit in locale.

Ore perse a cercare o installare Rust, Wine, NSIS, Chrome, Tesseract
→ Non servono e non si installano. Scaricare @sparticuz/chromium è VIETATO. GitHub compila, prova, fotografa e crea l'exe.

Compiti semplici che durano ore
→ Non esplorare a caso e non leggere file enormi interi: CODE_MAP.md e ./nexus find ti dicono dove. Cerca, poi leggi solo la parte che serve.

npm install o ./nexus setup falliscono per la rete
→ Riprova una volta. Poi non cambiare dipendenze per aggirarlo: scrivi il codice e fai compilare GitHub con ./nexus ship. Librerie nuove solo se indispensabili, con package-lock.json aggiornato da npm.

TypeScript rosso
→ ./nexus check prima di OGNI ship. Correggi la causa: mai // @ts-ignore, mai any per far tacere un errore.

./nexus wait dice "Not finished yet"
→ Normale: il controllo dura fino a 55 minuti se cambi molte pagine. Intanto lavora alla parte successiva, poi richiamalo.

GitHub rosso su un test che non hai toccato
→ Leggi .run/report/browser-e2e.txt e suite-<nome>.log. Se il test guardava troppo presto, fallo aspettare lo stato. Se è un bug vero, correggi l'app. Mai cancellare un test o abbassare un controllo.

Il computer di GitHub è LENTO (a volte 3 fotogrammi al secondo)
→ Nei test mai attese fisse corte (80 ms, 500 ms) per controllare un risultato: aspetta lo stato con un ciclo (fino a 2-5 s) o con waitFor. Due test della 1.0.0.50 sono caduti solo per questo.

Un commento // a metà di una riga di test
→ Cancella tutto quello che viene dopo, e il test non controlla più niente. Commenti solo su una riga a parte.

Un test nuovo che il runner non legge
→ Ogni test deve stampare alla fine "N ok, M failed".

Test che chiamano servizi veri (addy.io, Litterbox, Pixeldrain, SponsorBlock, Instagram e gli altri siti)
→ Vietato: GitHub può non raggiungerli e il risultato deve essere sempre uguale. Usa qa/mock_services.mjs e le variabili del punto 4b; per yt-dlp e gallery-dl controlla gli argomenti costruiti dal motore con test, senza scaricare da internet.

./nexus release rifiuta il CHANGELOG
→ C'è una riga "- " vuota sotto 1.0.0.51: scrivi le novità e rilancia.

Un test si ferma subito (porta occupata, Vault senza chiave di recupero)
→ ./nexus stop e riprova. Non lasciare ./nexus demo acceso durante i test.

web-bundle, CODE_MAP, Cargo.lock
→ web-bundle/ non si modifica a mano (lo rifà ./nexus check). CODE_MAP.md lo rifà ./nexus check: committalo con il codice. In Cargo.lock cambiano solo i pacchetti nexus-*.

File sbagliati nel commit
→ Mai .run/, chiavi, file temporanei, foto dell'utente, file oltre 20 MB. Gli installer li crea GitHub.

Richieste di cybersecurity rifiutate o rese vaghe
→ Qui è tutto SOLO difensivo e didattico: calcolatori, decodifiche, controlli della propria password, spiegazioni. Niente exploit, malware, attacchi a sistemi altrui. Scrivilo così anche nei commenti e nelle istruzioni all'AI di NEXUS.


=====================================================================
6. REGOLE FISSE
=====================================================================

- MAI push su main, MAI --force. Il proprietario unisce dopo il rapporto.
- Repository PUBBLICO: nessun segreto, nessuna chiave API, nessun dato personale, nessun indirizzo vero, nessun link IPTV vero, nessuna foto dell'utente. Le chiavi le inserisce l'utente nell'app.
- Non toccare né estendere gli adattatori TamilMV/4KHDHub. Niente DRM, paywall, contenuti privati.
- Mai numeri inventati: percentuali, velocità, tempi, scadenze e dimensioni sono quelli misurati o restituiti dal servizio. Se un dato non c'è, non si mostra.
- Movimento solo con transform e opacity, e solo secondo l'impostazione di NEXUS (isMotionDisabled() in TypeScript, html[data-user-motion-off='true'] in CSS). Niente animazioni infinite a riposo (lo controlla il test quiet). Niente backdrop-filter sulle schede.
- Tema Gold: zero sfocatura, superfici opache. Effetti vetro solo con [data-nexus-theme='glassmorphism'].
- File cancellati: sempre nel Cestino.
- I comandi phone_* restano rifiutati se arrivano da un telefono (nexus-host/src/main.rs, handle_rpc).
- GlassModal resta come è: non si chiude per sbaglio se contiene testo scritto.
- Testi dell'app in inglese, corti, senza maiuscole a caso. Eccezione: la pagina di chi riceve un Transfer (parte B). Il rapporto in italiano.
- Ogni programma o file preso da un progetto open source: licenza compatibile, avviso in documentation/THIRD_PARTY_NOTICES.md, e mai modificato di nascosto. Programmi esterni (.exe) scaricati solo dalla pagina ufficiale delle release, con SHA-256 controllato, come fa già media_engine.rs.
- Ciò che vale solo per il telefono va in styles/phone.css, sotto html.nexus-touch e max-width 1023px.
- Non cambiare i data-testid esistenti.


=====================================================================
7. LO STILE: APPLE PRECISO + TOCCO REISON VISION
=====================================================================

Base: lo stile Apple già presente dalla 1.0.0.48 (pulito, molto spazio, gerarchia chiara, tipografia di sistema, angoli continui, ombre morbide, molle vere).

Tocco Reison Vision: la firma visiva di NEXUS, già nel codice. Il gradiente blu → viola → magenta della sfera di NEXUS AI (public/ai/sphere.webp), il blu dei pulsanti principali (#196FE6 → #0A5BD3), la luce morbida sui momenti importanti, la Dynamic Island. Con parsimonia: UNA luce per pagina, sull'elemento principale. In Gold solo il colore, nessun bagliore.

Precisione (ogni pagina che tocchi):
- Griglia di 4/8 px: colonne allineate, spazi uguali fra elementi uguali, niente spostamenti di 1-3 px.
- Angoli: 8-10 px pulsanti e campi, 14-16 px schede, 20-24 px finestre. Dentro una scheda, angoli più piccoli della scheda.
- Testo: scala 12 · 13 · 15 · 17 · 22 · 28 · 34 px, interlinea comoda, mai sotto 11 px, mai tagliato dove c'è spazio, contrasto almeno 4.5:1 (3:1 per i testi grandi) in chiaro, scuro e Gold.
- Telefono: ogni cosa premibile almeno 44×44 px.
- Tastiera: tutto raggiungibile con Tab, con un anello di focus pulito.
- Niente salti: spazio riservato per dati e immagini, scheletri di caricamento con le misure giuste.
- Stati disegnati per ogni lista e pannello nuovo: caricamento, vuoto, errore, successo (frase chiara + un'azione).
- Movimento: entrate di 200-350 ms con molle morbide, uscite più rapide, una sola animazione d'attenzione per pagina. Prima di scriverla descrivi come deve muoversi; poi controlla le foto di ./nexus wait in due momenti diversi.
- Zero errori: niente errori o avvisi React in console, niente promesse rifiutate non gestite, niente 404.
- Chiaro, scuro e Gold curati allo stesso modo.

Pezzi pronti (ARENA.md punto 5). Non inventare stili nuovi:
- Win (components/Win.tsx) e .nx-win (styles/shell.css): pagina con barra e colonne.
- .nx-tile con data-tool="nome": icona colorata nel menu (colori in shell.css).
- GlassButton; nella barra di una pagina .nx-win-do.
- SegmentedGlassBar: scelta fra poche voci. ActionMenu: i tre puntini.
- GlassModal e ConfirmDialog: finestre sopra la pagina.
- island.alert({ kind, title, text }) da island/index.ts: messaggi. Un tipo nuovo è una riga in island/kinds.ts. I lavori lunghi arrivano da soli all'isola da island/sources.ts.
- Colori solo dalle variabili CSS dei temi (theme/themeRegistry.ts).


=====================================================================
8. PARTE A — TEMPALIAS
=====================================================================

Cosa vede l'utente
La pagina "Temp Mail" si chiama "TempAlias". In alto nella barra della finestra un SegmentedGlassBar con due sezioni:
  1. "Temp Mail": tutto quello che c'è oggi, identico nel funzionamento. Non rompere niente.
  2. "Alias": email alias permanenti che inoltrano alla email vera dell'utente, tramite addy.io.

Menu e nomi
- Stesso posto di oggi: gruppo 'Altro', stessa posizione. Cambia solo il nome.
- L'id interno resta 'tempmail' (route, test e link continuano a funzionare). In NAV_ITEMS: label 'TempAlias', subtitle 'Throwaway and alias addresses'. Aggiungi gli indirizzi 'tempalias' e 'temp-alias' vicino a clean === 'tempmail'.
- Titolo nella barra: "TempAlias". Ricorda l'ultima sezione aperta (localStorage in try/catch).
- I data-testid di Temp Mail restano uguali; i nuovi iniziano con "alias-".

Motore: application/backend/nexus-core/src/alias.rs (prima riga //! che dice cos'è)
- addy.io API v1, base https://app.addy.io/api/v1 (sostituibile con NEXUS_ADDY_URL nei test). Verifica gli endpoint sulla documentazione ufficiale (https://app.addy.io/docs) e scrivili in un commento in testa al file. Intestazioni: Authorization: Bearer <chiave>, Accept: application/json, Content-Type: application/json, X-Requested-With: XMLHttpRequest.
- Chiave dell'utente SOLO in CredentialVault (tempmail/keyring.rs: put_secret, get_secret, delete_secret, has_secret), nome "addy_api_key". Mai nel database in chiaro, mai nei log (logging.rs toglie i segreti: aggiungi "addy" e "pixeldrain" se serve), mai alla pagina.
- La pagina riceve solo: { connected, account: { username, plan, bandwidth_used, bandwidth_limit, shared_alias_count, shared_alias_limit } }, con i valori dati da addy.io.
- Comandi in dispatch:
    alias_connect { key }                         prova la chiave leggendo l'account; la salva solo se valida
    alias_disconnect                              cancella la chiave
    alias_status                                  connesso o no, e dati dell'account
    alias_list { page? }                          indirizzo, descrizione, attivo, inoltrate, bloccate, data
    alias_create { description?, domain?, format? }
    alias_set_active { id, active }
    alias_delete { id }
- Errori chiari: chiave sbagliata, limite del piano raggiunto (con i numeri dell'API, non scritti a mano: il piano gratis oggi ha 10 alias attivi sui domini condivisi e 10 MB di posta al mese), servizio irraggiungibile, troppe richieste. Timeout 20 s. Nessun nuovo tentativo automatico sulle creazioni (niente doppioni).
- Test con server finto: connessione, chiave sbagliata, elenco, creazione, attiva/spegni, cancellazione, limite, servizio giù. La chiave non deve mai comparire in risposte o log.

Pagina
- Non connesso: schermata pulita con due righe ("Permanent addresses that forward to your real email. One per site, switch any off in one tap."), campo per la chiave (password, con mostra/nascondi), "Connect", e "Get a free key at addy.io" che apre il sito nel browser esterno.
- Connesso: riga dell'account con due misuratori veri (alias usati / limite, posta del mese / limite). Sotto, lista Apple degli alias: indirizzo grande, descrizione sotto, interruttore, numero di email inoltrate. ActionMenu: Copy, Edit description (se l'API lo permette), Delete (con ConfirmDialog: un alias cancellato non torna). "New alias" apre una GlassModal: descrizione (es. "Amazon"), dominio e formato se il piano li offre.
- Copia: vera, confermata con island.alert; se fallisce lo dice.
- Movimento: un alias nuovo entra dall'alto con una molla, uno spento diventa grigio con una transizione morbida, uno cancellato scorre via.
- Settings: nuova sezione "Accounts" con lo stato di addy.io (Connect / Disconnect). La stessa sezione ospita anche Pixeldrain (parte B).


=====================================================================
9. PARTE B — NEXUS TRANSFERS
=====================================================================

Cosa fa
Manda un file (prima di tutto quelli scaricati da NEXUS) con un link che scade. Chi apre il link non usa NEXUS: vede una pagina semplicissima che riconosce il dispositivo. Sull'iPhone può salvarlo nel telefono o in VLC, dove resta salvato. Su Mac, Windows, Android e in ogni browser (Safari, Chrome, Brave, Firefox, Edge, Opera…) può scaricarlo o vederlo.

Menu
- id 'transfers', label "NEXUS Transfers", subtitle "Send a file with a link that expires".
- Gruppo 'Media & Transfers', subito dopo Media Downloader. Sul telefono sotto "More".
- Icona lucide adatta (Send), piastrella nuova .nx-tile[data-tool='transfers'] in shell.css, voce nella ricerca Ctrl+K.

Servizi (scelti da soli in base alla grandezza; l'utente può forzare)
1. Litterbox, fino a 1 GB, senza account, scadenza 1h · 12h · 24h · 72h (predefinita 24h).
   Caricamento: POST multipart a https://litterbox.catbox.moe/resources/internals/api.php con reqtype=fileupload, time=<scadenza>, fileToUpload=<file>; risposta: il link diretto, in testo.
   Verifica su https://litterbox.catbox.moe/tools.php e nelle FAQ (anche i tipi di file vietati) e scrivilo in un commento. Se un tipo è vietato, dillo prima di caricare.
2. Pixeldrain, oltre 1 GB e almeno fino a 3 GB (anche di più se l'account lo permette). Serve la chiave dell'account gratis dell'utente (https://pixeldrain.com/user/api_keys).
   Caricamento sull'API file con Basic auth (utente vuoto, password = chiave). Link diretto https://pixeldrain.com/api/file/<id> (?download per forzare lo scaricamento). Cancellazione: DELETE sullo stesso indirizzo.
   Verifica gli endpoint su https://pixeldrain.com/api e scrivili in un commento. La scadenza la decide Pixeldrain: mostra quello che dice l'API, mai date inventate.
- File sopra 1 GB senza chiave Pixeldrain: messaggio chiaro con il pulsante "Add Pixeldrain key". Non si carica niente.
- Chiave Pixeldrain in CredentialVault, nome "pixeldrain_api_key", stesse regole di addy. In Settings › Accounts.
- Nei test, basi sostituibili con NEXUS_LITTERBOX_URL e NEXUS_PIXELDRAIN_URL (server finti del punto 4b).

Motore: application/backend/nexus-core/src/transfers.rs (prima riga //!)
- Caricamento in streaming dal disco (mai 3 GB in memoria), avanzamento vero (byte inviati / totale), velocità misurata, Annulla che chiude davvero la connessione.
- Il lavoro passa dal sistema delle attività già esistente, così arriva da solo alla Dynamic Island (state/activity.ts → island/sources.ts). Nuovo tipo "transfer" in island/kinds.ts.
- Prima di caricare: il file esiste, grandezza, limite del servizio, tipo ammesso. Calcola lo SHA-256 (c'è già codice per le impronte).
- Tabella "transfers" in db.rs: id, nome, grandezza, sha256, servizio, link diretto, link da condividere, scadenza (se nota), creato, stato (uploading, ready, expired, deleted, failed), errore. Al riavvio un caricamento interrotto diventa "failed" con "Interrupted".
- Comandi in dispatch:
    transfers_send { path, service?: 'auto'|'litterbox'|'pixeldrain', expiry? }
    transfers_cancel { id }
    transfers_list
    transfers_delete { id }      Pixeldrain: cancella davvero dal servizio. Litterbox non lo permette: toglie dalla lista e lo dice, "It stays online until it expires".
    transfers_set_key { key } · transfers_forget_key · transfers_status (chiave sì/no, limiti)
- Il QR lo fa il motore con QrStudioManager::render_qr_png_and_svg (come phone.rs), senza salvarlo nello storico del QR Studio.
- Impostazione nuova transfers_share_base (settings.rs + types/nexus.ts), predefinita https://puthenpurayilreison-design.github.io/NEXUS/ (NEXUS in maiuscolo).
- Controllo della pagina online: una volta all'avvio di Transfers e poi ogni 6 ore, il motore prova a leggere l'indirizzo base. Se la pagina non risponde (Pages non ancora attivo), "Copy link" copia il link diretto del servizio, così funziona comunque.
- Test con server finti: file piccolo, file "grande" (limite abbassato nel test: non creare 3 GB), scelta automatica, chiave mancante, annulla a metà, servizio giù, risposta strana, cancellazione, riavvio durante un caricamento, SHA-256 giusto, pagina di condivisione online e non online.

La pagina in NEXUS (mandare deve essere facile)
- Finestra con Win. A sinistra "Send": trascina un file o "Choose file"; sotto, gli ultimi file scaricati da NEXUS (libreria del Media Downloader e download finiti) da scegliere con un clic. A destra i trasferimenti: stato, avanzamento, scadenza, ActionMenu (Copy link, Show QR, Copy direct link, Delete).
- Un solo pulsante principale: "Create link". Opzioni già giuste: 24 ore, servizio automatico. Scadenza con SegmentedGlassBar; sopra 1 GB compare "Pixeldrain" e il suo stato.
- Durante il caricamento: anello o barra con l'avanzamento vero, velocità misurata, tempo rimasto solo se calcolabile, Cancel.
- Finito: la scheda si trasforma con una molla nel "biglietto" del link: QR grande, "Copy link" (link già copiato in automatico), sul telefono "Share" con navigator.share se c'è.
- "Send with Transfers" anche nelle azioni di un file finito del Media Downloader (modules/media/actions.tsx, funzione entryActions) e del Download Manager (modules/DownloadManager.tsx, funzione actions, accanto a "Show in folder"): apre Transfers con quel file già scelto.
- Dal telefono (onPhone) funziona: il file è sul computer; per caricarne uno dal telefono usa /api/upload, che esiste già.
- Dynamic Island: il caricamento si vede come un download; alla fine "Ready, link copied".

La pagina di chi riceve: share/index.html
Chi la apre può non sapere quasi niente di tecnologia (pensa a un papà che sa solo aprire WhatsApp). Deve capire cosa fare in 2 secondi, senza leggere istruzioni, con lo stesso aspetto curato di NEXUS.

  Tecnica
  - Un solo file (HTML, CSS e JS dentro). Niente librerie, analytics o font esterni (-apple-system, system-ui). Si apre in meno di un secondo anche in 4G.
  - I dati stanno nel frammento dopo #, che il browser non manda mai al server:
    #u=<link diretto in base64url>&n=<nome>&s=<byte>&h=<sha256>&e=<scadenza ISO, se nota>&k=<video|image|audio|doc|archive|other>
  - u deve essere https e il dominio SOLO litterbox.catbox.moe, files.catbox.moe o pixeldrain.com. Altrimenti "Questo link non funziona." e nessun pulsante: nessuno può usare la pagina per mandare la gente su siti strani.
  - Il nome del file si mostra solo come testo (textContent), mai come HTML.

  Lingua e parole
  - Lingua del browser (navigator.language): italiano e inglese; per le altre lingue, inglese.
  - Parole da persona normale: "Video", "Foto", "Musica", "Documento". Mai "hash", "link diretto", "MIME", "Pixeldrain", "Litterbox".

  Com'è fatta, dall'alto in basso, centrata e grande
  1. Icona grande del tipo di file, con la luce della sfera NEXUS dietro.
  2. Nome del file (accorciato nel mezzo se lunghissimo) e sotto, piccolo: "Video · 1,2 GB".
  3. UN pulsante principale, enorme (almeno 56 px di altezza, quasi largo quanto lo schermo), con un verbo chiaro.
  4. Al massimo due pulsanti secondari, più piccoli.
  5. In fondo, piccolo: "Disponibile fino a domenica alle 18:30" (solo se la scadenza è nota, in ora locale) e "Inviato con NEXUS".

  Il pulsante giusto, scelto da solo
  - iPhone e iPad (anche l'iPad che si presenta come Mac: navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1):
      video, foto, musica → "Guarda" / "Ascolta": si apre nel lettore di Safari nella stessa pagina; sotto compare "Salva sull'iPhone" con una mini guida a disegni di 2 passi (tocca Condividi → "Salva video" / "Salva immagine"), con icone simili a iOS;
      altri file → "Salva sull'iPhone" (va nell'app File), con la stessa mini guida;
      secondario: "Apri in VLC" → vlc-x-callback://x-callback-url/download?url=<link diretto codificato> (VLC lo scarica e lo tiene nella sua libreria); sotto, piccolissimo, "Non hai VLC? Scaricalo dall'App Store".
  - Android: "Guarda" o "Scarica", stessa logica.
  - Mac, Windows, Linux: "Scarica"; per video, foto e musica anche "Guarda qui".

  Altro
  - File oltre 300 MB con connessione che sembra mobile (navigator.connection, solo se c'è): "È un file grande: meglio con il Wi-Fi".
  - Errori con parole semplici:
      scaduto → "Questo file non è più disponibile. Chiedi a chi te l'ha mandato di inviarlo di nuovo."
      rotto o dominio non ammesso → "Questo link non funziona."
      servizio che non risponde → "Il file non si apre in questo momento. Riprova tra poco." e "Riprova".
  - Dettagli tecnici (SHA-256, servizio, byte esatti) sotto un piccolo "Dettagli", chiuso.
  - Anteprima su WhatsApp, Telegram e iMessage: meta Open Graph e Twitter, titolo "Ti hanno mandato un file con NEXUS" (inglese "Someone sent you a file with NEXUS"), descrizione "Tocca per aprirlo", immagine 1200×630 share/og.png in stile NEXUS. I dati del file non finiscono nell'anteprima: è più privato.
  - Aspetto: Apple + Reison Vision, una sola luce dietro l'icona, chiaro/scuro automatico, safe-area dell'iPhone, testo del corpo almeno 17 px, contrasto alto. Una sola animazione d'entrata (l'icona arriva con una molla); con prefers-reduced-motion niente movimento.

  Pubblicazione
  - .github/workflows/pages.yml pubblica SOLO share/ su GitHub Pages (actions/upload-pages-artifact + actions/deploy-pages), su push a main e a mano (workflow_dispatch).
  - Tu non unisci a main: la pagina sarà online dopo che il proprietario unisce e attiva Pages UNA volta (repository › Settings › Pages › Source: GitHub Actions). Scrivilo nel rapporto. Fino ad allora NEXUS usa il link diretto (vedi "Controllo della pagina online").


=====================================================================
10. PARTE C — NEXUS OMNIBRAIN AI A LIVELLO ESPERTO SENIOR
=====================================================================

Obiettivo
NEXUS AI risponde come un esperto senior (ingegnere, fisico, chimico, tecnico, esperto di sicurezza) e sbaglia il meno possibile. Il modello locale (Ollama, circa 9B) da solo non arriva a questo livello: ci arriva NEXUS intorno a lui. I numeri li calcolano strumenti esatti, i dati di riferimento sono dentro NEXUS, ogni risposta tecnica viene ricontrollata, e quando non è sicuro lo dice. "Senza errori" vuol dire: nessun numero inventato, nessuna unità sbagliata, nessuna fonte inventata, un "non lo so" onesto quando serve.

Tutta la parte di cybersecurity è difensiva e didattica: calcolatori, decodifiche, controlli, spiegazioni. Niente da attaccare, niente da sfruttare.

Come funziona oggi (non romperlo)
ai.rs parla con Ollama. omnibrain_router.rs sceglie modello e strumenti. omnibrain_tools.rs ha gli strumenti esatti (calcolatrice, date, lettere, base64, hex, binario, JSON, unità, run_dimensional_physics_tool, statistiche, sensori, codice…). omnibrain_policy.rs (build_dynamic_directive) costruisce le istruzioni e limita il pensiero. omnibrain_verifier.rs confronta la risposta con gli strumenti (says_number riconosce i numeri scritti in ogni modo).

Campi da coprire, tutti
matematica (algebra, equazioni, derivate, integrali semplici, trigonometria, statistica, probabilità) · fisica (meccanica, termodinamica, elettromagnetismo, onde, ottica, fisica moderna di base) · chimica (generale, stechiometria, soluzioni, acidi e basi, redox, organica di base) · elettrotecnica ed elettronica · meccanica e motori (trasmissioni, motori a combustione ed elettrici, freni, idraulica, materiali) · logistica e conduzione del mezzo (carichi, distanze di arresto, consumi, pneumatici, pressioni) · informatica (reti, sistemi operativi, programmazione, basi di dati) · cybersecurity difensiva · scienze della terra · biologia di base · astronomia.

1. Dati di riferimento, offline
   File dati versionati in application/backend/nexus-core/data/science/*.json, caricati con include_str!: costanti CODATA, tavola periodica IUPAC completa, proprietà dei materiali comuni (densità, modulo di Young, calore specifico, resistività, attrito tipico), unità e prefissi SI, codici colore dei resistori, porte e servizi comuni, codici HTTP. Ogni file ha un campo "source" con fonte e anno. Gli strumenti leggono da lì, mai numeri sparsi nel codice.

2. Strumenti esatti nuovi (omnibrain_tools.rs), ognuno riconosciuto dal router, con risultato strutturato e almeno 6 test con valori verificati
   Matematica: equazioni di 1° e 2° grado, sistemi lineari fino a 4×4, derivate e integrali di polinomi e funzioni elementari, frazioni esatte. Se il calcolo simbolico non è possibile, lo dice.
   Chimica: massa molare da formula (anche parentesi e idrati: Ca(OH)2, CuSO4·5H2O), bilanciamento delle equazioni (metodo a matrice, interi minimi), moli/grammi/litri (gas ideale a STP e a T,P date), pH/pOH di acidi e basi forti, diluizioni C1V1 = C2V2, tavola periodica (numero atomico, gruppo, periodo, elettronegatività, configurazione elettronica).
   Fisica: costanti con unità, moto uniformemente accelerato, caduta libera, energia/lavoro/potenza, leggi di Ohm e Joule, resistenze in serie e parallelo, codice colori, onde (v = λf), lenti sottili, Q = mcΔT. Tutto con controllo delle unità (estendi run_dimensional_physics_tool, non duplicarlo).
   Meccanica e tecnica: rapporto di trasmissione e giri di ingranaggi e pulegge, coppia-potenza-giri (P = Cω, kW ↔ CV), spazio di frenata e di arresto, forza e pressione su un cilindro idraulico, consumo e autonomia, unità tecniche (bar, psi, Nm, lbf·ft, CV, kW, km/h, m/s, nodi).
   Informatica e cybersecurity difensiva: sottoreti IPv4/IPv6 (CIDR, maschera, rete, broadcast, host), tipo di impronta dal formato (MD5, SHA-1, SHA-256, bcrypt…), impronte di un testo, decodifica di un JWT (senza verificarlo, e dicendolo), forza di una password stimata con l'entropia (mai salvata), porta → servizio, codici HTTP, punteggio CVSS v3.1 da un vettore, prova di un'espressione regolare, permessi Unix (ottale ↔ rwx). Le conversioni di base ci sono già: riusale.

3. Come risponde (build_dynamic_directive, quando il router riconosce una di queste materie)
   - Prima la risposta in una riga. Poi: dati e ipotesi → formula → calcolo con le unità → risultato con unità e cifre significative giuste → controllo (ordine di grandezza, unità). Se serve: casi limite ed errori tipici.
   - I numeri vengono SEMPRE dagli strumenti.
   - Onestà da esperto: distingue fatto, stima e opinione; se la domanda è ambigua dà le due letture; se manca un dato lo chiede dentro la risposta; se la cosa non esiste lo dice (es. il Nobel per la matematica); mai fonti, norme, CVE, valori o citazioni inventate.
   - Termini tecnici spiegati la prima volta.

4. Revisore senior (seconda passata)
   Dopo la prima risposta tecnica, lo stesso modello (pensiero breve) la rilegge da revisore senior contro strumenti e dati di riferimento: unità, ordine di grandezza, formula giusta, ipotesi dichiarate. Se trova un errore, la risposta viene corretta prima di arrivare all'utente e il riquadro "what was checked" lo dice. Ha un limite di tempo e non blocca mai: se scade, si mostra la prima risposta con "not reviewed".

5. Verificatore
   omnibrain_verifier.rs controlla anche i risultati nuovi (masse molari, coefficienti, valori con unità). Il segno verde solo se uno strumento ha davvero controllato.

6. Sicurezza
   Resta difensivo e didattico. Niente malware, exploit funzionanti, attacchi a sistemi altrui o modi per aggirare protezioni: mantieni e rafforza i controlli che ci sono, con test.

7. Scelta del modello
   Nelle impostazioni dell'AI un consiglio onesto in base alla memoria della scheda grafica (RTX 5050: 8 GB): quali modelli ci stanno, e che i modelli "abliterated" tendono a dire meno spesso "non lo so". Non cambiare il modello scelto dall'utente, non scaricare niente.

8. Esame automatico: qa/ai_exam/
   Almeno 200 domande: almeno 12 per ogni campo, più domande trabocchetto e domande senza risposta. Ognuna con risposta attesa e fonte. Le domande stanno in qa/ai_exam/questions.json (campo, domanda, risposta attesa, tolleranza, unità, fonte); il test del motore le legge con include_str! dal percorso relativo e gira con cargo test, senza Ollama. Controlla router, strumenti, dati di riferimento e revisore (con un modello finto deterministico). Stampa il punteggio per campo, così si vede subito dove NEXUS è debole.


=====================================================================
11. PARTE D — WIDGET DELLE RISPOSTE DI NEXUS AI
=====================================================================

Oggi: components/AiMarkdown.tsx disegna testo, codice (con sandbox), formule ($…$ e $$…$$), tabelle con dati verificati (GroundedDataTableView, con vista grafico), components/LiveChart.tsx.

Widget nuovi: blocchi di codice con un linguaggio riservato e JSON dentro. Il motore spiega al modello come usarli, solo quando servono.
  nexus-chart      grafico a linee, barre o punti (assi con unità, legenda, valore al passaggio)
  nexus-steps      procedimento (dati, formula, calcolo, risultato)
  nexus-compare    confronto fra 2-4 cose su righe uguali
  nexus-stat       da 1 a 4 numeri grandi con etichetta e unità
  nexus-formula    formula grande con il significato di ogni simbolo
  nexus-timeline   eventi in ordine
  nexus-circuit    resistenze in serie/parallelo in SVG, con i valori
  nexus-molecule   formula di struttura 2D semplice da atomi e legami (SVG)

Regole
- JSON validato con uno schema. Se è sbagliato, si mostra come normale blocco di codice: mai pagina bianca, mai errore rosso.
- I numeri che vengono dagli strumenti hanno il segno "checked"; gli altri no.
- Niente HTML del modello eseguito fuori dalla sandbox esistente.
- Aspetto: schede Apple, colori solo dalle variabili dei temi (chiaro, scuro, Gold senza sfocatura), tocco Reison Vision sulla linea principale. Un'entrata breve (le barre crescono, la linea si disegna) e poi fermi; con il movimento spento appaiono subito.
- Accessibilità: ogni grafico ha la tabella dei valori apribile; niente testo sotto 11 px.


=====================================================================
12. PARTE E — STILE APPLE SU TUTTA L'APP
=====================================================================

Passa tutte le pagine in chiaro, scuro e Gold, a 1440×900, 1024×700 e 390×844:
Home · NEXUS AI · Media Downloader · Download Manager · File Converter · Compressor · PDF Studio · QR Studio · Vault · Cleaner · PC Analyzer · NEXUS Live · TempAlias · Temp Number · NEXUS Transfers · Settings · Crediti.

Per ognuna, secondo il punto 7:
- allineamenti, margini e spazi coerenti; testi leggibili, mai tagliati; niente che esce dal bordo;
- un solo elemento principale con la luce Reison Vision, il resto calmo;
- micro-interazioni: pulsanti che si abbassano appena alla pressione, liste che rispondono al passaggio, schede che si aprono con una molla, cambi di pagina morbidi e corti;
- stati vuoti ed errori: frase chiara e un'azione;
- prestazioni: niente animazioni infinite a riposo, niente scatti.

Mondi 3D del Media Downloader: YouTube e TikTok sono stati calmati nella 1.0.0.49 e 1.0.0.50, NON tornare indietro. Se tocchi Instagram, Facebook, X o "sito", stessa regola: pochi elementi in posti fissi, un'animazione bella e lenta, 4 elementi quando c'è spazio e 2 quando la finestra è stretta.

Controlla con le foto di ./nexus wait (con ./nexus test ui solo se in questa macchina c'è già un browser: non installarlo).


=====================================================================
13. PARTE F — CREDITI
=====================================================================

File: src/content/credits.ts (ruoli e testi), src/components/AboutModal.tsx (finestra), src/components/CreditsFace.tsx (icone che rispondono al puntatore), src/components/CreditsShow.tsx (sequenza), public/credits/ (loghi), qa/credits.mjs (test).

Ruoli: in ROLES deve esserci ESATTAMENTE questo, e nient'altro
  Idea and direction   Reison
  Design and code      Arena AI × Claude (insieme)
  Assistants           ChatGPT, Gemini, Grok AI (in quest'ordine)
"General Help" si toglie del tutto (tipo, testi, test). Reison non è più negli Assistants. Ogni logo compare una sola volta per ruolo.

Loghi
- Sono i file in public/credits/ così come sono: non ridisegnarli, ricolorarli, deformarli, ritagliarli o sostituirli.
- Oggi non sono coerenti: ognuno riempie il suo quadrato in modo diverso (dal 68% al 95%) e Arena e Reison sono più larghi che alti. Uno script (scripts/credits-logos.mjs) misura il riquadro visibile di ogni logo (pixel non trasparenti) e scrive in credits.ts un fattore di scala per ognuno, così tutti hanno lo stesso peso ottico: stessa altezza visiva per i quadrati, stessa area per i larghi.
- Tutti nella stessa piastrella: stessa grandezza, angoli, ombra e sfondo (chiaro in chiaro, scuro in scuro, opaco senza bagliori in Gold), centrati otticamente. Nomi con la stessa tipografia e lo stesso spazio.

Animazione, stile presentazione Apple
- Un ruolo alla volta: il titolo entra (opacità e leggero movimento verso l'alto, 300 ms), poi i loghi arrivano uno dopo l'altro ogni 70-90 ms con la stessa molla morbida, stessa velocità e stessa direzione. Niente rimbalzi esagerati o rotazioni casuali.
- "Design and code": Arena AI e Claude arrivano da lati opposti e si fermano vicini; fra loro compare una sottile linea di luce con il gradiente della sfera, poi la "×". È l'unico momento con la luce.
- Finale: la sfera di NEXUS AI con "NEXUS" e la versione. Poi tutto si ferma.
- Puntatore: l'effetto Dock resta, uguale per tutti i loghi; al clic una piccola pressione a molla.
- Comandi: frecce per cambiare ruolo, Esc per chiudere, un pulsante per rivedere la sequenza. Con il movimento spento tutto appare subito nella posizione finale.
- Solo transform e opacity, 60 fotogrammi al secondo. Bello in chiaro, scuro, Gold e sul telefono (i loghi vanno a capo in ordine, mai tagliati).

Test in qa/credits.mjs (oggi 7 controlli): esattamente questi tre ruoli con queste persone in quest'ordine; "General Help" da nessuna parte; altezza visiva dei loghi uguale entro ±6%; nessun logo deformato (rapporto larghezza/altezza uguale al file); frecce ed Esc funzionano; a sequenza finita niente si muove; nessun errore in console.


=====================================================================
14. PARTE G — HUMANIZER
=====================================================================

Cosa vede l'utente
In NEXUS AI un pulsante "Humanize": incolli un testo (o premi "Humanize" sotto una risposta di NEXUS AI) e ottieni lo stesso testo scritto in modo naturale, senza i segni tipici dei testi fatti dall'AI. Esempio: "Non è solo una canzone, è una dichiarazione." diventa "Il ritmo pesante rende la canzone più aggressiva."

Fonte
- La skill open source blader/humanizer (https://github.com/blader/humanizer), licenza MIT: un file SKILL.md basato sulla guida di Wikipedia "Signs of AI writing". Prendi l'ultima versione da GitHub (scrivi versione e commit in un commento) e copiala SENZA modifiche in application/backend/nexus-core/data/humanizer/SKILL.md con il suo LICENSE accanto. Avviso in THIRD_PARTY_NOTICES.md e una riga nei crediti come "Open source" (non fra i ruoli della parte F).
- Le aggiunte di NEXUS stanno in un file separato, data/humanizer/nexus.md:
  · italiano: gli stessi schemi nella nostra lingua ("Non si tratta solo di… ma di…", "In un mondo in cui…", "È importante sottolineare che…", "fondamentale", "cruciale", "In conclusione", "un vero e proprio", liste di tre aggettivi, domande retoriche a inizio paragrafo, chiusure motivazionali);
  · regola d'oro: stesso significato, stessi fatti. Numeri, nomi, date, link, citazioni e codice restano identici; niente fatti inventati; niente frasi aggiunte per "dare personalità" che il testo non aveva.

Motore (nuovo file nexus-core/src/humanizer.rs, prima riga //!)
- Comando humanize { text, language?: 'auto'|'en'|'it', strength?: 'light'|'full', voice_sample? } → { text, changes: [ { before, after, reason } ], kept_ok }.
- Usa il modello locale scelto dall'utente (stessa strada di ai.rs), con SKILL.md + nexus.md come istruzioni. Lingua riconosciuta da sola; risponde nella lingua del testo.
- voice_sample (facoltativo, 2-3 paragrafi scritti dall'utente): la skill lo usa per imitare il suo stile. Non si salva da nessuna parte se l'utente non lo chiede.
- Controllo dopo la riscrittura (kept_ok): tutti i numeri (con says_number del verificatore), gli URL, le parti fra virgolette e i blocchi di codice del testo originale devono esserci ancora, uguali. Se manca qualcosa: un secondo tentativo con l'elenco di cosa conservare; se manca ancora, si mostra il risultato con un avviso preciso ("2 numbers changed: check them").
- Testi lunghi: divisi in paragrafi, riscritti a blocchi con l'avanzamento vero; Annulla funziona.
- Ollama spento o nessun modello: messaggio chiaro con il pulsante per aprire le impostazioni dell'AI, niente errore rosso.
- Test del motore con un modello finto deterministico: divisione in blocchi, riconoscimento della lingua, controllo di numeri, link e codice, secondo tentativo, annulla.

Pagina
- In AiAssistant.tsx: modalità "Humanize" nella barra di scrittura (accanto all'invio), e azione "Humanize" sotto ogni risposta di NEXUS AI.
- Risultato in una scheda Apple con due viste (SegmentedGlassBar): "Result" e "Changes". In "Changes" le parti tolte sono barrate in rosso tenue e quelle nuove in verde tenue, con il motivo breve accanto ("negative parallelism", "filler phrase"…, in inglese come l'app). Pulsanti: Copy (confermato con island.alert), Use in chat, Try again.
- Opzioni in un piccolo menu: Strength (Light / Full) e "Match my style" (campo per il campione di scrittura).
- Anche da Ctrl+K: "Humanize text".
- Test nel browser (qa/humanizer.mjs) con il modello finto: entrambi i punti d'ingresso, vista dei cambi, copia, avviso quando un numero cambia, testo italiano e inglese, chiaro/scuro/Gold, telefono.


=====================================================================
15. PARTE H — MEDIA DOWNLOADER: SPONSORBLOCK E GALLERY-DL
=====================================================================

SponsorBlock (YouTube)
- yt-dlp, che NEXUS usa già, ha SponsorBlock dentro: --sponsorblock-remove <categorie> taglia i pezzi dal file (serve FFmpeg), --sponsorblock-mark <categorie> li segna come capitoli. Verifica le opzioni con la documentazione ufficiale di yt-dlp e aggiungile dove media_runner.rs costruisce gli argomenti.
- Impostazione nuova nel Media Downloader e in Settings: "Skip sponsors" con tre scelte: Off · Mark as chapters · Remove (predefinita: Mark as chapters, che non tocca il video). Con "Remove" l'utente sceglie le categorie: sponsor, intro, outro, self-promo, interaction reminder (predefinite: sponsor, self-promo, interaction).
- Solo per YouTube e solo per i video, non per l'audio-only se l'utente non lo vuole. Se FFmpeg manca, "Remove" è spento con la spiegazione.
- Dopo lo scaricamento, nella scheda del file: "3 segments removed · 1:42 saved" con i numeri veri letti dal risultato di yt-dlp (info JSON). Se SponsorBlock non ha dati per quel video: niente scritta.
- I dati di SponsorBlock sono un progetto collaborativo con licenza CC BY-NC-SA: va bene perché NEXUS è gratuito; scrivilo in THIRD_PARTY_NOTICES.md con il link a sponsor.ajay.app.
- Test del motore: argomenti giusti per ogni scelta, nessun argomento con "Off", niente "Remove" senza FFmpeg, lettura dei segmenti dall'info JSON finto.

gallery-dl (foto e album)
- Oggi per le foto di Instagram NEXUS legge solo l'anteprima della pagina (OpenGraph, media.rs), quindi da un post con più foto ne prende una. gallery-dl (https://github.com/mikf/gallery-dl, licenza GPL-2.0, usato come programma separato come yt-dlp) scarica tutte le foto e i video di post e album pubblici: Instagram, Pinterest, Reddit, X, Tumblr, Imgur e molti altri.
- Aggiungilo come quarto programma gestito in media_engine.rs (Component::GalleryDl): scaricato dalla pagina ufficiale delle release su GitHub (gallery-dl.exe per Windows), aggiornabile come yt-dlp, SHA-256 controllato. Se la release non pubblica un file di impronte, fissa versione e impronta nel codice e scrivilo in un commento. Stato visibile dove oggi si vedono yt-dlp e FFmpeg.
- Quando si usa: link di post o album con immagini, quando yt-dlp non trova un video o ne trova solo una parte. Prima si chiede a gallery-dl l'elenco (modalità che stampa i link senza scaricare, verificala nella documentazione) e si mostra all'utente: "8 photos · 1 video", con le miniature e la scelta di tutte o di alcune.
- Scaricamento con avanzamento vero (file fatti / file totali), nella cartella del Media Downloader, in una sottocartella col nome del post; voci nella libreria come gli altri download.
- Solo contenuti pubblici: niente cookie, login o password. Se un sito chiede l'accesso: "This post is private or needs a login. NEXUS only downloads public posts."
- Non toccare né estendere gli adattatori TamilMV/4KHDHub.
- Test: argomenti costruiti, lettura dell'elenco da un output finto, scelta parziale, post privato, programma mancante (pulsante per installarlo), avviso in THIRD_PARTY_NOTICES.md.


=====================================================================
16. PARTE I — COMPRESSOR: FOTO PIÙ LEGGERE
=====================================================================

- Oggi pictures.rs scrive PNG e JPEG con gli encoder base del crate image. Aggiungi:
  · PNG: il crate oxipng (MIT), ottimizzazione senza perdita;
  · JPEG: il crate mozjpeg (encoder mozjpeg, licenza BSD-like), con la stessa qualità scelta dall'utente.
- Prima di cambiare: misura su un set di foto di prova generate nei test (foto, schermata, disegno con testo) dimensione e qualità con l'encoder di oggi. Dopo: file più piccoli e qualità uguale o migliore (SSIM rispetto all'originale non più bassa di prima). Se un file nuovo viene più grande del vecchio, si tiene il vecchio.
- EXIF: stesso comportamento di oggi (jpeg_with_exif), niente dati persi o aggiunti.
- Usato da Compressor, File Converter e PDF Studio, che passano già da pictures.rs.
- mozjpeg compila codice C: se la compilazione per Windows su GitHub non riesce dopo un tentativo serio, tieni oxipng, lascia JPEG com'è oggi e scrivilo nel rapporto.
- Nel risultato del Compressor la percentuale risparmiata resta quella misurata.
- Test del motore con i numeri veri prima/dopo stampati; i test di files_real devono restare verdi.


=====================================================================
17. PARTE J — PDF STUDIO: TESTO DALLE SCANSIONI (OCR)
=====================================================================

Cosa vede l'utente
In PDF Studio un'azione nuova "Make searchable": un PDF scansionato o le foto di pagine di un libro diventano un PDF in cui il testo si può cercare, selezionare e copiare. In più "Copy text", che dà solo il testo.

Motore (nuovo file nexus-core/src/ocr.rs, prima riga //!)
- Tutto sul computer, nessun servizio online.
- Motore OCR: scegli il migliore che supera questa prova, in quest'ordine:
  1. ocrs (crate Rust, MIT/Apache-2.0, nessun programma esterno);
  2. ocr-rs (crate Rust con i modelli PaddleOCR, molte lingue con alfabeto latino);
  3. Tesseract con i dati "ita" e "eng" (Apache-2.0), solo se i primi due non passano.
  Prova da superare (test fisso): una pagina generata con testo italiano e inglese, compresi "perché, città, è, più, così, l'università" e numeri: almeno il 98% dei caratteri giusti e tutte le lettere accentate giuste. Scrivi nel rapporto quale motore ha passato e con che punteggio.
- I modelli si scaricano una volta da una fonte ufficiale, con SHA-256 controllato e avanzamento vero, in una cartella di NEXUS; nessun modello dentro il repository se supera 20 MB.
- PDF in uscita: la pagina originale resta identica, sotto c'è il testo invisibile nella posizione giusta (lopdf, già usato). Pagine che hanno già testo: lasciate come sono.
- Avanzamento vero per pagina, Annulla, attività nella Dynamic Island.
- Test: la pagina di prova, un PDF misto (pagine con e senza testo), una foto storta, il file in uscita che si apre e contiene il testo cercabile.

Pagina
- Nuova azione in PDF Studio con lo stesso stile delle altre: lingua (Auto, Italian, English), anteprima della prima pagina con il testo riconosciuto evidenziato, poi "Make searchable" o "Copy text". Risultato con le azioni che i file hanno già (apri, mostra nella cartella, Send with Transfers).


=====================================================================
18. PARTE K — TEST E DOCUMENTAZIONE
=====================================================================

Test nuovi nel browser (in qa/, aggiunti a scripts/ci/browser_e2e.sh e all'elenco delle suite nello script nexus):
- tempalias.mjs: due sezioni; Temp Mail invariato; addy finto: connessione, chiave sbagliata, creazione, spegnimento, cancellazione, limite; la chiave non compare mai.
- transfers.mjs: invio piccolo (Litterbox finto), "grande" (Pixeldrain finto, limite abbassato), chiave mancante, annulla, avanzamento che sale davvero, QR, copia link, cancellazione, invio da un download finito, isola.
- share_page.mjs: share/index.html con frammenti validi e non validi, come iPhone (user agent iPhone, 390×844, touch), Android e Windows, in italiano (it-IT) e inglese (en-US): un solo pulsante principale visibile senza scorrere e giusto per il dispositivo, verbo semplice, link VLC corretto, nessuna parola tecnica prima di "Dettagli", errori chiari per scaduto e rotto, dominio non ammesso rifiutato, nome con caratteri HTML mostrato come testo.
- ai_widgets.mjs: una conversazione finta con ogni widget (anche con JSON rotto), in chiaro, scuro e Gold: tutto visibile, nessun errore.
- humanizer.mjs: come nella parte G.
- media_extras.mjs: scelta SponsorBlock salvata e passata al motore, elenco foto di gallery-dl finto con scelta parziale, post privato.
- ocr.mjs: azione "Make searchable" con la pagina di prova, avanzamento, risultato, Copy text.

Test del motore: alias.rs, transfers.rs, humanizer.rs, ocr.rs, argomenti di yt-dlp e gallery-dl, compressione prima/dopo, strumenti nuovi, dati di riferimento, revisore, ai_exam.

Devono restare verdi: files_real, pdf_real, qr_real, media_real, media_api, dl_real, pages, credits, living, analyzer, quiet, island, phone, vault_real, clean_real, e tutti i test del motore (circa 280 più i nuovi).

Documentazione, committata con il codice:
- CHANGELOG.md: voce 1.0.0.51 in italiano, chiara, senza righe "- " vuote.
- ARENA.md punto 4: righe per TempAlias, NEXUS Transfers, share/, Humanizer, SponsorBlock, gallery-dl, compressione, OCR, strumenti e dati dell'AI, widget, crediti. Punto 6: le suite nuove.
- README.md: una riga ciascuno per TempAlias, NEXUS Transfers, Humanizer, SponsorBlock e foto con gallery-dl, OCR.
- documentation/THIRD_PARTY_NOTICES.md: humanizer (MIT), gallery-dl (GPL-2.0, programma separato), dati SponsorBlock (CC BY-NC-SA), oxipng, mozjpeg, il motore OCR scelto e i suoi modelli.
- scripts/codemap-intro.md: "Create an alias" e "Send with Transfers" nella tabella "One action from the click to the disk".
- Ogni file nuovo inizia con un commento che dice cos'è (in Rust: //!).


=====================================================================
19. PARTE L — RILASCIO
=====================================================================

1. ./nexus check → "Everything fine".
2. ./nexus release "TempAlias, NEXUS Transfers, Humanizer, SponsorBlock e gallery-dl, foto più leggere, OCR, NEXUS AI esperta, widget, stile Apple, crediti"
3. ./nexus wait finché c'è il risultato. Se qualcosa è rosso: leggi .run/report/, correggi la causa (mai abbassare controlli o togliere test), rilancia ./nexus release. Fino a tutto verde.
4. git pull del commit con gli installer; controlla che SHA256SUMS-1.0.0.51.txt corrisponda ai file.
5. NON unire a main. Aggiorna la descrizione della pull request in bozza con il rapporto della parte M e toglile lo stato di bozza.
6. Controllo finale prima del rapporto, rileggendo questo prompt dall'inizio: per ogni punto di A-J scrivi in .arena/PROGRESS.md "fatto e provato", "fatto, non provato" o "mancante" con il motivo. Il rapporto si scrive da questa lista, non a memoria.


=====================================================================
20. PARTE M — RAPPORTO FINALE (in italiano, corto, un solo messaggio)
=====================================================================

- Versione, branch ed esito di GitHub (le parti verdi).
- Cosa è cambiato, per punti, con parole semplici (non nomi di file).
- Provato davvero (quanti test, quali suite) e NON provato (per esempio VLC su un iPhone vero, i servizi veri addy.io, Litterbox, Pixeldrain e SponsorBlock, gallery-dl su siti veri, Humanizer con il modello vero, l'exe su un Windows vero).
- Il link della pull request.
- Cosa deve fare il proprietario una volta sola: unire a main e attivare GitHub Pages (repository › Settings › Pages › Source: GitHub Actions); creare gli account gratis di addy.io e Pixeldrain e incollare le chiavi in NEXUS, Settings › Accounts.
- Problemi rimasti aperti: errore esatto e cosa hai provato.


Inizia adesso dal punto 3: prima sessione → lettura, .arena/PROMPT e .arena/PROGRESS, pull request in bozza, poi parte A. Sessione successiva → unisci il lavoro precedente nel branch della sessione e riprendi dal primo punto non spuntato di .arena/PROGRESS.md.
