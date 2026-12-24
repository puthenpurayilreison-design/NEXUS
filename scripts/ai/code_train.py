"""Works out the weights of the check of code, and how often it is wrong. Writes nexus-core/src/inspect/ai/code.json.

    python3 code_train.py codes.jsonl numbers out.json
"""
import json, sys
import numpy as np
import scipy.sparse as sp
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import KFold

PLACES = 1 << 18
meta = [json.loads(l) for l in open(sys.argv[1])]
for m in meta:
    m['lines'] = m['text'].count('\n') + 1
    m.pop('text')
num = sys.argv[2]
end = np.concatenate([[0], np.fromfile(num + '.end', '<u4')]).astype(np.int64)
X = sp.csr_matrix((np.fromfile(num + '.value', '<f4'), np.fromfile(num + '.place', '<u4').astype(np.int32), end), shape=(len(meta), PLACES))
S = np.fromfile(num + '.shape', '<f4').reshape(len(meta), -1)
L = np.fromfile(num + '.left', 'u1').reshape(len(meta), -1).astype(np.float32)  # what a chat leaves behind, one column for each line of code_left.txt
WEIGHT = np.array([l.split('\t')[0] for l in open(sys.argv[3].replace('code.json', 'code_left.txt'))])
assert len(WEIGHT) == L.shape[1]
sure = (L[:, WEIGHT == 'strong'].sum(1) > 0) | (L[:, WEIGHT == 'medium'].sum(1) > 1)
lang, dom, gen = (np.array([m[k] for m in meta]) for k in ('lang', 'domain', 'gen'))
lines = np.array([m['lines'] for m in meta])
y = (gen != 'human').astype(int)
OURS = np.char.startswith(dom, 'models-')  # written by assistants of 2026, only to test with
KEEP = [i for i in range(S.shape[1]) if i not in (39,)]
h = (y == 0)
mu = np.median(S[h], 0)
sd = np.maximum((np.quantile(S[h], .84, 0) - np.quantile(S[h], .16, 0)) / 2, S[h].std(0) * .5) + 1e-3
Z = np.clip((S - mu) / sd, -4, 4)[:, KEEP]
block = np.array([f'{l}/{"sem" if d.startswith("sem") else "repo"}' for l, d in zip(lang, dom)])


def weight(i):
    w = np.ones(len(i))
    for d in np.unique(block[i]):
        for k in (0, 1):
            j = (block[i] == d) & (y[i] == k)
            if j.any():
                w[j] = 1 / max(j.sum(), 200)
    # As many people as models in the end.
    for k in (0, 1):
        w[y[i] == k] /= w[y[i] == k].sum()
    return w / w.mean()


B = X.copy()
B.data[:] = 1


def signs(i, need=3):
    zs, ok = [], []
    for l in np.unique(lang[i]):
        for d in ('sem-a', 'sem-bc'):
            j = i[(lang[i] == l) & (dom[i] == d)]
            m, p = j[y[j] == 1], j[y[j] == 0]
            if min(len(m), len(p)) < 50:
                continue
            a, b = np.asarray(B[m].mean(0)).ravel(), np.asarray(B[p].mean(0)).ravel()
            zs.append((a - b) / np.sqrt(np.maximum(a * (1 - a), 0) / len(m) + np.maximum(b * (1 - b), 0) / len(p) + 1e-9))
            ok.append(a * len(m) + b * len(p) >= 8)
    zs, ok = np.stack(zs), np.stack(ok)
    up, down = ((zs > 1.5) & ok).sum(0), ((zs < -1.5) & ok).sum(0)
    return np.where((up + down >= need) & (np.maximum(up, down) >= .8 * (up + down)))[0]


def fit(i, C=2.0, s=.2):
    k = signs(i)
    M = sp.hstack([X[:, k], sp.csr_matrix(Z * s), sp.csr_matrix(L)]).tocsr()
    m = LogisticRegression(C=C, solver='liblinear', max_iter=300).fit(M[i], y[i], sample_weight=weight(i))
    return k, m, M


sem = np.where(np.char.startswith(dom, 'sem'))[0]
base = np.where(~OURS)[0]
never = np.full(len(meta), np.nan)  # a language left out whole, with its repositories
for l in np.unique(lang[sem]):
    k, m, M = fit(base[lang[base] != l])
    te = np.where(lang == l)[0]
    never[te] = m.decision_function(M[te])
known = np.full(len(meta), np.nan)
for tr, te in KFold(5, shuffle=True, random_state=1).split(base):
    k, m, M = fit(base[tr])
    known[base[te]] = m.decision_function(M[base[te]])
keep, m, M = fit(base)
known[OURS] = m.decision_function(M[np.where(OURS)[0]])
r2 = lambda v: round(float(v), 4)
S1 = sem
p, q = never[S1][y[S1] == 0], never[S1][y[S1] == 1]
rep = np.char.startswith(dom, 'people-')
t_ai = max(np.quantile(p, .99), max(np.quantile(never[(lang == l) & (y == 0) & np.char.startswith(dom, 'sem')], .97) for l in np.unique(lang[sem])), max(np.quantile(known[rep & (lang == l)], .98) for l in np.unique(lang[rep]) if (rep & (lang == l)).sum() > 60))
t_human = np.quantile(q, .03)
print('signs', len(keep), 'AUC never seen', round(roc_auc_score(y[S1], never[S1]), 3), 'known', round(roc_auc_score(y[S1], known[S1]), 3), 'thresholds', r2(t_ai), r2(t_human))
up = lambda s, i: (s[i] > t_ai) | sure[i]
mean = lambda v: r2(np.mean(v)) if len(v) else 0.0
rate = lambda s, i: dict(people=int((y[i] == 0).sum()), wrong=mean(up(s, i)[y[i] == 0]), models=int((y[i] == 1).sum()), found=mean(up(s, i)[y[i] == 1]), missed=mean((s[i] < t_human)[y[i] == 1] & ~sure[i][y[i] == 1]), recognised=mean((s[i] < t_human)[y[i] == 0]))
report = dict(unseen=rate(never, S1), seen=rate(known, S1), by={})
print(json.dumps(report))
print('left behind alone:', {f'{w} {i}': (r2(L[(y == 0)][:, i].mean()), r2(L[sem][y[sem] == 1][:, i].mean())) for i, w in enumerate(WEIGHT)}, 'sure', r2(sure[y == 0].mean()), r2(sure[sem][y[sem] == 1].mean()))
for l in np.unique(lang[base]):
    i = S1[lang[S1] == l]
    if len(i):
        report['by'][l] = rate(never, i)
    j = np.where((rep | OURS) & (lang == l))[0]
    print(f'{l:11}', report['by'].get(l, ''), 'repositories', rate(known, j) if len(j) else '')
    # A language that only the repositories have: people of before 2021, and assistants of 2026 where there are some.
    if not len(i) and (y[j] == 0).sum() > 60:
        report['by'][l] = rate(known, j)
for l in ('Rust', 'TypeScript'):
    j = np.where(OURS & (lang == l))[0]
    print('assistants of 2026', l, len(j), 'found', r2(np.mean(known[j] > t_ai)), 'taken for people', r2(np.mean(known[j] < t_human)), np.quantile(known[j], [.1, .5, .9]).round(2))
print('of everything by people', rate(np.where(np.isnan(never), known, never), np.where(y == 0)[0]))
g = [x for x, c in zip(*np.unique(gen[S1], return_counts=True)) if c > 60 and x != 'human']
print({x: r2(np.mean(never[S1][gen[S1] == x] > t_ai)) for x in g})
for a, b in ((8, 15), (15, 30), (30, 60), (60, 400)):
    i = S1[(lines[S1] >= a) & (lines[S1] < b)]
    print('lines', a, b, len(i), 'AUC', round(roc_auc_score(y[i], never[i]), 3), 'found', r2(np.mean(never[i][y[i] == 1] > t_ai)), 'wrong', r2(np.mean(never[i][y[i] == 0] > t_ai)))
c = m.coef_[0]
n, z = len(keep), len(keep) + len(KEEP)
json.dump(dict(use=KEEP, words=[[int(keep[i]), round(float(c[i]), 3)] for i in range(n) if abs(c[i]) > .02], shape=[round(float(v) * .2, 4) for v in c[n:z]], left=[round(float(v), 3) for v in c[z:]], bias=r2(m.intercept_[0]), ai=r2(t_ai), human=r2(t_human), mid=[float(f'{v:.4g}') for v in mu], wide=[float(f'{v:.4g}') for v in sd], all=report['unseen'], by=report['by']), open(sys.argv[3], 'w'), separators=(',', ':'))
