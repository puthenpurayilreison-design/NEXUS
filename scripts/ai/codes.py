"""Code of people and of models, labelled, in one file.

    python3 codes.py /folder out.jsonl

  sem/    mbzuai-nlp/SemEval-2026-Task13  task_*/task_*_trial.parquet    eight languages, thirty models (GPT-4o, DeepSeek, Llama, Qwen…)
  sniff/  MDEGroup/GPTSniffer  DATASETS                                 Java, ChatGPT
  people/ repositories as they were before July 2021, when no model wrote code yet
"""
import glob, hashlib, json, os, random, sys
import pandas as pd
root, out = sys.argv[1], sys.argv[2]
rnd = random.Random(73)
rows = []
for t in 'abc':
    d = pd.read_parquet(f'{root}/sem/task_{t.upper()}/task_{t}_trial.parquet')
    for c, g, l, lang in zip(d.code, d.generator, d.label, d.language):
        if t == 'c' and l == 2:
            continue  # begun by a person and ended by a model
        rows.append(dict(text=c, lang=lang, domain=f'sem-{"a" if t == "a" else "bc"}', gen='human' if g == 'Human' else g))
EXT = dict(rs='Rust', ts='TypeScript', tsx='TypeScript', js='JavaScript', py='Python', go='Go', java='Java', cs='C#', php='PHP', c='C', cpp='C++', cc='C++', rb='Ruby', kt='Kotlin', swift='Swift', sh='Shell', css='CSS', sql='SQL', lua='Lua')
for p in glob.glob(f'{root}/people/**/*', recursive=True):
    e = p.rsplit('.', 1)[-1]
    if e in EXT and os.path.isfile(p) and os.path.getsize(p) < 200000 and '.min.' not in p and '/vendor/' not in p:
        t = open(p, errors='replace').read()
        rows.append(dict(text=t, lang=EXT[e], domain='people-' + EXT[e], gen='human', path=p[len(root):]))
for p in glob.glob(f'{root}/models/**/*', recursive=True):
    e = p.rsplit('.', 1)[-1]
    if e in EXT and os.path.isfile(p):
        rows.append(dict(text=open(p, errors='replace').read(), lang=EXT[e], domain='models-' + EXT[e], gen='assistants', path=p[len(root):]))
seen, n = set(), {}
rnd.shuffle(rows)
with open(out, 'w') as f:
    for r in rows:
        ls = r['text'].split('\n')
        # A piece of a long file: what somebody would paste.
        if len(ls) > 160:
            i = rnd.randrange(0, len(ls) - 120)
            while i > 0 and ls[i - 1].strip():
                i -= 1
            ls = ls[i:i + rnd.randint(50, 150)]
            r['text'] = '\n'.join(ls)
        if len([l for l in ls if l.strip()]) < 8:
            continue
        h = hashlib.md5(r['text'].encode(errors='replace')).hexdigest()
        k = (r['domain'], r['lang'], r['gen'] != 'human')
        if h in seen or n.get(k, 0) >= 4000:
            continue
        seen.add(h)
        n[k] = n.get(k, 0) + 1
        f.write(json.dumps(r, ensure_ascii=False) + '\n')
for k, v in sorted(n.items()):
    print(*k, v)
