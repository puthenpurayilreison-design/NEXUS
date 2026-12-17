import React from 'react';

/** Name of the page on the left, what you can do with it on the right. */
export const PageHead: React.FC<{ icon: React.ReactNode; title: string; note: React.ReactNode; children?: React.ReactNode }> = ({ icon, title, note, children }) => (
  <div className="md-head">
    <div className="flex items-center gap-3 min-w-0">
      <div className="nexus-module-header-badge">{icon}</div>
      <div className="min-w-0">
        <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
        <p className="text-sm text-[var(--text-muted)]">{note}</p>
      </div>
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>
);
