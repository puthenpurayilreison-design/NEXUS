/** What a scanned code says, in lines a person can read. */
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

export function readCode(payload: string, kind: string): Reading {
  const p = payload.trim();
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
    default:
      return { text: p };
  }
}
