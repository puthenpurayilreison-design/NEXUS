import React from 'react';
import { SPRING } from '../../utils/motion';
import { Reorder, useDragControls } from 'framer-motion';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import type { DashboardWidgetConfig } from '../../types/nexus';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { isMotionDisabled } from '../../utils/motion';

/** Names as Home shows them; the stored titles come from older versions. */
export const WIDGET_NAME: Record<string, string> = {
  telemetry: 'Performance',
  downloads: 'In progress',
  vault: 'Private Vault',
  quick_launch: 'All pages',
  recent_files: 'Recent files',
};

const Row: React.FC<{
  w: DashboardWidgetConfig;
  first: boolean;
  last: boolean;
  onMove: (dir: -1 | 1) => void;
  onToggle: () => void;
}> = ({ w, first, last, onMove, onToggle }) => {
  const drag = useDragControls();
  const name = WIDGET_NAME[w.id] ?? w.title;
  return (
    <Reorder.Item
      value={w}
      dragListener={false}
      dragControls={drag}
      className="home-edit-row"
      transition={isMotionDisabled() ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
      whileDrag={{ scale: 1.02 }}
    >
      <span
        className="home-edit-grip"
        title="Drag to move"
        aria-hidden="true"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.start(e);
        }}
      >
        <GripVertical className="w-4 h-4" />
      </span>
      <span className="home-edit-name" data-off={!w.visible}>{name}</span>
      <button type="button" className="nx-icon-btn" disabled={first} aria-label={`Move ${name} up`} onClick={() => onMove(-1)}>
        <ArrowUp className="w-4 h-4" />
      </button>
      <button type="button" className="nx-icon-btn" disabled={last} aria-label={`Move ${name} down`} onClick={() => onMove(1)}>
        <ArrowDown className="w-4 h-4" />
      </button>
      <button type="button" role="switch" aria-checked={w.visible} aria-label={`Show ${name}`} className="nx-switch" onClick={onToggle}>
        <span />
      </button>
    </Reorder.Item>
  );
};

export const LayoutEditor: React.FC<{
  open: boolean;
  draft: DashboardWidgetConfig[];
  onDraft: (next: DashboardWidgetConfig[]) => void;
  onSave: () => void;
  onClose: () => void;
}> = ({ open, draft, onDraft, onSave, onClose }) => {
  const number = (list: DashboardWidgetConfig[]) => list.map((w, order) => ({ ...w, order }));
  return (
    <GlassModal open={open} title="Arrange Home" subtitle="Drag to change the order, switch off what you do not need." onClose={onClose} maxWidth="max-w-md">
      <Reorder.Group axis="y" values={draft} onReorder={(v) => onDraft(number(v))} className="home-edit">
        {draft.map((w, i) => (
          <Row
            key={w.id}
            w={w}
            first={i === 0}
            last={i === draft.length - 1}
            onToggle={() => onDraft(draft.map((x) => (x.id === w.id ? { ...x, visible: !x.visible } : x)))}
            onMove={(dir) => {
              const next = [...draft];
              [next[i], next[i + dir]] = [next[i + dir], next[i]];
              onDraft(number(next));
            }}
          />
        ))}
      </Reorder.Group>
      <div className="flex justify-end gap-2">
        <GlassButton variant="ghost" onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton variant="primary" onClick={onSave} testId="save-dashboard-widgets-btn">
          Save
        </GlassButton>
      </div>
    </GlassModal>
  );
};
