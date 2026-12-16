# R37 REPORT — SIDEBAR: HOME RESTORE + NEXUS LIVE → OTHER (1.0.0.36)

Data: 2026-12-14 · Versione: **1.0.0.36** (Final-r36) · Origine: richiesta utente con screenshot (7 requisiti espliciti).

---

## 1. MODIFICHE IMPLEMENTATE (App.tsx + SidebarNav.tsx — solo nav, zero nuovi moduli)

1. **HOME restore**: `homeItem` prop su `SidebarNav`; l'entry esistente (`id: 'home'`, gruppo sentinella 'Home', mai ricreata) è renderizzata come **primo item di navigazione**, sopra ogni categoria, sotto il brand header. Stesso renderer/markup/hover/sistema attivo degli altri item (`nav-home`), funziona anche in collapsed (icona + divider).
2. **NEXUS LIVE → OTHER**: entry spostata nel gruppo 'Altro' come **primo item** (`live`, `tempmail`, `tempnumber`, `qr`, `downloads`); rimossa da 'Media & Transfers'. `ALTRO_MODULE_IDS` aggiornato → auto-expand, tooltip e ordinamento coerenti. **Module id, route, RPC, feature intatti** (il modulo è lo stesso, solo la posizione nav cambia).
3. **Main sidebar invariato**: CORE & INTELLIGENCE (NEXUS AI, PC ANALYZER) · MEDIA & TRANSFERS (MEDIA DOWNLOADER) · FILE & DOCUMENT STUDIO (FILE CONVERTER, COMPRESSOR, PDF STUDIO) · SYSTEM & SECURITY (PRIVATE VAULT, SYSTEM CLEANER, SETTINGS).
4. **Reveal deterministico (nuovo bug fix)**: l'auto-expand r31.1 basato su effect `[pendingModule]` non rifireva quando la destinazione era GIÀ il modulo attivo (es. ricliccare/ri-navigare su NEXUS LIVE) e perdeva la race con l'hydration di `settings_get` (lo stato persistato stale richiudeva la sezione al deep-link). Nuovo `ensureAltroRevealed(target)` invocato **direttamente** da `navigateToModule` e da `onHashChange` (+ intent ref che distingue navigazione in-session da plain reload — la chiusura manuale dell'utente persiste dopo reload).
5. Persistenza via `settings_save` invariata; active states, routes, permessi, animazioni (APPLE_SPRING_SNAPPY, crossfade, hover capsule) intatti.

## 2. TEST ESEGUITI (app renderizzata reale — Playwright chromium)

| Suite | Esito |
|---|---|
| **r37_sidebar_home_e2e.mjs** (nuovo, 20 check) | **20/20 PASS** — HOME primo item (DOM order + offsetTop 6 < 58), non duplicata, attiva su #home, breadcrumb HOME, Command Center renderizzato; OTHER chiusa ⇒ LIVE assente dal main; OTHER = ESATTAMENTE [LIVE, TEMP MAIL, TEMP NUMBER, QR, DOWNLOADS]; LIVE naviga + aria-current + header; richiudibile con LIVE attivo; **deep-link #live → auto-aperta + persiste dopo reload**; collapsed: HOME prima icona + tooltip 5 moduli + OTHER espandibile; zero page errors |
| **r31_sidebar_e2e.mjs** (regressione, aggiornata alla nuova specifica) | **27/27 PASS** — sequenza completa (home,ai,analyzer,media,converter,compressor,images-pdf,vault,cleaner,settings,live,tempmail,tempnumber,qr,downloads), header gruppi, deep-link #tempnumber, persistenza chiusa/aperta dopo reload, tooltip collapsed |
| **r35 LIVE browser** (adattata al deep-link nav) | **17/17 PASS** — playback reale ancora verificato dopo il cambio sidebar |
| tsc + build | 0 errori · bundle finale `index-PBDtu3vD.js` |

Aggiornamento onesto dei test: le asserzioni r31 con la struttura PRE-r37 (LIVE dopo MEDIA, HOME assente dal nav, tooltip 4 moduli) sono state aggiornate alla NUOVA specifica richiesta dall'utente — nessuna asserzione indebolita: i check su persistenza, deep-link, collapsed, sequenze e assenza duplicati restano tutti (anzi: +1 check tooltip/ordine).

## 3. BINARI
ELF 32.578.952 B · PE 29.594.308 B · entrambi `1.0.0.36`, stamp `apex-fea639ed79e0ce6b`, bundle `index-PBDtu3vD.js`, `Nexus-Videos` compilato. Versioni .30–.35 NON toccate. Backend code invariato (cargo test 177/0 del round R36 resta valido).

## 4. CONSEGNA 1.0.0.36 (parent `0ABHCZPtUOydBUk9PVA` — tutti public reader)

| Artefatto | Size (B) | SHA256 | Drive ID |
|---|---|---|---|
| NEXUS-Setup-1.0.0.36.exe | 8.759.308 | `b50fe60f…f1d4` | `1X8TKzdSv-hJrDjXZNwlOxU4RLViPsDgt` |
| NEXUS-Portable-1.0.0.36.zip | 11.275.574 | `a6c0e006…9f1d4` | `1bPEQEdRGMV_sL3H1FJYF4X1bAfJVzoNX` |
| NEXUS-Linux-1.0.0.36.zip | 12.454.636 | `359d9598…269910` | `1F8P8xcTVgRjIFPZ_KcHgoudtplWOFrZx` |
| (recupero R36) NEXUS-Linux-1.0.0.35.zip | 12.453.667 | `bb574dd4…4ca414` | `1_IagUqge5iIw5a2Cwe-dFwE5v8lbQD4U` — **upload precedentemente rate-limited, ora completato** |

SHA completi: `NEXUS/installers/SHA256SUMS-1.0.0.36.txt`. Evidenza visiva: `documentation/screenshots/r37-sidebar-home-other.png`.

## 5. LIMITI RESIDUI (onesti)
1. Click-test Windows fisico (WebView2) — come da prassi, catena equivalente verificata su browser Linux reale.
2. Deep-link digitato a mano su PRIMO load (hash presente ma nessuna navigazione in-session): la sezione OTHER resta nello stato persistato (comportamento voluto: il plain reload non deve forzare apertura sopra la chiusura manuale dell'utente); ogni navigazione in-session (click/hashchange) rivela sempre la sezione.

---

## 6. DEFECT REGISTER — delta R37

### BUGS
- **Bug12** — Deep-link/hashchange verso un modulo OTHER non revealava la sezione quando il modulo era già quello attivo (effect `[pendingModule]` senza re-fire) e la race con l'hydration `settings_get` richiudeva la sezione con lo stato persistato stale. **FIXED** (`ensureAltroRevealed` deterministico da navigateToModule/onHashChange + intent ref; evidenza r37 20/20: deep-link #live auto-apre e persiste). Module: Shell/Sidebar. Severity: HIGH.
- **Bug13** — Chiusura manuale di OTHER non sopravviveva concettualmente all'hydration (poteva essere riaperta da merge stale). **FIXED** (intent-based: plain reload rispetta il persistato; navigazione esplicita rivela; user-close vince). Evidenza: r31 "persiste chiusa" 27/27. Severity: MEDIUM.

### GLITCHES
- **Glitch5** — HOME raggiungibile solo via brand (nessun item di navigazione esplicito). **FIXED** (HOME primo item nav, r37 requirement 1). Severity: MEDIUM (UX).

### ARTIFACTS
- Nessun nuovo artifact; screenshot `r37-sidebar-home-other.png` come evidenza.

### FINAL SUMMARY (delta)
- Bug round: 2 (2 fixed, 0 open) · Glitch: 1 (fixed) · Artifact: 0.
- **Totale mission R35→R37: 13 bug (13 fixed), 5 glitch risolti, 3 artifact fixed.**
- BLOCKED-by-environment: click-test Windows fisico; download-YouTube E2E (rete sandbox degradata).
- Moduli non pienamente verificati: NEXUS LIVE su WebView2 fisico (tutto il resto VERIFIED con evidenze).

— Fine register —
