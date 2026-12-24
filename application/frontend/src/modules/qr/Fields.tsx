/** The form of each kind of code. */
import React from 'react';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { BARS, coordinates, type Fields, type Kind } from './kinds';

export const Field: React.FC<{
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; testId?: string; area?: boolean; wide?: boolean; disabled?: boolean; note?: string;
}> = ({ label, value, onChange, placeholder, type = 'text', testId, area, wide, disabled, note }) => (
  <label className="pd-field" data-wide={wide}>
    <span>{label}</span>
    {area
      ? <textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} />
      : <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} disabled={disabled} spellCheck={false} autoComplete="off" />}
    {note && <small>{note}</small>}
  </label>
);
const Check: React.FC<{ on: boolean; onChange: (on: boolean) => void; title: string; note?: string; testId?: string }> = ({ on, onChange, title, note, testId }) => (
  <label className="fw-keep qr-check"><input type="checkbox" checked={on} data-testid={testId} onChange={(e) => onChange(e.target.checked)} /><span>{title}{note && <small>{note}</small>}</span></label>
);
/** An hour later, in the clock of the form ("2026-12-24T20:00"). */
const anHour = (t: string): string => { const d = new Date(t); if (Number.isNaN(d.getTime())) return ''; d.setHours(d.getHours() + 1); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export const KindFields: React.FC<{ kind: Kind; f: Fields; put: (part: Partial<Fields>) => void; onKind: (k: Kind) => void }> = ({ kind, f, put, onKind }) => {
  switch (kind) {
    case 'url': return <Field label="Link" value={f.url} onChange={(url) => put({ url })} placeholder="https://example.com" testId="qr-url-input" wide />;
    case 'text': return <Field label="Text" value={f.text} onChange={(text) => put({ text })} placeholder="A message, a code, anything" testId="qr-text-input" area wide />;
    case 'wifi': return <>
      <Field label="Network" value={f.ssid} onChange={(ssid) => put({ ssid })} placeholder="Name of the Wi-Fi" testId="qr-wifi-ssid" />
      <Field label="Password" value={f.password} onChange={(password) => put({ password })} placeholder={f.security === 'nopass' ? 'Not needed' : ''} disabled={f.security === 'nopass'} testId="qr-wifi-password" />
      <div className="pd-field"><span>Security</span>
        <SegmentedGlassBar<string> layoutId="qr-wifi-security" size="sm" fullWidth ariaLabel="Security" value={f.security} onChange={(security) => put({ security })} options={[{ id: 'WPA', label: 'WPA', title: 'WPA, WPA2 and WPA3', testId: 'qr-wifi-sec-wpa' }, { id: 'WEP', label: 'WEP', testId: 'qr-wifi-sec-wep' }, { id: 'nopass', label: 'Open', testId: 'qr-wifi-sec-nopass' }]} />
      </div>
      <Check on={f.hidden} onChange={(hidden) => put({ hidden })} title="Hidden network" note="Its name is not shown in the list of networks" />
    </>;
    case 'contact': return <>
      <Field label="Name" value={f.name} onChange={(name) => put({ name })} placeholder="Anna Conti" testId="qr-contact-name" />
      <Field label="Company" value={f.org} onChange={(org) => put({ org })} />
      <Field label="Phone" value={f.tel} onChange={(tel) => put({ tel })} placeholder="+39 333 1234567" type="tel" />
      <Field label="Mail" value={f.mail} onChange={(mail) => put({ mail })} placeholder="anna@example.com" type="email" />
      <Field label="Website" value={f.site} onChange={(site) => put({ site })} wide />
    </>;
    case 'event': return <>
      <Field label="What" value={f.evTitle} onChange={(evTitle) => put({ evTitle })} placeholder="Dinner at Anna’s" testId="qr-event-title" wide />
      <Field label={f.evDay ? 'First day' : 'Begins'} type={f.evDay ? 'date' : 'datetime-local'} value={f.evDay ? f.evStart.slice(0, 10) : f.evStart} testId="qr-event-start" onChange={(evStart) => put({ evStart, ...(!f.evDay && evStart && (!f.evEnd || f.evEnd < evStart) ? { evEnd: anHour(evStart) } : {}) })} />
      <Field label={f.evDay ? 'Last day' : 'Ends'} type={f.evDay ? 'date' : 'datetime-local'} value={f.evDay ? f.evEnd.slice(0, 10) : f.evEnd} onChange={(evEnd) => put({ evEnd })} testId="qr-event-end" />
      <Field label="Where" value={f.evPlace} onChange={(evPlace) => put({ evPlace })} placeholder="Via Roma 1, Ravenna" testId="qr-event-place" />
      <Check on={f.evDay} testId="qr-event-day" title="Whole days" onChange={(evDay) => put({ evDay, ...(evDay ? {} : { evStart: f.evStart.length === 10 ? `${f.evStart}T18:00` : f.evStart, evEnd: f.evEnd.length === 10 ? `${f.evEnd}T19:00` : f.evEnd }) })} />
      <Field label="Note" value={f.evNote} onChange={(evNote) => put({ evNote })} area wide />
    </>;
    case 'sms': case 'whatsapp': return <>
      <div className="pd-field" data-wide="true"><span>By</span>
        <SegmentedGlassBar<string> layoutId="qr-message-by" size="sm" fullWidth ariaLabel="By" value={kind} onChange={(k) => onKind(k as Kind)} options={[{ id: 'sms', label: 'Text message', testId: 'qr-by-sms' }, { id: 'whatsapp', label: 'WhatsApp', testId: 'qr-by-whatsapp' }]} />
      </div>
      <Field label="To" value={f.msgTo} onChange={(msgTo) => put({ msgTo })} placeholder="+39 333 1234567" type="tel" testId="qr-message-to" wide note={kind === 'whatsapp' ? 'With its country in front, like +39.' : undefined} />
      <Field label="Words" value={f.msgText} onChange={(msgText) => put({ msgText })} placeholder="Hello, I would like to…" area wide testId="qr-message-text" />
    </>;
    case 'email': return <>
      <Field label="To" value={f.to} onChange={(to) => put({ to })} placeholder="anna@example.com" type="email" testId="qr-email-to" />
      <Field label="Subject" value={f.subject} onChange={(subject) => put({ subject })} />
      <Field label="Text" value={f.body} onChange={(body) => put({ body })} area wide />
    </>;
    case 'phone': return <Field label="Number" value={f.phone} onChange={(phone) => put({ phone })} placeholder="+39 0544 123456" type="tel" testId="qr-phone-input" wide />;
    case 'geo': return <>
      <Field label="Latitude" value={f.lat} onChange={(lat) => put(coordinates(lat) ?? { lat })} placeholder="44.4184" testId="qr-geo-lat" note="Or paste the link of a map here." />
      <Field label="Longitude" value={f.lng} onChange={(lng) => put(coordinates(lng) ?? { lng })} placeholder="12.2035" testId="qr-geo-lng" />
    </>;
    case 'pay': return <>
      <Field label="Who gets it" value={f.payName} onChange={(payName) => put({ payName })} placeholder="As the bank knows the name" testId="qr-pay-name" />
      <Field label="Amount in euro" value={f.payAmount} onChange={(payAmount) => put({ payAmount })} placeholder="12,50, or leave it open" testId="qr-pay-amount" />
      <Field label="IBAN" value={f.payIban} onChange={(payIban) => put({ payIban: payIban.toUpperCase().replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ') })} placeholder="IT60 X054 2811 1010 0000 0123 456" testId="qr-pay-iban" wide />
      <Field label="Reason" value={f.payReason} onChange={(payReason) => put({ payReason })} placeholder="School trip, class 1E" testId="qr-pay-reason" wide note="The European code for transfers. Nothing is paid by itself: the bank app fills in the form and asks. Not every app reads it, so try it with yours first." />
    </>;
    default: { const b = BARS.find((x) => x.id === f.barKind) ?? BARS[0]; return <>
      <label className="pd-field"><span>Kind</span><select className="md-select" value={b.id} data-testid="qr-bar-kind" onChange={(e) => put({ barKind: e.target.value })}>{BARS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      <Check on={f.barWords} onChange={(barWords) => put({ barWords })} title="Number below the bars" />
      <Field label={b.id === 'code128' ? 'Text' : 'Number'} value={f.barValue} onChange={(barValue) => put({ barValue })} placeholder={b.like} testId="qr-bar-value" wide note={b.hint} />
    </>; }
  }
};
