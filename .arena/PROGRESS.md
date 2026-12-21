# PROGRESS: memoria del lavoro

Aggiornata alla **1.0.0.65**. Chi lavora a NEXUS, Arena o Claude, legge questa pagina all'inizio e la aggiorna dopo ogni passo: cosa è fatto, cosa manca, su quale branch.
La memoria vecchia della 1.0.0.51 (parti A–M) e il suo prompt sono in `archive/arena/`: è storia, non serve per lavorare.

## Dove siamo

- **Versione in verifica:** 1.0.0.65, branch `arena/0dc71192-nexus`, allineato a `c3e2541` prima del bump.
- **Base pubblicata:** `main` e release v1.0.0.64.
- **Temi:** quattro, ognuno chiaro e scuro: NEXUS, Glassmorphism, Gold, Apple Classic. Ogni pagina deve stare bene in tutti e otto.
- **Versioni degli strumenti (dalla 1.0.0.62):** React 19, Vite 8, TypeScript 7, Tailwind CSS 4, Node 24 su GitHub, Rust edizione 2024 (axum 0.8, reqwest 0.13 con rustls).
- **Pagine:** 18 (Home, NEXUS AI, PC Analyzer, Media Downloader, NEXUS Transfers, NEXUS ImgWorkshop, File Converter, Compressor, PDF Studio, NEXUS Security, Private Vault, System Cleaner, Settings, NEXUS LIVE, Temp Mail, Temp Number, QR Studio, Download Manager).
- **Living Art:** 14 scene (Jellyfish, Sun, Moon, Planets, Butterflies, Lifeforms, Aurora, Nebula, Koi pond, Humpback, Starlings, Night forest, Crystal, Stardust).

## 1.0.0.65

- [x] `setup`, `new`, demo locale. Nessun browser o Rust locale. Niente nuove funzioni.
- [x] Primo intervento: data lunga, ancoraggio menu temi, geometria dei pannelli sottili; nella demo corretti versione mostrata e ripristino delle preferenze.
- [ ] Verifica browser su GitHub: 18 pagine × 8 aspetti, tre larghezze, menu temi, orologio e foto dei mondi. Tutte le 14 scene nella suite `living` della release. Non equivale a una prova fisica.
- [ ] Attendere risultati, guardare foto, verificare collect/publish e quattro asset prima di considerare consegnata la versione.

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
