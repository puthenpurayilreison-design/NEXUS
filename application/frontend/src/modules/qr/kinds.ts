/** What a code can hold, the answers of its form, and how they are told to the engine (nexus-core/src/qr.rs). */
import { Barcode, CalendarDays, Contact, Landmark, Link2, Mail, MapPin, MessageSquareText, Phone, QrCode, Type, Wifi, type LucideIcon } from 'lucide-react';
import type { QrGenerateRequest } from '../../types/nexus';

export type Kind = QrGenerateRequest['qr_type'];
export type Shape = QrGenerateRequest['style'];
export interface Look { id: string; label: string; shape: Shape; fg: string; to: string | null; bg: string }

export const KINDS: { id: Kind; label: string; icon: LucideIcon; hint: string }[] = [
  { id: 'url', label: 'Link', icon: Link2, hint: 'Write a link to see its code.' },
  { id: 'text', label: 'Text', icon: Type, hint: 'Write something to see its code.' },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi, hint: 'Write the name and the password of the network.' },
  { id: 'contact', label: 'Contact', icon: Contact, hint: 'Write at least a name.' },
  { id: 'event', label: 'Event', icon: CalendarDays, hint: 'Write what happens and when: the phone puts it in its calendar.' },
  { id: 'sms', label: 'Message', icon: MessageSquareText, hint: 'Write the number: the message opens with its words ready.' },
  { id: 'email', label: 'Mail', icon: Mail, hint: 'Write an address to see its code.' },
  { id: 'phone', label: 'Phone', icon: Phone, hint: 'Write a number to see its code.' },
  { id: 'geo', label: 'Place', icon: MapPin, hint: 'Write both coordinates, or paste a link of a map.' },
  { id: 'pay', label: 'Transfer', icon: Landmark, hint: 'Write the name and the IBAN: the app of the bank fills in the form.' },
  { id: 'barcode', label: 'Bar code', icon: Barcode, hint: 'Write the number: NEXUS counts its last digit.' },
];
/** WhatsApp and a text message are one line in the list, and two kinds of code. */
export const tileOf = (k: string): string => (k === 'whatsapp' ? 'sms' : k);
export const iconOf = (k: string): LucideIcon => KINDS.find((x) => x.id === tileOf(k))?.icon ?? QrCode;

export const LOOKS: Look[] = [
  { id: 'classic', label: 'Classic', shape: 'square', fg: '#000000', to: null, bg: '#FFFFFF' },
  { id: 'modern', label: 'Soft', shape: 'rounded', fg: '#0F172A', to: null, bg: '#FFFFFF' },
  { id: 'branded', label: 'Dots', shape: 'dots', fg: '#1D4ED8', to: null, bg: '#FFFFFF' },
  { id: 'gradient', label: 'Two colours', shape: 'rounded', fg: '#1D4ED8', to: '#7C3AED', bg: '#FFFFFF' },
];
export const BARS: { id: string; label: string; hint: string; like: string }[] = [
  { id: 'code128', label: 'Code 128', hint: 'Letters and numbers, for your own things: shelves, boxes, tools.', like: 'A-01-03' },
  { id: 'ean13', label: 'EAN-13', hint: 'An article of a shop: 12 digits, the 13th is counted.', like: '800123456789' },
  { id: 'ean8', label: 'EAN-8', hint: 'A small article: 7 digits, the 8th is counted.', like: '7351353' },
  { id: 'itf14', label: 'ITF-14', hint: 'A carton: 13 digits, the 14th is counted.', like: '1540014128876' },
  { id: 'gs1', label: 'GS1-128', hint: 'A pallet: the 17 digits of its SSCC, or parts like (01) article, (10) batch, (17) expiry.', like: '34012345000000001' },
];

export const EMPTY = {
  url: 'https://example.com', text: '', ssid: '', password: '', security: 'WPA', hidden: false, to: '', subject: '', body: '',
  name: '', org: '', tel: '', mail: '', site: '', phone: '', lat: '', lng: '',
  evTitle: '', evStart: '', evEnd: '', evDay: false, evPlace: '', evNote: '',
  msgTo: '', msgText: '', payName: '', payIban: '', payBic: '', payAmount: '', payReason: '',
  barKind: 'code128', barValue: '', barWords: true,
};
export type Fields = typeof EMPTY;

/** "44,41" is how half of Europe writes it, and 0 is a place, too. */
export const degrees = (t: string): number | undefined => {
  const n = Number(t.trim().replace(',', '.'));
  return t.trim() && Number.isFinite(n) ? n : undefined;
};
/** "44.4184, 12.2035", or the address of a map that holds them. */
export function coordinates(text: string): { lat: string; lng: string } | null {
  const t = text.trim();
  if (!/^https?:|^geo:|[,\s]\s*-?\d/.test(t)) return null;
  const m = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(t) ?? /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(t) ?? /[?&#](?:q|ll|query|center|destination|mlat)=(-?\d+\.\d+)(?:,|%2C|&mlon=)(-?\d+\.\d+)/i.exec(t) ?? /#map=\d+\/(-?\d+\.\d+)\/(-?\d+\.\d+)/.exec(t) ?? /^(?:geo:)?(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)$/.exec(t);
  return m && Math.abs(Number(m[1])) <= 90 && Math.abs(Number(m[2])) <= 180 ? { lat: m[1], lng: m[2] } : null;
}
export const filled = (k: Kind, f: Fields): boolean =>
  ({
    url: f.url.trim() !== '',
    text: f.text.trim() !== '',
    wifi: f.ssid.trim() !== '' && (f.security === 'nopass' || f.password !== ''),
    contact: f.name.trim() !== '',
    email: f.to.includes('@'),
    phone: /\d/.test(f.phone),
    geo: degrees(f.lat) !== undefined && degrees(f.lng) !== undefined,
    event: f.evTitle.trim() !== '' && f.evStart !== '',
    sms: /\d{3}/.test(f.msgTo.replace(/\D/g, '')),
    whatsapp: /\d{5}/.test(f.msgTo.replace(/\D/g, '')),
    pay: f.payName.trim() !== '' && f.payIban.replace(/\s/g, '').length > 8,
    barcode: f.barValue.trim() !== '',
  })[k];

/** The content, in the words of the engine. */
export const holds = (kind: Kind, f: Fields): Record<string, unknown> => ({
  qr_type: kind,
  url: f.url,
  text: f.text,
  wifi_ssid: f.ssid,
  wifi_password: f.password,
  wifi_encryption: f.security,
  wifi_hidden: f.hidden,
  email_to: f.to,
  email_subject: f.subject,
  email_body: f.body,
  contact_name: f.name,
  contact_org: f.org,
  contact_phone: f.tel,
  contact_email: f.mail,
  contact_url: f.site,
  phone: f.phone,
  geo_lat: degrees(f.lat),
  geo_lng: degrees(f.lng),
  event: { title: f.evTitle, start: f.evStart, end: f.evEnd, all_day: f.evDay, place: f.evPlace, note: f.evNote },
  message: { to: f.msgTo, text: f.msgText },
  pay: { name: f.payName, iban: f.payIban, bic: f.payBic, amount: f.payAmount, reason: f.payReason },
  bars: { kind: f.barKind, value: f.barValue, words: f.barWords },
});
export const looks = (look: Look, logo: string | null, logoSize: number, clear: boolean): Record<string, unknown> => ({
  fg_color: look.fg,
  bg_color: look.bg,
  fg_gradient_to: look.to,
  style: look.shape,
  logo_data_url: logo,
  logo_scale_pct: logo ? logoSize : null,
  logo_padding_units: logo ? 1 : null,
  quiet_zone: 4,
  transparent_bg: clear,
});
