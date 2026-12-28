/** QR Studio page: make a code (kind, fields, look), many at once, read codes of every kind, and the saved list. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, CircleCheck, Copy, Download, ExternalLink, ListPlus, LayoutTemplate, Pencil, Plus, QrCode, Search, Star, Trash2 } from 'lucide-react';
import type { QrGenerateResponse, QrHistoryItem, QrSafetyReport, QrScanResult } from '../types/nexus';
import { copyTextToClipboard, fileToDataUrl, nexusRpc, openExternalUrl, saveOutputFile } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog, GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { PageTitle } from '../components/PageHead';
import { Win } from '../components/Win';
import { handOff, useHandoff } from '../utils/handoff';
import { isMotionDisabled, SPRING } from '../utils/motion';
import { openable } from '../utils/upright';
import { usePageDrop } from './files/bench';
import { said, type Notify } from './files/JobList';
import { KindFields } from './qr/Fields';
import { EMPTY, filled, holds, iconOf, KINDS, LOOKS, looks, tileOf, type Fields, type Kind, type Shape } from './qr/kinds';
import { LookPane, type Style } from './qr/LookPane';
import { Many } from './qr/Many';
import { Morph } from './qr/Morph';
import { fieldsOf, shortly } from './qr/read';
import { Reader } from './qr/Reader';

type Tab = 'create' | 'many' | 'scan' | 'history';
/** A picture as a file, without asking anybody for it: the window may only fetch from its own engine. */
const fileOf = (dataUrl: string, name: string): File => {
  const raw = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return new File([bytes], name, { type: 'image/png' });
};
/** What was being made stays while another tool is open. A password does not: it is asked again. */
const kept: { tab: Tab; kind: Kind; f: Fields; style: Style } = { tab: 'create', kind: 'url', f: EMPTY, style: { look: LOOKS[1], logo: null, logoSize: 17, clear: false } };

export const QrStudio: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [tab, setTab] = useState<Tab>(kept.tab);
  const [kind, setKind] = useState<Kind>(kept.kind);
  const [f, setF] = useState<Fields>(kept.f);
  const [style, setStyle] = useState<Style>(kept.style);
  Object.assign(kept, { tab, kind, f: { ...f, password: '' }, style });
  const [size, setSize] = useState('1024');
  const [made, setMade] = useState<QrGenerateResponse | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [scan, setScan] = useState<QrScanResult | null>(null);
  const [scanWrong, setScanWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [table, setTable] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [doubt, setDoubt] = useState<QrSafetyReport | null>(null);
  const lastDoubt = useRef<QrSafetyReport | null>(null);
  if (doubt) lastDoubt.current = doubt;
  const [list, setList] = useState<QrHistoryItem[]>([]);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  useHandoff('qr', (h) => {
    if (h.intent === 'many' || h.intent === 'scan') setTab(h.intent);
    if (h.files?.length && h.intent === 'many') setTable(h.files[0]);
    else if (h.files?.length) void read(h.files[0]);
    if (!h.text) return;
    const link = /^https?:\/\/\S+$/i.test(h.text);
    setTab('create');
    setKind(link ? 'url' : 'text');
    setF({ ...EMPTY, [link ? 'url' : 'text']: h.text });
  });
  const still = isMotionDisabled(), bars = kind === 'barcode', ready = filled(kind, f);
  const { look, logo, logoSize, clear } = style;

  const request = useCallback(
    (save: boolean, px: number): Record<string, unknown> => ({ ...holds(kind, f), ...looks(look, bars ? null : logo, logoSize, clear), size_px: px, save_to_history: save }),
    [kind, f, look, logo, logoSize, clear, bars]
  );

  // What you see belongs to what you wrote a moment ago: until the new one is there, nobody may say that it works.
  const [old, setOld] = useState(false);
  useEffect(() => {
    setWrong(null);
    setOld(true);
    if (!ready) {
      setMade(null);
      setOld(false);
      return undefined;
    }
    let gone = false;
    const t = window.setTimeout(() => {
      nexusRpc<QrGenerateResponse>('qr_generate', request(false, 640))
        .then((r) => {
          if (gone) return;
          setMade(r);
          setOld(false);
        })
        .catch((e: unknown) => {
          if (gone) return;
          setMade(null);
          setOld(false);
          setWrong(said(e, 'This cannot become a code.'));
        });
    }, 130);
    return () => {
      gone = true;
      window.clearTimeout(t);
    };
  }, [request, ready]);

  const listed = useRef(0), looked = useRef(0);
  const refresh = useCallback(async () => {
    const mine = (listed.current += 1);
    try {
      const l = await nexusRpc<QrHistoryItem[]>('qr_history', { favorites_only: only === 'favourites', search: find.trim() || undefined, qr_type: only && only !== 'favourites' ? only : undefined });
      if (mine === listed.current) setList(l);
    } catch {
      // The list stays as it was.
    }
  }, [find, only]);
  useEffect(() => {
    const t = window.setTimeout(() => void refresh(), find ? 160 : 0);
    return () => window.clearTimeout(t);
  }, [refresh, find]);

  const save = async (format: 'png' | 'svg' | 'pdf') => {
    try {
      const r = await nexusRpc<{ output_path: string; verification: { status: string; notes: string[] } }>('qr_export', { format, request: request(true, Number(size)) });
      void refresh();
      if (r.verification.status === 'failed') {
        notify(r.verification.notes[0] ?? 'The saved file could not be read back.', 'error');
        return;
      }
      if (!(await saveOutputFile(r.output_path, r.output_path.split(/[\\/]/).pop()))) throw new Error('The file could not be saved.');
      notify('Saved. NEXUS read the file back and it is correct.', 'success');
    } catch (e: unknown) {
      notify(said(e, 'The code could not be saved.'), 'error');
    }
  };
  const copyPicture = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': fileOf(made.png_data_url, 'code.png') })]);
      notify('The picture is copied.', 'success');
    } catch {
      notify('This window may not copy pictures. Save the PNG instead.', 'error');
    }
  };
  /** In its full size on a poster: with a price, the words of an invitation, a photo. */
  const toPoster = async () => {
    try {
      const r = await nexusRpc<QrGenerateResponse>('qr_generate', request(false, 1024));
      handOff({ module: 'imgworkshop', intent: 'poster', files: [fileOf(r.png_data_url, bars ? 'Bar code.png' : 'QR code.png')] });
      window.location.hash = 'imgworkshop';
    } catch (e: unknown) {
      notify(said(e, 'The code could not be made.'), 'error');
    }
  };
  const keep = async () => {
    try {
      await nexusRpc('qr_generate', request(true, 512));
      await refresh();
      notify('Added to your list.', 'success');
    } catch (e: unknown) {
      notify(said(e, 'It could not be added.'), 'error');
    }
  };

  const read = useCallback(async (file: Blob | undefined) => {
    if (!file) return;
    // Two pictures pasted one after the other: the last one is the one that is shown.
    const mine = (looked.current += 1);
    setTab('scan');
    setScan(null);
    setScanWrong(null);
    setBusy(true);
    try {
      const r = await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: await fileToDataUrl(file instanceof File ? await openable(file) : (file as File)) });
      if (mine === looked.current) setScan(r);
    } catch (e: unknown) {
      if (mine === looked.current) setScanWrong(said(e, 'This picture could not be read.'));
    } finally {
      if (mine === looked.current) setBusy(false);
    }
  }, []);
  usePageDrop((dt) => {
    const all = Array.from(dt.files), sheet = all.find((x) => /\.(csv|tsv|xlsx|xlsm|xls|ods|txt)$/i.test(x.name)), picture = all.find((x) => x.type.startsWith('image/'));
    if (picture) return void read(picture);
    if (!sheet) return false;
    setTab('many'); setTable(sheet);
    return undefined;
  }, (t) => setOver(t !== null), /^(?!image\/|text\/|.*(csv|excel|sheet))/);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      void read(file);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [read]);

  const follow = async (payload: string) => {
    try {
      const s = await nexusRpc<QrSafetyReport>('qr_evaluate_safety', { payload });
      if (!s.is_url || !s.destination) return;
      if (s.warnings.length) setDoubt(s);
      else openExternalUrl(s.destination);
    } catch (e: unknown) {
      notify(said(e, 'The link could not be checked.'), 'error');
    }
  };
  const again = (h: QrHistoryItem) => {
    const known = KINDS.some((k) => k.id === tileOf(h.qr_type));
    setKind(known ? (h.qr_type as Kind) : 'text');
    setF({ ...EMPTY, ...fieldsOf(h.payload, known ? h.qr_type : 'text') });
    setStyle((s) => ({ ...s, look: { id: LOOKS.find((l) => !l.to && l.shape === h.style && l.fg === h.fg_color.toUpperCase())?.id ?? 'own', label: '', shape: h.style as Shape, fg: h.fg_color.toUpperCase(), to: null, bg: h.bg_color.toUpperCase() } }));
    setTab('create');
  };
  const copy = (text: string, what: string) => void copyTextToClipboard(text).then((ok) => notify(ok ? `${what} copied.` : 'It could not be copied.', ok ? 'success' : 'error'));

  const status = made?.validation.status;
  const Hint = KINDS.find((k) => k.id === tileOf(kind)) ?? KINDS[0];

  return (
    <div className="fw" data-testid="qr-studio-module">
      <Win
        left={
          <SegmentedGlassBar<Tab>
            layoutId="qr-studio-tabs"
            size="sm"
            ariaLabel="What to do"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'create', label: 'Make', testId: 'qr-tab-create' },
              { id: 'many', label: 'Many', testId: 'qr-tab-many' },
              { id: 'scan', label: 'Read', testId: 'qr-tab-scan' },
              { id: 'history', label: 'Your list', badge: list.length || undefined, testId: 'qr-tab-history' },
            ]}
          />
        }
        middle={<PageTitle id="qr" />}
        right={tab === 'create' ? (
          <button type="button" className="nx-win-do" data-quiet="true" disabled={!made} onClick={() => void keep()} data-testid="qr-save-history-btn"><ListPlus size={16} /> <span>Add to your list</span></button>
        ) : (
          <button type="button" className="nx-win-do" onClick={() => setTab('create')}><Plus size={16} /> <span>New code</span></button>
        )}
      >
      {tab === 'create' && (
        <div className="qr-panes">
          <div className="qr-kinds" role="radiogroup" aria-label="What is inside">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={tileOf(kind) === k.id} data-kind={k.id} data-testid={`qr-type-${k.id}`} onClick={() => setKind(k.id)}>
                <i className="nx-tile"><k.icon /></i>
                <span>{k.label}</span>
              </button>
            ))}
          </div>
          <section className="qr-form">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={tileOf(kind)}
                className="qr-fields pd-side"
                initial={still ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={still ? undefined : { opacity: 0, y: -6 }}
                transition={{ duration: still ? 0 : 0.14 }}
              >
                <KindFields kind={kind} f={f} put={(part) => setF((x) => ({ ...x, ...part }))} onKind={setKind} />
              </motion.div>
            </AnimatePresence>
            <LookPane s={style} onChange={(part) => setStyle((s) => ({ ...s, ...part }))} bars={bars} onError={(m) => notify(m, 'error')} />
          </section>

          <aside className="pd-side qr-result" data-old={(old && Boolean(made)) || undefined}>
            <div className="qr-code" data-clear={clear} data-bars={(bars && Boolean(made)) || undefined}>
              <AnimatePresence mode="popLayout" initial={false}>
                {made ? (
                  <motion.div key={bars ? 'bars' : 'code'} initial={still ? false : { opacity: 0, scale: 0.8, rotateX: 40 }} animate={{ opacity: 1, scale: 1, rotateX: 0 }} exit={still ? undefined : { opacity: 0, scale: 0.9, transition: { duration: 0.14 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}>
                    {bars ? <img src={made.png_data_url} alt={`Bar code: ${made.payload}`} data-testid="qr-bars" /> : <Morph src={made.png_data_url} checked={status === 'verified'} />}
                  </motion.div>
                ) : (
                  <motion.p key="hint" data-tone={wrong ? 'bad' : undefined} initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <Hint.icon className="w-8 h-8" strokeWidth={1.5} />
                    {wrong ?? Hint.hint}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
            <div className="qr-state" data-tone={!made ? undefined : status === 'verified' ? 'good' : status === 'warning' ? 'warn' : 'bad'} data-testid="qr-validation-notes" role="status">
              {made && (status === 'verified' ? <CircleCheck className="w-4 h-4" /> : <CircleAlert className="w-4 h-4" />)}
              <span>
                {!made ? ' ' : status === 'verified' ? 'Read back by NEXUS: it works' : status === 'warning' ? 'It works, with care' : 'Phones will not read this'}
                {made && status !== 'verified' && <small>{made.validation.notes[made.validation.notes.length - 1]}</small>}
                {made && made.safety.warnings.length > 0 && kind !== 'pay' && <small>{made.safety.warnings[0]}</small>}
              </span>
            </div>
            <div className="pd-field">
              <span>Size</span>
              <SegmentedGlassBar<string>
                layoutId="qr-export-size"
                size="sm"
                fullWidth
                ariaLabel="Size"
                value={size}
                onChange={setSize}
                options={[
                  { id: '512', label: 'Screen', title: '512 pixels', testId: 'qr-export-512' },
                  { id: '1024', label: 'Large', title: '1024 pixels', testId: 'qr-export-1024' },
                  { id: '2048', label: 'Print', title: '2048 pixels', testId: 'qr-export-2048' },
                ]}
              />
            </div>
            <div className="qr-save">
              <GlassButton variant="primary" disabled={!made?.verified_scannable} onClick={() => void save('png')} testId="qr-export-png-btn">
                <Download className="w-4 h-4" /> Save PNG
              </GlassButton>
              <GlassButton disabled={!made?.verified_scannable} onClick={() => void save('svg')} testId="qr-export-svg-btn">
                SVG
              </GlassButton>
              <GlassButton disabled={!made?.verified_scannable} onClick={() => void save('pdf')} testId="qr-export-pdf-btn">
                PDF
              </GlassButton>
            </div>
            <div className="qr-more">
              <GlassButton size="sm" variant="ghost" disabled={!made} onClick={() => void copyPicture()}>
                <Copy className="w-4 h-4" /> Copy the picture
              </GlassButton>
              <GlassButton size="sm" variant="ghost" disabled={!made?.verified_scannable} onClick={() => void toPoster()} testId="qr-to-poster">
                <LayoutTemplate className="w-4 h-4" /> On a poster
              </GlassButton>
            </div>
          </aside>
        </div>
      )}

      {tab === 'many' && <Many style={style} onStyle={(part) => setStyle((s) => ({ ...s, ...part }))} notify={notify} given={table} />}

      {tab === 'scan' && <Reader scan={scan} wrong={scanWrong} busy={busy} over={over} notify={notify} onScan={setScan} onWrong={setScanWrong} onPicture={(b) => void read(b)} onFollow={(p) => void follow(p)} onCopy={copy} />}

      {tab === 'history' && (
        <section className="qr-list">
          <div className="md-library-bar">
            <label className="nx-field md-find">
              <Search className="w-4 h-4" />
              <input data-testid="qr-history-search" type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" aria-label="Search in your codes" />
            </label>
            <select className="md-select" value={only} onChange={(e) => setOnly(e.target.value)} data-testid="qr-history-type-filter" aria-label="Show">
              <option value="">Every kind</option>
              <option value="favourites">Favourites</option>
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
              <option value="whatsapp">WhatsApp</option>
            </select>
          </div>
          {list.length === 0 ? (
            <div className="md-empty">
              <QrCode className="w-9 h-9" strokeWidth={1.5} />
              <h3>{find || only ? 'Nothing found' : 'No codes yet'}</h3>
              <p>{find || only ? 'Try another word or show every kind.' : 'Codes you save appear here.'}</p>
              {!find && !only && (
                <GlassButton variant="primary" onClick={() => setTab('create')}>
                  Make a code
                </GlassButton>
              )}
            </div>
          ) : (
            <ul className="dl-list">
              {list.map((h) => {
                const Icon = iconOf(h.qr_type);
                const link = /^https?:/i.test(h.payload);
                return (
                  <li key={h.id} className="dl-row">
                    <span className="dl-icon">
                      <i>
                        <Icon className="w-5 h-5" />
                      </i>
                    </span>
                    {renaming?.id === h.id ? (
                      <form
                        className="dl-text qr-rename"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void nexusRpc('qr_rename_history', renaming)
                            .then(() => refresh())
                            .catch((x: unknown) => notify(said(x, 'It could not be renamed.'), 'error'))
                            .finally(() => setRenaming(null));
                        }}
                      >
                        <input
                          autoFocus
                          data-testid={`qr-rename-input-${h.id}`}
                          value={renaming.label}
                          onChange={(e) => setRenaming({ ...renaming, label: e.target.value })}
                          onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                          aria-label="New name"
                        />
                        <GlassButton size="sm" type="submit" variant="primary">
                          Save
                        </GlassButton>
                      </form>
                    ) : (
                      <span className="dl-text">
                        <strong title={h.label}>{h.label}</strong>
                        <small>{shortly(h.payload, h.qr_type, h.label)}</small>
                      </span>
                    )}
                    <span className="md-job-do">
                      <button type="button" className="nx-icon-btn" aria-pressed={h.favorite} aria-label={h.favorite ? 'Not a favourite any more' : 'Make it a favourite'} title="Favourite" onClick={() => void nexusRpc('qr_toggle_favorite', { id: h.id }).then(refresh).catch(() => undefined)}>
                        <Star className={`w-4 h-4 ${h.favorite ? 'fill-[var(--tone-amber)] text-[var(--tone-amber)]' : ''}`} />
                      </button>
                      <button type="button" className="md-open" onClick={() => again(h)}>
                        Show
                      </button>
                      <ActionMenu
                        label={`More for ${h.label}`}
                        actions={[
                          ...(link ? [{ id: 'open', label: 'Open the link', icon: ExternalLink, run: () => void follow(h.payload) }] : []),
                          { id: 'copy', label: 'Copy the content', icon: Copy, run: () => copy(h.payload, 'Content') },
                          { id: 'rename', label: 'Rename', icon: Pencil, run: () => setRenaming({ id: h.id, label: h.label }) },
                          { id: 'delete', label: 'Remove from the list', icon: Trash2, danger: true, apart: true, run: () => void nexusRpc('qr_delete_history', { id: h.id }).then(refresh).catch((x: unknown) => notify(said(x, 'It could not be removed.'), 'error')) },
                        ]}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      </Win>

      <ConfirmDialog
        open={doubt !== null}
        title="Look at this link first"
        message={`${lastDoubt.current?.destination ?? ''}\n\n${(lastDoubt.current?.warnings ?? []).join(' ')}`}
        confirmLabel="Open it anyway"
        cancelLabel="Do not open"
        danger
        onCancel={() => setDoubt(null)}
        onConfirm={() => {
          if (doubt?.destination) openExternalUrl(doubt.destination);
          setDoubt(null);
        }}
      />
    </div>
  );
};
