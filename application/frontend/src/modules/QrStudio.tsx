import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  QrCode,
  ScanLine,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  QrGenerateRequest,
  QrGenerateResponse,
  QrHistoryItem,
  QrSafetyReport,
  QrScanResult,
} from '../types/nexus';
import {
  fileToDataUrl,
  nexusRpc,
  openExternalUrl,
  triggerBrowserDownload,
} from '../api/client';
import {
  AnimatedTabViewport,
  ConfirmDialog,
  GlassButton,
  GlassCard,
  SegmentedGlassBar,
  StatusBadge,
} from '../components/GlassUI';
import { NexusSlider } from '../components/NexusSlider';

interface Props {
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const QrStudio: React.FC<Props> = ({ notify }) => {
  const [tab, setTab] = useState<'create' | 'scan' | 'history'>('create');

  // Generator state
  const [qrType, setQrType] = useState<QrGenerateRequest['qr_type']>('url');
  const [urlVal, setUrlVal] = useState('https://example.com');
  const [textVal, setTextVal] = useState('');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiEncryption, setWifiEncryption] = useState('WPA');
  const [wifiHidden, setWifiHidden] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactOrg, setContactOrg] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactUrl, setContactUrl] = useState('');
  const [phoneVal, setPhoneVal] = useState('');
  const [geoLat, setGeoLat] = useState('');
  const [geoLng, setGeoLng] = useState('');

  const [fgColor, setFgColor] = useState('#0F172A');
  const [bgColor, setBgColor] = useState('#FFFFFF');
  const [style, setStyle] = useState<'square' | 'rounded' | 'dots'>('rounded');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);

  // r18 advanced styling (progressively disclosed)
  const [preset, setPreset] = useState<'classic' | 'modern' | 'branded' | 'gradient'>('modern');
  const [gradientTo, setGradientTo] = useState('#7C3AED');
  const [quietZone, setQuietZone] = useState(4);
  const [logoScalePct, setLogoScalePct] = useState(17);
  const [logoPadUnits, setLogoPadUnits] = useState(3);
  const [transparentBg, setTransparentBg] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [exportSize, setExportSize] = useState(512);

  const [generated, setGenerated] = useState<QrGenerateResponse | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  // Scanner state
  const [scanResult, setScanResult] = useState<QrScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Safety gate before opening URL
  const [pendingUnsafeUrl, setPendingUnsafeUrl] = useState<{
    url: string;
    safety: QrSafetyReport;
  } | null>(null);

  // History state
  const [history, setHistory] = useState<QrHistoryItem[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [pasteBusy, setPasteBusy] = useState(false);

  // r18: four curated presets — every mapping is explicit and honest; the
  // preview immediately re-validates through the backend engine.
  const applyPreset = (p: 'classic' | 'modern' | 'branded' | 'gradient') => {
    setPreset(p);
    if (p === 'classic') {
      setStyle('square');
      setFgColor('#000000');
      setBgColor('#FFFFFF');
      setLogoDataUrl(null);
    } else if (p === 'modern') {
      setStyle('rounded');
      setFgColor('#0F172A');
      setBgColor('#F8FAFC');
    } else if (p === 'branded') {
      setStyle('dots');
      setFgColor('#1D4ED8');
      setBgColor('#FFFFFF');
      if (!logoDataUrl) {
        notify('Branded preset — upload a center logo in Advanced styling.', 'info');
        setAdvancedOpen(true);
      }
    } else {
      setStyle('rounded');
      setFgColor('#1D4ED8');
      setGradientTo('#7C3AED');
      setBgColor('#FFFFFF');
      setLogoDataUrl(null);
    }
  };

  const handlePasteScan = async () => {
    if (pasteBusy) return;
    setPasteBusy(true);
    try {
      const items = await navigator.clipboard.read();
      let done = false;
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) {
          const blob = await item.getType(type);
          const buf = await blob.arrayBuffer();
          const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
          setScanError(null);
          setScanResult(null);
          const res = await nexusRpc<QrScanResult>('qr_scan_base64', {
            image_b64: `data:${type};base64,${b64}`,
          });
          setScanResult(res);
          done = true;
          break;
        }
      }
      if (!done) notify('No image found in the clipboard.', 'error');
    } catch {
      notify('Clipboard access denied or no image available.', 'error');
    } finally {
      setPasteBusy(false);
    }
  };

  const submitRename = async () => {
    if (!renamingId) return;
    try {
      await nexusRpc('qr_rename_history', { id: renamingId, label: renameValue });
      setRenamingId(null);
      await loadHistory();
      notify('Entry renamed.', 'success');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Rename failed', 'error');
    }
  };

  const buildRequest = (saveToHistory: boolean, sizeOverride?: number): QrGenerateRequest => ({
    qr_type: qrType,
    url: urlVal,
    text: textVal,
    wifi_ssid: wifiSsid,
    wifi_password: wifiPassword,
    wifi_encryption: wifiEncryption,
    wifi_hidden: wifiHidden,
    email_to: emailTo,
    email_subject: emailSubject,
    email_body: emailBody,
    contact_name: contactName,
    contact_org: contactOrg,
    contact_phone: contactPhone,
    contact_email: contactEmail,
    contact_url: contactUrl,
    phone: phoneVal,
    geo_lat: qrType === 'geo' ? Number(geoLat) || undefined : undefined,
    geo_lng: qrType === 'geo' ? Number(geoLng) || undefined : undefined,
    fg_color: fgColor,
    bg_color: bgColor,
    style,
    size_px: sizeOverride ?? 512,
    logo_data_url: logoDataUrl,
    save_to_history: saveToHistory,
    fg_gradient_to: preset === 'gradient' ? gradientTo : null,
    quiet_zone: quietZone,
    logo_scale_pct: logoDataUrl ? logoScalePct : null,
    logo_padding_units: logoDataUrl ? logoPadUnits : null,
    transparent_bg: transparentBg,
  });

  const loadHistory = async () => {
    try {
      const list = await nexusRpc<QrHistoryItem[]>('qr_history', {
        favorites_only: favoritesOnly,
        search: historySearch.trim() || undefined,
        qr_type: historyTypeFilter || undefined,
      });
      setHistory(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadHistory();
  }, [favoritesOnly, historySearch, historyTypeFilter]);

  // Initial live preview generation (immediate on mount, debounced on edits)
  useEffect(() => {
    let cancelled = false;
    const delay = generated === null ? 0 : 120;
    const t = setTimeout(() => {
      nexusRpc<QrGenerateResponse>('qr_generate', buildRequest(false) as unknown as Record<string, unknown>)
        .then((res) => {
          if (!cancelled) {
            setGenerated(res);
            setGenError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setGenError(err instanceof Error ? err.message : 'Invalid QR parameters');
          }
        });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    qrType,
    urlVal,
    textVal,
    wifiSsid,
    wifiPassword,
    wifiEncryption,
    wifiHidden,
    emailTo,
    emailSubject,
    emailBody,
    contactName,
    contactOrg,
    contactPhone,
    contactEmail,
    contactUrl,
    phoneVal,
    geoLat,
    geoLng,
    fgColor,
    bgColor,
    style,
    logoDataUrl,
    preset,
    gradientTo,
    quietZone,
    logoScalePct,
    logoPadUnits,
    transparentBg,
  ]);

  const saveQrToHistory = async () => {
    try {
      const res = await nexusRpc<QrGenerateResponse>(
        'qr_generate',
        buildRequest(true) as unknown as Record<string, unknown>
      );
      setGenerated(res);
      await loadHistory();
      notify('QR code validated and saved to history.', 'success');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Save failed', 'error');
    }
  };

  const exportQr = async (format: 'png' | 'svg' | 'pdf') => {
    try {
      const res = await nexusRpc<{
        output_path: string;
        format: string;
        verification: { status: string; notes: string[] };
      }>('qr_export', {
        format,
        request: buildRequest(true, exportSize),
      });
      await loadHistory();
      triggerBrowserDownload(res.output_path, `nexus_qr_${exportSize}px.${format}`);
      const v = res.verification;
      const detail = v.notes[0] ?? '';
      if (v.status === 'verified') {
        notify(`Exported .${format.toUpperCase()} (${exportSize}px) — independent verification passed. ${detail}`, 'success');
      } else if (v.status === 'not_raster_tested') {
        notify(`Exported .${format.toUpperCase()} — ${detail}`, 'info');
      } else {
        notify(`Export saved but verification FAILED: ${detail}`, 'error');
      }
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'QR export failed', 'error');
    }
  };

  const handleLogoUpload = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    const dUrl = await fileToDataUrl(files[0]);
    if (!unmountedRef.current) setLogoDataUrl(dUrl);
  };

  const handleScanFile = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    setScanError(null);
    setScanResult(null);
    try {
      const dUrl = await fileToDataUrl(files[0]);
      if (unmountedRef.current) return;
      const res = await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: dUrl });
      if (unmountedRef.current) return;
      setScanResult(res);
      notify('QR code decoded successfully.', 'success');
    } catch (e: unknown) {
      if (!unmountedRef.current) {
        setScanError(e instanceof Error ? e.message : 'No QR code detected in image');
      }
    }
  };

  const webcamAttachTimerRef = useRef<number | null>(null);

  const stopWebcam = () => {
    if (webcamAttachTimerRef.current !== null) {
      window.clearTimeout(webcamAttachTimerRef.current);
      webcamAttachTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setWebcamActive(false);
  };

  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopWebcam();
    };
  }, []);

  useEffect(() => {
    if (tab !== 'scan' && webcamActive) {
      stopWebcam();
    }
  }, [tab, webcamActive]);

  const startWebcam = async () => {
    setScanError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Webcam API is not available in this environment. Use image upload scanning.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      if (unmountedRef.current || tab !== 'scan') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setWebcamActive(true);
      if (webcamAttachTimerRef.current !== null) {
        window.clearTimeout(webcamAttachTimerRef.current);
      }
      webcamAttachTimerRef.current = window.setTimeout(() => {
        webcamAttachTimerRef.current = null;
        if (!unmountedRef.current && videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch {
      setScanError('Camera device not detected or permission denied. Upload an image file instead.');
    }
  };

  // Poll webcam frames while active (downscales to <=720px JPEG & prevents overlapping RPCs)
  useEffect(() => {
    if (!webcamActive) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    let inFlight = false;

    const interval = window.setInterval(async () => {
      if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      const v = videoRef.current;
      if (!v || v.videoWidth === 0 || !ctx) return;
      inFlight = true;
      const scale = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
      const targetW = Math.max(1, Math.round(v.videoWidth * scale));
      const targetH = Math.max(1, Math.round(v.videoHeight * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(v, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      try {
        const res = await nexusRpc<QrScanResult>('qr_scan_base64', { image_b64: dataUrl });
        setScanResult(res);
        stopWebcam();
        notify('Webcam QR code captured!', 'success');
      } catch {
        // Keep scanning until a QR enters frame
      } finally {
        inFlight = false;
      }
    }, 650);
    return () => {
      window.clearInterval(interval);
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [webcamActive]);

  const requestOpenDestination = async (payload: string) => {
    try {
      const safety = await nexusRpc<QrSafetyReport>('qr_evaluate_safety', { payload });
      if (!safety.is_url || !safety.destination) {
        notify('Payload is not a web URL.', 'info');
        return;
      }
      if (safety.status !== 'safe' || safety.warnings.length > 0) {
        setPendingUnsafeUrl({ url: safety.destination, safety });
        return;
      }
      openExternalUrl(safety.destination);
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Unable to inspect destination', 'error');
    }
  };

  const toggleFav = async (id: string) => {
    try {
      await nexusRpc('qr_toggle_favorite', { id });
      await loadHistory();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to toggle favorite', 'error');
    }
  };

  const deleteHist = async (id: string) => {
    try {
      await nexusRpc('qr_delete_history', { id });
      await loadHistory();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to delete QR record', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="nexus-module-header-badge">
            <QrCode className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">QR Studio</h2>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Custom styled QR generation, pre-export decoder validation, PNG/SVG/PDF export & image/webcam scanner
            </p>
          </div>
        </div>
        <SegmentedGlassBar<'create' | 'scan' | 'history'>
          layoutId="qr-studio-tabs"
          value={tab}
          onChange={setTab}
          size="sm"
          options={[
            { id: 'create', label: 'Generator', testId: 'qr-tab-create' },
            { id: 'scan', label: 'QR Scanner', testId: 'qr-tab-scan' },
            { id: 'history', label: 'History & Favorites', testId: 'qr-tab-history' },
          ]}
        />
      </div>

      <AnimatedTabViewport activeKey={tab}>
      {tab === 'create' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Configuration Panel */}
          <GlassCard className="lg:col-span-7 space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                1. QR Payload Type
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {(
                  [
                    ['url', 'Website'],
                    ['text', 'Text'],
                    ['wifi', 'Wi-Fi'],
                    ['email', 'Email'],
                    ['contact', 'Contact'],
                    ['phone', 'Phone'],
                    ['geo', 'Location'],
                  ] as const
                ).map(([id, lbl]) => (
                  <GlassButton
                    key={id}
                    size="sm"
                    variant={qrType === id ? 'primary' : 'secondary'}
                    onClick={() => setQrType(id)}
                    testId={`qr-type-${id}`}
                  >
                    {lbl}
                  </GlassButton>
                ))}
              </div>
            </div>

            {/* Dynamic Form per QR Type */}
            <div className="space-y-3 pt-1">
              {qrType === 'url' && (
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Website URL
                  </label>
                  <input
                    data-testid="qr-url-input"
                    type="text"
                    value={urlVal}
                    onChange={(e) => setUrlVal(e.target.value)}
                    placeholder="https://nexus.example.com"
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}

              {qrType === 'text' && (
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Plain Text Content
                  </label>
                  <textarea
                    rows={3}
                    value={textVal}
                    onChange={(e) => setTextVal(e.target.value)}
                    placeholder="Enter text message or serial code..."
                    className="liquid-input w-full rounded-xl p-3 text-sm"
                  />
                </div>
              )}

              {qrType === 'wifi' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                      Network SSID
                    </label>
                    <input
                      type="text"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="Office-5GHz"
                      className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                      Password
                    </label>
                    <input
                      type="text"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="Network key"
                      className="liquid-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--text-secondary)] mb-1">
                      Security
                    </label>
                    <SegmentedGlassBar<'WPA' | 'WEP' | 'nopass'>
                      layoutId="qr-wifi-security-slider"
                      size="xs"
                      fullWidth
                      fusion
                      value={wifiEncryption as 'WPA' | 'WEP' | 'nopass'}
                      onChange={(next) => setWifiEncryption(next)}
                      options={[
                        { id: 'WPA', label: 'WPA/WPA2/WPA3', accent: '#1D4ED8', testId: 'qr-wifi-sec-wpa' },
                        { id: 'WEP', label: 'WEP', accent: '#D97706', testId: 'qr-wifi-sec-wep' },
                        { id: 'nopass', label: 'Open', accent: '#0D9488', testId: 'qr-wifi-sec-nopass' },
                      ]}
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={wifiHidden}
                        onChange={(e) => setWifiHidden(e.target.checked)}
                        className="rounded accent-[var(--nexus-accent)]"
                      />
                      Hidden SSID
                    </label>
                  </div>
                </div>
              )}

              {qrType === 'email' && (
                <div className="space-y-2.5">
                  <input
                    type="email"
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="recipient@example.com"
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    placeholder="Subject line"
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                  />
                  <textarea
                    rows={2}
                    value={emailBody}
                    onChange={(e) => setEmailBody(e.target.value)}
                    placeholder="Message body..."
                    className="liquid-input w-full rounded-xl p-3 text-sm"
                  />
                </div>
              )}

              {qrType === 'contact' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Full Name *"
                    className="liquid-input rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={contactOrg}
                    onChange={(e) => setContactOrg(e.target.value)}
                    placeholder="Organization"
                    className="liquid-input rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+1 555 0199"
                    className="liquid-input rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="email@company.com"
                    className="liquid-input rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="url"
                    value={contactUrl}
                    onChange={(e) => setContactUrl(e.target.value)}
                    placeholder="https://company.com"
                    className="liquid-input sm:col-span-2 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              )}

              {qrType === 'geo' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Latitude (-90 … 90)
                  </label>
                  <input
                    data-testid="qr-geo-lat"
                    className="w-full rounded-xl glass-track px-3 py-2 text-sm"
                    value={geoLat}
                    onChange={(e) => setGeoLat(e.target.value)}
                    placeholder="44.494237"
                    inputMode="decimal"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Longitude (-180 … 180)
                  </label>
                  <input
                    data-testid="qr-geo-lng"
                    className="w-full rounded-xl glass-track px-3 py-2 text-sm"
                    value={geoLng}
                    onChange={(e) => setGeoLng(e.target.value)}
                    placeholder="11.346464"
                    inputMode="decimal"
                  />
                </div>
                <p className="col-span-2 text-[11px] text-[var(--text-muted)]">
                  Encodes a standard <code>geo:</code> URI (WGS84 decimal degrees, 6 decimals ≈ 0.1 m).
                </p>
              </div>
            )}

            {qrType === 'phone' && (
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Telephone Number
                  </label>
                  <input
                    type="tel"
                    value={phoneVal}
                    onChange={(e) => setPhoneVal(e.target.value)}
                    placeholder="+39 051 1234567"
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}
            </div>

            {/* Styling Controls */}
            <div className="pt-3 border-t border-[var(--glass-border)] space-y-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                2. Design Preset
              </label>
              <div className="grid grid-cols-4 gap-1.5" data-testid="qr-preset-row">
                {(
                  [
                    ['classic', 'Classic'],
                    ['modern', 'Modern'],
                    ['branded', 'Branded'],
                    ['gradient', 'Gradient'],
                  ] as const
                ).map(([p, lbl]) => (
                  <GlassButton
                    key={p}
                    size="sm"
                    variant={preset === p ? 'primary' : 'secondary'}
                    onClick={() => applyPreset(p)}
                    testId={`qr-preset-${p}`}
                  >
                    {lbl}
                  </GlassButton>
                ))}
              </div>

              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] pt-1">
                3. Appearance & Center Logo
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <span className="block text-xs text-[var(--text-muted)] mb-1">Foreground</span>
                  <div className="flex items-center gap-2 liquid-glass-subtle rounded-xl px-2.5 py-1.5">
                    <input
                      type="color"
                      value={fgColor}
                      onChange={(e) => setFgColor(e.target.value.toUpperCase())}
                      className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-xs font-mono">{fgColor}</span>
                  </div>
                </div>
                <div>
                  <span className="block text-xs text-[var(--text-muted)] mb-1">Background</span>
                  <div className="flex items-center gap-2 liquid-glass-subtle rounded-xl px-2.5 py-1.5">
                    <input
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value.toUpperCase())}
                      className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-xs font-mono">{bgColor}</span>
                  </div>
                </div>
                <div className="col-span-2">
                  <span className="block text-xs text-[var(--text-muted)] mb-1">Module Style</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['square', 'rounded', 'dots'] as const).map((s) => (
                      <GlassButton
                        key={s}
                        size="sm"
                        variant={style === s ? 'primary' : 'secondary'}
                        onClick={() => setStyle(s)}
                      >
                        {s.charAt(0).toUpperCase() + s.slice(1)}
                      </GlassButton>
                    ))}
                  </div>
                </div>
              </div>

              {/* r18: advanced controls — progressively disclosed */}
              <button
                type="button"
                className="text-xs text-[var(--nexus-accent-ink)] inline-flex items-center gap-1.5 self-start"
                onClick={() => setAdvancedOpen((v) => !v)}
                data-testid="qr-advanced-toggle"
              >
                {advancedOpen ? '▾' : '▸'} Advanced styling
              </button>
              {advancedOpen && (
                <div className="space-y-2.5 rounded-2xl glass-track p-3" data-testid="qr-advanced-panel">
                  {preset === 'gradient' && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[var(--text-muted)] w-36">Gradient end color</span>
                      <input
                        type="color"
                        value={gradientTo}
                        onChange={(e) => setGradientTo(e.target.value.toUpperCase())}
                        className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span className="text-xs font-mono">{gradientTo}</span>
                    </div>
                  )}
                  {logoDataUrl && (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[var(--text-muted)] w-36">Logo size ({logoScalePct}%)</span>
                        <NexusSlider
                          variant="precision"
                          size="sm"
                          min={10}
                          max={20}
                          step={1}
                          value={logoScalePct}
                          onChange={setLogoScalePct}
                          ariaLabel="Logo size percentage"
                          formatValue={(v) => `${v}%`}
                          ticks={11}
                          testId="qr-logo-scale"
                          className="flex-1"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[var(--text-muted)] w-36">Logo padding ({logoPadUnits} modules)</span>
                        <NexusSlider
                          variant="precision"
                          size="sm"
                          min={2}
                          max={6}
                          step={1}
                          value={logoPadUnits}
                          onChange={setLogoPadUnits}
                          ariaLabel="Logo padding modules"
                          formatValue={(v) => `${v} modules`}
                          ticks={5}
                          testId="qr-logo-pad"
                          className="flex-1"
                        />
                      </div>
                    </>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[var(--text-muted)] w-36">Quiet zone</span>
                    <select
                      value={quietZone}
                      onChange={(e) => setQuietZone(Number(e.target.value))}
                      className="liquid-input rounded-lg px-2 py-1 text-xs"
                    >
                      {[4, 6, 8].map((q) => (
                        <option key={q} value={q}>{q} modules{q === 4 ? ' (spec minimum)' : ''}</option>
                      ))}
                    </select>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={transparentBg}
                      onChange={(e) => setTransparentBg(e.target.checked)}
                      className="rounded accent-[var(--nexus-accent)]"
                    />
                    Transparent background (PNG)
                  </label>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer liquid-glass-subtle px-3 py-2 rounded-xl glass-hover">
                  <ImagePlus className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                  <span>{logoDataUrl ? 'Replace Center Logo' : 'Insert Center Logo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      handleLogoUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                {logoDataUrl && (
                  <GlassButton
                    size="sm"
                    variant="ghost"
                    onClick={() => setLogoDataUrl(null)}
                  >
                    <X className="w-3.5 h-3.5" /> Remove Logo
                  </GlassButton>
                )}
              </div>
            </div>
          </GlassCard>

          {/* Right Live Preview & Export Panel */}
          <GlassCard className="lg:col-span-5 flex flex-col items-center justify-between space-y-4">
            <div className="w-full flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Live Validated Preview
              </span>
              {generated && (
                <StatusBadge
                  label={
                    generated.validation.status === 'verified'
                      ? `Verified — independently decoded (${generated.contrast_ratio}:1)`
                      : generated.validation.status === 'warning'
                        ? `Warning — decoded with caveats (${generated.contrast_ratio}:1)`
                        : 'Failed — independent decode could not confirm'
                  }
                  tone={
                    generated.validation.status === 'verified'
                      ? 'success'
                      : generated.validation.status === 'warning'
                        ? 'warning'
                        : 'danger'
                  }
                />
              )}
            </div>

              <div className="p-4 rounded-2xl solid-surface-subtle flex items-center justify-center">
              {genError ? (
                <div className="w-56 h-56 flex items-center justify-center text-center text-xs text-rose-400 p-4">
                  {genError}
                </div>
              ) : generated ? (
                <img
                  data-testid="qr-preview-img"
                  src={generated.png_data_url}
                  alt="Generated QR Preview"
                  className="w-56 h-56 rounded-xl shadow-lg"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center">
                  <QrCode className="w-10 h-10 text-[var(--text-muted)] animate-pulse" />
                </div>
              )}
            </div>

            {generated && generated.validation.notes.length > 0 && (
              <div
                className="w-full rounded-xl p-3 text-xs space-y-1 glass-track"
                data-testid="qr-validation-notes"
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <ScanLine className="w-4 h-4" /> Validation details
                </div>
                {generated.validation.notes.map((n, i) => (
                  <div key={i}>• {n}</div>
                ))}
              </div>
            )}

            {generated && generated.safety.warnings.length > 0 && (
              <div className="w-full tone-warning-badge rounded-xl p-3 text-xs space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" /> Destination Safety Advisory
                </div>
                {generated.safety.warnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            <div className="w-full space-y-2">
              <div className="space-y-2">
                <span className="text-xs text-[var(--text-muted)]">Export resolution</span>
                <SegmentedGlassBar<'512' | '1024' | '2048'>
                  layoutId="qr-export-size-slider"
                  fullWidth
                  fusion
                  value={String(exportSize) as '512' | '1024' | '2048'}
                  onChange={(next) => setExportSize(Number(next))}
                  options={[
                    { id: '512', label: '512px', accent: '#1D4ED8', testId: 'qr-export-512' },
                    { id: '1024', label: '1024px', accent: '#0EA5E9', testId: 'qr-export-1024' },
                    { id: '2048', label: '2048px', accent: '#7C3AED', testId: 'qr-export-2048' },
                  ]}
                />
                <span className="block text-[11px] text-[var(--text-muted)]" data-testid="qr-export-size-desc">
                  {exportSize === 512
                    ? 'Standard — crisp on screens, smallest file.'
                    : exportSize === 1024
                      ? 'High Quality — sharper on large displays.'
                      : 'Print — maximum detail for physical media.'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={!generated?.verified_scannable}
                  onClick={() => exportQr('png')}
                  testId="qr-export-png-btn"
                >
                  <Download className="w-3.5 h-3.5" /> PNG
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  disabled={!generated?.verified_scannable}
                  onClick={() => exportQr('svg')}
                  testId="qr-export-svg-btn"
                >
                  <Download className="w-3.5 h-3.5" /> SVG
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  disabled={!generated?.verified_scannable}
                  onClick={() => exportQr('pdf')}
                  testId="qr-export-pdf-btn"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </GlassButton>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <GlassButton
                  variant="ghost"
                  size="sm"
                  disabled={!generated}
                  onClick={() => {
                    if (generated) {
                      navigator.clipboard.writeText(generated.payload);
                      notify('QR payload copied to clipboard.', 'info');
                    }
                  }}
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Payload
                </GlassButton>
                <GlassButton
                  variant="ghost"
                  size="sm"
                  disabled={!generated}
                  onClick={saveQrToHistory}
                  testId="qr-save-history-btn"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Save to History
                </GlassButton>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {tab === 'scan' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <GlassCard className="space-y-4">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <ScanLine className="w-4 h-4 text-[var(--nexus-accent-ink)]" /> Decode QR from Image or Webcam
            </h3>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleScanFile(e.dataTransfer.files);
              }}
              className="block rounded-2xl border-2 border-dashed border-[var(--glass-border-strong)] hover:border-[var(--nexus-accent)] p-8 text-center cursor-pointer transition-colors"
            >
              <input
                data-testid="qr-scan-file-input"
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleScanFile(e.target.files);
                  e.target.value = '';
                }}
              />
              <QrCode className="w-8 h-8 text-[var(--nexus-accent-ink)] mx-auto mb-2" />
              <div className="text-sm font-medium">Upload, Drop or Paste QR Image (PNG, JPG, WEBP)</div>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Decoded locally via pure-Rust rqrr engine
              </p>
            </label>

            <div className="flex items-center justify-between pt-2">
              {!webcamActive ? (
                <GlassButton variant="secondary" onClick={startWebcam}>
                  <Camera className="w-4 h-4" /> Scan with Webcam
                </GlassButton>
              ) : (
                <GlassButton variant="danger" onClick={stopWebcam}>
                  Stop Camera
                </GlassButton>
              )}
              <GlassButton
                variant="secondary"
                loading={pasteBusy}
                onClick={() => void handlePasteScan()}
                testId="qr-paste-scan-btn"
              >
                <Copy className="w-4 h-4" /> Scan Clipboard Image
              </GlassButton>
            </div>

            {webcamActive && (
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full rounded-xl bg-black border border-[var(--glass-border)]"
              />
            )}

            {scanError && (
              <div className="text-xs text-rose-400 liquid-glass-subtle rounded-xl p-3">
                {scanError}
              </div>
            )}
          </GlassCard>

          <GlassCard className="space-y-4">
            <h3 className="text-sm font-semibold">Decoded Result & Security Inspection</h3>
            {!scanResult ? (
              <p className="text-xs text-[var(--text-muted)] py-12 text-center">
                Scan a QR image to inspect its decoded content and safety status.
              </p>
            ) : (
              <div className="space-y-3" data-testid="qr-scan-result">
                <div className="flex items-center gap-2">
                  <StatusBadge label={`Type: ${scanResult.qr_type.toUpperCase()}`} tone="accent" />
                  <StatusBadge
                    label={`Safety: ${scanResult.safety.status.toUpperCase()}`}
                    tone={
                      scanResult.safety.status === 'safe'
                        ? 'success'
                        : scanResult.safety.status === 'caution'
                        ? 'warning'
                        : 'danger'
                    }
                  />
                </div>
                <div className="liquid-glass-subtle rounded-xl p-3.5 font-mono text-xs break-all">
                  {scanResult.payload}
                </div>
                {(scanResult.all_payloads?.length ?? 0) > 1 && (
                  <div className="rounded-xl glass-track p-3 text-xs" data-testid="qr-scan-multi-list">
                    <div className="font-semibold mb-1">
                      {scanResult.all_payloads!.length} QR codes detected in this image:
                    </div>
                    {scanResult.all_payloads!.map((p, i) => (
                      <div key={i} className="font-mono break-all text-[11px] opacity-80">
                        {i + 1}. {p}
                      </div>
                    ))}
                  </div>
                )}
                {scanResult.safety.warnings.length > 0 && (
                  <div className="rounded-xl tone-warning-badge p-3 text-xs space-y-1">
                    {scanResult.safety.warnings.map((w, idx) => (
                      <div key={idx}>⚠ {w}</div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigator.clipboard.writeText(scanResult.payload);
                      notify('Decoded QR text copied.', 'info');
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </GlassButton>
                  {scanResult.safety.is_url && (
                    <GlassButton
                      size="sm"
                      variant="primary"
                      onClick={() => requestOpenDestination(scanResult.payload)}
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Destination
                    </GlassButton>
                  )}
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {tab === 'history' && (
        <GlassCard className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Saved QR History</h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search label or payload…"
                className="liquid-input rounded-xl px-3 py-1.5 text-xs w-48"
                data-testid="qr-history-search"
              />
              <select
                value={historyTypeFilter}
                onChange={(e) => setHistoryTypeFilter(e.target.value)}
                className="liquid-input rounded-xl px-2 py-1.5 text-xs"
                data-testid="qr-history-type-filter"
              >
                <option value="">All types</option>
                {['url', 'text', 'wifi', 'email', 'contact', 'phone', 'geo'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={favoritesOnly}
                  onChange={(e) => setFavoritesOnly(e.target.checked)}
                  className="rounded accent-[var(--nexus-accent)]"
                />
                Favorites only
              </label>
            </div>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">
              No saved QR codes yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--glass-border)]">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusBadge label={item.qr_type.toUpperCase()} tone="accent" />
                      {renamingId === item.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <input
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void submitRename();
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className="liquid-input rounded-lg px-2 py-1 text-xs w-44"
                            autoFocus
                            data-testid={`qr-rename-input-${item.id}`}
                          />
                          <GlassButton size="sm" variant="primary" onClick={() => void submitRename()}>
                            Save
                          </GlassButton>
                          <GlassButton size="sm" variant="ghost" onClick={() => setRenamingId(null)}>
                            Cancel
                          </GlassButton>
                        </span>
                      ) : (
                        <span
                          className="text-sm font-medium truncate"
                          onDoubleClick={() => {
                            setRenamingId(item.id);
                            setRenameValue(item.label);
                          }}
                          title="Double-click to rename"
                        >
                          {item.label}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] font-mono truncate mt-0.5">
                      {item.payload}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => toggleFav(item.id)}
                      title="Toggle favorite"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          item.favorite ? 'fill-amber-400 text-amber-400' : ''
                        }`}
                      />
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setRenamingId(item.id);
                        setRenameValue(item.label);
                      }}
                      title="Rename"
                      testId={`qr-rename-btn-${item.id}`}
                    >
                      ✎
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        navigator.clipboard.writeText(item.payload);
                        notify('Copied payload.', 'info');
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => requestOpenDestination(item.payload)}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteHist(item.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </GlassButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}
      </AnimatedTabViewport>

      {/* Unsafe QR URL Warning Dialog */}
      <ConfirmDialog
        open={Boolean(pendingUnsafeUrl)}
        title="Potentially Unsafe QR Destination"
        message={
          pendingUnsafeUrl
            ? `Security check flagged "${pendingUnsafeUrl.url}": ${pendingUnsafeUrl.safety.warnings.join(
                ' '
              )} Proceed only if you trust this source.`
            : ''
        }
        confirmLabel="Open Anyway"
        danger
        onCancel={() => setPendingUnsafeUrl(null)}
        onConfirm={() => {
          if (pendingUnsafeUrl) {
            openExternalUrl(pendingUnsafeUrl.url);
            setPendingUnsafeUrl(null);
          }
        }}
      />
    </div>
  );
};
