#!/bin/bash
# mkfixtures.sh <qa-dir>
# Rebuilds the QA fixtures that existed only on Claude's machine:
#   1. runs mkfiles.mjs for the 9 files it generates (needs playwright + ffmpeg + PIL)
#   2. adds the 4 fixtures no script generates: relazione.pdf, allegato.pdf,
#      foto12.jpg, codice.png
#   3. builds the fake media site served on 127.0.0.1:8899 (media_api/media_real/
#      dl_real) and the files slow.py serves on 127.0.0.1:8898
# Everything here is synthetic test data — no real files, no real people.
set -euo pipefail
QA="$(cd "$1" && pwd)"
cd "$QA"

echo "== pip deps for fixtures =="
python3 -m pip install --quiet --disable-pip-version-check pillow qrcode 2>/dev/null || python3 -m pip install --user --quiet --disable-pip-version-check pillow qrcode

echo "== 1. mkfiles.mjs (9 base files) =="
node mkfiles.mjs

echo "== 2. missing cv files =="
python3 - <<'PY'
from PIL import Image, ImageDraw
import qrcode
# foto12.jpg: a plain LANDSCAPE synthetic photo with no QR code in it. The
# slight sensor-like noise matters: quality 95 keeps it (big source) while the
# compressor's smallest_size preset drops it — that is what pushes the
# reduction past the test's >75% threshold.
import numpy as np
w, h = 1600, 1200  # 4:3 landscape — PDF Studio's "like the picture" page aspect
grad = np.zeros((h, w, 3), dtype=np.float64)
for y in range(h):
    t = y / h
    grad[y, :, 0] = int(90 + 130 * t)
    grad[y, :, 1] = int(150 + 70 * t)
    grad[y, :, 2] = int(215 - 40 * t)
rng = np.random.default_rng(42)
grad += rng.normal(0, 6, grad.shape)
im = Image.fromarray(np.clip(grad, 0, 255).astype('uint8'), 'RGB')
im.save('cv/foto12.jpg', quality=95)
# codice.png: a Wi-Fi QR the scanner must explain ("Casa al mare" / 'onda; "blu"')
q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=4)
q.add_data('WIFI:T:WPA;S:Casa al mare;P:onda\; "blu";;')
q.make(fit=True)
img = q.make_image(fill_color='black', back_color='white').convert('RGB')
img.save('cv/codice.png')
print('foto12.jpg + codice.png written')
PY
# dirs the suites write into (they exist on the original machine, not on a fresh runner)
mkdir -p "$1/mdata/Nexus-Videos" "$1/dl" "$1/conv" "$1/bak"

echo "== 3. relazione.pdf (7 pages, exact A4) + allegato.pdf (3 pages with Anna Conti) =="
node - <<'JS'
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/../../application/frontend/node_modules/noop.js');
const { chromium } = require('playwright');
const fs = require('fs');
let exe = '/usr/bin/google-chrome';
if (!fs.existsSync(exe)) { exe = chromium.executablePath(); }
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
const page = (n, body) => `<div style="page-break-after:${n < 999 ? 'always' : 'auto'}">${body}</div>`;
let html = '<style>@page{size:A4;margin:18mm}body{font:12pt sans-serif}</style>';
// pdf_real expects specific words: merged page1 = "Appendix, part 3" (allegato p3),
// merged page 2 = "harbour report" (relazione p1), merged page 3 = "part 3" (relazione p3).
const heads = {
  1: 'Weekly harbour report',
  3: 'Progress, part 3',
};
for (let i = 1; i <= 7; i++) html += page(i, `<h1>${heads[i] ?? `Relazione finale — capitolo ${i}`}</h1><p>Testo di prova per i test di PDF Studio. Pagina ${i} di 7.</p>`);
fs.mkdirSync('/tmp/pdfgen', { recursive: true });
await p.setContent(html);
await p.pdf({ path: 'cv/relazione.pdf', format: 'A4', printBackground: true });
let al = '<style>@page{size:A4;margin:18mm}body{font:12pt sans-serif}</style>';
for (let i = 1; i <= 3; i++) al += page(i, `<h1>${i === 3 ? 'Appendix, part 3' : `Allegato ${i}`}</h1><p>Documento di esempio. Firmato: Anna Conti.</p>`);
await p.setContent(al);
await p.pdf({ path: 'cv/allegato.pdf', format: 'A4', printBackground: true });
await b.close();
console.log('relazione.pdf (7 pp) + allegato.pdf (3 pp) written');
JS
# exact A4 MediaBox (the 600-dpi assertion needs 4961 x 7016) + hidden
# metadata on allegato.pdf (the watermark-clean test lists Author "Anna Conti")
python3 - <<'PY'
from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject
A4 = RectangleObject((0, 0, 595.2756, 841.8898))
for path, meta in [('cv/relazione.pdf', None), ('cv/allegato.pdf', {'/Author': 'Anna Conti', '/Title': 'Allegato di esempio'})]:
    r = PdfReader(path)
    w = PdfWriter()
    for pg in r.pages:
        pg.mediabox = A4
        pg.cropbox = A4
        w.add_page(pg)
    if meta:
        w.add_metadata(meta)
    with open(path, 'wb') as f:
        w.write(f)
print('pdfs normalized to exact A4; allegato metadata Author=Anna Conti')
PY

echo "== 4. fake media site (127.0.0.1:8899) + slow.py root (127.0.0.1:8898) =="
mkdir -p site
# --- real media files with the exact shapes the assertions expect
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1280x720:d=12:r=30 -f lavfi -i sine=f=440:d=12 \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest site/clip720.mp4
ffmpeg -y -loglevel error -i site/clip720.mp4 -vf scale=640:360 -c:v libx264 -pix_fmt yuv420p -c:a aac site/clip360.mp4
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1920x804:d=12:r=30 -f lavfi -i sine=f=550:d=12 \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest site/scope1080.mp4
# Tall videos as TikTok and the others really send them: HEVC at 60 pictures a second, and one whose pictures come unevenly.
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1080x1920:d=6:r=60 -f lavfi -i sine=f=440:d=6 \
  -c:v libx265 -preset ultrafast -x265-params log-level=none -pix_fmt yuv420p -tag:v hvc1 -c:a aac -shortest site/tall_hevc.mp4
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=576x1024:d=6:r=30 -f lavfi -i sine=f=440:d=6 -vf "select='gte(mod(n,11),2)'" -fps_mode vfr \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest site/tall_uneven.mp4
cp site/clip720.mp4 "site/Il mio video è qui.mp4"
ffmpeg -y -loglevel error -f lavfi -i sine=f=330:d=20 -c:a libmp3lame -metadata title="Canzone base" -metadata artist="Demo" site/canzone.mp3
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=640x360:d=3 -frames:v 1 site/cover.jpg
# --- DASH manifest with EXACTLY 720p + 360p video and one audio track (12 s)
mkdir -p site/dash
ffmpeg -y -loglevel error -i site/clip720.mp4 -i site/clip360.mp4 -i site/clip720.mp4 \
  -map 0:v -map 1:v -map 2:a \
  -c:v libx264 -preset ultrafast -b:v:0 2500k -b:v:1 800k -c:a aac -b:a 128k \
  -f dash -seg_duration 4 -use_template 1 -use_timeline 0 \
  -adaptation_sets "id=0,streams=v id=1,streams=a" site/dash/manifest.mpd
cp site/dash/manifest.mpd site/man.mpd
# segments are referenced relatively: they must sit next to man.mpd on :8899
# and at the slow.py root for /slow/<kbps>/man.mpd on :8898
cp site/dash/*.m4s site/ 2>/dev/null || true
cp site/dash/*.mp4 site/ 2>/dev/null || true
cp site/man.mpd site/clip720.mp4 site/clip360.mp4 site/canzone.mp3 site/cover.jpg .
cp site/dash/*.m4s . 2>/dev/null || true
ls site/dash/

# --- the HTML pages (assertions dictate titles and shapes)
cat > site/page.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Tramonto a Ravenna</title>
<meta property="og:title" content="Tramonto a Ravenna">
<meta property="og:type" content="video.other">
<meta property="og:video" content="http://127.0.0.1:8899/clip720.mp4">
<meta property="og:video:type" content="video/mp4">
<meta property="og:image" content="http://127.0.0.1:8899/cover.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoObject","name":"Tramonto a Ravenna","description":"Un tramonto sul mare.","duration":"PT12S","thumbnailUrl":"http://127.0.0.1:8899/cover.jpg","contentUrl":"http://127.0.0.1:8899/clip720.mp4","embedUrl":"http://127.0.0.1:8899/player.html"}</script>
</head><body><h1>Tramonto a Ravenna</h1><video src="http://127.0.0.1:8899/clip720.mp4" controls poster="http://127.0.0.1:8899/cover.jpg"></video></body></html>
HTML
cat > site/song.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Canzone- però - live</title>
<meta property="og:audio" content="http://127.0.0.1:8899/canzone.mp3">
</head><body><p>pagina di una canzone</p></body></html>
HTML
cat > site/og.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Video con og</title>
<meta property="og:title" content="Video con og">
<meta property="og:type" content="video.other">
<meta property="og:video" content="http://127.0.0.1:8899/clip720.mp4">
<meta property="og:image" content="http://127.0.0.1:8899/cover.jpg">
</head><body><p>pagina con og:video</p></body></html>
HTML
# A film with subtitles in two languages and three chapters.
printf 'WEBVTT\n\n00:01.000 --> 00:04.000\nSi parte dal porto.\n\n00:06.000 --> 00:09.000\nIl mare è calmo.\n' > site/parti-it.vtt
printf 'WEBVTT\n\n00:01.000 --> 00:04.000\nWe leave the harbour.\n\n00:06.000 --> 00:09.000\nThe sea is calm.\n' > site/parti-en.vtt
python3 - <<'PY'
s = open('site/man.mpd').read()
sub = lambda i, l: f'<AdaptationSet id="{i}" contentType="text" mimeType="text/vtt" lang="{l}"><Representation id="sub-{l}" bandwidth="300"><BaseURL>http://127.0.0.1:8899/parti-{l}.vtt</BaseURL></Representation></AdaptationSet>'
open('site/parti.mpd', 'w').write(s.replace('</Period>', sub(8, 'it') + sub(9, 'en') + '</Period>'))
PY
cat > site/parti.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>La traversata</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"VideoObject","name":"La traversata","description":"Dal porto al largo.","duration":"PT12S","uploadDate":"2026-05-01","thumbnailUrl":"http://127.0.0.1:8899/cover.jpg","contentUrl":"http://127.0.0.1:8899/parti.mpd","hasPart":[{"@type":"Clip","name":"Il porto","startOffset":0,"endOffset":4,"url":"http://127.0.0.1:8899/parti.html?t=0"},{"@type":"Clip","name":"Il largo","startOffset":4,"endOffset":8,"url":"http://127.0.0.1:8899/parti.html?t=4"},{"@type":"Clip","name":"L'arrivo","startOffset":8,"endOffset":12,"url":"http://127.0.0.1:8899/parti.html?t=8"}]}</script>
</head><body>La traversata</body></html>
HTML
cat > site/player.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Player incorporato</title></head><body><div id="player" data-src="blob:http://127.0.0.1:8899/xyz"></div><script>/* player solo JS: nessun file e nessun og — "Nothing to save" */</script></body></html>
HTML
cat > site/list.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Raccolta di due film</title>
<script type="application/json" id="nexus-playlist">{"items":[{"url":"http://127.0.0.1:8899/clip360.mp4","title":"Primo film","duration":12,"thumbnail":"http://127.0.0.1:8899/cover.jpg"},{"url":"http://127.0.0.1:8899/scope1080.mp4","title":"Secondo film","duration":12,"thumbnail":"http://127.0.0.1:8899/cover.jpg"}]}</script>
</head><body><ol><li><a href="/clip360.mp4">Primo film</a></li><li><a href="/scope1080.mp4">Secondo film</a></li></ol></body></html>
HTML

echo "== fixtures complete =="
ls cv/ | tr '\n' ' '; echo
ls site/ | tr '\n' ' '; echo
