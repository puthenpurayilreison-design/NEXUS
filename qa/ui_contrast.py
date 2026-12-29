# Text and signs of buttons that are hard to read, measured on the pictures of ui.mjs (WCAG: 4.5, or 3 for big text and for signs); and what is
# chosen among others, when its fill and its edge are nearly theirs.
import json, collections
import numpy as np
from PIL import Image
def lum(c):
    c = c / 255.0
    c = np.where(c <= .03928, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    return c @ np.array([.2126, .7152, .0722])
def lab(c):
    c = c / 255.0; c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    x = c @ np.array([[.4124, .3576, .1805], [.2126, .7152, .0722], [.0193, .1192, .9505]]).T / np.array([.95047, 1, 1.08883])
    f = np.where(x > .008856, np.cbrt(x), 7.787 * x + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)
def body(im, box):  # its fill, away from the words, and its edge
    x, y, w, h = box; a = lab(im[y - 2:y + h + 2, x - 2:x + w + 2]); full = np.zeros(a.shape[:2], bool); full[5:-5, 5:-5] = True; fill = full.copy()
    side = int(min(w * .12, 10)); fill[2 + int(h * .24):2 + int(h * .76), 2 + side:w + 2 - side] = False
    return np.median(a[fill if fill.sum() > 20 else full], 0), a[~full].mean(0)
bad, same = collections.defaultdict(list), collections.defaultdict(list)
for s in json.load(open('ui/texts.json')):
    im = np.asarray(Image.open(s['f']).convert('RGB')).astype(float)
    H, W, _ = im.shape
    for t in s['texts']:
        if t['off']: continue
        x0, y0, x1, y1 = max(0, int(t['x'])), max(0, int(t['y'])), min(W, int(t['x'] + t['w']) + 1), min(H, int(t['y'] + t['h']) + 1)
        if x1 - x0 < 6 or y1 - y0 < 6: continue  # a space at the end of a line is not a text
        L = lum(im[y0:y1, x0:x1].reshape(-1, 3))
        mid = np.median(L)
        lo, hi = np.percentile(L, 1), np.percentile(L, 99)
        r = max((hi + .05) / (mid + .05), (mid + .05) / (lo + .05))
        if t['el'].endswith(' svg'): r = (hi + .05) / (lo + .05)  # a full sign, like a square to stop, is most of its own box
        need = 3 if t['px'] >= 24 or (t['bold'] and t['px'] >= 18.6) else 4.5
        if r < need * .93: bad[(s['g'], t['s'], t['el'])].append((round(r, 2), f"{s['w']}/{s['tm']}"))
    for p in s.get('picks', []):
        on = body(im, p['on']); d = min(max(np.linalg.norm(on[0] - o[0]), np.linalg.norm(on[1] - o[1])) for o in (body(im, b) for b in p['off']))
        if d < (3 if 'light' in s['tm'] else 5.5): same[(s['g'], p['s'], p['el'])].append((round(float(d), 1), f"{s['w']}/{s['tm']}"))
for k, v in sorted(bad.items(), key=lambda q: (q[0][0], min(q[1])[0])):
    v.sort(); print(f"{k[0]:11} {v[0][0]:5} x{len(v):<3} \"{k[1]}\" {k[2]}  {v[0][1]}")
print(len(bad), 'texts and signs hard to read')
for k, v in sorted(same.items()): print(f"SAME {k[0]:11} {min(v)[0]:4} x{len(v):<3} \"{k[1]}\" {k[2]}  {min(v)[1]}")
print(len(same), 'chosen things that look like the others')
