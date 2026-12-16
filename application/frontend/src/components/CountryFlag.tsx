import React from 'react';

/**
 * Bundled country-flag assets (user-provided, r16).
 * Each key is an ISO-3166 alpha-2 code mapped to its real flag image.
 * Keep this map in sync with `src/flags/`.
 */
import bePng from '../flags/be.png';
import fiPng from '../flags/fi.png';
import gbPng from '../flags/gb.png';
import nlPng from '../flags/nl.png';
import plPng from '../flags/pl.png';
import sePng from '../flags/se.png';
import siPng from '../flags/si.png';

const FLAG_ASSETS: Record<string, string> = {
  be: bePng,
  fi: fiPng,
  gb: gbPng,
  nl: nlPng,
  pl: plPng,
  se: sePng,
  si: siPng,
};

export function hasFlagAsset(code?: string | null): boolean {
  return !!code && code.toLowerCase() in FLAG_ASSETS;
}

/** Emoji fallback for countries without a bundled asset (same box geometry). */
function emojiFor(code: string): string {
  if (!/^[a-z]{2}$/i.test(code)) return '';
  return code
    .toUpperCase()
    .replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}

const SIZE_TOKENS = {
  sm: { box: 'w-6 h-[18px]', radius: 'rounded-[4px]', emoji: 'text-[11px]' },   // rows, list items
  md: { box: 'w-8 h-6', radius: 'rounded-[5px]', emoji: 'text-sm' },            // cards, inbox header
  lg: { box: 'w-11 h-8', radius: 'rounded-md', emoji: 'text-base' },            // hero / selected-country panel
} as const;

export type CountryFlagSize = keyof typeof SIZE_TOKENS;

export interface CountryFlagProps {
  code?: string | null;
  /** Human-readable country name used for alt/title; falls back to the code. */
  name?: string | null;
  size?: CountryFlagSize;
  className?: string;
}

/**
 * Country flag rendered inside a fixed, consistent box.
 * Bundled assets use object-cover (never stretched or distorted; a centred,
 * minimal crop keeps the flag's design intact) and a hairline ring so light
 * flags stay visible on light surfaces. Countries without a bundled asset
 * degrade to the regional-indicator emoji at identical geometry, so layout
 * never shifts.
 */
export const CountryFlag: React.FC<CountryFlagProps> = ({ code, name, size = 'md', className = '' }) => {
  const tokens = SIZE_TOKENS[size];
  const cc = (code || '').toLowerCase();

  if (cc && FLAG_ASSETS[cc]) {
    return (
      <img
        src={FLAG_ASSETS[cc]}
        alt={name ? `${name} flag` : `${code} flag`}
        title={name || code || undefined}
        draggable={false}
        className={`${tokens.box} ${tokens.radius} shrink-0 inline-block object-cover ring-1 ring-black/10 dark:ring-white/10 ${className}`}
        data-flag-code={cc}
      />
    );
  }

  const emoji = cc ? emojiFor(cc) : '';
  return (
    <span
      aria-hidden={!emoji}
      title={name || code || undefined}
      className={`${tokens.box} ${tokens.radius} shrink-0 inline-flex items-center justify-center glass-track ring-1 ring-black/5 dark:ring-white/10 overflow-hidden ${className}`}
      data-flag-code={cc || undefined}
    >
      {emoji ? <span className={tokens.emoji} style={{ fontSize: size === 'sm' ? '11px' : undefined }}>{emoji}</span> : null}
    </span>
    );
};
