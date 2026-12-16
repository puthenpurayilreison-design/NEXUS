import { launch } from './lib.mjs'; import fs from 'fs'; import { execSync as x } from 'child_process';
const d = '/home/claude/qa/cv/'; const b = await launch(); const p = await b.newPage();
await p.setContent('<h1>Relazione “finale” – 2026</h1><p>Perché è così: l’età, 25 €, naïve, Ravenna… Questa riga è abbastanza lunga da andare a capo due volte nella pagina stampata e serve a controllare che le parole restino intere.</p><ul><li>Primo</li><li>Secondo</li></ul><table border=1><tr><td>Nome</td><td>Età</td></tr><tr><td>Zoë</td><td>15</td></tr></table>'); await p.pdf({ path: d + 'chrome.pdf', format: 'A4' });
await b.close();
fs.writeFileSync(d + 'ansi.txt', Buffer.from('Perch\xe9 \xe8 cos\xec: 25 \x80, l\x92et\xe0', 'latin1')); fs.writeFileSync(d + 'utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Città è bella', 'utf16le')])); fs.writeFileSync(d + 'semi.csv', 'Nome;Città;Età\nZoë;Ravenna;15\n"Rossi; Anna";Forlì;16\n'); fs.writeFileSync(d + 'long.txt', ('Questa frase contiene il segno € e le virgolette “tipografiche” e deve andare a capo tra una parola e l’altra senza tagliarle a metà. ').repeat(6) + '\n\nFine.');
fs.writeFileSync(d + 'text.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="40"><rect width="400" height="40" fill="#0b5"/><text x="10" y="28" font-size="24" font-family="sans-serif" fill="#fff">Testo dentro</text></svg>');
x(`cd ${d} && python3 - <<'P'
from PIL import Image, ImageDraw
im=Image.new('RGBA',(300,200),(255,0,0,0)); ImageDraw.Draw(im).ellipse([60,40,240,160],fill=(20,90,220,255)); im.save('trasparente.png')
im=Image.new('RGB',(400,300),(230,230,230)); ImageDraw.Draw(im).rectangle([0,0,399,60],fill=(200,30,30)); ex=im.getexif(); ex[0x0112]=6; ex[0x010f]='Camera'; im.save('telefono.jpg',exif=ex,quality=95)
Image.new('RGB',(50,50),(1,2,3)).save('piccola.tif')
P
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=321x241:d=3 -f lavfi -i sine=d=3 -c:v mjpeg -pix_fmt yuvj444p -c:a aac dispari.mkv
ffmpeg -y -loglevel error -i dispari.mkv -vf scale=640:480 -c:v libx264 -pix_fmt yuv420p -c:a aac h264.mkv
ffmpeg -y -loglevel error -f lavfi -i testsrc2=s=640x360:d=4 -f lavfi -i sine=f=300:d=4 -f lavfi -i sine=f=600:d=4 -map 0 -map 1 -map 2 -c:v libx264 -c:a aac -metadata:s:a:0 language=ita -metadata:s:a:1 language=eng duelingue.mkv
printf '1\\n00:00:00,000 --> 00:00:02,000\\nCiao a tutti\\n' > s.srt; ffmpeg -y -loglevel error -i duelingue.mkv -i s.srt -map 0 -map 1 -c copy -c:s srt consub.mkv; rm s.srt
ffmpeg -y -loglevel error -f lavfi -i sine=d=3 -i ${d}telefono.jpg -map 0 -map 1 -c:a libmp3lame -c:v copy -metadata title='Titolo' -metadata artist='Artista' -disposition:v attached_pic brano.mp3
head -c 30000000 /dev/urandom > grande.bin; mkdir -p cart/vuota cart/uno; echo a > cart/uno/a.txt; echo b > cart/b.txt; python3 -c "
import zipfile,os
z=zipfile.ZipFile('cartella.zip','w',zipfile.ZIP_DEFLATED)
for r,ds,fs in os.walk('cart'):
  for x in ds+fs: z.write(os.path.join(r,x))
"; ln -sf /etc/passwd cart/link; tar cf link.tar cart; rm -rf cart`, { shell: '/bin/bash' });
console.log(fs.readdirSync(d).join(' '));
