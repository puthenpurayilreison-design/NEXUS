/** The name of a tool, the same in the sidebar and on its page: also when you gave it a name of your own in Settings › Sidebar. */
import React, { createContext, useContext } from 'react';
import type { ModuleId } from '../types/nexus';
import { NAV_ITEMS } from '../navItems';

export const ToolNames = createContext<Partial<Record<ModuleId, string>>>({});

/** The heading of a page. Above it is only the name of the app (App.tsx); the parts of a page are `h3`. */
export const PageTitle: React.FC<{ id: ModuleId; className?: string }> = ({ id, className }) => {
  const own = useContext(ToolNames)[id];
  return <h2 className={className}>{own ?? NAV_ITEMS.find((n) => n.id === id)!.label}</h2>;
};

/** Name of the page on the left, what you can do with it on the right. */
export const PageHead: React.FC<{ id: ModuleId; note: React.ReactNode; children?: React.ReactNode }> = ({ id, note, children }) => {
  const Icon = NAV_ITEMS.find((n) => n.id === id)!.icon;
  return (
    <div className="md-head">
      <div className="flex items-center gap-3 min-w-0">
        <div className="nexus-module-header-badge"><Icon className="w-5 h-5" /></div>
        <div className="min-w-0">
          <PageTitle id={id} className="text-2xl font-bold tracking-tight" />
          <p className="text-sm text-[var(--text-muted)]">{note}</p>
        </div>
      </div>
      {children}
    </div>
  );
};
