import React from 'react';

/** The assistant as a small living light. It drifts a little when it appears and
 *  then rests; it keeps moving only while it really works on an answer. */
export const AiOrb: React.FC<{ busy: boolean; size?: number }> = ({ busy, size = 112 }) => (
  <span className="ai-orb" data-busy={busy} style={{ width: size, height: size }} aria-hidden="true">
    <span><i /><i /><i /><i /></span>
  </span>
);
