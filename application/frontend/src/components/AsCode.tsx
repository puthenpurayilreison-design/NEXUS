/** An address or a number as a QR code: the camera of the phone reads it, and nothing has to be typed there. */
import React, { useEffect, useState } from 'react';
import { nexusRpc } from '../api/client';
import type { QrGenerateResponse } from '../types/nexus';
import { GlassModal } from './GlassUI';
import { Busy } from './sea';

export const AsCode: React.FC<{ text: string | null; title: string; onClose: () => void }> = ({ text, title, onClose }) => {
  const [made, setMade] = useState<{ text: string; png: string } | null>(null), [wrong, setWrong] = useState(false);
  useEffect(() => {
    if (!text) return undefined;
    let gone = false;
    setWrong(false);
    void nexusRpc<QrGenerateResponse>('qr_generate', { qr_type: 'text', text, fg_color: '#0F172A', bg_color: '#FFFFFF', style: 'rounded', quiet_zone: 4, size_px: 560, save_to_history: false }).then((r) => { if (!gone) setMade({ text, png: r.png_data_url }); }, () => { if (!gone) setWrong(true); });
    return () => { gone = true; };
  }, [text]);
  return (
    <GlassModal open={text !== null} title={title} onClose={onClose} maxWidth="max-w-sm" unsaved={false} testId="as-code">
      <div className="as-code">
        {made && (made.text === text || !text) ? <img src={made.png} alt={`Code with ${made.text}`} /> : <span>{wrong ? 'The code could not be made.' : <Busy size={24} />}</span>}
        <strong>{text ?? made?.text}</strong>
        <p>Point the camera of your phone at it, then copy the text.</p>
      </div>
    </GlassModal>
  );
};
