# Text and signs of buttons that are hard to read, measured on the pictures of ui.mjs (WCAG: 4.5, or 3 for big text and for signs).
import json, collections
import numpy as np
from PIL import Image
def lum(c):
    c = c / 255.0
    c = np.where(c <= .03928, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    return c @ np.array([.2126, .7152, .0722])
bad = collections.defaultdict(list)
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
for k, v in sorted(bad.items(), key=lambda q: (q[0][0], min(q[1])[0])):
    v.sort(); print(f"{k[0]:11} {v[0][0]:5} x{len(v):<3} \"{k[1]}\" {k[2]}  {v[0][1]}")
print(len(bad), 'texts and signs hard to read')
