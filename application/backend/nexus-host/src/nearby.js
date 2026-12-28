'use strict';
// The page a phone opens: nearby.html. Everything it asks goes to the computer that showed the code.
const $ = (id) => document.getElementById(id), it = navigator.language.toLowerCase().startsWith('it'), t = (en, ita) => (it ? ita : en);
const HOME = location.pathname.replace(/\/$/, ''), IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
document.documentElement.lang = it ? 'it' : 'en';
for (const [id, en, ita] of [['title', 'Your computer', 'Il tuo computer'], ['sub', 'On the same Wi-Fi. Nothing goes over the internet.', 'Sullo stesso Wi-Fi. Niente passa da internet.'], ['takeTitle', 'For you', 'Per te'], ['giveTitle', 'To the computer', 'Al computer'], ['pickLabel', 'Choose photos or files', 'Scegli foto o file'], ['sayGo', 'Send the text', 'Manda il testo'], ['copy', 'Copy', 'Copia'], ['lookClose', 'Close', 'Chiudi'], ['lookSave', 'Save', 'Salva'], ['goneTitle', 'Closed', 'Chiuso'], ['goneText', 'On the computer, open Transfers, Nearby, and scan the new code.', 'Sul computer apri Transfers, Nearby, e inquadra il nuovo codice.']]) $(id).textContent = t(en, ita);
$('words').placeholder = t('A text or a link', 'Un testo o un link'); $('words').setAttribute('aria-label', $('words').placeholder);
const num = (n, d) => n.toLocaleString(navigator.language, { maximumFractionDigits: d }), size = (n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${num(n / 1e3, 0)} KB` : n < 1e9 ? `${num(n / 1e6, 1)} MB` : `${num(n / 1e9, 2)} GB`);
const el = (tag, text, name) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (name) e.className = name; return e; };
const PICTURE = /\.(jpe?g|png|gif|webp|avif|heic|bmp)$/i, FILM = /\.(mp4|m4v|mov|webm)$/i, SOUND = /\.(mp3|m4a|aac|wav|ogg|flac)$/i;
let shown = '', packing = false, over = false;

function look(f) {
  const box = $('lookIn'), src = `${HOME}/f/${f.id}`, e = el(PICTURE.test(f.name) ? 'img' : 'video');
  e.src = src;
  if (e.tagName === 'IMG') e.alt = f.name; else { e.controls = true; e.playsInline = true; e.autoplay = true; }
  box.replaceChildren(e);
  $('lookNote').textContent = IOS && e.tagName === 'IMG' ? t('Hold the picture, then “Save to Photos”.', 'Tieni premuta la foto, poi “Salva in Foto”.') : f.name;
  $('lookSave').href = `${src}?save`;
  $('look').hidden = false;
  $('lookClose').focus();
}
$('lookClose').onclick = () => { $('lookIn').replaceChildren(); $('look').hidden = true; };
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('look').hidden) $('lookClose').click(); });

function draw(d) {
  const now = JSON.stringify([d.files, d.text]);
  if (now !== shown) {
    shown = now;
    $('take').hidden = !d.files.length && !d.text;
    $('files').replaceChildren(...d.files.map((f) => {
      const li = el('li'), words = el('div'), save = el('a', t('Save', 'Salva'), 'btn'), open = PICTURE.test(f.name) || FILM.test(f.name) || SOUND.test(f.name);
      if (/\.(jpe?g|png|gif|webp|avif)$/i.test(f.name) && f.size < 12e6) { const i = el('img'); i.src = `${HOME}/f/${f.id}`; i.alt = ''; i.loading = 'lazy'; li.append(i); }
      words.append(el('b', f.name), el('small', size(f.size)));
      if (open) { words.onclick = () => look(f); words.style.cursor = 'pointer'; }
      save.href = `${HOME}/f/${f.id}?save`;
      li.append(words, save);
      return li;
    }));
    $('textBox').hidden = !d.text;
    const link = /^https?:\/\/\S+$/.test(d.text) ? el('a', d.text) : null;
    if (link) { link.href = d.text; link.rel = 'noreferrer'; link.target = '_blank'; }
    $('text').replaceChildren(link ?? d.text);
  }
  const all = $('all'), p = d.pack;
  all.hidden = d.files.length < 2;
  all.disabled = Boolean(p && p.share !== undefined);
  all.textContent = p && p.share !== undefined ? `${t('Packing', 'Preparo')} ${Math.round(p.share * 100)}%` : p && p.error ? p.error : t('Save all in one ZIP', 'Salva tutto in uno ZIP');
  if (packing && p && (p.ready || p.error)) { packing = false; if (p.ready) location.assign(`${HOME}/all.zip`); }
}
$('all').onclick = async () => { packing = true; try { await fetch(`${HOME}/pack`, { method: 'POST' }); } catch { packing = false; } void ask(); };
$('copy').onclick = async () => {
  const text = $('text').textContent;
  let ok = false;
  // An address without https may not write to the clipboard by itself: then what is marked is copied, as with a key.
  try { await navigator.clipboard.writeText(text); ok = true; } catch { const r = document.createRange(); r.selectNodeContents($('text')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ok = document.execCommand('copy'); if (ok) s.removeAllRanges(); }
  $('copy').textContent = ok ? t('Copied', 'Copiato') : t('Hold the text to copy it', 'Tieni premuto il testo per copiarlo');
  setTimeout(() => { $('copy').textContent = t('Copy', 'Copia'); }, 1600);
};

function end() { over = true; $('main').hidden = true; $('look').hidden = true; $('gone').hidden = false; }
let timer = 0;
async function ask() {
  clearTimeout(timer);
  if (over) return;
  try {
    const r = await fetch(`${HOME}/list`, { cache: 'no-store' });
    if (r.status === 404 || r.status === 503) return end();
    if (r.ok) draw(await r.json());
  } catch { /* the Wi-Fi blinked: it is asked again */ }
  timer = setTimeout(ask, packing ? 500 : 2000);
}

/** One after the other: a phone that sends ten films at once finishes none of them sooner. */
const queue = [];
let busy = false;
function send(file) {
  const li = el('li'), words = el('div'), note = el('small', t('Waiting', 'In attesa')), bar = el('div', undefined, 'bar'), fill = el('i');
  bar.append(fill); words.append(el('b', file.name), note, bar); li.append(words); $('sent').prepend(li);
  queue.push({ file, li, note, bar, fill });
  void next();
}
async function next() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  const { file, li, note, bar, fill } = job, wrong = await new Promise((done) => {
    const x = new XMLHttpRequest(), t0 = Date.now();
    x.open('POST', `${HOME}/in?name=${encodeURIComponent(file.name)}`);
    x.upload.onprogress = (e) => { fill.style.transform = `scaleX(${e.loaded / e.total})`; const s = (Date.now() - t0) / 1000; note.textContent = `${size(e.loaded)} ${t('of', 'di')} ${size(file.size)}${s > 1 ? `, ${size(e.loaded / s)}/s` : ''}`; };
    x.onload = () => { if (x.status === 200) return done(''); let m = ''; try { m = JSON.parse(x.response).error; } catch { /* no words */ } done(m || t('It did not arrive.', 'Non è arrivato.')); };
    x.onerror = () => done(t('The connection broke.', 'La connessione è caduta.'));
    x.send(file);
  });
  li.dataset.state = wrong ? 'bad' : 'done';
  note.textContent = wrong || `${size(file.size)}, ${t('it is on the computer', 'è sul computer')}`;
  bar.remove();
  if (wrong) { const b = el('button', t('Again', 'Riprova')); b.onclick = () => { li.remove(); send(file); }; li.append(b); }
  busy = false;
  void next();
}
$('pick').onchange = (e) => { for (const f of e.target.files) send(f); e.target.value = ''; };
$('say').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('words').value.trim(), b = $('sayGo');
  if (!text) return $('words').focus();
  b.disabled = true;
  let ok = false;
  try { ok = (await fetch(`${HOME}/say`, { method: 'POST', body: text })).ok; } catch { /* told below */ }
  b.disabled = false;
  if (ok) $('words').value = '';
  b.textContent = ok ? t('It is on the computer', 'È sul computer') : t('It did not arrive. Again?', 'Non è arrivato. Riprovi?');
  setTimeout(() => { b.textContent = t('Send the text', 'Manda il testo'); }, 2000);
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) void ask(); });
void ask();
