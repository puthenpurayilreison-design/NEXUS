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
# foto12.jpg: a plain synthetic photo with no QR code in it
w, h = 1280, 960
im = Image.new('RGB', (w, h))
d = ImageDraw.Draw(im)
for y in range(h):
    t = y / h
    d.line([(0, y), (w, y)], fill=(int(40 + 120 * t), int(90 + 80 * t), int(160 - 60 * t)))
d.ellipse([w * .55, h * .1, w * .8, h * .35], fill=(250, 230, 160))
d.polygon([(0, h), (w * .3, h * .45), (w * .6, h)], fill=(30, 70, 50))
d.polygon([(w * .4, h), (w * .75, h * .5), (w, h)], fill=(45, 95, 65))
im.save('cv/foto12.jpg', quality=92)
# codice.png: a Wi-Fi QR the scanner must explain ("Casa al mare" / 'onda; "blu"')
q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=4)
q.add_data('WIFI:T:WPA;S:Casa al mare;P:onda\; "blu";;')
q.make(fit=True)
img = q.make_image(fill_color='black', back_color='white').convert('RGB')
img.save('cv/codice.png')
print('foto12.jpg + codice.png written')
PY

echo "== 3. relazione.pdf (7 pages, exact A4) + allegato.pdf (3 pages with Anna Conti) =="
node - <<'JS'
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/../application/frontend/node_modules/noop.js');
const { chromium } = require('playwright');
const fs = require('fs');
let exe = '/usr/bin/google-chrome';
if (!fs.existsSync(exe)) { exe = chromium.executablePath(); }
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
const page = (n, body) => `<div style="page-break-after:${n < 999 ? 'always' : 'auto'}">${body}</div>`;
let html = '<style>@page{size:A4;margin:18mm}body{font:12pt sans-serif}</style>';
for (let i = 1; i <= 7; i++) html += page(i, `<h1>Relazione finale — capitolo ${i}</h1><p>Testo di prova per i test di PDF Studio. Pagina ${i} di 7.</p>`);
fs.mkdirSync('/tmp/pdfgen', { recursive: true });
await p.setContent(html);
await p.pdf({ path: 'cv/relazione.pdf', format: 'A4', printBackground: true });
let al = '<style>@page{size:A4;margin:18mm}body{font:12pt sans-serif}</style>';
for (let i = 1; i <= 3; i++) al += page(i, `<h1>Allegato ${i}</h1><p>Documento di esempio. Firmato: Anna Conti.</p>`);
await p.setContent(al);
await p.pdf({ path: 'cv/allegato.pdf', format: 'A4', printBackground: true });
await b.close();
console.log('relazione.pdf (7 pp) + allegato.pdf (3 pp) written');
JS

echo "== 4. fake media site (127.0.0.1:8899) + slow.py root (127.0.0.1:8898) =="
mkdir -p site
# --- real media files with the exact shapes the assertions expect
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1280x720:d=12:r=30 -f lavfi -i sine=f=440:d=12 \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest site/clip720.mp4
ffmpeg -y -loglevel error -i site/clip720.mp4 -vf scale=640:360 -c:v libx264 -pix_fmt yuv420p -c:a aac site/clip360.mp4
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=1920x804:d=12:r=30 -f lavfi -i sine=f=550:d=12 \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest site/scope1080.mp4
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
<meta property="og:title" content="Canzone- però - live">
<meta property="og:type" content="music.song">
<meta property="og:audio" content="http://127.0.0.1:8899/canzone.mp3">
<meta property="og:image" content="http://127.0.0.1:8899/cover.jpg">
<meta name="author" content="Demo Artist">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"AudioObject","name":"Canzone- però - live","duration":"PT20S","contentUrl":"http://127.0.0.1:8899/canzone.mp3","thumbnailUrl":"http://127.0.0.1:8899/cover.jpg"}</script>
</head><body><audio src="http://127.0.0.1:8899/canzone.mp3" controls></audio></body></html>
HTML
cat > site/og.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Video con og</title>
<meta property="og:title" content="Video con og">
<meta property="og:type" content="video.other">
<meta property="og:video" content="http://127.0.0.1:8899/clip720.mp4">
<meta property="og:image" content="http://127.0.0.1:8899/cover.jpg">
</head><body><p>pagina con og:video</p></body></html>
HTML
cat > site/player.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Player incorporato</title>
<meta property="og:title" content="Player incorporato">
<meta property="og:image" content="http://127.0.0.1:8899/cover.jpg">
</head><body><div id="player" data-src="blob:http://127.0.0.1:8899/xyz"></div><script>/* player solo JS: nessun file direttamente estraibile */</script></body></html>
HTML
cat > site/list.html <<'HTML'
<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Raccolta di due film</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","name":"Raccolta di due film","itemListElement":[{"@type":"ListItem","position":1,"url":"http://127.0.0.1:8899/clip360.mp4"},{"@type":"ListItem","position":2,"url":"http://127.0.0.1:8899/scope1080.mp4"}]}</script>
</head><body><ol><li><a href="/clip360.mp4">Primo film</a></li><li><a href="/scope1080.mp4">Secondo film</a></li></ol></body></html>
HTML

echo "== fixtures complete =="
ls cv/ | tr '\n' ' '; echo
ls site/ | tr '\n' ' '; echo
