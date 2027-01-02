/** Virus Total › one file: what NEXUS saw in it, who else was asked and what they said, and what can be done with it. */
import React, { useState } from 'react';
import { BadgeCheck, BadgeX, CircleAlert, CircleCheck, CloudUpload, Copy, ExternalLink, FolderOpen, Globe, Info, KeyRound, LibraryBig, OctagonAlert, ShieldCheck, ShieldQuestion, Trash2, CircleHelp, RotateCcw, Undo2, UserCheck, type LucideIcon } from 'lucide-react';
import { formatBytes, openExternalUrl } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { Busy } from '../../components/sea';
import { LANG } from '../../utils/lang';
import { hitsOf, MOST_SENT, titleOf, type Job, type Level, type Row, type Sign } from './look';
import { InsideCard } from './InsideCard';
import { Ending } from './scenes';
import { THREATS } from './threats';

export const FACE: Record<Level, LucideIcon> = { danger: OctagonAlert, watch: CircleHelp, unread: ShieldQuestion, quiet: ShieldCheck };
const SIGN: Record<Sign['weight'], LucideIcon> = { bad: OctagonAlert, odd: CircleHelp, note: Info };

const Who: React.FC<{ icon: LucideIcon; who: string; tone?: 'bad' | 'odd' | 'good'; children: React.ReactNode; end?: React.ReactNode }> = ({ icon: Icon, who, tone, children, end }) => (
  <li data-tone={tone}><Icon size={18} /><div><b>{who}</b><span>{children}</span></div>{end}</li>
);

const Virustotal: React.FC<{ r: Row; keyThere: boolean; onAsk: () => void; onAgain: () => void; onKey: () => void; busy: boolean }> = ({ r, keyThere, onAsk, onAgain, onKey, busy }) => {
  const [all, setAll] = useState(false), v = r.virustotal;
  const ask = (label: string) => <GlassButton size="sm" loading={busy} onClick={onAsk} testId="vx-ask">{label}</GlassButton>;
  if (r.sent !== null || v?.state === 'waiting') return <Who icon={Globe} who="VirusTotal" end={<Busy size={18} />}>{r.sent === null ? 'Asking' : r.sent < r.size ? `Sending, ${formatBytes(r.sent)} of ${formatBytes(r.size)}` : 'They have it. Their antiviruses are looking, which takes some minutes'}</Who>;
  if (!v && !r.sha256 && !r.size) return <Who icon={Globe} who="VirusTotal">There is no file to ask about</Who>;
  if (!v) return <Who icon={Globe} who="VirusTotal" end={keyThere ? ask('Ask') : <GlassButton size="sm" onClick={onKey}><KeyRound className="w-4 h-4" /> Add the key</GlassButton>}>{keyThere ? 'Not asked about this one yet' : 'More than 70 antiviruses at once, with a free key'}</Who>;
  if (v.state !== 'known') return <Who icon={Globe} who="VirusTotal" end={v.state === 'key' ? <GlassButton size="sm" onClick={onKey}>Change the key</GlassButton> : v.state === 'unknown' ? undefined : ask('Ask again')}>{v.why}.</Who>;
  const hits = hitsOf(v), months = v.at ? Math.floor((Date.now() / 1000 - v.at) / 2_629_800) : 0, again = keyThere && (months > 0 || v.fresh);
  return (
    <>
      <Who icon={Globe} who="VirusTotal" tone={hits && r.level === 'danger' ? 'bad' : hits ? 'odd' : 'good'} end={<span className="vx-ends">{again && <GlassButton size="sm" onClick={onAgain} testId="vx-again"><RotateCcw className="w-4 h-4" /> Look again</GlassButton>}{v.link && <button type="button" className="nx-icon-btn" aria-label="Open the report on virustotal.com" title="Open the report on virustotal.com" onClick={() => openExternalUrl(v.link)}><ExternalLink size={16} /></button>}</span>}>
        {hits ? `${hits} of ${v.of} antiviruses say it is bad` : `None of ${v.of} antiviruses found anything`}{v.at ? `. Last look ${new Date(v.at * 1000).toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' })}${months > 1 ? `, ${months} months ago: they may know more today` : ''}` : ''}{v.why ? `. ${v.why}` : ''}
        <i className="vx-bar" aria-hidden="true"><em data-soft={r.level !== 'danger' || undefined} style={{ width: `${v.of ? (hits / v.of) * 100 : 0}%` }} /></i>
      </Who>
      {v.names.length > 0 && (
        <li className="vx-names">
          <ul>{(all ? v.names : v.names.slice(0, 4)).map(([who, what]) => <li key={who}><b>{who}</b><span>{what || 'Bad'}</span></li>)}</ul>
          {v.names.length > 4 && <button type="button" className="vx-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Fewer' : `All ${v.names.length}`}</button>}
        </li>
      )}
    </>
  );
};

export const Detail: React.FC<{ r: Row; job: Job; keyThere: boolean; busy: boolean; onAsk: () => void; onAgain: () => void; onUnlock: (password: string) => Promise<string>; onKey: () => void; onSend: () => void; onShow: () => void; onBin: () => void; onCopy: () => void; onTrust: (on: boolean) => void }> = ({ r, job, keyThere, busy, onAsk, onAgain, onUnlock, onKey, onSend, onShow, onBin, onCopy, onTrust }) => {
  const file = r.path !== '' && r.size > 0;
  const can = (r.level === 'danger' || r.level === 'watch') && file && !r.copy && !r.binned && r.place !== 'hooks' && r.place !== 'browsers';
  const l = r.listed, t = r.threat ? THREATS[r.threat] : null;
  return (
    <div className="vx-one" data-level={r.level} data-testid="vx-detail">
      <section className="nx-card vx-head">
        <Ending level={r.level} safe={r.safe} unwanted={r.threat !== null && r.level === 'watch'} size={88} />
        <div>
          <small>{titleOf(r)}</small>
          <h3>{r.name}</h3>
          <p>{[r.kind, file ? formatBytes(r.size) : ''].filter(Boolean).join(', ')}</p>
          {r.why && !r.binned && <p className="vx-why">{r.why}.</p>}
          {(r.line || (!r.copy && r.path)) && <code>{r.line || r.path}</code>}
        </div>
      </section>
      {t && <section className="nx-card vx-threat" data-testid="vx-threat"><i><t.icon size={24} /></i><div><h4>{t.name}</h4><p>{t.text}</p></div></section>}
      <section className="nx-card vx-part">
        <h4>What NEXUS saw</h4>
        {r.signs.length ? <ul className="vx-signs">{r.signs.map((s) => { const I = SIGN[s.weight]; return <li key={s.text} data-weight={s.weight}><I size={16} /><span>{s.text}.</span></li>; })}</ul>
          : <p className="vx-calm"><CircleCheck size={16} />{r.wrong ? `${r.wrong}.` : 'Nothing strange in the file itself.'}</p>}
      </section>
      {r.inside && <InsideCard i={r.inside} onUnlock={onUnlock} />}
      <section className="nx-card vx-part">
        <h4>Who was asked</h4>
        <ul className="vx-who">
          {r.seal && <Who icon={r.seal.state === 'broken' ? BadgeX : BadgeCheck} who="Signature" tone={r.seal.state === 'good' ? 'good' : r.seal.state === 'broken' ? 'bad' : undefined}>{r.seal.state === 'good' ? `Signed by ${r.seal.by || 'somebody Windows trusts'}, and not changed since` : r.seal.state === 'stranger' ? `Signed by ${r.seal.by || 'somebody'}, whom Windows does not trust` : r.seal.state === 'broken' ? 'Changed after it was signed' : 'Nobody signed it'}</Who>}
          <Who icon={ShieldCheck} who="Windows Defender" tone={r.defender ? (r.level === 'danger' ? 'bad' : 'odd') : job.defender === 'clean' || job.defender === 'found' ? 'good' : undefined}>{r.defender ? `Calls it ${r.defender}` : job.defender === 'clean' || job.defender === 'found' ? (job.what === 'pc' && r.place !== 'downloads' && r.place !== 'temp' && job.state !== 'done' ? 'Has not got to it yet' : 'Found nothing') : job.defender_why || 'Not asked yet'}</Who>
          {l && l.state !== 'failed' && <Who icon={LibraryBig} who="List of known files (CIRCL)" tone={l.state === 'bad' ? 'bad' : l.state === 'known' ? 'good' : undefined}>{l.state === 'bad' ? 'Known, and known to be bad' : l.state === 'known' ? `Known${l.name ? ` as ${l.name}` : ''}. That says what it is, not that it is good` : 'Not in the list, as most small programs'}</Who>}
          <Virustotal r={r} keyThere={keyThere} onAsk={onAsk} onAgain={onAgain} onKey={onKey} busy={busy} />
        </ul>
      </section>
      <div className="vx-do">
        {keyThere && file && !r.binned && r.sent === null && r.virustotal?.state === 'unknown' && <GlassButton variant="primary" disabled={r.size > MOST_SENT} title={r.size > MOST_SENT ? 'VirusTotal takes files up to 650 MB' : undefined} onClick={onSend} testId="vx-send"><CloudUpload className="w-4 h-4" /> Send it to VirusTotal</GlassButton>}
        {can && <GlassButton variant="danger" onClick={onBin} testId="vx-bin"><Trash2 className="w-4 h-4" /> Move to the Recycle Bin</GlassButton>}
        {(r.level === 'danger' || r.level === 'watch') && file && !r.binned && <GlassButton onClick={() => onTrust(true)} testId="vx-trust"><UserCheck className="w-4 h-4" /> I know it, trust it</GlassButton>}
        {r.trusted && <GlassButton onClick={() => onTrust(false)} testId="vx-untrust"><Undo2 className="w-4 h-4" /> Trust it no more</GlassButton>}
        {file && !r.copy && !r.binned && <GlassButton onClick={onShow}><FolderOpen className="w-4 h-4" /> Show in its folder</GlassButton>}
        {r.sha256 && <GlassButton variant="ghost" onClick={onCopy}><Copy className="w-4 h-4" /> Copy the fingerprint</GlassButton>}
      </div>
      {r.level !== 'quiet' && r.copy && <p className="vx-hint"><CircleAlert size={15} />This is a copy. The file itself is still where you took it from.</p>}
    </div>
  );
};
