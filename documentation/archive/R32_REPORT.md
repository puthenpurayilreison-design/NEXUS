# R32 REPORT — NEXUS Sidebar Reorganization + Delivery 1.0.0.31

**Data:** 2026-12-13 · **Versione consegnata:** 1.0.0.31 (Final-r31) · **Stato: COMPLETATA**

---

## 1. Obiettivo

1. **Sidebar R32** — riorganizzazione della navigazione nella gerarchia esatta richiesta, senza toccare il comportamento interno dei moduli.
2. **Consegna Windows 1.0.0.31** — vero EXE/installer contenente la nuova sidebar, con verifiche di compilazione, integrità e pubblicazione su Google Drive (senza sovrascrivere la .30).

---

## 2. Sidebar: gerarchia implementata

| Gruppo | Moduli (ordine esatto) |
|---|---|
| CORE & INTELLIGENCE | 1. NEXUS AI · 2. PC ANALYZER |
| MEDIA & TRANSFERS | 3. MEDIA DOWNLOADER · 4. NEXUS LIVE |
| FILE & DOCUMENT STUDIO | 5. FILE CONVERTER · 6. COMPRESSOR · 7. PDF STUDIO |
| SYSTEM & SECURITY | 8. PRIVATE VAULT · 9. SYSTEM CLEANER · 10. SETTINGS |
| OTHER (espandibile, in fondo) | 11. TEMP MAIL · 12. TEMP NUMBER · 13. QR STUDIO · 14. DOWNLOAD MANAGER |

Requisiti preservati: i primi 10 sempre visibili; i 4 secondari **esclusivamente** in OTHER (DOWNLOAD MANAGER spostato in OTHER e **distinto** da MEDIA DOWNLOADER; NEXUS LIVE subito dopo MEDIA DOWNLOADER); route/ID/RPC/permessi/stato invariati; default OTHER **chiusa**; auto-expand alla navigazione verso un modulo OTHER (inclusi deep-link `#hash` al mount); persistenza dello stato via `settings_save` (`sidebar_altro_open`); identità visiva invariata; nessun modulo nuovo/duplicato.

## 3. File modificati (sidebar)

| File | Modifica |
|---|---|
| `application/frontend/src/App.tsx` | `NAV_ITEMS` riscritto (15 item; sentinella `'Home'` con gruppo mai renderizzato, raggiungibile via brand); label `NEXUS AI` / `SYSTEM CLEANER`; analyzer→Core; downloads→Altro; `ALTRO_MODULE_IDS = ['tempmail','tempnumber','qr','downloads']`; auto-expand spostato da `navigateToModule` a `useEffect([pendingModule])` (copre anche deep-link); persistenza via `settings_save`. |
| `application/frontend/src/components/SidebarNav.tsx` | Union `NavGroupKey` + `'Home'`; header gruppo OTHER reso letterale (fix: prima renderizzava `{groupName}`); toggle `nav-altro-toggle` con `aria-expanded`; tooltip collapsed `"Other — <label>"`. |
| `application/frontend/src/modules/HomeDashboard.tsx` | **Non toccato** — i gruppi interni della dashboard sono solo presentazione. |

Nessuna modifica a backend, RPC, DB, permessi o logica dei moduli.

## 4. Verifiche eseguite e risultati

| # | Verifica | Risultato |
|---|---|---|
| 1 | `tsc --noEmit` | 0 errori |
| 2 | `npm run build` (Vite) | Verde → `web-bundle/index-B6K9nNA2.js` (374.71 kB) |
| 3 | Static check python (gruppi, ordine, 14 moduli ×1, label, auto-expand, OTHER) | ALL PASS |
| 4 | **E2E Playwright Chromium** `NEXUS/scripts/r31_sidebar_e2e.mjs` | **26/26 PASS** |
| 5 | E2E ripetuto contro **binario release 1.0.0.31** (asset SOLO embeddati, nessun `NEXUS_WEB_DIR`) | **26/26 PASS** |

Dettaglio E2E (26 test): default OTHER chiusa→10 item senza home; `nav-altro-toggle` + `aria-expanded`; header esatti dei 5 gruppi; aperta→14 item in sequenza esatta (`ai, analyzer, media, live, converter, compressor, images-pdf, vault, cleaner, settings, tempmail, tempnumber, qr, downloads`), zero duplicati; i 4 secondari navigano e renderizzano (marker reali); auto-expand da chiusa via dashboard ("Open Manager"→DOWNLOAD MANAGER); deep-link `#tempnumber` auto-expand al mount; persistenza reload (chiusa e aperta); collapsed: tooltip `"Other — TEMP MAIL, TEMP NUMBER, QR STUDIO, DOWNLOAD MANAGER"` + toggle cliccabile; LIVE e MEDIA DISTINCT entrambi renderizzati. Screenshot: `documentation/screenshots/r31-sidebar-other-open.png`, `r31-download-manager-in-other.png`.

## 5. Build Windows 1.0.0.31 (PE reale, non rinominato)

- Versione bumpata `1.0.0.30` → `1.0.0.31` in: `nexus-host/build.rs` (FILEVERSION/PRODUCTVERSION/FileVersion, l.165–174), `scripts/nexus_setup.nsi` (APP_VERSION, VIProductVersion, OutFile, payload pack31, commento Final-r31).
- **Compilazione:** `cargo xwin build --release --target x86_64-pc-windows-msvc -j1` — `Finished release [optimized] in 12m 31s`, 0 errori.
- **PE:** 29.090.816 B, `PE32+ executable for MS Windows (GUI), x86-64` — risorsa versione `1.0.0.31` presente (UTF-16).
- **Stamp asset embeddati:** `apex-ec8a388d1efd7b6a` nel PE == ricalcolo FNV-1a indipendente sui 40 file del bundle R32 su disco (match esatto). Il PE contiene `nav-altro-toggle` e `index.html` → `index-B6K9nNA2.js`: **la sidebar nuova è dentro l'EXE**.
- **NSIS:** makensis OK → installer compresso al 29.6%, stringa versione `1.0.0.31` presente.

## 6. Build Linux 1.0.0.31 (coerenza cross-platform)

- `cargo build --release -j1` — `Finished release [optimized] in 8m 37s`, 0 errori. ELF 36.659.176 B, stesso stamp `apex-ec8a388d1efd7b6a`.
- **E2E 26/26 eseguito contro questo ELF** (vedi §4 riga 5): il binario consegnato serve la sidebar nuova correttamente.

## 7. Artefatti (percorsi locali + SHA256)

File: `NEXUS/installers/SHA256SUMS-1.0.0.31.txt`

| Artefatto | Dimensione | SHA256 |
|---|---|---|
| `NEXUS-Setup-1.0.0.31.exe` | 8.743.720 B | `bf1d83790b6f15ff0e6ea6200cc362c039af3eb006b5e4c43c6c590ca4ad259d` |
| `NEXUS-Portable-1.0.0.31.zip` | 11.296.904 B | `752be0e1679c8ddf21484f7dad8b2ce447bb6e4e07b0f577207b9632cec28b9a` |
| `NEXUS-Linux-1.0.0.31.zip` | 12.608.488 B | `4e3b6eae8f0a1486304fc4704b5b28379bed9f74b559d5bcd27a843a61c0a5ca` |
| `pack31/NEXUS-Portable/NEXUS.exe` (payload) | 29.090.816 B | `9c3984c44f49afeb107e7a43868cf5f76176418b351450721399c8a6250cf0ac` |

Percorsi: `NEXUS/installers/` (artefatti finali), `NEXUS/pack31/` (payload sorgente, speculare a pack30). La release **1.0.0.30 non è stata toccata** (verificato su Drive: `NEXUS-Setup-1.0.0.30.exe` intatto, 8.554.158 B).

## 8. Google Drive — upload e permessi

Cartella parent `0ABHCZPtUOydBUk9PVA` (stessa delle release precedenti). Tutti e 3 i file caricati e resi **pubblici "chiunque col link — lettore"**; permesso `anyoneWithLink/reader` **riverificato via API** su ciascun file.

| File | ID Drive | Link diretto |
|---|---|---|
| NEXUS-Setup-1.0.0.31.exe | `1EwZZsu5H4pflfp4HCA7EPn8xjU4Z6sZ9` | https://drive.google.com/uc?export=download&id=1EwZZsu5H4pflfp4HCA7EPn8xjU4Z6sZ9 |
| NEXUS-Portable-1.0.0.31.zip | `1GTqhHBwnRH24K5njXH7tXb4POQBb7VnL` | https://drive.google.com/uc?export=download&id=1GTqhHBwnRH24K5njXH7tXb4POQBb7VnL |
| NEXUS-Linux-1.0.0.31.zip | `15z-8t7soPYHnxAcKWfHRzl5Tc6lUtjzr` | https://drive.google.com/uc?export=download&id=15z-8t7soPYHnxAcKWfHRzl5Tc6lUtjzr |

Link visualizzazione (webViewLink): `https://drive.google.com/file/d/<ID>/view`.

## 9. Limiti verificativi onesti (trasparenza)

- Il PE Windows **non può essere avviato** nell'ambiente Linux sandbox: l'E2E dell'artefatto è stato fatto sull'ELF Linux compilato **dal medesimo sorgente e dal medesimo bundle embeddato** (stesso stamp `apex-ec8a388d1efd7b6a`), con verify byte-level del PE (risorsa versione, stringa sidebar, riferimento bundle). Un doppio-click smoke test su Windows fisico resta consigliato prima di distribuzioni massarie.
- Il payload NSIS proviene da `pack31/` (nuovo NEXUS.exe .31 + icon/README/LICENSE da .30, invariati).

## 10. Residui

- **NEX-8** (A/B Qwen) — assegnato all'utente, Todo su Linear.
- Notion/Figma non aggiornati in R32 (scope: sidebar + consegna; aggiornamento documentale opzionale su richiesta).
