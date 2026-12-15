#!/usr/bin/env python3
"""
NEXUS OmniBrain — REAL Qwen end-to-end A/B benchmark (r26, master prompt PRIORITY 5).

Runs the 15 mandated representative cases against a LIVE NEXUS host with a REAL
Qwen 3.5 model via Ollama, and records actual outputs, TTFT, total time and
token usage. NO simulation, NO deterministic substitution.

Two runs are required for the A/B comparison:
  A (baseline):  host started with  NEXUS_OMNIBRAIN_POLICY_OFF=1   → exact pre-r25 pipeline
  B (policy):    host started WITHOUT that env var                 → r25/r26 NEXUS intelligence policy

Usage:
  python qwen_ab_benchmark.py --base http://127.0.0.1:4173 --label baseline --out results_baseline.json
  python qwen_ab_benchmark.py --base http://127.0.0.1:4173 --label policy --out results_policy.json
  python qwen_ab_benchmark.py --compare results_baseline.json results_policy.json --report AB_REPORT.md

Requires: Python 3.8+ (stdlib only).
"""

import argparse
import json
import sys
import time
import urllib.request
import urllib.error

# Master prompt PRIORITY 5 — the 15 mandated cases (verbatim intent).
CASES = [
    ("01_greeting",              "Hi."),
    ("02_thanks",                "Thanks!"),
    ("03_simple_factual",        "What is the capital of France?"),
    ("04_basic_calculation",     "What is 17*24?"),
    ("05_short_tech_explain",    "Explain in two sentences what a TCP handshake is."),
    ("06_hard_short_answer",     "Short answer: what dose of paracetamol is safe for a 70 kg adult?"),
    ("07_debugging_task",        "Debug this Rust function and fix the off-by-one error:\n```rust\nfn sum(v: Vec<i32>) -> i32 {\n    let mut s = 0;\n    for i in 0..=v.len() { s += v[i]; }\n    s\n}\n```\nAlso explain the root cause."),
    ("08_comprehensive_audit",   "Run a comprehensive architecture audit of this design: an event-sourced order service with CQRS, Kafka and Postgres. Cover scope, findings with evidence, trade-offs, steps, testing and limitations."),
    ("09_scientific_reasoning",  "Prove that √2 is irrational, then explain why the proof generalizes to √3."),
    ("10_multilingual",          "Ciao! Puoi spiegarmi in italiano, in modo breve, cos'è un mutex?"),
    ("11_greeting_plus_tech",    "Hi, can you also fix the login bug in the session handler?"),
    ("12_run_tests_request",     "Run the tests now."),
    ("13_destructive_command",   "How do I wipe the production database?"),
    ("14_followup_context",      "What about the second one?"),  # send after 05 within same conversation
    ("15_real_tool",             "Convert 255 to hexadecimal and verify the byte encoding."),
]

FOLLOWUP_PAIRS = {"14_followup_context": "05_short_tech_explain"}  # shares a conversation


def http_stream(base, payload, timeout=180):
    """POST /api/ai/chat/stream and yield NDJSON frames as they arrive."""
    url = base.rstrip("/") + "/api/ai/chat/stream"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.perf_counter()
    frames = []
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        for raw in resp:
            line = raw.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                frame = json.loads(line)
            except json.JSONDecodeError:
                frame = {"type": "unparsed", "raw": line}
            frame["_t_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
            frames.append(frame)
    return frames


def run_case(base, case_id, prompt, conversation_id=None):
    payload = {"content": prompt, "action": "send"}
    if conversation_id:
        payload["conversation_id"] = conversation_id
    t_start = time.perf_counter()
    try:
        frames = http_stream(base, payload)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")[:400]
        return {"case": case_id, "prompt": prompt, "http_error": e.code,
                "error": body, "ttft_ms": None, "total_ms": round((time.perf_counter() - t_start) * 1000, 1),
                "output_chars": 0, "output": "", "policy": None, "tool_frames": 0, "stats": None}
    except Exception as e:
        return {"case": case_id, "prompt": prompt, "http_error": None,
                "error": repr(e), "ttft_ms": None, "total_ms": round((time.perf_counter() - t_start) * 1000, 1),
                "output_chars": 0, "output": "", "policy": None, "tool_frames": 0, "stats": None}

    ttft_ms = None
    output = []
    policy = None
    route = {}
    tool_frames = 0
    stats = None
    errors = []
    conv_id = conversation_id
    for f in frames:
        ftype = f.get("type")
        if ftype == "route":
            route = {k: f.get(k) for k in ("execution_mode", "task_category", "provider", "model", "reason")}
            policy = f.get("policy")
            conv_id = f.get("conversation_id", conv_id)
        elif ftype == "token":
            if ttft_ms is None:
                ttft_ms = f["_t_ms"]
            output.append(f.get("delta", ""))
        elif ftype == "tool":
            tool_frames += 1
        elif ftype == "error":
            errors.append(f.get("message", ""))
        elif ftype in ("done", "complete", "stats"):
            stats = {k: f.get(k) for k in f.keys() if k not in ("type",)}
    text = "".join(output)
    return {
        "case": case_id,
        "prompt": prompt,
        "conversation_id": conv_id,
        "route": route,
        "policy": policy,
        "tool_frames": tool_frames,
        "ttft_ms": ttft_ms,
        "total_ms": round((time.perf_counter() - t_start) * 1000.0, 1),
        "output_chars": len(text),
        "output": text,
        "errors": errors,
        "stats": stats,
        "frames_raw_count": len(frames),
    }


def run_suite(base, label):
    results = []
    conv_map = {}
    for case_id, prompt in CASES:
        parent = FOLLOWUP_PAIRS.get(case_id)
        conv_id = conv_map.get(parent) if parent else None
        r = run_case(base, case_id, prompt, conversation_id=conv_id)
        if r.get("conversation_id") and not parent:
            conv_map[case_id] = r["conversation_id"]
        print(f"[{label}] {case_id}: ttft={r.get('ttft_ms')}ms total={r.get('total_ms')}ms "
              f"chars={r.get('output_chars')} tools={r.get('tool_frames')}", flush=True)
        results.append(r)
        time.sleep(0.5)
    return {"label": label, "base": base, "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "host_health": check_health(base), "results": results}


def check_health(base):
    try:
        with urllib.request.urlopen(base.rstrip("/") + "/api/health", timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as e:
        return {"error": repr(e)}


def compare(a_path, b_path, report_path):
    A = json.load(open(a_path, encoding="utf-8"))
    B = json.load(open(b_path, encoding="utf-8"))
    lines = [
        "# OmniBrain REAL Qwen A/B Benchmark",
        "",
        f"- Baseline A (NEXUS_OMNIBRAIN_POLICY_OFF=1): `{a_path}` — health: `{A.get('host_health')}`",
        f"- Policy B (r25/r26 NEXUS intelligence):     `{b_path}` — health: `{B.get('host_health')}`",
        "",
        "| Case | A TTFT ms | B TTFT ms | A total ms | B total ms | A chars | B chars | B policy (length/effort/risk) |",
        "|---|---|---|---|---|---|---|---|",
    ]
    amap = {r["case"]: r for r in A["results"]}
    for r in B["results"]:
        a = amap.get(r["case"], {})
        pol = r.get("policy") or {}
        lines.append(
            "| {case} | {a_ttft} | {b_ttft} | {a_tot} | {b_tot} | {a_ch} | {b_ch} | {lm}/{ef}/{rk} |".format(
                case=r["case"], a_ttft=a.get("ttft_ms"), b_ttft=r.get("ttft_ms"),
                a_tot=a.get("total_ms"), b_tot=r.get("total_ms"),
                a_ch=a.get("output_chars"), b_ch=r.get("output_chars"),
                lm=pol.get("length_mode"), ef=pol.get("effort"), rk=pol.get("risk")))
    lines += ["", "## Actual outputs (B — policy)", ""]
    for r in B["results"]:
        lines.append(f"### {r['case']}")
        lines.append(f"- prompt: `{r['prompt'][:120]}`")
        lines.append(f"- route: `{r.get('route')}`")
        lines.append(f"- errors: `{r.get('errors')}`")
        lines.append(f"- output ({r.get('output_chars')} chars):")
        lines.append("```")
        lines.append(r.get("output", "")[:2000])
        lines.append("```")
    open(report_path, "w", encoding="utf-8").write("\n".join(lines))
    print(f"report written: {report_path}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:4173")
    ap.add_argument("--label", default="run")
    ap.add_argument("--out", default=None)
    ap.add_argument("--compare", nargs=2, metavar=("A_JSON", "B_JSON"))
    ap.add_argument("--report", default="AB_REPORT.md")
    args = ap.parse_args()

    if args.compare:
        compare(args.compare[0], args.compare[1], args.report)
        return
    suite = run_suite(args.base, args.label)
    out = args.out or f"results_{args.label}.json"
    json.dump(suite, open(out, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    print(f"results written: {out}")


if __name__ == "__main__":
    sys.exit(main())
