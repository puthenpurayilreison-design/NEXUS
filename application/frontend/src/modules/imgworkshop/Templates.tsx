/** Poster Studio: the sheet with the posters to start from. */
import React, { useEffect, useRef, useState } from 'react';
import { GlassModal } from '../../components/GlassUI';
import { preview, TEMPLATES, type Template } from './templates';

export const Templates: React.FC<{ open: boolean; sizes: readonly { id: string; label: string; w: number; h: number }[]; onClose: () => void; onPick: (t: Template) => void }> = ({ open, sizes, onClose, onPick }) => {
  const box = useRef<HTMLUListElement>(null), [done, setDone] = useState(0);
  useEffect(() => {
    if (!open) return undefined;
    let off = false;
    // One after the other: the sheet opens at once and fills up.
    void (async () => {
      for (const t of TEMPLATES) {
        await new Promise((r) => requestAnimationFrame(r));
        const s = sizes.find((x) => x.id === t.size)!, c = await preview(t, s.w, s.h, 440).catch(() => null);
        if (off) return;
        const at = box.current?.querySelector(`[data-template="${t.id}"]`);
        if (c && at && at.firstChild !== c) { at.replaceChildren(c); setDone((n) => n + 1); }
      }
    })();
    return () => { off = true; };
  }, [open, sizes]);
  return (
    <GlassModal open={open} title="Start from a template" subtitle="Every word, colour and photo can be changed. Undo brings back what was there." onClose={onClose} maxWidth="max-w-5xl" testId="iw-templates">
      <ul ref={box} className="iw-templates" data-drawn={done}>
        {TEMPLATES.map((t) => { const s = sizes.find((x) => x.id === t.size)!; return (
          <li key={t.id}><button type="button" data-testid={`iw-template-${t.id}`} onClick={() => onPick(t)}><i data-template={t.id} style={{ aspectRatio: `${s.w} / ${s.h}` }} /><span><b>{t.name}</b><small>{s.label}</small></span></button></li>
        ); })}
      </ul>
    </GlassModal>
  );
};
