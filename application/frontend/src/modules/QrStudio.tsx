/** QR Studio page: make a code (kind, fields, look), read codes from pictures or the camera, and the saved list. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageTitle } from '../components/PageHead';
import { SPRING } from '../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Camera,
  CircleAlert,
  CircleCheck,
  ClipboardPaste,
  Contact,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Link2,
  ListPlus,
  Mail,
  MapPin,
  Pencil,
  Plus,
  Phone,
  QrCode,
  Search,
  Star,
  Trash2,
  Type,
  Wifi,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { QrGenerateRequest, QrGenerateResponse, QrHistoryItem, QrSafetyReport, QrScanResult } from '../types/nexus';
import { copyTextToClipboard, fileToDataUrl, nexusRpc, openExternalUrl, saveOutputFile } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { Win } from '../components/Win';
import { Morph } from './qr/Morph';
import { ConfirmDialog, GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import { NexusSlider } from '../components/NexusSlider';
import { isMotionDisabled } from '../utils/motion';
import { usePageDrop } from './files/bench';
import { useHandoff } from '../utils/handoff';
import { said, type Notify } from './files/JobList';
import { fieldsOf, readCode, shortly } from './qr/read';
import { logoOf, outline } from './qr/shape';

type Tab = 'create' | 'scan' | 'history';
type Kind = QrGenerateRequest['qr_type'];
type Shape = QrGenerateRequest['style'];

const KINDS: { id: Kind; label: string; icon: LucideIcon; hint: string }[] = [
  { id: 'url', label: 'Link', icon: Link2, hint: 'Write a link to see its code.' },
  { id: 'text', label: 'Text', icon: Type, hint: 'Write something to see its code.' },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi, hint: 'Write the name and the password of the network.' },
  { id: 'contact', label: 'Contact', icon: Contact, hint: 'Write at least a name.' },
  { id: 'email', label: 'Mail', icon: Mail, hint: 'Write an address to see its code.' },
  { id: 'phone', label: 'Phone', icon: Phone, hint: 'Write a number to see its code.' },
  { id: 'geo', label: 'Place', icon: MapPin, hint: 'Write both coordinates.' },
];
const iconOf = (k: string): LucideIcon => KINDS.find((x) => x.id === k)?.icon ?? QrCode;

const LOOKS: { id: string; label: string; shape: Shape; fg: string; to: string | null; bg: string }[] = [
  { id: 'classic', label: 'Classic', shape: 'square', fg: '#000000', to: null, bg: '#FFFFFF' },
  { id: 'modern', label: 'Soft', shape: 'rounded', fg: '#0F172A', to: null, bg: '#FFFFFF' },
  { id: 'branded', label: 'Dots', shape: 'dots', fg: '#1D4ED8', to: null, bg: '#FFFFFF' },
  { id: 'gradient', label: 'Two colours', shape: 'rounded', fg: '#1D4ED8', to: '#7C3AED', bg: '#FFFFFF' },
];

const EMPTY = {
  url: 'https://example.com', text: '', ssid: '', password: '', security: 'WPA', hidden: false, to: '', subject: '', body: '',
  name: '', org: '', tel: '', mail: '', site: '', phone: '', lat: '', lng: '',
};
type Fields = typeof EMPTY;

/** "44,41" is how half of Europe writes it, and 0 is a place, too. */
const degrees = (t: string): number | undefined => {
  const n = Number(t.trim().replace(',', '.'));
  return t.trim() && Number.isFinite(n) ? n : undefined;
};
const filled = (k: Kind, f: Fields): boolean =>
  ({
    url: f.url.trim() !== '',
    text: f.text.trim() !== '',
    wifi: f.ssid.trim() !== '' && (f.security === 'nopass' || f.password !== ''),
    contact: f.name.trim() !== '',
    email: f.to.includes('@'),
    phone: /\d/.test(f.phone),
    geo: degrees(f.lat) !== undefined && degrees(f.lng) !== undefined,
  })[k];

export const QrStudio: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [tab, setTab] = useState<Tab>('create');
  const [kind, setKind] = useState<Kind>('url');
  const [f, setF] = useState<Fields>(EMPTY);
  const [look, setLook] = useState(LOOKS[1]);
  const [logo, setLogo] = useState<string | null>(null);
  const [logoSize, setLogoSize] = useState(17);
  const [clear, setClear] = useState(false);
  const [size, setSize] = useState('1024');
  const [made, setMade] = useState<QrGenerateResponse | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [scan, setScan] = useState<QrScanResult | null>(null);
  const [scanWrong, setScanWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [over, setOver] = useState(false);
  const [doubt, setDoubt] = useState<QrSafetyReport | null>(null);
  const lastDoubt = useRef<QrSafetyReport | null>(null);
  if (doubt) lastDoubt.current = doubt;
  const [list, setList] = useState<QrHistoryItem[]>([]);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  useHandoff('qr', (h) => {
    if (!h.text) return;
    const link = /^https?:\/\/\S+$/i.test(h.text);
    setTab('create');
    setKind(link ? 'url' : 'text');
    setF({ ...EMPTY, [link ? 'url' : 'text']: h.text });
  });
  const video = useRef<HTMLVideoElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const still = isMotionDisabled();
  const put = (part: Partial<Fields>) => setF((x) => ({ ...x, ...part }));
  const ready = filled(kind, f);

  const request = useCallback(
    (save: boolean, px: number): Record<string, unknown> => ({
      qr_type: kind,
      url: f.url,
      text: f.text,
      wifi_ssid: f.ssid,
      wifi_password: f.password,
      wifi_encryption: f.security,
      wifi_hidden: f.hidden,
      email_to: f.to,
      email_subject: f.subject,
      email_body: f.body,
      contact_name: f.name,
      contact_org: f.org,
      contact_phone: f.tel,
      contact_email: f.mail,
      contact_url: f.site,
      phone: f.phone,
      geo_lat: degrees(f.lat),
      geo_lng: degrees(f.lng),
      fg_color: look.fg,
      bg_color: look.bg,
      fg_gradient_to: look.to,
      style: look.shape,
      size_px: px,
      logo_data_url: logo,
      logo_scale_pct: logo ? logoSize : null,
      logo_padding_units: logo ? 1 : null,
      quiet_zone: 4,
      transparent_bg: clear,
      save_to_history: save,
    }),
    [kind, f, look, logo, logoSize, clear]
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

  const refresh = useCallback(async () => {
    try {
      setList(await nexusRpc<QrHistoryItem[]>('qr_history', { favorites_only: only === 'favourites', search: find.trim() || undefined, qr_type: only && only !== 'favourites' ? only : undefined }));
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
      const blob = await (await fetch(made.png_data_url)).blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      notify('The picture is copied.', 'success');
    } catch {
      notify('This window may not copy pictures. Save the PNG instead.', 'error');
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

  /* ---- reading ------------------------------------------------------------- */

  const read = useCallback(async (file: Blob | undefined) => {
    if (!file) return;
    setTab('scan');
    setScan(null);
    setScanWrong(null);
    setBusy(true);
    try {
      setScan(await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: await fileToDataUrl(file as File) }));
    } catch (e: unknown) {
      setScanWrong(said(e, 'This picture could not be read.'));
    } finally {
      setBusy(false);
    }
  }, []);
  usePageDrop((dt) => void read(Array.from(dt.files).find((x) => x.type.startsWith('image/'))), (t) => setOver(t !== null));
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
  const fromClipboard = async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) {
          await read(await item.getType(type));
          return;
        }
      }
      notify('There is no picture in the clipboard.', 'info');
    } catch {
      notify('This window may not read the clipboard. Press Ctrl+V instead.', 'info');
    }
  };

  useEffect(() => {
    if (tab !== 'scan') setCamera(false);
  }, [tab]);
  useEffect(() => {
    if (!camera) return undefined;
    let gone = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const canvas = document.createElement('canvas');
    const look_ = async () => {
      const v = video.current;
      if (gone) return;
      if (v && v.videoWidth && !document.hidden) {
        const k = Math.min(1, 900 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * k);
        canvas.height = Math.round(v.videoHeight * k);
        canvas.getContext('2d', { alpha: false })?.drawImage(v, 0, 0, canvas.width, canvas.height);
        try {
          const r = await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: canvas.toDataURL('image/jpeg', 0.85) });
          if (!gone) {
            setScan(r);
            setScanWrong(null);
            setCamera(false);
          }
          return;
        } catch {
          // Nothing in the picture yet.
        }
      }
      if (!gone) timer = window.setTimeout(() => void look_(), 260);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        if (gone) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => undefined);
        }
        void look_();
      })
      .catch(() => {
        if (gone) return;
        setCamera(false);
        setScanWrong('No camera was found, or NEXUS may not use it.');
      });
    if (!navigator.mediaDevices) {
      setCamera(false);
      setScanWrong('This window has no access to a camera.');
    }
    return () => {
      gone = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera]);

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
    const known = KINDS.some((k) => k.id === h.qr_type);
    setKind(known ? (h.qr_type as Kind) : 'text');
    setF({ ...EMPTY, ...fieldsOf(h.payload, known ? h.qr_type : 'text') });
    setLook({ id: LOOKS.find((l) => !l.to && l.shape === h.style && l.fg === h.fg_color.toUpperCase())?.id ?? 'own', label: '', shape: h.style as Shape, fg: h.fg_color.toUpperCase(), to: null, bg: h.bg_color.toUpperCase() });
    setTab('create');
  };
  const copy = (text: string, what: string) => void copyTextToClipboard(text).then((ok) => notify(ok ? `${what} copied.` : 'It could not be copied.', ok ? 'success' : 'error'));

  const reading = scan ? readCode(scan.payload, scan.qr_type) : null;
  const status = made?.validation.status;
  const Hint = KINDS.find((k) => k.id === kind)!;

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
                <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} data-kind={k.id} data-testid={`qr-type-${k.id}`} onClick={() => setKind(k.id)}>
                  <i className="nx-tile"><k.icon /></i>
                  <span>{k.label}</span>
                </button>
              ))}
            </div>
          <section className="qr-form">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={kind}
                className="qr-fields pd-side"
                initial={still ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={still ? undefined : { opacity: 0, y: -6 }}
                transition={{ duration: still ? 0 : 0.14 }}
              >
                {kind === 'url' && <Field label="Link" value={f.url} onChange={(url) => put({ url })} placeholder="https://example.com" testId="qr-url-input" wide />}
                {kind === 'text' && <Field label="Text" value={f.text} onChange={(text) => put({ text })} placeholder="A message, a code, anything" testId="qr-text-input" area wide />}
                {kind === 'wifi' && (
                  <>
                    <Field label="Network" value={f.ssid} onChange={(ssid) => put({ ssid })} placeholder="Name of the Wi-Fi" testId="qr-wifi-ssid" />
                    <Field label="Password" value={f.password} onChange={(password) => put({ password })} placeholder={f.security === 'nopass' ? 'Not needed' : ''} disabled={f.security === 'nopass'} testId="qr-wifi-password" />
                    <div className="pd-field">
                      <span>Security</span>
                      <SegmentedGlassBar<string>
                        layoutId="qr-wifi-security"
                        size="sm"
                        fullWidth
                        ariaLabel="Security"
                        value={f.security}
                        onChange={(security) => put({ security })}
                        options={[
                          { id: 'WPA', label: 'WPA', title: 'WPA, WPA2 and WPA3', testId: 'qr-wifi-sec-wpa' },
                          { id: 'WEP', label: 'WEP', testId: 'qr-wifi-sec-wep' },
                          { id: 'nopass', label: 'Open', testId: 'qr-wifi-sec-nopass' },
                        ]}
                      />
                    </div>
                    <label className="fw-keep qr-check">
                      <input type="checkbox" checked={f.hidden} onChange={(e) => put({ hidden: e.target.checked })} />
                      <span>
                        Hidden network
                        <small>Its name is not shown in the list of networks</small>
                      </span>
                    </label>
                  </>
                )}
                {kind === 'contact' && (
                  <>
                    <Field label="Name" value={f.name} onChange={(name) => put({ name })} placeholder="Anna Conti" testId="qr-contact-name" />
                    <Field label="Company" value={f.org} onChange={(org) => put({ org })} />
                    <Field label="Phone" value={f.tel} onChange={(tel) => put({ tel })} placeholder="+39 333 1234567" type="tel" />
                    <Field label="Mail" value={f.mail} onChange={(mail) => put({ mail })} placeholder="anna@example.com" type="email" />
                    <Field label="Website" value={f.site} onChange={(site) => put({ site })} wide />
                  </>
                )}
                {kind === 'email' && (
                  <>
                    <Field label="To" value={f.to} onChange={(to) => put({ to })} placeholder="anna@example.com" type="email" testId="qr-email-to" />
                    <Field label="Subject" value={f.subject} onChange={(subject) => put({ subject })} />
                    <Field label="Text" value={f.body} onChange={(body) => put({ body })} area wide />
                  </>
                )}
                {kind === 'phone' && <Field label="Number" value={f.phone} onChange={(phone) => put({ phone })} placeholder="+39 0544 123456" type="tel" testId="qr-phone-input" wide />}
                {kind === 'geo' && (
                  <>
                    <Field label="Latitude" value={f.lat} onChange={(lat) => put({ lat })} placeholder="44.4184" testId="qr-geo-lat" />
                    <Field label="Longitude" value={f.lng} onChange={(lng) => put({ lng })} placeholder="12.2035" testId="qr-geo-lng" />
                  </>
                )}
              </motion.div>
            </AnimatePresence>

            <h3>Look</h3>
            <div className="qr-looks" role="radiogroup" aria-label="Look">
              {LOOKS.map((l) => (
                <button key={l.id} type="button" role="radio" aria-checked={look.id === l.id} data-testid={`qr-preset-${l.id}`} onClick={() => setLook(l)}>
                  <svg viewBox="0 0 10 10" aria-hidden="true">
                    <defs>
                      <linearGradient id={`qr-l-${l.id}`} gradientUnits="userSpaceOnUse" x1="1.5" y1="1.5" x2="8.5" y2="8.5">
                        <stop offset="0" stopColor={l.fg} />
                        <stop offset="1" stopColor={l.to ?? l.fg} />
                      </linearGradient>
                    </defs>
                    <rect width="10" height="10" rx="1.9" fill={l.bg} />
                    <path transform="translate(1.5 1.5)" d={outline(l.shape)} fill={`url(#qr-l-${l.id})`} />
                  </svg>
                  {l.label}
                </button>
              ))}
            </div>
            <div className="qr-tune">
              <label className="qr-well">
                <i style={{ background: look.fg }} />
                Code
                <input type="color" value={look.fg} aria-label="Colour of the code" onChange={(e) => setLook({ ...look, id: 'own', fg: e.target.value.toUpperCase() })} />
              </label>
              {look.to && (
                <label className="qr-well">
                  <i style={{ background: look.to }} />
                  Second colour
                  <input type="color" value={look.to} aria-label="Second colour" onChange={(e) => setLook({ ...look, id: 'own', to: e.target.value.toUpperCase() })} />
                </label>
              )}
              <label className="qr-well" data-off={clear}>
                <i style={{ background: look.bg }} />
                Background
                <input type="color" value={look.bg} aria-label="Colour of the background" onChange={(e) => setLook({ ...look, id: 'own', bg: e.target.value.toUpperCase() })} />
              </label>
              <label className="fw-keep qr-check">
                <input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
                <span>No background</span>
              </label>
            </div>
            <div className="qr-logo">
              {logo ? (
                <>
                  <img src={logo} alt="" />
                  <div className="pd-field">
                    <span>
                      Size of the logo <em>{logoSize} %</em>
                    </span>
                    <NexusSlider variant="mechanical" size="sm" min={10} max={20} step={1} value={logoSize} onChange={setLogoSize} ariaLabel="Size of the logo" formatValue={(v) => `${v} %`} testId="qr-logo-scale" className="w-full" />
                  </div>
                  <button type="button" className="nx-icon-btn" aria-label="Remove the logo" title="Remove" onClick={() => setLogo(null)}>
                    <X className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <GlassButton size="sm" onClick={() => logoInput.current?.click()}>
                  <ImagePlus className="w-4 h-4" /> Put a logo in the middle
                </GlassButton>
              )}
              <input
                ref={logoInput}
                type="file"
                hidden
                accept="image/*"
                data-testid="qr-logo-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void logoOf(file).then(setLogo).catch(() => notify('This picture cannot be opened as a logo.', 'error'));
                }}
              />
            </div>
          </section>

          <aside className="pd-side qr-result" data-old={(old && Boolean(made)) || undefined}>
            <div className="qr-code" data-clear={clear}>
              <AnimatePresence mode="popLayout" initial={false}>
                {made ? (
                  <motion.div key="code" initial={still ? false : { opacity: 0, scale: 0.8, rotateX: 40 }} animate={{ opacity: 1, scale: 1, rotateX: 0 }} exit={still ? undefined : { opacity: 0, scale: 0.9, transition: { duration: 0.14 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}>
                    <Morph src={made.png_data_url} checked={status === 'verified'} />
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
                {made && made.safety.warnings.length > 0 && <small>{made.safety.warnings[0]}</small>}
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
            </div>
          </aside>
        </div>
      )}

      {tab === 'scan' && (
        <div className="qr-panes" data-two="true">
          <section className="qr-read" data-over={over}>
            {camera ? (
              <div className="qr-camera">
                <video ref={video} muted playsInline />
                <i />
                <p>Hold the code in front of the camera</p>
              </div>
            ) : (
              <div className="qr-drop">
                <span className="qr-target">
                  <i />
                  <QrCode className="w-14 h-14" strokeWidth={1.3} />
                </span>
                <h3>{over ? 'Let go anywhere' : busy ? 'Reading the picture' : 'Drop or paste a picture of a code'}</h3>
                <p>It is read on this computer. NEXUS shows what is inside before anything opens.</p>
              </div>
            )}
            <div className="qr-read-do">
              {camera ? (
                <GlassButton onClick={() => setCamera(false)}>Stop the camera</GlassButton>
              ) : (
                <>
                  <GlassButton variant="primary" loading={busy} onClick={() => picture.current?.click()}>
                    Choose a picture
                  </GlassButton>
                  <GlassButton onClick={() => void fromClipboard()} testId="qr-paste-scan-btn">
                    <ClipboardPaste className="w-4 h-4" /> Paste
                  </GlassButton>
                  <GlassButton
                    onClick={() => {
                      setScanWrong(null);
                      setCamera(true);
                    }}
                  >
                    <Camera className="w-4 h-4" /> Camera
                  </GlassButton>
                </>
              )}
            </div>
            <input
              ref={picture}
              type="file"
              hidden
              accept="image/*"
              data-testid="qr-scan-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void read(file);
              }}
            />
          </section>
          <aside className="pd-side qr-found" aria-live="polite">
            {!scan || !reading ? (
              <p className="qr-nothing" data-tone={scanWrong ? 'bad' : undefined}>
                {scanWrong ?? 'What the code says appears here.'}
              </p>
            ) : (
              <div className="qr-found-in" data-testid="qr-scan-result">
                <h3>{reading.title}</h3>
                {reading.lines.length > 0 ? (
                  <dl>
                    {reading.lines.map((l) => (
                      <div key={l.label}>
                        <dt>{l.label}</dt>
                        <dd>{l.value}</dd>
                        <button type="button" className="nx-icon-btn" aria-label={`Copy ${l.label.toLowerCase()}`} title="Copy" onClick={() => copy(l.value, l.label)}>
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="qr-text">{scan.payload}</p>
                )}
                {scan.safety.warnings.length > 0 && (
                  <ul className="md-notice">
                    <CircleAlert className="w-4 h-4" />
                    <span>
                      {scan.safety.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </span>
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  {scan.safety.is_url && (
                    <GlassButton variant="primary" onClick={() => void follow(scan.payload)}>
                      <ExternalLink className="w-4 h-4" /> Open the link
                    </GlassButton>
                  )}
                  <GlassButton onClick={() => copy(scan.payload, 'Content')}>
                    <Copy className="w-4 h-4" /> Copy
                  </GlassButton>
                </div>
                {(scan.all_payloads?.length ?? 0) > 1 && (
                  <div className="qr-others" data-testid="qr-scan-multi-list">
                    <h4>{scan.all_payloads!.length} codes in this picture</h4>
                    {scan.all_payloads!.map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={p === scan.payload}
                        onClick={() =>
                          void nexusRpc<QrSafetyReport>('qr_evaluate_safety', { payload: p }).then((safety) =>
                            setScan({ ...scan, payload: p, safety, qr_type: /^wifi:/i.test(p) ? 'wifi' : /^begin:vcard/i.test(p) ? 'contact' : /^mailto:/i.test(p) ? 'email' : /^tel:/i.test(p) ? 'phone' : /^geo:/i.test(p) ? 'geo' : /^https?:/i.test(p) ? 'url' : 'text' })
                          )
                        }
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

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

const Field: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  testId?: string;
  area?: boolean;
  wide?: boolean;
  disabled?: boolean;
}> = ({ label, value, onChange, placeholder, type = 'text', testId, area, wide, disabled }) => (
  <label className="pd-field" data-wide={wide}>
    <span>{label}</span>
    {area ? (
      <textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} />
    ) : (
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} disabled={disabled} spellCheck={false} autoComplete="off" />
    )}
  </label>
);

