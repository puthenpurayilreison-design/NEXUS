"""How often the check of texts is right, on kinds of text it has never seen: every domain is left out once.

    python3 text_test.py texts.jsonl numbers
"""
import json, sys
import numpy as np
import scipy.sparse as sp
from sklearn.linear_model import LogisticRegression, SGDClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import roc_auc_score

texts, num = sys.argv[1], sys.argv[2]
meta = [json.loads(l) for l in open(texts)]
for m in meta:
    m.pop('text')
end = np.concatenate([[0], np.fromfile(num + '.end', '<u4')]).astype(np.int64)
X = sp.csr_matrix((np.fromfile(num + '.value', '<f4'), np.fromfile(num + '.place', '<u4').astype(np.int32), end), shape=(len(meta), 1 << 18))
S = np.fromfile(num + '.shape', '<f4').reshape(len(meta), -1)
y = np.array([m['gen'] != 'human' for m in meta]).astype(int)
lang = np.array([m['lang'] for m in meta]); dom = np.array([m['domain'] for m in meta]); gen = np.array([m['gen'] for m in meta]); words = np.array([m['words'] for m in meta])
LEARN = np.isin(dom, ['lang8', 'pelic', 'toefl91', 'ets', 'bawe'])
rng = np.random.RandomState(73)


def weights(i):
    # Every domain counts the same, and in it people as much as models.
    w = np.ones(len(i))
    for d in np.unique(dom[i]):
        for k in (0, 1):
            j = (dom[i] == d) & (y[i] == k)
            if j.any():
                w[j] = 1 / j.sum()
    return w / w.mean()


def fit(i, C=4.0, use='both'):
    sc = StandardScaler().fit(S[i])
    D = np.clip(sc.transform(S), -4, 4) * 0.15
    M = X if use == 'words' else sp.csr_matrix(D) if use == 'shape' else sp.hstack([X, sp.csr_matrix(D)]).tocsr()
    m = LogisticRegression(C=C, solver='liblinear', max_iter=300).fit(M[i], y[i], sample_weight=weights(i))
    return m.decision_function(M)


if __name__ == '__main__':
    en = np.where((lang == 'en') & ~LEARN & (dom != 'undetectable') & (dom != 'gptzero'))[0]
    out = np.full(len(meta), np.nan)
    for use in ('shape', 'words', 'both'):
        out[:] = np.nan
        for d in np.unique(dom[en]):
            tr, te = en[dom[en] != d], np.where(dom == d)[0]
            out[te] = fit(tr, use=use)[te]
        k = en[~np.isnan(out[en])]
        t = np.quantile(out[k][y[k] == 0], .99)
        print(use, 'AUC', round(roc_auc_score(y[k], out[k]), 3), ' '.join(f"{d}:{roc_auc_score(y[dom == d], out[dom == d]):.3f}" for d in np.unique(dom[en])), f'| at 1% of people wrong, models found {np.mean(out[k][y[k] == 1] > t):.2f}')
    np.save(num + '.lodo.npy', out)
