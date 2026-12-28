/** PDF Studio page: the tabs (join and cut, sign and write, from pictures, smaller, to pictures, numbers, password, watermark, searchable). Each tab is in modules/pdf/. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { FileImage, Hash, Images, ListX, Lock, Minimize2, Scissors, ScanText, Signature, Stamp } from 'lucide-react';
import type { ImagesToPdfResult, ModuleId, PdfStudioHistoryItem, PdfStudioTabId } from '../types/nexus';
import { formatBytes, nexusRpc } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { QuickLook, type QuickLookItem } from '../components/QuickLook';
import { Showcase } from '../components/Showcase';
import { FindScene, JoinScene, LockPageScene, MarkScene, NumbersScene, PicturesInScene, PicturesOutScene, SignScene, SmallerScene } from '../components/showcaseScenes';
import { useHandoff } from '../utils/handoff';
import { isMotionDisabled } from '../utils/motion';
import { filesIn, NOT_PAGE, usePageDrop } from './files/bench';
import { FileNav } from './files/FileNav';
import { FileThumb } from './files/FileThumb';
import type { Notify } from './files/JobList';
import { isPdf, pagesSaid } from './pdf/doc';
import { AskPassword } from './pdf/AskPassword';
import { ExportTab } from './pdf/ExportTab';
import { LockTab } from './pdf/LockTab';
import { MarkTab } from './pdf/MarkTab';
import { NumbersTab } from './pdf/NumbersTab';
import { PagesTab } from './pdf/PagesTab';
import { PicturesTab } from './pdf/PicturesTab';
import { madeActions, openMade } from './pdf/ResultBar';
import { SearchTab } from './pdf/SearchTab';
import { SmallerTab } from './pdf/SmallerTab';
import type { TabProps } from './pdf/types';
import { WriteTab } from './pdf/WriteTab';

const TABS: { id: PdfStudioTabId; label: string; icon: React.ReactNode; view: React.FC<TabProps> }[] = [
  { id: 'merge-split', label: 'Join and cut', icon: <Scissors className="w-3.5 h-3.5" />, view: PagesTab },
  { id: 'write', label: 'Sign and write', icon: <Signature className="w-3.5 h-3.5" />, view: WriteTab },
  { id: 'images-to-pdf', label: 'From pictures', icon: <FileImage className="w-3.5 h-3.5" />, view: PicturesTab },
  { id: 'compress', label: 'Smaller', icon: <Minimize2 className="w-3.5 h-3.5" />, view: SmallerTab },
  { id: 'pdf-to-images', label: 'To pictures', icon: <Images className="w-3.5 h-3.5" />, view: ExportTab },
  { id: 'numbers', label: 'Numbers', icon: <Hash className="w-3.5 h-3.5" />, view: NumbersTab },
  { id: 'lock', label: 'Password', icon: <Lock className="w-3.5 h-3.5" />, view: LockTab },
  { id: 'watermark-clean', label: 'Watermark', icon: <Stamp className="w-3.5 h-3.5" />, view: MarkTab },
  { id: 'searchable', label: 'Searchable', icon: <ScanText className="w-3.5 h-3.5" />, view: SearchTab },
];

const SHOWS: { id: PdfStudioTabId; title: string; text: string; scene: React.ReactNode }[] = [
  { id: 'merge-split', title: 'Join and cut', text: 'Several files become one, or one becomes several.', scene: <JoinScene /> },
  { id: 'write', title: 'Sign and write', text: 'Fill in a form, tick, and put your signature.', scene: <SignScene /> },
  { id: 'images-to-pdf', title: 'From pictures', text: 'Every photo gets a page of its own.', scene: <PicturesInScene /> },
  { id: 'compress', title: 'Make smaller', text: 'Light enough to send, still good to read.', scene: <SmallerScene /> },
  { id: 'pdf-to-images', title: 'To pictures', text: 'Pages as PNG or JPG.', scene: <PicturesOutScene /> },
  { id: 'numbers', title: 'Numbers', text: 'The number of the page, your name, the date.', scene: <NumbersScene /> },
  { id: 'lock', title: 'Password', text: 'Only who knows it can open the file.', scene: <LockPageScene /> },
  { id: 'watermark-clean', title: 'Watermark', text: 'Your words or logo across every page.', scene: <MarkScene /> },
  { id: 'searchable', title: 'Searchable', text: 'Scans and photos get text you can search and copy.', scene: <FindScene /> },
];

const SHOWN = 8;

interface Props {
  onNavigate: (m: ModuleId) => void;
  notify: Notify;
  initialTab?: PdfStudioTabId;
}

export const PdfStudio: React.FC<Props> = ({ onNavigate, notify, initialTab = 'merge-split' }) => {
  const [tab, setTab] = useState<PdfStudioTabId>(initialTab);
  // A tab that was opened keeps its work while another one is in front.
  const [seen, setSeen] = useState<Set<PdfStudioTabId>>(new Set([initialTab]));
  const [over, setOver] = useState<string[] | null>(null);
  const [incoming, setIncoming] = useState<{ files: File[]; at: number; tab: PdfStudioTabId } | null>(null);
  const [look, setLook] = useState<QuickLookItem | null>(null);
  const [recent, setRecent] = useState<PdfStudioHistoryItem[]>([]);
  const [all, setAll] = useState(false);
  const front = useRef(tab);
  front.current = tab;

  const bar = useRef<HTMLDivElement>(null);
  const show = useCallback((id: PdfStudioTabId) => {
    setTab(id);
    setSeen((s) => (s.has(id) ? s : new Set(s).add(id)));
    // On a narrow screen the row of tabs scrolls: the open one stays in sight.
    const tabOf = bar.current?.querySelector<HTMLElement>(`[data-testid="pdf-tab-${id}"]`);
    if (tabOf && bar.current) bar.current.scrollTo({ left: tabOf.offsetLeft - 40, behavior: isMotionDisabled() ? 'auto' : 'smooth' });
  }, []);
  useEffect(() => show(initialTab), [initialTab, show]);

  const refresh = useCallback(async () => {
    try {
      const [made, pictures] = await Promise.all([
        nexusRpc<PdfStudioHistoryItem[]>('pdf_studio_history'),
        nexusRpc<ImagesToPdfResult[]>('pdf_images_history').catch(() => []),
      ]);
      const known = new Set(made.map((m) => m.output_path));
      const more = pictures
        .filter((p) => !known.has(p.output_path))
        .map((p): PdfStudioHistoryItem => ({ id: p.id, tool: 'images_to_pdf', filename: p.filename, output_path: p.output_path, input_bytes: p.total_input_bytes, output_bytes: p.output_pdf_bytes, page_count: p.page_count, summary: pagesSaid(p.page_count), created_at: p.created_at }));
      setRecent([...made, ...more].sort((a, b) => b.created_at.localeCompare(a.created_at)));
    } catch {
      // The list is a convenience: without it every tool still works.
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  const take = useCallback(
    (files: File[], wish?: string) => {
      const named = TABS.find((t) => t.id === wish)?.id;
      if (!files.length) {
        if (named) show(named);
        return;
      }
      // Pictures dropped on a PDF tool mean "make a PDF of them".
      const target = named ?? (files.some(isPdf) ? (front.current === 'images-to-pdf' ? 'merge-split' : front.current) : 'images-to-pdf');
      show(target);
      setIncoming({ files, at: Date.now(), tab: target });
    },
    [show]
  );
  useHandoff('images-pdf', (h) => take(h.files ?? [], h.intent));
  usePageDrop((dt) => void filesIn(dt).then(({ list }) => take(list.map((i) => i.file))), setOver, NOT_PAGE);

  const shown = all ? recent : recent.slice(0, SHOWN);
  return (
    <div className="pd" data-testid="pdf-studio-module">
      <PageHead id="images-pdf" note="Everything for your PDFs, on this computer">
        <FileNav value="images-pdf" onNavigate={onNavigate} />
      </PageHead>

      <div ref={bar} className="pd-tabs" data-testid="images-to-pdf-module">
        <SegmentedGlassBar<PdfStudioTabId>
          layoutId="pdf-studio-active-subtab"
          ariaLabel="What to do"
          value={tab}
          onChange={show}
          options={TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon, testId: `pdf-tab-${t.id}` }))}
        />
      </div>

      {TABS.filter((t) => seen.has(t.id)).map((t) => (
        <div key={t.id} hidden={t.id !== tab} className="pd-view">
          <t.view
            active={t.id === tab}
            incoming={incoming?.tab === t.id ? incoming : null}
            over={t.id === tab ? over : null}
            look={setLook}
            onMade={() => void refresh()}
            notify={notify}
          />
        </div>
      ))}

      <Showcase label="What PDF Studio can do" testId="pdf-showcase" items={SHOWS.map((x) => ({ ...x, testId: `pdf-show-${x.id}`, run: () => show(x.id) }))} />

      {recent.length > 0 && (
        <section className="fw-jobs" data-testid="pdf-recent">
          <div className="md-recent-head">
            <h3>Made here</h3>
            <GlassButton
              size="sm"
              variant="ghost"
              onClick={() =>
                void nexusRpc('pdf_studio_clear_history')
                  .then(() => notify('The list is empty. The files are untouched.', 'success'))
                  .catch(() => notify('The list could not be cleared.', 'error'))
                  .finally(() => void refresh())
              }
            >
              <ListX className="w-4 h-4" /> Clear the list
            </GlassButton>
          </div>
          <ul className="nx-card dl-list">
            {shown.map((h) => (
              <li key={h.id} className="dl-row">
                <FileThumb kind={/\.zip$/i.test(h.filename) ? 'archive' : 'document'} ext={h.filename.split('.').pop() ?? ''} />
                <span className="dl-text">
                  <strong title={h.filename}>{h.filename}</strong>
                  <small>{[h.summary, formatBytes(h.output_bytes)].filter(Boolean).join(', ')}</small>
                </span>
                <span className="md-job-do">
                  <button type="button" className="md-open" onClick={() => openMade({ path: h.output_path, name: h.filename, size: h.output_bytes }, setLook, notify)}>
                    Open
                  </button>
                  <ActionMenu label={`More for ${h.filename}`} actions={madeActions({ path: h.output_path, name: h.filename }, notify)} />
                </span>
              </li>
            ))}
          </ul>
          {recent.length > shown.length && (
            <button type="button" className="md-link justify-self-center" onClick={() => setAll(true)}>
              Show all {recent.length}
            </button>
          )}
        </section>
      )}
      <QuickLook item={look} onClose={() => setLook(null)} notify={notify} />
      <AskPassword />
    </div>
  );
};
