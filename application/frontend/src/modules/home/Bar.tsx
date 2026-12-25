/** Under the page while it is arranged: the four ways to put it in order, seen at once, and what else can be done. */
import React from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Boxes, LayoutGrid, Layers3, Plus, Redo2, Settings2, Shrink, Sparkles, TrendingUp, Undo2 } from 'lucide-react';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { isMotionDisabled } from '../../utils/motion';
import { redo, undo, useHomeStore } from './store';
import type { Way } from './tidy';
import { liquidRef } from '../../utils/liquid';

const glass = liquidRef({ edge: 20, bend: 58, blur: 5, split: 0.08 });

export const WAYS: { id: Way; label: string; text: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'best', label: 'Best fit', text: 'No holes, straight edges, what matters most at the top', icon: Sparkles },
  { id: 'used', label: 'Most used', text: 'What you use most at the top', icon: TrendingUp },
  { id: 'small', label: 'Compact', text: 'As much as possible without scrolling', icon: Shrink },
  { id: 'topic', label: 'By topic', text: 'Time, your things, this computer, tools and files', icon: Layers3 },
];

export const Bar: React.FC<{ editing: boolean; ordering: boolean; way: Way; onWay: (w: Way) => void; onOrder: () => void; onAdd: () => void; onPage: () => void; onDone: () => void }> = ({ editing, ordering, way, onWay, onOrder, onAdd, onPage, onDone }) => {
  const past = useHomeStore((s) => s.past), future = useHomeStore((s) => s.future), still = isMotionDisabled();
  return createPortal(
    <motion.div
      className="hw-dock"
      initial={still ? false : { opacity: 0, y: 26 }}
      animate={{ opacity: 1, y: 0 }}
      exit={still ? undefined : { opacity: 0, y: 18, transition: { duration: 0.14 } }}
      transition={still ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }}
    >
      {ordering && (
        <div ref={glass} className="hw-bar nexus-floating-surface" role="group" aria-label="How to put it in order" data-testid="home-ways">
          <SegmentedGlassBar<Way> layoutId="home-way" size="sm" ariaLabel="How to put it in order" value={way} onChange={onWay} options={WAYS.map((w) => ({ id: w.id, label: w.label, icon: <w.icon className="w-3.5 h-3.5" />, testId: `home-way-${w.id}` }))} />
          {!editing && <><GlassButton size="sm" variant="ghost" disabled={!past} onClick={undo} testId="home-undo"><Undo2 className="w-4 h-4" /> Undo</GlassButton><GlassButton size="sm" variant="primary" onClick={onDone} testId="home-way-done">Done</GlassButton></>}
        </div>
      )}
      {editing && (
        <div ref={glass} className="hw-bar nexus-floating-surface" role="toolbar" aria-label="Customize Home">
          <GlassButton size="sm" variant="secondary" onClick={onAdd} testId="widget-add"><Plus className="w-4 h-4" /> Widgets</GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={onOrder} testId="widget-order"><Boxes className="w-4 h-4" /> Organize</GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={onPage} testId="widget-page"><Settings2 className="w-4 h-4" /> This page</GlassButton>
          <i aria-hidden="true" />
          <button type="button" className="nx-icon-btn" aria-label="Undo" title="Undo, Ctrl+Z" disabled={!past} onClick={undo} data-testid="home-undo"><Undo2 size={17} /></button>
          <button type="button" className="nx-icon-btn" aria-label="Redo" title="Redo, Ctrl+Y" disabled={!future} onClick={redo} data-testid="home-redo"><Redo2 size={17} /></button>
          <i aria-hidden="true" />
          <GlassButton size="sm" variant="primary" onClick={onDone} testId="widget-done">Done</GlassButton>
        </div>
      )}
    </motion.div>,
    document.body
  );
};
export { LayoutGrid };
