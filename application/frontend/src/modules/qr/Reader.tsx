/** Reading: a picture, what is copied, the camera, or what stands on the screen. What a code wants is shown before anything opens. */
import React, { useEffect, useRef, useState } from 'react';
import { CalendarPlus, Camera, CircleAlert, ClipboardPaste, Copy, ExternalLink, MonitorSmartphone, QrCode, Search } from 'lucide-react';
import { nexusRpc, openExternalUrl } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import type { QrSafetyReport, QrScanResult } from '../../types/nexus';
import { handOff } from '../../utils/handoff';
import { LANG } from '../../utils/lang';
import { PICTURES } from '../../utils/upright';
import type { Notify } from '../files/JobList';
import { dated, readCode } from './read';

const typeOf = (p: string): string => /^wifi:/i.test(p) ? 'wifi' : /^begin:vcard/i.test(p) ? 'contact' : /begin:vevent/i.test(p) ? 'event' : /^mailto:/i.test(p) ? 'email' : /^tel:/i.test(p) ? 'phone' : /^sms(to)?:/i.test(p) ? 'sms' : /^geo:/i.test(p) ? 'geo' : /^BCD\r?\n/.test(p) ? 'pay' : /^https:\/\/(wa\.me|api\.whatsapp\.com\/send)/i.test(p) ? 'whatsapp' : /^https?:/i.test(p) ? 'url' : 'text';
const land = (code: string) => { try { return new Intl.DisplayNames([LANG], { type: 'region' }).of(code) ?? code; } catch { return code; } };

export const Reader: React.FC<{
  scan: QrScanResult | null; wrong: string | null; busy: boolean; over: boolean; notify: Notify;
  onScan: (s: QrScanResult | null) => void; onWrong: (m: string | null) => void; onPicture: (b: Blob | undefined) => void;
  onFollow: (payload: string) => void; onCopy: (text: string, what: string) => void;
}> = ({ scan, wrong, busy, over, notify, onScan, onWrong, onPicture, onFollow, onCopy }) => {
  const [camera, setCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null), picture = useRef<HTMLInputElement>(null);
  const fromClipboard = async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return onPicture(await item.getType(type));
      }
      notify('There is no picture in the clipboard.', 'info');
    } catch { notify('This window may not read the clipboard. Press Ctrl+V instead.', 'info'); }
    return undefined;
  };
  /** One picture of a window or of the whole screen, chosen in the window of the system. Nothing is filmed or kept. */
  const fromScreen = async () => {
    onWrong(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const v = document.createElement('video');
      v.muted = true; v.srcObject = stream;
      await v.play();
      await new Promise((r) => window.setTimeout(r, 350)); // the window with the choices has to be gone first
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d', { alpha: false })?.drawImage(v, 0, 0);
      const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
      onPicture(b ?? undefined);
    } catch (e: unknown) { if ((e as Error)?.name !== 'NotAllowedError') onWrong('This window cannot see the screen. Copy a picture of the code (Win+Shift+S) and press Paste.'); } finally { stream?.getTracks().forEach((t) => t.stop()); }
  };
  useEffect(() => {
    if (!camera) return undefined;
    let gone = false, stream: MediaStream | null = null, timer = 0;
    const canvas = document.createElement('canvas');
    const look = async () => {
      const v = video.current;
      if (gone) return;
      if (v && v.videoWidth && !document.hidden) {
        const k = Math.min(1, 1100 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * k);
        canvas.height = Math.round(v.videoHeight * k);
        canvas.getContext('2d', { alpha: false })?.drawImage(v, 0, 0, canvas.width, canvas.height);
        try {
          const r = await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: canvas.toDataURL('image/jpeg', 0.85) });
          if (!gone) { onScan(r); onWrong(null); setCamera(false); }
          return;
        } catch { /* nothing in the picture yet */ }
      }
      if (!gone) timer = window.setTimeout(() => void look(), 200);
    };
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }).then((s) => {
      if (gone) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      if (video.current) { video.current.srcObject = s; void video.current.play().catch(() => undefined); }
      void look();
    }).catch(() => { if (!gone) { setCamera(false); onWrong('No camera was found, or NEXUS may not use it.'); } });
    if (!navigator.mediaDevices) { setCamera(false); onWrong('This window has no access to a camera.'); }
    return () => { gone = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = scan ? readCode(scan.payload, scan.qr_type) : null;
  const reading = scan && own && (scan.facts?.length ? { title: scan.qr_type === 'barcode' ? 'Bar code' : own.title, lines: scan.facts.map(([label, value]) => ({ label, value: label === 'Company registered in' ? land(value) : value })) } : own);
  const article = scan?.qr_type === 'barcode' && /^\d{8,14}$/.test(scan.payload);
  return (
    <div className="qr-panes" data-two="true">
      <section className="qr-read" data-over={over}>
        {camera ? <div className="qr-camera"><video ref={video} muted playsInline /><i /><p>Hold the code in front of the camera</p></div> : (
          <div className="qr-drop">
            <span className="qr-target"><i /><QrCode className="w-14 h-14" strokeWidth={1.3} /></span>
            <h3>{over ? 'Let go anywhere' : busy ? 'Reading the picture' : 'Drop or paste a picture of a code'}</h3>
            <p>QR codes, bar codes of shops and parcels, the ones on tickets. Read on this computer, and shown before anything opens.</p>
          </div>
        )}
        <div className="qr-read-do">
          {camera ? <GlassButton onClick={() => setCamera(false)}>Stop the camera</GlassButton> : <>
            <GlassButton variant="primary" loading={busy} onClick={() => picture.current?.click()}>Choose a picture</GlassButton>
            <GlassButton onClick={() => void fromClipboard()} testId="qr-paste-scan-btn"><ClipboardPaste className="w-4 h-4" /> Paste</GlassButton>
            <GlassButton onClick={() => { onWrong(null); setCamera(true); }} testId="qr-camera-btn"><Camera className="w-4 h-4" /> Camera</GlassButton>
            {typeof navigator.mediaDevices?.getDisplayMedia === 'function' && <GlassButton onClick={() => void fromScreen()} testId="qr-screen-btn"><MonitorSmartphone className="w-4 h-4" /> From the screen</GlassButton>}
          </>}
        </div>
        <input ref={picture} type="file" hidden accept={PICTURES} data-testid="qr-scan-file-input" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; onPicture(file); }} />
      </section>
      <aside className="pd-side qr-found" aria-live="polite">
        {!scan || !reading ? <p className="qr-nothing" data-tone={wrong ? 'bad' : undefined}>{wrong ?? 'What the code says appears here.'}</p> : (
          <div className="qr-found-in" data-testid="qr-scan-result">
            <h3>{reading.title}</h3>
            {reading.lines.length > 0 ? (
              <dl>{reading.lines.map((l) => (
                <div key={l.label}><dt>{l.label}</dt><dd>{l.value}</dd><button type="button" className="nx-icon-btn" aria-label={`Copy ${l.label.toLowerCase()}`} title="Copy" onClick={() => onCopy(l.label === 'IBAN' ? l.value.replace(/\s/g, '') : l.value, l.label)}><Copy className="w-4 h-4" /></button></div>
              ))}</dl>
            ) : <p className="qr-text">{scan.payload}</p>}
            {scan.safety.warnings.length > 0 && <ul className="md-notice"><CircleAlert className="w-4 h-4" /><span>{scan.safety.warnings.map((w) => <li key={w}>{w}</li>)}</span></ul>}
            <div className="flex flex-wrap gap-2">
              {scan.safety.is_url && <GlassButton variant="primary" onClick={() => onFollow(scan.payload)}><ExternalLink className="w-4 h-4" /> Open the link</GlassButton>}
              {scan.qr_type === 'event' && dated(scan.payload).DTSTART && <GlassButton variant="primary" testId="qr-to-count" onClick={() => { handOff({ module: 'count', intent: 'ics', text: scan.payload }); window.location.hash = 'count'; }}><CalendarPlus className="w-4 h-4" /> Count down to it</GlassButton>}
              {article && <GlassButton onClick={() => openExternalUrl(`https://duckduckgo.com/?q=${scan.payload}`)}><Search className="w-4 h-4" /> Search the number</GlassButton>}
              <GlassButton onClick={() => onCopy(scan.payload, 'Content')}><Copy className="w-4 h-4" /> Copy</GlassButton>
            </div>
            {(scan.all_payloads?.length ?? 0) > 1 && (
              <div className="qr-others" data-testid="qr-scan-multi-list">
                <h4>{scan.all_payloads!.length} codes in this picture</h4>
                {scan.all_payloads!.map((p) => <button key={p} type="button" aria-pressed={p === scan.payload} onClick={() => void nexusRpc<QrSafetyReport>('qr_evaluate_safety', { payload: p }).then((safety) => onScan({ ...scan, payload: p, safety, facts: [], qr_type: typeOf(p) }))}>{p}</button>)}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
