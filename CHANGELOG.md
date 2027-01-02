# CHANGELOG — NEXUS

Tutte le novità notevoli per versione. Le voci provengono dai report di rilascio conservati in [`documentation/archive/`](documentation/archive/) (uno per round R); il round R42 (1.0.0.41) è documentato in [`documentation/archive/R42_REPORT.md`](documentation/archive/R42_REPORT.md) e le versioni successive qui sotto.

---

## 1.0.0.83 (attuale)

Virus Total non scrive più «Safe» su un file che qualcuno segnala, e guarda dentro gli archivi.

### Virus Total

- **Corretto un «Safe» sbagliato:** uno zip segnalato da 8 antivirus su 66, di sette case diverse, risultava sicuro. NEXUS contava solo 14 case e ignorava le altre. Ora contano tutte, ognuna con il suo peso, e quel file è rosso.
- **«Safe» solo senza dubbi:** basta un antivirus contrario, un file nuovissimo o qualcosa che non si riesce a leggere, e «Safe» non c'è più. Tra sicuro e pericoloso c'è **Not sure yet**: nessun allarme, ma meglio lasciarlo chiuso.
- **Guarda dentro gli archivi:** ZIP, 7Z, TAR, GZ e, con Windows 11, 7-Zip o WinRAR, anche RAR, ISO e CAB. Anche un archivio dentro un archivio. Ogni file viene letto uno per uno senza avviarlo, e i programmi dentro hanno una loro domanda a VirusTotal.
- **Archivi con password:** nessuno può guardarci dentro, quindi NEXUS non dice che sono puliti. Scrivi la password e ci guarda lui; non la tiene.
- **«Look again»:** se l'ultimo controllo di VirusTotal è vecchio, NEXUS lo dice e con un clic gli fa riguardare il file con quello che sanno oggi.
- **Trucchi riconosciuti:** programmi gonfiati per superare i limiti degli antivirus, comandi scritti in codice o a pezzi, programmi nascosti in una pagina web o in uno script.
- **Un file di cui ti fidi** resta fidato anche quando l'unico a segnalarlo è VirusTotal.

## 1.0.0.82

Una sezione nuova contro i virus, file e cartelle nel Vault, e Living Art che torna dritto.

### Virus Total, la versione di NEXUS

- **Un file, una cartella, un programma:** lo trascini e NEXUS ci guarda dentro senza aprirlo. Nessun limite di grandezza suo. Dice che cos'è davvero, chi l'ha firmato, che cosa fa e che cosa ne pensa Windows Defender.
- **Rosso solo quando è pericoloso davvero:** tanti antivirus sono lo stesso motore con nomi diversi e contano una volta; un nome come «generic» o «!ml» è un sospetto, non una prova. Un programma firmato, o che settanta antivirus trovano pulito, resta verde anche se Windows Defender tira a indovinare. Quando c'è chi garantisce, c'è scritto **Safe**.
- **Venti tipi di minaccia, ognuno spiegato in una frase:** virus, worm, trojan, ransomware, spyware, keylogger, infostealer, adware, rootkit, backdoor, RAT, dropper, downloader, miner, wiper, bot, macro, bootkit, scareware, programmi indesiderati. Da solo, senza internet, NEXUS riconosce chi ruba le password dei browser, chi scrive i tasti, chi chiede un riscatto, chi fa lavorare il PC per le monete, chi cancella il disco e le macro che scaricano programmi.
- **Questo PC:** nove posti dove si nascondono: quello che gira adesso e quanto usa processore e scheda grafica, l'avvio, le attività pianificate, i servizi, le modifiche a Windows, le cartelle temporanee, i download, le cartelle nascoste, le estensioni dei browser.
- **Chiede anche agli altri, con la sola impronta del file:** l'elenco pubblico CIRCL, senza bisogno di niente, e VirusTotal con la tua chiave gratuita. Il file parte solo se dici sì per quel file, fino a 650 MB, e senza il suo nome.
- **La tua parola conta:** «I know it, trust it», e quel file non dà più avvisi. Niente viene cancellato da solo: con un sì, un file va nel Cestino.
- **Disegni che raccontano:** la lente cerca nella pagina, il radar gira finché lavora, lo scudo si chiude su quello che è sicuro e una campana di vetro scende su quello che è pericoloso.

### Private Vault

- **Parte nuova «Files»:** immagini, file e cartelle intere, ognuno con titolo, nome e descrizione. Tutto cifrato, anche i nomi, fino a 4 GB per file. Mentre entrano non vengono mai scritti in chiaro sul disco. Le immagini si guardano grandi dentro il Vault, e una cartella esce con la stessa forma. Quando è vuota, una cassaforte mostra come funziona.
- **Codici di recupero:** messi nel campo della chiave 2FA (per esempio `abcde-12345`), NEXUS li riconosce e con un clic li tiene nelle note della voce. Prima diceva solo che non erano una chiave.

### Living Art

- **Non resta più storto:** aperto a tutta finestra e richiuso, il riquadro rimaneva inclinato. Ora torna sempre dritto.

### Home

- **In ordine senza buchi:** su alcuni computer il modo «Small» lasciava un vuoto in mezzo alla pagina, perché i riquadri erano un po' più alti. Ora NEXUS cerca ancora e tiene la pagina più piena.

## 1.0.0.81

Muse entra nei crediti, e tutta l'app è stata riletta e riprovata: niente più risultati sbagliati dati per controllati, scritte che si leggono in ogni tema, meno pezzi inutili, componenti aggiornati.

### Crediti

- **Muse accanto ad Arena AI e Claude in «Design and code»**, con la sua icona. I tre hanno ognuno il suo mondo, proprio sopra il nome.
- **Passaggi nuovi, sempre un solo volo:** la camera gira vicina alla stella e viene lanciata verso i tre mondi; i mondi si mettono in fila davanti alla luce, un'eclissi, e la camera ci passa in mezzo; la polvere degli anelli si alza e diventa la galassia. I nomi si accendono quando la luce arriva a loro, e tornando indietro il volo si riavvolge.
- **Via gli scatti:** tornando dall'elenco finale il titolo non cade più in fondo alla pagina, e due titoli non si leggono mai uno sull'altro. Su un computer lento le parole sparivano prima di aver finito di svanire, e tornando indietro a metà di un passaggio ricomparivano di colpo: ora finiscono, o tornano da dove erano. Una prova guarda ogni passaggio, avanti e indietro.
- **I pianeti restano:** bastava ridurre NEXUS a icona per qualche secondo, o mettere il PC in sospensione, e il 3D dei crediti, del Compressor e di NX COUNT spariva fino alla riapertura. Una pausa non è più presa per lentezza. E se il PC era davvero occupato, il 3D si riprova dopo cinque minuti.

### NEXUS AI: quello che è «controllato» adesso è giusto

- **Conti:** «3,5 × 2» faceva 70, «0,1 + 0,2» faceva 3, «1.250 + 750» faceva 751,25, «-5 + 3» faceva 8, e tutto risultava controllato. La calcolatrice è rifatta: numeri scritti all'italiana o all'inglese, frazioni esatte, percentuali, medie, numeri lunghi quanto vuoi.
- **Fisica, chimica, meccanica, elettricità:** un'auto di «1.200 kg» pesava 1,2 kg; per scaldare l'acqua da 20 a 100 gradi contava 100 gradi invece di 80; «5 MW» valevano 5 milliwatt; una frenata accelerava; «2 resistenze da 10 ohm» facevano 12. Ora ogni strumento risponde solo se ha capito tutto: altrimenti lascia fare al modello.
- **Risposte a sproposito:** «un camion trasporta 25 tonnellate» rispondeva con la porta di rete 25, «traduci: il cane attacca il gatto» con una proteina, «quanto pesa una massa di 5 kg sulla Luna» con il peso della Luna. Novantuno domande così, e centosei con la risposta giusta, sono diventate una prova fissa insieme alle 202 dell'esame.
- **Cose di tutti i giorni:** quanto dura una batteria, quanto consuma e quanto costa una cosa accesa, quanto ci mette un download, e quantità moltiplicate o divise tra loro: «12 kWh / 350 W» sono 34 ore e 17 minuti. Prima uno strumento indovinava quali numeri usare e scriveva «verified» lo stesso.
- **Il tono giusto:** «consigliami una serie TV» andava a un ingegnere elettrico (per via di «serie»), «giornata» a un biologo (dentro c'è «rna») e il curriculum a un meccanico («cv»). Ora NEXUS AI risponde da esperto di una materia solo quando la domanda è di quella materia.
- **Codice:** diceva «difetto confermato» per un commento a più righe in Python, per il testo di una pagina o per l'apostrofo di un messaggio d'errore. Ora legge ogni linguaggio con le sue regole (JavaScript, TypeScript, Python, Rust, C, C++, Java, C#, Go) e degli altri non dice niente. Via anche la «formattazione» che rovinava i rientri di Python.
- **«Controllato» solo quando è vero:** compariva anche se nessuno aveva confrontato la risposta con niente, per esempio sotto ogni domanda con una foto o con del codice. E quando NEXUS corregge una risposta, la correzione sta in un riquadro suo, nella lingua della domanda.
- **Foto:** quelle fatte col telefono in piedi arrivavano all'AI sdraiate, e i disegni trasparenti diventavano neri. Sotto ogni risposta su una foto compariva una pagina di misure in inglese che nessuno aveva chiesto. Dal bottone delle foto si scelgono anche quelle dell'iPhone (HEIC). E se nessun modello vede le immagini, NEXUS ne consiglia uno che esiste davvero.
- **Documenti:** i testi salvati da vecchi programmi di Windows perdevano gli accenti, nei file Word finiva anche quello che era stato cancellato, e nei PDF «affitto» non si trovava. Se chiedi l'impronta di un file (SHA-256, SHA-1, MD5) è quella vera, non una inventata.
- **Pagine web:** di un link leggeva i menu invece dell'articolo, con «perch&eacute;» al posto di «perché».
- **Risposte scritte bene:** elenchi numerati che ripartivano da 1, sottoelenchi appiattiti, link con le parentesi, formule con simboli sbagliati, prezzi presi per formule.
- **Giorni tra due date** anche in italiano, e confronto di due testi riga per riga: una riga aggiunta in cima non le fa più sembrare tutte diverse.

### La finestra di Windows

- **Schermo intero vero:** un canale di IPTV o un conto di NX COUNT a schermo intero riempiva solo la finestra, e restavano la barra del titolo e quella di Windows. Ora riempie lo schermo, e poi la finestra torna com'era.
- **Un NEXUS solo:** aprirlo con un clic di troppo, o mentre quello di prima si sta ancora chiudendo, poteva aprirne un secondo che lavorava sugli stessi file.
- **Il Setup chiude NEXUS da solo** prima di aggiornarlo, invece di fermarsi su «Error opening file for writing». Togliendo NEXUS se ne va anche il suo avvio con Windows.
- **Il Setup ha il volto di NEXUS:** sui portatili con tutto ingrandito era sfocato, con un disegno generico di vent'anni fa. Ora è nitido a ogni ingrandimento, e nell'elenco delle app di Windows si vede quanto è grande NEXUS.
- Ogni clic nelle impostazioni aspettava un altro programma di Windows; adesso solo quando cambi l'avvio automatico.
- Sui portatili piccoli con tutto ingrandito la finestra era più alta dello schermo. E un link che finge di essere NEXUS si apre nel browser, non più dentro la finestra.

### Home

- **Ogni widget in ogni misura**, anche quelle fatte a mano: ore, giorni e nomi non sono più tagliati o uno sull'altro (orologi con AM e PM, meteo stretto e alto, sei fusi orari, dischi, strumenti, conti alla rovescia). Quello che non ci sta va via intero, mai a metà: «10 cores» invece di «10 cores, 4.0 …».
- **«All tools»:** con le animazioni spente ogni icona stava fuori dal centro del suo quadrato, e nelle finestre strette si leggeva «Downlo…». Ora ogni strumento ha il suo vetro, con un po' d'aria intorno.
- **Orologio e timer Focus sempre rotondi:** in un riquadro più alto che largo diventavano un uovo, e le lancette uscivano dal bordo.
- **Conti alla rovescia:** il disegno è sempre intero. In un widget largo la torta perdeva le candeline e gli anelli sparivano, in uno alto e stretto restavano tagliati a metà, e nel più grande la notte del viaggio finiva su una riga netta a metà cielo. L'anello non esce più dal riquadro e il numero sta sempre dentro.
- Gli orologi segnano l'ora giusta dal primo istante, senza partire vuoti. Le note finiscono con una riga intera.
- I dischi quasi pieni vengono per primi e sono rossi, come in PC Analyzer.

### NX COUNT

- **A metà schermo e sui monitor in verticale:** un conto aperto in grande aveva il disegno enorme sotto le parole, che non si leggevano. Ora il disegno sta sopra e le parole sotto. Il veliero in 3D si vede da prua a poppa anche in una finestra stretta.
- La luce del proiettore dei film si spegne piano, invece di fermarsi su un bordo in mezzo alla scheda.

### Correzioni

- **Tema Glassmorphism, il vetro delle finestre:** notifiche, finestre di dialogo, menu dei temi, pannelli e avvisi dovevano essere di vetro smerigliato, ma dalla 1.0.0.62 la sfocatura si perdeva quando le pagine venivano costruite, e attraverso si leggeva la pagina. È tornata.
- **Settings, «Put this copy back?»:** in una finestra bassa i bottoni stavano sopra i numeri dell'elenco. Ora l'elenco scorre e i bottoni restano sotto.
- **IPTV:** quando un canale non parte, in un riquadro piccolo il messaggio stava sopra il programma e sotto i bottoni. Ora si legge. Nei temi chiari i bottoni sopra il canale, e quelli della finestrella, avevano un segno bianco su un tondo grigio chiaro: ora sono di vetro scuro.
- **IPTV, nome e password:** controllando se i canali funzionano, il suggerimento sopra il pallino rosso mostrava l'indirizzo intero del canale, con dentro il nome e la password dell'abbonamento. Restava sul tuo computer; ora non compare più, e quello già salvato viene cancellato.
- **IPTV, NEXUS che si fermava:** con tanti loghi di un sito che non esiste più, il motore restava immobile mentre ne cercava l'indirizzo. Ora lo cerca a parte, e un sito che non risponde viene lasciato stare per un minuto.
- **IPTV, perché un canale non parte:** lo dice con parole normali invece di «manifest HLS» e «fragLoadError», e aggiunge che cosa ha trovato guardando passo per passo. Lo cercava anche prima, ma non lo mostrava mai. E un fornitore che non esiste più non passa per «indirizzo privato».
- **IPTV, liste:** quando ne aggiungi una dice quanti canali sono arrivati, e quante righe non si potevano leggere. «Rileggi ora» fa vedere che sta lavorando.
- **Le paginette fuori dalla finestra** (un telefono non ancora abbinato, un link mandato dal browser): un quadrato vuoto al posto del logo, una sempre scura, e su un telefono le parole toccavano il bordo. Ora hanno il segno di NEXUS e seguono chiaro e scuro.
- **Errori detti a una persona:** «Cryptographic operation failed: Corrupted wrapped DEK», «Internal error: …mutex poisoned», «Malformed page dictionary» e decine di altre frasi da programmatori ora dicono che cosa è successo e che cosa si può fare.
- **Dopo un errore interno uno strumento riparte:** PC Analyzer, Temp Mail, le registrazioni di IPTV, la prova della linea e le foto potevano restare fermi finché non si riapriva NEXUS.
- **System Cleaner:** svuotando un Cestino con migliaia di file, o riportandoli al loro posto, per un po' sembrava che non succedesse niente. Ora lo dice, e non si può premere due volte.
- **Telefoni stretti:** in basso si legge «Downloads» per intero, e in Transfers la scelta sta su una riga.
- **Contrasto elevato di Windows:** non si vedeva che cosa era scelto in una barra, se un interruttore era acceso, e i campioni di colore erano tutti neri. Ora sì, in chiaro e in scuro.
- **Security:** un file non più scelto restava blu, e «Save» era bianco su bianco.
- **Temp Mail:** la mail scelta aveva due cornici, una dentro l'altra, e gli indirizzi un vetro diverso a seconda dell'altezza.
- **Temp Mail, la mail aperta** è alta quanto quello che c'è scritto. Il foglio si allungava da solo fino a 1.800 pixel anche sotto tre righe, e gli allegati finivano in fondo al vuoto. Le mail lunghe non hanno più una seconda barra di scorrimento.
- **Temp Mail, dentro le mail:** quelle in russo, giapponese, cinese o coreano arrivavano illeggibili, e in quelle italiane di Windows sparivano € e apostrofi. Si perdeva il testo di alcune mail in più parti, e i nomi lunghi degli allegati.
- **Living Art:** con le animazioni spente il lupo, il buco nero e l'orologio erano un riquadro nero. Ora c'è il disegno, e l'orologio segna sempre l'ora giusta. Nel riquadro alto della Home il lupo si vede intero, non più senza muso. E mentre una scena si prepara si vede il suo cielo invece del nero.
- **Quello che è scelto si vede:** in QR Studio la voce scelta era la più spenta della lista, in Home non si capiva quale riquadro era davanti, e in Apple Classic era un grigio tra i grigi. Ora ha il colore d'accento, in ogni tema.
- **Un po' d'aria nel vetro:** le scritte toccavano il bordo nei bottoncini sotto le risposte di NEXUS AI, nella tabella di Security e, passandoci sopra col mouse, nei collegamenti.
- **Barra laterale:** aprendo da fuori uno strumento in fondo alla lista, la sua voce restava mezza nascosta. Ora si vede intera; l'aspetto è quello di prima.
- **Poster Studio:** gli sfondi pronti hanno un nome, e quello scelto è segnato.
- **Scritte e segni che si leggono in ogni tema:** misurati sulle foto di tutte le pagine in otto combinazioni di tema. Da più di cento punti difficili da leggere in due soli temi a nessuno dei veri.
- **Risposte in ritardo:** scegliendo in fretta un altro paese in Temp Number, un'altra ricerca in NEXUS LIVE o un'altra mail, a volte restava la risposta di prima. Ora vale sempre l'ultima cosa chiesta.
- **NEXUS LIVE:** un comando interno, che nessuna pagina usava, poteva dare l'indirizzo del canale con dentro nome e password. Tolto.
- Un vecchio documento RTF pieno di accenti poteva fermare il lavoro del motore.
- **PC Analyzer:** un programma che in quel momento non si può guardare adesso dice perché, invece di mostrare solo due bottoni spenti. E la scheda Start-up non si blocca più se una variabile di Windows nomina sé stessa (come `PATH=%PATH%;…` scritto a mano).
- **Codici QR:** disegnare, salvare o leggere un codice grande non rallenta più il resto di NEXUS.
- Con «meno movimento» anche lo scorrimento delle pagine è immediato.
- **Giorni e numeri in una lingua sola:** in Study «mer» e «gio», e in Security i numeri col punto, erano scritti come li vuole Windows in mezzo all'inglese.
- **NEXUS AI, «Study»:** in una finestra più stretta, per esempio NEXUS a metà schermo, la pagina finiva tutta a destra con mezza finestra vuota.
- **Codici QR, «Many»:** a metà schermo le etichette e il bottone sono di nuovo in ordine.
- In una finestra stretta l'indirizzo di chi scrive non si spezza più in mezzo a «com», e gli esempi nei campi finiscono con i puntini invece che a metà lettera.

### Sotto il cofano

- **Componenti aggiornati** alle ultime versioni stabili uscite da almeno tre giorni, tra cui three.js 0.188, Vite 8.4.6, Lucide 1.96 e decine di librerie del motore. Lasciato indietro apposta quello uscito da meno di tre giorni.
- **Tolti** la vecchia finestra Tauri che non si usava più, dodici comandi del motore, due interruttori nascosti di vecchi esperimenti, i loghi doppi, venti colori e duecento righe dei temi che nessuno leggeva, e le funzioni, le regole di stile, le parole e le prove che nessuno usava.
- Prove nuove: domande a trabocchetto per NEXUS AI, domande lunghe mezzo milione di lettere, vetro di ogni bottone in ogni tema, ogni widget in ogni misura con i suoi disegni interi, cose tonde diventate ovali, parole spezzate, bottoni su due righe, pagine spostate da un lato, scritte che si leggono attraverso un pannello, regole di stile perse nella costruzione, icone fuori centro, vetro stretto attorno alle parole, cose scelte che sembrano come le altre, risposte in ritardo, volo dei crediti. E di nuovo al lavoro quella di PC Analyzer col motore vero, che nessuno lanciava più.

### Limiti noti

- La finestra di Windows e il Setup sono provati su un Windows vero di GitHub e in un ambiente simulato, non su un PC con la sua scheda grafica, il suo schermo e i suoi programmi.
- Il volo dei crediti qui è stato guardato immagine per immagine su un computer senza scheda grafica: si vede com'è fatto, non quanti fotogrammi al secondo fa sul tuo.
- Due avvisi di sicurezza di una libreria (`zod`, dentro lo strumento che toglie lo sfondo) restano: controlla solo le nostre impostazioni e non riceve niente da fuori.

## 1.0.0.80

Ogni bottone diventa un pezzo di vetro colorato, e i crediti sono un solo volo di telecamera.

### Novità

- **Bottoni di vetro colorato, ognuno del suo colore:** il rosso di YouTube resta rosso, TikTok ha ciano e rosa, X è bianco con scritta scura, e così in tutta l'app, in chiaro e in scuro. Il vetro è trasparente soprattutto ai bordi, più pieno sotto la scritta. Nei bottoni grandi in vista il bordo piega davvero quello che passa dietro. Nel tema Gold resta metallo lucido, senza piega; con «meno trasparenza» i bottoni diventano pieni.
- **Il bottone premuto si schiaccia** dentro una lente della sua stessa forma e torna su morbido. Il Download si trasforma nell'anello mentre scarica e poi in «Open», senza sparire e riapparire.
- **Crediti come un film:** da una parte all'altra un solo movimento di telecamera, senza tagli e senza attese. Se premi in mezzo a un passaggio, continua da dove le cose sono.
- **Anche PNG, JPG e PDF** in Poster Studio sono di vetro blu, come gli altri bottoni.

### Correzioni

- Via la lineetta grigia sopra la barra dei siti in Media Downloader, e via il contorno arancione che restava su Video scegliendo Audio con il mouse. L'anello da tastiera resta.
- Via i due angolini grigi ai lati della scatola nera in Poster Studio.
- In finestra stretta i widget della Home non si tagliano più, e in Security la X non copre più il nome del file.
- Le pagine che arrivano con un'animazione non escono più dal bordo; a riposo ombre e menu restano liberi.
- System Cleaner ora dice sulla pagina perché non è riuscito a leggere il Cestino, invece di tacere.
- Su un computer lento si spengono solo le pieghe grandi di card e bottoni in vista: barre, cursori e bottone premuto restano di vetro. Se scegli Strong o Soft nelle impostazioni, la tua scelta vince sempre.

### Limiti noti

- La piega vera di quello che sta dietro ce l'hanno i bottoni grandi in vista; gli altri hanno lo stesso aspetto disegnato, senza piegare lo sfondo.
- I menu a tendina e le caselle di sistema non hanno ancora il vetro.
- La finestra di Windows è provata in un ambiente simulato (Wine), non ancora su un PC vero.
- Su computer molto lenti la piega di card e bottoni in vista può riposare per la sessione: resta il vetro disegnato, con gli stessi colori.


## 1.0.0.79

Niente giochi nuovi: il Vault protegge di più, un download è finito solo se il file si apre, e il vetro non ha più difetti sotto la mano.

### Vetro, cursori e barra laterale

- **La goccia di vetro resta anche da ferma**, su ogni barra e su ogni bottone scelto: prima si vedeva solo mentre si muoveva.
- **Via la luce che seguiva il mouse.** Resta la lente sul bottone premuto.
- **Barra laterale:** la goccia va dritta alla voce, sempre della stessa misura, senza finire negli spazi tra i gruppi. Niente più lente storta che piegava le icone e le righe vicine. Passarci sopra col mouse non carica più tutte le pagine.
- **Cursori:** la goccia sta sotto il dito dal primo istante e la maniglia non torna più indietro.

### Media Downloader

- **Un download diretto è «completato» solo se dentro c'è un video o un suono.** Prima bastava che arrivasse qualcosa: una pagina con il nome di un film passava per buona. Ora lo dice, e il file sbagliato non resta.
- **Solo l'audio di un video muto:** prima salvava il video e diceva «completato». Ora l'audio non viene offerto, e se manca lo dice.
- **TikTok, solo audio:** ora è il suono del video in un vero MP3. Prima era il file della canzone, spesso più corto, e in un altro formato.
- **X:** si può salvare anche solo l'audio di un video.

### Private Vault

- **Categorie, cartelle ed etichette sono cifrate** come il resto. Le voci che hai già si sistemano da sole alla prima apertura.
- **Si blocca davvero allo scadere del tempo**, anche se nessuno tocca NEXUS: prima la chiave restava in memoria fino al comando dopo.
- **Quello che cancelli viene sovrascritto** nel database, e anche il suo diario viene svuotato.
- **Ogni copia viene riletta e confrontata** prima di dire che è fatta. Una voce o una pagina rovinata non ferma più tutta la copia: viene detto cosa manca.
- **Il ripristino recupera le voci rovinate qui**, se nella copia sono sane.
- Cambiare la password principale ha gli stessi freni ai tentativi dello sblocco.

### Prove

- Motore: prove nuove per tutto quello che sta in «Private Vault» e per i file che non si aprono.
- **Corretto un errore delle prove:** `sliders` credeva di girare in più temi e vedeva sempre Glassmorphism scuro. Ora mette davvero il tema e si ferma se non c'è.
- `sites` prova i siti veri da GitHub e dice quali funzionano e quali rifiutano quel computer.
- Nuovo registro dei difetti, dei limiti e dei prossimi passi: [`documentation/QUALITY.md`](documentation/QUALITY.md).

## 1.0.0.78

Ogni bottone è di vetro, la luce segue la mano, e il Vault risponde a ogni tasto.

### Bottoni e luce

- **Ogni bottone dell'app è un pezzo di vetro**, nei quattro temi, chiaro e scuro: bordo che prende la luce, corpo che ha spessore. Nel tema Gold è metallo lucido, senza vetro. Vale anche per i bottoni fatti domani.
- **Una luce piccola segue il mouse**, al posto di quella enorme sullo sfondo. In viaggio si allunga come una goccia; sopra un bottone prende la sua forma e lo accende da dentro.
- **Il bottone premuto sta in una lente** che piega i bordi e segue un po' il dito.
- **Living Art non si illumina più** quando ci passi sopra il mouse: solo il bordo prende un filo di luce.

### Private Vault

- **La password si scrive con perle di vetro**, una per carattere, che non dicono mai quale. Ogni tasto manda una scintilla sul quadrante, accende una tacca e preme il lucchetto.
- Password sbagliata: le perle cadono. Giusta: volano nel lucchetto.
- Avvisa se il blocco delle maiuscole è acceso. Il quadrante ora gira attorno al suo centro.

### Dynamic Island

- **Una luce corre lungo il bordo** e dice a che punto è il lavoro; quando finisce fa il giro completo, verde o rossa.
- Con più cose in corso, tirala di lato o usa la rotella per passare dall'una all'altra. Le cifre rotolano e l'isola si piega verso il mouse.

### System Cleaner

- **Non cerca più da solo:** parte quando premi «Start searching», anche per i doppioni.

### Prove

- Nuova: `hand` (bottoni di tutte le pagine, luce, lente, Living Art, perle). `island` e `clean_real` provano le novità.

## 1.0.0.77

Video e suono insieme, VLC senza scatti, e una goccia di vetro su ogni cursore.

### Video

- **Suono e immagini insieme nel player di NEXUS.** Misura quanto le immagini arrivano in ritardo e fa aspettare il suono altrettanto. Con l'orologino nella barra si regola anche a mano, da 0 a 500 millesimi: resta così per i video dopo.
- **Mentre un video va, dietro non si muove niente:** sfocature, animazioni e Living Art si fermano e il video ha tutto il computer per sé.
- I comandi del player non spariscono più mentre tieni un cursore o regoli il suono.
- **VLC.** «Open in your player», quando il programma dei video è VLC, lo apre con la decodifica sul processore e un secondo e mezzo di riserva, solo per quella volta: le sue impostazioni non cambiano.
- I video resi fluidi hanno sempre un passo costante, per ogni sito, con un fotogramma intero dove serve per saltare avanti, anche fatti con la scheda NVIDIA o Intel.

### Goccia di vetro

- **Su ogni barra e ogni cursore dell'app:** Impostazioni, editor di immagini, password, filigrana, taglio dei video, confronti, volume e tempo del player. È una sola per tutta la finestra: anche un cursore fatto domani ce l'ha.
- **Non resta più a metà tra due voci.** La goccia e la voce scelta sono un pezzo solo, seguono la mano, non superano la barra e si fermano esattamente sulla parola, anche con il computer lento, due clic di fila o il mouse lasciato fuori.
- Tema Gold: senza vetro, come sempre. Con le animazioni spente non c'è.

### Cambio di strumento

- **Vetro e sfondo pronti dal primo istante.** Prima il vetro compariva dopo un quarto di secondo, perché tutta la pagina entrava in trasparenza. Gli sfondi degli altri strumenti sono già letti prima di aprirli.

### Prove

- Nuove: `sliders` (ogni barra, fotogramma per fotogramma) e `drops_real` (i cursori che si vedono solo con un file aperto). `walls` prova anche il ritardo del suono.

## 1.0.0.76

Il tuo sfondo dietro a tutto, e vetro che piega davvero quello che c'è dietro.

### Sfondi

- **Impostazioni › Sfondo.** Un'immagine tua dietro a tutta l'app, oppure una diversa per ogni strumento: si scelgono o si trascinano lì, anche tante insieme, e restano pronte. Una pagina senza uno sfondo suo mostra quello di tutte.
- Quattro sfondi già pronti di onde di vetro (Dusk, Lagoon, Copper, Steel) e sette di soli colori. Velo e sfocatura si regolano.
- **Le parole si leggono sempre:** NEXUS guarda quanto è chiara l'immagine e aggiunge da solo il velo che manca, scuro nei temi scuri e chiaro in quelli chiari. Le immagini vengono copiate in NEXUS e non escono dal computer.

### Vetro liquido

- **Sopra uno sfondo tuo tutti i riquadri del tema Glassmorphism sono lenti:** piatti al centro, e sul bordo e negli angoli piegano quello che passa dietro, con la luce sullo spigolo. Anche la barra laterale. Barra in alto, menu e comandi del player piegano di più di prima.
- **Una goccia di vetro** porta la scelta da una scheda all'altra e piega le parole mentre passa; la stessa goccia sta sotto la mano sui cursori.
- Impostazioni › Aspetto › Liquid glass: Auto, Strong, Soft, Off. In Auto, se il computer rallenta, i riquadri tornano vetro semplice da soli. Il tema Gold resta senza sfocature.

### Living Art

- **Rifatta: solo un riquadro 3D con gli angoli tondi.** Via il cerchio, gli anelli, l'ora, la data e i nomi. Si inclina verso il puntatore come una lastra di vetro. Tre misure (piccola, media, grande) dalle Impostazioni o dal widget, e con l'angolo qualsiasi altra; la Home richiude i buchi da sola. Un tocco la apre a tutta finestra.

### Corretto

- **Il player interno che restava senza audio.** Se il suono smette di arrivare mentre le immagini vanno avanti, il player fa da solo il piccolo salto che lo riporta. E l'audio dei video resi fluidi viene riscritto senza buchi.
- **I video resi fluidi non pesano più dieci volte tanto.** Nella 1.0.0.75 un TikTok da 8,8 MB poteva diventare di 131 MB: ora c'è un tetto legato al file di partenza, anche con la scheda grafica.
- **Riquadri invisibili nella Home.** Con alcune misure della finestra «In progress» e «Private Vault» restavano vuoti: adesso si vedono sempre.
- Il pannello delle opzioni di un widget non copre più la barra in basso quando si apre a sinistra.
- Prova nuova: `walls` (sfondi, contrasto, vetro, misure di Living Art, player). Il peso dei video è in `smooth.rs`.

## 1.0.0.75

Media Downloader corretto, su ogni sito.

- **I video non vanno più a scatti.** TikTok e altri siti danno spesso la versione migliore in HEVC, VP9 o AV1, o con fotogrammi a ritmo irregolare, e NEXUS la salvava senza guardarla. Adesso ogni video scaricato viene controllato: se serve diventa H.264 con un fotogramma a ogni battito, con la scheda grafica quando c'è, e l'audio AAC o MP3 resta lo stesso. Nella coda si legge "Making it play smoothly". Un video già buono non viene toccato, nemmeno di un byte. Restano com'erano gli HDR, i film oltre i 20 minuti e quelli lunghi e grandi.
- **Alla fine compare il sito giusto.** Ogni video finiva su uno schermo rosso con il triangolo, che sembrava YouTube. Ora TikTok, Instagram, Facebook, X e YouTube hanno il loro logo, i loro colori e la forma del loro schermo; gli altri siti hanno una freccia, e l'audio una nota.
- **I TikTok di sole foto** si salvano come foto, con la loro musica. Prima uscivano come un video senza immagini.
- Prove nuove: video HEVC e irregolari scaricati per intero (`media_api`), il logo di ogni sito (`moves`), i casi del motore (`smooth.rs`).

## 1.0.0.74

Solo movimento. Nessuna funzione cambiata: **193 animazioni e transizioni nuove**, ognuna con il suo nome e il suo carattere. Muovono solo quello che la scheda grafica sposta da sola, partono una volta e poi stanno ferme. Con le animazioni spente non ne parte nessuna.

### Private Vault

- **Il portello.** Il quadrante cresce e diventa una porta rotonda d'acciaio: la ruota gira, gli anelli vanno uno contro l'altro, dodici perni rientrano, il portello ruota sul cardine con il suo spessore e si passa attraverso l'apertura. Chiudendo succede il contrario e il portello torna a essere il quadrante. Quello che c'era dentro sparisce prima, e si può già scrivere la password.
- **I documenti si girano davvero.** Hanno uno spessore, un'ombra che si stacca dal tavolo e una luce che ci passa sopra. Si possono prendere e girare con la mano, da una parte o dall'altra: lasciati troppo presto ricadono, lanciati vanno dall'altra parte.
- **Le pagine si sfogliano** come in un libro, avanti e indietro, con il retro della carta. Le tessere arrivano come carte date in mano.

### Quando qualcosa finisce

- **Dodici scene in 3D**, con il file come oggetto vero e la sua estensione scritta sopra: il download cade nella luce su uno specchio d'acqua, la compressione è una pressa che batte tre volte (tanto quanto si è rimpicciolito davvero), la conversione gira dentro un cerchio e cambia formato, i fogli del PDF si riuniscono e prendono il timbro, il lucchetto si chiude in due metà, il link fa il giro della morte su un aereo di carta, lo sfondo si stacca come un adesivo. Poi l'isola se lo mangia.

### Home

- **I widget hanno un peso.** In mano pendono dal punto in cui li tieni; posati si schiacciano un po' e quelli intorno lo sentono, prima i vicini. Tirati a un'altra misura tremano come gelatina; tolti finiscono nel loro meno, con un po' di polvere.
- Le pagine della Home arrivano dal lato in cui stanno. Dentro i widget le lancette girano fino all'ora, le barre si riempiono, i giorni del mese si voltano.

### Tutta l'app

- **Ogni strumento entra a modo suo:** il PDF come una pagina, il Compressor schiacciato, NEXUS LIVE come una TV che si accende, NX COUNT come un foglio di calendario.
- Finestre, menu, avvisi, elenchi, schede, impostazioni e pagine vuote arrivano pezzo per pezzo, i primi uno dopo l'altro; un elenco lungo non fa aspettare.
- Fluidità misurata passando per tutti gli strumenti, senza scheda grafica: come la 1.0.0.73 (17 ms l'immagine tipica, 33 e 50–67 le più lente). Il calcolo degli stili costa circa il 18% in più.
- Prova nuova `qa/moves.mjs`: conta le transizioni nel codice e controlla che ognuna si veda partire.

## 1.0.0.73

Ogni strumento fa molto di più, e tutta l'app è più leggera. Una Home che si sistema da sola, NEXUS Security che legge, pulisce e controlla i file, e in ogni pagina le cose che mancavano davvero: tagliare un video, firmare un PDF, aprire un archivio, registrare un canale, studiare dai propri appunti, un codice a sei cifre che ti trova ovunque sei. Tutto resta sul computer: quello che chiede qualcosa a Internet lo dice prima e lo fa solo quando premi.

### Home

- **Un pulsante che mette tutto in ordine.** Prova molte disposizioni e tiene la migliore: niente buchi, bordi allineati, le cose che contano in alto. Quattro modi: la più bella, prima quello che usi di più, più roba possibile, per argomento. Premuto due volte non cambia niente.
- **Fino a nove pagine**, ognuna con il suo nome, l'icona, lo sfondo (anche una tua foto), l'altezza, lo spazio e gli angoli dei widget. Sei partenze pronte: Everyday, School, This computer, Files and media, Calm, Empty.
- **Widget nuovi e più liberi:** meteo, orologio, orologi del mondo, mese, orario di scuola, cose da fare (scrivi «matematica es. 5 domani» e va al suo giorno), note, foto, timer per studiare, una lettura sola del PC, rete, la domanda all'AI, la mail usa e getta. Ognuno si tira a qualunque misura, si duplica e si sposta in un'altra pagina.
- **Annulla e rifai** (Ctrl+Z, Ctrl+Y), e la galleria mostra i widget con i tuoi dati veri.
- Il meteo arriva da Open-Meteo e conosce solo la città che scegli, mai dove sei.

### NEXUS Security: quattro strumenti nuovi

- **Metadata: cosa dice di te un file.** Quando, con che cosa, chi e dove, poi tutto il resto. Foto (anche HEIC, AVIF e grezze), film, musica, PDF, Word, Excel, PowerPoint, archivi, testi. La città più vicina e la mappa funzionano senza Internet; le strade si chiedono solo se dici di sì. Quello che è scritto nel file e quello che NEXUS ha ricavato non si confondono mai.
- **Clean: una copia senza quello che scegli**, e la prova che non c'è più. L'immagine non viene ridisegnata: resta identica, punto per punto. L'originale non si tocca. Dopo aver scritto la copia NEXUS la rilegge da zero, confronta immagine, film, suono o testo, e cerca in tutto il file le parole che dovevano sparire.
- **Extract: quello che c'è dentro un file** (testo per pagina, tabelle, link, immagini, allegati, codici) **o una pagina pubblica del web.** Una visita sola, chiedendo prima al sito se è permesso (robots.txt), senza aggirare accessi né raccogliere indirizzi di persone, e mai dentro la tua rete.
- **AI check: segni, non sentenze.** Per testi, codice e immagini mostra gli indizi e quante volte ha sbagliato quando è stato misurato. Dice «verificato» solo se c'è un sigillo controllato (C2PA), e «non si può dire» quando non si può dire. Non basta mai per accusare qualcuno.
  - Misurato su raccolte mai viste prima. Testi inglesi: 15.175 di persone, 0,53% sbagliati; 25.983 di modelli, 24,7% trovati (ChatGPT 42%, GPT-4 35%, Claude 12%). Codice: 17.821 pezzi di persone, 0,57% sbagliati; 8.854 di modelli, 18% trovati. Immagini: 3.620 foto, nessuna sbagliata; 430 di modelli, 111 trovate. In italiano l'errore sulle persone è 1,0%. Quasi sempre, quindi, un testo di un modello **passa senza essere trovato**: il silenzio non vuol dire che l'ha scritto una persona.

### Media, film e musica

- **Media Downloader:** solo un pezzo del video, i sottotitoli (dentro il video o accanto), un file per ogni capitolo. Se lo spazio non basta lo dice prima di cominciare.
- **File Converter:** le forbici. Taglia, unisci, gira, cambia velocità e misura, fai una GIF, vedendo il film e la sua onda.
- **Compressor: «al massimo tot MB»** per film, immagini e PDF (per esempio per Discord). Il risultato viene misurato: se non ci sta, non ti viene dato come se ci stesse.
- **Compressor: gli archivi si aprono.** ZIP, 7Z, TAR, GZ, BZ2, XZ, anche con la password; RAR, ISO, CAB e archivi tagliati in pezzi se il PC ha 7-Zip o WinRAR (o, senza password, Windows 11). Guardi dentro prima, scegli anche solo qualche file, e un file rovinato non trascina con sé gli altri.
- **NEXUS LIVE:** registra un canale adesso o quando comincia un programma, guarda fino a quattro canali insieme, tienine uno in una finestrella mentre usi il resto, e si spegne da solo dopo un po' o alla fine del programma. I canali che una pagina non sa mostrare ora si vedono, e quando uno non va dice perché.

### Studio, documenti e immagini

- **NEXUS AI › Study:** appunti, un PDF o una foto diventano domande, una alla volta. Se scrivi «non so» ti spiega la risposta con parole semplici e la domanda torna più avanti; poi torna nel giorno in cui cominceresti a dimenticarla. Con un modello le domande sono migliori, senza funziona lo stesso.
- **NEXUS AI:** cerca dentro tutte le conversazioni, le legge ad alta voce, le salva in Word e PDF.
- **PDF Studio:** scrivi e firma sulla pagina (a mano, con la tastiera o da una foto), compila i moduli, evidenzia e copri, numera le pagine, metti o togli la password (AES-256). Un PDF chiuso chiede la password in ogni scheda.
- **Image Editor › Photo:** luce, colori, curva, filtri, taglio e raddrizzamento, anche su molte foto insieme. Le JPEG grandi si scrivono da 3 a 12 volte più in fretta, identiche.
- **Image Editor:** lo sfondo si toglie da molte foto di fila, con un pennello per correggere; nei poster ci sono modelli con il posto per le foto, e il poster ti aspetta anche dopo aver chiuso NEXUS.

### Codici, password e file

- **Un codice ti trova ovunque sei.** Se aspetti una mail su Temp Mail o un messaggio su un numero pubblico, il codice arriva nell'isola in qualunque strumento, con «Copia», e come notifica quando NEXUS è dietro. Se vuoi si copia da solo. Per un numero pubblico dici di chi è il codice («Discord») e gli altri messaggi restano fuori.
- **Private Vault:** i codici a sei cifre (2FA) da una chiave, un link, la foto del QR o tutti insieme da Google Authenticator; un controllo delle password (deboli, usate due volte, vecchie, trovate in furti noti: al servizio va solo un pezzo di cinque lettere dell'impronta); password fatte di parole; quelle di prima.
- **System Cleaner › Tidy e Rename:** una cartella in ordine per tipo, mese, anno o con regole tue, e molti file rinominati insieme. Prima lo vedi, poi si fa, e si può tornare indietro.
- **QR Studio:** eventi, messaggi, bonifici e codici a barre; molti insieme da una lista o una tabella, su fogli di etichette pronti da stampare. Legge anche i codici a barre, Aztec, Data Matrix e PDF417, anche da quello che c'è sullo schermo.
- **NX COUNT:** prende le date da un calendario, dai compleanni della rubrica, da una tabella, da un indirizzo o da un codice, e ne fa uscire un calendario con gli avvisi per il telefono.

### Rete e computer

- **Download Manager:** se la linea cade riprende da solo quando torna, senza ricominciare. Tutti i file di una pagina, da scegliere. Quale viene prima, e dove va.
- **Transfers:** molti file e cartelle in un link solo, con una password che qualunque browser sa aprire (chi tiene il file non può leggerlo). Aspetta la linea, e un file mandato si rimanda con un tocco. **Nearby:** file da e verso un telefono sulla stessa Wi-Fi, con un codice da inquadrare e niente da installare.
- **PC Analyzer:** la velocità vera di Internet e a che cosa basta, quanto sono consumati dischi e batteria, e un programma bloccato si chiude da lì.

### Tutta l'app

- **Ctrl+K sa fare 41 cose, dette come le diresti tu**, in italiano e in inglese: «firmare un pdf», «togli lo sfondo», «spegni il computer quando hai finito».
- **Da qualunque programma:** «Invia a › NEXUS» gli dà dei file, e quando torni ti propone quello che hai copiato (un link, dei file, un'immagine; mai le parole di un testo). In Settings › App si accende anche una combinazione di tasti che apre NEXUS da ovunque, per esempio Ctrl+Alt+N.
- **Incolla o lascia qualunque cosa ovunque:** file, cartelle, link, parole. Uno strumento che non sa che farsene lascia la scelta a te.
- **Le foto dell'iPhone (HEIC) si aprono ovunque arriva una foto:** File Converter (in JPG), Image Editor, Security, PDF Studio, QR Studio, Study, AI, Home e NX COUNT, dritte e con i colori giusti; così anche le scansioni TIFF. Le legge FFmpeg, che Media Downloader mette sul PC. Solo il Vault le rifiuta e dice perché: ne resterebbe per un attimo una copia aperta sul disco.
- **Quando ha finito** il computer può dormire, spegnersi o ibernarsi: vale solo per quella volta, con un minuto per dire di no, e mai mentre lo stai usando. Mentre lavora non si addormenta. Se c'è un gioco a schermo intero NEXUS si fa da parte.
- **Settings › Copies:** tutto NEXUS in un file solo, chiuso con una password: conti, cassaforte, conversazioni, elenchi, foto, impostazioni. A mano o da solo, e si rimette qui o su un altro computer.
- **Settings › Smoothness:** una prova di quindici secondi che conta le immagini che il tuo schermo mostra davvero, e dice se Windows lo ha lasciato a 60 quando potrebbe fare di più.
- **Il disco pieno viene visto prima e durante:** ogni lavoro lungo si ferma con una frase chiara e toglie il file a metà.
- Dal telefono non si arriva a quello che è solo del computer: la finestra, gli appunti e le copie di NEXUS.

### Fluidità

Misurata senza scheda grafica, con due processori soltanto, contro la 1.0.0.72. Su un PC vero lo dice la prova in Settings.

- **La finestra di Windows parte sulla scheda grafica veloce** quando il PC è alla corrente.
- **Disegni e scene 3D vanno alla velocità dello schermo che c'è** (60, 144, 200…): prima erano fermi a 30 o a 60. Living Art su uno schermo finto da 200 Hz: da 49 a 200 immagini al secondo. Se il computer non ce la fa saltano a passi regolari, mai a scatti.
- NX COUNT, muovendo il mouse: da 31–37 a 5,4–6,4 millisecondi per immagine. Vault da 6,4 a 2,8–3,3. Scrivere all'AI da 8,7 a 5,1. Passare per i 19 strumenti da 2.481 a 1.889 millisecondi. Trascinare un widget costa meno della metà.

### Corretto

- **NEXUS poteva fermarsi del tutto** se la finestra veniva stretta di colpo con Download Manager aperto (per esempio messa a un lato dello schermo): il grafico cercava all'infinito una misura che non c'era.
- **I messaggi dei numeri pubblici non venivano mai annunciati:** arrivavano, e la finestra non lo sapeva.
- **In una finestra stretta** la luce dietro la scheda scelta restava indietro quando le schede scorrono, i nomi lunghissimi uscivano dalle carte e in NX COUNT il pulsante copriva la ricerca.
- **Marocco, Canada, Cuba e Moldova:** l'ora è quella giusta alla fine del 2026 (il Marocco non ha più l'ora in più, parte del Canada non la cambia più).
- **Le foto WebP scattate in verticale** restavano coricate in Security › Hide e nell'Image Editor.
- **Nel tema NEXUS** le parole della pagina si leggevano attraverso i menu e i pannelli.
- Un'etichetta non preme più il pulsante che ha accanto.
- Una copia rimessa a posto non viene più riscritta da una pagina rimasta aperta.

### Da sapere

- Provato con i programmi di prova, su Linux e nella finestra di Windows in Wine. **Su un PC vero con Windows restano da vedere** le cose che solo Windows sa fare: la combinazione di tasti da un altro programma, «Invia a», spegnimento e ibernazione, il gioco a schermo intero, i RAR aperti da Windows, i file verso il telefono con il firewall acceso.

## 1.0.0.72

L'aggiornamento più grande di correzioni, con i crediti rifatti e il portafoglio dei documenti nel Vault. Difetti cercati apposta, uno strumento alla volta, e corretti con una prova che impedisce di tornare indietro. Database rotti, disco pieno, spina staccata, nomi impossibili, server che mentono, finestre minuscole, doppi clic. In più c'è tutto quello che era pronto per la 1.0.0.71, che non è uscita da sola: pagine più svelte, file lasciati ovunque, indietro e avanti, la barra delle applicazioni di Windows.

### Crediti: un film vero

- **Ogni passaggio è diverso e nasce da quello che unisce:** la stella ti passa accanto e la sua luce attraversa lo schermo; voli dietro a uno dei due mondi; la polvere degli anelli si stacca e diventa la galassia; e se ricominci, la galassia ricade nella stella.
- **Parole e pianeti seguono un orologio solo.** Prima ognuno aveva il suo e su un computer lento si separavano. Le parole che escono lasciano il posto a quelle che entrano, invece di sparire di colpo.
- **Pausa** (pulsante o barra spaziatrice). Con la finestra nascosta il film aspetta e riprende da lì. Se premi più volte di fila la telecamera cambia strada senza scatti.
- **Si apre in un terzo del tempo:** da 2,1 a 0,7 secondi, perché il 3D non si costruisce più due volte. Immagini in ritardo: dal 50% al 20% (misurato senza scheda grafica, cinque prove, mediana).
- Su un PC lento cala prima la nitidezza, a piccoli passi; senza 3D ci sono le stesse scene come foto che si sciolgono una nell'altra. Se Windows toglie la scheda grafica, il 3D torna da solo.
- Il pulsante per chiudere era a metà fuori dalla finestra, a sinistra. E le parole finivano sopra i pianeti.

### Private Vault: il portafoglio dei documenti

- **Le carte si girano davvero,** con un clic, Invio o F, anche nella lista. Premi a metà giro e tornano indietro. C'è sempre scritto quale lato vedi, e a che pagina sei.
- **Due tipi nuovi: permesso di soggiorno e OCI card.** Il modulo chiede solo quello che c'è scritto su quel documento (la Tessera Sanitaria non ha la data di rilascio, la OCI non scade); il resto si può aggiungere.
- Se manca il retro, girando la carta lo chiede. I documenti si vedono interi, senza bordi tagliati.
- La carta che premi si apre crescendo dal suo posto; ordinando o filtrando ognuna va al suo.
- **Il blocco nasconde tutto subito.** Prima aspettava la risposta del motore, e se il Vault si bloccava da solo un documento aperto poteva restare visibile fino a 5 secondi: ora 2.
- Con centinaia di documenti la lista resta svelta, e in memoria restano solo le immagini che servono.

### I tuoi dati

- **NEXUS si ripara da solo.** Se il file delle sue liste si rovina (un blackout, un disco che muore) prima non si apriva mai più, e su Windows non diceva nemmeno perché. Ora mette da parte il file rotto senza cancellarlo, riparte dalla copia di ieri e recupera riga per riga tutto quello che è ancora leggibile, cassaforte compresa.
- **Una copia al giorno**, controllata prima di essere tenuta: un database rovinato non prende mai il posto di quello buono.
- **Il disco non si riempie più fino in fondo.** Un download o un file più grande dello spazio libero viene fermato prima, dicendo quanto manca. Prima riempiva tutto e restava «in corso» per sempre.
- Un frammento di codice salvato due volte con lo stesso nome non cancella più il primo.
- **Telefono e computer aperti insieme non si annullano più a vicenda.** Cambiare tema dal telefono rimetteva com'erano prima le impostazioni appena cambiate sul PC (limite di velocità, blocco della cassaforte, animazioni). Ora si salva solo quello che cambia.
- **Cassaforte, password importate:** un elenco risalvato con Excel perdeva gli accenti (cioè la password), e la chiave dei codici a sei cifre spariva senza dirlo. Ora ci sono entrambi.
- **Un archivio che si gonfia** (pochi KB che diventano decine di GB) viene fermato prima di riempire il disco.

### File e download

- Il file prende **il nome vero** che manda il sito, non l'ultimo pezzo dell'indirizzo.
- Se al posto dell'archivio arriva una **pagina che chiede di accedere**, NEXUS lo dice invece di salvarla come `.zip`.
- **Nessun nome fa più danni:** emoji, malayalam, 250 lettere, `CON.txt` (vietato da Windows), a capo, e i caratteri invisibili che fanno sembrare `foto.jpg` un `.exe`. Una regola sola per download, conversioni, posta, file chiusi e codice.

### File strani o rovinati

- **Foto, film e PDF arrivati a metà:** prima NEXUS diceva «fatto» e basta. Ora fa quello che può e dice che l'originale è tagliato.
- GIF, WebP e PNG che si muovono: il Compressor non li riduce più a un'immagine ferma, e il Converter avverte che tiene solo il primo momento.
- Icone `.ico` normali, grigi trasparenti verso TIFF e immagini troppo lunghe per il WebP: funzionano, o dicono perché no. «CRC error», «EOCD» e «couldn't parse input» sono diventati frasi.
- **Security › Hide: un PDF A4 resta A4.** Usciva più grande di due terzi, e una seconda copia finiva in PDF Studio.
- Image Editor: una foto rovinata lasciava una cornice vuota, e in Poster Studio non succedeva proprio niente. Ora lo dice.
- **Liste IPTV:** `group-title="News, Italy"` rovinava il nome del canale, le accentate dei vecchi Windows diventavano `�`, e le guide `.xml.gz` non si aprivano.

### Messaggi che si capiscono

- Niente più `os error 32`, `error sending request for url` o `Query returned no rows`: «Questo file è aperto in un altro programma», «Il disco è pieno», e così via (in inglese, come il resto dell'app).
- **Gli errori di rete non mostrano più l'indirizzo.** In IPTV dentro c'erano il nome e la password dell'abbonamento.
- NEXUS AI riconosce di nuovo quando Ollama è spento.
- Se NEXUS non può partire lo dice in una finestra di Windows. E su un Linux senza certificati ora parte.
- **Date in una lingua sola:** la stessa frase usciva a volte «23 dicembre» e a volte «23 December».

### Pagine

- **Temp Mail e IPTV** non restano vuote mentre caricano, e l'errore di Temp Mail non finisce più sotto il bordo della finestra.
- **Temp Mail, mail che non si leggevano:** nei temi scuri le parole di molte mail erano quasi dello stesso colore dello sfondo (contrasto 1,2 invece di almeno 4,5) e i pulsanti perdevano il loro colore. Ora chi porta i propri colori sta su un foglio bianco, come negli altri programmi di posta; le righe che il mittente tiene nascoste non compaiono più in cima. Lo sfondo segue anche Apple Classic.
- Un indirizzo lungo non schiaccia più le linguette di Temp Mail; il nome di un processore lungo non esce dalla Home; titoli, mittenti, liste e cartelle lunghi finiscono con i puntini o vanno a capo.
- Con la finestra bassa o ingrandita il QR non copre più il modulo e il pulsante di NX COUNT non copre più la ricerca.
- **Un doppio clic non fa più le cose due volte** (cancellare un messaggio, rileggere una playlist).
- La pagina che si ferma per un errore ora dice cosa è successo e cosa no.
- **La finestra non resta più nera.** Bastava che un pezzo secondario non arrivasse (per esempio il telefono con la pagina aperta mentre NEXUS si aggiorna) e spariva tutto. Ora la pagina si rilegge da sola una volta, e se non basta lo spiega con un pulsante.
- **Una scelta su una barra (per esempio «Full / Less / Off») arrivava dopo il clic successivo** e poteva annullarlo; se cambiavi pagina subito, si perdeva.
- **Settings in una finestra stretta:** la barra delle sezioni era trasparente e le scritte si accavallavano.
- **Poster Studio a mezza finestra:** il poster era alto un dito.
- Nella Home i widget con un nome lungo o sul telefono perdevano l'ora.
- Transfers in una finestra stretta: la lista degli invii non si poteva raggiungere. Sul telefono «Cancel» era schiacciato in un cerchio. Impostazioni: i testi non si stringono più in una colonnina.
- Con centinaia di download la pagina si bloccava per quasi un secondo a ogni aggiornamento: ora si vedono i primi 40 e un pulsante per tutti.

### Ricerche

- Nei canali, nei QR e negli SMS `%` e `_` sono lettere come le altre, «città» trova «CITTÀ», e uno spazio nella ricerca dei QR non dà più errore.

### Più svelto

- **Cambiare strumento chiede meno al browser:** un quarto di ricalcoli della pagina in meno (302 → 226 per i 19 strumenti) e un quarto di tempo in meno per gli stili. A ogni clic rimisurava tutto più volte (barra laterale, linguette, numeri, barra del telefono nascosta): ora le misure si leggono quando cambiano davvero.
- **La Home compare prima (16%)** e a riposo lavora il 21% in meno. Living Art, crediti e logo arrivano dopo la prima schermata; la lente del vetro si calcola solo nel tema Glassmorphism.
- Misurato con Chrome su un computer senza scheda grafica, sei prove per versione, mediana.

### Lascia un file dove vuoi

- **Su qualsiasi pagina** NEXUS chiede cosa farne: togliere lo sfondo, convertire, fare un PDF, rimpicciolire, nascondere i dati, inviare. Vale anche per i link.
- Prima, su 11 pagine su 19, il file si apriva al posto di NEXUS.

### Tornare indietro, e la tastiera

- **Indietro e avanti:** i pulsanti laterali del mouse e Alt+← / Alt+→ vanno alla pagina di prima. Sotto una finestra aperta non si muove niente, così quello che hai scritto non si perde.
- **Ctrl+1…9** apre i primi nove strumenti, **Ctrl+,** le impostazioni, **?** mostra tutte le scorciatoie (si trovano anche con Ctrl+K).
- Nei gruppi di scelte (temi, scene, tipi di QR…) Tab entra una volta sola e le frecce passano da una all'altra.

### La finestra di Windows

- **Avanzamento sul pulsante della barra delle applicazioni** mentre qualcosa scarica, converte, comprime o si invia, anche con la finestra ridotta a icona.
- **Se la parte che disegna la pagina si blocca, NEXUS la riapre da solo.** Prima restava una finestra vuota.
- Ridotta a icona da 20 secondi, la pagina restituisce la memoria che può. Promemoria e conti continuano.
- **Chiudere la finestra durante un invio non lo interrompe più:** NEXUS finisce e poi si chiude.

### Un nome solo

- Ogni pagina si chiama come nella barra laterale, con la stessa icona. Se cambi il nome in Settings › Sidebar cambia anche il titolo.

### Altri difetti corretti

- Con **Apple Classic** la finestra si apriva nei colori di Glassmorphism; e altre tre combinazioni (NEXUS chiaro, Glassmorphism chiaro e scuro) partivano con un grigio sbagliato.
- In **Apple Classic chiaro** le voci scelte erano bianche su bianco: impostazioni, liste e alcuni pulsanti ora si vedono.
- Dieci disegni nelle pagine vuote arrivavano dall'angolo e uno restava lì.
- NX COUNT: senza 3D l'orologio della scuola era tagliato a metà; attorno alle cifre che girano restava un riquadro scuro.
- Il menu «…» spariva da sotto il mouse quando la riga si spostava: ora la segue.
- Un file convertito in un attimo non riceveva la bandierina.
- I pulsanti chiari avevano una forma diversa da quelli colorati accanto.
- Il tasto T nel Poster Studio era scritto sul pulsante e non faceva niente.
- Nessun testo sotto gli 11 px.
- Cleaner: con un nome utente lungo o con uno spazio Windows scrive la cartella temporanea in forma corta, e i file da pulire non venivano riconosciuti.
- Cassaforte: l'attesa dopo tre password sbagliate a volte durava zero secondi.
- NX COUNT: «12 days ago» nelle schede del passato era enorme e tagliato.
- Media Downloader: in una finestra stretta la barra dei siti usciva dal riquadro.
- Tenendo premuto un widget la Home saltava sotto il dito.

### Accessibilità e sicurezza

- Il controllo automatico (axe, WCAG 2.2 AA e buone pratiche) non trova più niente su nessuna delle 19 pagine; prima ogni pagina ne aveva almeno tre.
- L'app installata non può più essere messa dentro la pagina di un altro sito: il permesso serviva solo alle anteprime.

### Come è stata cercata

- 8.000 richieste assurde al motore, 75 file rovinati o strani passati in ogni formato (399 conversioni, ogni foto controllata angolo per angolo), 20 nomi impossibili per 11 operazioni, 1.500 date contro un secondo calcolo indipendente in 13 fusi orari, 19 pagine **e ogni loro scheda** con dati scomodi in 8 aspetti e 13 misure di finestra, ogni pagina tolta a turno per vedere cosa succede, 600 pulsanti premuti dai robot, 418 cambi di pagina per vedere se la memoria cresce (si ferma a 19 MB).
- Ogni modifica al motore ora si prova anche **su un Windows vero** (finestra compresa) prima della release, non solo alla fine.

## 1.0.0.70

L'aggiornamento più grande finora: un modulo nuovo, **NX COUNT**, i **DOCUMENTS** dentro il Private Vault, i **widget** nella Home, i file chiusi che si aprono **ovunque**, il Cleaner che libera spazio subito, crediti nello spazio e materiali nuovi in tutta l'app. La 1.0.0.70 non è uscita da sola: è tutta qui.

### Home: metti tutto dove vuoi

- **Ogni blocco si sposta,** non solo i widget: arte, prestazioni, download, vault, scorciatoie e file recenti. Tieni premuto (o *Arrange*) e tremano tutti; quello che prendi segue la mano, gli altri fanno posto.
- Restano dove li lasci, anche con spazi vuoti. L'angolo cambia la misura, il meno toglie, *Widgets* li rimette. Anche da tastiera.
- Le scorciatoie hanno tutti gli strumenti (mancavano Transfers, immagini e Security) e i nomi non sono più tagliati.

### NEXUS capisce cosa vuoi

- **Ctrl+K risponde:** "20% di 80", "10 km in miles", "verifica di storia 14 marzo 8:00" (e il conto alla rovescia è fatto), "nuova password", "blocca vault". Qualsiasi testo può diventare un codice QR.
- Trova gli strumenti anche con altre parole, in italiano o in inglese ("posta", "youtube", "pulizia"), e se sbagli una lettera. Quelli usati da poco sono i primi.
- **E adesso?** Un file finito propone il passo dopo: togliere lo sfondo, farne un PDF, renderlo più piccolo, chiuderlo con la password, inviarlo. Il file è già dentro lo strumento quando si apre. Lo stesso nella Home, quando lasci un file.

### Quando qualcosa finisce

- **Una piccola scena per ogni lavoro finito:** il ciak che si chiude per un video, la pressa che schiaccia il file quanto si è ridotto davvero, il foglio che si gira da PNG a JPG, il lucchetto che scatta, la polvere che sparisce. L'anello si chiude, una spunta, e vola nell'isola.
- **Un conto alla rovescia che arriva** prende tutta la finestra, con i fuochi d'artificio.
- Più cose insieme diventano una sola. Non blocca mai i clic. Si prova e si spegne in Settings › Appearance.

### PC Analyzer › Live

- **Il tuo PC come una mappa viva:** il processore al centro con due minuti di storia di ogni thread, i programmi che gli girano intorno (grandi se usano molta memoria, vicini se lavorano molto), memoria, scheda grafica, dischi e rete collegati da piste dove i dati scorrono quanto scorrono davvero.

### Film da TMDB

- Prima ancora di cercare vedi le **locandine dei prossimi film al cinema** nel tuo paese. La chiave si mette anche da Settings › Accounts.

### Dettagli di mare

- Dove prima girava una rotella ora c'è una **bussola** che cerca il nord; il progresso è **acqua con una barchetta** in cima; quando un file arriva, si alza una **bandierina** su un'isola. Se tieni un file sopra una pagina, l'acqua sale.
- Mostrano solo quello che succede davvero. Si spengono in Settings › Appearance.

### Piccole risposte ovunque

- L'icona *Copia* diventa una spunta, in ogni strumento. Interruttori, caselle e schede cedono sotto il dito; un campo sbagliato scuote la testa, una volta.

### Buco nero

- **Il disco di luce ora si vede su un PC vero:** con le schede grafiche di Windows spariva (e con lui mezza nebulosa) per un calcolo che solo la grafica di prova perdonava. Lo stesso difetto è tolto da aurora, crediti e sfera dell'AI, e una prova nuova lo cerca a ogni compilazione.
- Niente più puntini che brillano: poche stelle, calme, e il gas ha meno grana.

### Widget nella Home

- **Tre widget di NX COUNT, come su iPhone:** *Next up* (sceglie da solo l'evento più vicino, con la sua scena o la locandina; con la rotella vedi i successivi), *Ring* (i giorni che mancano dentro un anello) e *Coming up* (i prossimi in fila).
- **Si mettono dove vuoi:** tieni premuto e tremano; trascina per spostare, tira l'angolo per la misura (piccola, media, grande), il meno per togliere, un tocco per scegliere quale conto mostrare. Anche da tastiera.
- **Galleria** con l'anteprima fatta dai tuoi conti, dal pulsante Widgets.

### NX COUNT

- **Conti alla rovescia per i tuoi momenti:** compleanno, film, viaggio, anniversario, scuola, personale, personalizzato. Non è un calendario e non c'è niente di già scritto: solo le date che metti tu.
- **Ogni categoria ha la sua scena:** torta e palloncini, proiettore o locandina, aereo che avanza sulla rotta quanto è passata l'attesa, fedi, un sole che sale man mano che il giorno si avvicina. Oppure una tua foto, e sette palette.
- **Giorni, ore, minuti e secondi** letti dall'orologio vero: giusti anche dopo una sospensione, con ora legale, fusi orari, anni bisestili e fine mese.
- **Si ripete** ogni settimana, mese o anno. Per i compleanni mostra l'età solo se lo chiedi tu; per gli anniversari conta gli anni.
- **Viaggi** con partenza, ritorno e altre date.
- **Film da TMDB** con locandina, sfondo, data e regista: serve una tua chiave gratuita, che resta nel portachiavi. Senza chiave il film si scrive a mano.
- **Vista grande** a tutta finestra, con coriandoli per pochi secondi quando il momento arriva.
- **Promemoria** dentro NEXUS mentre è aperto, o al prossimo avvio. Se vuoi, anche come notifica del sistema, se il sistema lo permette.
- **Scuola:** vacanze, gite, verifiche e la prossima ricreazione, che torna ogni giorno di lezione; dice quanti giorni di lezione mancano (calendario dell'Emilia-Romagna 2026/27).
- **Due scene in 3D vero:** una clessidra che si svuota davvero con il tempo che passa e un viaggio per mare verso un'isola, di giorno e di notte.
- **Una riga sola:** scrivi "verifica di fisica venerdì alle 10" e il conto è pronto. Si trovano anche con Ctrl+K.
- Cerca, filtra, fissa in alto, riordina trascinando, duplica, vista a schede o elenco, immagini ferme.

### Private Vault › DOCUMENTS

- **I tuoi documenti nella cassaforte:** carta d'identità, passaporto, patente, tessera sanitaria, certificati, viaggio, assicurazione, altri. Fronte, retro e fino a 40 pagine, da foto o da PDF.
- **Cifrato tutto, anche i nomi:** titolo, tipo, persona, numero, date e immagini. Le immagini non passano mai da un file in chiaro e spariscono dalla finestra quando il vault si blocca.
- **Zoom** con rotella, doppio clic o due dita; ordine delle pagine trascinando; sostituisci, aggiungi, togli.
- **Gira il documento** come una tessera vera (F), ruotalo (R), ordinalo come preferisci.
- **Per persona e per tipo**, ricerca anche per numero, elenco di ciò che sta per scadere.
- **Scadenza in NX COUNT**, solo se confermi: passano solo un nome generico e la data. Se cambi la data il conto la segue; se elimini il documento sparisce.
- **Esporta** le immagini solo dopo un avviso: il file esportato non è più protetto.
- La copia del vault contiene anche i documenti. Le copie vecchie si ripristinano come prima.

### NEXUS Security: file chiusi che si aprono ovunque

- **"Opens anywhere":** il file chiuso è una sola pagina. Si apre in qualsiasi browser, su PC o telefono, senza NEXUS e senza internet: basta la password.
- **Protetto allo stesso modo:** stessa cifratura dei `.nxsafe` (XChaCha20-Poly1305, Argon2id). La pagina non può inviare niente, non lascia copie e si richiude da sola dopo dieci minuti. Un file modificato non si apre.
- Mostra foto, PDF, video e testo, salva i file e le cartelle in ZIP. NEXUS apre anche queste pagine.
- "Only in NEXUS" resta, per i file oltre 250 MB o se vuoi il massimo.

### System Cleaner

- **Libera spazio subito:** ciò che i programmi rifanno da soli (cache, file temporanei) è cancellato per sempre, non passa dal Cestino e NEXUS controlla che sia sparito davvero.
- **Dice perché qualcosa torna:** se Chrome o un altro programma è aperto e riscrive i suoi file, lo leggi, con il nome.
- I tuoi file vanno sempre nel Cestino. Una spunta manda lì tutto, come prima.

### Temp Mail e Temp Number

- **Temp Mail:** via il muro di testo sotto gli indirizzi. Al suo posto l'ultimo codice, pronto da copiare, e tre righe chiare: quanto resta la posta, quanto l'indirizzo, chi può leggerla.
- **Temp Number funziona dal primo clic:** "Pick one for me" dava errore finché non avevi aperto un paese a mano. Ora legge i siti e sceglie un numero dove i messaggi arrivano adesso; "Another number" ne dà sempre uno diverso.
- **Copia del numero** in ogni elenco e accanto ai messaggi. Gli errori dicono cosa fare.

### Dynamic Island e crediti

- **L'isola cambia misura da sola:** solo anello e tempo quando non c'è niente di nuovo, il nome quando arriva qualcosa o ci passi sopra, grande nell'ultimo minuto. Movimento più morbido.
- **Ora parla anche di** conti alla rovescia (ultima ora e momento), documenti che si cifrano, vault che si chiude, esportazioni.
- **Crediti:** un volo in 3D tra una stella, due pianeti, un gigante con gli anelli e una galassia.

### In tutta l'app

- **Cambio di strumento più fluido:** la pagina che lasci resta finché la nuova è pronta, e l'arte 3D parte dopo. Niente più vuoto in mezzo.
- **Arte 3D più leggera:** il dettaglio segue la grandezza a cui la vedi.
- **Buco nero:** via le stelle che luccicavano e il bianco bruciato.
- **Più leggibile, misurato su tutti e otto gli aspetti:** nel tema Classic il blu dei pulsanti, i testi grigi e i messaggi di stato arrivano almeno a 4,5:1; le iniziali dei mittenti in Temp Mail non sono più bianche su colori chiari.
- **Rispetta le scelte di Windows:** meno trasparenza (superfici piene, nessuna sfocatura), più contrasto, colori a contrasto elevato.
- **Nomi corti nella barra laterale:** AI, Security, IPTV, Transfers, Image Editor.

- **Vetro liquido:** nel tema Glassmorphism la barra in alto e i menu piegano ai bordi ciò che passa dietro, come un vetro spesso. Anche i comandi del player sopra un video.
- **Angoli come quelli di Apple:** la curva parte prima e non ha uno stacco con il lato. Schede, finestre, menu, icone.
- **Numeri che rotolano:** ogni cifra scorre al suo posto, come un contachilometri (percentuali, velocità, spazio).
- **Finestre nel tema Glassmorphism:** non si legge più il testo che sta dietro.

### Strumento per strumento

- **NEXUS AI:** nastri di luce girano intorno alla sfera nella chat vuota.
- **PC Analyzer:** le ventole partono quando la scheda grafica lavora e girano più veloci con il carico; all'apertura, e quando ci passi sopra, la luce corre sulle piste.
- **File Converter:** il file di partenza si svuota e quello nuovo si riempie, con la percentuale vera.
- **NEXUS Transfers:** un sonar intorno al file; l'arco è quanto è stato davvero inviato.
- **Download Manager:** un tachimetro per la velocità totale.
- **Private Vault:** con la password giusta la ruota gira, i chiavistelli rientrano, passa la luce e le due ante si aprono.
- **NEXUS Security:** una luce legge la pagina mentre cerca i dati privati.
- **NEXUS ImgWorkshop:** a sfondo tolto, un riflesso corre solo sul soggetto ritagliato.
- **System Cleaner:** la polvere gira verso il centro mentre i file vengono spostati.
- **PDF Studio:** le pagine arrivano una dopo l'altra come carte, e si inclinano quando le trascini.
- **Player:** la musica mostra la sua onda vera, letta dal file; cliccala per andare in quel punto.

### Correzioni

- **PC Analyzer sul telefono:** i core veloci erano righe schiacciate senza numero.

## 1.0.0.69

Grafica del Media Downloader rifatta da capo, player nuovo, e scene 3D più leggere.

### Media Downloader

- **Il palco del link è nuovo:** via i blocchi 3D sparsi, la griglia, i bordi al neon e le pillole. Al loro posto cinque schede in fila, una per sito: quello scelto o riconosciuto scorre al centro e tutte prendono la forma di ciò che pubblica (larga per YouTube, alta per TikTok). Sono sempre le stesse cinque, così ogni cambio è un solo movimento.
- **Mentre legge un link:** una luce passa sulle schede e gira intorno al campo.
- **Download:** la copertina vera sta sotto un vetro smerigliato che si ritira quanto è davvero arrivato. A file salvato si disegna una spunta e la copertina va nella Libreria. Tolta la barra con le figurine, che ripeteva la percentuale.
- **Colori:** un solo colore pieno per pulsante, una luce sola dietro le schede. Il riquadro "Skip sponsors" sta in una riga.
- Non usa più la scheda grafica con un disegno continuo: da fermo non lavora.

### Player

- **Video:** comandi in vetro sopra il film, che spariscono quando non ti muovi; tempo passato e tempo che manca.
- **Musica:** la copertina è la pagina, con la sua luce intorno; in pausa si fa più piccola.
- **Si apre dalla copertina** premuta nella Libreria e ci rientra quando lo chiudi.

### Living Art più leggera

- **Lupo:** da 1,3 milioni a 430 mila triangoli per immagine, circa metà del tempo di disegno.
- **Buco nero:** circa il 40% di tempo in meno. **Orologio:** circa il 15% in meno.
- **Tutte e tre:** 30 immagini al secondo quando la mano è altrove, tutte appena ci passi sopra; mai più punti di uno schermo Full HD; ombre ridisegnate una volta su due.

### In tutta l'app

- **Icone che si disegnano**, tratto dopo tratto: quella della pagina che apri, quella scelta nel menu, ogni spunta.
- **Finestre:** anche la prima apertura esce dal punto premuto (prima solo dalla seconda in poi).

## 1.0.0.68

Caccia ai bug su tutta l'app. Contiene anche il primo pezzo della 1.0.0.67, che non è mai uscita da sola.

### Correzioni del motore

- **Un errore interno non rompe più il resto:** prima un solo crash poteva lasciare fermi Temp Mail, Temp Number o l'intero database fino al riavvio. Ora quel comando risponde con un messaggio e il resto continua.
- **Lavori mai più bloccati:** conversioni, compressioni, download e invii che si fermano per un errore interno risultano falliti con il motivo, non "in corso" per sempre.
- **Download ripreso:** se nel frattempo il file sul server è cambiato, si ricomincia da capo invece di unire due metà diverse in un file rotto.
- **Download e file con lo stesso nome:** un file comparso durante il download non viene più sovrascritto, né cancellato se annulli.
- **Cartelle:** nelle Impostazioni serve il percorso completo; `Musica` da solo veniva creata accanto al programma.
- **NEXUS AI:** niente crash con lettere accentate nel tempo di memoria del modello, nei nomi dei modelli e nelle licenze; una risposta corretta dalla verifica arriva intera.
- Corretti altri tagli di testo a metà di una lettera (NEXUS LIVE, link dei media, colori di QR e PDF, domande di scienze).

### Correzioni visive

- **PC Analyzer:** ogni core torna leggibile con la sua percentuale; prima i core veloci erano righe schiacciate.
- **NEXUS AI:** in una finestra media l'elenco delle chat copriva il pulsante per chiuderlo. Ora si chiude con un clic fuori, con Esc o scegliendo una chat.
- **Azioni che non riescono:** ogni azione fatta a mano che fallisce dice il motivo (fissare una chat o cancellare un messaggio restavano muti).
- **Home:** la riga "10 cores, 4.0 GHz" non è più tagliata.
- **Living Art:** niente cerchio vuoto mentre un mondo 3D si prepara; gli storni fermi sono uno stormo, non un quadrato.
- **Transfers:** la scritta "Service" ha la misura delle altre.
- **Senza scheda grafica:** le animazioni 3D degli strumenti non partono, così la pagina non si blocca durante un download.

### Novità (primo pezzo della 1.0.0.67)

- **Living Art, mondi in 3D:** tre scene nuove. Il **lupo** cammina sulla neve sotto la fase vera della Luna, segue il puntatore e ulula al clic; il **buco nero** piega davvero la luce e inghiotte le stelle lanciate col clic; l'**orologio** segna l'ora giusta con ingranaggi dai rapporti reali e si smonta al clic.
- **Living Art a tutta finestra:** un clic sulla scena della Home la apre in grande; frecce per cambiare scena, Esc per tornare.
- **Compressor:** una pressa 3D schiaccia il file seguendo l'avanzamento vero e alla fine lo lascia alto quanto pesa adesso rispetto a prima.
- **Media Downloader:** la copertina si ricompone pezzo per pezzo, tanta quanta ne è arrivata, e alla fine vola nella Library.
- **Un solo sistema grafico:** 8 misure di testo, 4 pesi, 5 angoli, 4 durate, 3 curve e 3 molle per tutta l'app (`styles/tokens.css`).
- **PC lenti:** se il 3D va a scatti, gli strumenti tornano da soli al disegno piatto.

## 1.0.0.66

Versione di sole correzioni: nessun comportamento nuovo, nessun cambio di stile. È stata ricontrollata tutta l'app a 1440, 1024 e 390 px nei quattro temi, chiaro e scuro.

### Correzioni visive

- **PC Analyzer › Overview:** "10 (16 threads)" non finisce più sotto il selettore "All together / Core by core". Il selettore stava sulla stessa riga delle statistiche con un margine negativo: ora ha la sua riga, sotto le statistiche.
- **NEXUS ImgWorkshop a 390 px:** la card "Drop a picture" si impila come nelle pagine File (disegno sopra, testo e bottone sotto, centrati) invece di schiacciare il testo a una parola per riga sul bordo destro; la pagina non è più 33 px più larga dello schermo. La causa: la card condivisa si impila con le regole del contenitore `fw`, ma la radice di ImgWorkshop nominava il contenitore solo `iw`.
- **NEXUS Security a 390 px:** stessa correzione per "Drop a picture or a PDF"; la pagina non è più 26 px più larga dello schermo.
- **Temp Mail:** i link "Rules of the service" e "Powered by Mail.tm" sono alti 24 px come gli altri `.md-link` (erano 18: una regola della barra laterale azzerava la loro altezza minima).
- **NEXUS Security › Hide:** i campioni colore sono bersagli da 24 px (il disco colorato resta di 20 px).
- **Crediti:** il testo piccolo delle schede dei progetti open source è a 11 px, non più a 10,5 px.
- **Crediti in tema chiaro:** testi e riquadri tornano leggibili. Sullo sfondo chiaro restava il colore quasi bianco della vecchia regola della pagina, e si vedevano solo le etichette delle licenze; ora il testo usa il colore del tema chiaro (e l'anello del focus non è più bianco su bianco).

### Correzioni interne

- **Menu a tendina:** un menu lungo non può più uscire dal bordo inferiore della finestra: ha un'altezza massima con scorrimento e la posizione è limitata dentro lo schermo.
- **NEXUS AI:** l'errore dello strumento di calcolo mostra il messaggio vero, senza il nome interno dell'errore ("NexusRpcError: …").
- Controllo completo senza errori: tipi e build puliti, nessuna riga di errore nella console in nessuna delle 18 pagine, motore Rust e suoi test verdi senza modifiche.

### Per chi lavora al progetto

- **Arena, Claude e Antigravity** hanno le stesse regole in AGENTS.md: chi lavora dove, una AI alla volta, come si passa il lavoro.
- **I comandi funzionano anche su Windows** con `.\nexus.cmd` (Git per Windows e Node.js 24). GitHub li prova su un Windows vero (`windows-tools.yml`).

## 1.0.0.65

### Correzioni

- **Home:** la data sotto Living Art può occupare due righe quando il nome del giorno o del mese non entra, senza tagliare il testo.
- **Barra dei temi:** il menu è ancorato al bordo del gruppo di pulsanti e resta utilizzabile anche sui telefoni stretti.
- **Media Downloader:** il raggio degli angoli non riduce più le dimensioni dei pannelli sottili nei mondi 3D di YouTube e TikTok.
- **Demo › Crediti:** la versione mostrata proviene dal pacchetto in esecuzione, non dalla vecchia registrazione dei dati.
- **Demo › Settings:** il pulsante di ripristino recupera i valori iniziali invece di restituire quelli appena modificati.

### Per chi lavora al progetto

- **`./nexus deliver`**, comando nuovo: dopo una release verde porta qui il commit degli installer, controlla che la pagina Releases abbia i 4 file e porta `main` alla nuova versione, solo in avanti.
- **Il branch della sessione va sempre avanti.** `./nexus new` porta su `main` anche un branch vecchio, e `./nexus ship` non fa più il rebase su un branch che non parte da `main`: prima copiava i commit di `main` e `main` non poteva più andare avanti (è successo alla 1.0.0.65). ARENA.md, punto 2, spiega la release passo per passo.

## 1.0.0.64

### Novità

- **Living Art › Stardust è una galassia a spirale.** Prima era un cerchio quasi nero con pochi puntini. Ora:
  - due bracci fatti di migliaia di granelli, che girano intorno a un nucleo dorato (quelli vicini al centro più in fretta, come in una galassia vera);
  - stelle giovani azzurre lungo i bracci, nubi rosa dove nascono stelle, una nebbia tenue fra i bracci, stelle lontane e qualche stella cadente;
  - il puntatore attira la polvere come la gravità; un clic accende una supernova che si gonfia e si spegne.
  - Stardust si sceglie come le altre scene ed è nella prova `living` (niente scatti, mai nera).
- **Documentazione aggiornata alla versione attuale**, ogni pagina: AGENTS.md, ARENA.md (temi, Apple Classic, menu dei temi, layer di Tailwind, come si aggiunge una scena, orologio, test `security` e `imgworkshop`), README, ARCHITECTURE, la guida per costruire e installare (riscritta: era ferma alla 1.0.0), la mappa del codice e `.arena/PROGRESS.md` (la memoria di Arena, ferma alla 1.0.0.51).
- **Il foglio "README-FIRST-RUN" dentro i pacchetti** Windows e Linux è nuovo: elenca le 18 pagine e i quattro temi. Prima veniva copiato da un pacchetto della 1.0.0.41 e parlava ancora di tre temi. Ora sta in `scripts/first-run/`.

### Correzioni

- **Home: l'orologio non viene più tagliato.** L'ora andava a capo ("06:09" e sotto "PM" a metà) e copriva il nome del PC. Ora l'ora sta su una riga, la data sotto, e il nome del PC e il sistema si vedono di nuovo.

## 1.0.0.63

### Novità

- **Nuovo tema "Apple Classic"**, chiaro e scuro, come un'app del Mac:
  - grigi di sistema e il blu di macOS (#007AFF chiaro, #0A84FF scuro);
  - icone della barra laterale a linea e monocromatiche, con la selezione grigia e l'icona blu;
  - schede piatte con il bordo sottile, pulsanti con la riga sottile e un'ombra piccola, nessun bagliore;
  - grafici e anelli nei colori di sistema (blu, arancio, verde, giallo);
  - in Impostazioni › Aspetto ha il suo colore "Blu" come primo.
  - **I tre pallini della finestra (chiudi, riduci, ingrandisci) funzionano davvero**: chiudi rispetta l'impostazione "Keep running when I close the window". Compaiono solo nella finestra di NEXUS, non nel browser.
- **Media Downloader: YouTube e TikTok pieni di energia, senza esagerare.**
  - Tutto va a tempo su un battito (120 al minuto, più veloce mentre legge un link).
  - YouTube: rossi puliti invece del rosso mattone, la luce dello schermo dietro ogni video, un equalizzatore che salta sotto i video vicini, pulsanti play che girano intorno e altri che salgono come in una chat dal vivo.
  - TikTok: dietro ogni telefono le due copie ciano e rossa del logo, che si aprono a ogni battito; un disco che gira nell'angolo, flussi di cuori, il feed ai bordi.
  - Il motore 3D dà a questi due mondi colori più pieni e un bordo luminoso. L'arco di miniature della .62, che vicino alle scritte diventava una scia sbiadita, non c'è più.
- **Living Art: cinque scene nuove.**
  - **Koi pond**: lo stagno visto dall'alto, con cinque carpe (kohaku, showa, ogon, asagi, tancho) che piegano il corpo quando girano, ninfee e fiori di loto. Il puntatore attira i pesci; un clic butta il cibo e fa i cerchi nell'acqua.
  - **Humpback**: una megattera e il suo piccolo nell'oceano, con raggi di luce, plancton e bolle. Un clic è il suo canto.
  - **Starlings**: uno stormo di storni al tramonto che vola come una cosa sola. Il puntatore è un falco, un clic li spaventa tutti.
  - **Night forest**: pini nella nebbia, la luna, un cervo che bruca e alza la testa, lucciole che lampeggiano.
  - **Crystal**: forme di vetro in 3D (icosaedro, stella di Keplero, toro) con facce illuminate e piccoli cubi in orbita. Il puntatore le gira, un clic le trasforma nella prossima.
- **Widget orologio** sotto il Living Art della Home: l'ora e la data, aggiornate ogni minuto.

### Correzioni

- **Il menu dei temi usciva dallo schermo** in alto e copriva "Clean up" e "Arrange".
  - La causa era più grande del menu: con Tailwind 4 le sue classi stanno in un "layer" CSS, e ogni regola dell'app fuori dai layer le batteva tutte.
  - Ora tutto lo stile dell'app sta nello stesso layer delle classi, così torna a decidere la regola più precisa, come con Tailwind 3. Ho confrontato tutte le pagine prima e dopo: sono uguali.
  - Il menu ora ha uno sfondo pieno (non si legge più quello che c'è dietro) e una piccola anteprima di ogni tema.
- **Il lucchetto della cassaforte era fuori centro**, e con lui il contenuto di ogni anello di avanzamento dell'app: l'anello delle schede della Home (1.0.0.61) usava lo stesso nome di classe e ne toglieva la centratura. Ora ha un nome suo.
- In Impostazioni › Aspetto i quattro temi stanno su una riga.

## 1.0.0.62

### Novità

- **Tutto aggiornato all'ultima versione stabile.**
  - Interfaccia: React 19, Vite 8 (con Rolldown: la build passa da decine di secondi a circa 3), TypeScript 7 (il controllo dei tipi in poco più di 1 secondo), Tailwind CSS 4, pdf.js 6, framer-motion 15, lucide 1, three.js 0.187.
  - Motore: Rust edizione 2024, axum 0.8, reqwest 0.13 con rustls 0.23, rusqlite 0.44, sysinfo 0.40, zip 9, printpdf 0.14, lopdf 0.48, resvg 0.51, png 0.18, oxipng 10, quick-xml 0.43, i pacchetti di crittografia RustCrypto della nuova serie e rand 0.10.
  - GitHub: le azioni all'ultima versione e Node 24.
  - **La cassaforte e i file `.nxsafe` fatti prima si aprono come sempre**: stesso Argon2id e XChaCha20-Poly1305, con gli stessi parametri.
- **BG Remover usa la scheda grafica.** Con ONNX Runtime Web 1.21 e IMG.LY 1.7 il ritaglio va su WebGPU quando il computer ce l'ha, quindi dovrebbe metterci pochi secondi invece di 15 (qui l'ho potuto provare solo senza scheda grafica). Senza scheda grafica usa il processore, come prima.
- **Core del processore come su Mac.** Su Home e in PC Analyzer ogni core ha il suo piccolo grafico dell'ultimo minuto, come la Cronologia CPU di Monitoraggio Attività: barre che salgono dal basso, righe guida, il valore di adesso nell'angolo e il dettaglio passandoci sopra. Prima erano rettangoli pieni.
- **NEXUS Transfers** ha il titolo al centro della barra, come le altre pagine a finestra.
- **Ogni strumento ha la sua presentazione animata.** Le scene che si muovono una volta all'apertura e di nuovo quando ci passi sopra (prima solo in Convertitore, Compressore, PDF Studio, Media Downloader e NEXUS AI) adesso ci sono anche in:
  - **NEXUS Security**: Hide (sfocatura a quadretti, ricerca dei dati privati, PDF appiattito) e Lock (sigillo, Argon2id, file chiave);
  - **ImgWorkshop**: ritaglio, poster, titoli con l'AI, livelli;
  - **Transfers**: link, codice QR, scadenza;
  - **Download Manager**: pausa e ripresa, limite di velocità, pulsante del browser;
  - **Temp Mail**, **Temp Number** e **NEXUS LIVE**.
  Cliccare una scena fa la cosa che mostra. A riposo è tutto fermo, come vuole il test "quiet".
- **Media Downloader: il download ha l'aspetto della piattaforma.**
  - Sotto il pulsante c'è una barra che si riempie con la percentuale vera, e lungo la barra viaggiano oggetti della piattaforma: fotogrammi con il tasto play per YouTube, note sdoppiate ciano e rosso per TikTok, anelli delle storie per Instagram, fumetti per Facebook, righe di post per X, pacchetti per gli altri siti.
  - Vanno più veloci quando il download è più veloce. Se la dimensione non si conosce ancora seguono una luce che scorre. All'arrivo c'è un piccolo scoppio.
  - L'animazione si ferma da sola appena non c'è più niente da mostrare.
  - Anche gli anelli della coda prendono il colore della piattaforma.
- **Mondi 3D di YouTube e TikTok più ricchi.**
  - YouTube: dietro i video ora scorre un arco di miniature "a seguire".
  - TikTok: ai bordi salgono due colonne di feed, e dai telefoni volano cuori come nelle dirette.
  - Il centro resta libero per il testo.

### Correzioni

- I messaggi di errore di rete dicono di nuovo il motivo vero (per esempio "refusing to follow redirect into a private address"), non solo "error following redirect".

## 1.0.0.61

### Novità

- **NEXUS ImgWorkshop**, nella barra laterale sotto NEXUS Transfers. Due schede:
  - **BG Remover.** Trascini o incolli una foto e lo sfondo sparisce sul computer, in un Web Worker, quindi la finestra non si blocca. Usa il modello IMG.LY (small, 8 bit, 42 MB: quello medio faceva superare i 100 MB che GitHub accetta per file) con ONNX Runtime, **dentro l'app**: niente viene scaricato da internet.
    - Cursore prima/dopo come in Foto. Puoi vedere il risultato su trasparente, bianco, nero o un colore.
    - Bottoni **Export PNG**, **Copy** e **Send to Poster Studio**, che mette il ritaglio sulla tela.
  - **Poster Studio**, come Canva ma in stile Mac.
    - Testi, foto, rettangoli e cerchi. Trascini, ridimensioni e ruoti, con **guide magnetiche** che si agganciano ai bordi, al centro e agli altri livelli.
    - Pannello **Livelli** con nascondi e blocca, in avanti / indietro, duplica, allinea. **Annulla/Ripeti** (Ctrl+Z / Ctrl+Shift+Z).
    - Formati 1:1 post, 4:5, 9:16 storia, 16:9 miniatura, A4 poster e misure tue. Esporti in **PNG, JPG o PDF** alla misura piena, oppure copi negli appunti.
    - Su una foto della tela c'è **Remove its background**.
  - **Studio tipografico.** Descrivi lo stile ("bold 3D neon synthwave title") e **NEXUS AI** sceglie font, peso, spaziatura, gradiente, contorno, ombra, effetto e sfondo. Usa il modello locale o una delle tue AI, con le altre come riserva.
    - 12 stili pronti senza AI: Neon, Synthwave, 3D Pop, Chrome, Luxury, Editorial, Minimal, Brutal, Glitch, Script, Comic, Emboss.
    - Gli effetti (neon, 3D estruso, cromato, contorno, retro, glitch, rilievo) restano sul **testo modificabile**. **Make it a graphic layer** lo trasforma in un'immagine trasparente con tutti gli effetti.
    - 35 font gratuiti dentro l'app, solo 1,9 MB: niente Google, niente internet.
- **NEXUS Motion: tutta l'app si muove su molle vere**, come su Mac e iPhone. Le curve sono calcolate da una molla fisica e usate ovunque: cambio pagina (dal lato della barra laterale, con un filo di profondità), selezione della barra laterale, menu, fogli, pulsanti, icone.
- **Barra laterale stile Finder.** Righe più compatte, titoli delle sezioni come nel Finder, la selezione colorata con il tuo accento che scorre e si allunga un attimo mentre si sposta, icone che si sollevano al passaggio e fanno un piccolo rimbalzo quando le scegli.
- **Anelli tipo Attività sulla Home.** Processore, scheda grafica, memoria e disco hanno un anello colorato che si riempie con la molla al posto della barretta.

### GitHub

- **`main` è di nuovo l'ultima versione** (1.0.0.61). Ogni versione pubblicata ha anche il suo tag (`v1.0.0.45` … `v1.0.0.61`, creati dalla release su GitHub), quindi i vecchi branch `claude-1.0.0.4x/5x`, `arena-…` e `claude-arena-guide` non servono più e si possono togliere.
- **AGENTS.md e ARENA.md** spiegano ad Arena come non perdersi:
  - lavorare sul branch della sessione e portarlo in pari con `main`;
  - tenere la memoria in `.arena/PROGRESS.md`;
  - usare `gh api` (REST), perché GraphQL è bloccato;
  - usare le molle di NEXUS Motion;
  - dove sono ImgWorkshop e Security.

## 1.0.0.60

### Novità

- **NEXUS Security**, nella barra laterale subito sotto PDF Studio. Due parti:
  - **Hide** (come Flameshot). Apri una foto o un PDF, trascina sopra quello che vuoi nascondere.
    - Strumenti: **Blur**, **Pixelate**, **Black out**, frecce, note colorate. Ci sono tre intensità, annulla e ripeti, sposta e ridimensiona, e le scorciatoie V B P X A T, Ctrl+Z, Ctrl+C, Ctrl+S e Canc.
    - **Find private details** legge la pagina sul computer e copre da solo e-mail, numeri di telefono e di carta, IBAN e codici fiscali. **Hide a word everywhere** copre una parola in tutte le pagine.
    - Il blur non si può togliere: la zona viene prima ridotta a pochi blocchi e poi sfocata.
    - **Copy** mette l'immagine negli appunti; **Save** crea una copia nuova. I PDF tornano **piatti**: ogni pagina diventa un'immagine, quindi il testo nascosto non si può più selezionare né copiare.
  - **Lock** (come Cryptomator, ma senza vault). Un file, tanti file o una cartella intera diventano un solo file `.nxsafe` che si apre solo con la password.
    - Dentro il file sono cifrati anche il nome e la forma della cartella.
    - Crittografia XChaCha20-Poly1305 a blocchi da 1 MB, con l'intestazione autenticata: se un byte viene cambiato, se manca un pezzo o se qualcuno aggiunge dati, il file non si apre.
    - Chiave da Argon2id con 256 MB e 4 passaggi: ogni tentativo costa a chi prova a indovinare un quarto di GB e circa un secondo.
    - Indicatore di forza della password, **Suggest a strong password** (24 caratteri, circa 150 bit, copiata subito) e un **file chiave** facoltativo come seconda chiave.
    - Trascina di nuovo il `.nxsafe` nella pagina per aprirlo. Una password sbagliata viene detta subito.
- **Impostazioni › Sidebar.** Trascina le pagine nell'ordine che vuoi, cambia il loro nome e sottotitolo, spostale in un'altra sezione, rinomina e riordina le sezioni. «Back to how NEXUS ships it» rimette tutto com'era.
- **Crediti nuovi.** Il finale è come la finestra «Informazioni» di un'app del Mac: icona, nome, versione, chi ha fatto cosa, e le librerie open source dentro NEXUS con a cosa servono e la loro licenza.

### Correzioni

- **Modelli Omni che «pensano» tolti.** I modelli Omni con thinking/reasoning impiegavano minuti a rispondere: non compaiono più nella lista di My AIs e, se li avevi scelti, spariscono dal menu dei modelli.

## 1.0.0.59

### Novità

- **Animazioni in Converter, Compressor e PDF Studio.**
  - La pagina entra a strati, come una finestra del Mac.
  - Le schede «Cosa si può fare» si inclinano in 3D verso il mouse, con un riflesso sul vetro, e la loro scena continua a muoversi finché ci stai sopra. Appena si apre la pagina i disegni fluttuano piano per qualche secondo, poi stanno fermi.
  - Quando trascini file sulla pagina, il disegno si alza e compare un bordo tratteggiato che pulsa.
  - Sulle righe in lavorazione scorre una luce; quando un file è pronto la riga si illumina e «Open» compare con un piccolo rimbalzo.
  - I formati si aprono uno dopo l'altro. Lo spazio risparmiato arriva con un rimbalzo. Le schede di PDF Studio cambiano scorrendo.
  - Con le animazioni spente nell'app resta tutto fermo; il tema Gold resta senza sfocatura.

### Correzioni

- **«NVIDIA2 answered 400 … DEGRADED function cannot be invoked».** NVIDIA aveva messo fuori servizio il modello scelto (nemotron-3-ultra-550b). Ora:
  - se il modello scelto non risponde prima di scrivere, rispondono gli altri modelli che hai scelto in My AIs, uno dopo l'altro (anche in Humanizer);
  - al posto del JSON grezzo appare «nemotron-3-ultra-550b is out of service at NVIDIA2 right now. Choose another model.».

## 1.0.0.58

### Novità

- **Humanizer › Human** (ora è la scelta di default). Riscrive tutto il testo con parole nuove, come lo scriverebbe a mano una persona, per i siti che cercano testo scritto da AI.
  - Frasi di lunghezza molto diversa, paragrafi irregolari, parole meno scontate, niente frasi fatte («fondamentale», «svolge un ruolo», «in conclusione»…), niente trattini lunghi né liste di tre.
  - Modello più creativo (temperatura 0.9 invece di 0.2).
  - Dopo ogni parte NEXUS misura quanto sembra ancora scritta da una macchina. Se serve, la riscrive ancora (fino a 3 passaggi) dicendo al modello cosa non va, e tiene la versione migliore che lascia intatti numeri, nomi, link e citazioni.
  - Nel risultato vedi **AI signals prima → dopo**: è una stima di NEXUS (ritmo e frasi fatte), non il punteggio di un sito, che può essere diverso.
- Full e Light restano per correggere senza riscrivere.

## 1.0.0.57

### Novità

- **Agent AI tolta del tutto.** Via Chat, Agent, Nexus Workflow, Team, video 2D, collegamento GitHub e i loro dati (lavori, squadre, statistiche). I vecchi link `#agents` aprono NEXUS AI.
- **Le mie AI dentro NEXUS AI** (menu ⋯ › My AIs, oppure Settings › My AIs). Aggiungi un servizio con la sua chiave API (NVIDIA, OpenRouter, Groq, Mistral, Gemini o un indirizzo compatibile OpenAI), cerca tra i suoi modelli e scegli quelli che vuoi: compaiono nel menu dei modelli in alto, sotto **My AIs**, e rispondono parola per parola. La chiave resta nel portachiavi del computer e non torna mai nella pagina. Le chiavi già salvate per Agent AI restano.
- **Stile Mac.** Barra laterale traslucida e righe come nel Finder, barra in alto sottile, e le impostazioni di NEXUS AI fatte come Impostazioni di Sistema: elenco a sinistra con le icone colorate, pagina a destra.
- **Humanizer più facile da trovare**: anche nel menu ⋯ di NEXUS AI, oltre al pulsante accanto a dove scrivi e su ogni risposta.

### Correzioni

- **Humanizer funziona di nuovo.** Con **Best for each question** (Auto) non c'era un modello scelto e Humanizer diceva sempre "Open AI settings…". Ora usa il primo modello installato in Ollama, oppure la tua AI se l'hai scelta in alto.
  - Dice il motivo vero: Ollama spento, modello non installato, tempo scaduto, chiave rifiutata, codice di errore.
  - Accetta anche le risposte dentro ```json, con il ragionamento o con il testo semplice. Fino a 5 minuti per parte invece di 3.

## 1.0.0.56

### Novità

- **Nexus Workflow più veloce, senza nessuno fermo.**
  - Mentre il Planner fa il piano, un Researcher legge subito l'obiettivo e il repository e prepara un **brief per la squadra**, che arriva a tutti i passi.
  - **Planner con riserva**: se il Planner non ha finito in 12 secondi, un modello di un'altra famiglia fa il piano anche lui, e si usa il primo piano valido. L'altra richiesta si ferma.
  - **Double check e revisori in contemporanea**: i due lavoratori e i due revisori lavorano insieme, non uno dopo l'altro. Anche il controllo finale della risposta.
  - **4 passi insieme** invece di 3. Il Planner prepara passi indipendenti e mette nella lista ogni file da leggere, così i lavoratori non devono chiederli dopo.
- **Vista del lavoro in tempo reale.** Aggiornamento ogni 0,35 s e orologio che scorre. **Now**: chi lavora e su cosa, con il tempo che corre. Una riga con un pallino colorato per ogni passo (in attesa, al lavoro, in revisione, passato, fallito). Sulle schede il tempo della chiamata in corso, chi lavora in evidenza e chi aspetta attenuato. Su ogni passo le facce degli agenti che ci lavorano. L'attività è aperta da subito, e il lavoro è nella lista appena parte.
- **Cambia modello mentre lavora.** Su ogni scheda c'è **Change model**: la chiamata bloccata si ferma e lo stesso lavoro riparte subito con il nuovo modello. Il pulsante si accende da solo quando un modello non risponde, sta riprovando o lavora da più di un minuto.
- **Più posti nel Team**: Second coder, Second researcher e Second writer, spenti finché non gli dai un modello. I passi dello stesso tipo se li dividono a turno. Una squadra può avere fino a 12 agenti.
- **Scelta automatica che impara.** Multibrain ricorda per ogni modello quante volte risponde, quante fallisce e quanto ci mette. Chi fallisce spesso scende, e per Researcher e Writer (che fanno tanti passi) sceglie il modello forte e veloce, non il gigante lento. Riconosce le famiglie recenti (kimi-k3, glm-5, deepseek, qwen3, gemini, grok, claude, gpt-5) e dà un po' meno punti ai modelli ":free".
- **Continua anche se chiudi la finestra.** Finché la squadra o l'Agent lavorano, NEXUS resta accanto all'orologio e si chiude da solo alla fine. Il telefono collegato vede il lavoro dal vivo. Un lavoro interrotto perché NEXUS è stato chiuso davvero viene segnato "Interrupted", non resta su "Planning" per sempre.

### Correzioni

- **Un modello che non risponde non blocca più tutto.** Prima un lavoratore muto (per esempio kimi su NVIDIA2) faceva fallire l'intero passo, anche se l'altro lavoratore aveva finito, e tutti i passi dopo restavano bloccati. Ora il passo va avanti con chi ha risposto (lavoratore o revisore), e il modello muto va in panchina per il resto del lavoro.
- **Ogni chiamata ha un limite di tempo**: circa 2 minuti, di più solo per file lunghi. Prima si aspettava fino a 4 minuti per tentativo, in silenzio. La scheda dice cosa succede ("NVIDIA2 did not answer in 2 min: trying again (2 of 3)") e perché non ha risposto.
- **Modelli che "pensano e non rispondono"**: se un modello di ragionamento usa tutto il limite per pensare, NEXUS gli dà più spazio e riprova subito.
- **Piano buttato per niente**: con 7 criteri o con file nuovi da creare nella lista dei file da leggere, il piano veniva rifatto da capo (un minuto in più). Ora NEXUS lo corregge da solo.

### Progetto

- Motore: `agents/run.rs` (`repair_plan`, `swap`, `member_now`, panchina, brief, planner di riserva, lavoratori e revisori con `join_all`); `agents/mod.rs` (`chat_with` con note e limite di tempo, statistiche dei modelli, `active_count`, `agents_run_swap`, lavori interrotti); `agents/multibrain.rs` (`ModelStat`, `learn`, `slowness`). Programma: Agent AI tra i lavori che tengono NEXUS acceso.
- Test: motore (piano corretto da solo, modello muto saltato e messo in panchina, cambio di modello a metà, scelta che impara) e `agents` (Now, riga dei passi, Change model, lavoro in lista da subito).

## 1.0.0.55

### Novità

- **Chat di Agent AI parola per parola.** La risposta compare mentre il modello la scrive, con un cursore alla fine, come in NEXUS AI. Il ragionamento del modello (`<think>` o reasoning a parte) resta nascosto. **Stop** tiene quello che era già scritto e chiude subito la richiesta al servizio. Un servizio che non manda a pezzi dà la risposta tutta insieme, come prima.
- **Scegli tu quale AI fa quale lavoro.** In Agent AI › Team, con Multibrain acceso, ogni lavoro ha il suo menu: **Automatic** (la scelta di NEXUS) oppure un modello che scegli tu, tra i tuoi modelli della Chat e quelli già nella squadra. I lavori sono: Planner, Researcher, Coder, Writer, Reviewer, Second reviewer, Double check (researcher e coder) e, per l'Agent, **Builder** e **Design reviewer**. Un lavoro spento (per esempio il secondo revisore) si accende scegliendogli un modello. Accanto c'è "Chosen by you", e **All automatic** rimette tutto com'era. Le scelte valgono per Nexus Workflow e per l'Agent.

### Progetto

- Nuovo `agents/chat.rs` (`chat_stream`, `chat_messages`) e `POST /api/agents/chat/stream` nel programma (NDJSON come NEXUS AI). Multibrain: `JOBS`, `apply_pins`, `pin_job`, comando `agents_team_pin`, `AutoTeam` con `slots`, `agent` e `pins`. L'Agent prende builder e revisore da lì.
- Test: motore (le scelte vincono, un lavoro mancante si aggiunge, un servizio tolto si ignora; ultimi 24 messaggi della chat) e `agents` (parole che arrivano una per volta, ragionamento nascosto, Stop che chiude anche il servizio, lavori scelti a mano e All automatic).

## 1.0.0.54

### Novità

- **Agent ↔ GitHub.** In Agent AI › Agent, sotto quello che l'agente ha costruito c'è **Send to GitHub**: scegli il repository (solo quelli dove il token può scrivere), il branch e il nome del file, vedi l'elenco dei file e solo quando premi **Open pull request** parte una pull request (il file e un README accanto, in un solo commit). Con **Open from GitHub** prendi un file HTML di un tuo repository, lo vedi girare, lo cambi con l'agente e con **Send back to GitHub** torna allo stesso file, senza README. NEXUS si ricorda l'ultimo repository.

### Correzioni

- **Pull request più veloci e sicure** (anche per Nexus Workflow): un solo commit per tutti i file, con circa 6 chiamate a GitHub invece di 2 per file. Se qualcosa si ferma a metà non resta un branch con metà dei file.
- **GitHub che si inceppa**: quando GitHub risponde 502, 503, 504 o 429, chiede di rallentare, o la rete salta un attimo, NEXUS riprova da solo (due volte, aspettando quanto dice GitHub). Se la pull request era già aperta, la riprende invece di dare errore.
- **Servizi AI che rifiutano la richiesta** (Agent, Chat e Nexus Workflow): con un limite di token troppo alto (per esempio Groq) NEXUS riprova con il limite che il servizio dice. Con i modelli di ragionamento di OpenAI usa `max_completion_tokens` e toglie `temperature`. Prima la costruzione si fermava con un errore.
- **Pagine lunghe tagliate**: se il modello si ferma a metà file per il suo limite di lunghezza, NEXUS chiede il resto (fino a tre volte) e lo unisce. Prima chiedeva di rimandare tutto e si tagliava di nuovo.
- **MP4 più veloce**: mentre un gruppo di fotogrammi va al motore, la pagina disegna già il successivo.
- Il test `agents` su GitHub falliva perché toccava l'app costruita mentre il riquadro stava ancora entrando: ora aspetta che sia caricata (l'anteprima lo dice) e riprova il tocco.

### Progetto

- `agents/github.rs`: `call` riprova da solo, `open_pull_request` usa la Git data API, `open_one` ritrova una pull request già aperta. `agents/build.rs`: `build_to_github`, `slug`, risposte tagliate. `agents/mod.rs`: `refusal_fix`. Nuovo `modules/agentai/GitHubSheets.tsx`.
- Test: motore (un 502 sull'albero viene riprovato, richieste rifiutate sistemate) e `agents` (Send to GitHub con un 502 riprovato, Open from GitHub e Send back allo stesso file, pagina tagliata e unita).

## 1.0.0.53

### Novità

- **Agent AI.** NEXUS Multibrain diventa **Agent AI**, con tre parti: **Chat**, **Agent** e **Nexus Workflow** (più Team, APIs e GitHub). Sul telefono la barra delle sezioni ora si vede e scorre di lato: prima mancava.
  - **Chat**: parli con i modelli dei tuoi servizi (NVIDIA, OpenRouter, Groq, Gemini, OpenAI, Ollama…). Nel catalogo il pulsante si chiama "Use in Chat". Sotto ogni risposta: "Build it" la passa all'Agent, "Give to Workflow" alla squadra.
  - **Agent**: scrivi cosa vuoi e un costruttore fa **un'app, un sito, un'interfaccia o un video 2D** in un solo file HTML che funziona senza internet, in stile Apple: font di sistema, vetro, chiaro e scuro, movimenti a molla solo con transform e opacità, telefono e computer. NEXUS controlla da solo il file (niente file presi da internet o chiamate di rete, tag e parentesi chiuse, niente "..." o TODO, per i video le regole della scena) e lo rimanda indietro; poi un **revisore di un'altra famiglia di modelli** lo controlla, e ricontrolla le correzioni. Il risultato gira subito in NEXUS, isolato (senza accesso a NEXUS e senza rete): se quando gira compare un errore, viene rimandato al costruttore da solo, una volta. Anteprima computer e telefono, "Save HTML" in Download › NEXUS Agent AI, e una casella per cambiare qualcosa.
  - **Video 2D da un prompt**: il costruttore anima una scena (16:9, 9:16 o 1:1, da 5 a 30 secondi) che disegna ogni fotogramma solo dal tempo, così la registrazione viene sempre uguale. La guardi, la fermi, scorri la linea del tempo, e **Make MP4** disegna ogni fotogramma e lo unisce in un MP4 H.264 con FFmpeg, sul computer, in Video NEXUS › Agent AI. L'avanzamento è il numero vero di fotogrammi. Senza FFmpeg, su Windows c'è il pulsante per installarlo.
  - **Nexus Workflow**: la squadra di prima (Multibrain automatico, revisori, GitHub con Approva), con lo stesso funzionamento.
- **NEXUS AI usa solo il modello del computer.** Tolti i modelli dei servizi dalla scelta del modello e la sezione "Online help": i modelli online stanno in Agent AI. Una scelta vecchia di un modello online torna da sola al modello del computer. Il pulsante con il cervello passa la domanda a Nexus Workflow.

### Progetto

- Nuovo `agents/build.rs` (costruttore, controlli, revisore, MP4) con i suoi test, `modules/agentai/` (Chat, Agent, stage), `public/stage.html` (la pagina isolata dove girano le creazioni e si disegnano i fotogrammi).
- Il test `agents` prova anche: NEXUS AI senza modelli online, una chat, un'app rimandata da NEXUS e dal revisore e poi usata nello stage, un errore a runtime corretto da solo, un video registrato in MP4 con tutti i fotogrammi.

## 1.0.0.52

### Novità

- **NEXUS Multibrain.** Nuova pagina subito dopo NEXUS AI: una squadra di AI lavora insieme su un obiettivo. Un pianificatore divide il lavoro in passi con criteri chiari di "fatto", i passi indipendenti girano insieme, e ogni risultato viene controllato dai **revisori** criterio per criterio: se manca qualcosa torna indietro con i problemi precisi (fino a 3 tentativi). NEXUS controlla da solo file vuoti, segnaposto come "...", JSON non valido, parentesi non chiuse e percorsi sbagliati. Un passo che non passa blocca quelli che dipendono da lui e la corsa finisce come **"Needs you"**, mai come fatta. Anche la risposta finale viene ricontrollata.
  - **Multibrain automatico** (predefinito): la squadra si forma da sola con i tuoi modelli. Il più forte pianifica, un modello per il codice scrive il codice, e i revisori sono di un'altra famiglia di modelli, così non hanno gli stessi punti ciechi. Con due o più modelli buoni ogni passo viene fatto due volte in modo indipendente ("double check") e si tiene il migliore. Se vuoi, puoi scegliere tu ogni agente.
  - **Le tue API**: NVIDIA, OpenRouter, Groq, Mistral, Google Gemini, OpenAI, xAI, DeepSeek, Together, Ollama o qualsiasi indirizzo compatibile con OpenAI. Un catalogo mostra i modelli di ogni servizio. Le chiavi restano nel portachiavi protetto, non compaiono mai nella pagina, e una chiave sbagliata non viene salvata.
  - **GitHub**: colleghi un token, sfogli repository, branch, file e issue, e passi un repository alla squadra, che legge i file che le servono. Le modifiche diventano una **pull request in bozza** su un branch nuovo, con il diff davanti, e partono **solo quando premi Approva**. Anche una issue nuova parte solo con Crea.
  - Tutto dal vivo: una scheda per agente (modello, stato, token, tempo, cosa sta facendo), la linea dei passi con i criteri spuntati, la risposta con i widget, Stop immediato.
- **NEXUS AI con le tue API.** Nel catalogo dei modelli premi "Use in NEXUS AI": quel modello compare nella scelta del modello della chat, accanto a quelli del computer, e risponde parola per parola, anche senza Ollama. Il pulsante con il cervello passa la domanda a NEXUS Multibrain.

### Tolto

- **Alias (addy.io).** La pagina torna a chiamarsi **Temp Mail** e fa solo l'email temporanea, come prima. La chiave di addy.io, se c'era, viene cancellata dal portachiavi.

## 1.0.0.51

### Novità

- **TempAlias.** La pagina Temp Mail si chiama TempAlias e ha due sezioni: Temp Mail, come prima, e **Alias**: indirizzi permanenti di addy.io che inoltrano alla tua email vera. Ne crei uno per sito e lo spegni con un tocco. La chiave di addy.io resta nel portachiavi protetto di NEXUS (Settings › Accounts).
- **NEXUS Transfers.** Nuova pagina, subito dopo Media Downloader: mandi un file (anche un download appena finito) con un link che scade. Fino a 1 GB con Litterbox, senza account (1, 12, 24 o 72 ore); oltre, fino a 3 GB e più, con Pixeldrain e la tua chiave. Avanzamento vero, Annulla, QR e link copiato da solo.
  - Chi riceve il link apre una pagina semplicissima, in italiano o inglese: un pulsante grande giusto per il suo telefono o computer ("Guarda", "Salva sull'iPhone", "Scarica"), "Apri in VLC" sull'iPhone, frasi chiare se il file è scaduto. La pagina va online su GitHub Pages quando il proprietario lo attiva; fino ad allora NEXUS condivide il link diretto.
- **NEXUS AI esperta in scienze e tecnica.** 42 strumenti esatti in 11 campi: equazioni fino al 4° grado, sistemi, derivate e integrali, frazioni; bilanciamento delle reazioni, moli, gas, pH, diluizioni, tavola periodica; legge di Ohm, resistenze, codice colori; moto, caduta libera, energia, onde, lenti, calore; ingranaggi, coppia e potenza, cilindri idraulici; spazio di frenata e consumi; sottoreti, porte, codici HTTP; CVSS, hash, JWT e forza della propria password (solo difesa); DNA; pianeti, Keplero, terremoti. Dati di riferimento con la loro fonte (CODATA, CIAAW, NASA, IANA, RFC). I numeri vengono dagli strumenti, la risposta segue lo schema dell'esperto e un **revisore senior** la rilegge prima di mostrarla ("Checked and corrected" quando corregge). Un esame di 202 domande controlla tutto a ogni build.
- **Widget nelle risposte.** NEXUS AI può disegnare grafici (linee, barre, punti) con la tabella dei valori, passaggi numerati, confronti, numeri grandi con il segno "checked", formule con i simboli spiegati, linee del tempo, circuiti di resistenze e molecole. Un widget scritto male diventa un normale blocco di codice.
- **Humanizer.** In NEXUS AI ("Humanize" nella barra e sotto ogni risposta, anche da Ctrl+K): riscrive un testo togliendo i segni tipici della scrittura AI, in italiano e in inglese, con il modello locale. Mostra cosa ha cambiato e perché, e avvisa se un numero, un link o una citazione è cambiato. Da blader/humanizer (MIT).
- **Media Downloader.** SponsorBlock toglie o segna sponsor, intro e promemoria dai video YouTube. gallery-dl (si installa da Behind the downloader, con impronta controllata) scarica tutte le foto e i video dei post e degli album pubblici; per i profili privati NEXUS lo dice e non entra.
- **Foto più leggere.** Compressor e Converter usano mozjpeg per i JPEG (dal 21% al 62% più piccoli nelle prove, con la stessa qualità misurata) e oxipng per ogni PNG finale, senza perdita.
- **PDF Studio › Searchable.** Un PDF scansionato o le foto di pagine diventano un PDF in cui cercare e copiare il testo; "Copy text" dà solo il testo. Il testo si legge sul computer (Tesseract, italiano e inglese), niente viene mandato fuori. Le pagine restano identiche, il testo sta sotto.
- **Crediti.** Tre ruoli (Idea and direction: Reison · Design and code: Arena AI × Claude · Assistants: ChatGPT, Gemini, Grok AI), loghi della stessa grandezza visiva, una sequenza in stile presentazione che si ferma sulla sfera di NEXUS, e i progetti open source usati.

### Corretto

- Il calcolo delle sottoreti IPv6 come `::1/128` non perdeva più i due punti iniziali.
- Barre di avanzamento e misuratori nel colore di NEXUS, non più verde e grigio; stati dei trasferimenti in parole ("Sending", "Ready") e date leggibili.

## 1.0.0.50

### Novità

- **TikTok nel Media Downloader più calmo.** Al posto di 144 barre che saltavano a tempo e 12 note in movimento, 4 video verticali come telefoni (2 nelle finestre strette), che non si coprono mai. Si muovono appena; ogni tanto uno viene "swipato": si gira verso l'alto su una molla e torna come il video seguente. Quando NEXUS legge un link gli swipe arrivano prima.

## 1.0.0.49

### Novità

- **NEXUS dall'iPhone.** In Settings, Phone, c'è un interruttore, spento di partenza. Acceso, NEXUS mostra un codice QR: lo inquadri con la fotocamera dell'iPhone e Safari apre NEXUS, collegato al computer attraverso il Wi-Fi di casa. Con "Aggiungi alla schermata Home" diventa un'icona che si apre a tutto schermo.
  - Entra solo un telefono abbinato: il codice vale una volta e per dieci minuti, poi il telefono tiene una chiave sua. Sul computer resta salvata solo l'impronta della chiave.
  - Settings elenca i telefoni abbinati; "Remove" ne chiude fuori uno all'istante. Spegnendo l'interruttore nessun telefono entra più, nemmeno con una connessione già aperta.
  - Un telefono non può abbinarne altri, e un sito diverso non può usare la chiave del telefono.
  - Sul telefono un video finito si apre nel lettore dell'iPhone e "Save to this phone" lo salva sull'iPhone. I file restano sul computer.
- **Fatta per l'iPhone**: un solo menu, la barra in basso con tutte le voci senza scorrere, lo spazio per la tacca e la barra Home, i campi che non fanno zoomare Safari, la casella di NEXUS AI ferma sopra la barra come in Messaggi, l'icona per la schermata Home.
- **YouTube nel Media Downloader**: al posto di 48 schede, 4 video (2 quando la finestra è stretta) che non si coprono mai. Ognuno si riproduce: la sua linea rossa si riempie, alla fine fa un giro su una molla e torna come il video seguente. Quando NEXUS legge un link vanno più veloci.

### Corretto

- Sullo schermo stretto di un telefono non compaiono più due menu insieme, e su Settings la barra in basso non illumina più "Vault".

### Progetto

- Nuovo test `phone`: porta chiusa, abbinamento, codice usato due volte, aspetto sul telefono, telefono rimosso, interruttore spento.

## 1.0.0.48

### Novità

- **Dynamic Island.** Download, conversioni, email, codici e messaggi stanno in una pillola in alto che si allarga, si divide in due e si richiude con molle vere. Mostra avanzamento, velocità e miniatura, mette in fila i messaggi per importanza e riunisce le raffiche. Si spegne nelle impostazioni, dove c'è anche una barra per provarla.
- **Tutta l'app in stile Apple**: menu a sinistra staccato dal bordo con piastrelle colorate, NEXUS AI, Vault, Temp Mail, Temp Number e QR Studio come finestre vere, con barra e colonne.
- **NEXUS AI ha un volto nuovo**: la sfera di vetro con la N. Si inclina verso il puntatore, e una luce le gira intorno solo mentre lavora davvero.
- **Media Downloader in 3D**: ogni piattaforma ha il suo mondo, disegnato dalla scheda grafica. Senza WebGL resta il disegno piatto.
- **Vault**: si apre come una schermata di accesso, con la ghiera che gira; le voci hanno una scheda vera con icona e colore.
- **QR Studio**: il codice si trasforma quadretto per quadretto mentre scrivi.
- **Crediti**: le icone crescono sotto il puntatore come nel Dock, con le luci che girano intorno, e rispondono al clic.

### Più veloce

- **Download con più connessioni** (fino a 8) quando il sito le accetta, con pausa e ripresa. Con un server di prova che limita ogni connessione: 2,6 secondi al posto di 10,5.
- **ZIP e PDF usano tutti i core**: con due core, 240 file in 19,7 secondi al posto di 38, e 14 foto in un PDF in 54 al posto di 107.
- Le librerie che lavorano di più (immagini, impronte, compressione) sono compilate per la velocità: ridurre una foto da 12 megapixel è circa sei volte più rapido.
- Un link già letto non viene letto una seconda volta quando premi Download.

### Corretto

- **Nel Vault non si perde più quello che stai scrivendo.** La scheda si chiudeva se selezionavi il testo e lasciavi il mouse fuori, o con un clic fuori dopo Ctrl+A. Ora, se c'è qualcosa di scritto, si chiude solo con i suoi pulsanti: né clic fuori, né Esc, né F5, né Ctrl+K. Vale per tutte le finestre dell'app dove si scrive, non per la ricerca. Anche scorrere conta come uso, quindi il Vault non si blocca mentre leggi.
- **NEXUS AI non resta più bloccata a pensare.** Se gira in tondo o pensa troppo, NEXUS la ferma e le fa scrivere la risposta dai suoi appunti. Il segno verde compare solo quando un calcolo ha controllato davvero la risposta, e i numeri vengono riconosciuti comunque siano scritti.
- NEXUS AI conta le lettere, rovescia le parole e calcola le date con uno strumento esatto, non a memoria.
- Un clic molto veloce dopo aver cambiato un'opzione non va più a vuoto.

### Progetto

- ARENA.md rinnovata: i file nuovi, i pezzi pronti da usare, gli errori già visti. Nuovo test `island`.
- **Mappa del codice** per qualsiasi AI: `AGENTS.md` dice cosa leggere, `documentation/CODE_MAP.md` descrive ogni file e ogni comando del motore e si rifà da sola a ogni `./nexus check`. Ogni file del motore dice in prima riga cos'è.
- `./nexus bump` cambia solo i pacchetti di NEXUS, non le librerie che per caso hanno lo stesso numero.

## 1.0.0.47

### Novità

- **Due schede grafiche, ognuna con i suoi numeri.** Sui portatili NEXUS mostrava il carico della grafica Intel con il nome e la temperatura della NVIDIA. Ora legge ogni scheda per conto suo, come Gestione attività: carico, tipo di lavoro (3D, calcolo, video), memoria, temperatura e programmi che la usano. Parte dalla scheda dedicata; nella Home e in PC Analyzer scegli quale vedere.
- **PC Analyzer con più disegni**: core veloci ed economici separati, mappa dei core negli ultimi due minuti, la memoria come mappa di chi la occupa, anelli per i motori grafici e per i dischi.
- **Presentazioni animate** in Media Downloader, NEXUS AI, PDF Studio, Compressor e Converter: una piccola scena per ogni cosa che sanno fare. Partono una volta, ripartono col puntatore e portano alla funzione.
- **Crediti rifatti**: 26.000 luci disegnate dalla scheda grafica scrivono il nome, che diventa solido, e seguono Arena e Claude fino alla fine. Punta un nome per vedere tutto quello che ha fatto.
- **Video convertiti dalla scheda grafica** quando c'è (NVIDIA, Intel o AMD), nelle qualità Balanced e High. NEXUS la prova prima di usarla, e se rifiuta un film lo converte il processore.

### Corretto

- **La Home non si sposta più sotto il puntatore.** Passando sugli anelli cambiava la scritta sotto, e con lei la larghezza di tutta la pagina: il puntatore finiva fuori dall'anello e tutto ricominciava.
- **Velocità del processore**: partiva da un orologio interno più alto di quella dichiarata, e mostrava valori che il processore non può avere.
- Le letture chieste due volte di seguito non danno più valori a caso.

### Più leggero

- A pagina ferma l'app disegna molto meno: via la sfocatura dietro le schede, che su uno sfondo già morbido non si vedeva, i grafici si ridisegnano solo quando si muovono di almeno mezzo pixel, e le decorazioni si fermano da sole o quando guardi un'altra finestra.
- La scena viva non segue più i 144 o 165 Hz dello schermo e non sveglia la scheda grafica grande. Nemmeno `nvidia-smi` parte più ogni pochi secondi.
- Le pagine si aprono senza l'attesa voluta di un decimo di secondo.

## 1.0.0.46

### Corretto

- **Le scene vive della Home partono sempre.** Seguivano l'impostazione "Effetti di animazione" di Windows: se era spenta restavano una foto ferma, mentre il resto dell'app si muoveva. Ora, come tutto NEXUS, seguono solo l'interruttore nelle impostazioni di NEXUS.
- **Niente più scatti.** La scena non si svuota e non si rimescola quando cambi la misura della finestra; quando cambia momento, velocità e luci cambiano piano; la qualità automatica non va più su e giù.
- Tolta la linea colorata che restava accesa sotto la Luna. La prima immagine che compare è già quella giusta, non una Luna piatta e poi un'altra.
- I clic rispondono con una luce che sale e scende, al posto di un lampo o di niente.

### Migliorato

- Farfalle, creature, aurora e nebulosa hanno la notte dietro anche nei temi chiari, dove prima sbiadivano.
- La Luna piatta (per i PC senza 3D) è grande come quella in 3D.

## 1.0.0.45

### Migliorato

- **Menu e barra in alto** più puliti: nomi scritti normali e più grandi, gruppi con nomi semplici. La ricerca non si sposta più da una pagina all'altra. Quando scorri, il nome della pagina sale nella barra: toccalo per tornare su.
- **Glassmorphism scuro** meno elettrico, con testi e accenti più leggibili. I menu che si aprono dalla barra ora sfocano davvero quello che hanno dietro.
- **Carattere Inter dentro l'app**: prima su Windows compariva quello di sistema, e le pagine avevano misure diverse da quelle disegnate.
- **Pulsanti non ancora attivi**: grigi e leggibili, al posto del colore sbiadito.
- Le righe che scorrono di lato sfumano dove c'è altro.

### Corretto

- Media Downloader non ha più il velo grigio nei temi chiari.
- Schermi stretti: le anteprime dei temi non si coprono più, le schede di PC Analyzer stanno su una riga, la finestra "New download" non schiaccia più i campi, il segno sotto la pagina attiva copre anche il nome.
- L'etichetta di un pulsante non resta più sopra il pannello che ha aperto.
- I menu con i tre puntini non si chiudono più da soli quando scorre un'altra parte della pagina.
- "Animations" e "Reduce motion" non dicono più due cose diverse.
- Tolte le scritte sotto gli 11 pixel e quella tecnica sopra l'immagine della Home.

### Progetto

- README nuovo, pagina **Releases** con i pacchetti, moduli per segnalare errori e idee, licenza e sicurezza dove GitHub le cerca.
- `installers/` contiene solo la versione attuale: le altre sono in `installers/old/`. `CONTENUTO.md` è diventato `installers/README.md`.
- Nomi, ruoli, frasi e loghi dei crediti in un file solo, `content/credits.ts`. Nuovi comandi `./nexus new` e `./nexus find`.
- `./nexus test ui` cerca da solo gli errori dell'interfaccia: bordi, testi tagliati, sovrapposti o poco leggibili.
- Due test di System Cleaner non misurano più il tempo su Windows: spostavano i file in una cartella finta, mentre su Windows NEXUS usa il Cestino. Controllano ancora che ogni file venga spostato. La velocità con il Cestino vero non è misurata.

## 1.0.0.44

### Novità

- **Glassmorphism** rifatto, scuro e chiaro: vetro più trasparente e più sfocato, luci colorate dietro che si spostano a ogni cambio di pagina, bordo che brilla sotto il puntatore. Le pagine scorrono sotto la barra in alto.
- **Micro-interazioni** uguali in tutta l'app: le icone rispondono ognuna a modo suo, le finestre escono dal pulsante premuto, i messaggi arrivano da destra e si buttano via trascinandoli, le icone hanno un'etichetta curata al posto di quella del browser.
- **Crediti**: logo di Claude e nuovi nomi dei ruoli.
- **Per chi ci lavora**: una guida sola (`ARENA.md`) e un comando solo (`./nexus`). Il materiale vecchio è in `archive/`.

### Difetti noti

- Gli stessi della 1.0.0.43.

## 1.0.0.43

### Novità

- **Media Downloader**: una scena diversa per ogni piattaforma. Il logo parte dal campo, vola al centro e accende il suo mondo: il corridoio di video di YouTube, il ritmo di TikTok, l'obiettivo e le storie di Instagram, la rete di persone di Facebook, la velocità di X, un globo per tutti gli altri siti. Mentre il link viene letto la scena accelera.
- **Crediti** nuovi: un piccolo film in tre parti, con Arena × Claude. Si può saltare, rivedere o leggere subito per intero.
- **Impostazioni** rifatte: sezioni a sinistra, ogni modifica si salva da sola, niente più pulsante "Save". Dove il sistema lo permette le cartelle si scelgono da una finestra.
- **Temp Mail** rifatta: indirizzi, elenco e lettura uno accanto all'altro, codici pronti da copiare.
- **Temp Number** rifatta: i messaggi sono fumetti, con il codice sotto.
- **NEXUS LIVE** rifatta: il riquadro nero non c'è più, il lettore si apre con il canale. La guida TV ora vale per tutte le playlist, non solo per la prima.
- **NEXUS AI** rifatta: conversazione più pulita, e un segno solo sulle risposte davvero controllate.
- **Passaggio tra le pagine** nella direzione del menu, **cambio di tema** che si apre a cerchio dal pulsante, **notifiche** in un pannello laterale.

### Corretto

- Temp Mail: in una mail aperta i link non rispondevano e l'altezza era sbagliata, perché la protezione della pagina bloccava lo script del riquadro.
- Temp Mail non esce più dai bordi a 1024 px.
- Le Impostazioni non dicono più "is up to date" senza aver controllato: NEXUS non cerca aggiornamenti da solo, e lo dice.

### Difetti noti

- **Nessuno ha ancora provato la finestra su un PC Windows vero.**
- **System Cleaner lento su Windows con migliaia di file**: 5.000 file in circa 45 secondi. Due test restano rossi per questo.
- Temp Mail, Temp Number, NEXUS LIVE e le conversazioni di NEXUS AI sono state provate con dati di esempio, non con i servizi veri.

## 1.0.0.42

### Novità

- **Home** nuova, con grafici dal vivo, attività in corso e ricerca che riconosce i link.
- **Media Downloader** rifatto: coda, annulla, riprova, libreria, più link insieme, formati e qualità realmente offerti dalla fonte, aggiornamento del motore, percentuali solo se misurate.
- **Download Manager** rifatto; i file cancellati vanno nel cestino.
- **Converter e Compressor**: un file rotto non ferma più gli altri, foto diritte, tutte le lingue e i sottotitoli conservati, progresso reale con annulla e riprova, confronto prima/dopo.
- **PDF Studio**: pagine da trascinare, anteprime fedeli, link e campi dei moduli conservati, lettore interno.
- **QR Studio**: lo stesso disegno per PNG, SVG e PDF, ogni codice viene riletto prima di salvarlo, codici Wi-Fi, contatti e telefono corretti, la password Wi-Fi non finisce più nel PDF.
- **Private Vault**: importazione dai browser, nuova chiave di recupero, un backup vecchio non sovrascrive più password più recenti, una voce danneggiata non nasconde le altre.
- **System Cleaner**: ripristino dal cestino di Windows, niente cancellazioni definitive al posto del cestino, file temporanei solo dopo 24 ore, svuotamento del cestino su conferma.
- **PC Analyzer**: disegno del computer, dettagli, programmi all'avvio, prova di velocità che misura davvero disco e memoria, controllo dello stato in parole semplici, report senza indirizzi di rete.
- **Letture di Windows**: processore per programma (prima sempre 0 %), traffico di rete (prima contato più volte), contatori a 64 bit, tipo di disco, moduli di memoria, schede grafiche realmente presenti.
- **Finestra Windows**: ricorda posizione e misura, icona accanto all'orologio se attivata nelle impostazioni. Provata solo su Wine.
- **Finestre di dialogo**: dopo la chiusura non resta più uno strato invisibile che blocca i clic.
- **Rete**: NEXUS risponde solo a questo computer. `NEXUS_BIND` e `NEXUS_ALLOWED_HOSTS` lo aprono di proposito.

### Pacchetti

- `NEXUS.exe` parte anche senza Visual C++ Redistributable.
- Corretto il lampo scuro all'avvio con un tema chiaro: su Windows i fine riga cambiavano l'impronta dello script iniziale e il browser lo bloccava.
- Il programma Linux richiede glibc 2.39 (Ubuntu 24.04 o più recente), come la 1.0.0.41.
- Setup, Portable, Linux, checksum e screenshot sono prodotti da GitHub Actions (`.github/workflows/release-42.yml`). Gli screenshot del PC Analyzer usano dati di esempio.

### Difetti noti

- **Nessuno ha ancora provato la finestra su un PC Windows vero.** Lì sono stati eseguiti solo i test automatici del motore.
- **System Cleaner lento su Windows con migliaia di file**: 5.000 file in circa 48 secondi sul computer di prova di GitHub. Il risultato è giusto, ma due test superano il limite di tempo e restano rossi; il limite non è stato alzato.
- Settings, NEXUS AI, NEXUS LIVE, Temp Mail e Temp Number non sono stati rifatti.
- Settings scrive "is up to date" senza controllare nulla, Temp Mail esce dai bordi a 1024 px, in NEXUS LIVE l'area vuota è una grande superficie nera.

## 1.0.0.41 (round R42)

**Living Art Compact Icon Redesign & Animation Engine Repair.**

- **Redesign compatto della Home**: rimossi stage/strip/dock/popover legacy (0 residui DOM verificati); artwork circolare senza bordi (172/236/300px) con mask feathered e caption liveness; qualità 3D NVT r41 invariata.
- **Layout two-sided**: l'artwork sta sempre sul lato opposto al primo blocco widget; il Placement L/R in Impostazioni scambia l'intera composizione; sotto 1024px layout a stack.
- **Configurazione solo in Impostazioni**: nuova card "Living Art — Compact Signature" (enabled/evolution/scena+Auto/placement/size/intensity/quality/reduced-motion) via `useLaSettings` — zero modifiche allo schema `AppSettings`, update live, persistenza reload + cross-tab.
- **Riparazione motore (root cause reale del "ON ma non parte")**:
  - BUG-20: `loopStep` senza guardia → catena rAF morta con `running` stale (freeze silenzioso) → guard + escalation onesta a `failed`;
  - BUG-21: race init 3D → scena 3D-native bloccata su fallback 2D per sempre → il resolve valuta ora il sceneId corrente;
  - BUG-22: snapshot cross-tab stantii; BUG-23: telemetria bugiarda — entrambi corretti.
- **Instrumentation rev4**: 8 stati runtime (running / idle-init / paused-disabled / paused-motion / paused-hidden / paused-offscreen / degraded / failed) derivati da **fatti** (frames advancing <2s), mai da intent; debug su `__NEXUS_LA_DEBUG`; badge UI truthfulness.
- **Rotazione "auto" seedata** (mulberry32 + Fisher-Yates, 110–170s, avanza solo a loop running) + API debug `rotateNow()`.
- **Test**: suite R42 dedicata **61/61 ×2 run** (0 errori console); regressioni r37 20/20, r31 27/27; r38 5/7 identico su 1.0.0.40 (bot-gate YouTube esterno, non-regressione provata); soak 30' con 0 frame errors (soak "pulito" rinviato: ambiente di build sotto carico esterno 7–10 — **non testato**, documentato).
- **Packaging**: Linux + Windows (Portable zip e Setup NSIS) ricostruiti dal sorgente aggiornato; `app_info` version `1.0.41`; proprietà exe `1.0.0.41`.
- *Fonte del confronto con 1.0.0.40: R42_REPORT (il codice 1.0.0.40 non è più nell'albero sorgente — i pack40 contenevano solo binari e sono ora in backup; confronto binario non effettuato).*

## 1.0.0.40 (R41) — NVT Expanded Living Universe
Espansione universo Living Art 3D (NVT): nuove scene/qualità 3D, probe e soak dedicati, fix remount/entry 3D. Dettagli: `archive/R41_REPORT.md`.

## 1.0.0.39 (R40) — Living Art Hyperreal Upgrade
Upgrade hyperreal delle scene Living Art. Dettagli: `archive/R40_REPORT.md`.

## 1.0.0.38 (R39) — Project Homing: Living Art Experience
Introduzione della Living Art Experience sulla Home, engine e telemetria dedicate. Dettagli: `archive/R39_REPORT.md`.

## 1.0.0.37 (R38) — Root cause progresso yt-dlp
`--print` implicava `--quiet`: sopprimeva TUTTO il progresso dei download social. Fix del flusso di progresso reale. Dettagli: `archive/R38_PROGRESS_FLOW_E2E`… (`R38_REPORT.md`).

## 1.0.0.36 (R37) — Sidebar: HOME restore + NEXUS LIVE → Other
HOME torna prima voce di navigazione; NEXUS LIVE spostato nel gruppo "Other". Dettagli: `archive/R37_REPORT.md`.

## 1.0.0.35 (R36) — Fix barra di progresso "3% → 100% rapido"
Root cause della progress bar non precisa; precisione per-byte. Dettagli: `archive/R36_REPORT.md`.

## 1.0.0.34 (R35) — NEXUS LIVE: playback & logo
Fix critici di riproduzione IPTV e motore logo canali con fallback. Dettagli: `archive/R35_REPORT.md`.

## 1.0.0.33 (R34) — Extreme Performance & Precision Progress Engine
Motore di performance estremo e progresso preciso; fix "View in Folder". Dettagli: `archive/R34_REPORT.md`.

## 1.0.0.32 (R33) — Media folder `C:\Nexus-Videos` + velocità
Cartella media dedicata e accelerazione inspect/download. Dettagli: `archive/R33_REPORT.md`.

## 1.0.0.31 (R32) — Sidebar Reorganization
Riorganizzazione completa della navigazione laterale. Dettagli: `archive/R32_REPORT.md`.

## R31 (report §18, delivery 1.0.0.30 circa)
Consolidamento sidebar/UI con suite dedicata (27 test). Dettagli: `archive/R31_REPORT.md`.

## R28 — Universal Slider & Liquid Glass Experience
Slider universali su tutta l'app con audit dedicato. Dettagli: `archive/R28_SLIDER_REPORT.md`.

## R23 / NEX-5 — Campagna forensa master
OmniBrain: router, tools, verifier, policy. Dettagli: `archive/R23_FORENSIC_MASTER_NEX5_REPORT.md`.

## 1.0.0.20 (R20) — Premium interactions, compression misurata & vault hardening
Interazioni premium, compressione verificata, hardening del Vault. Dettagli: `archive/R20_PREMIUM_INTERACTIONS_COMPRESSION_VAULT_REPORT.md`.

## 1.0.0.17 (R17) — Consolidation & Freeze / Master Audit 28 fasi
Audit master a 28 fasi, consolidamento e freeze, acceptance Windows 11. Dettagli: `archive/R17_*`.

## v1.0.0 "Final" (pre-r17, artefatti r9/r11)
Prime distribuzioni Windows (installer + portable) oggi in backup; il codice corrispondente non è conservato nell'albero.

---

> Nota metodologica: per le versioni ≤ 1.0.0.40 il changelog riassume i titoli/contenuti dei report archiviati (non è stato possibile rieseguire diff di codice per ogni versione). Per 1.0.0.41 la lista sopra riflette le modifiche documentate in R42_REPORT.
