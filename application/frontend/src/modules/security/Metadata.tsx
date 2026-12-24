/** Metadata: first the four things that say most about you (when, with what, who, where), then everything else. What is
 *  written in the file and what NEXUS worked out from it are never mixed. */
import React, { useDeferredValue, useMemo, useState } from 'react';
import { Aperture, BadgeCheck, Bot, Building2, CalendarClock, ChevronDown, CircleSlash2, Copy, Fingerprint, MapPin, Moon, Search, ShieldAlert, Smartphone, Sun, UserRound, Camera, Video, Printer, MonitorSmartphone, Tablet, Drone } from 'lucide-react';
import { formatBytes, copyTextToClipboard, nexusRpc } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { SwitchRow } from '../../components/Rows';
import { Thumb, shortName } from './Files';
import { useOne, usePicture, type Fact, type Field, type Found, type Group, type KeyDate, type One, type Row, type Seal, type Sort, type Town } from './table';
import { clock, degrees, farLine, FAMILIES, GROUP_IDS, GROUPS, heading, many, ROLES, SORT_IDS, SORTS, townLine, words, zoneOf } from './words';
import { WorldMap } from './WorldMap';
import type { Notify } from '../files/JobList';

const say = (notify: Notify, text: string, what: string) => void copyTextToClipboard(text).then((ok) => notify(ok ? `${what} copied` : 'It could not be copied', ok ? 'success' : 'error'));

/* ---- the four cards ---- */
const Card: React.FC<{ id: string; icon: React.ReactNode; title: string; empty?: string | null; children?: React.ReactNode; wide?: boolean }> = ({ id, icon, title, empty, children, wide }) => (
  <section className="nx-card sk" data-card={id} data-empty={empty ? true : undefined} data-wide={wide || undefined} data-testid={`sk-${id}`}>
    <h3><i aria-hidden="true">{icon}</i>{title}</h3>
    {empty ? <div className="sk-none"><b>Not available</b><p>{empty}</p></div> : children}
  </section>
);
/** A thing that is written in the file, and the place where it is written. */
const Lines: React.FC<{ list: { label: string; value: React.ReactNode; source?: string; note?: string }[] }> = ({ list }) => (
  <dl className="sk-lines">
    {list.map((l, i) => (
      // The same label can come twice, from two places in the file.
      <div key={`${l.label}${l.source}${i}`}><dt>{l.label}</dt><dd><span>{l.value}</span>{l.note && <small>{l.note}</small>}{l.source && <code>{l.source}</code>}</dd></div>
    ))}
  </dl>
);

/** The hour on the arc of a day: at noon the sun is high, at midnight it is under. */
const DayArc: React.FC<{ hour: number }> = ({ hour }) => {
  const day = hour >= 6 && hour < 19.5, a = ((hour - 6) / 12) * Math.PI, x = 60 - Math.cos(a) * 46, y = 44 - Math.sin(a) * 32;
  return (
    <span className="sk-arc" data-day={day || undefined} aria-hidden="true">
      <svg viewBox="0 0 120 80"><path d="M14 44a46 32 0 0 1 92 0" /><path d="M14 44a46 32 0 0 0 92 0" data-under="" /><path d="M4 44h112" data-edge="" /></svg>
      <i style={{ left: `${(x / 120) * 100}%`, top: `${(y / 80) * 100}%` }}>{day ? <Sun size={15} /> : <Moon size={14} />}</i>
    </span>
  );
};

const When: React.FC<{ f: Found }> = ({ f }) => {
  const own = f.key.dates.filter((d) => d.role !== 'file'), disk = f.key.dates.find((d) => d.role === 'file');
  const first = own.find((d) => d.role === 'captured') ?? own.find((d) => d.role === 'created') ?? own.find((d) => d.role === 'digitized') ?? own[0];
  const line = (d: KeyDate) => { const c = clock(d.at); return { label: ROLES[d.role], value: `${c.short}${c.time ? `, ${c.time}` : ''}`, source: d.role === 'file' ? undefined : d.source, note: d.role === 'file' ? 'It changes with every copy' : d.zone_from === 'utc' ? 'UTC' : d.zone ? `Time zone ${d.zone}${d.zone_from === 'worked' ? ', worked out' : ''}` : undefined }; };
  if (!first) return <Card id="when" icon={<CalendarClock size={17} />} title="Date and time" empty={`Nothing in this file says when it was made.${disk ? ` The disk says ${clock(disk.at).day}, but that date changes with every copy.` : ''}`} />;
  const c = clock(first.at);
  return (
    <Card id="when" icon={<CalendarClock size={17} />} title="Date and time">
      <div className="sk-top">
        {c.hour !== null && <DayArc hour={c.hour} />}
        <p><strong>{c.time || c.day}</strong><span>{c.time ? c.day : ''}</span><small>{ROLES[first.role]}. {c.time ? `${zoneOf(first)}.` : 'The hour is not written.'}</small><code>{first.source}</code></p>
      </div>
      <Lines list={[...own.filter((d) => d !== first), ...(disk ? [disk] : [])].map(line)} />
    </Card>
  );
};

const deviceIcon = (f: Found, text: string) => {
  const t = text.toLowerCase();
  if (/ipad|tablet|tab s/.test(t)) return <Tablet size={30} />;
  if (/dji|mavic|drone|parrot|autel/.test(t)) return <Drone size={30} />;
  if (/iphone|pixel|galaxy|sm-|xiaomi|redmi|huawei|oneplus|oppo|vivo|nokia|motorola|honor|phone/.test(t)) return <Smartphone size={30} />;
  if (/scan|epson|canoscan|printer|laserjet/.test(t)) return <Printer size={30} />;
  if (/gopro|camcorder|handycam/.test(t)) return <Video size={30} />;
  return f.kind.family === 'image' || f.kind.family === 'video' ? <Camera size={30} /> : <MonitorSmartphone size={30} />;
};
/** How the camera was set, as photographers say it. */
const SET = ['exif.exif.829a', 'exif.exif.829d', 'exif.exif.8827', 'exif.exif.920a'];
const WithWhat: React.FC<{ f: Found }> = ({ f }) => {
  const d = f.key.device, of = (l: string) => d.find((x) => x.label === l)?.value;
  const maker = of('Maker') ?? of('Brand'), model = of('Model') ?? of('Device');
  if (!d.length) return <Card id="device" icon={<Aperture size={17} />} title="Device" empty="No camera, no phone and no program is named in this file." />;
  const name = model ? (maker && !model.toLowerCase().includes(maker.toLowerCase().split(' ')[0]) ? `${maker} ${model}` : model) : maker;
  const main = name ?? d[0].value, used = d.find((x) => x.value === model) ?? d[0];
  const set = SET.flatMap((id) => f.fields.filter((x) => x.id === id).slice(0, 1));
  return (
    <Card id="device" icon={<Aperture size={17} />} title="Device">
      <div className="sk-top"><i className="sk-badge" aria-hidden="true">{deviceIcon(f, main)}</i><p><strong>{main}</strong>{name && <span>{f.kind.family === 'image' ? 'The device that took it' : 'The device that made it'}</span>}{!name && <span>No device is named, only a program</span>}<code>{used.source}</code></p></div>
      {set.length > 1 && <ul className="sk-set" aria-label="How the camera was set">{set.map((x) => <li key={x.id}><b>{x.meaning ?? x.value}</b><small>{x.label}</small></li>)}</ul>}
      <Lines list={d.filter((x) => x !== used).map((x) => ({ label: x.label, value: x.value, source: x.source }))} />
    </Card>
  );
};

const Who: React.FC<{ f: Found }> = ({ f }) => {
  const a = f.key.author, isMachine = (x: Fact) => /^(Made with|Turned into a PDF by|Encoded by)$/.test(x.label), isFirm = (x: Fact) => /^(Company|Copyright|Credit|Publisher)$/.test(x.label);
  const person = a.find((x) => !isMachine(x) && !isFirm(x)) ?? a.find((x) => !isMachine(x)) ?? a[0];
  if (!a.length) return <Card id="author" icon={<UserRound size={17} />} title="Author" empty="No name of a person, a company or a program that wrote it is in this file." />;
  const firm = isFirm(person), machine = isMachine(person);
  const letters = person.value.split(/[\s,;]+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]?.toUpperCase()).join('');
  return (
    <Card id="author" icon={<UserRound size={17} />} title="Author">
      <div className="sk-top"><i className="sk-badge" data-person={!firm && !machine || undefined} aria-hidden="true">{firm ? <Building2 size={28} /> : machine ? <Bot size={28} /> : letters}</i><p><strong>{person.value}</strong><span>{person.label}</span><code>{person.source}</code></p></div>
      <Lines list={a.filter((x) => x !== person).map((x: Fact) => ({ label: x.label, value: x.value, source: x.source }))} />
    </Card>
  );
};

interface Address { name: string; street: string | null; number: string | null; area: string | null; city: string | null; region: string | null; country: string | null; credit: string }
const Where: React.FC<{ one: One; notify: Notify }> = ({ one, notify }) => {
  const f = one.found!, p = f.key.place, said = f.key.place_words, near = one.near ?? [];
  const [address, setAddress] = useState<Address | null>(null), [asking, setAsking] = useState(false), [streets, setStreets] = useState(false);
  const points = useMemo(() => (p ? [{ id: one.id, lat: p.lat, lon: p.lon, direction: p.direction, accuracy: p.accuracy_m }] : []), [one.id, p]);
  if (!p && !said.length) return <Card id="where" wide icon={<MapPin size={17} />} title="Location" empty="No point on the map and no name of a place is in this file." />;
  const ask = async () => {
    if (!p) return;
    setAsking(true);
    try {
      setAddress(await nexusRpc<Address>('inspect_address', { lat: p.lat, lon: p.lon, agreed: true }));
    } catch (e) {
      notify(words(e, 'The address could not be asked for.'), 'error');
    } finally {
      setAsking(false);
    }
  };
  const flat = p ? `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}` : '';
  return (
    <Card id="where" wide icon={<MapPin size={17} />} title="Location">
      <div className="sk-where" data-map={p ? true : undefined}>
        {p && <WorldMap points={points} towns={near} streets={streets} onStreetsFailed={(why) => { setStreets(false); notify(why, 'error'); }} label={`Where it was made: ${near[0] ? `near ${townLine(near[0])}` : flat}`} />}
        <div>
          {p && (
            <>
              <div className="sk-point"><p><strong>{flat}</strong><small>{degrees(p.lat, p.lon)}</small><code>{p.source}</code></p><GlassButton size="sm" variant="secondary" testId="sk-copy-point" onClick={() => say(notify, flat, 'Coordinates')}><Copy size={14} /> Copy</GlassButton></div>
              <Lines
                list={[
                  ...(p.altitude !== null ? [{ label: 'Altitude', value: `${Math.round(p.altitude)} m` }] : []),
                  ...(p.direction !== null ? [{ label: 'Direction', value: `Toward the ${heading(p.direction)}, ${Math.round(p.direction)}°`, note: p.direction_ref ?? undefined }] : []),
                  ...(p.accuracy_m !== null ? [{ label: 'Precision', value: `Within ${p.accuracy_m < 10 ? p.accuracy_m.toFixed(1) : Math.round(p.accuracy_m)} m` }] : []),
                  ...(p.at ? [{ label: 'Time of the satellites', value: `${clock(p.at).short}, ${clock(p.at).time}`, note: 'UTC' }] : []),
                  ...said.map((x) => ({ label: x.label, value: x.value, source: x.source })),
                ]}
              />
              <div className="sk-guess" data-testid="sk-near">
                <b>Worked out, not in the file</b>
                {near[0] ? <p>{townLine(near[0])}, {farLine(near[0].km)}</p> : <p>There is no town near this point.</p>}
                {address ? <p data-testid="sk-address">{address.name}<small>{address.credit}</small></p> : null}
              </div>
              <div className="sk-ask">
                {!address && <GlassButton size="sm" variant="secondary" testId="sk-ask-address" disabled={asking} onClick={() => void ask()}>{asking ? 'Asking…' : 'Find the address'}</GlassButton>}
                <SwitchRow title="Show the streets" on={streets} onChange={setStreets} testId="sk-streets" />
                <small>Both ask OpenStreetMap, which learns this point. Everything else here works without a connection.</small>
              </div>
            </>
          )}
          {!p && <><p className="sk-soft">There is no point on the map, only words.</p><Lines list={said.map((x) => ({ label: x.label, value: x.value, source: x.source }))} /></>}
        </div>
      </div>
    </Card>
  );
};

const SealCard: React.FC<{ s: Seal }> = ({ s }) => (
  <Card id="seal" wide icon={<BadgeCheck size={17} />} title="Sealed provenance">
    <div className="sk-seal" data-whole={s.whole === null ? 'unknown' : String(s.whole)}>
      <p><strong>{s.whole === false ? 'Changed after it was sealed' : s.whole ? 'The seal is whole' : 'The seal could be checked only in part'}</strong><span>{[s.signer && `Signed by ${s.signer}`, s.made_with && `made with ${s.made_with}`, s.signed_at && clock(s.signed_at).day].filter(Boolean).join(', ')}</span></p>
      <ul>{s.checks.map((c) => <li key={c.text} data-ok={c.ok === null ? 'unknown' : String(c.ok)}>{c.text}</li>)}</ul>
      {s.steps.length > 0 && <ol>{s.steps.map((x, i) => <li key={i}><b>{x.what}</b>{[x.with, x.source].filter(Boolean).join('. ')}</li>)}</ol>}
    </div>
  </Card>
);

/* ---- everything else ---- */
export const Everything: React.FC<{ f: Found; notify: Notify }> = ({ f, notify }) => {
  const [q, setQ] = useState(''), dq = useDeferredValue(q.trim().toLowerCase());
  const [shut, setShut] = useState<Set<Group>>(new Set());
  const groups = useMemo(() => {
    const has = (x: Field) => !dq || [x.label, x.name, x.value, x.meaning ?? '', x.sort ? SORTS[x.sort].name : ''].some((t) => t.toLowerCase().includes(dq));
    return GROUP_IDS.map((g) => ({ g, list: f.fields.filter((x) => x.group === g && has(x)) })).filter((x) => x.list.length);
  }, [f, dq]);
  const shown = groups.reduce((n, g) => n + g.list.length, 0);
  return (
    <section className="nx-card se" data-testid="sx-everything">
      <header>
        <label className="se-find"><Search size={15} /><input type="search" value={q} data-testid="se-find" onChange={(e) => setQ(e.target.value)} placeholder="Find a field, a value, a name" aria-label="Find in the metadata" spellCheck={false} /></label>
        <small aria-live="polite">{dq ? `${shown} of ${many(f.fields.length, 'field')}` : many(f.fields.length, 'field')}</small>
      </header>
      {!groups.length && <p className="se-none">Nothing here has “{q}” in it.</p>}
      {groups.map(({ g, list }) => {
        const open = Boolean(dq) || !shut.has(g);
        return (
          <section key={g} className="se-group" data-group={g}>
            <button type="button" aria-expanded={open} onClick={() => setShut((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}><ChevronDown size={16} className="cl-chevron" />{GROUPS[g]}<small>{list.length}</small></button>
            {open && (
              <ul>
                {list.map((x, i) => {
                  const Icon = x.sort ? SORTS[x.sort].icon : null;
                  return (
                    <li key={`${x.id}${i}`}>
                      <button type="button" title="Copy the value" onClick={() => say(notify, x.value, x.label)}>
                        <span><b>{x.label}</b><code>{x.name}</code></span>
                        <span className="se-value">{x.meaning ? <>{x.meaning}<small>{x.value}</small></> : x.value}</span>
                        {Icon ? <Icon size={14} aria-label={`Says ${SORTS[x.sort!].one}`} /> : <i />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
};

/* ---- one file ---- */
/** What it gives away, in a row of words. */
export const Gives: React.FC<{ f: { exposed: Partial<Record<Sort, number>> } }> = ({ f }) => {
  const list = SORT_IDS.filter((s) => f.exposed[s]);
  if (!list.length) return <p className="sg-none"><BadgeCheck size={16} /> Nothing about people, places, devices or dates was found.</p>;
  return (
    <ul className="sg" aria-label="What this file gives away">
      {list.map((s) => { const { icon: Icon, name, text } = SORTS[s]; return <li key={s} title={text} data-heavy={s === 'location' || s === 'author' || s === 'identifier' || s === 'hidden' || undefined}><Icon size={13} />{name}<b>{f.exposed[s]}</b></li>; })}
    </ul>
  );
};
const Hero: React.FC<{ r: Row; f: Found; notify: Notify }> = ({ r, f, notify }) => {
  const url = usePicture(r.id, 720, false, ['image', 'video', 'audio'].includes(f.kind.family));
  const warns = f.notes.filter((n) => n.tone !== 'good');
  return (
    <section className="nx-card sh" data-picture={url ? true : undefined}>
      {url && <img src={url} alt="" />}
      <div>
        <h3 title={f.name}>{shortName(f.name)}</h3>
        <p>{f.kind.label} · {formatBytes(f.size)}{r.found?.same_as ? ' · the same file is on the table twice' : ''}</p>
        <Gives f={r.found!} />
        {warns.length > 0 && <ul className="sh-notes">{warns.map((n) => <li key={n.text} data-tone={n.tone}>{n.tone === 'warn' ? <ShieldAlert size={15} /> : <CircleSlash2 size={14} />}{n.text}</li>)}</ul>}
        <button type="button" className="sh-print" title="Copy the print of the file (SHA-256)" onClick={() => say(notify, f.sha256, 'Print of the file')}><Fingerprint size={13} /><code>{f.sha256.slice(0, 16)}…{f.sha256.slice(-8)}</code></button>
      </div>
    </section>
  );
};

type Screen = 'key' | 'all';
export const Metadata: React.FC<{ row: Row; notify: Notify; tools: React.ReactNode }> = ({ row, notify, tools }) => {
  const one = useOne(row), f = one?.found;
  const [screen, setScreen] = useState<Screen>('key');
  if (!f || !row.found) return null;
  return (
    <div className="sw" data-testid="sx-metadata">
      <div className="sw-bar">
        <SegmentedGlassBar<Screen> layoutId="sx-data" size="sm" ariaLabel="How much to show" value={screen} onChange={setScreen} options={[{ id: 'key', label: 'Key data', testId: 'sx-key' }, { id: 'all', label: 'Everything', badge: f.fields.length, testId: 'sx-all' }]} />
        {tools}
      </div>
      <Hero r={row} f={f} notify={notify} />
      {screen === 'key' ? <div className="sk-grid" key="key"><div><When f={f} /></div><div><WithWhat f={f} /><Who f={f} /></div><Where one={one} notify={notify} />{f.seal && <SealCard s={f.seal} />}</div> : <Everything key="all" f={f} notify={notify} />}
    </div>
  );
};

/* ---- all of them ---- */
export const MetadataAll: React.FC<{ rows: Row[]; onChoose: (id: string) => void; tools: React.ReactNode }> = ({ rows, onChoose, tools }) => {
  const seen = rows.filter((r) => r.found);
  const points = useMemo(() => seen.filter((r) => r.found!.place).map((r) => ({ id: r.id, lat: r.found!.place!.lat, lon: r.found!.place!.lon, title: r.name })), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const towns = useMemo(() => { const m = new Map<string, Town>(); seen.forEach((r) => { const n = r.found?.place?.near; if (n) m.set(`${n.name}${n.lat}`, n); }); return [...m.values()].slice(0, 60); }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const with_ = (s: (typeof SORT_IDS)[number]) => seen.filter((r) => r.found!.exposed[s]).length;
  return (
    <div className="sw" data-testid="sx-metadata-all">
      <div className="sw-bar"><h3>{many(rows.length, 'file')} beside each other</h3>{tools}</div>
      <section className="nx-card sa-sum">
        {SORT_IDS.filter(with_).map((s) => { const { icon: Icon, name } = SORTS[s], n = with_(s); return <div key={s}><Icon size={15} /><b>{name}</b><span><i style={{ transform: `scaleX(${n / seen.length})` }} /></span><small>{n} of {seen.length}</small></div>; })}
        {!SORT_IDS.some(with_) && <p className="sg-none"><BadgeCheck size={16} /> Nothing about people, places, devices or dates was found in these files.</p>}
      </section>
      {points.length > 0 && <section className="nx-card sa-map"><WorldMap points={points} towns={towns} onChoose={onChoose} label={`Where ${many(points.length, 'file')} were made`} testId="sx-map-all" /></section>}
      <section className="nx-card sa-list">
        <table>
          <thead><tr><th>File</th><th>When</th><th>With what</th><th>Who</th><th>Where</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const f = r.found, c = f?.date ? clock(f.date.at) : null, no = <span className="sa-no">Not available</span>;
              return (
                <tr key={r.id}>
                  <td><button type="button" onClick={() => onChoose(r.id)}><Thumb row={r} size={32} /><span><b>{shortName(r.name)}</b><small>{f ? FAMILIES[f.kind.family] : r.look?.error ?? 'Reading'}</small></span></button></td>
                  <td>{c ? <>{c.short}<small>{c.time}</small></> : no}</td><td>{f?.device?.value ?? no}</td><td>{f?.author?.value ?? no}</td><td>{f?.place ? f.place.near ? <>{f.place.near.name}<small>{f.place.near.country}</small></> : `${f.place.lat.toFixed(3)}, ${f.place.lon.toFixed(3)}` : no}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
};
