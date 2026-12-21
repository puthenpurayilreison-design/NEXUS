# Prompt per Arena, Claude e Antigravity

Aggiornati alla 1.0.0.65. Da copiare e incollare. Una richiesta per volta: con sette compiti in un solo messaggio Arena si perde.

Le richieste qui sotto valgono per tutti e tre. Con Antigravity i comandi sono `.\nexus.cmd …`: lo sa già da `AGENTS.md`.

## Antigravity, la prima volta sul PC

Prima installa [Git per Windows](https://git-scm.com/download/win) e [Node.js 24](https://nodejs.org). In Antigravity clona `https://github.com/puthenpurayilreison-design/NEXUS.git` e apri la cartella NEXUS. Poi:

```
Leggi AGENTS.md e .arena/PROGRESS.md. Sei su Windows: usa .\nexus.cmd nel terminale PowerShell.
Lancia .\nexus.cmd doctor, .\nexus.cmd setup, .\nexus.cmd check e .\nexus.cmd demo, poi apri http://127.0.0.1:4173 nel tuo browser.
Non cambiare niente. Dimmi in 4 righe: versione che vedi, se check è passato, se la demo si apre, se in "Chi ci sta lavorando" c'è un'altra AI al lavoro.
```

## Passare il lavoro da una AI all'altra

```
Repository NEXUS. Leggi AGENTS.md e .arena/PROGRESS.md: prima di te ci ha lavorato un'altra AI e ha consegnato.
Parti da main con nexus new 1.0.0.XX, scrivi il tuo nome in "Chi ci sta lavorando", poi: [COSA VUOI].
Alla fine segui "Come si fa una release" del punto 2 di ARENA.md, fino a deliver, e scrivi "nessuno" in "Chi ci sta lavorando".
```

## Prima volta dopo una versione nuova

```
Repository NEXUS. Il progetto è cambiato: ora main è alla versione più nuova.
Lancia git fetch origin e guarda la versione di origin/main.
Leggi AGENTS.md, .arena/PROGRESS.md, poi documentation/CODE_MAP.md (punti 1-5), ARENA.md fino al punto 3 e il punto 5. Lancia ./nexus setup.
Non cambiare niente. Dimmi in 3 righe: versione che vedi, se ./nexus check è verde, pronto o no.
```

## Modifica piccola (testo, colore, logo)

```
Repository NEXUS. Leggi AGENTS.md e ARENA.md fino al punto 3 e seguili.
Cambia solo questo: [SCRIVI QUI, per esempio: nei crediti "General Help" diventa "Support"].
Poi ./nexus ship e ./nexus wait. Non fare l'exe. Rispondi in 5 righe.
```

## Pagina o animazione

```
Repository NEXUS. Leggi AGENTS.md e ARENA.md fino al punto 3 e seguili.
Migliora la pagina [NOME]: [COSA VUOI VEDERE DI DIVERSO].
Usa i pezzi pronti del punto 5 di ARENA.md, non inventare un altro stile. Non toccare altre pagine. Deve stare bene in tutti e quattro i temi (NEXUS, Glassmorphism, Gold, Apple Classic), chiari e scuri. Aprimi l'anteprima con ./nexus demo.
Poi ./nexus ship, ./nexus wait, e guarda le foto prima di dire che è fatto. Rispondi in 5 righe.
```

## Correggere un errore

```
Repository NEXUS. Leggi AGENTS.md e ARENA.md fino al punto 3 e seguili.
Errore: nella pagina [NOME], quando faccio [COSA], succede [COSA]. Dovrebbe [COSA].
Trova la causa, correggi solo quella, poi ./nexus ship e ./nexus wait.
Massimo due tentativi: se non va, fermati e dimmi cosa hai capito.
```

## Scena nuova della Home (Living Art)

```
Repository NEXUS. Leggi AGENTS.md e ARENA.md fino al punto 3 e seguili.
Aggiungi alla Home una scena [COSA: per esempio un acquario con le tartarughe] che risponde al puntatore e al clic.
Segui la riga "Scene tonde della Home" del punto 4 di ARENA.md (i quattro posti dove va scritta) e prova con ./nexus test living: niente scatti, mai nera.
Poi ./nexus ship e ./nexus wait. Rispondi in 5 righe.
```

## Fare l'exe

```
Repository NEXUS, branch [NOME]. Non cambiare codice.
Controlla che in CHANGELOG.md ci sia la versione, poi ./nexus release "[COSA C'È DI NUOVO]" e ./nexus wait.
Dammi il link della pagina Releases. Se è rosso, dimmi solo cosa è fallito.
```

## Se è fermo da tanto

```
Fermati. In 5 righe: cosa hai finito, cosa è già su GitHub (git show --stat HEAD), dove sei bloccato, l'errore esatto.
Non provare altro finché non ti rispondo.
```
