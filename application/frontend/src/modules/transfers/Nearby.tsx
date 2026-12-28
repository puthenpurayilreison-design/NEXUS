/** Files to and from a phone on the same Wi-Fi: it scans a code, nothing to install, nothing over the internet (nexus-core/src/nearby.rs). */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Copy, ExternalLink, FolderOpen, Smartphone } from 'lucide-react';
import { formatBytes, nexusRpc, openOutputFile, revealOutputFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { nextActions } from '../../components/NextSteps';
import { Group, Row } from '../../components/Rows';
import { Tide } from '../../components/sea';
import { ITALIAN } from '../../utils/lang';
import { asLink } from '../../utils/links';
import type { Notify } from '../media/actions';
import { stageAll, type Picked } from './model';
import { poll } from '../../utils/poll';

interface State {
  open: boolean; url: string | null; svg: string | null; problem: string | null; addresses: string[]; closes_in: number; text: string;
  seen: { name: string; here: boolean } | null;
  files: { id: string; name: string; size: number; given: number }[];
  came: { id: string; name: string; size: number | null; done: number; state: 'coming' | 'here' | 'failed'; error: string | null; path: string }[];
  said: { text: string; at: number }[];
}
const said = (e: unknown, or: string) => (e instanceof Error ? e.message : or);
/** Where what comes in lands: a folder of the person, in their language. */
const FOLDER = ITALIAN ? 'Dal telefono' : 'From my phone';

export const Nearby: React.FC<{ list: Picked[]; name: string; notify: Notify; copy: (text: string, what?: string) => Promise<void> }> = ({ list, name, notify, copy }) => {
  const [s, setS] = useState<State | null>(null), [host, setHost] = useState(0), [text, setText] = useState(''), [stage, setStage] = useState<number | null>(null), [help, setHelp] = useState(false);
  const stop = useRef<AbortController | null>(null), open = Boolean(s?.open), touched = useRef(false);
  // It goes on while another tool is open: coming back finds it as it was.
  useEffect(() => { void nexusRpc<State>('nearby_state').then((n) => { setS(n); if (n.open) setText(n.text); }, () => setS({ open: false } as State)); return () => stop.current?.abort(); }, []);
  useEffect(() => {
    if (!open) return undefined;
    let here = true;
    const look = () => nexusRpc<State>('nearby_state', { host });
    void look().then((n) => { if (here) setS(n); }, () => undefined);
    const stop = poll(900, () => (document.hidden ? Promise.reject(new Error('hidden')) : look()), setS);
    return () => { here = false; stop(); };
  }, [open, host]);

  const put = useCallback(async (files: Picked[], words: string) => {
    stop.current?.abort();
    const ctrl = (stop.current = new AbortController());
    try {
      if (files.some((p) => !p.path)) setStage(0);
      const items = await stageAll(files, setStage, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setS(await nexusRpc<State>('nearby_open', { items, name, text: words, folder: FOLDER }));
    } catch (e) {
      if (!ctrl.signal.aborted) notify(said(e, 'It could not be opened.'), 'error');
    } finally {
      if (stop.current === ctrl) { stop.current = null; setStage(null); }
    }
  }, [notify, name]);
  // While it is open, what is added or taken out on the left changes on the phone too.
  const keys = list.map((p) => p.key).join();
  useEffect(() => {
    if (!open) { touched.current = false; return undefined; }
    if (!touched.current) { touched.current = true; return undefined; }
    const t = window.setTimeout(() => void put(list, text.trim()), 500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, text, name, open]);

  const close = async () => { stop.current?.abort(); try { setS(await nexusRpc<State>('nearby_close')); } catch (e) { notify(said(e, 'It could not be closed.'), 'error'); } };
  const here = s?.seen?.here, taken = (s?.files ?? []).filter((f) => f.given >= f.size).length, going = here ? (s?.files ?? []).find((f) => f.given > 0 && f.given < f.size) : undefined;
  // Whether it is open already is known in a moment: until then nothing that would jump away.
  if (!s) return <div className="tr-near" data-testid="nearby" aria-busy="true" />;
  if (!open) {
    return (
      <div className="tr-near" data-testid="nearby">
        <div className="tr-near-shut">
          <span className="tr-near-art" aria-hidden="true"><Smartphone strokeWidth={1.4} /><i /><i /><i /></span>
          <strong>From this computer to a phone, and back</strong>
          <p>The phone scans a code with its camera and opens a page: it takes what you put here, and sends photos and files to you. Both on the same Wi-Fi, at full speed, with nothing to install and nothing over the internet.</p>
          <GlassButton variant="primary" loading={stage !== null} testId="nearby-open" onClick={() => void put(list, text.trim())}>{list.length ? `Show the code for ${list.length === 1 ? 'this file' : `${list.length} files`}` : 'Show the code'}</GlassButton>
          <small>Open only while you need it. It closes by itself after 20 minutes.</small>
        </div>
      </div>
    );
  }
  return (
    <div className="tr-near" data-testid="nearby" data-open="true">
      <Group title="Scan it with the phone" end={<button type="button" className="rw-btn" data-testid="nearby-close" onClick={() => void close()}>Close</button>}>
        <div className="tr-near-code">
          {s.svg ? <img alt="Code to scan with the camera of the phone" data-testid="nearby-qr" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.svg)}`} /> : <span className="tr-near-wait">{s.problem ?? 'Opening'}</span>}
          <div>
            <p data-here={here || undefined} data-testid="nearby-seen"><i aria-hidden="true" />{here ? `${s.seen!.name} is here` : s.seen ? `${s.seen.name} was here` : 'Waiting for a phone'}</p>
            {s.files.length > 0 && <small>{taken ? `${taken} of ${s.files.length} taken` : `${s.files.length} ${s.files.length === 1 ? 'file' : 'files'} to take`}</small>}
            {going && <><small>It is taking {going.name.split('/').pop()}</small><Tide label={`Taking ${going.name}`} share={going.given / going.size} /></>}
            {stage !== null && <Tide label="Reading the files" share={stage} />}
            <button type="button" className="vt-link" onClick={() => setHelp(!help)} aria-expanded={help}>The phone does not open it</button>
          </div>
        </div>
        {help && (
          <ul className="tr-near-help">
            <li>Phone and computer have to be on the same Wi-Fi: not on mobile data, not in a guest network.</li>
            <li>The first time Windows asks whether NEXUS may be reached from private networks: allow it.</li>
            {s.addresses.length > 1 && <li>This computer has {s.addresses.length} addresses. <button type="button" className="vt-link" data-testid="nearby-other" onClick={() => setHost((h) => (h + 1) % s.addresses.length)}>Try the next one</button></li>}
            {s.url && <li>Or type it in the browser of the phone: <button type="button" className="vt-link tr-near-url" title="Copy" onClick={() => void copy(s.url!, 'Address copied')}>{s.url}</button></li>}
          </ul>
        )}
      </Group>
      <label className="tr-near-text"><span>A text or a link for the phone</span><textarea rows={2} value={text} maxLength={20000} data-testid="nearby-text" placeholder="It appears there at once" onChange={(e) => setText(e.target.value)} /></label>
      {(s.came.length > 0 || s.said.length > 0) && (
        <Group title="From the phone" testId="nearby-came">
          {s.said.map((w) => { const link = asLink(w.text); return (
            <Row key={w.at} title={<span className="tr-near-said">{w.text}</span>}>
              {link && <a className="rw-btn" href={link} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open</a>}
              <button type="button" className="rw-btn" onClick={() => void copy(w.text, 'Text copied')}><Copy size={14} /> Copy</button>
            </Row>
          ); })}
          {s.came.map((c) => (
            <div className="tr-job" key={c.id} data-status={c.state}>
              <Row title={c.name} note={c.state === 'coming' ? `${formatBytes(c.done)}${c.size ? ` of ${formatBytes(c.size)}` : ''}` : c.state === 'failed' ? undefined : formatBytes(c.done)}>
                {c.state === 'here' && <>
                  <button type="button" className="rw-btn" onClick={() => void openOutputFile(c.path).catch(() => notify('The file is not there any more.', 'error'))}>Open</button>
                  <ActionMenu label={`More for ${c.name}`} actions={[{ id: 'show', label: 'Show in its folder', icon: FolderOpen, run: () => void revealOutputFile(c.path).then((ok) => ok || notify('The file is not there any more.', 'error')) }, ...nextActions({ path: c.path, name: c.name, size: c.done }, 'transfers', notify)]} />
                </>}
              </Row>
              {c.state === 'coming' && <div className="tr-progress"><Tide label={`Receiving ${c.name}`} share={c.size ? c.done / c.size : null} /></div>}
              {c.error && <small className="tr-wrong">{c.error}</small>}
            </div>
          ))}
        </Group>
      )}
      <p className="tr-near-foot"><ArrowDownToLine size={14} aria-hidden="true" /> What the phone sends lands in “{FOLDER}”, among your downloads.</p>
    </div>
  );
};
