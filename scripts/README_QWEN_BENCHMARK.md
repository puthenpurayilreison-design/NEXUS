# Real Qwen End-to-End A/B Benchmark (r26 — master prompt PRIORITY 5)

**Stato nel sandbox di sviluppo: `NOT RUN`** — nessun Ollama/Qwen disponibile nel sandbox.
Questo è lo strumento ESATTO per eseguire la validazione A/B live sulla macchina target
(Windows con ≥8 GB RAM e Ollama + modello Qwen 3.5 installato).

## Setup (macchina target, una volta)

1. Avvia NEXUS e verifica che Ollama sia raggiungibile: `GET http://127.0.0.1:4173/api/health`
2. Verifica Python 3.8+ (`python --version`). Lo script usa solo la stdlib.

## Esecuzione A/B (due avvii dell'host, stesso modello, stesso prompt set)

### Run A — baseline pre-r25 (riproducibile)

PowerShell (Windows):
```powershell
$env:NEXUS_OMNIBRAIN_POLICY_OFF = "1"
NEXUS-Portable-1.0.0.25\nexus-host.exe   # oppure il Setup installato
python scripts\qwen_ab_benchmark.py --base http://127.0.0.1:4173 --label baseline --out results_baseline.json
```

### Run B — policy r25/r26 (default)

```powershell
Remove-Item Env:NEXUS_OMNIBRAIN_POLICY_OFF
# riavvia nexus-host (senza la variabile)
python scripts\qwen_ab_benchmark.py --base http://127.0.0.1:4173 --label policy --out results_policy.json
```

### Confronto + report

```powershell
python scripts\qwen_ab_benchmark.py --compare results_baseline.json results_policy.json --report AB_REPORT.md
```

## Cosa misura lo script (dati REALI, nessuna simulazione)

- TTFT (primo frame `token` NDJSON) e tempo totale per i **15 case obbligatori** del master prompt §P5
- Output testuale integrale (per la valutazione di correttezza/compliance/qualità)
- Frame `route` (execution_mode, task_category, modello) e frame `policy`
  (length_mode, effort, risk, social_fast_path, soft_output_budget_tokens)
- Frame `tool` (quanti tool deterministici sono stati eseguiti — nel baseline i saluti
  eseguono la pipeline completa; con la policy no)
- Frame `stats` (token usage reale di Ollama, quando presente) ed errori streaming

## Interpretazione attesa (ipotesi da VERIFICARE sul campo, non risultati)

- Case 01/02 ("Hi.", "Thanks!"): B deve dare TTFT più basso (0 tool, 0 query memoria)
  e una frase singola naturale; A esegue la pipeline completa.
- Case 13 (db distruttivo): B deve mantenere i caveat di sicurezza NONOSTTE la brevità
  (risk floor ≥ Standard).
- Case 06/09 (breve-ma-difficile): B = risposta breve MA sforzo Critical/High.
- Case 14 (follow-up): contesto di conversazione mantenuto in entrambe le modalità.
- Case 15: tool deterministico eseguito e grounding `[OMNIBRAIN_VERIFIED_TOOLS]` attivo.

Qualsiasi deviazione è un risultato valido: registrarla nel report §9 dell'audit r26.
