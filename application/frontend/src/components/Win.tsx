import React from 'react';

/**
 * A page that is one window, like Mail or Passwords on a Mac: a bar with the
 * controls, then the panes. It fills the space down to the lower edge of the
 * sidebar. Styles in shell.css, under .nx-win.
 */
export const Win: React.FC<{ left?: React.ReactNode; middle?: React.ReactNode; right?: React.ReactNode; notices?: React.ReactNode; children: React.ReactNode; testId?: string }> = ({ left, middle, right, notices, children, testId }) => (
  <section className="nx-card nx-win" data-testid={testId}>
    <header className="nx-win-bar"><div>{left}</div><div>{middle}</div><div>{right}</div></header>
    {notices}
    {children}
  </section>
);

/** One of eight colours for a name, always the same one. */
export const tint = (name: string): number => [...name].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) >>> 0, 7) % 8;
