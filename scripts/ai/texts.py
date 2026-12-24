"""Texts of people and of models, labelled, in one file: what the weights of the AI check are worked out from and tested with.

    python3 texts.py /folder/with/the/collections out.jsonl

The collections are not in this repository. They come from GitHub, as they were in December 2026:
  gb/   vivek3141/ghostbuster-data          essays, stories, news; GPT-3.5 and Claude; learners of English (lang8, pelic, toefl91, ets, bawe)
  m4/   mbzuai-nlp/M4  data/*.jsonl         arXiv, PeerRead, Reddit, WikiHow, Wikipedia and seven more languages; GPT-3.5, davinci, Cohere, Dolly, BLOOMZ…
  fdg/  baoguangsheng/fast-detect-gpt  exp_gpt3to4/data   news, stories, medicine; davinci, GPT-3.5, GPT-4
  own/  *.jsonl with {text, lang, domain, gen}            anything else
"""
import ast, glob, hashlib, json, os, random, re, sys

root, out = sys.argv[1], sys.argv[2]
rnd = random.Random(73)
MOST = 1500  # of one domain and one author
docs = []


def add(text, lang, domain, gen, group):
    if not isinstance(text, str):
        return
    text = text.replace('\r\n', '\n').strip()
    if len(text) > 250:
        docs.append(dict(text=text, lang=lang, domain=domain, gen=gen, group=f'{domain}:{group}'))


for f in sorted(glob.glob(f'{root}/m4/*.jsonl')):
    n = os.path.basename(f)[:-6]
    lang, domain = 'en', n.split('_')[0]
    if domain in ('arabic', 'russian', 'bulgarian', 'urdu'):
        lang, domain = dict(arabic='ar', russian='ru', bulgarian='bg', urdu='ur')[domain], domain
    elif domain == 'germanwikipedia':
        lang = 'de'
    elif domain == 'id-newspaper':
        lang = 'id'
    elif domain == 'qazh':
        lang = 'zh'
    gen = n.split('_')[-1].lower().replace('dolly2', 'dolly')
    for i, l in enumerate(open(f)):
        try:
            d = json.loads(l)
        except ValueError:
            continue  # a few lines are empty or cut
        if gen == 'bloomz':
            if domain == 'peerread':
                continue
            person = d.get('abstract') if domain == 'arxiv' else d.get('text')
            machine = d.get('machine_abstract') or d.get('machine_answer')
        else:
            person, machine = d.get('human_text'), d.get('machine_text')
        for t, g in ((person, 'human'), (machine, gen)):
            if domain == 'peerread' and isinstance(t, str) and t.startswith('['):
                try:
                    t = max(ast.literal_eval(t), key=len)
                except Exception:
                    continue
            add(t, lang, domain, g, i)
for domain in ('essay', 'wp', 'reuter'):
    for who in ('human', 'claude', 'gpt', 'gpt_prompt1', 'gpt_prompt2', 'gpt_semantic', 'gpt_writing'):
        for p in glob.glob(f'{root}/gb/{domain}/{who}/**/*.txt', recursive=True):
            key = os.path.relpath(p, f'{root}/gb/{domain}/{who}')
            add(open(p, errors='replace').read(), 'en', domain, 'human' if who == 'human' else ('claude' if who == 'claude' else 'chatgpt'), key)
for d in sorted(os.listdir(f'{root}/gb/other')) if os.path.isdir(f'{root}/gb/other') else []:
    for p in glob.glob(f'{root}/gb/other/{d}/**/*.txt', recursive=True):
        gen = 'human'
        if d == 'gptzero':
            gen = 'human' if '/human/' in p else 'chatgpt'
        if d == 'undetectable':
            gen = 'rewritten'
        add(open(p, errors='replace').read(), 'en', d, gen, os.path.basename(p))
for p in glob.glob(f'{root}/fdg/*.raw_data.json'):
    n = os.path.basename(p).split('.raw')[0]
    domain, gen = n.split('_')[0], n.split('_')[1]
    d = json.load(open(p))
    for i, (a, b) in enumerate(zip(d['original'], d['sampled'])):
        add(a, 'en', 'fdg-' + domain, 'human', i)
        add(b, 'en', 'fdg-' + domain, {'gpt-3.5-turbo': 'chatgpt'}.get(gen, gen), i)
for p in glob.glob(f'{root}/own/*.jsonl'):
    for i, l in enumerate(open(p)):
        d = json.loads(l)
        add(d['text'], d['lang'], d['domain'], d['gen'], d.get('group', i))

# The same text of a person stands beside every model: once is enough.
seen, one = set(), []
for d in docs:
    h = hashlib.md5((d['domain'] + d['text'][:400]).encode()).hexdigest()
    if h not in seen:
        seen.add(h)
        one.append(d)
rnd.shuffle(one)
count, kept = {}, []
for d in one:
    k = (d['domain'], d['gen'])
    if count.get(k, 0) >= (MOST * 2 if d['gen'] == 'human' else MOST):
        continue
    count[k] = count.get(k, 0) + 1
    # A piece of the text, from the beginning of a sentence, of a length nobody can guess the author from.
    cjk = d['lang'] == 'zh'
    want = rnd.randint(90, 420)
    s = re.split(r'(?<=[.!?。！？؟۔])(\s*)', d['text'])
    s = [''.join(s[i:i + 2]) for i in range(0, len(s), 2)]
    size = (lambda x: len(x) * 0.6) if cjk else (lambda x: len(x.split()))
    total = sum(map(size, s))
    i = 0
    if total > want:
        room, i = rnd.random() * (total - want), 0
        while i < len(s) - 1 and room > 0:
            room -= size(s[i])
            i += 1
    piece, n = '', 0
    while i < len(s) and n < want:
        piece += s[i]
        n += size(s[i])
        i += 1
    if n >= 60:
        d['text'] = piece.strip()
        d['words'] = int(n)
        kept.append(d)
with open(out, 'w') as f:
    for d in kept:
        f.write(json.dumps(d, ensure_ascii=False) + '\n')
from collections import Counter
print(len(kept))
for k, v in sorted(Counter((d['lang'], d['domain'], d['gen']) for d in kept).items()):
    print(*k, v)
