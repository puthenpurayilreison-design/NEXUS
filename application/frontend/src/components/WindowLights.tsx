import React, { useEffect, useState } from 'react';
import { nexusRpc } from '../api/client';

let native: Promise<boolean> | undefined;
/** True in the NEXUS window of Windows, where the buttons can move the window. */
const askNative = () =>
  (native ??= nexusRpc<{ native?: boolean }>('window_info')
    .then((r) => Boolean(r.native))
    .catch(() => false));

/**
 * The three round buttons of a Mac window, for the Apple Classic theme: close, minimize,
 * zoom. They really do it (through the host), so they are shown only where they can:
 * in the NEXUS window, not in a browser. Like on a Mac, the signs show when the pointer
 * is over the group.
 */
export const WindowLights: React.FC = () => {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let live = true;
    void askNative().then((v) => live && setCan(v));
    return () => {
      live = false;
    };
  }, []);
  if (!can) return null;
  const act = (what: 'close' | 'minimize' | 'zoom') => () => void nexusRpc('window_act', { what }).catch(() => undefined);
  return (
    <div className="nx-lights" role="group" aria-label="Window" data-testid="window-lights">
      <button type="button" className="nx-light" data-light="close" aria-label="Close" title="Close" onClick={act('close')}>
        <svg viewBox="0 0 10 10" aria-hidden><path d="M3 3l4 4M7 3l-4 4" /></svg>
      </button>
      <button type="button" className="nx-light" data-light="minimize" aria-label="Minimize" title="Minimize" onClick={act('minimize')}>
        <svg viewBox="0 0 10 10" aria-hidden><path d="M2.5 5h5" /></svg>
      </button>
      <button type="button" className="nx-light" data-light="zoom" aria-label="Zoom" title="Zoom" onClick={act('zoom')}>
        <svg viewBox="0 0 10 10" aria-hidden><path d="M3 6.6V3h3.6zM7 3.4V7H3.4z" fill="currentColor" stroke="none" /></svg>
      </button>
    </div>
  );
};
