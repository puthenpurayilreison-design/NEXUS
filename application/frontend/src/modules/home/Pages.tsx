/** The pages of Home, and a new one. */
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { MOST_PAGES, page, STARTS, type HomePage } from './board';
import { iconOf } from './icons';
import { change, goTo } from './store';

export const Pages: React.FC<{ pages: HomePage[]; at: string; editing: boolean; onNew: () => void }> = ({ pages, at, editing, onNew }) => {
  const [open, setOpen] = useState(false);
  if (pages.length < 2 && !editing) return null;
  return (
    <nav className="home-pages" aria-label="Pages of Home" data-testid="home-pages">
      {pages.length > 1 && <SegmentedGlassBar<string> layoutId="home-pages" size="sm" ariaLabel="Pages of Home" value={at} onChange={goTo} options={pages.map((p) => { const I = iconOf(p.icon); return { id: p.id, label: p.name, icon: <I className="w-3.5 h-3.5" />, testId: `home-page-${p.icon}` }; })} />}
      {editing && pages.length < MOST_PAGES && <button type="button" className="hx-pill" onClick={() => setOpen(true)} data-testid="home-page-new"><Plus size={15} /> New page</button>}
      <GlassModal open={open} title="A new page of Home" subtitle="What should be on it at first? Everything can be changed later." onClose={() => setOpen(false)} maxWidth="max-w-2xl" testId="home-starts" unsaved={false}>
        <div className="hs-starts" data-large>
          {STARTS.map((s) => {
            const I = iconOf(s.icon);
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`start-${s.id}`}
                onClick={() => {
                  const p = page(s.id === 'empty' ? 'New page' : s.name, s.icon, s.items(), s.look);
                  change((h) => ({ ...h, pages: [...h.pages, p], at: p.id }));
                  setOpen(false);
                  onNew();
                }}
              >
                <I size={20} /><span><strong>{s.name}</strong><small>{s.text}</small></span>
              </button>
            );
          })}
        </div>
      </GlassModal>
    </nav>
  );
};
