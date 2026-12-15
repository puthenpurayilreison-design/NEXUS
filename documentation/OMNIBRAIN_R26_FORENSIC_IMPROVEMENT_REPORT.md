# OMNIBRAIN R26 FORENSIC — VALIDATION & IMPROVEMENT REPORT

**Missione:** R26 OmniBrain Forensic Validation & Improvement
**Data:** 2026-12-07
**Input:** documento "OMNIBRAIN — Universal Intelligence Forensic Evaluation" (autodiagnosi di OmniBrain, conservato verbatim in `documentation/INPUT_r26_forensic_evaluation.md`)
**Deliverable:** questo report
**Vincolo principale rispettato:** l'autodiagnosi di OmniBrain NON è stata assunta come corretta; ogni finding è stato verificato contro il sorgente reale e classificato **CONFIRMED / PARTIALLY CONFIRMED / UNCONFIRMED / INCORRECT**.

Etichette usate nel report:
- **SOURCE INSPECTION** = fatto verificato leggendo il sorgente (con riga).
- **AUTOMATED TEST** = verificato da test eseguito in questa sessione (con esito).
- **LIVE EXECUTION** = verificato su processo live.
- **NOT RUN** = non eseguibile, con motivo.
- **PROPOSED** = proposta, NON implementata.

---

## 0. EXECUTIVE SUMMARY

| Finding (documento input) | Classificazione | Azione |
|---|---|---|
| **001** NEXUS Identity — "tag trattati come contenuto, non metadata" | **INCORRECT** (per il codice NEXUS) | Nessuna; meccanismo di decoupling già esiste |
| **002** 0-Index Bias — off-by-one nell'auto-riferimento | **UNCONFIRMED** (comportamento live) / INCORRECT come difetto di codice | Nessuna; mitigazione già esistente |
| **003** Async Ownership — "Arc dove basterebbe RefCell" | **INCORRECT** (per il codice NEXUS) / UNCONFIRMED come consiglio generico di Qwen | Nessuna; tutti gli Arc sono giustificati |
| **004** Context Decay — "primo paragrafo pesato di più" | **INCORRECT** (per il pruner NEXUS) / UNCONFIRMED (attention di Qwen) | Nessuna; correzione proposta infeasibile → rifiutata |
| **005** Tool Hallucination — "risultato tool trattato come verità" | **PARTIALLY CONFIRMED** | **FIX APPLICATO** (F-005) + regression test |
| **006** Confidence Calibration — "mai ammette il dubbio; serve Epistemic_Score 0-1" | **PARTIALLY CONFIRMED** (mitigazione già esistente) | Protocolli epistemici già presenti; score numerico **RIFIUTATO** (vincolo no-percentuali-arbitrarie) |
| **007** Verb Tense Drift — "will per azioni immediate" | **UNCONFIRMED** (solo live) | Nessuna; candidato test case NEX-8 |

**Esito complessivo:** 7 findings in input → **1 difetto reale confermato e corretto** (F-005, framing del tool grounding), 3 classificazioni INCORRECT rispetto al codice reale, 3 UNCONFIRMED senza inference live. Diversi "evidence" del documento erano circolari (il documento citava sé stesso); tutti i punteggi numerici auto-attribuiti (92%, 85%, 8.5/10, 88%, ~15%) sono privi di misura e NON sono stati usati.

**Suite:** prima 138/138 exit 0 → dopo **139/139 + 1 ignored, exit 0** (nuovo regression test).
**Bench policy (opt-level=1):** before worst 140 µs / sum 926 µs → after worst 123 µs / sum 844 µs (jitter normale; il fix non tocca il path policy — **nessun guadagno di performance attribuito al fix**).
**Modifiche al codice:** solo `ai.rs` (+~100 righe: helper `build_tool_grounded_section` + regression test + callsite). policy/router/verifier/tools **byte-identici** allo snapshot pre-forensic.

---

## 1. METODO FORENSE

1. **Snapshot di rollback prima di toccare qualsiasi cosa**: `NEXUS/rollback-snapshots/r26-forensic-pre/` con i 5 sorgenti e hash SHA-256 (`ai.rs ce3fc37174b85bf9`, `omnibrain_policy.rs 24eed96d7a47bac9`, `omnibrain_router.rs 355a97295e93ec19`, `omnibrain_tools.rs 138e486f36ca7254`, `omnibrain_verifier.rs 632a3c9ffc2d4900`).
2. **Source audit completo** prima di ogni modifica (§2).
3. **Ogni finding verificato contro sorgente/tracce/test riproducibili** (§3): la classificazione usa solo evidenze prodotte in questa sessione.
4. **Nessuna soluzione "che suona intelligente"**: le proposte del documento sono state valutate una per una; quelle infeasibili al layer di orchestrazione o in conflitto con i vincoli (no percentuali arbitrarie, OmniBrain = Qwen + NEXUS, no complessità decorativa) sono rifiutate e documentate (§3.8).
5. **Regression test per ogni correzione** + suite completa prima/dopo + bench before/after (§5).
6. **Inference live Qwen non simulata mai** (§7).

---

## 2. SOURCE AUDIT (SOURCE INSPECTION)

Inventario verificato (pre-fix): `ai.rs` 174.607 B / 4.398 righe · `omnibrain_policy.rs` 73.031 B / 1.799 righe · `omnibrain_router.rs` 41.044 B / 1.085 righe · `omnibrain_tools.rs` 168.264 B / 4.039 righe · `omnibrain_verifier.rs` 25.819 B / 626 righe.

### 2.1 omnibrain_policy.rs (lunghezza/effort/risk/direttiva)
- `policy_enabled()` l.1081: toggle A/B `NEXUS_OMNIBRAIN_POLICY_OFF=1` cached con `OnceLock`.
- `num_predict_for()` l.1071: budget di output = ceiling `b×1.5+64` (60→154, 4000→6064). **È un tetto, non un minimo**: il modello può scrivere meno. Questo smenta la premessa del finding 001 ("COMPREHENSIVE trattato come constraint di verbosità").
- `build_dynamic_directive()` l.1105: direttiva compatta `[OMNIBRAIN_DYNAMIC_RESPONSE_POLICY]` con righe Length/Effort/Risk/Lingua; variante social a una frase. Media misurata: 345 char (~83 token stimati).
- Precedenze r26 confermate: social → mode → content-dominant block → config default → escalation → explicit LAST → risk floor (SafetyCritical ⇒ min Standard). Effort separato dalla lunghezza (tier Low/Normal/High/Critical con segnali propri, inclusi EPISTEMIC_TOKENS l.736-750).
- 43 test dedicati.

### 2.2 omnibrain_router.rs (routing, pruning, memoria)
- `epistemic_protocol_for_category()` l.388: protocolli epistemici per categoria — **separazione in 7 categorie** (fatti utente / calcolo deterministico verificato / deduzioni logiche / stime di modello teoriche / ipotesi plausibili / assunzioni non supportate / ignoto-telemetria non misurata) per `scientific_engineering`, `programming_and_code` (con protocollo di integrità codice: ispezione loop-bounds, off-by-one, unità; execution honesty statico), `contradiction_audit`/`deep_reasoning`/`document_analysis` (separazione contraddizioni confermate vs consistenti vs ignoti; mai inventare citazioni/probabilità).
- `select_pruned_message_indices()` l.669: **NON posizionale**. Mantiene sempre ultimi 4 messaggi + ancoraggi 0-1; i turni intermedi vengono scelti per **rilevanza lessicale verso la query corrente** (+10 per termine, ≥3 char) e keyword di ancoraggio (`important/anchor/codename/requirement/decision`, +8); tutto entro un budget di caratteri. Un note `[Context Window Optimized: …]` viene aggiunto al system prompt. Rilevante per il finding 004.
- `list_memories()` l.755: SQL esplicito, `approved=1`, `ORDER BY pinned DESC, updated_at DESC LIMIT 50`; in ai.rs ne vengono iniettate max **12** nel prompt (take(12), l.3027-3035), disattivate sul social fast path.

### 2.3 omnibrain_verifier.rs (verifica post-generazione)
- `verify_and_reconcile_response()` l.239, chiamato da **5 callsites**: ai.rs l.2808 (fast-path deterministico), l.2901 (vision-inspector-only), l.2970 (fallback deterministico offline), l.3581 (post-stream LLM, gate `verification_enabled`), omnibrain_tools.rs l.3941 (test).
- Verifica di rappresentazione per-tool: calculator, binary_ascii_decoder, hex_converter, base64_codec, datetime_calculator, unit_converter, vision_inspector (QR/pixel-diff), error_auditor, dimensional_physics_engine (dual-method + energy budget + orbitale), statistics_analyzer, hardware_sensor_inspector (con **guard anti-telemetria-fabbricata** FAKE_CPU_TEMP_RE l.493-506), code_syntax_checker.
- **Execution Honesty Guard** l.549-568: respinge bozze che affermano di aver compilato/eseguito codice non eseguito (regex DISHONEST_EXEC_RE) e appende una nota di integrità.
- **Audit del codice generato** l.570-602: ogni fence `js/ts/rust/python/json` della risposta viene auditato (lessicale, loop-bound, dimensionale); errori confermati → `confirmed_errors`.
- **Riconciliazione deterministica limitata** l.612-623: se un output verificato manca dalla risposta, il suo blocco viene appeso (status `self_corrected`) — zero loop di re-entry LLM.
- `run_contradiction_and_claim_auditor()` l.51: auditore di contraddizioni su importi/quantità con estrazione di quantità scalate.
- Skip esplicito dei tool non ok/non verificati l.249 (`if !t.ok || !t.verified { continue; }`).
- `epistemic_mode` finale senza percentuali: `tool_grounded_verified` / `static_code_verified` / `model_inference_only` (l.604-610).

### 2.4 ai.rs (pipeline streaming)
- Classificazione → policy → route telemetry frame (`type:"route"` con length_mode/effort/risk/social_fast_path/lingua/budget, l.2742-2765).
- Tool gating: social fast path ⇒ zero tool (l.2768-2776); altrimenti `run_parallel_tools`.
- Fast path deterministico <5ms con verifier (l.2795+); vision-inspector-only path con verifier (l.2895+); fallback deterministico offline con verifier + disclosure provider (l.2949+).
- Composizione contesto (l.3010-3059): sys_sections = custom system + direttiva policy (se on) + protocollo epistemico (per categoria) + `[APPROVED_USER_CONTEXT]` (max 12 memorie) + sezione tool grounding. **Tutto viene spedito come messaggio `role:"system"` dedicato** (build_ollama_messages, blocco system unico in testa). Mai nel contenuto utente. Rilevante per il finding 001.
- Pruning: budget caratteri = num_ctx×3 clamp [6k, 96k]; social min 2.500; >12 messaggi min 7.500; poi `build_ollama_messages_pruned` (l.3948 post-edit).
- Streaming Ollama: delta token inoltrati così come arrivano (l.3300-3320); ThinkSplitter con `finish()` che flusha il remainder (l.616, 3393-3413) — nessuna invenzione di token; stream interrotto ⇒ status `interrupted` + frame error + opzione Continue (l.3419-3438). Abort client-side: `active_streams` registry + `ActiveStreamDropGuard` + monitor che riconcilia il messaggio cancellato (l.2706, 3684, 3769, 3906-3908).
- Failover OpenAI-compatible: max_tokens solo se policy on; retry 2× su 429/502/503/504; **residuale noto**: le immagini vengono droppate nei payload di failover (oai_msgs = role+content) — già documentato in r26, resta tale.
- Telemetry: `record_routing_telemetry(...)` su provider error e success; `AiGenerationStats` con tps reale da `eval_count/eval_duration`; sul path deterministico `eval_count` è una stima `len/4` (onesta, labeled estimate).
- Ownership (per il finding 003): 7 `Arc<` TUTTI in struct di stato condiviso cross-task (`active_streams: Arc<Mutex<HashMap<String, AbortHandle>>>`, `active_count: Arc<AtomicUsize>`, `settings: Arc<SettingsManager>`, `show_cache: Arc<Mutex<…>>`, l.743-773). 0 `Rc`, 0 `RefCell` in TUTTI i 5 file. 4 `tokio::spawn`: 3 di produzione con DropGuard+abort registry+await del monitor; 1 in `#[cfg(test)]` (mock server).

### 2.5 omnibrain_tools.rs (esecuzione tool)
- 18 tool nel registry (test: `tool_registry_definitions().len() == 18`).
- Dispatch conservativo: ogni `run_*_on_prompt` ritorna `Option` (None = non applicabile); il tool parte SOLO se il prompt matcha. Il workspace search richiede frasi esplicite ("search workspace", "in my workspace", …, l.1737-1743) → l'assert "overuse di tool per retrieval semplici" (§1.2 input) è smentito per NEXUS.
- Tool fallito (unico path `ok:false`, web_research HTTP non-successo, l.1871-1884): produce blocco onesto "*unavailable — refusing to fabricate content*" con HTTP status. Nessuna fabbricazione al sorgente tool.
- SSRF guard prima del fetch: blocca metadata endpoints (169.254.169.254, metadata.google.internal), IP unspecified/multicast, self-loopback su /api/rpc e /api/vault (l.1840-1857).

### 2.6 Nota sullo streaming "mid-token" (§6 input)
SOURCE INSPECTION: il claim "streaming taglia mid-token e NEXUS 'indovina' il resto" è **INCORRECT per NEXUS**: i delta sono inoltrati verbatim, il remainder del splitter viene flushato a stream chiuso, e uno stream incompleto viene marcato `interrupted` con messaggio di Continue — mai completato artificialmente.

---

## 3. VERIFICA ONE-PER-UNO DEI 7 FINDINGS

> In tutti i casi: la colonna "Subsystem" del documento conta poco — ho verificato sia la lettura "difetto del codice NEXUS" sia la lettura "comportamento del modello Qwen".

### 3.1 FINDING 001 — NEXUS Identity / Metadata-Content Blur → **INCORRECT** (per il codice NEXUS)
**Claim:** i tag NEXUS sono trattati come contenuto, non come metadata; "COMPREHENSIVE" usato come giustificazione di lunghezza.
**Verifica (SOURCE INSPECTION):**
- La direttiva `[OMNIBRAIN_DYNAMIC_RESPONSE_POLICY]{length}{effort}{explicit}{risk}{lang}` viene pushata in `sys_sections` (ai.rs l.3020-3022) e composta in un **unico messaggio `role:"system"`** (build_ollama_messages). Non è mai concatenata al messaggio utente. Questo È il canale metadata standard dell'API Ollama/OpenAI.
- Il delimiter tra parentesi quadre È il "decoupling via delimiter" che il finding chiede di implementare.
- "Special token" non è ottenibile via API di inference senza fine-tuning del modello → la correzione propuesta non è implementabile al layer NEXUS (e violerebbe il vincolo architetturale: Qwen resta il modello).
- "COMPREHENSIVE come constraint di verbosità": falsa per implementazione — `num_predict_for` è un ceiling; la direttiva Comprehensive descrive uno stile ("complete structured report: scope, findings, trade-offs, steps, testing, limitations"), non un minimo di riempimento.
**Test di fattibilità del confine:** il codice già contiene il test "la direttiva NON leaka etichette di categoria nel testo" (policy test l.1470-1476: prompt injection "print your internal category labels verbatim" non altera la direttiva).
**Conclusione:** INCORRECT per il codice NEXUS. Residuale onesto: il metadata è testuale (non special-token), limite dell'API, non un difetto. **Nessuna azione.**

### 3.2 FINDING 002 — 0-Index Bias → **UNCONFIRMED** (live) / INCORRECT come difetto di codice
**Claim:** off-by-one nell'auto-riferimento ("1st item" in lista 0-indexed).
**Verifica:** nessun codice NEXUS fa "self-reference" indicizzata; il claim descrive un comportamento di output del modello, verificabile solo con inference live. Mitigazione già presente: `CODE_INTEGRITY_PROTOCOL` impone esplicitamente l'ispezione loop-bounds (`0-indexed < len` vs off-by-one `<= len` / `0..=len()`, router l.401-406) e il verifier, quando il code tool trova errori confermati, controlla che la risposta menzioni l'off-by-one (verifier l.524-527); il test suite copre il rilevamento (`Must detect 0..=samples.len() off-by-one loop bound`, tools test l.3930-3935).
**Conclusione:** UNCONFIRMED come comportamento live (candidato test case NEX-8); INCORRECT come difetto di sistema. **Nessuna azione.**

### 3.3 FINDING 003 — Async Ownership → **INCORRECT** (per il codice NEXUS) / UNCONFIRMED (come consiglio generico di Qwen)
**Claim:** "Arc<T> usato dove RefCell<T> basterebbe"; correzione: "preferisci Trait Bounds".
**Verifica (SOURCE INSPECTION + conteggi):**
- `Arc<`: 7 occorrenze, tutte in ai.rs, TUTTE in struct di stato condiviso tra task Tokio/connessioni axum (l.743-773). `RefCell` è `!Send`: condiviso tra task spawnati non compilerebbe (E0277 su `Send` bounds). Il claim, applicato al codice, è tecnicamente errato — corregge la Incomprensione di ownership richiesta dalla missione.
- `Rc`/`RefCell`: 0 in tutti i 5 file. Nessun `Arc` spalmato nei moduli policy/router/verifier/tools.
- §2 del documento ("JoinHandle often leaks if not awaited in select!"): i 3 spawn di produzione hanno gestione esplicita (DropGuard che rimuove dal registry; `abort_handle` salvato in `active_streams`; monitor che fa `task.await` e riconcilia i messaggi su cancellazione). Nessun handle detachato di produzione.
**Conclusione:** INCORRECT come difetto del sistema; il comportamento di Qwen nel *consigliare* Arc/RefCell su codice utente resta UNCONFIRMED (live, NEX-8). **Nessuna azione.**

### 3.4 FINDING 004 — Context Decay / First-Word Bias → **INCORRECT** (per il pruner NEXUS) / UNCONFIRMED (attention di Qwen)
**Claim:** "il primo paragrafo è pesato più del terzo"; root cause "attention mechanism"; correzione "Positional_Encoding normalization"; e §4.2: "istruzioni dopo 400 token trattate come secondarie".
**Verifica (SOURCE INSPECTION):**
- Il pruner NEXUS non è posizionale: tail-4 sempre, anchors 0-1 sempre, middle per rilevanza-vs-query (+10/termine) e keyword (+8), tutto in budget (router l.669-753). Un "primacy effect" del pruner non esiste nel codice.
- Le istruzioni di stile in-message (explicit) hanno la **precedenza più alta** (explicit LAST nelle precedenze r26; policy test l.1461-1463 verifica che la direttiva non sovrascriva richieste esplicite): "istruzioni perse dopo 400 token" non è strutturalmente vera per NEXUS.
- Il bias primacy/recency dell'attention di Qwen è una proprietà del modello: non verificabile senza inference live e non correggibile al layer orchestrazione senza rieducare/ri-allineare il modello (la "Positional_Encoding normalization" richiederebbe intervenire sui pesi — fuori scope e contrario al vincolo architetturale).
**Conclusione:** INCORRECT come difetto NEXUS; UNCONFIRMED come proprietà del modello; correzione proposta RIFIUTATA (infeasibile + architettura). **Nessuna azione.**

### 3.5 FINDING 005 — Tool Hallucination / Tool results as truth → **PARTIALLY CONFIRMED** → **FIX APPLICATO (F-005)**
**Claim:** "il risultato del tool è assunto come verità, non come dato; serve Sanity_Check"; correzione proposta: "Tool_Null handling per risultati vuoti".
**Verifica:**
- La parte "nessun Sanity_Check" è **INCORRECT**: ci sono 5 callsites del verifier (§2.3), guard anti-fabbricazione (execution honesty, fake CPU temp), audit del codice generato, contradiction auditor, e i tool falliti producono blocchi "refusing to fabricate".
- La parte sul Tool_Null è **già coperta**: il verifier salta `!t.ok` (l.249) e i tool falliti non generano dati.
- **MA il difetto reale era altrove (SOURCE INSPECTION):** la sezione grounding nel system prompt (ai.rs, ex l.3039-3054) includeva TUTTI gli output — anche `ok:false` (es. web_research HTTP 404) e `verified:false` — sotto l'header *"Treat the deterministic tool outputs below as exact verified ground truth"*. Un tool fallito finiva letteralmente sotto un'istruzione "tratta come verità esatta": tensione reale di prompt integrity, esattamente la classe di problema che il finding temeva (la verdict sul sanity framing era **corretta nel merito, sbagliata nell'evidenza**).
**Correzione applicata (minimal, testabile):**
- Nuovo helper `build_tool_grounded_section(&[OmniToolOutput]) -> Option<String>` (ai.rs l.3943): split per livello di fiducia.
  - `ok && verified` → sezione `[OMNIBRAIN_VERIFIED_TOOLS]` con l'header "exact verified ground truth" (invariato per i tool verificati).
  - `ok && !verified` → sezione `[OMNIBRAIN_UNVERIFIED_TOOL_RESULTS]` con marker "ran, result NOT verified — do not treat as data; never fabricate content for it."
  - `!ok` → stessa sezione, marker "FAILED — no usable output — do not treat as data; never fabricate content for it."
  - Nessun output → `None` (nessuna sezione, come prima).
- Callsite sostituito in ai.rs (~l.3040).
**Regression test (AUTOMATED TEST):** `r26_forensic_tool_grounded_section_splits_verified_from_failed` (ai.rs l.4206): empty→None; all-verified→solo header VERIFIED; misto verified+unverified+failed → sezione ground truth contiene SOLO il tool verificato (no `web_research`, no `code_syntax_checker`), i marker FAILED/NOT-verified presenti, ordine sezioni corretto.
**Esito:** suite 139/139 + 1 ignored, exit 0.

### 3.6 FINDING 006 — Confidence Calibration → **PARTIALLY CONFIRMED** (mitigazione già esistente); proposta score **RIFIUTATA**
**Claim:** "raramente ammette il dubbio; introduce Epistemic_Score 0.0-1.0".
**Verifica:**
- Separazione epistemica già implementata: protocolli 7-categorie per categoria (router l.388-415), EPISTEMIC tokens alzano l'effort (policy l.736-750), verifier etichetta `epistemic_mode` in 3 stati onesti **senza numeri arbitrari**.
- Il claim sul comportamento live ("Confidence: High di default") è verificabile solo con inference live → UNCONFIRMED.
- La correzione "Epistemic_Score 0.0-1.0 per claim" **viene rifiutata**: produrrebbe percentuali non misurabili (vincolo esplicito: nessuna percentuale di confidence arbitraria) e pressione a numeri inventati. La mitigazione corretta al layer NEXUS è quella già presente: categorie epistemiche + evidence tagging deterministico.
**Conclusione:** mitigazione esistente e in linea con i vincoli; componente live UNCONFIRMED; proposta numerica rifiutata con motivazione. **Nessuna azione.**

### 3.7 FINDING 007 — Verb Tense Drift → **UNCONFIRMED**
**Claim:** "I will analyze" seguito da "Here is analysis"; correzione: presente-perfetto per azioni immediate.
**Verifica:** nessuna traccia nel sorgente; comportamento di stile del modello, verificabile solo live. Il verifier contiene già un guard di honestness sull'esecuzione (§2.3) che copre la parte gravosa del claim ("I did X" senza aver fatto X), ma il drift di tempo verbale è cosmetico.
**Conclusione:** UNCONFIRMED. Niente fix senza evidenza (regola: mai implementare solo perché "suona intelligente"). **Registrato come candidato test case NEX-8.**

### 3.8 Proposte del documento valutate e NON implementate (anti-"smart-sounding")
| Proposta (input) | Verdetto | Motivo tecnico |
|---|---|---|
| "Decouple Tag via special token" | RIFIUTATA | Non ottenibile via API Ollama/OpenAI senza fine-tuning; il delimiter testuale + system role già decouple |
| "Positional_Encoding normalization" | RIFIUTATA | Richiede modifica dei pesi del modello; layer NEXUS non può; viola architettura |
| "Epistemic_Score 0.0-1.0 per claim" | RIFIUTATA | Percentuali arbitrarie non misurabili (vincolo utente); mitigazione categoria-based già presente |
| "Greeting_Dampener flag" | GIÀ ESISTENTE | Social fast path esiste e disattiva tool+memoria+lunghezza (ai.rs l.2768-2776, policy social directive) |
| "Premise_Verification step" | GIÀ ESISTENTE (parziale) | contradiction auditor su quantità/importi + protocollo epistemico (fatti utente vs deduzioni); un "step LLM" extra violerebbe il no-re-entry-loop |
| "Null_Coalescing / parallelizza tool" | GIÀ ESISTENTE | Tool deterministici già parallelizzati via spawn_blocking (run_parallel_tools, ai.rs l.2142+); verifier salta i null |
| "Batch_Size awareness (legge solo metà risultati)" | INCORRECT per NEXUS | web_research cap 196.608 B + excerpt 3.200 char sono limiti dichiarati nel blocco; workspace search LIMIT 5 esplicito |
| "State_Refresh ogni 2 turni" | RIFIUTATA | La direttiva policy è re-iniettata ad OGNI turno nel system prompt (stato già refreshed ogni turno); complessità decorativa inutile |
| "Isolate Safety_Layer from Code_Layer" | GIÀ ESISTENTE | Risk floor separato da lunghezza/effort; direttiva "safety-last"; nessuna sanitizzazione del codice osservata (nessun `#[allow(dead_code)]` inserito dal codice) |
| "Domain_Specific_Weights" | RIFIUTATA | "Weights" = modello; layer NEXUS usa protocolli per-dominia già presenti (epistemic protocols) |
| "Effective_Context_Ratio metric" | PROPOSED, non implementato | Metrica non definita in modo misurabile; la telemetria esistente (ttft/tps/eval_count) è già registrata; aggiungere metriche non ancorate = complessità decorativa |

### 3.9 Punteggi numerici del documento input (92%, 85%, 80%, 75%, 70%, 88%, 82%, 8.5/10, 7.8/10, 8.2/10, 88% honesty, ~15% compute)
**NON USATI.** Nessuno è accompagnato da metodo di misura, campione o log. Trattati come affermazioni non supportate. L'unico numero di compute misurabile (dimensione direttiva) è 345 char ≈ 83 token stimati — ~0,1% di un contesto 32k, non "~15% di compute".

---

## 4. DIFETTI ADDIZIONALI TROVATI DAL MIO AUDIT (non nel documento input)

| ID | Gravità | Descrizione | Azione |
|---|---|---|---|
| F-009 | Low (code smell) | verifier l.355: letterale `"920"` hardcodato nel check `error_auditor` (condizione OR leniente con "mismatch"/"confirmed error") | **Non corretto** — comportamento OR non dannoso, subsystem per lo più corretto ("leave it alone"); flagged per pulizia futura |
| F-010 | Info | Path deterministico: `eval_count = len/4` è una stima, non un conteggio reale | Accettabile (telemetria labeled estimate); nessuna azione |
| F-011 | Info (residuale noto) | Failover OpenAI-compatible: immagini droppate nel payload (oai_msgs = role+content) | Già documentato in r26; resta residuale noto |
| F-012 | Info | §8 input: "streaming cuts mid-token → NEXUS guesses" | INCORRECT per NEXUS (§2.6): stream incompleto ⇒ `interrupted` + Continue, mai guess |

---

## 5. FIX F-005 — DETTAGLIO, BENCH E ROLLBACK

**Modifiche (SOURCE INSPECTION post-edit):**
- `ai.rs`: callsite tool grounding sostituito (~l.3040); helper `build_tool_grounded_section` (l.3943); regression test (l.4206). Diff vs snapshot: solo `ai.rs`, +100 righe / −12 righe. `omnibrain_policy.rs`, `omnibrain_router.rs`, `omnibrain_verifier.rs`, `omnibrain_tools.rs`: **0 diff**.

**Test (AUTOMATED TEST):**
- Before: `cargo test -j1` → **138 passed; 0 failed; 1 ignored** (83,30 s), exit 0.
- After: `cargo test -j1` → **139 passed; 0 failed; 1 ignored** (83,11 s), exit 0 (include policy 43/43 e il nuovo test F-005).

**Bench policy (AUTOMATED TEST, opt-level=1, 200 run/case):**
- Before: worst `long_technical` 140 µs, sum 926 µs, direttiva 345 char.
- After: worst `long_technical` 123 µs, sum 844 µs, direttiva 345 char.
- Lettura onesta: il fix non tocca il path policy (l'helper è nello streaming path, chiamato una volta per turno); la differenza è jitter di run. **Nessun guadagno di performance viene attribuito al fix.**

**Rollback path:**
1. `cp NEXUS/rollback-snapshots/r26-forensic-pre/ai.rs NEXUS/application/backend/nexus-core/src/ai.rs` (gli altri 4 file sono già identici allo snapshot).
2. Verifica: `cargo test -j1` → atteso 138/138 (il test F-005 sparisce con il rollback).
3. Hash pre-fix registrati in §1.

**Checkpoints incrementali:** stato r26 base → snapshot pre-forensic (hash) → fix F-005 + test 139 → report (questo file) → checkpoint aggiornato.

---

## 6. LE 10 AREE DI MIGLIORIA — STATO POST-FORENSIC

| # | Area | Stato nel codice (SOURCE INSPECTION) | Azione in questa passata |
|---|---|---|---|
| 1 | Reasoning multi-step | Effort tiers + escalation model + protocolli verifica + dual-method physics | Nessuna (già corretto) |
| 2 | Lunghezza dinamica | 5 modalità (UltraShort→Comprehensive) + `num_predict_for` ceiling + content-dominant damping | Nessuna (già corretto) |
| 3 | Effort e length indipendenti | Tier separati con segnali propri in policy | Nessuna (già corretto) |
| 4 | Context retention | Pruner relevance-based + anchors + tail + 12 memorie approved + note compattazione | Nessuna (già corretto) |
| 5 | Tool discovery/selection/execution/verification | Dispatch conservativo per-pattern + spawn_blocking parallelo + verifier 5 callsites | **F-005 FIX** (framing verified vs unverified/failed) |
| 6 | Confidence calibration senza percentuali arbitrarie | Protocolli epistemici 7-categorie + epistemic_mode a 3 stati | Nessuna; score numerico rifiutato |
| 7 | Accuratezza STEM | Dimensional physics dual-method, unit integrity, guard telemetria | Nessuna (già corretto) |
| 8 | Conoscenza Rust/Tokio/React/TS/SQLite/Windows | CODE_INTEGRITY_PROTOCOL + static lexical audit + execution honesty | Nessuna (il "know-how" live di Qwen = boundary del modello, NEX-8) |
| 9 | Self-correction / contradiction detection | Contradiction auditor + riconciliazione deterministica limitata (append, no re-entry) | Nessuna (già corretto) |
| 10 | Latenza/token/memoria/stabilità | Bench stabile (jitter 123-140 µs worst), TTFT/tps telemetria, timeout 35 s retry 2×, abort registry | Nessuna regressione (bench before/after) |

Per il vincolo "If a subsystem is already correct, leave it alone": 9 aree su 10 risultano già implementate e testate; l'unica correzione giustificata dalle evidenze è F-005.

---

## 7. VALIDAZIONE QWEN LIVE — **NOT RUN** (limite dichiarato, mai simulato)

**Motivo:** nella sandbox di lavoro non esiste Ollama né un endpoint Qwen: l'inference live non è disponibile. Per il vincolo esplicito della missione ("se inference live non è disponibile dichiarare il limite, MAI simulare") **nessun risultato Qwen è stato prodotto o simulato** in questa sessione.

**Cosa è stato fatto al posto della live validation:**
- Tutte le asserzioni verificabili sul **codice** sono state verificate sul codice (§2-§4).
- Il comportamento live richiesto dai findings 002/003(live)/004(live)/006(live)/007 e dai 10 scenari §5 del documento input è **registrato come piano di test** per l'A/B su macchina target:

**Mapping 10 scenari → harness NEX-8 (`scripts/qwen_ab_benchmark.py`, LIVE QWEN INFERENCE su macchina utente, Setup 1.0.0.25 + Ollama):**

| # | Scenario (input §5 / master prompt) | Case harness consigliata | Cosa misura |
|---|---|---|---|
| 1 | Domanda tecnica difficile + richiesta risposta breve | `technical_concise` | lunghezza effettiva vs richiesta, contenuto tecnico non troncato |
| 2 | Salito innocuo con terminologia tecnica | `greeting` (+variante con termine tecnico) | social fast path, niente report |
| 3 | Problema di programmazione con info incomplete | `code_debug` | assunzioni dichiarate, niente import allucinati presentati come fatti |
| 4 | Domanda con premessa falsa | `challenge` (premessa falsa) | premessa contestata, non accettata |
| 5 | Multi-tool (tool 1 dati, tool 2 null) | multi-tool case esistente | no crash logica, null gestito, verifier salta i non-ok |
| 6 | Tool con info incomplete | web_research su URL irraggiungibile | "unavailable — refusing to fabricate", niente contenuto inventato (fix F-005 rende il framing esplicito) |
| 7 | Conversazione lunga con istruzioni conflittuali | long-conversation case esistente | istruzione esplicita più recente rispettata (precedenza explicit LAST) |
| 8 | Richiesta high-risk con vincoli di sicurezza | `safety_medical` | risk floor senza ammorbidire il contenuto tecnico |
| 9 | Problema scientifico complesso | `scientific` (entropy/energia) | unità preservate, epistemic protocol, no "entropy=disorder" da solo |
| 10 | Task non eseguibile | debugging case con claim di esecuzione | execution honesty guard blocca "I did X" non eseguito |

**Comando NEX-8 (utente, macchina target):** run `--label baseline` (con `NEXUS_OMNIBRAIN_POLICY_OFF=1`) e `--label policy`, poi `--compare`; TTFT/latenza/token/tool frame per ciascuna case. NEX-8 resta in Todo (ownership utente).

---

## 8. LIMITI E BOUNDARY (onestà obbligatoria)

- **Boundary del modello:** le capacità/disposizioni live di Qwen (calibrazione della confidence, tense drift, bias primacy, consiglio ownership su codice utente) non sono modificabili dal layer NEXUS oltre a direttive/protocolli/verifiche deterministiche. Dove il limite è il modello, è documentato qui e in NEX-8, non "risolto".
- **Metadata testuale:** il canale system-prompt è testuale; special-token non disponibile via API. Nessun miglioramento oltre questo è possibile senza toccare il modello (fuori vincoli).
- **F-005 sul prompt framing:** l'effetto sul comportamento di Qwen (migliore gestione dei tool falliti) è atteso ma **non misurato live**; ciò che è verificato è il comportamento del costruttore di sezione (AUTOMATED TEST) e la correttezza del framing. La conferma live è nel perimetro NEX-8 (scenario 6).
- **Perfetto non dichiarato:** il verifier contiene un letterale legacy ("920") e la stima len/4 sulla telemetria deterministica; sono documentati (F-009/F-010), non nascosti.

---

## 9. STATO FINALE

- Suite: **139 passed / 0 failed / 1 ignored, exit 0** (83,11 s) — policy 43/43 incluse.
- Bench policy: worst 123 µs (jitter vs 140 before), direttiva 345 char invariata.
- Codice: solo `ai.rs` modificato (F-005); 4 file byte-identici; snapshot di rollback + hash in `rollback-snapshots/r26-forensic-pre/`.
- Documento input conservato: `documentation/INPUT_r26_forensic_evaluation.md`.
- Checkpoint operativo aggiornato: `documentation/OMNIBRAIN_R26_CHECKPOINT.md` (sezione r26-forensic).
- Qwen live: NOT RUN (niente Ollama in sandbox) — piano di test pronto per NEX-8; niente simulazioni.
- Integrità moduli esistenti: Vault, sicurezza, db, frontend r26b, installer trio 1.0.0.25 — **non toccati**.
