/** NEXUS ImgWorkshop: light, colours and crop of photos, the background taken off, and posters made with them. */
import React, { useCallback, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { Eraser, LayoutTemplate, SlidersHorizontal } from 'lucide-react';
import { SegmentedGlassBar } from '../components/GlassUI';
import { BgRemover } from './imgworkshop/BgRemover';
import { Photo } from './imgworkshop/photo/Photo';
import { PosterStudio } from './imgworkshop/PosterStudio';
import { useHandoff } from '../utils/handoff';
import '../styles/imgworkshop.css';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
type Part = 'photo' | 'cut' | 'poster';

/** Where one was, when another tool was opened in between. */
let left: Part = 'photo';

export const ImgWorkshop: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [part, setPart] = useState<Part>(left);
  left = part;
  const [incoming, setIncoming] = useState<{ blob: Blob; name: string; n: number } | null>(null);
  const [given, setGiven] = useState<File[] | null>(null), [photos, setPhotos] = useState<File[] | null>(null);
  const send = useCallback((blob: Blob, name: string) => {
    setIncoming((p) => ({ blob, name, n: (p?.n ?? 0) + 1 }));
    setPart('poster');
  }, []);
  useHandoff('imgworkshop', (h) => {
    const want: Part = h.intent === 'photo' || h.intent === 'poster' ? h.intent : 'cut';
    if (h.intent || h.files?.length) setPart(want);
    if (h.files?.length && want === 'poster') send(h.files[0], h.files[0].name.replace(/\.[^.]+$/, ''));
    else if (h.files?.length) (want === 'photo' ? setPhotos : setGiven)(h.files);
  });
  return (
    <div className="iw" data-testid="imgworkshop-module" data-part={part}>
      <PageHead id="imgworkshop" note="Better photos, clean cutouts and posters. All on this computer.">
        <SegmentedGlassBar<Part>
          layoutId="imgworkshop-part"
          size="sm"
          ariaLabel="Part of NEXUS ImgWorkshop"
          value={part}
          onChange={setPart}
          options={[
            { id: 'photo', label: 'Photo', icon: <SlidersHorizontal className="w-3.5 h-3.5" />, testId: 'imgw-tab-photo' },
            { id: 'cut', label: 'BG Remover', icon: <Eraser className="w-3.5 h-3.5" />, testId: 'imgw-tab-cut' },
            { id: 'poster', label: 'Poster Studio', icon: <LayoutTemplate className="w-3.5 h-3.5" />, testId: 'imgw-tab-poster' },
          ]}
        />
      </PageHead>
      {/* All stay alive: the poster you are making is there when you come back. */}
      <div hidden={part !== 'photo'} className="iw-view"><Photo notify={notify} active={part === 'photo'} given={photos} onCut={(f) => { setGiven([f]); setPart('cut'); }} onPoster={(f) => send(f, f.name.replace(/\.[^.]+$/, ''))} /></div>
      <div hidden={part !== 'cut'} className="iw-view"><BgRemover notify={notify} active={part === 'cut'} given={given} onSend={(b, name) => send(b, `${name} (cutout)`)} onPoster={() => setPart('poster')} /></div>
      <div hidden={part !== 'poster'} className="iw-view iw-view-poster"><PosterStudio notify={notify} active={part === 'poster'} incoming={incoming} /></div>
    </div>
  );
};
