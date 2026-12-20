/** Your own sidebar: the order of the pages, their names and subtitles, the sections and
 *  their titles. Saved in the settings (`sidebar_layout`); empty means as NEXUS ships it. */
import type { NavGroupKey, SidebarNavItemSpec } from '../components/SidebarNav';
import type { ModuleId } from './nexus';

export interface SidebarLayout {
  groups?: { key: NavGroupKey; title: string }[];
  items?: { id: ModuleId; group: NavGroupKey; label?: string; subtitle?: string }[];
}

export const GROUP_TITLE: Record<NavGroupKey, string> = {
  Home: 'Home',
  'Core & Intelligence': 'Essentials',
  'Media & Transfers': 'Media',
  'File & Document Studio': 'Files',
  'System & Security': 'System',
  Altro: 'More tools',
};

export interface AppliedNav {
  items: SidebarNavItemSpec[];
  groups: NavGroupKey[];
  titles: Record<NavGroupKey, string>;
}

const clip = (s: string | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function applyLayout(items: readonly SidebarNavItemSpec[], groups: readonly NavGroupKey[], layout?: SidebarLayout | null): AppliedNav {
  const titles = { ...GROUP_TITLE };
  // "More tools" folds away, so it stays last; the other sections go where you put them.
  const fixedLast = groups.filter((g) => g === 'Altro');
  let order: NavGroupKey[] = groups.filter((g) => g !== 'Altro');
  if (layout?.groups?.length) {
    const wanted = layout.groups.map((g) => g.key).filter((k) => order.includes(k));
    order = [...wanted, ...order.filter((k) => !wanted.includes(k))];
    for (const g of layout.groups) {
      const t = clip(g.title, 28);
      if (t && g.key in titles) titles[g.key] = t;
    }
  }
  const known = new Set<NavGroupKey>([...groups, 'Home']);
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: SidebarNavItemSpec[] = [];
  for (const it of layout?.items ?? []) {
    const base = byId.get(it.id);
    if (!base || out.some((o) => o.id === it.id)) continue;
    const group = base.group === 'Home' ? 'Home' : known.has(it.group) && it.group !== 'Home' ? it.group : base.group;
    out.push({ ...base, group, label: clip(it.label, 32) || base.label, subtitle: clip(it.subtitle, 60) || base.subtitle });
  }
  // A page that is new in this version comes where NEXUS puts it.
  for (const base of items) {
    if (out.some((o) => o.id === base.id)) continue;
    const at = items.indexOf(base);
    const before = items.slice(0, at).reverse().find((p) => out.some((o) => o.id === p.id));
    const k = before ? out.findIndex((o) => o.id === before.id) + 1 : 0;
    out.splice(k, 0, { ...base });
  }
  return { items: out, groups: [...order, ...fixedLast], titles };
}

/** The layout that gives back exactly `nav` (what the Settings page edits and saves). */
export function layoutOf(nav: AppliedNav): SidebarLayout {
  return {
    groups: nav.groups.map((key) => ({ key, title: nav.titles[key] })),
    items: nav.items.map((i) => ({ id: i.id, group: i.group, label: i.label, subtitle: i.subtitle })),
  };
}
