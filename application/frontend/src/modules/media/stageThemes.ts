/** Media Downloader: what the link stage says and wears for each platform. */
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
  /** The button: plain, one colour. */
  button: string;
}

/** The button that starts something, readable on both appearances. */
export function buttonLook(t: PlatformStageTheme | null, light: boolean) {
  if (!t) return { background: 'var(--cta-gradient)', color: '#FFFFFF', borderColor: 'rgba(255, 255, 255, 0.16)' };
  // X is white on dark, and white on white is not a button.
  if (t.id === 'x' && !light) return { background: '#F2F4F7', color: '#0B0D13', borderColor: 'transparent' };
  return { background: t.button, color: '#FFFFFF', borderColor: t.id === 'tiktok' && !light ? 'rgba(255, 255, 255, 0.26)' : 'transparent' };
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
