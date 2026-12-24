/** PC Analyzer, Health: what the drives and the battery write down about themselves. */
import React from 'react';
import { BatteryMedium, HardDrive } from 'lucide-react';
import { formatBytes } from '../../api/client';
import { LANG } from '../../utils/lang';

interface Drive { model: string; bus: string; letters: string[]; size_bytes: number; verdict: 'good' | 'watch' | 'bad' | 'unknown'; why: string[]; left_pct: number | null; celsius: number | null; written_bytes: number | null; hours: number | null; errors: number | null }
interface Battery { new_mwh: number | null; now_mwh: number | null; health_pct: number | null; cycles: number | null; flow_mw: number | null; seconds_left: number | null }
export interface VitalsData { drives: Drive[]; battery: Battery | null }

const n = (v: number, digits = 0) => v.toLocaleString(LANG, { maximumFractionDigits: digits, minimumFractionDigits: digits });
/** Written data is told in the thousands the makers of drives use. */
const tera = (b: number) => (b >= 1e12 ? `${n(b / 1e12, b < 1e13 ? 1 : 0)} TB` : `${n(b / 1e9)} GB`);
const span = (h: number) => (h < 48 ? `${n(h)} hours` : h < 24 * 90 ? `${n(h / 24)} days` : h < 24 * 700 ? `${n(h / 24 / 30.4)} months` : `${n(h / 24 / 365, 1)} years`);
const time = (s: number) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
const WORD = { good: 'Healthy', watch: 'Keep an eye on it', bad: 'Failing', unknown: 'It does not tell' };

export const Vitals: React.FC<{ v: VitalsData | null }> = ({ v }) => {
  if (!v || (!v.drives.length && !v.battery)) return null;
  const b = v.battery;
  return (
    <div className="pc-vitals" data-testid="analyzer-vitals">
      {v.drives.map((d, i) => {
        const facts = [d.celsius !== null && `${d.celsius} °C`, d.written_bytes !== null && d.written_bytes > 0 && `${tera(d.written_bytes)} written`, d.hours !== null && d.hours > 0 && `switched on for ${span(d.hours)}`, d.errors !== null && (d.errors ? `${n(d.errors)} read errors` : 'no read errors')].filter(Boolean);
        return (
          <section key={`${d.model}${i}`} className="nx-card" data-tone={d.verdict} data-testid="vitals-drive">
            <header><HardDrive size={19} /><span><strong>{d.model || 'Drive'}</strong><small>{[d.letters.join(' '), d.bus, d.size_bytes > 0 && formatBytes(d.size_bytes, 0)].filter(Boolean).join(', ')}</small></span><mark>{WORD[d.verdict]}</mark></header>
            {d.left_pct !== null && <><p><b>{d.left_pct}%</b> of the life its maker promises is left</p><i className="pc-life" aria-hidden="true"><b style={{ transform: `scaleX(${Math.max(0.015, d.left_pct / 100)})` }} /></i></>}
            {d.why.length > 0 && <p className="pc-why">{d.why.join(' ')}</p>}
            {facts.length > 0 ? <small>{facts.join(', ')}</small> : d.verdict === 'unknown' ? <small>Some drives, and most in a USB case, keep it to themselves.</small> : <small>It does not expect to fail.</small>}
          </section>
        );
      })}
      {b && (
        <section className="nx-card" data-tone={b.health_pct === null ? 'unknown' : b.health_pct < 60 ? 'watch' : 'good'} data-testid="vitals-battery">
          <header><BatteryMedium size={20} /><span><strong>Battery</strong><small>{b.cycles ? `${n(b.cycles)} times charged` : 'How often it was charged is not told'}</small></span><mark>{b.health_pct === null ? WORD.unknown : b.health_pct < 60 ? 'Aged' : b.health_pct < 80 ? 'Used' : 'In good shape'}</mark></header>
          {b.health_pct !== null && <><p>It holds <b>{n(b.health_pct)}%</b> of what it held when it was new</p><i className="pc-life" aria-hidden="true"><b style={{ transform: `scaleX(${b.health_pct / 100})` }} /></i></>}
          <small>{[b.now_mwh !== null && b.new_mwh !== null && `${n(b.now_mwh / 1000, 1)} of ${n(b.new_mwh / 1000, 1)} Wh`, b.flow_mw !== null && (b.flow_mw < 0 ? `gives ${n(-b.flow_mw / 1000, 1)} W right now` : `takes ${n(b.flow_mw / 1000, 1)} W right now`), b.seconds_left !== null && `${time(b.seconds_left)} left at this rate`].filter(Boolean).join(', ')}</small>
        </section>
      )}
    </div>
  );
};
