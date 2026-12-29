// NX COUNT and calendars: dates in from a calendar, contacts, a table, an address and a code; a calendar file out, read by another
// program (python icalendar and recurring_ical_events) that has to find the same days and hours.
import { launch, setTheme, watch, BASE, rpc, soon } from './lib.mjs';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
const OUT = 'cvout/dates'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let ok = 0, bad = 0; const check = (n, c, x = '') => { if (c) { ok += 1; console.log('  ok', n); } else { bad += 1; console.log('  FAILED', n, typeof x === 'string' ? x : JSON.stringify(x)); } };
const empty = async () => { for (const c of (await rpc('count_list')).counts) await rpc('count_delete', { id: c.id }); };
const day = (plus) => { const d = new Date(); d.setDate(d.getDate() + plus); return d.toLocaleDateString('sv-SE'); }, flat = (d) => d.replace(/-/g, '');
const list = async () => (await rpc('count_list')).counts;
await setTheme('nexus', 'dark'); await empty(); await rpc('count_prefs', {});
const ics = (events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\r\nX-WR-CALNAME:Classe 1E\r\n${events.map((e, i) => `BEGIN:VEVENT\r\nUID:e${i}\r\n${e.join('\r\n')}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
fs.writeFileSync(`${OUT}/classe.ics`, ics([
  [`DTSTART;VALUE=DATE:${flat(day(40))}`, `DTEND;VALUE=DATE:${flat(day(45))}`, 'SUMMARY:Gita a Praga', 'LOCATION:Praga\\, Cechia', 'DESCRIPTION:<b>Portare</b> il passaporto'],
  [`DTSTART;TZID=Europe/Rome:${flat(day(12))}T101500`, 'SUMMARY:Verifica di storia', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT45M', 'END:VALARM'],
  [`DTSTART:${flat(day(-30))}T080000Z`, 'RRULE:FREQ=WEEKLY;INTERVAL=2', 'SUMMARY:Rientro'],
  [`DTSTART:${flat(day(-200))}T080000Z`, 'SUMMARY:Passata da un pezzo'],
  [`DTSTART;VALUE=DATE:${flat(day(9))}`, 'SUMMARY:Compleanno di Kenji', 'RRULE:FREQ=YEARLY'],
  [`DTSTART;VALUE=DATE:${flat(day(9))}`, 'SUMMARY:Annullata', 'STATUS:CANCELLED'],
]));
fs.writeFileSync(`${OUT}/rubrica.vcf`, 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Anna Conti\r\nBDAY:1990-05-12\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Pell=C3=A8;Ren=C3=A9;;;\r\nBDAY:19881203\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Senza compleanno\r\nEND:VCARD\r\n');
execFileSync('python3', ['-c', `import openpyxl, datetime, sys
w=openpyxl.Workbook(); s=w.active; s.append(['Materia','Data','Ora','Aula'])
s.append(['Verifica di diritto', datetime.date.fromisoformat(sys.argv[2]), '10:15', 'B12']); s.append(['Interrogazione di inglese', datetime.date.fromisoformat(sys.argv[3]), None, None])
w.save(sys.argv[1])`, `${OUT}/verifiche.xlsx`, day(20), day(26)]);
fs.writeFileSync(`${OUT}/una.ics`, ics([[`DTSTART:${flat(day(33))}T203000`, 'SUMMARY:Concerto', 'LOCATION:Forum']]));
fs.writeFileSync(`${OUT}/nota.txt`, 'niente date qui'); fs.writeFileSync(`${OUT}/rotto.ics`, 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:senza data\r\nEND:VEVENT\r\nEND:VCALENDAR');
fs.writeFileSync(`${OUT}/lungo.ics`, ics(Array.from({ length: 1200 }, (_, i) => [`DTSTART:${flat(day(1 + (i % 300)))}T0${i % 9}0000`, `SUMMARY:Riunione ${i}`])));
const site = http.createServer((q, r) => { if (q.url === '/privata.ics') { r.writeHead(403); r.end(); } else if (q.url === '/via.ics') { r.writeHead(302, { location: '/classe.ics' }); r.end(); } else if (q.url === '/dentro.ics') { r.writeHead(302, { location: 'http://127.0.0.1:9/x.ics' }); r.end(); } else { r.writeHead(200, { 'content-type': 'text/calendar' }); r.end(fs.readFileSync(`${OUT}/classe.ics`)); } }).listen(4197);
const b = await launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }), p = await ctx.newPage(), log = []; watch(p, log); const T = (id) => p.getByTestId(id).first();
const openIn = async () => { await T('count-dates-menu').click(); await p.getByRole('menuitem', { name: 'Take dates in' }).click(); await T('count-dates-file').waitFor({ state: 'attached' }); };
const take = async (f) => { await openIn(); await T('count-dates-file').setInputFiles(`${OUT}/${f}`); };
const shut = async () => { await p.keyboard.press('Escape'); await T('count-dates').waitFor({ state: 'detached', timeout: 5000 }); };
await p.goto(`${BASE}/#count`); await T('count-empty').waitFor();

console.log('a calendar');
await T('count-empty-dates').click(); await T('count-dates-file').setInputFiles(`${OUT}/classe.ics`); await T('count-dates-list').waitFor(); let t = ''; /* rows are only drawn once they are in sight */ await soon(async () => { t = await T('count-dates').innerText(); return /Only the next one/.test(t) && /Verifica di storia[\s\S]*10:15/.test(t); });
check('its name, what is to come and what is over', /Classe 1E/.test(t) && /To come 4/.test(t) && /Over 1/.test(t) && !/Annullata/.test(t), t);
check('in words', /Verifica di storia[\s\S]*10:15/.test(t) && /Praga, Cechia/.test(t) && /Compleanno di Kenji[\s\S]*every year/.test(t) && /Rientro[\s\S]*Only the next one/.test(t), t); await p.screenshot({ path: `${OUT}/calendario.png` });
check('all of them are ticked, few as they are', /4 chosen/.test(t) && /Count down to 4 dates/.test(t));
await T('count-dates-word').fill('kenji'); check('found by name', await p.locator('[data-testid=count-dates-list] input').count() === 1); await T('count-dates-word').fill('');
await p.locator('[data-testid=count-dates-list] li', { hasText: 'Rientro' }).locator('input').uncheck(); await T('count-dates-add').click(); await T('count-dates-done').waitFor(); let l = await list();
check('three are counted, each of its own kind', l.length === 3 && l.find((c) => c.title === 'Verifica di storia')?.category === 'school' && l.find((c) => /Kenji/.test(c.title))?.category === 'birthday' && l.find((c) => /Praga/.test(c.title))?.stops[0]?.title === 'Last day', l.map((c) => [c.title, c.category]));
check('with the reminder of the calendar', JSON.stringify(l.find((c) => c.title === 'Verifica di storia').reminders) === '[45]', l.find((c) => c.title === 'Verifica di storia').reminders);
await T('count-dates-undo').click(); check('taken back with one click', await soon(async () => (await list()).length === 0)); await shut();
await take('classe.ics'); await T('count-dates-add').click(); await T('count-dates-done').waitFor(); await p.getByRole('button', { name: 'Done' }).click(); await T('count-dates').waitFor({ state: 'detached' });
await take('classe.ics'); await T('count-dates-list').waitFor(); /* here too: rows are only drawn once they are in sight */ const same = () => (t.match(/Already here/g) ?? []).length === 4 && /None chosen/.test(t); await soon(async () => { t = await T('count-dates').innerText(); return same(); }); check('the same file again: they are already here', same(), t); await shut();

console.log('contacts, a table, one single date');
await take('rubrica.vcf'); await T('count-dates-list').waitFor(); await T('count-dates-add').click(); await T('count-dates-done').waitFor(); l = await list(); let c = l.find((x) => x.title === 'Anna Conti'); check('birthdays with the age', c?.born === '1990-05-12' && c.turns === Number(c.target_date.slice(0, 4)) - 1990 && l.some((x) => x.title === 'René Pellè'), l.map((x) => x.title)); await p.getByRole('button', { name: 'Done' }).click(); await T('count-dates').waitFor({ state: 'detached' });
await take('verifiche.xlsx'); await T('count-dates-list').waitFor(); await T('count-dates-add').click(); await T('count-dates-done').waitFor(); c = (await list()).find((x) => x.title === 'Verifica di diritto'); check('a table of Excel, with hour and room', c?.date === day(20) && c.time === '10:15' && c.place === 'B12', c); await p.getByRole('button', { name: 'Done' }).click(); await T('count-dates').waitFor({ state: 'detached' });
await take('una.ics'); await T('count-editor').waitFor(); check('one single date goes into the form', await T('count-title').inputValue() === 'Concerto' && await T('count-date').inputValue() === day(33) && await T('count-time').inputValue() === '20:30'); await T('count-save').click(); await T('count-editor').waitFor({ state: 'detached' });
await take('nota.txt').catch(() => undefined); await p.locator('.nc-in [role=alert]').waitFor(); check('a file without dates says so', /not a calendar/.test(await p.locator('.nc-in [role=alert]').innerText()), await p.locator('.nc-in').innerText());
await T('count-dates-file').setInputFiles(`${OUT}/rotto.ics`); await p.waitForTimeout(700); check('a calendar with nothing in it, too', /no dates in this calendar/.test(await p.locator('.nc-in [role=alert]').innerText())); await shut();
await take('lungo.ics'); await T('count-dates-list').waitFor(); t = await T('count-dates').innerText(); check('a calendar full of meetings: nothing is ticked beforehand', /1,200 are still to come|1,200 dates are still to come/.test(t) && /None chosen/.test(t) && await T('count-dates-add').isDisabled(), t.slice(0, 300)); check('and the list stays light', await p.locator('[data-testid=count-dates-list] input').count() === 300);
await T('count-dates-all').check(); await T('count-dates-add').click(); await p.waitForTimeout(600); check('more than fit are refused with the number', await T('count-dates-list').isVisible() && (await list()).length < 20, (await list()).length); await shut();

console.log('an address');
await T('count-search').fill('webcal://127.0.0.1:4197/classe.ics'); await T('count-feed').waitFor(); await p.getByRole('button', { name: 'Read its dates' }).click();
if (process.env.NEXUS_WEB_TEST !== 'off') { const r = await rpc('count_dates', { url: 'http://127.0.0.1:4197/via.ics' }).catch((e) => e); check('an address that leads on to another', r.found?.length === 5, String(r)); }
for (const [u, w] of [['http://127.0.0.1:4197/dentro.ics', /private network/], ['http://192.168.1.1/x.ics', /private network/], ['file:///etc/passwd', /http/], ['http://127.0.0.1:4197/privata.ics', /does not give this file/]]) { const r = await rpc('count_dates', { url: u }).then(() => 'read', (e) => e.message); check(`${u.slice(0, 34)}: ${r.slice(0, 60)}`, w.test(r), r); }
await p.waitForTimeout(900); await shut().catch(() => undefined);

console.log('out');
await rpc('count_save', { id: null, plan: { title: 'Lezione, con Tokyo', category: 'school', date: day(-20), time: '09:00', zone: 'Asia/Tokyo', repeat: 'weekly', ends: day(70), reminders: [0, 90], note: 'Riga uno\nriga due; con, segni' } });
await rpc('count_save', { id: null, plan: { title: 'Fine del mese', category: 'personal', date: '2026-08-31', repeat: 'monthly', reminders: [0] } });
await p.reload(); await T('count-dates-menu').click(); await p.getByRole('menuitem', { name: 'All into a calendar file' }).click(); await T('count-calendar').waitFor(); t = await T('count-calendar').innerText(); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/fuori.png` });
l = (await list()).filter((x) => x.until_ms > Date.now()); check('the file is there, with the number of dates', new RegExp(`${l.length} dates with their reminders`).test(t) && /To a phone nearby/.test(t), t);
const dir = `${(await rpc('settings_get')).download_dir}/Calendars`, newest = () => fs.readdirSync(dir).filter((x) => x.endsWith('.ics')).map((x) => `${dir}/${x}`).sort((a, z) => fs.statSync(z).mtimeMs - fs.statSync(a).mtimeMs)[0];
/** Every coming in the next 400 days as another program finds it: { uid: [milliseconds or day, …] }. */
const other = (f) => JSON.parse(execFileSync('python3', ['-c', `import sys, json, datetime as d, zoneinfo
import icalendar, recurring_ical_events
c=icalendar.Calendar.from_ical(open(sys.argv[1],'rb').read()); here=zoneinfo.ZoneInfo(sys.argv[2]); now=d.datetime.now(here); out={}
for e in recurring_ical_events.of(c).between(now-d.timedelta(days=1), now+d.timedelta(days=400)):
    s=e['DTSTART'].dt
    if isinstance(s,d.datetime): v=int((s if s.tzinfo else s.replace(tzinfo=here)).timestamp()*1000)
    else: v=s.isoformat()
    out.setdefault(str(e['UID']),[]).append(v)
al={str(e['UID']):[str(a['TRIGGER'].to_ical().decode()) for a in e.walk('VALARM')] for e in c.walk('VEVENT')}
notes={str(e['UID']):str(e.get('DESCRIPTION','')) for e in c.walk('VEVENT')}
print(json.dumps({'days':{k:sorted(v) for k,v in out.items()},'bells':al,'notes':notes,'errors':[str(x) for e in c.walk() for x in getattr(e,'errors',[])]}))`, f, Intl.DateTimeFormat().resolvedOptions().timeZone]).toString());
const o = other(newest()), of = (x) => o.days[`${x.id}@nx-count.nexus`] ?? [], next = (x) => (x.time ? of(x).find((v) => v >= Date.now()) : of(x).find((v) => v >= day(0)));
check('another program reads it without a complaint', o.errors.length === 0 && Object.keys(o.days).length >= l.length, o.errors);
const off = l.filter((x) => x.until_ms - Date.now() < 390 * 864e5 && next(x) !== (x.time ? x.target_ms : x.target_date)); check(`the next time is the same for all ${l.length}`, off.length === 0, off.map((x) => [x.title, x.target_date, x.time, next(x)]));
c = l.find((x) => /Tokyo/.test(x.title)); check('a lesson at nine in Tokyo until its last day', of(c).length >= 10 && of(c).every((v) => new Date(v).toISOString().slice(11, 16) === '00:00') && Math.max(...of(c)) <= Date.parse(`${c.ends}T23:59:59Z`), of(c).length);
c = l.find((x) => x.title === 'Fine del mese'); check('the 31st is the last day of each month', of(c).length >= 12 && of(c).every((d) => new Date(`${d}T12:00Z`).getUTCMonth() !== new Date(Date.parse(`${d}T12:00Z`) + 864e5).getUTCMonth()), of(c));
c = l.find((x) => /Tokyo/.test(x.title)); check('reminders and notes as they were', o.bells[`${c.id}@nx-count.nexus`].join() === 'P0D,-PT1H30M' && o.notes[`${c.id}@nx-count.nexus`] === 'Riga uno\nriga due; con, segni', [o.bells[`${c.id}@nx-count.nexus`], o.notes[`${c.id}@nx-count.nexus`]]);
await p.keyboard.press('Escape'); await T('count-calendar').waitFor({ state: 'detached' });
c = l.find((x) => x.title === 'Concerto'); await p.locator('[data-testid=count-card]', { hasText: 'Concerto' }).getByTestId('count-more').click(); await p.getByRole('menuitem', { name: 'Put it in a calendar' }).click(); await T('count-calendar').waitFor(); check('one alone, under its own name', /Concerto.*\.ics$/.test(newest()) && Object.keys(other(newest()).days).length === 1, newest()); await p.keyboard.press('Escape'); await T('count-calendar').waitFor({ state: 'detached' });

console.log('until a day');
await T('count-add').click(); await T('count-title').fill('Allenamento'); await T('count-date').fill(day(-14)); await T('count-repeat').selectOption('weekly'); await T('count-ends').fill(day(1)); await T('count-save').click(); await T('count-editor').waitFor({ state: 'detached' }); c = (await list()).find((x) => x.title === 'Allenamento'); check('it stops coming back', c.ends === day(1) && c.target_date === day(0), c);
c = await rpc('count_save', { id: c.id, plan: { ...c, ends: day(-3) } }); check('and once over it is past', c.target_date === day(-7) && c.until_ms < Date.now(), c.target_date);
check('a day before the first is refused', await rpc('count_save', { id: null, plan: { title: 'X', category: 'personal', date: day(5), repeat: 'daily', ends: day(1) } }).then(() => false, (e) => /stops coming back before/.test(e.message)));

console.log('from a code');
await p.goto(`${BASE}/#qr`); await T('qr-type-event').click(); await T('qr-event-title').fill('Saggio di danza'); await T('qr-event-start').fill(`${day(50)}T21:00`); await T('qr-event-place').fill('Teatro Alighieri'); await p.waitForFunction(() => !document.querySelector('.qr-result[data-old]') && /it works/i.test(document.querySelector('[data-testid="qr-validation-notes"]')?.textContent ?? '')); const [d] = await Promise.all([p.waitForEvent('download'), T('qr-export-png-btn').click()]); await d.saveAs(`${OUT}/codice.png`);
await T('qr-tab-scan').click(); await T('qr-scan-file-input').setInputFiles(`${OUT}/codice.png`); await T('qr-to-count').click(); await T('count-editor').waitFor(); check('a code with a date fills the form', await T('count-title').inputValue() === 'Saggio di danza' && await T('count-date').inputValue() === day(50) && await T('count-time').inputValue() === '21:00');
await empty(); console.log(log.filter((x) => !/GL Driver|GPU stall|accounts.google|403/.test(x)).slice(0, 8).join('\n')); console.log(`${ok} ok, ${bad} failed`); await b.close(); site.close(); process.exit(bad ? 1 : 0);
