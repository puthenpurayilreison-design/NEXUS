/** Settings › Smoothness: a test that counts the pictures this computer really shows, and what would make it better. */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { BatteryMedium, CopyCheck, Cpu, Gauge, Layers, Monitor, Orbit, PanelsTopLeft, type LucideIcon } from 'lucide-react';
import { copyTextToClipboard, nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { Group, Row } from '../../components/Rows';
import { getLaSettings, setLaSettings } from '../../livingArt/laSettings';
import type { AppInfo, AppSettings, FullSystemSnapshot } from '../../types/nexus';
import { cardOf } from '../../utils/card';
import { shortCard } from '../../utils/hardware';
import { LANG } from '../../utils/lang';
import { asText, judge, results, shared, SMOOTH_TEST, watchResults, WHAT, whole, type Smooth as Result, type Verdict } from '../../utils/smooth';
import '../../styles/smooth.css';

type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
interface Screen { name: string | null; main: boolean; here: boolean; width: number; height: number; hz: number; best: number }
interface Hint { id: string; icon: LucideIcon; title: string; note: string; label?: string; run?: () => void }
const SAYS: Record<Verdict, string> = { smooth: 'Smooth', almost: 'Almost smooth', not: 'Not smooth yet' };
const WHY: Record<Verdict, string> = { smooth: 'Nearly every picture came in time.', almost: 'Some pictures came late: the eye may notice it in fast movements.', not: 'Too many pictures came late.' };
const said = (e: unknown): string => (e instanceof Error ? e.message : 'That did not work.');
const least = (s: Result): number => Math.min(...s.parts.map((p) => p.fps));
const page = (which: string, notify: Notify) => () => void nexusRpc('open_system_page', { page: which }).catch((e) => notify(said(e), 'error'));

/** Only what the numbers and the parts of this computer say, the strongest first. */
function hints(s: Result, screens: Screen[], cards: string[], settings: AppSettings, change: (p: Partial<AppSettings>) => void, notify: Notify): Hint[] {
  const out: Hint[] = [], here = screens.find((x) => x.here) ?? screens.find((x) => x.main), bad = (id: string) => s.parts.some((p) => p.id === id && judge(p, s.hz) !== 'smooth');
  if (here && here.best > here.hz + 5) out.push({ id: 'screen', icon: Monitor, title: `Your screen can show ${here.best} pictures a second`, note: `Windows sends it ${here.hz}. In its settings: Display, Advanced display, Refresh rate.`, label: 'Open them', run: page('screen', notify) });
  if (shared(s)) out.push({ id: 'shared', icon: Monitor, title: `Windows gives this window ${s.given} of ${s.hz} pictures`, note: 'A refresh rate that changes by itself does this, and so does the energy saver. In the settings of the screen, choose the number and not “Dynamic”.', label: 'Open them', run: page('screen', notify) });
  if (s.byProcessor) out.push({ id: 'driver', icon: Cpu, title: 'The processor draws this window', note: 'No graphics card helps it. A new driver from the maker of the card usually does.' });
  else {
    const mine = shortCard(s.card).toLowerCase(), other = cards.find((c) => !/intel|radeon\(?t?m?\)? graphics|vega|iris|uhd/i.test(c) && shortCard(c).toLowerCase() !== mine);
    if (other && /intel|radeon\(?t?m?\)? graphics|vega|iris|uhd/i.test(s.card)) out.push({ id: 'card', icon: Gauge, title: `${shortCard(other)} is not used`, note: `${shortCard(s.card)} draws NEXUS. In Windows: Display, Graphics, NEXUS, Options, High performance.`, label: 'Open them', run: page('graphics', notify) });
  }
  if (s.battery) out.push({ id: 'battery', icon: BatteryMedium, title: 'It ran on battery', note: 'Windows slows the screen and the card down. Try again with the charger in.' });
  if ((bad('glass') || bad('scroll')) && settings.theme_id !== 'gold' && settings.theme_id !== 'nexus') out.push({ id: 'theme', icon: PanelsTopLeft, title: 'Glass costs the most here', note: 'The Gold theme draws without blur.', label: 'Use Gold', run: () => { change({ theme_id: 'gold' }); notify('Gold is on. Run the test again to compare.', 'success'); } });
  if (bad('depth') && getLaSettings().enabled && getLaSettings().quality !== 'low') out.push({ id: 'art', icon: Orbit, title: 'Living Art can be lighter', note: 'Fewer points, the same picture.', label: 'Make it lighter', run: () => { setLaSettings({ quality: 'low' }); notify('Living Art draws less now.', 'success'); } });
  if (bad('pages') && settings.animation_intensity === 'fluid' && !settings.reduced_motion) out.push({ id: 'motion', icon: Layers, title: 'Pages can come in with less movement', note: 'Everything works the same.', label: 'Less movement', run: () => { change({ animation_intensity: 'subtle' }); notify('Animations are shorter now.', 'success'); } });
  return out;
}

export const Smooth: React.FC<{ settings: AppSettings; info: AppInfo | null; change: (p: Partial<AppSettings>) => void; notify: Notify }> = ({ settings, info, change, notify }) => {
  const list = useSyncExternalStore(watchResults, results), s = list[0] ?? null;
  const [screens, setScreens] = useState<Screen[]>([]), [cards, setCards] = useState<string[]>([]);
  useEffect(() => {
    void nexusRpc<{ screens: Screen[] }>('screens').then((r) => setScreens(r.screens), () => undefined);
    void nexusRpc<FullSystemSnapshot>('analyzer_snapshot').then((x) => setCards((x.gpu?.adapters ?? []).map((a) => a.model).filter(Boolean) as string[]), () => undefined);
  }, []);
  const still = settings.reduced_motion || settings.animation_intensity === 'none', how = s ? whole(s) : null, tips = s ? hints(s, screens, cards, settings, change, notify) : [];
  const start = () => window.dispatchEvent(new Event(SMOOTH_TEST));
  const send = () => s && void copyTextToClipboard(asText(s, info?.version ?? '')).then((ok) => notify(ok ? 'The numbers are copied.' : 'They could not be copied.', ok ? 'success' : 'error'));
  return (
    <>
      <Group note={s ? `${new Date(s.at).toLocaleString(LANG, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}, drawn by ${shortCard(s.card) || 'an unknown card'}.` : undefined} testId="settings-smooth">
        {s && how ? (
          <div className="sr-head" data-how={how} data-testid="smooth-result" style={{ '--at': least(s) / s.hz } as React.CSSProperties}>
            <b>{least(s)}<small>a second</small></b>
            <div><h4>{SAYS[how]}</h4><p>Your screen shows {s.hz} pictures a second. {WHY[how]}</p></div>
          </div>
        ) : (
          <div className="sr-head"><div><h4>How smooth is it on your computer?</h4><p>For about fifteen seconds NEXUS moves as it does every day: a long list, windows of glass, a picture in 3D, one tool after another. Every picture that reaches your screen is counted.</p></div></div>
        )}
        <div className="sr-go"><p>{still ? 'Animations are off: there is nothing to count. Turn them on under Appearance.' : 'Close games and films first, and leave the mouse alone.'}</p>{s && <GlassButton size="sm" variant="ghost" testId="smooth-copy" onClick={send}><CopyCheck size={15} /> Copy the numbers</GlassButton>}<GlassButton size="sm" variant="primary" disabled={still} testId="smooth-start" onClick={start}><Gauge size={15} /> {s ? 'Test again' : 'Start the test'}</GlassButton></div>
      </Group>
      {s && (
        <Group title="Part by part">
          {s.parts.map((p) => <div key={p.id} className="sr-part" data-how={judge(p, s.hz)} data-testid={`smooth-${p.id}`} style={{ '--at': p.kept } as React.CSSProperties}><strong>{WHAT[p.id]}</strong><span>{p.fps} of {s.hz}</span><i aria-hidden="true" /><small>{Math.round(p.kept * 100)}% in time, longest wait {p.longest} ms</small></div>)}
        </Group>
      )}
      {s && (
        <Group title="What would help">
          {tips.length ? tips.map((t) => <Row key={t.id} title={t.title} note={t.note} icon={<t.icon size={18} className="cy-ic" />}>{t.run && <button type="button" className="rw-btn" data-testid={`smooth-hint-${t.id}`} onClick={t.run}>{t.label}</button>}</Row>) : <p className="cy-none">{how === 'smooth' ? 'Nothing: it is as good as this screen can be.' : 'NEXUS sees nothing that would make it better. Something else may be using the computer: PC Analyzer shows what.'}</p>}
        </Group>
      )}
      {list.length > 1 && (
        <Group title="Before">
          {list.slice(1).map((x) => <Row key={x.at} title={`${least(x)} of ${x.hz} pictures a second`} note={`${new Date(x.at).toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}, ${x.theme}${x.battery ? ', on battery' : ''}`} icon={<Gauge size={18} className="cy-ic" />}><small className="sr-was">{SAYS[whole(x)]}</small></Row>)}
        </Group>
      )}
      {!s && <Group title="Your screen">{screens.length ? screens.map((x, i) => <Row key={i} title={`${x.name ?? 'Screen'}${x.here ? ', where NEXUS is' : ''}`} note={`${x.width} × ${x.height}`} icon={<Monitor size={18} className="cy-ic" />}><small className="sr-was">{x.hz} Hz{x.best > x.hz + 5 ? `, it can do ${x.best}` : ''}</small></Row>) : <Row title={shortCard(cardOf().name) || 'Graphics card'} note="Draws this window" icon={<Cpu size={18} className="cy-ic" />} />}</Group>}
    </>
  );
};
