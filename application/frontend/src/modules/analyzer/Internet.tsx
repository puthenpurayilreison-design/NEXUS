/** PC Analyzer, Speed › Internet: how fast the line is, how quickly it answers, also while it is full, and what that is enough for. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clapperboard, Gamepad2, HardDriveDownload, Play, Trash2, Upload, Video, Wifi } from 'lucide-react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { AnimatedNumber } from '../../components/motionKit';
import { SwitchRow } from '../../components/Rows';
import { LANG } from '../../utils/lang';
import { said, type Notify } from '../files/JobList';

export interface NetRun { id: string; at: string; down: number; up: number; ping: number; jitter: number; busy: number | null; bytes: number; place: string; light: boolean; down_curve: number[]; up_curve: number[] }
interface Now { running: boolean; phase: '' | 'answer' | 'down' | 'up'; down: number[]; up: number[]; ping: number | null; bytes: number; place: string; error: string | null; run: NetRun | null }
/** Cloudflare names its places after the airport next to them. */
const PLACES: Record<string, string> = { MXP: 'Milan', FCO: 'Rome', PMO: 'Palermo', TRN: 'Turin', ZRH: 'Zurich', GVA: 'Geneva', VIE: 'Vienna', LJU: 'Ljubljana', ZAG: 'Zagreb', MUC: 'Munich', FRA: 'Frankfurt', TXL: 'Berlin', HAM: 'Hamburg', DUS: 'Düsseldorf', CDG: 'Paris', MRS: 'Marseille', LYS: 'Lyon', NCE: 'Nice', BRU: 'Brussels', AMS: 'Amsterdam', LHR: 'London', MAN: 'Manchester', DUB: 'Dublin', MAD: 'Madrid', BCN: 'Barcelona', LIS: 'Lisbon', ATH: 'Athens', TIA: 'Tirana', PRG: 'Prague', BUD: 'Budapest', WAW: 'Warsaw', CPH: 'Copenhagen', ARN: 'Stockholm', OSL: 'Oslo', HEL: 'Helsinki', OTP: 'Bucharest', SOF: 'Sofia', IST: 'Istanbul', COK: 'Kochi', MAA: 'Chennai', BOM: 'Mumbai', DEL: 'Delhi', BLR: 'Bangalore', DXB: 'Dubai', EWR: 'Newark', JFK: 'New York', IAD: 'Washington', ORD: 'Chicago', LAX: 'Los Angeles', SJC: 'San Jose', MIA: 'Miami' };
const speed = (v: number) => v.toLocaleString(LANG, { maximumFractionDigits: v < 10 ? 1 : 0 });
const ms = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
const when = (iso: string) => new Date(iso).toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const lasts = (s: number) => (s < 90 ? `${Math.max(1, Math.round(s))} seconds` : s < 5400 ? `${Math.round(s / 60)} minutes` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);

/** What the numbers mean in everyday life. The needs are the ones the services themselves give. */
export function goodFor(r: NetRun): { id: string; icon: React.FC<{ size?: number }>; tone: 'good' | 'so' | 'bad'; title: string; text: string }[] {
  const screens = Math.floor(r.down / 25), full = r.busy !== null && r.busy - r.ping > 60;
  return [
    { id: 'films', icon: Clapperboard, tone: r.down >= 25 ? 'good' : r.down >= 5 ? 'so' : 'bad', title: 'Films', text: r.down >= 25 ? `In 4K${screens > 1 ? `, on ${screens > 20 ? 'more than twenty' : screens} screens at once` : ''}.` : r.down >= 5 ? 'In HD. 4K wants 25 Mb/s.' : 'Only small pictures. HD wants 5 Mb/s.' },
    { id: 'calls', icon: Video, tone: r.up >= 4 && r.down >= 4 && r.ping < 150 ? 'good' : r.up >= 1.5 && r.ping < 300 ? 'so' : 'bad', title: 'Video calls', text: r.up >= 4 && r.down >= 4 && r.ping < 150 ? 'Others see you sharp and without delay.' : r.up >= 1.5 && r.ping < 300 ? 'They work, but not with a sharp picture.' : `Sending ${speed(r.up)} Mb/s is too little: switch the camera off.` },
    { id: 'games', icon: Gamepad2, tone: r.ping > 100 || r.jitter > 30 ? 'bad' : r.ping > 45 || r.jitter > 12 || full ? 'so' : 'good', title: 'Online games', text: full ? `An answer takes ${ms(r.ping)}, but ${ms(r.busy!)} while something downloads: then games stutter.` : r.ping > 100 || r.jitter > 30 ? `An answer takes ${ms(r.ping)}, give or take ${ms(r.jitter)}: you will feel it.` : `An answer takes ${ms(r.ping)}, give or take ${ms(r.jitter)}.` },
    { id: 'big', icon: HardDriveDownload, tone: r.down >= 100 ? 'good' : r.down >= 20 ? 'so' : 'bad', title: 'A game of 80 GB', text: `Here in ${lasts((80e9 * 8) / (Math.max(0.01, r.down) * 1e6))}.` },
    { id: 'send', icon: Upload, tone: r.up >= 20 ? 'good' : r.up >= 5 ? 'so' : 'bad', title: 'A video of 1 GB to send', text: `Gone in ${lasts((1e9 * 8) / (Math.max(0.01, r.up) * 1e6))}.` },
  ];
}

/** Both directions, one after the other, on the same scale. */
const Trace: React.FC<{ down: number[]; up: number[]; live: boolean }> = ({ down, up, live }) => {
  const top = Math.max(1, ...down, ...up) * 1.12, room = Math.max(80, down.length), side = (l: number[], from: number, all: number) => l.map((v, i) => [from + (i / Math.max(1, all - 1)) * 48, 60 - (v / top) * 56] as const);
  const a = side(down, 0.6, live && !up.length ? room : Math.max(2, down.length)), b = side(up, 51.4, live ? Math.max(80, up.length) : Math.max(2, up.length));
  const line = (p: readonly (readonly [number, number])[]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(''), fill = (p: readonly (readonly [number, number])[]) => (p.length > 1 ? `${line(p)}L${p[p.length - 1][0].toFixed(2)} 60L${p[0][0].toFixed(2)} 60Z` : '');
  return (
    <svg className="pc-trace" viewBox="0 0 100 61" preserveAspectRatio="none" aria-hidden="true">
      <path className="pc-floor" d="M0.6 60H48.6M51.4 60H99.4" /><path d={fill(a)} data-way="down" /><path d={line(a)} data-way="down" className="pc-line" /><path d={fill(b)} data-way="up" /><path d={line(b)} data-way="up" className="pc-line" />
    </svg>
  );
};

const LIGHT = 'nexus-speed-light';
export const Internet: React.FC<{ notify: Notify; snap: FullSystemSnapshot | null }> = ({ notify, snap }) => {
  const [runs, setRuns] = useState<NetRun[] | null>(null), [shown, setShown] = useState<string | null>(null), [now, setNow] = useState<Now | null>(null);
  const [light, setLight] = useState(() => { try { return localStorage.getItem(LIGHT) === '1'; } catch { return false; } });
  const [way, setWay] = useState<{ line: 'yes' | 'no' | 'unknown'; metered: boolean } | null>(null);
  // A line that counts its data is spared, until the person says otherwise.
  useEffect(() => {
    const ask = () => void nexusRpc<{ line: 'yes' | 'no' | 'unknown'; metered: boolean }>('network_state').then((w) => { setWay(w); if (w.metered && localStorage.getItem(LIGHT) === null) setLight(true); }).catch(() => undefined);
    ask();
    window.addEventListener('online', ask); window.addEventListener('offline', ask);
    return () => { window.removeEventListener('online', ask); window.removeEventListener('offline', ask); };
  }, []);
  const live = now?.running ?? false;
  const load = useCallback(async () => { try { setRuns(await nexusRpc<NetRun[]>('netspeed_runs')); } catch (e) { setRuns([]); notify(said(e, 'Earlier results could not be read.'), 'error'); } }, [notify]);
  // A test that began before another tool was opened is still going on.
  useEffect(() => { void load(); void nexusRpc<Now>('netspeed_now').then((n) => { if (n?.running) setNow(n); }, () => undefined); }, [load]);
  useEffect(() => {
    if (!live) return undefined;
    const t = window.setInterval(() => void nexusRpc<Now>('netspeed_now').then((n) => {
      setNow(n);
      if (n.running) return;
      if (n.error) notify(n.error, 'error');
      if (n.run) { setRuns((l) => [n.run!, ...(l ?? []).filter((r) => r.id !== n.run!.id)]); setShown(n.run.id); }
    }, () => undefined), 120);
    return () => window.clearInterval(t);
  }, [live, notify]);
  const start = async () => { try { setNow(await nexusRpc<Now>('netspeed_start', { light })); } catch (e) { notify(said(e, 'The test did not start.'), 'error'); } };
  const forget = async (id: string) => { try { await nexusRpc('netspeed_forget', { id }); setRuns((l) => (l ?? []).filter((r) => r.id !== id)); setShown((s) => (s === id ? null : s)); } catch (e) { notify(said(e, 'It could not be removed.'), 'error'); } };

  const run = useMemo(() => (live ? null : runs?.find((r) => r.id === shown) ?? runs?.[0] ?? null), [runs, shown, live]);
  const card = snap?.networks.find((x) => x.oper_state === 'Up' && !x.is_loopback && x.interface_type !== 'Virtual'), wifi = card?.interface_type === 'Wi-Fi' && card.link_speed_mbps && run && run.down > card.link_speed_mbps * 0.42 ? card.link_speed_mbps : 0;
  const busyLine = !live && (snap?.total_rx_bps ?? 0) > 600_000 ? snap!.total_rx_bps : 0;
  const value = live ? (now!.phase === 'up' ? now!.up : now!.down).at(-1) ?? 0 : run?.down ?? 0;
  if (!runs) return <div className="nx-card pc-waiting" aria-busy="true" />;
  const peak = Math.max(1, ...runs.map((r) => r.down));
  return (
    <div className="pc-speed" data-testid="analyzer-internet" data-phase={live ? now!.phase : undefined}>
      <section className="nx-card pc-net" data-running={live || undefined}>
        <div className="pc-net-now">
          <h3>{live ? { '': 'Starting', answer: 'Asking for an answer', down: 'Down', up: 'Up' }[now!.phase] : run ? `Result of ${when(run.at)}` : 'How fast is your internet?'}</h3>
          <output aria-live="off">{live && now!.phase === 'answer' ? <><b>{now!.ping === null ? '…' : now!.ping < 10 ? now!.ping.toFixed(1) : Math.round(now!.ping)}</b><small>ms</small></> : live ? <><b>{speed(value)}</b><small>Mb/s</small></> : run ? <><b><AnimatedNumber value={run.down} format={speed} /></b><small>Mb/s down</small></> : <p>Fetches and sends pieces of nothing for about twenty seconds. {light ? 'At most 20 MB.' : 'A fast line moves a few hundred megabytes in that time.'}</p>}</output>
          <div className="pc-net-do">
            {live ? <GlassButton testId="net-stop" onClick={() => void nexusRpc('netspeed_stop')}>Stop</GlassButton> : <GlassButton variant="primary" testId="net-start" onClick={() => void start()} icon={<Play className="w-4 h-4" />}>{run ? 'Test again' : 'Start the test'}</GlassButton>}
          </div>
        </div>
        <div className="pc-net-line">
          <Trace down={live ? now!.down : run?.down_curve ?? []} up={live ? now!.up : run?.up_curve ?? []} live={live} />
          <dl>
            {([['Down', live ? (now!.phase === 'up' ? null : now!.phase === 'down' ? speed(value) : null) : run && speed(run.down), 'Mb/s', 'down'], ['Up', live ? (now!.phase === 'up' ? speed(value) : null) : run && speed(run.up), 'Mb/s', 'up'], ['Answer', (live ? now!.ping : run?.ping) ?? null, 'ms', ''], ['While it is full', live ? null : run?.busy ?? null, 'ms', '']] as [string, string | number | null, string, string][]).map(([k, v, u, way]) => (
              <div key={k} data-way={way || undefined}><dt>{k}</dt><dd>{v === null ? '–' : <><b>{typeof v === 'number' ? (v < 10 ? v.toFixed(1) : Math.round(v)) : v}</b> {u}</>}</dd></div>
            ))}
          </dl>
        </div>
        <footer>
          <SwitchRow title="Spare data" note={way?.metered ? 'Windows says that this connection counts its data. At most 20 MB, a little less exact.' : 'At most 20 MB, for a phone that shares its line. A little less exact.'} on={light} testId="net-light" onChange={(v) => { setLight(v); try { localStorage.setItem(LIGHT, v ? '1' : '0'); } catch { /* it only remembers less */ } }} />
          <small>{busyLine ? `Something is using the line right now (${formatBytes(busyLine)}/s). Pause it for a true result. ` : ''}{live ? `${formatBytes(now!.bytes)} moved so far.` : run ? `${formatBytes(run.bytes)} moved${run.place ? `, answered from ${PLACES[run.place] ?? run.place}` : ''}.` : ''} The test talks to speed.cloudflare.com, only when you press the button.</small>
        </footer>
      </section>
      {run && (
        <section className="nx-card pc-good" aria-label="What it is good for" data-testid="net-good">
          <ul>{goodFor(run).map((g) => <li key={g.id} data-tone={g.tone} data-id={g.id}><g.icon size={19} /><strong>{g.title}</strong><span>{g.text}</span></li>)}{wifi > 0 && <li data-tone="so" data-id="wifi"><Wifi size={19} /><strong>Wi-Fi</strong><span>Its link runs at {speed(wifi)} Mb/s, and about half of that arrives: with a cable, or nearer to the router, the line may be faster.</span></li>}</ul>
        </section>
      )}
      {runs.length > 1 && (
        <section className="nx-card pc-runs" aria-label="All tests" data-testid="net-runs">
          <h3>All tests</h3>
          <div className="pc-bars" aria-hidden="true">{[...runs].slice(0, 40).reverse().map((r) => <i key={r.id} data-on={r.id === run?.id || undefined} title={`${when(r.at)}: ${speed(r.down)} Mb/s`} style={{ height: `${Math.max(3, (r.down / peak) * 100)}%` }} />)}</div>
          <ul>
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" aria-pressed={r.id === run?.id} disabled={live} onClick={() => setShown(r.id)}><strong>{when(r.at)}</strong><small>{speed(r.down)} down, {speed(r.up)} up, {ms(r.ping)}{r.light ? ', spared data' : ''}</small></button>
                <button type="button" className="nx-icon-btn" aria-label={`Remove the test of ${when(r.at)}`} title="Remove this test" onClick={() => void forget(r.id)}><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
