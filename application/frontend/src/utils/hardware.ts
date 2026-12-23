import { LANG } from './lang';
/** Names the way people say them: "Intel(R) Core(TM) i7-12700K CPU @ 3.60GHz" is an Intel Core i7-12700K. */
export function tidyModel(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/\((R|TM|C)\)|[®™©]/gi, '')
    .replace(/\s*(CPU\s*)?@\s*[\d.]+\s*GHz/i, '')
    .replace(/^\d+th Gen\s+/i, '')
    .replace(/\s+with Radeon.*$/i, '')
    .replace(/\s+((\d+|\w+)-Core\s+)?Processor\b/i, '')
    .replace(/\s+CPU\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "ASUSTeK COMPUTER INC." signs its boards that way; everybody says ASUS. */
export function tidyMaker(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  const known: [RegExp, string][] = [
    [/^asustek/i, 'ASUS'],
    [/^micro-star/i, 'MSI'],
    [/^gigabyte/i, 'Gigabyte'],
    [/^(hewlett|hp\b)/i, 'HP'],
    [/^lenovo/i, 'Lenovo'],
    [/^acer/i, 'Acer'],
  ];
  return known.find(([r]) => r.test(s))?.[1] ?? s.replace(/[,\s]+(computer\s+)?(inc|co|corp|corporation|ltd|llc|gmbh|limited)\b\.?/gi, '').replace(/[,.\s]+$/, '');
}

/** What people call a card: "NVIDIA GeForce RTX 5050 Laptop GPU" is an RTX 5050. */
export function shortCard(raw: string | null | undefined): string {
  return tidyModel(raw)
    .replace(/^(NVIDIA|AMD|Intel)\s+/i, '')
    .replace(/^(GeForce|Radeon(?=\s+(RX|Pro)))\s+/i, '')
    .replace(/\s+(Laptop|Mobile)?\s*GPU\b/i, '')
    .trim();
}

const PROGRAMS: Record<string, string> = {
  svchost: 'Windows services',
  system: 'Windows',
  dwm: 'Windows desktop',
  explorer: 'File Explorer',
  msmpeng: 'Microsoft Defender',
  searchindexer: 'Windows Search',
  searchhost: 'Windows Search',
  'memory compression': 'Compressed memory',
  memcompression: 'Compressed memory',
  msedgewebview2: 'Windows that show web pages',
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  firefox: 'Firefox',
  code: 'Visual Studio Code',
  discord: 'Discord',
  steamwebhelper: 'Steam',
  steam: 'Steam',
  spotify: 'Spotify',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  nexus: 'NEXUS',
  'nexus-host': 'NEXUS',
  'nexus-desktop': 'NEXUS',
  yourphone: 'Phone Link',
  phoneexperiencehost: 'Phone Link',
  onedrive: 'OneDrive',
};

export const programName = (name: string): string => PROGRAMS[name.toLowerCase()] ?? name;

export const gigahertz = (mhz: number): string => `${(mhz / 1000).toFixed(2)} GHz`;

/** "08/10/2023" and "8-14-2024" are how firmware and drivers write a day. */
export function partDate(raw: string | null | undefined): string | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec((raw ?? '').trim());
  const d = m ? new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2])) : raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' }) : null;
}

/** How long something has been going on, in the two largest parts. */
export function longFor(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} ${d === 1 ? 'day' : 'days'}${h ? ` ${h} h` : ''}`;
  if (h > 0) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${Math.max(1, m)} min`;
}
