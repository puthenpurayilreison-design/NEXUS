/** What three of the tabs are for, drawn: a page that is signed, pages that get their number, a page that gets a lock. */
import React, { useEffect, useState } from 'react';
import { isMotionDisabled } from '../../utils/motion';

export const InkScene: React.FC<{ active: boolean; kind: 'sign' | 'number' | 'lock' }> = ({ active, kind }) => {
  const still = isMotionDisabled(), [on, setOn] = useState(true);
  useEffect(() => {
    if (!active || still) return undefined;
    const id = window.setInterval(() => !document.hidden && setOn((v) => !v), 2100);
    return () => window.clearInterval(id);
  }, [active, still]);
  const sheet = (n: number) => <span key={n} className="fw-face" data-kind="document"><i /><i /><i />{kind !== 'sign' && kind !== 'number' && <b>PDF</b>}</span>;
  return (
    <div className="fw-scene" aria-hidden="true">
      <div className="fw-sheet pi" data-kind={kind} data-on={on || undefined}>
        {kind === 'number' ? [0, 1, 2].map((n) => <span key={n} className="pi-page" style={{ '--n': n } as React.CSSProperties}>{sheet(n)}<em>{n + 1}</em></span>) : sheet(0)}
        {kind === 'sign' && <svg viewBox="0 0 118 152"><path className="pi-line" d="M20 121H98" /><path className="pi-ink" pathLength="1" d="M24 112C33 84 43 78 41 91C39 107 29 119 34 114C43 104 47 93 53 97C58 101 47 115 56 112C65 109 65 92 71 96C76 100 68 114 77 111C86 108 88 98 101 101" /></svg>}
        {kind === 'lock' && <svg viewBox="0 0 118 152"><path className="pi-bow" d="M75 106V93a14 14 0 0 1 28 0V106" /><g className="pi-lock"><rect x="66" y="104" width="46" height="38" rx="10" /><path d="M89 118v9" /></g></svg>}
      </div>
    </div>
  );
};
