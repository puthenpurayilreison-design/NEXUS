/** The look of the code: shape, colours, a logo. Bars only have colours. */
import React, { useRef } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { GlassButton } from '../../components/GlassUI';
import { NexusSlider } from '../../components/NexusSlider';
import { PICTURES } from '../../utils/upright';
import { LOOKS, type Look } from './kinds';
import { logoOf, outline } from './shape';

export interface Style { look: Look; logo: string | null; logoSize: number; clear: boolean }
export const LookPane: React.FC<{ s: Style; onChange: (part: Partial<Style>) => void; bars?: boolean; plain?: boolean; onError: (m: string) => void }> = ({ s, onChange, bars, plain, onError }) => {
  const input = useRef<HTMLInputElement>(null), { look, logo, logoSize, clear } = s;
  const well = (label: string, name: string, value: string, set: (v: string) => void, off?: boolean) => (
    <label className="qr-well" data-off={off || undefined}><i style={{ background: value }} />{label}<input type="color" value={value} aria-label={name} onChange={(e) => set(e.target.value.toUpperCase())} /></label>
  );
  return <>
    <h3>Look</h3>
    {!bars && (
      <div className="qr-looks" role="radiogroup" aria-label="Look">
        {LOOKS.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={look.id === l.id} data-testid={`qr-preset-${l.id}`} onClick={() => onChange({ look: l })}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <defs><linearGradient id={`qr-l-${l.id}`} gradientUnits="userSpaceOnUse" x1="1.5" y1="1.5" x2="8.5" y2="8.5"><stop offset="0" stopColor={l.fg} /><stop offset="1" stopColor={l.to ?? l.fg} /></linearGradient></defs>
              <rect width="10" height="10" rx="1.9" fill={l.bg} />
              <path transform="translate(1.5 1.5)" d={outline(l.shape)} fill={`url(#qr-l-${l.id})`} />
            </svg>
            {l.label}
          </button>
        ))}
      </div>
    )}
    <div className="qr-tune">
      {well(bars ? 'Bars' : 'Code', 'Colour of the code', look.fg, (fg) => onChange({ look: { ...look, id: 'own', fg } }))}
      {look.to && !bars && well('Second colour', 'Second colour', look.to, (to) => onChange({ look: { ...look, id: 'own', to } }))}
      {well('Background', 'Colour of the background', look.bg, (bg) => onChange({ look: { ...look, id: 'own', bg } }), clear)}
      {!plain && <label className="fw-keep qr-check"><input type="checkbox" checked={clear} onChange={(e) => onChange({ clear: e.target.checked })} /><span>No background</span></label>}
    </div>
    {!bars && (
      <div className="qr-logo">
        {logo ? <>
          <img src={logo} alt="" />
          <div className="pd-field"><span>Size of the logo <em>{logoSize} %</em></span>
            <NexusSlider variant="mechanical" size="sm" min={10} max={20} step={1} value={logoSize} onChange={(v) => onChange({ logoSize: v })} ariaLabel="Size of the logo" formatValue={(v) => `${v} %`} testId="qr-logo-scale" className="w-full" />
          </div>
          <button type="button" className="nx-icon-btn" aria-label="Remove the logo" title="Remove" onClick={() => onChange({ logo: null })}><X className="w-4 h-4" /></button>
        </> : <GlassButton size="sm" onClick={() => input.current?.click()}><ImagePlus className="w-4 h-4" /> Put a logo in the middle</GlassButton>}
        <input ref={input} type="file" hidden accept={PICTURES} data-testid="qr-logo-input" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void logoOf(file).then((l) => onChange({ logo: l })).catch(() => onError('This picture cannot be opened as a logo.'));
        }} />
      </div>
    )}
  </>;
};
