## 1.0.0.42 continue development — for Arena

Branch: `claude-1.0.0.42-wip`, parte da `main` @ `852dc48`. `main` non è stato toccato.
Lo sviluppo è chiuso per decisione dell'utente: restano verifica, versione, documenti, screenshot e pacchetti.
Tu lavori su Linux e non hai Windows: ogni comando qui sotto è per Linux. Dove serve Windows si usa Wine, con i limiti scritti più avanti.
I numeri di versione nel codice sono ancora `1.0.41` / `1.0.0.41`.

## FATTO (verificato)

### Verifiche con exit code registrato

| Cosa | Comando | Esito |
| --- | --- | --- |
| Salvataggio del branch | `git push -u origin claude-1.0.0.42-wip` | exit 0 |
| Test del motore su Linux (binario di test già compilato, commit `5fca838`) | `nexus_core-bb18088e70166206` lanciato da `application/backend/nexus-core` | **exit 0**: 263 ok, 0 falliti, 1 ignorato, 185,80 s |

### Verifiche con esito letto dall'output (exit code non registrato, l'output passava da `grep`)

| Cosa | Comando | Esito |
| --- | --- | --- |
| Frontend | `npx tsc -b && npm run build` in `application/frontend` | `✓ built`. Il `web-bundle` nel branch è quello dell'ultimo sorgente |
| Host Linux | `cargo build -p nexus-host` | `Finished` |
| Motore, controllo per Windows | `cargo check … --target x86_64-pc-windows-gnu -p nexus-core` | `Finished`, nessun avviso |
| `NEXUS.exe` di prova (debug, GNU) | `cargo build … --target x86_64-pc-windows-gnu -p nexus-host` | `Finished` in 6m11s, 91.148.014 byte, dipende solo da DLL di sistema |
| PC Analyzer nel browser | `node pc_real.mjs` | 36 ok, 0 falliti |

### E2E eseguiti nelle sessioni precedenti, da ripetere

Dopo questi test sono cambiati `GlassUI.tsx` (chiusura delle finestre di dialogo), `error.rs` (testi degli errori) e l'host.

| Script in `qa-1.0.0.42/` | Esito di allora |
| --- | --- |
| `files_real.mjs` (Converter, Compressor) | 35 ok |
| `pdf_real.mjs` | 26 ok |
| `media_real.mjs` | 40 ok |
| `media_api.mjs` | 48 ok |
| `dl_real.mjs` (Download Manager) | 21 ok |
| `qr_real.mjs` | 31 ok |
| `vault_real.mjs` | 39 ok |
| `clean_real.mjs` | 22 ok |

### Moduli rifatti

Home, Media Downloader, Download Manager, File Converter, Compressor, PDF Studio, QR Studio, Private Vault, System Cleaner, PC Analyzer, con i relativi motori Rust.
Guardati a campione in più temi e larghezze (da 390 touch a 1920). La Home è stata vista solo in parte: mancano gli altri temi, le larghezze strette e la riduzione del movimento.
Immagini di lavoro con dati finti: `qa-1.0.0.42/screenshots/`.

**Non** rifatti: Settings, NEXUS AI, NEXUS LIVE, Temp Mail, Temp Number.

## COME CONTINUARE (istruzioni precise per Arena)

### 0. Ambiente

```bash
git fetch origin && git switch claude-1.0.0.42-wip
cd application/frontend && npm ci
sudo apt-get install -y mingw-w64 nsis wine64 xvfb imagemagick
rustup target add x86_64-pc-windows-gnu     # con questo target non serve -Z build-std
```

Versioni usate da me: rustc/cargo 1.97.0, Node 22, Wine 9.0, NSIS 3.09.
Io non avevo `rustup target add`, quindi compilavo la libreria standard: `RUSTC_BOOTSTRAP=1 cargo … -Z build-std=std,panic_abort`. Con i target di rustup togli entrambe le cose.

Gli script in `qa-1.0.0.42/` hanno percorsi fissi. Prima di usarli:

```bash
cd qa-1.0.0.42
grep -rlE "/home/claude|/opt/npm-tools" . | xargs sed -i "s#/home/claude/nexus#$(git rev-parse --show-toplevel)#g; s#/home/claude/qa#$PWD#g; s#/home/claude/target#$(git rev-parse --show-toplevel)/application/backend/target#g"
# in lib.mjs la riga createRequire deve puntare a un node_modules che contiene playwright
```

- `start.sh <porta> <cartella dati> [web-bundle]` avvia l'host Linux. `BASE=http://127.0.0.1:<porta>` dice agli script dove guardare (senza, usano 4173).
- `start3.sh` usa la porta 4186 e una home finta: creala prima con `mkhome.py` e `mkauto.sh`. Serve a `clean_real.mjs` e `pc_real.mjs`.
- `vault_real.mjs` vuole un host sulla 4180 con cartella dati nuova. `media_api.mjs` vuole la cartella video vuota. `dl_real.mjs` vuole `slow.py <cartella>` sulla 8898.
- Avvia i test del browser con `LANG=C.UTF-8 LC_ALL=C.UTF-8`, altrimenti Chrome chiama "download" i file con accenti.

### 1. Finire la validazione Wine della finestra (da fare per prima)

Sono stato interrotto a metà. C'è un punto aperto che può bloccare il rilascio:

> Dopo `WM_CLOSE` la finestra sparisce, ma 2 secondi dopo il processo era ancora vivo. Non ho stabilito il motivo.
> Ipotesi A: `engine.shutdown()` è solo lento. Ipotesi B: `has_active_background_work()` in `main.rs` risponde sì e la finestra si è nascosta apposta (`Stay::Working`).
> Se 10 secondi dopo la chiusura, senza lavori in corso, il processo c'è ancora, è un difetto da correggere prima di pubblicare.

```bash
cd qa-1.0.0.42/wine && mkdir -p app data data2
cp <NEXUS.exe> app/NEXUS.exe
x86_64-w64-mingw32-gcc -shared -o app/WebView2Loader.dll dummy.c          # solo per i test
x86_64-w64-mingw32-gcc -O1 -o app/poke.exe poke.c -luser32
./win.sh 4192                      # finestra su Xvfb :77
./poke.sh state
./poke.sh close; sleep 10; pgrep -af NEXUS.exe                            # atteso: nessun processo
```

Poi, nell'ordine, con `python3 ../rpc.py 4192 <comando> '<json>'`:

1. Riavvio: posizione e misura devono tornare. `./poke.sh max`, chiudi, riavvia: deve riaprirsi a schermo intero. Da me `IsZoomed` era 1 ma il rettangolo letto era ancora 1100x760: ricontrolla dopo un paio di secondi.
2. `settings_save` con `minimize_to_tray: true`, poi `close`: finestra nascosta e processo vivo. `./poke.sh icon` e `./poke.sh reveal` devono riportarla.
3. `minimize_to_tray: false` e un download lento in corso, poi `close`: la finestra si nasconde e il processo finisce da solo quando il lavoro è finito (controllo ogni 2,5 s).
4. `window_pick_folder '{"title":"Choose","start":"C:\\windows"}'` in un terminale e `./poke.sh dialog ok` nell'altro: deve tornare un percorso. Con `./poke.sh dialog no` deve tornare `null`.

### 2. Ripetere i test

```bash
cd application/backend && cargo test -p nexus-core -p nexus-host
```

I test di `nexus-host` non sono stati rieseguiti dopo le ultime modifiche a `main.rs`.
Ripeti gli E2E della tabella sopra. Le suite vecchie in `scripts/` (`r31`, `r37`, `r38`, `r42`) cercano testi e `data-testid` cambiati apposta: adegua il test, non l'interfaccia.

### 3. Versione

- `application/frontend`: `npm version 1.0.42 --no-git-tag-version` (aggiorna `package.json` e `package-lock.json`).
- `application/backend/Cargo.toml` riga 14: `1.0.42`. `Cargo.lock` si aggiorna con il primo `cargo build`.
- `application/backend/nexus-host/build.rs` righe 165, 166, 174, 179: `1,0,0,42` e `1.0.0.42`.
- `application/frontend/src/modules/SettingsCenter.tsx` righe 921 e 937: il testo di riserva `1.0.41`.
- `scripts/nexus_setup.nsi`: righe 1, 12, 27 e tutti i percorsi `pack41` → `pack42`.
- `README.md`, `CONTENUTO.md`.

### 4. CHANGELOG

Novità da scrivere (solo queste, sono quelle presenti nel codice):

- **Home** nuova, con grafici dal vivo, attività in corso, ricerca con link.
- **Media Downloader** rifatto: coda, annulla, riprova, libreria, più link insieme, formati e qualità reali della fonte, aggiornamento del motore, percentuali solo se misurate.
- **Download Manager** rifatto; i file cancellati vanno nel cestino.
- **Converter e Compressor**: un file rotto non ferma più gli altri, foto diritte, tutte le lingue e i sottotitoli conservati, progresso reale con annulla e riprova, confronto prima/dopo.
- **PDF Studio**: pagine da trascinare, anteprime fedeli, link e campi dei moduli conservati, lettore interno.
- **QR Studio**: un solo disegno per PNG, SVG e PDF, ogni codice viene riletto prima di salvarlo, Wi-Fi/contatti/telefono corretti, la password Wi-Fi non finisce più nel PDF.
- **Private Vault**: importazione dai browser, nuova chiave di recupero, un backup vecchio non sovrascrive più password più recenti, una voce danneggiata non nasconde le altre.
- **System Cleaner**: ripristino funzionante dal cestino di Windows, niente cancellazioni definitive al posto del cestino, file temporanei solo dopo 24 ore, svuotamento del cestino su conferma.
- **PC Analyzer**: disegno del computer, dettagli, avvio automatico letto come nella Gestione attività, prova di velocità che misura davvero il disco e la memoria, controllo dello stato in parole semplici, report senza indirizzi di rete.
- **Letture di Windows corrette**: processore per programma (prima sempre 0 %), traffico di rete (prima contato più volte), contatori a 64 bit, tipo di disco, moduli di memoria, schede grafiche realmente presenti.
- **Finestre di dialogo**: dopo la chiusura non resta più uno strato invisibile che blocca i clic.
- **Rete**: l'host risponde solo a questo computer. `NEXUS_BIND` e `NEXUS_ALLOWED_HOSTS` lo aprono di proposito.
- **Finestra Windows** (posizione ricordata, icona accanto all'orologio): scrivilo **solo** se il punto 1 passa.

### 5. Build, in quest'ordine

`build.rs` mette il `web-bundle` dentro l'eseguibile: prima il frontend, poi l'host.

```bash
cd application/frontend && npm run build
cd ../backend && cargo build --release -p nexus-host                      # Linux
```

Windows, strada A, la stessa della 1.0.0.41 (ricetta in `documentation/R42_REPORT.md` §6):

```bash
cargo xwin build --release -p nexus-host --target x86_64-pc-windows-msvc
```

**Il codice nuovo non è mai stato compilato con msvc/xwin.** Usa `WebView2LoaderStatic.lib` come prima. Librerie di sistema aggiunte: `setupapi`, `pdh`.

Windows, strada B, quella che ho usato io (provata in debug, mai in release):

```bash
cargo build --release -p nexus-host --target x86_64-pc-windows-gnu
x86_64-w64-mingw32-objdump -p target/x86_64-pc-windows-gnu/release/nexus-host.exe | grep "DLL Name"   # solo DLL di sistema
```

Qui la DLL di Microsoft (`vendor/x64/WebView2Loader.dll`, 1.0.3296.44, dal crate `webview2-com-sys` 0.38.0) è dentro l'eseguibile e viene estratta nella cartella dati. Aggiungila a `documentation/THIRD_PARTY_NOTICES.md`.

### 6. Pacchetti

- `pack42/NEXUS-Portable/`: gli stessi file dello zip 1.0.0.41 (`NEXUS.exe`, `icon.ico`, `LICENSE.txt`, `README-FIRST-RUN.txt`, `Launch-NEXUS-Portable.bat`, `bin/README-TOOLS.txt`) **più un file vuoto `portable.marker`**: senza, chi apre direttamente `NEXUS.exe` non è in modalità portable.
- Il `portable.marker` non deve finire nel Setup.
- `pack42/NEXUS-Linux/`: `nexus-host`, `README-FIRST-RUN.txt`.
- Setup: `cd scripts && makensis nexus_setup.nsi`.
- `cd installers && sha256sum NEXUS-*1.0.0.42* > SHA256SUMS-1.0.0.42.txt && sha256sum -c SHA256SUMS-1.0.0.42.txt`
- Lascia gli installer vecchi: l'utente non ha chiesto di toglierli.

### 7. Screenshot ufficiali

21 immagini in `documentation/screenshots/current/`, stessi nomi di adesso, come fa `scripts/r41_github_shots.mjs`: binario finale, profilo dati nuovo, nessun dato personale.
Per il PC Analyzer usa `qa-1.0.0.42/fakepc.mjs` (`FAKE=1 node pc_look.mjs <tema>-<dark|light> <LxA> <uscita>`) e scrivi che i dati sono di esempio.

### 8. Ultimo controllo su Wine

Ripeti il punto 1 con l'eseguibile finale, poi `./host.sh 4191` e `python3 ../rpc.py 4191 app_info`: la versione deve essere `1.0.42`.

## STATO WINE/WINDOWS

**Windows vero: mai provato.** Wine 9.0 su Linux, eseguibile di debug GNU:

| Cosa | Stato |
| --- | --- |
| Test del motore compilati per Windows | 257 ok, 5 falliti, 1 ignorato in 264 s. I 5 falliti sono limiti di tempo superati (build non ottimizzata in emulazione): elenco in `qa-1.0.0.42/wine/unit-tests-wine.txt` |
| Avvio senza finestra e risposte RPC (`app_info`, `window_info`, `analyzer_snapshot`) | validato |
| Letture Windows: core, cache, programmi, schede di rete, indirizzi, scheda grafica | rispondono con valori plausibili. Wine non dà firmware e moduli di memoria: non testati |
| La finestra si apre | validato, con un finto loader di WebView2 |
| Posizione e misura salvate e ripristinate | validato |
| Colore della finestra vuota e `window.json` | validato |
| Riapertura a schermo intero | parziale, vedi punto 1 |
| Zoom | salvato in `window.json`. Effetto sulla pagina non testato |
| Chiusura del processo | **aperto**, vedi punto 1 |
| Icona accanto all'orologio, menu, ritorno della finestra, secondo avvio | non testato |
| Scelta della cartella | non testato, solo compilato |
| Chiusura con un lavoro in corso | non testato |
| Pagina vera dentro WebView2 | non testato. Wine non ha il runtime |
| Cestino, avvio automatico nel registro, Gestione attività, contatori GPU, tipo di disco | non testato su Windows vero |
| Eseguibile release, Setup, Portable | non costruiti |

Cose da sapere su Wine:

- **`free(): invalid pointer` all'avvio**: succede quando Wine eredita le variabili d'ambiente della shell (non ho isolato quale). Si risolve con `env -i HOME=… PATH=/usr/bin:/bin WINEPREFIX=… LANG=C.UTF-8`, come fa `wine/run.sh`.
- **Nessuna finestra e `window_info.native` = false**: il wineserver era partito senza `DISPLAY`. Chiudilo con `wineserver64 -k` (stesso `WINEPREFIX`) e riparti con `win.sh`.
- Imposta sempre `NEXUS_PORT`: senza, NEXUS cerca un'istanza già attiva sulla 4173, trova quella di Linux ed esce.
- Se un vecchio processo tiene la porta, quello nuovo ne prende una a caso e le risposte RPC arrivano dal vecchio.
- Sotto Xvfb non c'è un gestore di finestre: la barra del titolo non si vede.

## NOTE

**File delicati**

- `nexus-host/src/win32_webview.rs`: tabelle COM e strutture Win32 scritte a mano. L'ordine dei campi è il contratto con Windows.
- `nexus-core/src/readings.rs`: posizioni fisse dentro strutture di Windows a 64 bit.
- `nexus-core/src/cleaner.rs` e `vault.rs`: spostano file e proteggono password. Cambiali solo con i loro test.
- `GlassModal` in `components/GlassUI.tsx`: la chiusura usa un timer di 230 ms di proposito. Con `AnimatePresence` tornava lo strato invisibile.
- `BENCHMARK_METHOD` in `analyzer.rs` vale 2. Se cambi `opt-level` di `nexus-core` in release dopo la pubblicazione, i punteggi non sono più confrontabili: alza il numero.

**Differenze dalla 1.0.0.41**

- I comandi `window_info`, `window_pick_folder`, `window_colours` e `window_zoom` esistono nell'host, ma **nessuna pagina li usa ancora**. Non annunciarli come funzioni.
- `analyzer_storage_scan` non esiste più: lo fa il System Cleaner.
- I risultati vecchi della prova di velocità non vengono più mostrati, perché misurati in un altro modo.

**Difetti noti rimasti, da dichiarare e non da nascondere**

- Settings scrive "is up to date" e "v1.0.0 Current" senza controllare nulla.
- Temp Mail esce dai bordi a 1024 px.
- In NEXUS LIVE l'area vuota è una grande superficie nera.

**Da NON fare**

- Non committare le cartelle create dai test (`qa-1.0.0.42/wine/app`, `data`, `data2`, `prefix`, cartelle dati degli host): contengono database.
- Niente `--force`. Niente merge su `main` finché l'utente non lo chiede.
- Non distribuire il `WebView2Loader.dll` compilato da `dummy.c`: finge di funzionare e lascia la finestra vuota.
- Il repo è pubblico: niente database, log, credenziali, `.profile`, né gli screenshot del workspace con nome del PC, nome utente o codici email (`image-12, 18, 30, 32, 36, 37, 38, 67`).
- Non scrivere "validato su Windows": non è successo.
- Non promettere 4K, 60 fps o 320 kbps: dipendono dalla fonte.
- Non ampliare gli adapter per i siti che distribuiscono film senza autorizzazione (TamilMV, 4KHDHub): sono rimasti com'erano.
