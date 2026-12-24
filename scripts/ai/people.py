"""Texts of people in many languages: consecutive sentences of the Universal Dependencies treebanks, put together again.
They say what is usual in a language, and how often the check is wrong on people who write in it.

    python3 people.py /folder out.jsonl        downloads from github.com/UniversalDependencies what is not there yet
"""
import glob, json, os, random, re, subprocess, sys
root, out = sys.argv[1], sys.argv[2]
rnd = random.Random(7)
BANKS = dict(it=['Italian-ISDT', 'Italian-VIT', 'Italian-ParTUT', 'Italian-MarkIT'], fr=['French-GSD', 'French-Sequoia'], es=['Spanish-GSD', 'Spanish-AnCora'], pt=['Portuguese-Bosque', 'Portuguese-GSD'], nl=['Dutch-Alpino'], pl=['Polish-PDB'], ro=['Romanian-RRT'], tr=['Turkish-BOUN'], uk=['Ukrainian-IU'], hi=['Hindi-HDTB'], el=['Greek-GDT'], ja=['Japanese-GSD'], ko=['Korean-Kaist'], de=['German-GSD'], ru=['Russian-SynTagRus'], ml=['Malayalam-UFAL'])
os.makedirs(root, exist_ok=True)
f_out, count = open(out, 'w'), {}
for lang, banks in BANKS.items():
    for b in banks:
        d = f'{root}/{b}'
        if not glob.glob(d + '/*.conllu'):
            os.makedirs(d, exist_ok=True)
            for branch in ('master', 'main'):
                subprocess.run(f'curl -sL -m 200 https://codeload.github.com/UniversalDependencies/UD_{b}/tar.gz/refs/heads/{branch} | tar xz -C {d} --strip-components=1', shell=True, stderr=subprocess.DEVNULL)
                if glob.glob(d + '/*.conllu'):
                    break
        s = []
        for f in sorted(glob.glob(d + '/*.conllu')):
            for l in open(f):
                if l.startswith('# sent_id'):
                    sid = re.sub(r'[\d.]+$', '', l.split('=', 1)[1].strip())
                elif l.startswith('# text ='):
                    x = l.split('=', 1)[1].strip()
                    x = re.sub(r'\s+([,.;:!?)»])', r'\1', x)
                    if lang in ('it', 'fr'):
                        x = re.sub(r"(\w')\s+", r'\1', x)
                    s.append((sid, re.sub(r'([(«])\s+', r'\1', x)))
        i, n = 0, 0
        size = (lambda x: len(x) * .6) if lang == 'ja' else (lambda x: len(x.split()))
        while i < len(s) and n < 1200:
            want, w, t, pre = rnd.randint(90, 420), 0, [], s[i][0]
            while i < len(s) and w < want and (s[i][0] == pre or lang not in ('it',)):
                t.append(s[i][1])
                w += size(s[i][1])
                i += 1
            if w >= 80:
                f_out.write(json.dumps(dict(text=('' if lang == 'ja' else ' ').join(t), lang=lang, domain='ud-' + b, gen='human', group=i, words=int(w)), ensure_ascii=False) + '\n')
                n += 1
        count[b] = n
for i, x in enumerate(open(os.path.dirname(os.path.abspath(__file__)) + '/own/italiano-claude.txt').read().split('\n## ')[1:]):
    t = x.split('\n', 1)[1].strip()
    f_out.write(json.dumps(dict(text=t, lang='it', domain='it-claude', gen='claude', group=i, words=len(t.split())), ensure_ascii=False) + '\n')
print(count)
