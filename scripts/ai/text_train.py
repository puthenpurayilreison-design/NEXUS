"""Works out the weights of the check of texts, and how often it is wrong. Writes nexus-core/src/inspect/ai/text.json.

    python3 text_train.py texts.jsonl numbers people.jsonl numbers-of-people out.json
"""
import json, os, re, sys
import numpy as np
import scipy.sparse as sp
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold

PLACES = 1 << 18


def load(t, n):
    m = [json.loads(l) for l in open(t)]
    for x in m:
        x.pop('text')
    end = np.concatenate([[0], np.fromfile(n + '.end', '<u4')]).astype(np.int64)
    X = sp.csr_matrix((np.fromfile(n + '.value', '<f4'), np.fromfile(n + '.place', '<u4').astype(np.int32), end), shape=(len(m), PLACES))
    return m, X, np.fromfile(n + '.shape', '<f4').reshape(len(m), -1)


# Italian has no large collection of texts by models: phrases that they like, chosen by hand, help the way of writing.
SAYS = re.compile('|'.join(open(os.path.dirname(os.path.abspath(sys.argv[5])) + '/frasi.txt').read().split('\n')[:-1]), re.I)
says = {}
for i, l in enumerate(open(sys.argv[3])):
    x = json.loads(l)
    if x['lang'] == 'it':
        says[i] = len({h.group(0).lower() for h in SAYS.finditer(x['text'])}) / x['words'] * 100
BETA = .8
a, X1, S1 = load(sys.argv[1], sys.argv[2])
b, X2, S2 = load(sys.argv[3], sys.argv[4])
meta, X, S = a + b, sp.vstack([X1, X2]).tocsr(), np.vstack([S1, S2])
lang, dom, gen = (np.array([m[k] for m in meta]) for k in ('lang', 'domain', 'gen'))
group = np.array([f"{m['domain']}{m['group']}" for m in meta])
y = (gen != 'human').astype(int)
LEARN = np.isin(dom, ['lang8', 'pelic', 'toefl91', 'ets', 'bawe'])
# Models nobody writes with any more, and sets with too little in them.
OUT = np.isin(gen, ['bloomz', 'flant5', 'dolly', 'rewritten']) | np.isin(dom, ['gptzero', 'fdg-pubmed', 'undetectable'])
USE = [i for i in range(S.shape[1]) if i not in (40, 41, 43)]  # lists, bold and length say more about where a text comes from than who wrote it

base, Z = {}, np.zeros_like(S)
for l in np.unique(lang):
    i, h = lang == l, (lang == l) & (y == 0) & ~LEARN & ~OUT
    if h.sum() < 100:
        base[l] = None
        continue
    mu = np.median(S[h], 0)
    sd = np.maximum((np.quantile(S[h], .84, 0) - np.quantile(S[h], .16, 0)) / 2, S[h].std(0) * .5) + 1e-3
    base[l] = (mu, sd)
    Z[i] = np.clip((S[i] - mu) / sd, -4, 4)
Z = Z[:, USE]


def weight(i):
    w = np.ones(len(i))
    for d in np.unique(dom[i]):
        for k in (0, 1):
            j = (dom[i] == d) & (y[i] == k)
            if j.any():
                w[j] = 1 / max(j.sum(), 100)
    return w / w.mean()


# ------------------------------------------------------------------ English: words that models use more in every kind of text
en = np.where((lang == 'en') & ~OUT)[0]
doms = [d for d in np.unique(dom[en]) if not np.isin(d, ['lang8', 'pelic', 'toefl91', 'ets', 'bawe'])]
B = X.copy()
B.data[:] = 1


def signs(i):
    r = {}
    for d in doms:
        m, h = B[i[(dom[i] == d) & (y[i] == 1)]], B[i[(dom[i] == d) & (y[i] == 0)]]
        if min(m.shape[0], h.shape[0]) < 40:
            continue
        p, q = np.asarray(m.mean(0)).ravel(), np.asarray(h.mean(0)).ravel()
        r[d] = ((p - q) / np.sqrt(np.maximum(p * (1 - p), 0) / m.shape[0] + np.maximum(q * (1 - q), 0) / h.shape[0] + 1e-9), p * m.shape[0] + q * h.shape[0] >= 8)
    zs, ok = np.stack([v[0] for v in r.values()]), np.stack([v[1] for v in r.values()])
    up, down = ((zs > 1.5) & ok).sum(0), ((zs < -1.5) & ok).sum(0)
    return np.where((up + down >= 3) & (np.maximum(up, down) >= .8 * (up + down)))[0]


def english(i):
    keep = signs(i)
    M = sp.hstack([X[:, keep], sp.csr_matrix(Z * .15)]).tocsr()
    m = LogisticRegression(C=4, solver='liblinear', max_iter=300).fit(M[i], y[i], sample_weight=weight(i))
    return keep, m, M


never = np.full(len(meta), np.nan)  # each kind of text left out once
for d in doms:
    tr = en[dom[en] != d]
    _, m, M = english(tr)
    te = np.where((dom == d) & ~OUT)[0]
    never[te] = m.decision_function(M[te])
known = np.full(len(meta), np.nan)  # the same kinds, other texts
for tr, te in GroupKFold(5).split(en, groups=group[en]):
    _, m, M = english(en[tr])
    known[en[te]] = m.decision_function(M[en[te]])
keep, m, M = english(en)
print('english words', len(keep))
people = lambda s, i: s[i][y[i] == 0]
models = lambda s, i: s[i][y[i] == 1]
k = en[~np.isnan(never[en])]
by = {d: (never[(dom == d) & (y == 0) & ~OUT], never[(dom == d) & (y == 1) & ~OUT]) for d in doms}
learn = {d: known[(dom == d) & (y == 0)] for d in ('lang8', 'pelic', 'toefl91', 'ets', 'bawe')}
t_ai = max(np.quantile(people(never, k), .99), max(np.quantile(v[0], .95) for v in by.values()), np.quantile(people(known, en), .995), max(np.quantile(v, .98) for v in learn.values()))
t_human = min(np.quantile(models(never, k), .03), min(np.quantile(v[1], .05) for v in by.values()), np.quantile(models(known, en), .01))
r2 = lambda v: round(float(v), 4)
report = {'en': dict(
    unseen=dict(people=int((y[k] == 0).sum()), wrong=r2(np.mean(people(never, k) > t_ai)), models=int((y[k] == 1).sum()), found=r2(np.mean(models(never, k) > t_ai)), missed=r2(np.mean(models(never, k) < t_human)), recognised=r2(np.mean(people(never, k) < t_human))),
    seen=dict(people=int((y[en] == 0).sum()), wrong=r2(np.mean(people(known, en) > t_ai)), models=int((y[en] == 1).sum()), found=r2(np.mean(models(known, en) > t_ai)), missed=r2(np.mean(models(known, en) < t_human)), recognised=r2(np.mean(people(known, en) < t_human))))}
print('EN thresholds', r2(t_ai), r2(t_human), json.dumps(report['en']))
print('  AUC never seen', round(roc_auc_score(y[k], never[k]), 3), 'known', round(roc_auc_score(y[en], known[en]), 3))
print('  wrong by kind', {d: (r2(np.mean(v[0] > t_ai)), r2(np.mean(v[1] > t_ai))) for d, v in by.items()}, {d: r2(np.mean(v > t_ai)) for d, v in learn.items()})
print('  found by model', {str(g): (r2(np.mean(never[k][gen[k] == g] > t_ai)), r2(np.mean(known[en][gen[en] == g] > t_ai))) for g in np.unique(gen[k])})

# ------------------------------------------------------------------ every other language: only the way of writing, measured against people of that language
rest = np.where(~OUT & ~LEARN & (dom != 'it-claude') & np.array([base[l] is not None for l in lang]))[0]
two = [l for l in np.unique(lang[rest]) if (y[rest][lang[rest] == l] == 1).any()]
way = lambda i: LogisticRegression(C=.02, max_iter=3000).fit(Z[i], y[i], sample_weight=weight(i))
other = np.full(len(meta), np.nan)
for l in two:
    if l != 'en':
        te = np.where((lang == l) & ~OUT)[0]
        other[te] = way(rest[lang[rest] != l]).decision_function(Z[te])
w2 = way(rest)
for l in np.unique(lang):
    if base[l] is not None and l not in two:
        te = np.where(lang == l)[0]
        other[te] = w2.decision_function(Z[te])
for i, v in says.items():
    other[len(a) + i] += BETA * v
low = np.quantile(np.concatenate([other[(lang == l) & (y == 1) & ~OUT] for l in two if l != 'en']), .05)
langs = {}
for l in sorted(np.unique(lang)):
    if l == 'en' or base[l] is None:
        continue
    h, q = other[(lang == l) & (y == 0)], other[(lang == l) & (y == 1) & ~OUT]
    one = max(np.quantile(h, .99), max(np.quantile(other[(dom == d) & (y == 0)], .97) for d in np.unique(dom[(lang == l) & (y == 0)])))
    langs[l] = dict(ai=r2(one), human=r2(low))
    report[l] = dict(unseen=dict(people=len(h), wrong=r2(np.mean(h > one)), recognised=r2(np.mean(h < low)), **(dict(models=len(q), found=r2(np.mean(q > one)), missed=r2(np.mean(q < low))) if len(q) else {})))
    print(l, langs[l], report[l], 'AUC', round(roc_auc_score(np.r_[np.zeros(len(h)), np.ones(len(q))], np.r_[h, q]), 3) if len(q) else '')
c = m.coef_[0]
n = len(keep)
order = np.argsort(keep)
json.dump(dict(
    use=USE,
    words=[[int(keep[i]), round(float(c[i]), 3)] for i in order if abs(c[i]) > .02],
    shape=[round(float(v) * .15, 4) for v in c[n:]], bias=r2(m.intercept_[0]), ai=r2(t_ai), human=r2(t_human),
    way=[r2(v) for v in w2.coef_[0]], way_bias=r2(w2.intercept_[0]), says=BETA,
    usual={l: dict(mid=[float(f'{v:.4g}') for v in b[0]], wide=[float(f'{v:.4g}') for v in b[1]], **langs.get(l, {})) for l, b in base.items() if b is not None},
    report=report), open(sys.argv[5], 'w'), separators=(',', ':'))
