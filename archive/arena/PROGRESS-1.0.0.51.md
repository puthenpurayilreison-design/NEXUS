# PROGRESS — NEXUS 1.0.0.51

Lista di controllo di tutte le parti (A–M). Ogni parte è divisa nei passi del
metodo (prompt §2b): piano → motore → comando → pagina → test/foto → rilettura →
check/ship/wait. Aggiornata a ogni passo. Ordine di importanza: A, B, G, E, F, H, C, I, J, D.

## Avvio (punto 3)
- [x] Branch `arena-1.0.0.51` da `origin/main` (1.0.0.50), `./nexus setup`, `./nexus new 1.0.0.51`
- [x] `.arena/PROMPT-1.0.0.51.md` e `.arena/PROGRESS.md` creati
- [x] Lettura: AGENTS.md, CODE_MAP.md (1–5), ARENA.md (fino a 3, 4 come indice, 5, 9), CHANGELOG (1.0.0.48–50)
- [x] Primo ship e PR in bozza #3 (arena/0dc71192-nexus → main); #2 chiusa come sostituita.

## Parte A — TempAlias (media)
- [x] Piano TempAlias (sessione `arena/0dc71192-nexus`; il merge del precedente `origin/arena-1.0.0.51` è già incluso).
  - `alias.rs`: client addy v1 e viste tipizzate, con il CredentialVault condiviso; timeout e messaggi senza segreti.
  - `lib.rs`: alias_connect/disconnect/status/list/create/set_active/delete, validazione di chiave, pagina, id e descrizione.
  - Wrapper di Temp Mail, tab persistente, navigazione e Settings › Accounts; testid `alias-connect`, `alias-list`, `alias-new`, `alias-delete`.
  - Server HTTP locale: autenticazione, lifecycle completo, paginazione, limiti, indisponibilità e mancata divulgazione della chiave.
  - `qa/tempalias.mjs`: attraversare entrambe le sezioni, verificare stati ed errori; foto desktop/telefono nei tre temi.
- [x] Test Rust passati su GitHub `fd1bbf6`: `alias.rs` (addy.io API v1, chiave in CredentialVault) + test con server finto
- [x] Comandi in dispatch (validazione Rust; esecuzione in CI): alias_connect/disconnect/status/list/create/set_active/delete
- [x] Pagina implementata; TypeScript e build verificati localmente: TempAlias (label/subtitle, id 'tempmail'), SegmentedGlassBar Temp Mail/Alias, schermata connect, lista alias, New alias modal, Settings › Accounts
- [x] Server finti: qa/mock_services.mjs (addy) + browser_e2e.sh (NEXUS_ADDY_URL)
- [x] `fd1bbf6`: tempalias 15/15 e sei foto native nei tre temi su desktop e telefono, ancora da rileggere.
- [ ] Rilettura diff, ./nexus check, ship, wait verde

## Parte B — NEXUS Transfers (grande)
- [x] Piano: implementazione incrementale mentre la CI verifica TempAlias.
  - `transfers.rs`: prima trasporto (scelta, controlli, streaming/hash, risposta tipizzata); poi gestione lavori, cancellazione, ripartenza e storico `db.rs`.
  - `lib.rs`: transfers_send/cancel/list/delete/set_key/forget_key/status; percorsi solo da staging o download, chiavi solo nel vault condiviso.
  - `settings.rs`: indirizzo Pages predefinito; verifica periodica, fallback diretto e QR senza storico. `activity.ts` e `island` per lo stato.
  - Finestra `Transfers.tsx`, testid `transfers-file`, `transfers-send`, `transfers-progress`, `transfers-copy`, `transfers-cancel`, `transfers-qr`; accesso da file completato o da Accounts.
  - `share/index.html`, workflow Pages, test bilingui `qa/share_page.mjs`; test streaming in `mock_services.mjs` e `qa/transfers.mjs` con limiti piccoli.
  - Contratto Pixeldrain verificato sulla documentazione ufficiale `Fornaxian/pixeldrain_web/res/include/md/api_{file,user}.md`: PUT con corpo raw, `subscription.file_size_limit`, DELETE, `delete_after_date` opzionale.
- [ ] Motore `transfers.rs` (Litterbox ≤1 GB, Pixeldrain >1 GB fino a 3 GB, streaming, SHA-256, tabella db, QR via QrStudioManager, transfers_share_base)
  - [x] Trasporto scritto con test HTTP locali per multipart e raw PUT, limiti e impronta; non ancora collegato alla pagina né verificato da Rust.
  - [x] Gestione lavori e storico SQLite scritti: annullamento, ripartenza, scadenze, risposta Pages in cache e fallback, QR senza storico. Test di ripartenza e frammenti inclusi; resta da eseguire la CI.
- [x] Comandi implementati (in attesa di CI): transfers_send/cancel/list/delete/set_key/forget_key/status
- [x] Pagina Transfers implementata e compilata (Send + lista, Create link, biglietto con QR, Send with Transfers da Media Downloader e Download Manager, Dynamic Island)
- [x] Pagina statica implementata, non pubblicata (Pages solo dopo merge a main): share/index.html (pagina pubblica, fragment #u=…, lingue it/en, VLC, OG 1200×630) + .github/workflows/pages.yml
- [x] Server finti Litterbox/Pixeldrain in mock_services.mjs + env in browser_e2e.sh
- [ ] Verifiche ancora incomplete: demo_data/look collegati, trasferimenti 15/15 e share_page 70/70 con host reale e server finti. Restano prove di file grandi e servizi pubblici.
- [ ] Rilettura, check, ship, wait verde

## Parte C — Omnibrain AI esperta (grande)
- [x] Piano: primo incremento puramente locale — anagrafica dei 118 elementi riconosciuti, pesi atomici CIAAW separati da numeri di massa isotopici, parser di formule con parentesi e idrati, risultato con unità e provenienza; casi noti e input non supportati. Poi estendere gli altri strumenti, revisore e matrice d’esame per campo. Non contare come verificata una risposta senza riscontro.
- [x] Prima implementazione C (solo chimica): 118 elementi, 84 pesi convenzionali CIAAW, nessun peso inventato per gli elementi senza valore. Calcolatore massa molare EN/IT con gruppi/idrati e astensione; 14 quesiti di chimica collegati al test Rust (non è ancora l’esame completo). Test Rust non ancora eseguiti.
- [ ] Dati offline `data/science/*.json` (CODATA, IUPAC, materiali, SI, resistori, porte/servizi, HTTP) con campo source
- [ ] Strumenti nuovi in omnibrain_tools.rs (matematica, chimica, fisica, meccanica, informatica/cyber difensiva) + ≥6 test ciascuno
- [ ] build_dynamic_directive: struttura risposta esperta, numeri solo dagli strumenti, onestà
- [ ] Revisore senior (seconda passata, con timeout, "not reviewed")
- [ ] Verificatore esteso ai nuovi risultati
- [ ] Sicurezza difensiva/didattica mantenuta
- [x] Consiglio implementato in Settings AI (lettura VRAM, nessun cambio o download; UI da verificare): consiglio modelli per VRAM (RTX 5050 8 GB)
- [ ] Esame qa/ai_exam/ (≥200 domande, questions.json, test motore con include_str!, punteggio per campo)
- [ ] Rilettura, check, ship, wait verde

## Parte D — Widget risposte AI (media)
- [ ] Piano
- [ ] Widget nexus-chart/steps/compare/stat/formula/timeline/circuit/molecule in AiMarkdown (JSON validato, checked, sandbox, accessibilità)
- [ ] Istruzioni al modello (solo quando servono)
- [ ] Test ai_widgets.mjs (anche JSON rotto, chiaro/scuro/Gold)
- [ ] Rilettura, check, ship, wait verde

## Parte E — Stile Apple su tutta l'app (grande)
- [x] Piano audit: `qa/ui.mjs` per tutte le route nei tre temi e tre dimensioni, inclusi Alias e Transfers; esaminare gli esiti per pagina prima di toccare CSS o movimenti. Verificare anche le finestre sovrapposte e gli stati di errore. Non modificare i mondi YouTube/TikTok.
- [ ] Passare tutte le pagine (chiaro/scuro/Gold, 1440×900, 1024×700, 390×844) secondo §7
- [ ] Mondi 3D Media Downloader: non tornare indietro su YouTube/TikTok; stessa regola per Instagram/Facebook/X/sito
- [ ] Foto ./nexus wait; ./nexus test ui solo se c'è già un browser
- [ ] Rilettura, check, ship, wait verde

## Parte F — Crediti (piccola)
- [x] Piano: `credits.ts` contiene i tre ruoli; `scripts/credits-logos.mjs` misura le alpha box originali e registra le scale, senza modificare immagini.
  - Nessun comando del motore oltre ad `app_info` già presente.
  - Presentare un ruolo per volta (titolo 300 ms, poi loghi sfalsati di 80 ms). Solo la coppia entra da lati opposti; linea breve poi ×. Sfera ferma al termine.
  - Riutilizzare Dock e focus trap; frecce, Esc, replay; reduced motion mostra subito tutti i ruoli, senza film in background.
  - `qa/credits.mjs`: ruoli e nomi, geometria misurata sui pixel alpha, nessun logo deformato, quiete finale e navigazione.
- [x] ROLES in content/credits.ts ESATTAMENTE: Idea and direction (Reison); Design and code (Arena AI × Claude); Assistants (ChatGPT, Gemini, Grok AI). "General Help" rimosso del tutto
- [x] scripts/credits-logos.mjs: fattore di scala per logo in credits.ts (stesso peso ottico); stessa piastrella per tutti
- [x] Sequenza implementata e compilata: animazione stile Apple (un ruolo alla volta, loghi a 70–90 ms, Design and code da lati opposti con linea di luce, finale sfera NEXUS, Dock, frecce/Esc/rivedi, reduced motion)
- [x] `fd1bbf6`: test qa/credits.mjs 24/24 su GitHub (3 ruoli esatti, no "General Help", altezza visiva ±6%, no deformazioni, frecce/Esc, quiet, console)
- [ ] Rilettura, check, ship, wait verde

## Parte G — Humanizer (piccola)
- [x] Piano (in parallelo ai controlli remoti A/B):
  - `data/humanizer/`: copia integra MIT di SKILL.md, LICENSE, regole italiane separate e provenienza; avviso nelle licenze e crediti.
  - `humanizer.rs`: blocchi per paragrafi, estrazione e confronto di fatti letterali, massimo due richieste al modello locale scelto. Nessun testo o campione viene scritto su disco.
  - Dispatch `humanize`, `humanize_progress`, `humanize_cancel`: stato transitorio per singolo lavoro e annullamento della richiesta HTTP.
  - Modale in AI, da compositore, risposta e Ctrl+K: `humanizer-text`, `humanizer-run`, `humanizer-changes`, `humanizer-copy`. Uso in chat senza invio automatico.
  - Test del contratto con Ollama finto, verifica conservazione, retry, annullamento e suite browser inglese/italiano.
- [x] data/humanizer/SKILL.md (blader/humanizer, MIT, senza modifiche, versione+commit in commento) + LICENSE + data/humanizer/nexus.md (italiano) + THIRD_PARTY_NOTICES + riga crediti "Open source"
- [x] Motore e test Rust passati (`fd1bbf6`): humanizer.rs: comando humanize {text, language, strength, voice_sample} → {text, changes, kept_ok}; controllo kept_ok (numeri/URL/virgolette/codice), secondo tentativo, blocchi+annulla, Ollama spento gestito
- [x] Pagina compilata: modalità Humanize in AiAssistant + azione sotto ogni risposta; scheda Result/Changes; Copy/Use in chat/Try again; Strength + Match my style; Ctrl+K "Humanize text"
- [ ] Test qa/humanizer.mjs scritto e registrato (modello finto, it/en, temi, telefono); in attesa della CI.
- [ ] Rilettura, check, ship, wait verde

## Parte H — SponsorBlock + gallery-dl (piccola)
- [x] Piano: prima SponsorBlock con preferenza tipizzata in SQLite; `media_runner.rs` costruisce gli argomenti solo per video YouTube, `media.rs` restituisce il riepilogo verificato.
  - Comandi get/set, stesso controllo React in Settings e nella scheda video, testid `media-sponsor-mode` e `media-sponsor-<categoria>`.
  - Test Rust: Off/Mark/Remove, esclusione audio e piattaforme diverse, dipendenza FFmpeg, JSON di capitoli e durata post-elaborazione. Suite `qa/media_extras.mjs` verifica persistenza senza servizi veri.
  - gallery-dl è un passo distinto: gestore binario con release e hash, elenco pubblico senza credenziali, selezione e scaricamento. Nessun controllo UI finché il motore non è pronto.
- [x] SponsorBlock: motore, RPC, controllo condiviso Settings/scheda YouTube, test Rust e suite browser scritti. `./nexus check` (TS/Vite) passato; esecuzione Rust/browser e foto ancora da verificare.
- [ ] Verifica CI SponsorBlock: impostazione Off/Mark/Remove (default Mark), categorie, solo YouTube video, FFmpeg mancante → Remove spento, "N segments removed" dai numeri veri, THIRD_PARTY_NOTICES (CC BY-NC-SA)
- [ ] gallery-dl: Component::GalleryDl in media_engine.rs (release ufficiale, SHA-256, aggiornabile), elenco prima (dry-run), scelta tutte/alcune, avanzamento vero, solo pubblico, THIRD_PARTY_NOTICES (GPL-2.0)
- [ ] Test motore (argomenti, info JSON finto, elenco finto, scelta parziale, privato, mancante) + qa/media_extras.mjs
- [ ] Rilettura, check, ship, wait verde

## Parte I — Compressor foto più leggere (piccola)
- [ ] oxipng (PNG lossless) + mozjpeg (JPEG) in pictures.rs; misura prima/dopo (dimensione + SSIM); se peggio, tenere il vecchio; EXIF invariato
- [ ] Se mozjpeg non compila per Windows dopo un tentativo serio: solo oxipng, JPEG com'è, scriverlo nel rapporto
- [ ] Test motore prima/dopo; files_real verde
- [ ] Rilettura, check, ship, wait verde

## Parte J — OCR PDF Studio (media)
- [ ] Piano + prova motori in ordine (ocrs → ocr-rs → Tesseract ita/eng); prova: ≥98% caratteri e tutte le accentate; scrivere quale passa e punteggio
- [ ] Motore ocr.rs: modelli scaricati con SHA-256 (fuori dal repo se >20 MB), testo invisibile con lopdf, pagine con testo lasciate, avanzamento/annulla/isola
- [ ] Pagina: azione "Make searchable" (lingua Auto/Italian/English, anteprima con evidenziazione, Make searchable / Copy text)
- [ ] Test qa/ocr.mjs + test motore (prova, misto, foto storta, output cercabile)
- [ ] Rilettura, check, ship, wait verde

## Parte K — Test e documentazione
- [ ] Suite nuove in qa/ + browser_e2e.sh + elenco nexus: tempalias, transfers, share_page, ai_widgets, humanizer, media_extras, ocr
- [ ] Test motore: alias, transfers, humanizer, ocr, yt-dlp/gallery-dl args, compressione, strumenti AI, dati, revisore, ai_exam
- [ ] Verdi: files_real, pdf_real, qr_real, media_real, media_api, dl_real, pages, credits, living, analyzer, quiet, island, phone, vault_real, clean_real, ~280 test motore + nuovi
- [ ] CHANGELOG 1.0.0.51 (italiano, nessuna riga "- " vuota)
- [ ] ARENA.md §4 (righe nuove) e §6 (suite nuove); README (una riga per feature); THIRD_PARTY_NOTICES; scripts/codemap-intro.md ("Create an alias", "Send with Transfers")
- [ ] Ogni file nuovo con commento //! in testa

## Parte L — Rilascio
- [ ] ./nexus check → "Everything fine"
- [ ] ./nexus release "TempAlias, NEXUS Transfers, Humanizer, SponsorBlock e gallery-dl, foto più leggere, OCR, NEXUS AI esperta, widget, stile Apple, crediti"
- [ ] ./nexus wait fino a tutto verde (correggere cause, mai abbassare controlli)
- [ ] git pull del commit installer; SHA256SUMS-1.0.0.51.txt verificato
- [ ] NON unire a main; aggiornare descrizione PR con rapporto M, togliere bozza
- [ ] Controllo finale rileggendo il prompt: per A–J "fatto e provato" / "fatto, non provato" / "mancante" con motivo

## Parte M — Rapporto finale
- [ ] Un solo messaggio in italiano: versione/branch/esito GitHub; cosa è cambiato (parole semplici); provato vs non provato; link PR; cosa deve fare il proprietario (unire a main, attivare Pages, account addy.io/Pixeldrain); problemi aperti con errore esatto

---

## Decisioni prese
- Dati di piano mancanti nella risposta addy.io: nessun limite inventato. Solo il motore usa chiave e API; nessuna registrazione account in NEXUS.

## Scoperte
- CI di `99e38a1`: TypeScript/build e smoke **17 ok, 0 failed**. Suite Transfers 15/15; share_page 70/70; media_real 41/41; dl_real 21/21; pages 55/55. I quattro test Rust di Transfers sono verdi. Nessun servizio cloud reale né dispositivo fisico provato.
- Audit telefono `ui.txt`: `NAME button.nx-search` e `TINY 10px ... nexus-tab-label`; aggiunti nome accessibile e carattere da 11px. Audit completo E ancora aperto.
- F: scala loghi misurata sui pixel alpha originali; per i due loghi larghi uguagliata l’area, non stirata l’altezza (i due criteri non possono valere contemporaneamente a proporzioni fisse). Rigenerazione locale identica byte per byte.

## Problemi aperti (errore esatto)
- `99e38a1`: `alias::tests::round_trip_through_vault_and_http`: `called Result::unwrap_err() on an Ok value` nella prova servizio giù. Fermare l'accept loop non chiude una connessione keep-alive già accettata. Corretto il fixture (porta chiusa separata), senza modificare il comportamento del motore. 285 altri test Rust passati, 2 ignorati; host non eseguito dopo il fallimento core.
- `qa/tempalias.mjs`: `nexus-modal-backdrop ... intercepts pointer events`. Dopo il limite l'editor ha una descrizione non salvata: per progetto Escape non la scarta. Il test ora preme Close dialog e attende la chiusura; non si forza il clic sullo switch.
- `99e38a1` media_real è passato ma nel suo log compaiono errori CSP preesistenti di anteprima per i server finti 8898/8899; non indebolire la CSP. G/F e le correzioni A/E in attesa della CI successiva. Non rilasciare.
- H, gallery-dl: le release GitHub di mikf fino a v1.32.22 rimandano a Codeberg senza binari. L'ultima stabile GitHub con binari è v1.31.10: verificati i digest ufficiali di gallery-dl.exe, gallery-dl_x86.exe e gallery-dl.bin via API Releases, fissati nel gestore. Nessun binario in Git. Altre architetture: installazione di sistema esplicita. `--dump-json --no-download`, messaggi Url (3), config ignorata e cache temporanea; ammette soltanto post e CDN noti, scarta Queue e non usa credenziali. Resta da verificare in CI e su servizi reali.

- `fd1bbf6`, run 50363019109: compile e test Rust verdi; prove browser non ancora terminate. H (`95f2e0c`, `b84f622`) e primo incremento C devono ancora passare in CI.
- E/H: corretto alla fonte il tentativo di caricare un frame video remoto vietato da `media-src`. La tile usa il simbolo se manca la copertina; video locale invariato. Aggiunta asserzione CSP a media_real. Estesa la cattura CI a tutte le route nei tre temi e tre misure, senza ridimensionare le immagini native; revisione visiva ancora da fare.
- C passo successivo: rete locale solo calcolo (nessuna connessione). CIDR con maschera, indirizzo di rete, broadcast solo IPv4, conteggio /31 e /32 distinto, IPv6 senza broadcast; permessi ottali/rwx, incluse le tre cifre speciali. Router mirato a una domanda intera, risposte strutturate, vettori RFC e POSIX verificati senza Ollama.

- C: quesiti locali scritti 29 (14 chimica, 15 reti/permessi), inclusi /31, /32, /128 e bit speciali Unix. Oltre ai vettori attesi POSIX, test di andata/ritorno su 4096 modalità. Non dichiarati passati prima della CI.

- Esito definitivo run `50363019109` (`fd1bbf6`): TS/build/smoke verdi, **288** test core passati, 2 ignorati, **6** host passati. Browser: TempAlias 15/15, Transfers 15/15, share_page 70/70, media_real 41/41, dl_real 21/21, pages 55/55, credits 24/24. Solo Humanizer fallisce: `AssertionError [ERR_ASSERTION]: literal diff` dopo aver premuto Changes. Il selettore segmentato applica la scelta dopo la transizione; il test attende il vero `<del>` e confronta entrambi i testi, senza saltare il controllo. Nuova esecuzione necessaria.
- Audit `fd1bbf6`: corretti nome pulsante ricerca e label telefono (non più segnalati). Restano due pulsanti piccoli in Temp Mail (`119x18`); aumentata area attiva, da ricontrollare.
