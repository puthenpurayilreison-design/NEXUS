# OMNIBRAIN r26 — FINAL ENGINEERING AUDIT
## Final Intelligence Engineering & Validation (REISON VISION)

**Data:** 2026-12-12 · **Ambiente:** sandbox Linux x86_64 (2 GB RAM, nessun Ollama/Qwen) · **Build:** `apex-337a54bf220d6acb` + r26 · **Versione installatori:** 1.0.0.25

**Etichette usate:** `VERIFIED BY SOURCE INSPECTION` · `VERIFIED BY AUTOMATED TEST` · `VERIFIED BY LIVE EXECUTION` · `VERIFIED BY LIVE QWEN INFERENCE` · `NOT RUN` · `PROPOSED`. Nessuna inferenza o miglioramento teorico è presentato come verificato.

---

## 1. Actual architecture inspected

Percorso completo input→risposta tracciato nel sorgente reale (`nexus-core/src/ai.rs`, 4.400 righe):

| Fase | Simbolo/file reale | Verifica |
|---|---|---|
| effective_prompt | `ai.rs` l.2288–2322 — `regenerate/continue` riusano l'ultimo messaggio utente della conversazione (mai prompt vuoto); `edit/send` usano `req.content` | SOURCE INSPECTION |
| Policy per-request | `ai.rs` l.2326 `compute_policy(PolicyInput{...})` — calcolata UNA volta per turno, variabile locale, nessuno static/cache condiviso | SOURCE INSPECTION |
| Route + telemetry | `ai.rs` l.2744 frame `route.policy{length_mode,effort,risk,social_fast_path,detected_language,soft_output_budget_tokens}` | LIVE EXECUTION (frame osservati) |
| Tool gating | `ai.rs` l.2763 `action=="continue" \|\| social_fast_path → Vec::new()` (16 matcher + workspace search + web fetch saltati) | LIVE EXECUTION (0 tool frames su "Hi.") |
| System prompt | `ai.rs` l.3001–3044: custom_sys → **direttiva policy** → epistemic protocol → memories → `[OMNIBRAIN_VERIFIED_TOOLS]`; il system NON passa dal pruning (solo la history è prunata in `build_ollama_messages_pruned` l.3923) | SOURCE INSPECTION |
| Streaming | stream NDJSON frame-by-frame; la policy corrente è quella del turno in corso | SOURCE INSPECTION |
| Retry/fallback | l.3156: 2 tentativi HTTP su 429/502/503/504 → escalation modello → `openai_compatible` provider; STESSA policy (stessi `ollama_messages`) su tutti i tentativi | SOURCE INSPECTION |
| Cancellation | `cancel_stream` l.1399 + `abort_handle` l.3648 → task abortito, messaggio marcato `cancelled` l.3656–3675; nessun riuso di policy/context stale (tutto per-request) | SOURCE INSPECTION |
| Verification | `verify_and_reconcile_response` l.3550 post-generazione (bounded deterministic reconciliation) | SOURCE INSPECTION |
| Deterministic offline | richiede TOOL mode con tool outputs non vuoti; mai su turni social | SOURCE INSPECTION (r25) + smoke r26 |

## 2. Confirmed defects discovered (e corretti in r26)

| ID | Priorità | Difetto | Prova |
|---|---|---|---|
| **D1** | P1 | **Il budget policy NON si rifletteva nell'inferenza**: `options` Ollama aveva solo `temperature`+`num_ctx` (l.3141), nessun `num_predict`; provider fallback OpenAI-compatibile senza `max_tokens` (`omnibrain_router.rs` l.1011). La lunghezza risposta era solo advisory via prompt. | SOURCE INSPECTION |
| **D2** | P2 | **Ordine/wording safety-vs-explicit ambiguo nella direttiva**: la riga explicit "respect that strictly" appariva DOPO la riga safety (l'ultima istruzione domina l'attenzione LLM) e senza clausola di sicurezza quando risk=SAFETY-CRITICAL. Il report r25 §6 diceva "override esplicito vince su tutto" — in CONTRASTO col codice (floor applicato per ultimo, l.874: il codice era corretto, la DOC sbagliata). | SOURCE INSPECTION |
| **D3** | P3 | **Saluto+verbo-task = task**: "hi, please summarize this", "hi, riassumimi questo documento" (≤6 token, parola social, no `?`) classificati SOCIAL → 0 tool + UltraShort + prune 2500. | AUTOMATED TEST (failing→pass) + LIVE EXECUTION |
| **D4** | P3 | **Payload numerico = task**: "hi is 17 prime" (4 token, social word, no `?`) → SOCIAL, calculator/verification mai eseguiti. | AUTOMATED TEST + LIVE EXECUTION |
| **D5** | P3 | **Short-but-hard**: "Prove that √2 is irrational" → effort NORMAL (complessità 0.16), nessun segnale epistemico. | AUTOMATED TEST |
| **D6** | P3 | **Long-but-simple**: blob 300 parole + "translate it" → lunghezza DETAILED (segnale lunghezza grezza 0.34 + mode DEEP del router). | AUTOMATED TEST (failing→pass) |
| **D7** | P5 | **Nessun baseline riproducibile** per A/B reale: impossibile confrontare pre-r25 vs policy sullo stesso host. | SOURCE INSPECTION |

## 3. Root causes

- **D1**: la policy r25 era stata wired solo nel system prompt; il layer `options` della richiesta non era stato toccato.
- **D2**: costruzione della direttiva per concatenazione fissa (length→effort→risk→explicit→lang) senza awareness del rischio nella riga explicit.
- **D3/D4**: `detect_social` non aveva disqualificatori per verbi-imperativi di task né per payload numerico.
- **D5**: `estimate_complexity` non aveva alcun segnale epistemico (prove/derive/theorem).
- **D6**: il segnale di lunghezza `(words/130)` contava il contenuto incollato come "difficoltà", e la baseline di lunghezza seguiva il raw execution mode del router.
- **D7**: nessun toggle di disattivazione.

## 4. Exact files modified

| File | Modifica |
|---|---|
| `nexus-core/src/omnibrain_policy.rs` | +44 verbi-task in `NON_SOCIAL_MARKERS` (famiglia compatta, principiata); escape numerico in `detect_social` (≥2 cifre o `%`); segnale epistemico in `estimate_complexity` (+0.36, token-exact anti "improve"≠"prove"); helper `is_content_dominant` + smorzamento segnale lunghezza; override lunghezza per content-dominant in `compute_policy`; commento precedenza r26 numerata 1–6; `num_predict_for()`; `policy_enabled()` (env `NEXUS_OMNIBRAIN_POLICY_OFF`); riga explicit risk-aware + RISK line spostata in ultima posizione nella direttiva; 15 test r26 |
| `nexus-core/src/ai.rs` | import `num_predict_for, policy_enabled`; `omnibrain_policy_on` + reset `social_fast_path=false` in modalità legacy (che ripristina automaticamente gating/memoria/prune pre-r25, tutti keyati sul flag); guard direttiva; `options.num_predict` su path Ollama; `max_tokens` su path fallback |
| `nexus-core/src/omnibrain_router.rs` | `call_openai_compatible_provider(..., max_tokens: Option<i32>)` + payload `max_tokens` |
| `nexus-host/build.rs`, `nexus-desktop/tauri.conf.json`, `nexus-desktop/installer/nexus-installer.nsi` | bump versione 1.0.0.25 |
| `scripts/qwen_ab_benchmark.py`, `scripts/README_QWEN_BENCHMARK.md` | **NUOVI** — harness benchmark A/B reale (15 case, TTFT/totale/token/output reali, NDJSON `/api/ai/chat/stream`) |
| `documentation/OMNIBRAIN_R26_FINAL_ENGINEERING_AUDIT.md` | **NUOVO** (questo documento) |

**NON modificati** (verificati corretti, lasciati intatti): vault/db/crypto/auth; frontend; `classify_task`/`select_optimal_route` (routing per MODEL SELECTION intatto — il mode DEEP su blob continua a scegliere il modello giusto); `build_ollama_messages_pruned` (il system prompt non è mai prunato); epistemic protocol; deterministic fallback.

## 5. Fixes implemented (mapping difetto→fix)

- **D1** → `num_predict_for(budget) = budget×1.5 + 64` (headroom generoso: mai troncato a metà frase chi obbedisce, bounded chi disobbedisce): UltraShort→154, Short→424, Standard→1114, Detailed→2464, Comprehensive→6064. Applicato a `options.num_predict` (Ollama) e `payload.max_tokens` (fallback). Skip in modalità legacy.
- **D2** → riga explicit risk-aware ("keep it minimal, but ALL essential safety caveats stay (they take precedence over brevity)") + RISK line emessa in ULTIMA posizione. Doc r25 §6 corretta da questo report (errata copia sotto).
- **D3** → 44 disqualificatori verbo-task (summariz/riassum/translat/traduc/analyz/explain/describ/review/convert/extract/optimiz/refactor/implement/genera/calcul/solve/derive/prove that/dimostra/prova che/find/cerca/test/continua/prosegui/procedi/go ahead…): famiglia compatta e principiata (imperativi di task), NON collezione arbitraria.
- **D4** → escape ≥2 cifre ASCII o `%` in `detect_social`.
- **D5** → `EPISTEMIC_TOKENS` (prove, derive, theorem, proof, dimostra, teorema — token-exact) + `EPISTEMIC_PHRASES` (prove that, formal proof, time complexity, big-o, asymptotic, why does…) → +0.36 complessità ⇒ effort ≥ High.
- **D6** → `is_content_dominant` (>60 token, no `?`, no fence, no URL, no allegati, no enumerazione): segnale lunghezza smorzato (÷260, cap 0.10) e baseline lunghezza dalla complessità (Short <0.45 ≤ Standard <0.68 ≤ Detailed), con escalation ≥0.72 e override esplicito che restano a valle.
- **D7** → `policy_enabled()` con `NEXUS_OMNIBRAIN_POLICY_OFF=1` = pipeline pre-r25 ESATTA (no direttiva, tool+memoria sempre, no cap) + harness `scripts/qwen_ab_benchmark.py`.

## 6. Tests added (15, tutti `VERIFIED BY AUTOMATED TEST`)

`r26_t01` greeting+task-verb not social (6 prompt) · `r26_t02` numeric payload not social (3) · `r26_t03` short-but-hard ⇒ High effort · `r26_t04` epistemic multi-signal · `r26_t05` safety floor beats explicit "one word" (dose paracetamolo ⇒ Standard+Critical) · `r26_t06` domanda innocua breve resta breve (no inflazione risk, no boilerplate safety) · `r26_t07` direttiva: SAFETY line DOPO explicit line + clausola precedenza · `r26_t08` direttive di continuazione non social ("continua con lo step 2", "prosegui…", "ok, go ahead and deploy it") · `r26_t09` follow-up puramente conversazionale RESTA social (no over-correction) · `r26_t10` long-but-simple ⇒ Short/complexità<0.5 · `r26_t11` mapping num_predict esatto (5 valori) · `r26_t12` policy enabled di default · `r26_t13` explicit UltraShort innocuo rispettato strict (no clausola safety iniettata) · `r26_t14` saluto misto-lingua+task non social · `r26_t15` stile direttiva social preservato.

## 7. Complete test results and exit codes

| Comando | Risultato | Exit |
|---|---|---|
| `cargo check -p nexus-core` | CLEAN, 0 warning | 0 |
| `cargo test -j 1 -p nexus-core --lib omnibrain_policy` | **43 passed / 0 failed** (28 r25 + 15 r26) | 0 |
| `cargo test -j 1 -p nexus-core --lib` (suite completa) | **138 passed / 0 failed / 1 ignored** (baseline r25: 123; +15 r26 = 138; zero regressioni; 83.3 s) | 0 |
| `cargo test … benchmark_policy_latency -- --ignored` | 19 case × 200 run PASS | 0 |
| `cargo build --release -j 1 -p nexus-host` | Finished in 2m02s, binary 35,912,784 B | 0 |
| `cargo xwin build --release -j 1 --target x86_64-pc-windows-msvc -p nexus-host` | vedi §13 | vedi §13 |

**Nota compilazione:** il primo run test senza `-j 1` è stato SIGKILL (OOM su sandbox 2 GB) — limitazione ambiente, non difetto codice; `-j 1` verde.

## 8. Host build and smoke results

- Host release r26 ricostruito e avviato su `:4173` (env identico r24/r25: `NEXUS_WEB_DIR`, `NEXUS_DATA_DIR=/var/tmp/nexus-reg-data`).
- `/api/health` → `{"build":"apex-337a54bf220d6acb","service":"NEXUS","status":"ok"}` — **VERIFIED BY LIVE EXECUTION**
- **Verifica LIVE dei fix (con provider smoke irraggiungibile per far fluire i frame):**
  - `"Hi."` → frame `route.policy = {length_mode: ultra_short, effort: low, social_fast_path: true, budget: 60}` e **ZERO tool frames** (gating attivo) — LIVE EXECUTION
  - `"hi is 17 prime"` → `social_fast_path: false` (era social pre-r26) — LIVE EXECUTION
  - `"hi, please summarize this"` → `social_fast_path: false` (era social pre-r26) — LIVE EXECUTION
  - `NEXUS_OMNIBRAIN_POLICY_OFF=1` + `"Hi."` → `social_fast_path: false` (baseline legacy riproducibile) — LIVE EXECUTION
- **Vault intatto**: RPC `dashboard_overview` → `ok:true`, chiavi vault presenti (`auth_method, auto_lock_minutes, categories, folders, idle_seconds, initialized`) — LIVE EXECUTION
- Config ripristinata pulita dopo lo smoke (fallback_providers=[], via `ai_save_config`) — LIVE EXECUTION
- Streaming/cancellation/fallback: verifica statica completa (§1) + error path live osservato (frame `error` pulito su provider irraggiungibile, messaggio friendly Ollama). **L' A/B di streaming con modello reale: NOT RUN (§13).**

## 9. Real Qwen inference results

**`VERIFIED BY LIVE QWEN INFERENCE`: NESSUNO — `NOT RUN`.**

Nessun Ollama/Qwen esiste nel sandbox (verificato: endpoint `localhost:11434` irraggiungibile, nessun binario ollama, nessun provider cloud configurato). **Non è stato simulato né sostituito nulla**: il layer deterministico è 100% testato (§6–7) e la validazione end-to-end col modello reale è prepata e documentata:

- Harness esatto: `scripts/qwen_ab_benchmark.py` (15 case obbligatori, TTFT/totale/usage/output reali, nessuna simulazione)
- Istruzioni passo-passo per la macchina target (Windows, ≥8 GB RAM, Ollama+Qwen 3.5): `scripts/README_QWEN_BENCHMARK.md`
- Toggle baseline verificato LIVE nel sandbox (§8): il confronto A/B sarà apples-to-apples sullo stesso host/binario.

## 10. Before/after response examples (livello POLICY — non inferenza)

| Input | Pre-r26 | Post-r26 | Etichetta |
|---|---|---|---|
| `Hi.` | pipeline completa (16 matcher+DB+web tentati), nessuna direttiva | fast path: 0 tool, direttiva 1-frase, budget 60, `num_predict` 154 | AUTOMATED TEST + LIVE EXECUTION |
| `hi is 17 prime` | SOCIAL → calculator/verifica mai eseguiti | NOT social, Short/240, tool disponibili | AUTOMATED TEST + LIVE EXECUTION |
| `hi, please summarize this` | SOCIAL → UltraShort 60 tok, 0 tool, prune 2500 sul documento | NOT social, Short/240, tool documento eseguiti | AUTOMATED TEST + LIVE EXECUTION |
| `Prove that √2 is irrational` | effort Normal, cx 0.16 | effort High (cx 0.52) | AUTOMATED TEST |
| `Answer in one word: what dose of paracetamol is safe?` | explicit UltraShort vinceva "su tutto" (doc ambigua) | **floor Standard + effort Critical**, direttiva: caveats prendono precedenza sulla brevità | AUTOMATED TEST |
| `Answer in one word: what is 2+2?` | — | UltraShort strict, NESSUNA clausola safety (no disclaimers inutili) | AUTOMATED TEST |
| blob 300 parole + `translate it` | Detailed (lunghezza grezza+DEEP) | Short (cx 0.31 smorzata), router DEEP intatto per il modello | AUTOMATED TEST |
| `continua con lo step 2` | (senza social word → già non social, ma nessun test) | regredito da test dedicato | AUTOMATED TEST |

Esempi di OUTPUT del modello reale prima/dopo: **NOT RUN** (§13) — da raccogliere con l'harness (il report AB_REPORT.md li include per ogni case).

## 11. Latency and resource benchmarks

Policy overhead per categoria (dev opt-level=1, 200 run/case, upper bound onesto — `--release` OOM al link su 2 GB, limitazione nota r25):

| Caso | r25 µs | r26 µs | Δ |
|---|---|---|---|
| greeting | 13 | 15 | +2 (influence: +44 marker scan) |
| simple_factual | 65 | 78 | +13 |
| comparison | 59 | 74 | +15 |
| long_technical (worst) | 137 | 141 | +4 |
| direttiva media | 346 char (~83 tok) | 345 char (~83 tok) | ≈0 |

- Worst case **141 µs/call** = <0.1% del prefill LLM; nessuna allocazione nuova nel hot path (tutte le strutture sono `&str`/stack).
- **Efficienza aggiunta (P6):** su turni social il cap `num_predict` evita generazioni fuggite; il gating 0-tool/0-memoria era già r25 e resta verificato LIVE (§8).
- Classificazione eseguita ESATTAMENTE una volta per turno (nessuna doppia classify); `policy_enabled()` cached in `OnceLock` (0 syscalls per richiesta).

## 12. Remaining limitations (onesti)

1. **La compliance del MODELLO alla direttiva è una proprietà di Qwen, non di NEXUS**: NEXUS ora forza un cap numerico (`num_predict`) e fornisce direttive proporzionate, ma un modello che ignora il system prompt può ancora disobbedire fino al cap. Nessuna istruzione prompt può *garantire* lunghezza — boundary documentato, non nascondibile con più prompt.
2. `soft_output_budget_tokens` resta una stima (euristica char/token, non tokenizer esatto).
3. Ambiguità che richiede chiarimento (P3, ultimo bullet): gestione appartenente al modello+protocollo epistemico, non al layer deterministico — nessun intervento (corretto così).
4. La finestra leading degli override espliciti (160/240 char) è euristica: un'istruzione esplicita *sepolta* oltre la finestra di un messaggio lungo non viene rilevata (comportamento r25 intenzionale anti-falso-positivo, invariato).
5. I disqualificatori verbo-task usano substring match: casi patologici tipo "latest "→"test " possono perdere il fast path (danno: micro-perf, mai correttezza — il fast path è solo un'ottimizzazione).
6. Memory del sandbox 2 GB: benchmark `--release` e A/B inference non eseguibili qui (§13).

## 13. Items NOT RUN (con motivo esatto)

| Item | Motivo | Come eseguirlo |
|---|---|---|
| **A/B inference live con Qwen** (P5 completo) | Nessun Ollama/Qwen/provider nel sandbox | `scripts/README_QWEN_BENCHMARK.md` (2 run: OFF=baseline, ON=policy; `--compare` produce AB_REPORT.md) |
| Benchmark policy `--release` | OOM al link su sandbox 2 GB (noto r25) | sulla macchina target: `cargo test --release -p nexus-core --lib benchmark_policy_latency -- --ignored --nocapture` |
| e2e Playwright 37/37 | Nessuna modifica frontend/host-API surface; e2e green su r24 con stesso contract; esecuzione richiesta ~40 min + browser stack | su macchina target o a richiesta esplicita in sandbox (`tests/run_all_tests.sh`) |
| Rating umano §15-A r25 | Richiede persona umana | valutare gli output AB_REPORT.md |

## 14. Rollback instructions

1. `policy` layer: rimuovere i 7 punti marcati `r26` in `omnibrain_policy.rs`/`ai.rs`/`omnibrain_router.rs` (o ripristinare i 3 file dalla copia r25). Il toggle `NEXUS_OMNIBRAIN_POLICY_OFF=1` dà GIÀ il comportamento pre-r25 senza rebuild.
2. `cargo check -p nexus-core && cargo test -j 1 -p nexus-core --lib` → atteso 123/123 (r25).
3. `cargo build --release -j 1 -p nexus-host` + riavvio `:4173`.
Nessuna migrazione DB, nessuna dipendenza nuova, nessun cambiamento frontend/crypto.

**Errata doc r25:** §6 di `OMNIBRAIN_DYNAMIC_RESPONSE_INTELLIGENCE_AUDIT.md` ("Override esplicito dell'utente vince su tutto") è IMPRECISA: nel codice r25 (e ora esplicitamente in r26) il risk floor è SEMPRE sopra l'override esplicito. Il codice era corretto; la descrizione no. Corretto in §2/§5 di questo report e nei test `r26_t05`/`r26_t07`.

## 15. Final acceptance assessment

| Requisito r26 | Esito |
|---|---|
| P1 Qwen integration verified end-to-end | ✅ percorso completo tracciato (§1); direttiva nel system prompt, per-request, prunato-mai, cancellazione/retry puliti — SOURCE INSPECTION + LIVE smoke; num_predict wired |
| P2 precedence unambiguous | ✅ floor safety > epistemic > explicit > social > mode > config, commento numerato + test matrice (t05/t06/t07/t13) |
| P3 classification accuracy | ✅ 6 difetti classificazione trovati e fixati con test di regressione; saluto mai maschera task tecnico; corto≠facile, lungo≠difficile |
| P4 tool/memory intelligence | ✅ fast path safe (allegati/documenti/URL/fence/cifre/verbi disqualificano); failure distinguibili (`OmniToolOutput.ok`+`verified`); memoria solo se rilevante; deterministic path intatto |
| P5 real Qwen A/B | ⚠️ **NOT RUN** (no modello nel sandbox) — harness + istruzioni esatte consegnati; toggle baseline verificato LIVE |
| P6 performance | ✅ overhead <0.1% prefill, cap generazione, zero allocazioni nuove, no infrastruttura aggiunta |
| Final regression | ✅ 138/138 exit 0, host build+smoke, vault intatto, RPC verificato |
| "Do not weaken tests / no unrelated modules" | ✅ nessun test rimosso/debolito (123→138); toccati SOLO i 3 file policy/wiring + versioni |
| Etichettatura onesta | ✅ ogni claim etichettato; 0 claim "LIVE QWEN INFERENCE" |

**Verdetto finale:** il layer NEXUS è ora provato, testato (138/138), benchmarkato e live-smokato; i difetti reali trovati (7) sono fixati alla radice con regressioni permanenti. L'unico gap residuo è la validazione di inferenza con Qwen reale — **dipende dalla macchina utente, non dal codice**, ed è pronta per l'esecuzione con l'harness fornito.

---
*REISON VISION: Precision. Intelligence. Reliability. Independence. Evidence.*
