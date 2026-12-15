# OMNIBRAIN — DYNAMIC RESPONSE INTELLIGENCE AUDIT (r25)

**Data:** 2026-12-12 · **Autore:** OmniBrain engineering (Arena agent) · **Status: IMPLEMENTATO E VERIFICATO (deterministico) / LIVE-INFERENCE NON RUN (vedi §14)**

Master prompt di riferimento: `NEXUS_OmniBrain_Dynamic_Response_Intelligence_Master_Prompt.txt` (v1.0, REISON VISION).

---

## 1. Existing architecture (PHASE A — forensic inspection, LIVE)

Tutti i percorsi verificati con `grep`/`sed` sul codice reale, non inferiti.

| Componente | File/simbolo reale | Responsabilità | Stato pre-r25 |
|---|---|---|---|
| Inference entry point | `nexus-core/src/ai.rs` → `AiManager::start_chat_stream` (l.2226) | streaming chat via Ollama + fallback `openai_compatible` | OK |
| Request classification | `nexus-core/src/omnibrain_router.rs` → `classify_task` (l.176) | profilo task → 6 execution modes (FAST/DEEP/VISION/CODE/TOOL/RESEARCH), keyword-based | Nessuna classe social; nessuna lunghezza risposta |
| Route selection | `omnibrain_router.rs` → `select_optimal_route` (l.419) | provider/modello per RAM headroom + perf telemetria | OK |
| Epistemic protocols | `omnibrain_router.rs` → `epistemic_protocol_for_category` (l.388) | protocolli anti-fabbricazione per categorie ad alto rigore | OK (intatti) |
| System prompt assembly | `ai.rs` ~l.2983 (blocco `sys_sections`) | custom sys + riga statica "concise" + epistemic + memories + tool grounding | **Solo** config statica `detail_level` |
| Message construction/pruning | `ai.rs` → `build_ollama_messages_pruned` (l.3893) + `select_pruned_message_indices` | budget char = num_ctx×3 clamp(6k,96k); >12 msg → 7.5k | Esiste; nessuna consapevolezza del task |
| Tool routing | `ai.rs` → `run_parallel_tools` (l.2141) | 16 tool deterministici + workspace search (DB) + web research (rete) — girava su **ogni** prompt | **Spreco su social** (§10/REVIEW 014) |
| Memory | `list_memories(db, approved_only)` — lettura DB su ogni turno | contesto approvato utente | Girava anche su "hi" |
| Token estimation | budget char ≈ tokens×3 (euristica) | nessun conteggio tokenizer reale | approssimativo, onesto |
| Generation params | temperature 0.6, num_ctx per-route, thinking per-route | — | OK |
| Streaming | mpsc channel, frame `meta`/`route`/`tool`/`token`/`verification`/`done`, `cancel_stream` | TTFT tracciato, cancellation | OK (intatto) |
| Verification | `omnibrain_verifier.rs` (`verify_and_reconcile_response`) | reconcile claims vs tool outputs | OK (intatto) |
| Telemetry | `record_routing_telemetry` (router l.871) + `get_telemetry_summary` | DB `ai_routing_telemetry` (cap 1000 righe) | Ora include policy nel frame `route` |
| Deterministic fallback | `ai.rs` ~l.2955 ("Pure Deterministic Fast-Path") | TOOL mode → output senza LLM (funziona offline) | OK (condizione `!tool_outputs.is_empty()` preservata) |
| Response-length logic esistente | **NESUNA** (solo `AiRuntimeConfig.detail_level` statico: concise/standard/detailed, `normalized()` l.152) | — | **Root cause principale** |

## 2. Existing response-length behavior (pre-r25)

- **Nessuna policy dinamica.** Unica leva: `detail_level` di config ("concise" → una riga fissa nel system prompt). Nessun parsing delle istruzioni esplicite nel messaggio ("briefly", "solo il comando", "in depth"…).
- Saluti/acknowledgements ricevevano lo stesso trattamento di richieste complesse: esecuzione di 16+ tool regex, ricerca workspace su DB, tentativo web fetch, pruning contesto completo → **TTFT degradato e spreco** senza benefici.

## 3. Root causes di verbosità insufficiente/eccessiva (PHASE B)

1. **Classificazione senza dimensione "lunghezza"** — `classify_task` decide solo il *routing* (modello/tier), mai la strategia di risposta.
2. **Lunghezza ed effort confusi** — REVIEW 003: impossibile distinguere "risposta breve ad alto sforzo di verifica" (es. "Short answer: should I use a mutex here?").
3. **Istruzioni esplicite ignorate** — §1.7 violata: "only the command" non aveva effetto.
4. **Nessun riconoscimento social** — CASE 001–003/020 non coperti; nessun fast path.
5. **Nessun risk-tiering** — §5.4: nessuna protezione contro la brevità che rimuove caveat critici (medico/legale/distruttivo).
6. **Tool/memoria incondizionati** — violazione §5.1/§10/REVIEW 014 per messaggi banali.

## 4. Latency bottlenecks esistenti

- `run_parallel_tools` su ogni turno (spawn_blocking + 16 matcher regex + workspace DB search + web fetch opportunistico).
- `list_memories` (query DB) su ogni turno.
- Pruning aggressivo solo per conversazioni >12 messaggi; per saluti il budget restava pieno.
- La classificazione stessa era già sub-ms (`classify_task` — misurato nel bench r25 combinato).

## 5. Dynamic classification design (implementato)

Nuovo modulo `nexus-core/src/omnibrain_policy.rs` (pub, puro, deterministico):

- `detect_social(prompt, has_technical_payload)` — 5 famiglie linguistiche (greeting/thanks/farewell/ack in en/it/es/fr/de/pt/nl/ru/el/ja/zh/ko native + romanizzate), fold diacritici (`fold_diacritics`), frasi multi-parola (`SOCIAL_PHRASES`: "good night", "see you", "grazie mille"…), escape tecnici (`NON_SOCIAL_MARKERS`, code fence, URL). Regola di lunghezza: ≤4 token social-confirmed sempre social; ≤6 token senza "?" social; >6 mai.
- `detect_explicit_style(prompt)` — override espliciti multilingue con priorità Comprehensive > UltraShort > Detailed > Short; **finestra leading** (≤240 char: tutto; >240: primi ~160 char fino a sentence boundary) per checklist §23-08 (istruzioni quotate nei documenti non sono comandi).
- `estimate_complexity` — segnali saturanti: lunghezza, question marks, multi-part, code fence, URL, documenti, densità tecnica (`TECH_TERMS`), segnale di correzione/sfida (CASE 015).
- `estimate_risk` — `SAFETY_CRITICAL` (comandi distruttivi, dosi/medicinali token-based, legale, finanziario critico, security offensiva, produzione) / `ELEVATED` / `Normal`.
- `detect_language` — script ranges (CJK/kana/hangul/cirillico/arabo) + stopwords latine ponderate (it/es/fr/de/pt/en).
- `estimate_tokens` — euristica onesta: latino ≈4.2 char/token, CJK ≈1.7 (documentata come **stima**, non tokenizer esatto — REVIEW 010).

## 6. Adaptive length policy (implementata)

`LengthMode` = UltraShort | Short | Standard | Detailed | Comprehensive con `soft_output_budget_tokens` = 60/240/700/1600/4000 (§4.6: target morbidi, non quote). Ordine di precedenza:

1. **Risk floor**: SafetyCritical ⇒ mai sotto Standard (CASE 016 — i caveat non si accorciano mai via).
2. **Override esplicito** dell'utente (§1.7) vince su tutto.
3. Social ⇒ UltraShort.
4. Euristiche per execution mode (FAST/TOOL→Short, CODE/RESEARCH/VISION→Standard, DEEP→Detailed).
5. Config `detail_level` come default quando nessun segnale esplicito.
6. Complessità ≥0.72 ⇒ escalation di un gradino.

## 7. Adaptive effort policy (implementata)

`EffortTier` = Low | Normal | High | Critical — **indipendente dalla lunghezza** (REVIEW 003):
- Critical: risk SafetyCritical ∨ complessità ≥0.75.
- High: complessità ≥0.5 ∨ mode DEEP/CODE/RESEARCH/VISION.
- Low: social ∨ complessità ≤0.25.
- Normal: resto.
Direttive per tier nel `directive` (verifica proporzionata, §5.4/§11).

## 8. Context & token-budget improvements

- Social fast path ⇒ `prune_budget` ≤2.500 char (TTFT più rapido).
- `estimate_prompt_tokens` per-turn (euristica documentata); budget output soft per mode.
- Nessuna silent-truncation: i protocolli epistemici e il tool grounding restano **sempre** iniettati (la policy è additiva, mai sottrattiva).

## 9. Tool-selection improvements

- `social_fast_path ⇒ tool_outputs = Vec::new()` — 16 matcher deterministici + workspace search + web fetch **saltati** per saluti/ack (§5.1/§10/REVIEW 014).
- Gate sicuro: TOOL mode non è mai social (`compute_policy` disabilita social su `execution_mode == "TOOL"`) → calcolatrice/conversioni restano determinstiche.
- `action == "continue"` invariato.
- Lettura memoria DB saltata sui social (nessun contesto utile da iniettare).

## 10. Files changed

| File | Modifica |
|---|---|
| `nexus-core/src/omnibrain_policy.rs` | **NUOVO** — motore policy completo + 28 test + benchmark #[ignore] |
| `nexus-core/src/lib.rs` | +1 riga: `pub mod omnibrain_policy;` |
| `nexus-core/src/ai.rs` | 7 punti chirurgici: import, `compute_policy` post-classify, policy nel frame `route`, tool gating, direttiva dinamica (sostituisce la riga statica "concise"), memoria skip su social, prune budget social |

Zero modifiche a: vault, crypto, nexus-desktop, frontend, router esistente (classify_task/select_optimal_route/epistemic invariati).

## 11. Tests added (AUTOMATED — LIVE execution)

`cargo test -p nexus-core --lib omnibrain_policy` → **28/28 PASS**:

- **Matrice §14 completa (CASE 001–020)**: 001 hi ✓ ultra-short+fast-path · 002 hello! ✓ · 003 thanks ✓ · 004 RPC ✓ short-not-social · 005 calc ✓ TOOL-short · 006 WAL ✓ standard-range · 007 in-depth ✓ Detailed+High · 008 compiler error ✓ CODE/High · 009 audit ✓ Detailed · 010 only-command ✓ UltraShort+explicit · 012 complete plan ✓ Comprehensive · 013 capability ✓ · 014 run tests ✓ not-social · 015 challenge ✓ re-eval · 016 dose medico ✓ **brevity floor** + Critical · 017 tell-me-everything ✓ Comprehensive · 018 short-mutex ✓ Short+explicit · 019 comparison ✓ · 020 good night ✓ social.
- **Robustezza §23**: saluti multilingue (9 lingue incl. cirillico/CJK nativi) · greeting in richiesta tecnica NON social (EXAMPLE 16) · config concise/detailed interplay · istruzioni quotate in documento NON comandi (checklist 08) · adversarial label-forcing non leak (checklist 09) · token est sanity · **indipendenza effort/length** (REVIEW 003: "wipe production database" breve ⇒ Critical) · edge-cases no-panic.
- **Benchmark §14/§15** (`benchmark_policy_latency_by_category`, #[ignore]).

**Suite completa:** `cargo test -p nexus-core --lib` → **123 passed / 0 failed / 1 ignored, exit 0** (baseline pre-r25: 95 passed; 95+28=123 ✓ zero regressioni; run finale 84s).

## 12. Exact commands and exit codes (LIVE)

```
cargo check -p nexus-core                                    → Finished dev (CLEAN, 0 warnings)
cargo test -p nexus-core --lib omnibrain_policy              → 28 passed; 0 failed   (exit 0)
cargo test -p nexus-core --lib                               → 123 passed; 0 failed; 1 ignored (exit 0, 84.08s)
cargo test -p nexus-core --release --lib …benchmark --ignored → build OOM-killed (2GB sandbox; vedi §14)
CARGO_PROFILE_DEV_OPT_LEVEL=1 cargo test … benchmark --ignored --nocapture → ok (exit 0, 0.17s test time)
cargo build --release -j 1 -p nexus-host                     → Finished release (1m50s, exit 0)
host smoke: /api/health → {"status":"ok"} · UI index-B4YHB8oT.js · RPC vault_status {"ok":true} (cmd schema)
```

## 13. Benchmark — before/after (LIVE, opt-level=1; release stimato più rapido)

**Overhead classificazione+policy per categoria** (200 run/case, µs/call):

| Categoria | µs/call |
|---|---|
| greeting ("hi") | **13** |
| greeting multilingue | 45 |
| simple factual | 65 |
| calc deterministico | 56 |
| spiegazione breve | 39 |
| spiegazione profonda | 46 |
| code debug | 46 |
| deep audit | 43 |
| explicit only-command | 40 |
| challenge | 34 |
| safety medical | 37 |
| comprehensive | 33 |
| explicit short | 36 |
| comparison | 59 |
| farewell | 32 |
| mixed intent | 34 |
| long technical (480 parole) | 137 |

**Worst case 137µs** = <0.1% di un prefill LLM tipico (centinaia di ms–secondi). Somma medie 816µs su 18 casi. **Direttiva media 346 char ≈ 83 token stimati** di overhead di sistema — il costo della policy nel prompt.

**Before/after effettivi sul comportamento (stesso input, stessa pipeline):**

| Input | Before (pre-r25) | After (r25) |
|---|---|---|
| "hi" | tools scan + DB memory + web fetch attempt + budget pieno; nessuna direttiva lunghezza | **fast path**: 0 tool, 0 memoria, prune 2.5k, direttiva "ONE short natural sentence" |
| "Only give me the command…" | nessun riconoscimento; risposta a discrezione del modello | UltraShort forzato via direttiva esplicita |
| "Short answer: dose di paracetamolo?" | no risk-tiering (brevità poteva troncare caveats) | Standard floor + Critical effort + caveat-preservation nel directive |
| "…failure modes in depth" | Solo epistemic protocol | Detailed forzato + High effort |
| "Tell me everything about this architecture." | nessun segnale | Comprehensive forzato |

## 14. NOT RUN (onestà per §26)

- **A/B inference end-to-end** (esempi generati dal modello prima/dopo, TTFT/P95 per categoria, token consumption reale): **NOT RUN** — nessun backend Ollama/provider nel sandbox (`detect_ollama_binary_installed` false; `start_chat_stream` richiede endpoint live). Il layer deterministico è interamente testato; il comportamento LLM con la direttiva iniettata va validato su macchina utente (riquadro in §19).
- Benchmark in profilo `--release`: **NOT RUN** (OOM al link su sandbox 2GB); usato opt-level=1 dev (upper bound onesto).
- Verifica umana di suitable-ness su campioni reali (§15-A human-rated): **NOT RUN** — richiede utente.

## 15. Quality evaluation results

- Matrice §14: 20/20 casi coperti da test automatizzati, esiti tutti conformi alle aspettative del master prompt.
- Failure modes §17 prevenuti e testati: greeting→deep reasoning (NO, test), espliciti ignorati (NO, test), safety accorciata (NO, floor test), label leak (NO, test), tool su saluti (NO, fast-path), quote-in-document come comando (NO, test).
- Regressioni: 0 (suite completa 123/123; host smoke OK; RPC/vault intatti).

## 16. Regressions trovate durante lo sviluppo e risolte (PHASE G, reali)

1. `detect_social` non riconosceva "Good night." (bigramma) → `SOCIAL_PHRASES`.
2. "olá"/"perché"/"più" fallivano per diacritici → `fold_diacritics` nel tokenizer (oltre che nelle frasi).
3. "Привет"/"こんにちは" non social (script nativi) → parole cirilliche/greche/CJK native nelle liste.
4. "Only give me the command" non matchato → pattern "only give me"/"give me only"/"dammi solo".
5. "I think your previous answer is wrong." → effort Low (troppo) → segnale CHALLENGE in complessità.
6. "dose of paracetamol" → risk Normal (troppo basso) → `MEDICAL_CRITICAL_TOKENS`.
7. Istruzione citata a metà documento letta come comando utente → finestra leading in `detect_explicit_style` (checklist §23-08).
8. Borrow error `res.headers_mut()`/is_html e nesting CSP in build.rs (sessione precedente r24) — già risolti e documentati.

## 17. Known limitations

- `detect_explicit_style` è basato su pattern multilingue — non copre parafrasi arbitrarie; la finestra leading è un'euristica (istruzioni reali precedono il contenuto).
- `estimate_tokens` è una stima (REVIEW 010: onesto); i conteggi reali arrivano da `usage` del provider nei meta.
- Il comportamento effettivo del modello di fronte alla direttiva dipende dal modello (Qwen 3.5 family); la policy garantisce la *strategia*, non la compliance perfetta — da validare su hardware utente (§14).
- Language detection per lingue non latine copre script (ru/el/ar/zh/ja/ko), non romanizzazioni arbitrarie.

## 18. Rollback procedure

Tre file toccati → revert chirurgico:
1. `git checkout <pre-r25-sha> -- nexus-core/src/ai.rs` (o rimuovere i 7 punti marcati `r25`/`OMNIBRAIN r25`),
2. rimuovere `pub mod omnibrain_policy;` da `lib.rs`,
3. `rm nexus-core/src/omnibrain_policy.rs`,
4. `cargo check -p nexus-core && cargo test -p nexus-core --lib` (atteso 95/95 pre-r25).
Nessuna migrazione DB, nessun artefatto persistente, nessuna dipendenza nuova.

## 19. Recommended future work

1. Validazione live su macchina utente: A/B 20-case matrix con Qwen 3.5, TTFT/P95 per categoria (§15-B), token usage reale (già in meta), human rating (§15-A).
2. Persistere `length_mode`/`effort` nelle colonne telemetria per aggregazioni SQL (richiede ALTER — flagship-safe, db.rs già gestisce ALTER pattern).
3. Estendere `detect_explicit_style` con frasi dal feedback reale (anonymized, privacy-preserving).
4. "shorter"/"explain more" come delta rispetto alla policy del turno precedente (richiede ultimo mode in conversazione — oggi shift assoluto documentato).
5. Fast path anche per follow-up banali riconosciuti dal contesto (CASE N) quando il telemet show stabile.

## 20. Labeling (richiesto dal master prompt)

- **Live execution**: tutto §11/§12 (compilazione, test, benchmark, smoke host).
- **Automated tests**: 28 test policy + suite 123.
- **Mock tests**: nessuno necessario (tutte le funzioni pure girano su input reali).
- **Manual review**: esempi before/after §13 (comportamento pipeline dedotto dal codice reale, non da output generato).
- **Design proposals**: §19 (futuro).
- **Unverified assumptions / NOT RUN**: §14 (A/B inference live, benchmark release, human rating).
