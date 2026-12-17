import type { SupportedPlatformLogoId } from '../../utils/platformDetect';

/**
 * The look of the link stage per platform. The colours are accents of this one
 * card; the rest of NEXUS stays royal blue. The words only name what works
 * with public links: a quality or a length depends on the single video and is
 * shown after the link was read.
 */
export interface PlatformStageTheme {
  id: SupportedPlatformLogoId;
  title: string;
  shortName: string;
  tagline: string;
  placeholder: string;
  capabilities: readonly string[];
  accentHex: string;
  checkColor: string;
  glowPrimary: string;
  glowSecondary: string;
  cardBorderGradient: string;
  cardOuterShadow: string;
  engineDotHex: string;
  heroTileBg: string;
  heroTileBorder: string;
  heroTileShadow: string;
  capabilityPillBg: string;
  capabilityPillBorder: string;
  inputBorderGradient: string;
  inputGlowShadow: string;
  buttonGradient: string;
  buttonTextHex: string;
  buttonBorder: string;
  buttonShadow: string;
}

/** The button that starts something, readable on both appearances. */
export function buttonLook(t: PlatformStageTheme | null, light: boolean) {
  if (!t) {
    return { background: 'var(--cta-gradient)', color: '#FFFFFF', borderColor: 'rgba(255, 255, 255, 0.16)', boxShadow: 'var(--cta-shadow)' };
  }
  // White on white is not a button: X turns black on the light appearance.
  if (t.id === 'x' && light) {
    return { background: 'linear-gradient(180deg, #23262E 0%, #0B0D13 100%)', color: '#FFFFFF', borderColor: 'rgba(15, 23, 42, 0.5)', boxShadow: '0 8px 20px -8px rgba(15, 23, 42, 0.5)' };
  }
  return { background: t.buttonGradient, color: t.buttonTextHex, borderColor: t.buttonBorder, boxShadow: t.buttonShadow };
}

export const PLATFORM_STAGE_THEMES: Record<SupportedPlatformLogoId, PlatformStageTheme> = {
  youtube: {
    id: 'youtube',
    title: 'YouTube',
    shortName: 'YouTube',
    tagline: 'Videos, Shorts and whole playlists',
    placeholder: 'Paste a YouTube video, Short or playlist link',
    capabilities: ['Videos and Shorts', 'Playlists', 'Audio only'],
    accentHex: '#FF3B3B',
    checkColor: '#F87171',
    glowPrimary: 'rgba(220, 38, 38, 0.24)',
    glowSecondary: 'rgba(185, 28, 28, 0.16)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(239, 68, 68, 0.44) 0%, rgba(185, 28, 28, 0.24) 50%, rgba(239, 68, 68, 0.38) 100%)',
    cardOuterShadow: '0 22px 56px -24px rgba(220, 38, 38, 0.42), 0 0 32px -14px rgba(239, 68, 68, 0.22)',
    engineDotHex: '#EF4444',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(88, 22, 26, 0.92) 0%, rgba(24, 14, 17, 0.97) 76%)',
    heroTileBorder: 'rgba(255, 255, 255, 0.16)',
    heroTileShadow: '0 14px 36px -6px rgba(220, 38, 38, 0.34)',
    capabilityPillBg: 'rgba(127, 29, 29, 0.26)',
    capabilityPillBorder: 'rgba(239, 68, 68, 0.32)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(239, 68, 68, 0.72) 0%, rgba(185, 28, 28, 0.62) 100%)',
    inputGlowShadow: '0 0 26px -8px rgba(239, 68, 68, 0.35)',
    buttonGradient: 'linear-gradient(90deg, #E0282C 0%, #CF1F24 52%, #B01A1D 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(252, 165, 165, 0.32)',
    buttonShadow: '0 10px 28px -4px rgba(220, 38, 38, 0.52)',
  },
  tiktok: {
    id: 'tiktok',
    title: 'TikTok',
    shortName: 'TikTok',
    tagline: 'Public videos, or just their audio',
    placeholder: 'Paste a TikTok video link',
    capabilities: ['Public videos', 'Audio only'],
    accentHex: '#25F4EE',
    checkColor: '#25F4EE',
    glowPrimary: 'rgba(37, 244, 238, 0.20)',
    glowSecondary: 'rgba(254, 44, 85, 0.20)',
    cardBorderGradient: 'linear-gradient(90deg, rgba(37, 244, 238, 0.52) 0%, rgba(148, 163, 184, 0.22) 50%, rgba(254, 44, 85, 0.52) 100%)',
    cardOuterShadow: '-14px 18px 48px -26px rgba(37, 244, 238, 0.34), 14px 18px 48px -26px rgba(254, 44, 85, 0.34)',
    engineDotHex: '#25F4EE',
    heroTileBg: '#0B0D13',
    heroTileBorder: 'rgba(255, 255, 255, 0.18)',
    heroTileShadow: '-8px 10px 28px -8px rgba(37, 244, 238, 0.30), 8px 10px 28px -8px rgba(254, 44, 85, 0.30)',
    capabilityPillBg: 'rgba(15, 23, 32, 0.65)',
    capabilityPillBorder: 'rgba(37, 244, 238, 0.30)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(37, 244, 238, 0.86) 0%, rgba(168, 130, 205, 0.56) 50%, rgba(254, 44, 85, 0.86) 100%)',
    inputGlowShadow: '-10px 0 26px -10px rgba(37, 244, 238, 0.34), 10px 0 26px -10px rgba(254, 44, 85, 0.34)',
    buttonGradient: 'linear-gradient(90deg, #0E1118 0%, #171A23 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(255, 255, 255, 0.34)',
    buttonShadow: '-6px 8px 26px -4px rgba(37, 244, 238, 0.38), 6px 8px 26px -4px rgba(254, 44, 85, 0.42)',
  },
  instagram: {
    id: 'instagram',
    title: 'Instagram',
    shortName: 'Instagram',
    tagline: 'Public Reels and video posts',
    placeholder: 'Paste an Instagram Reel or post link',
    capabilities: ['Reels', 'Video posts', 'Audio only'],
    accentHex: '#D946EF',
    checkColor: '#C084FC',
    glowPrimary: 'rgba(192, 38, 211, 0.26)',
    glowSecondary: 'rgba(124, 58, 237, 0.20)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(236, 72, 153, 0.54) 0%, rgba(168, 85, 247, 0.42) 52%, rgba(124, 58, 237, 0.54) 100%)',
    cardOuterShadow: '0 22px 58px -22px rgba(192, 38, 211, 0.48), 0 0 34px -12px rgba(168, 85, 247, 0.28)',
    engineDotHex: '#D946EF',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(88, 28, 135, 0.46) 0%, rgba(15, 10, 24, 0.97) 78%)',
    heroTileBorder: 'rgba(244, 114, 182, 0.34)',
    heroTileShadow: '0 14px 36px -6px rgba(192, 38, 211, 0.42)',
    capabilityPillBg: 'rgba(88, 28, 135, 0.28)',
    capabilityPillBorder: 'rgba(192, 38, 211, 0.38)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(236, 72, 153, 0.88) 0%, rgba(192, 38, 211, 0.82) 52%, rgba(139, 92, 246, 0.86) 100%)',
    inputGlowShadow: '0 0 28px -8px rgba(217, 70, 239, 0.42)',
    buttonGradient: 'linear-gradient(90deg, #D02670 0%, #B4239A 46%, #6D28D9 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(244, 114, 182, 0.40)',
    buttonShadow: '0 10px 30px -4px rgba(192, 38, 211, 0.55)',
  },
  facebook: {
    id: 'facebook',
    title: 'Facebook',
    shortName: 'Facebook',
    tagline: 'Public videos and Reels',
    placeholder: 'Paste a Facebook video or Reel link',
    capabilities: ['Videos', 'Reels', 'Audio only'],
    accentHex: '#3B82F6',
    checkColor: '#60A5FA',
    glowPrimary: 'rgba(37, 99, 235, 0.25)',
    glowSecondary: 'rgba(29, 78, 216, 0.18)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(59, 130, 246, 0.50) 0%, rgba(37, 99, 235, 0.30) 50%, rgba(59, 130, 246, 0.46) 100%)',
    cardOuterShadow: '0 22px 56px -22px rgba(37, 99, 235, 0.44), 0 0 32px -12px rgba(59, 130, 246, 0.24)',
    engineDotHex: '#3B82F6',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(28, 64, 128, 0.90) 0%, rgba(14, 21, 36, 0.97) 76%)',
    heroTileBorder: 'rgba(96, 165, 250, 0.30)',
    heroTileShadow: '0 14px 36px -6px rgba(24, 119, 242, 0.38)',
    capabilityPillBg: 'rgba(30, 58, 138, 0.28)',
    capabilityPillBorder: 'rgba(59, 130, 246, 0.36)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(59, 130, 246, 0.80) 0%, rgba(29, 78, 216, 0.72) 100%)',
    inputGlowShadow: '0 0 26px -8px rgba(37, 99, 235, 0.38)',
    buttonGradient: 'linear-gradient(90deg, #1F6FE5 0%, #1B5FD6 52%, #1A4CC4 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(147, 197, 253, 0.34)',
    buttonShadow: '0 10px 28px -4px rgba(37, 99, 235, 0.52)',
  },
  x: {
    id: 'x',
    title: 'X (Twitter)',
    shortName: 'X',
    tagline: 'Videos and GIFs from public posts',
    placeholder: 'Paste the link of a post on X',
    capabilities: ['Videos', 'GIFs', 'Audio only'],
    accentHex: '#F8FAFC',
    checkColor: '#4ADE80',
    glowPrimary: 'rgba(226, 232, 240, 0.12)',
    glowSecondary: 'rgba(148, 163, 184, 0.10)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(226, 232, 240, 0.28) 0%, rgba(148, 163, 184, 0.14) 50%, rgba(226, 232, 240, 0.24) 100%)',
    cardOuterShadow: '0 22px 56px -24px rgba(15, 23, 42, 0.72), 0 0 28px -14px rgba(255, 255, 255, 0.14)',
    engineDotHex: '#F8FAFC',
    heroTileBg: '#0B0D13',
    heroTileBorder: 'rgba(255, 255, 255, 0.18)',
    heroTileShadow: '0 14px 34px -6px rgba(0, 0, 0, 0.65), 0 0 24px -8px rgba(255, 255, 255, 0.14)',
    capabilityPillBg: 'rgba(255, 255, 255, 0.05)',
    capabilityPillBorder: 'rgba(255, 255, 255, 0.14)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(226, 232, 240, 0.30) 0%, rgba(148, 163, 184, 0.22) 100%)',
    inputGlowShadow: '0 0 22px -10px rgba(255, 255, 255, 0.14)',
    buttonGradient: 'linear-gradient(180deg, #FFFFFF 0%, #F1F5F9 58%, #CBD5E1 100%)',
    buttonTextHex: '#090B10',
    buttonBorder: 'rgba(255, 255, 255, 0.90)',
    buttonShadow: '0 0 26px -2px rgba(255, 255, 255, 0.32), 0 8px 20px -6px rgba(0, 0, 0, 0.45)',
  },
};

export const PLATFORM_ORDER: readonly SupportedPlatformLogoId[] = [
  'youtube',
  'tiktok',
  'instagram',
  'facebook',
  'x',
];
