/** Virus Total › the key of VirusTotal: where it comes from, and the field for it. It is kept with the other keys, closed by Windows. */
import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { nexusRpc, openExternalUrl } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';

export const KeySheet: React.FC<{ open: boolean; there: boolean; notify: Notify; onClose: () => void; onChanged: (there: boolean) => void }> = ({ open, there, notify, onClose, onChanged }) => {
  const [key, setKey] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  useEffect(() => { if (open) { setKey(''); setBad(''); } }, [open]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setBad('');
    try {
      await nexusRpc('virus_key_save', { key });
      setKey('');
      onChanged(true); onClose();
      notify('VirusTotal accepts the key', 'success');
    } catch (x) { setBad(said(x, 'The key could not be saved.')); } finally { setBusy(false); }
  };
  const drop = async () => {
    try { await nexusRpc('virus_key_delete'); onChanged(false); onClose(); } catch (x) { setBad(said(x, 'The key could not be taken away.')); }
  };
  return (
    <GlassModal open={open} title="Your VirusTotal key" subtitle="Free for your own use: 4 questions a minute, 500 a day" onClose={onClose} maxWidth="max-w-md" testId="vx-key">
      <form className="vx-key" onSubmit={(e) => void save(e)}>
        <ol>
          <li>Make a free account on virustotal.com, or sign in.</li>
          <li>Press your name at the top right, then “API key”.</li>
          <li>Copy the key and paste it here.</li>
        </ol>
        <GlassButton size="sm" onClick={() => openExternalUrl('https://www.virustotal.com/gui/my-apikey')}><ExternalLink className="w-4 h-4" /> Open virustotal.com</GlassButton>
        <label className="pd-field" data-wide="true"><span>Key</span><input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={there ? 'There is one already. A new one takes its place' : '64 letters and numbers'} autoComplete="off" spellCheck={false} data-testid="vx-key-field" /></label>
        {bad && <p className="vx-bad" role="alert">{bad}</p>}
        <footer>
          {there && <GlassButton variant="ghost" onClick={() => void drop()}>Take the key away</GlassButton>}
          <GlassButton type="submit" variant="primary" loading={busy} disabled={!key.trim()} testId="vx-key-save">Save</GlassButton>
        </footer>
        <small>NEXUS is not made by VirusTotal and has nothing to do with them: it only asks them.</small>
      </form>
    </GlassModal>
  );
};
