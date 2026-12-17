# A made-up home folder for the cleaner: caches, downloads, copies, projects.
import os, random, sys, time, shutil
H=sys.argv[1]; shutil.rmtree(H, ignore_errors=True); random.seed(7)
def put(rel, size, days=40, data=None):
    p=os.path.join(H,rel); os.makedirs(os.path.dirname(p),exist_ok=True)
    with open(p,'wb') as f:
        if data is not None: f.write(data)
        elif size<=60000: f.write(random.randbytes(size))
        else: f.write(random.randbytes(4096)); f.truncate(size); f.seek(size-4096); f.write(random.randbytes(4096))
    t=time.time()-days*86400; os.utime(p,(t,t))
for prof,n in [('Default',900),('Profile 1',300)]:
    for i in range(n): put(f'.cache/google-chrome/{prof}/Cache/Cache_Data/f_{i:06x}', random.choice([900,12000,48000,900000,2600000]), random.random()*20)
for i in range(240): put(f'.cache/mozilla/firefox/ab12.default-release/cache2/entries/{random.getrandbits(128):032X}', random.choice([700,30000,420000]), random.random()*9)
for i in range(180): put(f'.cache/thumbnails/large/{random.getrandbits(128):032x}.png', random.randint(9000,50000), 60)
for i in range(70): put(f'.npm/_cacache/content-v2/sha512/{i:02x}/{random.getrandbits(90):x}', random.randint(20000,3000000), 90)
MB=1024*1024
for n,s in [('Firefox Setup 133.0.exe',62),('vlc-3.0.21-win64.exe',44),('Steam Setup.exe',3),('LibreOffice_24.8.msi',352)]: put(f'Downloads/{n}', s*MB, 120)
for n,s in [('foto-estate.zip',840),('ubuntu-24.04.iso',5900),('progetto-vecchio.7z',96)]: put(f'Downloads/{n}', s*MB, 200)
for n,s in [('Film del compleanno.mkv',2340),('registrazione lezione.mp4',610),('gita.mov',380)]: put(f'Downloads/{n}', s*MB, 30)
pdf=random.randbytes(2*MB); img=random.randbytes(5*MB)
put('Downloads/Orario.pdf',0,50,pdf); put('Downloads/Orario (1).pdf',0,20,pdf); put('Documents/Scuola/Orario.pdf',0,10,pdf)
put('Downloads/IMG_2041.jpg',0,80,img); put('Pictures/2025/IMG_2041.jpg',0,70,img); put('Downloads/IMG_2041 copia.jpg',0,12,img)
put('Downloads/passwords.kdbx',4000,300)
for i in range(60): put(f'Pictures/2025/Mare/IMG_{3000+i}.jpg', random.randint(2*MB,7*MB), 150)
for i in range(30): put(f'Pictures/2024/Montagna/DSC_{i}.jpg', random.randint(3*MB,9*MB), 500)
for i in range(12): put(f'Videos/Partite/partita {i+1}.mp4', random.randint(300*MB,1400*MB), 90)
for i in range(40): put(f'Documents/Scuola/Compiti/compito {i}.docx', random.randint(20000,50000), 60)
for i in range(300): put(f'Documents/sito/node_modules/lib{i%30}/f{i}.js', random.randint(1000,30000), 100)
put('Documents/tesina.docx.bak',40000,60); put('Music/Album/01.flac',38*MB,400); put('Music/Album/02.flac',41*MB,400)
os.makedirs(f'{H}/.config',exist_ok=True)
open(f'{H}/.config/user-dirs.dirs','w').write(''.join(f'XDG_{a}_DIR="$HOME/{b}"\n' for a,b in [('DOWNLOAD','Downloads'),('DOCUMENTS','Documents'),('DESKTOP','Desktop'),('PICTURES','Pictures'),('VIDEOS','Videos'),('MUSIC','Music')]))
os.makedirs(f'{H}/Desktop',exist_ok=True)
