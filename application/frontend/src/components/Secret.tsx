/** A field for a password, with an eye to look at it, and how long somebody would need to guess it. */
import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export const Secret: React.FC<{ value: string; onChange: (v: string) => void; label: string; testId: string; placeholder?: string; bad?: boolean; auto?: boolean }> = ({ value, onChange, label, testId, placeholder, bad, auto }) => {
  const [shown, setShown] = useState(false);
  return (
    <span className="pl-secret" data-bad={bad || undefined}>
      <input type={shown ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} autoFocus={auto} aria-label={label} placeholder={placeholder} maxLength={127} data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="nx-icon-btn" aria-label={shown ? 'Hide it' : 'Show it'} title={shown ? 'Hide it' : 'Show it'} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </span>
  );
};

/** What makes a password long to guess is above all its length. */
export const strength = (p: string): { k: number; say: string } => { const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length, n = new Set(p).size, k = Math.min(1, (Math.min(p.length, n * 2) * (0.6 + kinds * 0.16)) / 18); return { k, say: !p ? '' : k < 0.4 ? 'Easy to guess' : k < 0.75 ? 'Fair' : 'Hard to guess' }; };
