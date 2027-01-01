/** Virus Total: files, folders and this computer looked through for viruses, trojans and miners. The engine is `virus.rs`; parts in modules/virus/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AppWindow, CalendarClock, Check, Cog, Download, FileSearch, Fingerprint, FolderCog, HandHelping, KeyRound, Lock, Plug, Power, Puzzle, RotateCcw, ScanSearch, ShieldCheck, Square, Timer, type LucideIcon } from 'lucide-react';
import '../styles/security.css';
import '../styles/security-table.css';
import '../styles/virus.css';
import { copyTextToClipboard, formatBytes, nexusRpc } from '../api/client';
import { ConfirmDialog, GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { ProgressRing } from '../components/motionKit';
import { PageHead } from '../components/PageHead';
import { canPick, SwitchRow } from '../components/Rows';
import { useHandoff } from '../utils/handoff';
import { DropCard } from './files/DropCard';
import { asList, filesIn, usePageDrop, type Incoming } from './files/bench';
import { said, type Notify } from './files/JobList';
import { Detail, FACE } from './virus/Detail';
import { KeySheet } from './virus/KeySheet';
import { bring, many, tell, useJob, WORDS, type Job, type Place, type Row, type Way } from './virus/look';

const PLACE: Record<string, { label: string; text: string; icon: LucideIcon }> = {
  running: { label: 'Running now', text: 'And who works the processor and the graphics card', icon: Activity },
  startup: { label: 'Starts with Windows', text: 'Programs that come back at every start', icon: Power },
  tasks: { label: 'Planned tasks', text: 'Started by the clock, out of sight', icon: CalendarClock },
  services: { label: 'Services', text: 'They run without a window', icon: Cog },
  hooks: { label: 'Changes in Windows', text: 'Sign-in, addresses, exceptions of Defender', icon: Plug },
  temp: { label: 'Temporary folders', text: 'Where viruses land first', icon: Timer },
  downloads: { label: 'Downloads', text: 'Programs you have taken from the internet', icon: Download },
  appdata: { label: 'Hidden folders', text: 'Loose programs among the settings', icon: FolderCog },
  browsers: { label: 'Browser extensions', text: 'Those that did not come from the store', icon: Puzzle },
};
const ONLINE = 'nexus.virus.online';
const readOnline = () => { try { return localStorage.getItem(ONLINE) !== 'no'; } catch { return true; } };

/** A sheet of paper, and something in it that does not belong there. */
const Scene: React.FC = () => (
  <div className="fw-scene sx-scene" aria-hidden="true">
    <svg viewBox="0 0 240 200" width="240" height="200">
      <rect x="58" y="26" width="112" height="146" rx="13" className="sx-paper" />
      {[46, 60, 74, 88, 102, 116, 130, 144].map((y, i) => <rect key={y} x="72" y={y} width={[84, 66, 78, 58, 84, 70, 80, 46][i]} height="6" rx="3" className="sx-ink" />)}
      <circle cx="146" cy="104" r="42" className="vx-lens" />
      <g className="vx-bug" transform="translate(146 104)">
        <path d="M-17-9l-9-6M-18 1h-11M-16 10l-9 7M17-9l9-6M18 1h11M16 10l9 7M-5-17l-4-8M5-17l4-8" />
        <ellipse rx="14" ry="17" /><path d="M0-16V16M-13-5h26" />
      </g>
      <circle cx="146" cy="104" r="42" className="vx-rim" /><path d="M177 135l25 26" className="vx-grip" />
    </svg>
  </div>
);

const Tile: React.FC<{ p: Place }> = ({ p }) => {
  const { label, text, icon: Icon } = PLACE[p.id] ?? { label: p.id, text: '', icon: AppWindow };
  const said = p.state === 'looking' ? 'Looking' : p.state === 'done' ? (p.odd ? `${many(p.odd, 'thing')} to look at` : p.looked ? `${many(p.looked, 'thing')}, nothing strange` : 'Nothing there') : p.state === 'closed' ? p.why : p.state === 'none' ? 'Not on this computer' : text;
  return (
    <li data-state={p.state} data-odd={p.odd > 0 || undefined}>
      <i><Icon size={19} /></i>
      <span><b>{label}</b><small>{said}</small></span>
      {p.state === 'looking' ? <ProgressRing value={null} size={20} stroke={2.6} label="Looking" /> : p.state === 'done' && !p.odd ? <Check size={16} /> : p.odd > 0 ? <em>{p.odd}</em> : null}
    </li>
  );
};

/** One sentence for everything, and never more than is known. */
const verdict = (j: Job): { level: Row['level']; title: string; text: string } => {
  const n = (l: Row['level']) => j.rows.filter((r) => r.level === l && !r.binned).length, bad = n('danger'), odd = n('watch');
  const all = j.what === 'pc' ? 'this computer' : many(j.looked, 'file');
  if (bad) return { level: 'danger', title: bad === 1 ? 'One is dangerous' : `${bad} are dangerous`, text: `Do not open ${bad === 1 ? 'it' : 'them'}.${odd ? ` ${odd === 1 ? 'Another one needs' : `${odd} more need`} a look.` : ''}` };
  if (odd) return { level: 'watch', title: odd === 1 ? 'One needs a look' : `${odd} need a look`, text: 'Strange is not bad: open each one to see why, and decide.' };
  return { level: 'quiet', title: j.looked || j.what === 'pc' ? `Nothing found in ${all}` : 'There was nothing to look at', text: 'Nobody who was asked found anything. A virus that is new today can still get past everybody.' };
};

const List: React.FC<{ rows: Row[]; chosen: number | null; onChoose: (id: number) => void; rest: number }> = ({ rows, chosen, onChoose, rest }) => (
  <aside className="nx-card sf vx-list" aria-label="What was looked at" data-testid="vx-list">
    <ul>
      {rows.map((r) => {
        const Icon = FACE[r.level];
        return (
          <li key={r.id} className="sf-row" data-on={r.id === chosen || undefined} data-level={r.level} data-testid="vx-row">
            <button type="button" aria-current={r.id === chosen || undefined} title={r.line || r.path} onClick={() => onChoose(r.id)}>
              <span className="sf-thumb" style={{ width: 36, height: 36 }} aria-hidden="true"><Icon size={18} /></span>
              <span className="sf-text"><b>{r.name}</b><small>{r.binned ? 'In the Recycle Bin' : [WORDS[r.level].short, PLACE[r.place]?.label ?? r.place].filter(Boolean).join(', ')}</small></span>
              {r.virustotal?.state === 'waiting' ? <ProgressRing value={null} size={18} stroke={2.4} label="Waiting for VirusTotal" /> : <span />}
            </button>
          </li>
        );
      })}
    </ul>
    {rest > 0 && <p className="vx-rest">And {many(rest, 'file')} where nothing was found</p>}
  </aside>
);

type Part = 'files' | 'pc';
export const VirusTotal: React.FC<{ notify: Notify }> = ({ notify }) => {
  const job = useJob();
  const [part, setPart] = useState<Part>('files'), [over, setOver] = useState<string[] | null>(null), [way, setWay] = useState<Way | null>(null);
  const [online, setOnline] = useState(readOnline), [there, setThere] = useState(false), [keyOpen, setKeyOpen] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null), [asking, setAsking] = useState(false), [ask, setAsk] = useState<{ what: 'send' | 'bin'; r: Row } | null>(null), lastAsk = useRef(ask);
  if (ask) lastAsk.current = ask;
  const stop = useRef<AbortController | null>(null);
  useEffect(() => { void nexusRpc<{ there: boolean }>('virus_key').then((r) => setThere(r.there)).catch(() => undefined); }, []);
  // Coming back to the page, you are where the last look was.
  const first = useRef(true);
  useEffect(() => { if (first.current && job) { first.current = false; if (job.what) setPart(job.what); } }, [job]);
  const wrong = useCallback((e: unknown, other: string) => notify(said(e, other), 'error'), [notify]);

  const look = useCallback(async (items: { path: string; name?: string }[]) => {
    setPart('files'); setChosen(null);
    await tell('virus_check', { items, online });
  }, [online]);
  const add = useCallback(async (list: Incoming[]) => {
    if (!list.length || stop.current) return;
    if (list.length > 5000) return notify('These are more than 5,000 files. Use “Choose a folder”, which looks at them where they lie.', 'error');
    const c = new AbortController();
    stop.current = c;
    setPart('files'); setWay({ done: 0, of: list.length, share: 0 });
    try { await look(await bring(list, setWay, c.signal)); } catch (e) { if (!c.signal.aborted) wrong(e, 'The files could not be read.'); } finally { stop.current = null; setWay(null); }
    return undefined;
  }, [look, notify, wrong]);
  const folder = async () => {
    try {
      const r = await nexusRpc<{ path: string | null }>('window_pick_folder', { title: 'Which folder?', start: '', give: true });
      if (r.path) await look([{ path: r.path }]);
    } catch (e) { wrong(e, 'The folder could not be opened.'); }
  };
  const [picks, setPicks] = useState(false);
  useEffect(() => { let on = true; void canPick().then((y) => on && setPicks(y)); return () => { on = false; }; }, []);
  useHandoff('virus', (h) => {
    if (h.intent === 'pc') setPart('pc');
    else if (h.text) void look(h.text.split('\n').map((path) => ({ path }))).catch((e) => wrong(e, 'This could not be looked at.'));
    else if (h.files?.length) void add(asList(h.files));
  });
  usePageDrop((dt) => void filesIn(dt).then(({ list }) => add(list)), setOver);

  const act = async (cmd: string, args: Record<string, unknown>, other: string) => { try { await tell(cmd, args); } catch (e) { wrong(e, other); } };
  const sweep = () => { setChosen(null); void act('virus_sweep', { online }, 'The look could not begin.'); };
  const mine = job && job.what === part ? job : null, working = mine?.state === 'working', busy = Boolean(way) || job?.state === 'working';
  const order = useMemo(() => { const w = { danger: 0, watch: 1, unread: 2, quiet: 3 }; return [...(mine?.rows ?? [])].sort((a, b) => Number(a.binned) - Number(b.binned) || w[a.level] - w[b.level] || a.id - b.id); }, [mine]);
  const row = order.find((r) => r.id === chosen) ?? order[0] ?? null;
  const end = mine && mine.state !== 'working' && mine.state !== '' ? verdict(mine) : null;
  const Face = end ? FACE[end.level] : ScanSearch;
  const flip = (on: boolean) => { setOnline(on); try { localStorage.setItem(ONLINE, on ? 'yes' : 'no'); } catch { /* only for this time */ } };

  return (
    <div className="sx vx" data-testid="virus-module">
      <PageHead id="virus" note="Is this file safe to open? Is something hiding on this computer?">
        <div className="vx-tools">
          <SegmentedGlassBar<Part> layoutId="virus-part" size="sm" ariaLabel="What to look at" value={part} onChange={setPart} options={[{ id: 'files', label: 'Files', icon: <FileSearch className="w-3.5 h-3.5" />, testId: 'vx-part-files' }, { id: 'pc', label: 'This PC', icon: <AppWindow className="w-3.5 h-3.5" />, testId: 'vx-part-pc' }]} />
          <GlassButton size="sm" variant="ghost" onClick={() => setKeyOpen(true)} testId="vx-key-open"><KeyRound className="w-4 h-4" /> {there ? 'VirusTotal key' : 'Add the VirusTotal key'}</GlassButton>
        </div>
      </PageHead>

      {way ? (
        <section className="nx-card vx-now" aria-live="polite">
          <ProgressRing value={way.share * 100} size={54} stroke={4} label="Bringing the files in" />
          <div><h3>Bringing {many(way.of, 'file')} in</h3><p>{way.of > 1 ? `${way.done} of ${way.of}` : 'NEXUS looks at a copy. Yours stays as it is'}</p></div>
          <GlassButton size="sm" onClick={() => stop.current?.abort()}><Square className="w-4 h-4" /> Stop</GlassButton>
        </section>
      ) : mine && mine.state !== '' ? (
        <section className="nx-card vx-now" data-level={end?.level} aria-live="polite" data-testid="vx-verdict">
          {working ? <ProgressRing value={mine.of > 1 ? (mine.done / mine.of) * 100 : null} size={54} stroke={4} label={mine.stage} /> : <i><Face size={28} /></i>}
          <div>
            <h3>{working ? mine.stage : mine.state === 'stopped' && end!.level === 'quiet' ? 'Stopped before the end' : end!.title}</h3>
            <p>{working ? [mine.of > 1 && `${mine.done} of ${mine.of}`, mine.looked > 0 && `${many(mine.looked, 'file')} read`].filter(Boolean).join(', ') || 'One moment' : mine.state === 'stopped' ? `${many(mine.looked, 'file')} read, the rest was left out.` : end!.text}{mine.more && !working ? ' The folder has more than 20,000 files: only those were looked at.' : ''}</p>
          </div>
          {working ? <GlassButton size="sm" onClick={() => void act('virus_stop', {}, 'It could not be stopped.')} testId="vx-stop"><Square className="w-4 h-4" /> Stop</GlassButton>
            : part === 'pc' ? <GlassButton size="sm" variant="primary" disabled={busy} onClick={sweep}><RotateCcw className="w-4 h-4" /> Look again</GlassButton>
              : <GlassButton size="sm" variant="primary" onClick={() => void act('virus_clear', {}, 'The list could not be emptied.')} testId="vx-new"><FileSearch className="w-4 h-4" /> Look at others</GlassButton>}
        </section>
      ) : part === 'files' ? (
        <>
          <DropCard scene={<Scene />} title="Is it safe to open?" text="Drop anything: a program, a document, an archive, a whole folder. As large as you like. NEXUS looks inside without opening it, and asks others who know it." over={over !== null} folders={!picks} onFiles={(l) => void add(l)} testId="vx-drop">
            {picks && <div className="fw-drop-do"><GlassButton onClick={() => void folder()}>Choose a folder</GlassButton></div>}
          </DropCard>
          <ul className="sx-facts">
            {([[ShieldCheck, 'Here first', 'What it really is, who signed it, and what Windows Defender says'], [Fingerprint, 'Then its fingerprint', 'Others say whether they know it. The file stays with you'], [HandHelping, 'The file only if you say so', 'Sending it to VirusTotal asks for a yes every time']] as const).map(([Icon, title, text]) => <li key={title}><Icon size={22} /><b>{title}</b><span>{text}</span></li>)}
          </ul>
        </>
      ) : (
        <section className="nx-card vx-start">
          <div><h3>Look where they hide</h3><p>Nine places where viruses, trojans and miners settle down. Nothing is changed and nothing is deleted.</p></div>
          <GlassButton variant="primary" disabled={busy} onClick={sweep} testId="vx-sweep"><ScanSearch className="w-4 h-4" /> Look at this PC</GlassButton>
        </section>
      )}

      {part === 'pc' && <ul className="vx-places" data-testid="vx-places">{(mine?.places.length ? mine.places : Object.keys(PLACE).map((id): Place => ({ id, state: 'waiting', looked: 0, odd: 0, why: '' }))).map((p) => <Tile key={p.id} p={p} />)}</ul>}
      {!way && (!mine || mine.state === '') && (
        <section className="nx-card vx-online"><SwitchRow title="Ask others too" note={online ? 'Only the fingerprint is sent, never the file or its name. CIRCL is always asked, VirusTotal when you have a key' : 'Nothing leaves this computer'} on={online} onChange={flip} testId="vx-online" /></section>
      )}

      {row && mine && !way && (
        <div className="xb">
          <List rows={order} chosen={row.id} onChoose={setChosen} rest={Math.max(0, mine.what === 'files' ? mine.looked - mine.rows.length : 0)} />
          <div className="xb-view">
            <Detail key={row.id} r={row} job={mine} keyThere={there} busy={asking} onKey={() => setKeyOpen(true)}
              onAsk={() => { setAsking(true); void act('virus_ask', { id: row.id }, 'VirusTotal could not be asked.').finally(() => setAsking(false)); }}
              onSend={() => setAsk({ what: 'send', r: row })} onBin={() => setAsk({ what: 'bin', r: row })}
              onShow={() => void nexusRpc('virus_show', { id: row.id }).catch((e) => wrong(e, 'The folder could not be opened.'))}
              onCopy={() => void copyTextToClipboard(row.sha256).then((ok) => notify(ok ? 'Fingerprint copied' : 'It could not be copied', ok ? 'success' : 'error'))} />
          </div>
        </div>
      )}
      <p className="vx-thanks"><Lock size={13} /><span>NEXUS is not made by VirusTotal. The list of known files is <a href="https://www.circl.lu/services/hashlookup/" target="_blank" rel="noreferrer">CIRCL hashlookup</a>.</span></p>

      <KeySheet open={keyOpen} there={there} notify={notify} onClose={() => setKeyOpen(false)} onChanged={setThere} />
      <ConfirmDialog
        open={ask !== null}
        danger={lastAsk.current?.what === 'bin'}
        title={lastAsk.current?.what === 'bin' ? 'Move it to the Recycle Bin?' : 'Send this file to VirusTotal?'}
        message={lastAsk.current?.what === 'bin' ? `${lastAsk.current.r.name} goes to the Recycle Bin, where you can get it back. Close the program first if it is running.` : `${lastAsk.current?.r.name ?? ''}, ${formatBytes(lastAsk.current?.r.size ?? 0)}. Those who work with VirusTotal can read it and keep it, and it cannot be taken back. Do not send documents, photos or anything with your data in it.`}
        confirmLabel={lastAsk.current?.what === 'bin' ? 'Move it' : 'Send it'}
        confirmTestId="vx-yes"
        onCancel={() => setAsk(null)}
        onConfirm={() => { const a = ask; setAsk(null); if (a) void act(a.what === 'bin' ? 'virus_bin' : 'virus_send', { id: a.r.id, confirmed: true }, a.what === 'bin' ? 'It could not be moved.' : 'It could not be sent.'); }}
      />
    </div>
  );
};
