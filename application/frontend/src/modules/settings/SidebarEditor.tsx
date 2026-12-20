/** Settings › Sidebar: drag pages into the order you like, rename them and their subtitles,
 *  move them to another section, rename and reorder the sections. Saved as you go. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { ChevronDown, ChevronUp, GripVertical, RotateCcw } from 'lucide-react';
import { NAV_GROUPS, NAV_ITEMS } from '../../navItems';
import { applyLayout, GROUP_TITLE, layoutOf, type AppliedNav, type SidebarLayout } from '../../types/sidebar';
import type { NavGroupKey, SidebarNavItemSpec } from '../../components/SidebarNav';
import { GlassButton } from '../../components/GlassUI';
import { Group } from '../../components/Rows';
import { isMotionDisabled } from '../../utils/motion';
import '../../styles/sidebar-editor.css';

export const SidebarEditor: React.FC<{ layout?: SidebarLayout | null; onChange: (l: SidebarLayout | null) => void }> = ({ layout, onChange }) => {
  const [nav, setNav] = useState<AppliedNav>(() => applyLayout(NAV_ITEMS, NAV_GROUPS, layout));
  const timer = useRef(0);
  const first = useRef(true);
  // Typing in a name saves after a short pause; a drag saves when it ends.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(layoutOf(nav)), 350);
    return () => window.clearTimeout(timer.current);
  }, [nav]); // eslint-disable-line react-hooks/exhaustive-deps

  const sections = nav.groups;
  const inGroup = (g: NavGroupKey) => nav.items.filter((i) => i.group === g);

  const setItems = (g: NavGroupKey, list: SidebarNavItemSpec[]) =>
    setNav((n) => {
      // The other sections keep their place in the one list.
      const rest = n.items.filter((i) => i.group !== g);
      const at = n.items.findIndex((i) => i.group === g);
      const out = [...rest];
      out.splice(at < 0 ? out.length : Math.min(at, out.length), 0, ...list);
      return { ...n, items: out };
    });
  const patch = (id: string, p: Partial<SidebarNavItemSpec>) => setNav((n) => ({ ...n, items: n.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));
  const moveTo = (id: string, g: NavGroupKey) =>
    setNav((n) => {
      const it = n.items.find((i) => i.id === id)!;
      const others = n.items.filter((i) => i.id !== id);
      const lastOf = others.map((i) => i.group).lastIndexOf(g);
      others.splice(lastOf < 0 ? others.length : lastOf + 1, 0, { ...it, group: g });
      return { ...n, items: others };
    });
  const moveSection = (g: NavGroupKey, by: -1 | 1) =>
    setNav((n) => {
      const order: NavGroupKey[] = n.groups.filter((x) => x !== 'Altro');
      const i = order.indexOf(g), j = i + by;
      if (i < 0 || j < 0 || j >= order.length) return n;
      [order[i], order[j]] = [order[j], order[i]];
      return { ...n, groups: [...order, 'Altro'] };
    });
  const reset = () => {
    first.current = true;
    setNav(applyLayout(NAV_ITEMS, NAV_GROUPS, null));
    onChange(null);
  };
  const home = useMemo(() => nav.items.find((i) => i.group === 'Home'), [nav]);

  return (
    <div className="sb-edit" data-testid="settings-sidebar-editor">
      <Group title="Sections" note="“More tools” stays at the bottom, folded away until you open it.">
        {sections.map((g, k) => (
          <div key={g} className="sb-section" data-testid="sb-section">
            <input className="sb-name" aria-label={`Name of the section ${GROUP_TITLE[g]}`} value={nav.titles[g]} maxLength={28} placeholder={GROUP_TITLE[g]} onChange={(e) => setNav((n) => ({ ...n, titles: { ...n.titles, [g]: e.target.value } }))} data-testid={`sb-title-${g === 'Altro' ? 'more' : k}`} />
            {g !== 'Altro' && (
              <span className="sb-arrows">
                <button type="button" className="nx-icon-btn" aria-label="Move up" disabled={k === 0} onClick={() => moveSection(g, -1)}><ChevronUp size={16} /></button>
                <button type="button" className="nx-icon-btn" aria-label="Move down" disabled={k >= sections.length - 2} onClick={() => moveSection(g, 1)}><ChevronDown size={16} /></button>
              </span>
            )}
          </div>
        ))}
      </Group>

      {home && (
        <Group title="First page">
          <Line item={home} sections={[]} titles={nav.titles} onPatch={patch} onMove={moveTo} fixed />
        </Group>
      )}
      {sections.map((g) => (
        <Group key={g} title={nav.titles[g] || GROUP_TITLE[g]} note={inGroup(g).length ? undefined : 'Empty: this section is not shown.'}>
          <Reorder.Group axis="y" values={inGroup(g)} onReorder={(l) => setItems(g, l)} className="sb-list" as="div">
            {inGroup(g).map((it) => (
              <Line key={it.id} item={it} sections={sections} titles={nav.titles} onPatch={patch} onMove={moveTo} />
            ))}
          </Reorder.Group>
        </Group>
      ))}
      <div className="sb-reset">
        <GlassButton size="sm" variant="ghost" testId="sb-reset" onClick={reset}><RotateCcw className="w-4 h-4" /> Back to how NEXUS ships it</GlassButton>
      </div>
    </div>
  );
};

const Line: React.FC<{
  item: SidebarNavItemSpec;
  sections: NavGroupKey[];
  titles: Record<NavGroupKey, string>;
  onPatch: (id: string, p: Partial<SidebarNavItemSpec>) => void;
  onMove: (id: string, g: NavGroupKey) => void;
  fixed?: boolean;
}> = ({ item, sections, titles, onPatch, onMove, fixed }) => {
  const drag = useDragControls();
  const base = NAV_ITEMS.find((n) => n.id === item.id)!;
  const Icon = item.icon;
  const body = (
    <>
      {!fixed && (
        <button type="button" className="sb-grip" aria-label={`Drag ${item.label}`} onPointerDown={(e) => drag.start(e)}>
          <GripVertical size={16} />
        </button>
      )}
      <i className="nx-tile" data-tool={item.id}><Icon /></i>
      <span className="sb-texts">
        <input className="sb-label" aria-label={`Name of ${base.label}`} data-testid={`sb-label-${item.id}`} value={item.label} maxLength={32} placeholder={base.label} onChange={(e) => onPatch(item.id, { label: e.target.value })} />
        <input className="sb-sub" aria-label={`Subtitle of ${base.label}`} data-testid={`sb-sub-${item.id}`} value={item.subtitle} maxLength={60} placeholder={base.subtitle} onChange={(e) => onPatch(item.id, { subtitle: e.target.value })} />
      </span>
      {!fixed && (
        <select className="sb-move" aria-label={`Section of ${item.label}`} data-testid={`sb-group-${item.id}`} value={item.group} onChange={(e) => onMove(item.id, e.target.value as NavGroupKey)}>
          {sections.map((g) => <option key={g} value={g}>{titles[g] || GROUP_TITLE[g]}</option>)}
        </select>
      )}
    </>
  );
  if (fixed) return <div className="sb-line">{body}</div>;
  return (
    <Reorder.Item value={item} as="div" className="sb-line" dragListener={false} dragControls={drag} layout={isMotionDisabled() ? undefined : 'position'} whileDrag={{ scale: 1.02, boxShadow: '0 14px 30px rgba(0,0,0,0.3)', zIndex: 5 }} data-testid={`sb-item-${item.id}`}>
      {body}
    </Reorder.Item>
  );
};
