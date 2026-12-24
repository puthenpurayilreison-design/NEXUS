// Stand-ins for a service of throwaway mail (the way Guerrilla Mail answers) and for a site with public numbers (the pages of
// SMSToMe). `POST /send {to, from, subject, html}` brings a mail, `POST /sms {from, text}` a message; `GET /asked` says who asked what.
import http from 'http';
export const PORT = 4191;
export function serve(port = PORT) {
  const mail = new Map(), sms = [{ from: 'TINXXX', text: 'Il tuo codice Tinder è 222506', at: Date.now() - 7 * 60000 }, { from: 'ORDXXX', text: 'Order #71825 shipped on 03/12/2026.', at: Date.now() - 9 * 60000 }], users = new Map(), asked = [];
  let id = 100, down = false;
  const page = (b) => `<!DOCTYPE html><html><body>${b}</body></html>`, ago = (t) => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? '20 seconds ago' : `${m} minutes ago`; };
  const s = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), json = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); }, html = (b) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(page(b)); };
    if (q.method === 'POST') { let b = ''; q.on('data', (d) => (b += d)); return q.on('end', () => { const x = b ? JSON.parse(b) : {}; if (u.pathname === '/send') { id += 1; const l = mail.get(x.to) ?? []; l.unshift({ mail_id: String(id), mail_from: x.from, mail_subject: x.subject, mail_excerpt: x.subject, mail_timestamp: String(Math.floor(Date.now() / 1000)), mail_read: '0', mail_body: x.html }); mail.set(x.to, l); } else if (u.pathname === '/sms') sms.unshift({ from: x.from, text: x.text, at: Date.now() }); else if (u.pathname === '/down') down = Boolean(x.down); json({ ok: true }); }); }
    if (u.pathname === '/asked') return json(asked);
    if (down) { r.writeHead(503); return r.end(); }
    if (u.pathname === '/ajax.php') {
      const f = u.searchParams.get('f'), sid = u.searchParams.get('sid_token') || `s${Math.random().toString(36).slice(2)}`;
      asked.push({ f, who: users.get(sid) ?? u.searchParams.get('email_user'), at: Date.now() });
      if (f === 'set_email_user') users.set(sid, `${u.searchParams.get('email_user')}@posta.example`);
      const who = users.get(sid) ?? 'prova@posta.example';
      if (f === 'get_email_list') return json({ list: (mail.get(who) ?? []).map(({ mail_body: _, ...m }) => m), sid_token: sid });
      if (f === 'fetch_email') { const m = [...mail.values()].flat().find((x) => x.mail_id === u.searchParams.get('email_id')); return json({ ...m, sid_token: sid }); }
      return json({ email_addr: who, sid_token: sid, deleted_ids: [] });
    }
    if (u.pathname === '/api/countries') return json({ data: [{ id: 1, name: 'Sweden', emoji: '', dial_code: '+46', code: 'SE', numbers_count: 12 }] });
    if (u.pathname.startsWith('/country/')) return html('<a href="/sweden/phone/46791460232/sms/18879">+46791460232</a><a href="/sweden/phone/46791460233/sms/18880">+46791460233</a>');
    if (u.pathname.includes('/phone/')) { asked.push({ f: 'sms', at: Date.now() }); return html(`<table><tr><th>From</th><th>Received</th><th>Message</th></tr>${sms.map((m) => `<tr><td>${m.from}</td><td>${ago(m.at)}</td><td>${m.text}</td></tr>`).join('')}</table>`); }
    r.writeHead(404); return r.end();
  });
  s.listen(port, '127.0.0.1');
  return s;
}
if (process.argv[1]?.endsWith('mock_codes.mjs')) serve();
