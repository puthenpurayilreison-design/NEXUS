/** NEXUS ImgWorkshop: take the background off a picture, then design a poster with it. */
import React, { useCallback, useState } from 'react';
import { Eraser, LayoutTemplate, WandSparkles } from 'lucide-react';
import { SegmentedGlassBar } from '../components/GlassUI';
import { BgRemover } from './imgworkshop/BgRemover';
import { PosterStudio } from './imgworkshop/PosterStudio';
import { useHandoff } from '../utils/handoff';
import '../styles/imgworkshop.css';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
type Part = 'cut' | 'poster';

export const ImgWorkshop: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [part, setPart] = useState<Part>('cut');
  const [incoming, setIncoming] = useState<{ blob: Blob; name: string; n: number } | null>(null);
  const [given, setGiven] = useState<File[] | null>(null);
  useHandoff('imgworkshop', (h) => {
    if (!h.files?.length) return;
    setPart('cut');
    setGiven(h.files);
  });
  const send = useCallback((blob: Blob, name: string) => {
    setIncoming((p) => ({ blob, name: `${name} (cutout)`, n: (p?.n ?? 0) + 1 }));
    setPart('poster');
  }, []);
  return (
    <div className="iw" data-testid="imgworkshop-module" data-part={part}>
      <div className="md-head">
        <div className="flex items-center gap-3 min-w-0">
          <div className="nexus-module-header-badge"><WandSparkles className="w-5 h-5" /></div>
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">NEXUS ImgWorkshop</h2>
            <p className="text-sm text-[var(--text-muted)]">Cut out anything, then design a poster with it. All on this computer.</p>
          </div>
        </div>
        <SegmentedGlassBar<Part>
          layoutId="imgworkshop-part"
          size="sm"
          ariaLabel="Part of NEXUS ImgWorkshop"
          value={part}
          onChange={setPart}
          options={[
            { id: 'cut', label: 'BG Remover', icon: <Eraser className="w-3.5 h-3.5" />, testId: 'imgw-tab-cut' },
            { id: 'poster', label: 'Poster Studio', icon: <LayoutTemplate className="w-3.5 h-3.5" />, testId: 'imgw-tab-poster' },
          ]}
        />
      </div>
      {/* Both stay alive: the poster you are making is there when you come back. */}
      <div hidden={part !== 'cut'} className="iw-view"><BgRemover notify={notify} active={part === 'cut'} given={given} onSend={send} onPoster={() => setPart('poster')} /></div>
      <div hidden={part !== 'poster'} className="iw-view iw-view-poster"><PosterStudio notify={notify} active={part === 'poster'} incoming={incoming} /></div>
    </div>
  );
};
