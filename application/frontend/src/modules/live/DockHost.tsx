/** Puts the small window of NEXUS LIVE on the screen while another tool is open. The window itself is loaded the first time it is needed. */
import React, { lazy, Suspense } from 'react';
import { useWall } from './wall';

const Dock = lazy(() => import('./Dock'));
export const LiveDockHost: React.FC<{ off: boolean; go: () => void }> = ({ off, go }) => {
  const some = useWall().screens.length > 0;
  return some && !off ? <Suspense fallback={null}><Dock go={go} /></Suspense> : null;
};
