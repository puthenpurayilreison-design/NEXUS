/** System Cleaner page: clean, X-ray of the disk, duplicates, tidy a folder, rename many files, and what was moved to the bin. Parts in modules/cleaner/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { RefreshCw, Search, Trash2 } from 'lucide-react';
import type { CleanerScanReport, StorageLargeFileEntry } from '../types/nexus';
import { formatBytes } from '../api/client';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar } from '../components/GlassUI';
import { said, type Notify } from './files/JobList';
import { BinTab } from './cleaner/BinTab';
import { CleanTab } from './cleaner/CleanTab';
import { bringFolder } from './cleaner/Places';
import { RenameTab } from './cleaner/RenameTab';
import { TidyTab } from './cleaner/TidyTab';
import { TwinsTab } from './cleaner/TwinsTab';
import { XrayTab } from './cleaner/XrayTab';
import { pilesOf } from './cleaner/kinds';
import { useCleaner, without, type Target } from './cleaner/useCleaner';
import { LANG } from '../utils/lang';
import { useHandoff } from '../utils/handoff';

type Tab = 'cleanup' | 'xray' | 'duplicates' | 'tidy' | 'rename' | 'history';
const TABS: Tab[] = ['cleanup', 'xray', 'duplicates', 'tidy', 'rename', 'history'];
interface Place {
  name: string;
  path: string;
}

/** What was found stays while you visit another page. */
let kept: { report: CleanerScanReport; chosen: Set<string> } | null = null;

export const SystemCleaner: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [tab, setTab] = useState<Tab>('cleanup');
  const [report, setReport] = useState<CleanerScanReport | null>(kept?.report ?? null);
  const [chosen, setChosen] = useState<Set<string>>(kept?.chosen ?? new Set());
  const [twins, setTwins] = useState<Set<string>>(new Set());
  const [xray, setXray] = useState<CleanerScanReport | null>(null);
  const [trail, setTrail] = useState<Place[]>([]);
  const [wrong, setWrong] = useState<string | null>(null);
  /** The first look failed: said on the page, or it would go on looking for ever. */
  const [stuck, setStuck] = useState<string | null>(null);
  const [asking, setAsking] = useState<Target[] | null>(null);
  const lastAsked = useRef<Target[]>([]);
  if (asking) lastAsked.current = asking;
  const [emptying, setEmptying] = useState(false);
  const [job, setJob] = useState<'clean' | 'xray' | null>(null);
  const c = useCleaner(notify);
  const { look, refreshBin, toBin, emptyBin } = c;
  useEffect(() => {
    if (report) kept = { report, chosen };
  }, [report, chosen]);

  const lookAround = useCallback(async () => {
    setJob('clean');
    setStuck(null);
    try {
      const r = await look();
      setReport(r);
      setChosen(new Set(r.candidates.filter((x) => x.default_selected).map((x) => x.path)));
      setTwins(new Set());
      c.setMoved(null);
    } catch (e: unknown) {
      setStuck(said(e, 'NEXUS could not look around.'));
      notify(said(e, 'NEXUS could not look around.'), 'error');
    } finally {
      setJob(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, notify]);
  const [brought, setBrought] = useState(0);
  useHandoff('cleaner', (h) => {
    const t = TABS.find((x) => x === h.intent);
    if (!t) return;
    setTab(t);
    if (!h.text) return;
    if (t === 'xray') return void lookInside([{ name: h.text.split(/[\\/]/).filter(Boolean).pop() ?? h.text, path: h.text }]);
    bringFolder(h.text);
    setBrought((n) => n + 1);
  });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Nothing is looked at until the button is pressed.
    void refreshBin();
  }, [refreshBin]);

  const lookInside = useCallback(
    async (next: Place[]) => {
      setTrail(next);
      setWrong(null);
      setJob('xray');
      try {
        setXray(await look(next[next.length - 1].path));
      } catch (e: unknown) {
        setXray(null);
        setWrong(said(e, 'This folder cannot be looked into.'));
      } finally {
        setJob(null);
      }
    },
    [look]
  );

  const piles = useMemo(() => (report ? pilesOf(report) : []), [report]);
  // What programs make again goes for good at once, unless you want a way back for that too.
  const [viaBin, setViaBin] = useState(() => {
    try {
      return localStorage.getItem('nexus.cleaner.bin') === 'yes';
    } catch {
      return false;
    }
  });
  const keepWay = (on: boolean) => {
    setViaBin(on);
    try {
      localStorage.setItem('nexus.cleaner.bin', on ? 'yes' : 'no');
    } catch {
      // It counts for this visit.
    }
  };
  const run = async (targets: Target[]) => {
    setAsking(null);
    const gone = await toBin(targets, !viaBin && targets.some((t) => t.tier === 'GREEN'));
    if (gone === null) {
      await lookAround();
      return;
    }
    setReport((r) => (r ? without(r, gone) : r));
    setXray((r) => (r ? without(r, gone) : r));
    const rest = (s: Set<string>) => new Set([...s].filter((p) => !gone.has(p)));
    setChosen(rest);
    setTwins(rest);
  };
  const moveChosen = () => {
    const list = piles.flatMap((p) => p.items.filter((i) => chosen.has(i.path))).map((i) => ({ path: i.path, name: i.name, bytes: i.logical_bytes, modified: i.modified_unix_ms, tier: i.risk_tier, category: i.category, rule: i.rule_id }));
    // What programs make again needs no second question: nobody misses it.
    if (list.every((t) => t.tier === 'GREEN')) void run(list);
    else setAsking(list);
  };
  const moveTwins = () =>
    setAsking(
      (report?.duplicate_groups ?? []).flatMap((g) =>
        g.files.filter((f) => twins.has(f.path)).map((f) => ({ path: f.path, name: f.name, bytes: g.each_bytes, modified: f.modified_unix_ms, tier: 'YELLOW', category: 'duplicates', rule: 'YELLOW_SHA256_DUPLICATE_COPY' }))
      )
    );
  const moveOne = (f: StorageLargeFileEntry) =>
    setAsking([{ path: f.path, name: f.name, bytes: f.logical_bytes, modified: new Date(f.modified_iso).getTime(), tier: 'YELLOW', category: 'large_files', rule: 'YELLOW_LARGE_USER_FILE' }]);
  const undo = async (batch: string) => {
    const ok = await c.undo(batch);
    if (ok) void lookAround();
    return ok;
  };

  const asked = lastAsked.current;
  const own = asked.filter((t) => t.tier !== 'GREEN');
  const twinCount = report?.duplicate_groups.reduce((n, g) => n + g.files.length - 1, 0) ?? 0;

  return (
    <div className="cl" data-testid="module-system-cleaner">
      <PageHead id="cleaner" note="Free space at once. Your own files keep a way back">
        <div className="flex items-center gap-1 min-w-0">
          <SegmentedGlassBar<Tab>
            layoutId="cleaner-tabs"
            size="sm"
            ariaLabel="View"
            value={tab}
            onChange={(t) => {
              setTab(t);
              if (t === 'history') void refreshBin();
            }}
            options={[
              { id: 'cleanup', label: 'Clean up', testId: 'cleaner-tab-cleanup' },
              { id: 'xray', label: 'X-Ray', title: 'Where the space goes', testId: 'cleaner-tab-xray' },
              { id: 'duplicates', label: 'Duplicates', badge: twinCount || undefined, testId: 'cleaner-tab-duplicates' },
              { id: 'tidy', label: 'Tidy', title: 'The files of a folder into folders', testId: 'cleaner-tab-tidy' },
              { id: 'rename', label: 'Rename', title: 'New names for many files', testId: 'cleaner-tab-rename' },
              { id: 'history', label: 'Removed', testId: 'cleaner-tab-history' },
            ]}
          />
          {(tab === 'cleanup' || tab === 'duplicates') && report && (
            <button type="button" className="nx-icon-btn" aria-label="Look again" title="Look again" disabled={job !== null || c.move !== null} onClick={() => void lookAround()} data-testid="cleaner-run-scan-btn">
              <RefreshCw className="w-[18px] h-[18px]" />
            </button>
          )}
        </div>
      </PageHead>

      {c.binWrong && !stuck && (
        <p className="cl-why" role="alert" data-testid="cleaner-bin-wrong">{c.binWrong}</p>
      )}
      {tab === 'cleanup' && stuck && !report && (
        <div className="nx-card md-empty" data-testid="cleaner-stuck">
          <Search className="w-9 h-9" strokeWidth={1.5} />
          <h3>NEXUS could not look around</h3>
          <p>{stuck}</p>
          <GlassButton variant="primary" onClick={() => void lookAround()}>Try again</GlassButton>
        </div>
      )}
      {tab === 'cleanup' && !(stuck && !report) && (
        <CleanTab
          report={report}
          scan={job === 'clean' ? c.scan : null}
          move={c.move}
          moved={c.moved}
          chosen={chosen}
          setChosen={setChosen}
          viaBin={viaBin}
          onViaBin={keepWay}
          onMove={moveChosen}
          onStop={c.move ? c.stopMove : c.stopLook}
          busy={c.busy}
          onUndo={() => c.moved && void undo(c.moved.batch)}
          onEmpty={() => setEmptying(true)}
          onTwins={() => setTab('duplicates')}
          onLook={() => void lookAround()}
        />
      )}
      {tab === 'xray' && <XrayTab report={xray} trail={trail} scan={job === 'xray' ? c.scan : null} wrong={wrong} onOpen={(t) => void lookInside(t)} onStop={c.stopLook} onMove={moveOne} />}
      {tab === 'duplicates' && <TwinsTab report={report} looking={job === 'clean'} chosen={twins} setChosen={setTwins} busy={c.move !== null} onMove={moveTwins} onLook={() => void lookAround()} />}
      {tab === 'tidy' && <TidyTab key={brought} notify={notify} />}
      {tab === 'rename' && <RenameTab key={brought} notify={notify} />}
      {tab === 'history' && <BinTab bin={c.bin} batches={c.batches} notify={notify} onUndo={undo} emptying={c.busy === 'empty'} onEmpty={() => setEmptying(true)} onChanged={refreshBin} />}

      <GlassModal open={asking !== null} title={own.length === 1 ? `Move ${own[0].name} to the Recycle Bin?` : `Move ${own.length.toLocaleString(LANG)} files to the Recycle Bin?`} subtitle={`You can bring ${own.length === 1 ? 'it' : 'them'} back until the bin is emptied.${!viaBin && asked.length > own.length ? ` The other ${(asked.length - own.length).toLocaleString(LANG)} are made again by programs and are deleted for good.` : ''}`} onClose={() => setAsking(null)} testId="cleaner-confirm-modal">
        <div className="vt-sheet">
          {asked.length > 1 && (
            <ul className="cl-files cl-asked">
              {own.slice(0, 5).map((t) => (
                <li key={t.path}>
                  <span>
                    <strong title={t.path}>{t.name}</strong>
                  </span>
                  <em>{formatBytes(t.bytes)}</em>
                </li>
              ))}
              {asked.length > Math.min(5, own.length) && (
                <li className="cl-rest">
                  and {(asked.length - Math.min(5, own.length)).toLocaleString(LANG)} more, {formatBytes(asked.reduce((s, t) => s + t.bytes, 0))} in all
                </li>
              )}
            </ul>
          )}
          <footer>
            <GlassButton variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={() => asking && void run(asking)} testId="cleaner-confirm-execute-btn">
              <Trash2 className="w-4 h-4" /> {!viaBin && asked.length > own.length ? 'Clean up' : 'Move'}
            </GlassButton>
          </footer>
        </div>
      </GlassModal>
      <ConfirmDialog
        open={emptying}
        title="Empty the Recycle Bin?"
        message={`${c.bin?.items ? `${formatBytes(c.bin.bytes)} in ${c.bin.items === 1 ? 'one thing' : `${c.bin.items.toLocaleString(LANG)} things`}, also from other programs, are` : 'Everything in it is'} deleted for good. This cannot be undone.`}
        confirmLabel="Empty it"
        danger
        confirmTestId="cleaner-empty-confirm-btn"
        onCancel={() => setEmptying(false)}
        onConfirm={() => {
          setEmptying(false);
          void emptyBin().then((freed) => freed !== null && notify(`${formatBytes(freed)} are free again.`, 'success'));
        }}
      />
    </div>
  );
};
