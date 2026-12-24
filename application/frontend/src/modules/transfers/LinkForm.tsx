/** How the link is made: how long it lives, whether a password opens it, and which service keeps it. */
import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { Pick, Row, SwitchRow } from '../../components/Rows';
import { Tide } from '../../components/sea';
import { ITALIAN } from '../../utils/lang';
import { LIVES, type Status } from './model';

export interface Way { service: string; expiry: string; lock: boolean; password: string }
export const FIRST: Way = { service: 'auto', expiry: '24h', lock: false, password: '' };

/** Four words are easier to say on the phone than twenty letters, and as hard to guess here: every try costs a second and 128 MB. */
export const suggest = async (): Promise<string> => (await nexusRpc<{ password: string }>('vault_generate_password', { length: 20, lowercase: true, exclude_ambiguous: true, uppercase: false, digits: true, symbols: false, words: 4, language: ITALIAN ? 'it' : 'en' })).password;

export const LinkForm: React.FC<{ way: Way; onWay: (w: Way) => void; status: Status | null; ready: boolean; pixel: boolean; busy: boolean; stage: number | null; onSend: () => void; onStop: () => void; onKey: () => void; onError: (m: string) => void }> = ({ way, onWay, status, ready, pixel, busy, stage, onSend, onStop, onKey, onError }) => {
  const [shown, setShown] = useState(false);
  const put = (p: Partial<Way>) => onWay({ ...way, ...p }), short = way.lock && way.password.length < 8;
  const make = () => void suggest().then((password) => { put({ password, lock: true }); setShown(true); }, (e: unknown) => onError(e instanceof Error ? e.message : 'No password could be made.'));
  return (
    <form className="tr-form" onSubmit={(e) => { e.preventDefault(); if (ready && !short) onSend(); }}>
      {!pixel && (
        <div className="tr-life"><span>It lives for</span>
          <SegmentedGlassBar<string> ariaLabel="Link lifetime" size="sm" value={way.expiry} onChange={(expiry) => put({ expiry })} options={LIVES.map(([id, label]) => ({ id, label }))} />
        </div>
      )}
      <SwitchRow title="Lock with a password" note={way.lock ? 'Nobody on the way can read it, not even its name.' : undefined} on={way.lock} testId="transfers-lock" onChange={(lock) => (lock && !way.password ? make() : put({ lock }))} />
      {way.lock && (
        <div className="tr-pw">
          <span><KeyRound size={15} aria-hidden="true" /><input type={shown ? 'text' : 'password'} aria-label="Password" placeholder="At least 8 characters" autoComplete="off" spellCheck={false} value={way.password} data-testid="transfers-password" onChange={(e) => put({ password: e.target.value })} />
            <button type="button" className="nx-icon-btn" aria-label={shown ? 'Hide the password' : 'Show the password'} title={shown ? 'Hide' : 'Show'} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button></span>
          <button type="button" className="rw-btn" onClick={make} data-testid="transfers-make-password">Another</button>
          <small>{status && !status.opens_locked ? 'The page that opens it in a browser cannot be reached right now: whoever gets it needs NEXUS (Security, Open).' : 'It opens in any browser. NEXUS does not keep the password: note it, or it stays closed.'}</small>
        </div>
      )}
      <Row title="Service" note={pixel ? (status?.has_key ? 'With your account. It stays until you delete it.' : 'It needs a key of yours.') : undefined}>
        <Pick value={way.service} disabled={busy} aria-label="Service" onChange={(e) => put({ service: e.target.value })}>
          <option value="auto">Automatic</option><option value="litterbox">Litterbox</option><option value="pixeldrain">Pixeldrain</option>
        </Pick>
      </Row>
      {pixel && !status?.has_key
        ? <GlassButton type="button" onClick={onKey}>Add Pixeldrain key</GlassButton>
        : <GlassButton type="submit" variant="primary" disabled={!ready || !status || busy || short} testId="transfers-send">Create link</GlassButton>}
      {stage !== null && <div className="tr-reading"><span>Reading the files</span><Tide label="Reading the files" share={stage} /><button type="button" className="rw-btn" onClick={onStop}>Stop</button></div>}
      {status && !status.share_online && !way.lock && <small>The share page is offline. Links open the file directly.</small>}
    </form>
  );
};
