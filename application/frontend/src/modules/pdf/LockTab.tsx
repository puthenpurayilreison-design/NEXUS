/** PDF Studio, Password: a copy that opens only with a password, or with limits; and one without, for who knows it. */
import React, { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, LockOpen } from 'lucide-react';
import { nexusRpc, NexusRpcError, stageWorkspaceFile } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { Group, SwitchRow } from '../../components/Rows';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { isPdf } from './doc';
import { ResultBar, type Made } from './ResultBar';
import { InkScene } from './InkScene';
import type { TabProps } from './types';
import '../../styles/pdf-write.css';

export const Secret: React.FC<{ value: string; onChange: (v: string) => void; label: string; testId: string; placeholder?: string; bad?: boolean; auto?: boolean }> = ({ value, onChange, label, testId, placeholder, bad, auto }) => {
  const [shown, setShown] = useState(false);
  return (
    <span className="pl-secret" data-bad={bad || undefined}>
      <input type={shown ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} autoFocus={auto} aria-label={label} placeholder={placeholder} maxLength={127} data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="nx-icon-btn" aria-label={shown ? 'Hide it' : 'Show it'} title={shown ? 'Hide it' : 'Show it'} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </span>
  );
};
/** What makes a password long to guess is above all its length. */
const strength = (p: string): { k: number; say: string } => { const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length, n = new Set(p).size, k = Math.min(1, (Math.min(p.length, n * 2) * (0.6 + kinds * 0.16)) / 18); return { k, say: !p ? '' : k < 0.4 ? 'Easy to guess' : k < 0.75 ? 'Fair' : 'Hard to guess' }; };

export const LockTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [file, setFile] = useState<{ name: string; path: string; locked: boolean; pages: number } | null>(null), [reading, setReading] = useState('');
  const [open, setOpen] = useState(''), [again, setAgain] = useState(''), [owner, setOwner] = useState(''), [may, setMay] = useState({ print: true, copy: true, change: true });
  const [wrong, setWrong] = useState(false), [busy, setBusy] = useState(false), [made, setMade] = useState<Made | null>(null);
  const take = useCallback((files: File[]) => {
    const f = files.find(isPdf);
    if (!f) { if (files.length) notify('Only a PDF file fits here.', 'error'); return; }
    setReading(f.name);
    void (async () => {
      try {
        const up = await stageWorkspaceFile(f);
        let locked = false, pages = 0;
        try { pages = (await nexusRpc<{ page_count: number }>('pdf_inspect', { staged_path: up.staged_path, display_name: f.name })).page_count; }
        catch (e) { if (e instanceof NexusRpcError && e.code === 'AUTH_ERROR') locked = true; else throw e; }
        setFile({ name: f.name, path: up.staged_path, locked, pages });
        setOpen(''); setAgain(''); setOwner(''); setMay({ print: true, copy: true, change: true }); setWrong(false); setMade(null);
      } catch (e) { notify(said(e, 'This PDF could not be read.'), 'error'); }
      setReading('');
    })();
  }, [notify]);
  useEffect(() => { if (incoming) take(incoming.files); }, [incoming, take]);
  useEffect(() => { setMade(null); setWrong(false); }, [open, again, owner, may]);

  if (!file) {
    return (
      <DropCard
        scene={<InkScene kind="lock" active={active && over === null} />}
        title={reading ? `Reading ${reading}` : 'Drop a PDF to lock it, or a locked one to open it'}
        text="With a password only who knows it can open the file. Everything happens on this computer."
        over={over !== null}
        onFiles={(l) => take(l.map((i) => i.file))}
        testId="pdf-lock-dropzone"
        inputTestId="pdf-lock-file-input"
        accept=".pdf,application/pdf"
        button="Choose a PDF"
      />
    );
  }
  const limits = !(may.print && may.copy && may.change), differ = again !== '' && again !== open, s = strength(open);
  const can = file.locked ? open.length > 0 : (open ? again === open : limits);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!can || busy) return;
    setBusy(true);
    try {
      const r = await nexusRpc<{ filename: string; output_path: string; output_bytes: number; summary: string }>(file.locked ? 'pdf_unlock' : 'pdf_lock', { source_path: file.path, display_name: file.name, ...(file.locked ? { password: open } : { open, owner, ...may }) });
      setMade({ path: r.output_path, name: r.filename, size: r.output_bytes, note: r.summary });
      onMade();
    } catch (x) { if (x instanceof NexusRpcError && x.code === 'AUTH_ERROR') setWrong(true); else notify(said(x, 'It did not work.'), 'error'); }
    setBusy(false);
  };
  return (
    <form className="pl nx-card" onSubmit={(e) => void run(e)} data-over={over !== null || undefined}>
      <div className="fw-bench-head">
        <h3>{file.locked ? 'Locked' : 'Not locked'}<small title={file.name}>{reading ? `Reading ${reading}` : file.name}</small></h3>
        <AddMore onFiles={(l) => take(l.map((i) => i.file))} testId="pdf-lock-file-input" accept=".pdf,application/pdf" label="Another PDF" multiple={false} />
      </div>
      <div className="pl-in">
        <i className="pl-ico" data-open={!file.locked || undefined}>{file.locked ? <Lock size={30} /> : <LockOpen size={30} />}</i>
        {file.locked ? (
          <div className="pd-field">
            <span>Its password</span>
            <Secret auto label="Password of this PDF" testId="unlock-password" value={open} onChange={setOpen} bad={wrong} />
            <small data-tone={wrong ? 'bad' : undefined} role={wrong ? 'alert' : undefined}>{wrong ? 'This is not the password of this PDF.' : 'NEXUS cannot open it without. With it you get a copy that opens freely.'}</small>
          </div>
        ) : (
          <>
            <div className="pd-field">
              <span>Password to open it{s.say && <em>{s.say}</em>}</span>
              <Secret label="Password to open it" testId="lock-password" value={open} onChange={setOpen} placeholder="At least a few words" />
              <i className="pl-meter" aria-hidden="true"><i style={{ transform: `scaleX(${s.k})` }} data-k={s.k < 0.4 ? 'low' : s.k < 0.75 ? 'mid' : 'high'} /></i>
              {open && <Secret label="The same password again" testId="lock-again" value={again} onChange={setAgain} placeholder="The same again" bad={differ} />}
              <small data-tone={differ ? 'bad' : undefined}>{differ ? 'The two are not the same.' : open ? 'If you forget it, nobody can open the copy, not even NEXUS. Keep the original.' : 'Leave it empty if everybody may read it.'}</small>
            </div>
            <Group title="Others may" note={limits ? 'Programs that keep to the rules respect this. It is no lock for who wants to get around it.' : undefined}>
              <SwitchRow title="Print it" on={may.print} onChange={(print) => setMay({ ...may, print })} testId="lock-print" />
              <SwitchRow title="Copy its text" on={may.copy} onChange={(copy) => setMay({ ...may, copy })} testId="lock-copy" />
              <SwitchRow title="Change it" on={may.change} onChange={(change) => setMay({ ...may, change })} testId="lock-change" />
            </Group>
            {limits && <div className="pd-field"><span>Password that lifts the limits</span><Secret label="Password that lifts the limits" testId="lock-owner" value={owner} onChange={setOwner} placeholder="Only if you want one" /></div>}
          </>
        )}
        {made ? <ResultBar made={made} look={look} notify={notify} testId="lock-result" /> : <GlassButton variant="primary" size="lg" type="submit" testId="lock-run" disabled={!can || busy} loading={busy}>{file.locked ? 'Save a copy without it' : 'Save a locked copy'}</GlassButton>}
      </div>
    </form>
  );
};
