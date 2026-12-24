/** What a scanned code says, in lines a person can read. */
import { LANG } from '../../utils/lang';

export interface Reading {
  title: string;
  lines: { label: string; value: string; secret?: boolean }[];
}

/** Splits "S:name;P:pass\;word;" at the marks that are not protected. */
function fields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let part = '';
  const push = () => {
    const at = part.indexOf(':');
    if (at > 0) out[part.slice(0, at).toUpperCase()] = part.slice(at + 1).replace(/\\(.)/g, '$1');
    part = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') {
      part += text[i] + (text[i + 1] ?? '');
      i += 1;
    } else if (text[i] === ';') push();
    else part += text[i];
  }
  push();
  return out;
}

const plain = (v: string) => v.replace(/\\n/gi, '\n').replace(/\\(.)/g, '$1');

/** The lines of a date in a calendar file: name → words, folded lines joined again. */
export function dated(ics: string): Record<string, string> {
  const out: Record<string, string> = {}, body = /BEGIN:VEVENT([\s\S]*?)(?:END:VEVENT|$)/i.exec(ics)?.[1] ?? '';
  for (const l of body.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const m = /^([A-Z-]+)((?:;[^:]*)?):(.*)$/i.exec(l.trim());
    if (m && !(m[1].toUpperCase() in out)) out[m[1].toUpperCase()] = plain(m[3]).trim();
  }
  return out;
}
/** "20261224T200000" as a form writes it: "2026-12-24T20:00", or only the day. A time of the whole world becomes the one of this place. */
export function formDate(t: string): string {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d{0,2}(Z?))?$/.exec(t.trim());
  if (!m) return '';
  if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[6]) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const spoken = (t: string) => { const f = formDate(t); if (!f) return t; const d = new Date(f.length === 10 ? `${f}T00:00` : f); return d.toLocaleString(LANG, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', ...(f.length === 10 ? {} : { hour: '2-digit', minute: '2-digit' }) }); };
/** The number of an IBAN in groups of four, as it is printed. */
const grouped = (t: string) => t.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ');
const whats = (p: string) => { try { const u = new URL(p); return { to: `+${(u.hostname === 'wa.me' ? u.pathname.slice(1) : u.searchParams.get('phone') ?? '').replace(/\D/g, '')}`, text: u.searchParams.get('text') ?? '' }; } catch { return { to: '', text: '' }; } };
const sms = (p: string) => { const m = /^sms(?:to)?:([^:?]*)(?:[:?](?:body=)?([\s\S]*))?$/i.exec(p); return { to: m?.[1] ?? '', text: m?.[2] ?? '' }; };

export function readCode(payload: string, kind: string): Reading {
  const p = payload.trim();
  if (kind === 'event') {
    const e = dated(p), lastDay = e.DTEND && /^\d{8}$/.test(e.DTEND) ? new Date(new Date(`${formDate(e.DTEND)}T12:00Z`).getTime() - 864e5).toISOString().slice(0, 10).replace(/-/g, '') : e.DTEND;
    return { title: 'Event', lines: [{ label: 'What', value: e.SUMMARY ?? '' }, { label: 'Begins', value: e.DTSTART ? spoken(e.DTSTART) : '' }, { label: 'Ends', value: lastDay && lastDay !== e.DTSTART ? spoken(lastDay) : '' }, { label: 'Where', value: e.LOCATION ?? '' }, { label: 'Note', value: e.DESCRIPTION ?? '' }].filter((l) => l.value) };
  }
  if (kind === 'sms' || kind === 'whatsapp') {
    const m = kind === 'sms' ? sms(p) : whats(p);
    return { title: kind === 'sms' ? 'Text message' : 'WhatsApp message', lines: [{ label: 'To', value: m.to }, { label: 'Words', value: m.text }].filter((l) => l.value) };
  }
  if (kind === 'pay') {
    const l = p.split(/\r?\n/);
    return { title: 'Bank transfer', lines: [{ label: 'To', value: l[5] ?? '' }, { label: 'IBAN', value: grouped(l[6] ?? '') }, { label: 'Amount', value: /^EUR/.test(l[7] ?? '') ? `${Number(l[7].slice(3)).toLocaleString(LANG, { minimumFractionDigits: 2 })} €` : 'Left open' }, { label: 'Reason', value: l[9] || l[10] || '' }, { label: 'BIC', value: l[4] ?? '' }].filter((x) => x.value) };
  }
  if (kind === 'wifi') {
    const f = fields(p.slice(5));
    return {
      title: 'Wi-Fi network',
      lines: [
        { label: 'Network', value: f.S ?? '' },
        ...(f.P ? [{ label: 'Password', value: f.P, secret: true }] : []),
        { label: 'Security', value: !f.T || f.T.toLowerCase() === 'nopass' ? 'Open' : f.T },
      ],
    };
  }
  if (kind === 'contact') {
    const names: Record<string, string> = { FN: 'Name', ORG: 'Company', TEL: 'Phone', EMAIL: 'Mail', URL: 'Website', ADR: 'Address', TITLE: 'Job' };
    const lines = p
      .split(/\r?\n/)
      .map((l) => /^([A-Z]+)(?:;[^:]*)?:(.*)$/i.exec(l))
      .filter((m): m is RegExpExecArray => Boolean(m && names[m[1].toUpperCase()] && m[2].trim()))
      .map((m) => ({ label: names[m[1].toUpperCase()], value: m[1].toUpperCase() === 'ADR' ? plain(m[2]).split(';').filter(Boolean).join(', ') : plain(m[2]) }));
    return { title: 'Contact', lines };
  }
  if (kind === 'email') {
    try {
      const u = new URL(p);
      return {
        title: 'Mail',
        lines: [
          { label: 'To', value: decodeURIComponent(u.pathname) },
          { label: 'Subject', value: u.searchParams.get('subject') ?? '' },
          { label: 'Text', value: u.searchParams.get('body') ?? '' },
        ].filter((l) => l.value),
      };
    } catch {
      return { title: 'Mail', lines: [{ label: 'To', value: p.slice(7) }] };
    }
  }
  if (kind === 'phone') return { title: 'Phone number', lines: [{ label: 'Number', value: p.slice(4) }] };
  if (kind === 'geo') {
    const [lat, lng] = p.slice(4).split(/[,;?]/);
    return { title: 'Place', lines: [{ label: 'Latitude', value: lat }, { label: 'Longitude', value: lng ?? '' }] };
  }
  return { title: kind === 'url' ? 'Link' : 'Text', lines: [] };
}

/** The short line below a name in the list. Passwords stay out of it. */
export function shortly(payload: string, kind: string, name: string): string {
  const r = readCode(payload, kind);
  if (kind === 'geo') return r.title;
  if (kind === 'barcode') return payload === name ? 'Bar code' : payload;
  if (kind === 'event') return r.lines.filter((l) => ['Begins', 'Where'].includes(l.label)).map((l) => l.value).join(', ') || r.title;
  if (kind === 'pay') return r.lines.filter((l) => ['IBAN', 'Reason'].includes(l.label)).map((l) => l.value).join(', ');
  if (kind === 'url' || kind === 'text') return payload === name ? r.title : payload.replace(/\s+/g, ' ');
  const rest = r.lines.filter((l) => !l.secret && !['Name', 'Network', 'To', 'Number'].includes(l.label)).map((l) => (l.label === 'Security' && l.value !== 'Open' ? `${l.value} with password` : l.value));
  return rest.join(', ') || r.title;
}

/** The answers of the form that make this code again. */
export function fieldsOf(payload: string, kind: string): Record<string, string | boolean> {
  const p = payload.trim();
  const says = (label: string) => readCode(p, kind).lines.find((l) => l.label === label)?.value ?? '';
  switch (kind) {
    case 'url':
      return { url: p };
    case 'wifi': {
      const f = fields(p.slice(5));
      return { ssid: f.S ?? '', password: f.P ?? '', security: !f.T || f.T.toLowerCase() === 'nopass' ? 'nopass' : /wep/i.test(f.T) ? 'WEP' : 'WPA', hidden: /^true$/i.test(f.H ?? '') };
    }
    case 'contact':
      return { name: says('Name'), org: says('Company'), tel: says('Phone'), mail: says('Mail'), site: says('Website') };
    case 'email':
      return { to: says('To'), subject: says('Subject'), body: says('Text') };
    case 'phone':
      return { phone: says('Number') };
    case 'geo':
      return { lat: says('Latitude'), lng: says('Longitude') };
    case 'event': {
      const e = dated(p), day = !(e.DTSTART ?? '').includes('T'), end = formDate(e.DTEND ?? '');
      return { evTitle: e.SUMMARY ?? '', evStart: formDate(e.DTSTART ?? ''), evEnd: day && end ? new Date(new Date(`${end}T12:00Z`).getTime() - 864e5).toISOString().slice(0, 10) : end, evDay: day, evPlace: e.LOCATION ?? '', evNote: e.DESCRIPTION ?? '' };
    }
    case 'sms': case 'whatsapp': {
      const m = kind === 'sms' ? sms(p) : whats(p);
      return { msgTo: m.to, msgText: m.text };
    }
    case 'pay': {
      const l = p.split(/\r?\n/);
      return { payName: l[5] ?? '', payIban: grouped(l[6] ?? ''), payAmount: (l[7] ?? '').slice(3).replace('.', ','), payReason: l[9] || l[10] || '', payBic: l[4] ?? '' };
    }
    case 'barcode': {
      const gs1 = p.startsWith('('), n = /^\d+$/.test(p) ? p.length : 0;
      return { barKind: gs1 ? 'gs1' : n === 13 ? 'ean13' : n === 8 ? 'ean8' : n === 14 ? 'itf14' : 'code128', barValue: p };
    }
    default:
      return { text: p };
  }
}
