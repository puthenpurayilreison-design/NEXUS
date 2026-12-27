/** Media Downloader: what the link stage says and wears for each platform. */
import type React from 'react';
import type { SupportedPlatformLogoId } from '../../utils/platformDetect';

/**
 * The colours are the light of this one card; the rest of NEXUS keeps its own. The words only
 * name what works with public links: a quality or a length depends on the single video and is
 * shown after the link was read.
 */
export interface PlatformStageTheme {
  id: SupportedPlatformLogoId;
  title: string;
  shortName: string;
  tagline: string;
  placeholder: string;
  accentHex: string;
  checkColor: string;
  /** The two lights in the cards and behind them. */
  light: readonly [string, string];
  /** Width and height of a card: the shape of what the site publishes. */
  card: readonly [number, number];
  /** The button: one colour, worn as coloured glass (styles/buttons.css). */
  button: string;
}

/**
 * The button that starts something, readable on both appearances. It does not
 * paint itself: it hands its colour to the glass recipe (--g-tint), which
 * makes a translucent pane of it — bright bevel, light on top, depth below —
 * over a dark floor, so the white words keep their contrast (every site
 * colour reads at 4.9:1 or better solid, and the floor only darkens it).
 */
export function buttonLook(t: PlatformStageTheme | null, _light: boolean): React.CSSProperties {
  // --g-edge-f 0.746: the edge keeps 78% opacity, the middle under the words
  // stays fuller (styles/buttons.css). 78% chosen by Reison, 2026-12-27.
  const glass = (tint: string, color: string, floor: string, extra: Record<string, string> = {}) =>
    ({ '--g-tint': tint, '--g-tint-2': tint, '--g-fill': '84%', '--g-floor': floor, '--g-edge-f': 0.746, color, ...extra }) as React.CSSProperties;
  if (!t) return glass('var(--cta-fill, var(--nexus-royal))', 'var(--cta-text, #FFFFFF)', 'var(--cta-floor, #020617)');
  // X is a white button with dark words on both appearances, as Reison
  // ordered: a white pane over a white floor, so neither a dark page greys
  // it nor a light page swallows it — the rim is drawn in a neutral grey
  // (--g-edge-mix) so the edge still reads on white, and the depth at the
  // bottom is kept faint (--g-bot), never a grey-blue plastic band.
  if (t.id === 'x') return glass('#F7F8FA', '#0B0D13', '#FFFFFF', { '--g-edge-mix': 'rgba(52, 58, 68, 0.42)', '--g-bot': '5%' });
  // TikTok keeps its near-black body, but the glass carries its two lights:
  // cyan caught on the left edge, pink on the right (--g-split-a/b in
  // styles/buttons.css), gone by the middle so the white words sit on the
  // dark body alone and keep their contrast.
  if (t.id === 'tiktok') return glass(t.button, '#FFFFFF', '#020617', { '--g-split-a': '#25F4EE', '--g-split-b': '#FE2C55' });
  return glass(t.button, '#FFFFFF', '#020617');
}

export const PLATFORM_STAGE_THEMES: Record<SupportedPlatformLogoId, PlatformStageTheme> = {
  youtube: {
    id: 'youtube',
    title: 'YouTube',
    shortName: 'YouTube',
    tagline: 'Videos, Shorts and whole playlists, or just the audio',
    placeholder: 'Paste a YouTube video, Short or playlist link',
    accentHex: '#FF3B3B',
    checkColor: '#F87171',
    light: ['#ff3b30', '#ff8a5c'],
    card: [214, 120],
    button: '#D9262B',
  },
  tiktok: {
    id: 'tiktok',
    title: 'TikTok',
    shortName: 'TikTok',
    tagline: 'Public videos, or just their audio',
    placeholder: 'Paste a TikTok video link',
    accentHex: '#25F4EE',
    checkColor: '#25F4EE',
    light: ['#fe2c55', '#25e8e2'],
    card: [78, 134],
    button: '#14161D',
  },
  instagram: {
    id: 'instagram',
    title: 'Instagram',
    shortName: 'Instagram',
    tagline: 'Public Reels and video posts, or just the audio',
    placeholder: 'Paste an Instagram Reel or post link',
    accentHex: '#E1306C',
    checkColor: '#F472B6',
    light: ['#e1306c', '#f9a03f'],
    card: [108, 134],
    button: '#C92A68',
  },
  facebook: {
    id: 'facebook',
    title: 'Facebook',
    shortName: 'Facebook',
    tagline: 'Public videos and Reels, or just the audio',
    placeholder: 'Paste a Facebook video or Reel link',
    accentHex: '#3B82F6',
    checkColor: '#60A5FA',
    light: ['#1877f2', '#6fb1ff'],
    card: [130, 130],
    button: '#1868D9',
  },
  x: {
    id: 'x',
    title: 'X (Twitter)',
    shortName: 'X',
    tagline: 'Videos and GIFs from public posts, or just the audio',
    placeholder: 'Paste the link of a post on X',
    accentHex: '#F8FAFC',
    checkColor: '#4ADE80',
    light: ['#8d99ae', '#cdd6e4'],
    card: [176, 118],
    button: '#14161D',
  },
};

export const PLATFORM_ORDER: readonly SupportedPlatformLogoId[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'x'];
