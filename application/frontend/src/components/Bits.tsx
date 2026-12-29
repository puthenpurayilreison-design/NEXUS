/** Short facts on one line ("10 cores, 3.9 GHz"): what there is no room for goes away whole, never half a number. With `extra`, the first
 *  one too (a second line that can be missing); without it the first stays, shortened. Styles: `.nx-bits` in shared.css. */
import React from 'react';

export const Bits: React.FC<{ of: (string | null | undefined | false)[]; by?: string; as?: 'span' | 'small'; className?: string; extra?: boolean }> = ({ of, by = ' · ', as: Tag = 'span', className = '', extra }) => (
  <Tag className={`nx-bits ${className}`} data-extra={extra || undefined}>
    {of.filter(Boolean).map((t, i) => <span key={i}>{i ? by : ''}{t}</span>)}
  </Tag>
);
