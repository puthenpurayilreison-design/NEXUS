/** Living Art on Home: only the picture, a pane with round corners that leans toward the hand. */
import React, { lazy, Suspense } from 'react';
import { Orbit, Palette } from 'lucide-react';
import { Quiet } from '../../../components/GlassUI';
import { useLaSettings } from '../../../livingArt/laSettings';
import { Blank, type FaceProps } from './parts';

/** The heaviest thing on Home and the last to be seen: it comes in after the page is on the screen. */
const Stage = lazy(() => import('../../../livingArt/LivingArtStage').then((m) => ({ default: m.LivingArtStage })));
const Place: React.FC = () => <section className="la-pane" aria-hidden="true" />;

export const ArtFace: React.FC<FaceProps> = ({ id }) => {
  const [la, setLa] = useLaSettings();
  // In the gallery one more living scene would be too much: its place, and what it is.
  if (id.startsWith('show-')) return <div className="la-pane la-sample"><Orbit size={34} strokeWidth={1.4} /></div>;
  if (!la.enabled) return <div className="hw-plain"><Blank icon={Palette} title="Living Art is off" text="It stands still and costs nothing" act="Turn it on" onAct={() => setLa({ enabled: true })} /></div>;
  return <Quiet instead={<Place />}><Suspense fallback={<Place />}><Stage /></Suspense></Quiet>;
};
