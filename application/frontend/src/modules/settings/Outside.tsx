/** Settings › App: what NEXUS does outside its window. The keys that open it from any program, its place in the menus of Windows,
 *  what it does with the computer while it works and while you play. */
import React, { useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';
import { Group, Pick, Row, SwitchRow } from '../../components/Rows';
import { useWhenDone } from '../../components/WhenDone';
import { WHAT, type Then } from '../../state/power';
import type { AppSettings } from '../../types/nexus';

type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
const FIRST = 'Ctrl+Alt+N';
const said = (e: unknown): string => (e instanceof Error ? e.message : 'That did not work.');
const OTHERS: Record<string, string> = { ' ': 'Space', PageUp: 'PageUp', PageDown: 'PageDown', Home: 'Home', End: 'End', Insert: 'Insert', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };

/** The key as Windows numbers it, so that it is the right one on every keyboard. */
function keyOf(e: KeyboardEvent): string | null {
  const n = e.keyCode;
  if ((n >= 65 && n <= 90) || (n >= 48 && n <= 57)) return String.fromCharCode(n);
  if (n >= 112 && n <= 135) return `F${n - 111}`;
  return OTHERS[e.key] ?? null;
}

const Keys: React.FC<{ value: string; onKeys: (keys: string) => void; off: boolean }> = ({ value, onKeys, off }) => {
  const [asking, setAsking] = useState(false), [held, setHeld] = useState(''), [wrong, setWrong] = useState('');
  useEffect(() => {
    if (!asking) return undefined;
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setAsking(false);
      const withThem = [e.metaKey && 'Win', e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean) as string[], key = keyOf(e);
      setHeld([...withThem, key].filter(Boolean).join('+'));
      if (!key || /^(Control|Alt|Shift|Meta|AltGraph)$/.test(e.key)) return undefined;
      if (withThem.length < 2 && !e.metaKey) return setWrong('Hold two of Ctrl, Alt, Shift and Windows with it.');
      // Ctrl and Alt together write a sign on many keyboards: with those keys nobody could write it any more.
      if (e.ctrlKey && e.altKey && e.key.length === 1 && e.key.toUpperCase() !== key && key.length === 1) return setWrong(`On your keyboard these keys write ${e.key}. Choose others.`);
      setAsking(false);
      onKeys([...withThem, key].join('+'));
      return undefined;
    };
    const away = () => setAsking(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('blur', away);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('blur', away); };
  }, [asking, onKeys]);
  const shown = asking ? held : value;
  return (
    <span className="st-keys">
      {asking && wrong && <small role="alert">{wrong}</small>}
      <button type="button" className="rw-btn" data-asking={asking || undefined} disabled={off} data-testid="settings-hotkey" onClick={() => { setHeld(''); setWrong(''); setAsking((a) => !a); }}>
        {shown ? shown.split('+').map((k) => <kbd key={k}>{k}</kbd>) : asking ? 'Press the keys' : 'Choose keys'}
      </button>
    </span>
  );
};

export const Outside: React.FC<{ settings: AppSettings; change: (p: Partial<AppSettings>) => void; onSaved: (s: AppSettings) => void; notify: Notify }> = ({ settings, change, onSaved, notify }) => {
  const [around, setAround] = useState<boolean | null>(null), { power, can, ask } = useWhenDone(notify);
  useEffect(() => void nexusRpc<{ around?: boolean }>('window_info').then((r) => setAround(Boolean(r.around)), () => setAround(false)), []);
  /** Shown at once; what Windows does not take goes back to how it was. */
  const save = (cmd: string, args: Record<string, unknown>, shown: Partial<AppSettings>, done?: string) => {
    onSaved({ ...settings, ...shown });
    void nexusRpc<AppSettings>(cmd, args).then((s) => { onSaved(s); if (done) notify(done, 'success'); }, (e) => { onSaved(settings); notify(said(e), 'error'); });
  };
  const keys = settings.hotkey ?? '', off = !around;
  return (
    <>
      <Group title="From any program" note={around === false ? 'These work in the Windows app.' : undefined} testId="settings-outside">
        <SwitchRow title="Open NEXUS with a few keys" note="The search opens, ready for a link, a sum or a page." on={Boolean(keys)} off={off} onChange={(on) => save('window_keys', { keys: on ? FIRST : '' }, { hotkey: on ? FIRST : '' }, on ? `${FIRST} opens NEXUS now.` : undefined)} testId="settings-hotkey-on" />
        {keys && <Row title="The keys" note="Click, then press them. Pressed again, they send NEXUS back." off={off}><Keys value={keys} off={off} onKeys={(k) => save('window_keys', { keys: k }, { hotkey: k }, `${k} opens NEXUS now.`)} /></Row>}
        <SwitchRow title="In the “Send to” menu" note="Right click on files or a folder, Send to, NEXUS." on={settings.send_to !== false} off={off} onChange={(on) => save('window_send_to', { on }, { send_to: on })} testId="settings-send-to" />
        <SwitchRow title="Offer what I copied" note="A link, files or a picture you copied elsewhere, when you come back here. Never the words of a text." on={settings.clipboard_offers !== false} off={off} onChange={(clipboard_offers) => change({ clipboard_offers })} testId="settings-clipboard" />
      </Group>
      <Group title="While NEXUS works">
        <SwitchRow title="Keep the computer awake" note="Until downloads, conversions and the rest are finished. The screen may go dark." on={settings.keep_awake !== false} onChange={(keep_awake) => change({ keep_awake })} testId="settings-awake" />
        {can.length > 0 && (
          <Row title="When everything is finished" note="For this time only, a minute after the last thing. It waits while you use the computer.">
            <Pick aria-label="When everything is finished" testId="settings-when-done" value={power.then} onChange={(e) => void ask(e.target.value as Then)}>
              {(['nothing', ...can] as Then[]).map((t) => <option key={t} value={t}>{WHAT[t].will}</option>)}
            </Pick>
          </Row>
        )}
      </Group>
      <Group title="While you play" note={around === false ? 'NEXUS notices games in the Windows app.' : 'When a game fills the screen. A film is not a game.'}>
        <SwitchRow title="Step back" note="Conversions use only the time your game leaves over, and NEXUS draws nothing behind it." on={settings.play_aside !== false} off={off} onChange={(play_aside) => change({ play_aside })} testId="settings-play-aside" />
        <SwitchRow title="Downloads wait" note="They go on by themselves when the game is over." on={Boolean(settings.play_downloads_wait)} off={off} onChange={(play_downloads_wait) => change({ play_downloads_wait })} testId="settings-play-wait" />
      </Group>
    </>
  );
};
