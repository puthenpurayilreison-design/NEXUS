import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  ClipboardPaste,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  Film,
  Globe,
  Grid,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  List,
  ListVideo,
  Loader2,
  Music,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Video,
  X as XIcon,
} from 'lucide-react';
import {
  MediaFormatOption,
  MediaHistoryEntry,
  MediaMetadata,
  ModuleId,
} from '../types/nexus';
import {
  formatBytes,
  nexusRpc,
  revealOutputFile,
  saveOutputFile,
} from '../api/client';
import {
  AnimatedTabViewport,
  GlassButton,
  GlassCard,
  isMotionDisabled,
  SegmentedGlassBar,
  StatusBadge,
} from '../components/GlassUI';
import {
  detectMediaPlatform,
  hasUrlSlashAfterHost,
  SUPPLIED_PLATFORM_LOGOS,
  SECONDARY_PLATFORMS,
  detectSecondaryPlatform,
  isDirectSignedMediaUrl,
  type SecondaryPlatformId,
  SupportedPlatformLogoId,
} from '../utils/platformDetect';
import { fireButtonFx } from '../utils/buttonFx';
import {
  providerThemeFor,
  providerThemeStyleVars,
} from './mediaProviderTheme';

interface Props {
  onNavigate: (m: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface PlatformStageTheme {
  id: SupportedPlatformLogoId;
  title: string;
  shortName: string;
  autoMatchedLabel: string;
  tagline: string;
  placeholder: string;
  capabilities: readonly string[];
  accentHex: string;
  checkColor: string;
  glowPrimary: string;
  glowSecondary: string;
  cardBorderGradient: string;
  cardOuterShadow: string;
  selectorPillBg: string;
  selectorPillBorder: string;
  selectorPillShadow: string;
  engineBadgeBg: string;
  engineBadgeBorder: string;
  engineBadgeText: string;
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

// r34 progress engine: labels for the REAL backend execution phases.
const PHASE_LABELS: Record<string, string> = {
  downloading: 'Downloading',
  merging: 'Merging streams',
  extracting_audio: 'Extracting audio',
  finalizing: 'Finalizing',
  verifying: 'Verifying',
};

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

const PLATFORM_STAGE_THEMES: Record<SupportedPlatformLogoId, PlatformStageTheme> = {
  youtube: {
    id: 'youtube',
    title: 'YouTube',
    shortName: 'YouTube',
    autoMatchedLabel: 'YouTube',
    tagline: 'Channels, Playlists, Shorts & Live Streams',
    placeholder: 'Paste YouTube video, Short, playlist, or channel URL...',
    capabilities: ['4K / 1080p Video', 'Playlists & Shorts', 'Audio Extraction'],
    accentHex: '#FF3B3B',
    checkColor: '#F87171',
    glowPrimary: 'rgba(220, 38, 38, 0.24)',
    glowSecondary: 'rgba(185, 28, 28, 0.16)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(239, 68, 68, 0.44) 0%, rgba(185, 28, 28, 0.24) 50%, rgba(239, 68, 68, 0.38) 100%)',
    cardOuterShadow: '0 22px 56px -24px rgba(220, 38, 38, 0.42), 0 0 32px -14px rgba(239, 68, 68, 0.22)',
    selectorPillBg: 'linear-gradient(90deg, #DC2626 0%, #991B1B 100%)',
    selectorPillBorder: 'rgba(248, 113, 113, 0.52)',
    selectorPillShadow: '0 4px 16px -2px rgba(220, 38, 38, 0.48)',
    engineBadgeBg: 'rgba(220, 38, 38, 0.11)',
    engineBadgeBorder: 'rgba(239, 68, 68, 0.34)',
    engineBadgeText: '#F87171',
    engineDotHex: '#EF4444',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(88, 22, 26, 0.92) 0%, rgba(24, 14, 17, 0.97) 76%)',
    heroTileBorder: 'rgba(255, 255, 255, 0.16)',
    heroTileShadow: '0 14px 36px -6px rgba(220, 38, 38, 0.34)',
    capabilityPillBg: 'rgba(127, 29, 29, 0.26)',
    capabilityPillBorder: 'rgba(239, 68, 68, 0.32)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(239, 68, 68, 0.72) 0%, rgba(185, 28, 28, 0.62) 100%)',
    inputGlowShadow: '0 0 26px -8px rgba(239, 68, 68, 0.35)',
    buttonGradient: 'linear-gradient(90deg, #FF3B3B 0%, #DC2626 52%, #B91C1C 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(252, 165, 165, 0.32)',
    buttonShadow: '0 10px 28px -4px rgba(220, 38, 38, 0.52)',
  },
  tiktok: {
    id: 'tiktok',
    title: 'TikTok',
    shortName: 'TikTok',
    autoMatchedLabel: 'TikTok',
    tagline: 'Trending Videos, Sounds, Profiles & Slideshows',
    placeholder: 'Paste TikTok video, profile, or slideshow link...',
    capabilities: ['HD No-Watermark Video', 'Original Sounds', 'Slideshow Extracts'],
    accentHex: '#25F4EE',
    checkColor: '#25F4EE',
    glowPrimary: 'rgba(37, 244, 238, 0.20)',
    glowSecondary: 'rgba(254, 44, 85, 0.20)',
    cardBorderGradient: 'linear-gradient(90deg, rgba(37, 244, 238, 0.52) 0%, rgba(148, 163, 184, 0.22) 50%, rgba(254, 44, 85, 0.52) 100%)',
    cardOuterShadow: '-14px 18px 48px -26px rgba(37, 244, 238, 0.34), 14px 18px 48px -26px rgba(254, 44, 85, 0.34)',
    selectorPillBg: 'linear-gradient(90deg, #25F4EE 0%, #907AD6 48%, #FE2C55 100%)',
    selectorPillBorder: 'rgba(255, 255, 255, 0.34)',
    selectorPillShadow: '0 4px 16px -2px rgba(37, 244, 238, 0.32), 0 4px 16px -2px rgba(254, 44, 85, 0.28)',
    engineBadgeBg: 'rgba(37, 244, 238, 0.10)',
    engineBadgeBorder: 'rgba(37, 244, 238, 0.32)',
    engineBadgeText: '#5EEAD4',
    engineDotHex: '#25F4EE',
    heroTileBg: '#0B0D13',
    heroTileBorder: 'rgba(255, 255, 255, 0.18)',
    heroTileShadow: '-8px 10px 28px -8px rgba(37, 244, 238, 0.30), 8px 10px 28px -8px rgba(254, 44, 85, 0.30)',
    capabilityPillBg: 'rgba(15, 23, 32, 0.65)',
    capabilityPillBorder: 'rgba(37, 244, 238, 0.30)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(37, 244, 238, 0.86) 0%, rgba(168, 130, 205, 0.56) 50%, rgba(254, 44, 85, 0.86) 100%)',
    inputGlowShadow: '-10px 0 26px -10px rgba(37, 244, 238, 0.34), 10px 0 26px -10px rgba(254, 44, 85, 0.34)',
    buttonGradient: 'linear-gradient(90deg, #25F4EE 0%, #67C6F5 30%, #F4436C 72%, #FE2C55 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(255, 255, 255, 0.34)',
    buttonShadow: '-6px 8px 26px -4px rgba(37, 244, 238, 0.38), 6px 8px 26px -4px rgba(254, 44, 85, 0.42)',
  },
  instagram: {
    id: 'instagram',
    title: 'Instagram',
    shortName: 'Instagram',
    autoMatchedLabel: 'Instagram',
    tagline: 'Download Reels, Posts, Stories, IGTV & Profiles',
    placeholder: 'Paste Instagram Reel, Post, Story, or IGTV URL...',
    capabilities: ['Reels', 'Posts', 'Stories', 'IGTV', 'Profile Media'],
    accentHex: '#D946EF',
    checkColor: '#C084FC',
    glowPrimary: 'rgba(192, 38, 211, 0.26)',
    glowSecondary: 'rgba(124, 58, 237, 0.20)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(236, 72, 153, 0.54) 0%, rgba(168, 85, 247, 0.42) 52%, rgba(124, 58, 237, 0.54) 100%)',
    cardOuterShadow: '0 22px 58px -22px rgba(192, 38, 211, 0.48), 0 0 34px -12px rgba(168, 85, 247, 0.28)',
    selectorPillBg: 'linear-gradient(90deg, #EC4899 0%, #C026D3 46%, #7C3AED 100%)',
    selectorPillBorder: 'rgba(244, 114, 182, 0.54)',
    selectorPillShadow: '0 4px 18px -2px rgba(192, 38, 211, 0.50)',
    engineBadgeBg: 'rgba(192, 38, 211, 0.13)',
    engineBadgeBorder: 'rgba(217, 70, 239, 0.38)',
    engineBadgeText: '#E879F9',
    engineDotHex: '#D946EF',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(88, 28, 135, 0.46) 0%, rgba(15, 10, 24, 0.97) 78%)',
    heroTileBorder: 'rgba(244, 114, 182, 0.34)',
    heroTileShadow: '0 14px 36px -6px rgba(192, 38, 211, 0.42)',
    capabilityPillBg: 'rgba(88, 28, 135, 0.28)',
    capabilityPillBorder: 'rgba(192, 38, 211, 0.38)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(236, 72, 153, 0.88) 0%, rgba(192, 38, 211, 0.82) 52%, rgba(139, 92, 246, 0.86) 100%)',
    inputGlowShadow: '0 0 28px -8px rgba(217, 70, 239, 0.42)',
    buttonGradient: 'linear-gradient(90deg, #EC4899 0%, #C026D3 46%, #6D28D9 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(244, 114, 182, 0.40)',
    buttonShadow: '0 10px 30px -4px rgba(192, 38, 211, 0.55)',
  },
  facebook: {
    id: 'facebook',
    title: 'Facebook',
    shortName: 'Facebook',
    autoMatchedLabel: 'Facebook',
    tagline: 'Watch Videos, Reels, Live Streams & Pages',
    placeholder: 'Paste Facebook Watch, Reel, or public broadcast URL...',
    capabilities: ['HD / 4K Video Streams', 'Reels & Stories', 'Audio Extraction'],
    accentHex: '#3B82F6',
    checkColor: '#60A5FA',
    glowPrimary: 'rgba(37, 99, 235, 0.25)',
    glowSecondary: 'rgba(29, 78, 216, 0.18)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(59, 130, 246, 0.50) 0%, rgba(37, 99, 235, 0.30) 50%, rgba(59, 130, 246, 0.46) 100%)',
    cardOuterShadow: '0 22px 56px -22px rgba(37, 99, 235, 0.44), 0 0 32px -12px rgba(59, 130, 246, 0.24)',
    selectorPillBg: 'linear-gradient(90deg, #3B82F6 0%, #1D4ED8 100%)',
    selectorPillBorder: 'rgba(147, 197, 253, 0.52)',
    selectorPillShadow: '0 4px 16px -2px rgba(37, 99, 235, 0.50)',
    engineBadgeBg: 'rgba(37, 99, 235, 0.13)',
    engineBadgeBorder: 'rgba(59, 130, 246, 0.38)',
    engineBadgeText: '#60A5FA',
    engineDotHex: '#3B82F6',
    heroTileBg: 'radial-gradient(circle at 50% 38%, rgba(28, 64, 128, 0.90) 0%, rgba(14, 21, 36, 0.97) 76%)',
    heroTileBorder: 'rgba(96, 165, 250, 0.30)',
    heroTileShadow: '0 14px 36px -6px rgba(24, 119, 242, 0.38)',
    capabilityPillBg: 'rgba(30, 58, 138, 0.28)',
    capabilityPillBorder: 'rgba(59, 130, 246, 0.36)',
    inputBorderGradient: 'linear-gradient(90deg, rgba(59, 130, 246, 0.80) 0%, rgba(29, 78, 216, 0.72) 100%)',
    inputGlowShadow: '0 0 26px -8px rgba(37, 99, 235, 0.38)',
    buttonGradient: 'linear-gradient(90deg, #3B82F6 0%, #2563EB 52%, #1D4ED8 100%)',
    buttonTextHex: '#FFFFFF',
    buttonBorder: 'rgba(147, 197, 253, 0.34)',
    buttonShadow: '0 10px 28px -4px rgba(37, 99, 235, 0.52)',
  },
  x: {
    id: 'x',
    title: 'X (Twitter)',
    shortName: 'X',
    autoMatchedLabel: 'X',
    tagline: 'Timeline Videos, Broadcast Clips & Spaces Audio',
    placeholder: 'Paste X / Twitter post, video, or broadcast URL...',
    capabilities: ['HD Timeline Video', 'Broadcast Clips', 'Audio Extraction'],
    accentHex: '#F8FAFC',
    checkColor: '#4ADE80',
    glowPrimary: 'rgba(226, 232, 240, 0.12)',
    glowSecondary: 'rgba(148, 163, 184, 0.10)',
    cardBorderGradient: 'linear-gradient(135deg, rgba(226, 232, 240, 0.28) 0%, rgba(148, 163, 184, 0.14) 50%, rgba(226, 232, 240, 0.24) 100%)',
    cardOuterShadow: '0 22px 56px -24px rgba(15, 23, 42, 0.72), 0 0 28px -14px rgba(255, 255, 255, 0.14)',
    selectorPillBg: 'linear-gradient(180deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.06) 100%)',
    selectorPillBorder: 'rgba(255, 255, 255, 0.34)',
    selectorPillShadow: '0 4px 14px -2px rgba(255, 255, 255, 0.12)',
    engineBadgeBg: 'rgba(255, 255, 255, 0.05)',
    engineBadgeBorder: 'rgba(255, 255, 255, 0.18)',
    engineBadgeText: '#E2E8F0',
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

const PLATFORM_ORDER: readonly SupportedPlatformLogoId[] = [
  'youtube',
  'tiktok',
  'instagram',
  'facebook',
  'x',
];

const EXTRA_STREAM_SOURCES = [
  'Vimeo HD',
  'Twitch Clips & VODs',
  'SoundCloud Audio',
  'Dailymotion',
  'Reddit Video',
  'Direct MP4 / WEBM / M3U8 / MP3',
] as const;

const HERO_EMBLEM_SIZES: Record<SupportedPlatformLogoId, number> = {
  youtube: 48,
  tiktok: 54,
  instagram: 50,
  facebook: 48,
  x: 52,
};

/**
 * Renders one of the five uniform 512x512 32-bit RGBA platform logos
 * with true transparent exterior and preserved 1:1 aspect ratio.
 */
const SuppliedPlatformLogo: React.FC<{
  platform: SupportedPlatformLogoId;
  size?: number;
  variant?: 'inline' | 'hero' | 'selector-active';
  testId?: string;
}> = ({ platform, size = 22, variant = 'inline', testId }) => {
  const spec = SUPPLIED_PLATFORM_LOGOS[platform];
  const isHero = variant === 'hero';
  const isActiveSelector = variant === 'selector-active';

  // Ensure 100% contrast when YouTube sits on its solid crimson selector pill
  const needsWhitePlate = platform === 'youtube' && isActiveSelector;

  return (
    <span
      data-testid={testId}
      data-platform={platform}
      style={{ width: size, height: size }}
      className={`inline-flex items-center justify-center shrink-0 select-none ${
        needsWhitePlate ? 'rounded-[5px] bg-white p-[2px] shadow-sm' : ''
      }`}
    >
      <img
        src={spec.assetPath}
        alt={`${spec.label} logo`}
        width={size}
        height={size}
        draggable={false}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          filter:
            isHero && platform !== 'tiktok' && platform !== 'x'
              ? 'drop-shadow(0 8px 16px rgba(0, 0, 0, 0.36))'
              : undefined,
        }}
        className="block select-none pointer-events-none"
      />
    </span>
  );
};

const STAGE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const STAGE_SPRING = {
  type: 'spring' as const,
  stiffness: 215,
  damping: 23,
  mass: 0.9,
};

/**
 * r27c "Superstar Entry" — one-shot brand-colored particle rise (bottom → top).
 * Pure decoration: transform/opacity only, absolutely positioned inside an
 * overflow-hidden field layer, zero layout impact, motion-off aware (gated at
 * the mount site). Orbs with bright cores, ember streaks and depth bokeh all
 * rise in the platform brand colours with soft horizontal drift.
 */
interface StageParticleSpec {
  id: string;
  leftPct: number;
  size: number;
  delay: number;
  duration: number;
  drift: number;
  blurPx: number;
  brightCore: boolean;
}
const STAGE_PARTICLE_ORBS = 30;
const STAGE_PARTICLE_SPARKS = 14;
const STAGE_PARTICLE_BOKEH = 6;
const STAGE_PARTICLE_TRAVEL_PX = 500;

const PlatformEntryParticles: React.FC<{ theme: PlatformStageTheme }> = ({
  theme,
}) => {
  const orbs = useMemo<StageParticleSpec[]>(
    () =>
      Array.from({ length: STAGE_PARTICLE_ORBS }, (_, i) => ({
        id: `orb-${i}`,
        // Half spread wide, half clustered near the center spotlight column.
        leftPct:
          i % 2 === 0 ? 4 + Math.random() * 92 : 26 + Math.random() * 48,
        size: 5 + Math.random() * 9,
        delay: Math.random() * 0.22,
        duration: 0.95 + Math.random() * 0.6,
        drift: (Math.random() - 0.5) * 46,
        blurPx: Math.random() < 0.22 ? 2 : 0,
        brightCore: Math.random() < 0.55,
      })),
    []
  );
  const sparks = useMemo(
    () =>
      Array.from({ length: STAGE_PARTICLE_SPARKS }, (_, i) => ({
        id: `spark-${i}`,
        leftPct: 6 + Math.random() * 88,
        height: 13 + Math.random() * 10,
        delay: Math.random() * 0.2,
        duration: 0.68 + Math.random() * 0.4,
        drift: (Math.random() - 0.5) * 36,
      })),
    []
  );
  const bokeh = useMemo(
    () =>
      Array.from({ length: STAGE_PARTICLE_BOKEH }, (_, i) => ({
        id: `bokeh-${i}`,
        leftPct: 6 + Math.random() * 88,
        size: 22 + Math.random() * 20,
        delay: Math.random() * 0.2,
        duration: 1.55 + Math.random() * 0.4,
        drift: (Math.random() - 0.5) * 60,
      })),
    []
  );

  const orbBackground = (p: StageParticleSpec) =>
    p.brightCore
      ? `radial-gradient(circle, rgba(255,255,255,0.98) 0%, ${theme.accentHex} 38%, transparent 70%)`
      : `radial-gradient(circle, ${theme.accentHex} 0%, ${theme.accentHex}77 48%, transparent 74%)`;

  return (
    <div
      aria-hidden="true"
      className="nexus-particle-field absolute inset-0 overflow-hidden pointer-events-none"
    >
      {/* Stage-light surge from the bottom edge (one-shot flare) */}
      <motion.span
        initial={{ opacity: 0, scaleY: 0.6 }}
        animate={{ opacity: [0, 0.55, 0], scaleY: [0.6, 1, 0.9] }}
        transition={{ duration: 0.9, ease: 'easeOut', times: [0, 0.28, 1] }}
        className="absolute bottom-0 left-0 right-0 h-24 origin-bottom"
        style={{
          background: `radial-gradient(ellipse 70% 100% at 50% 100%, ${theme.accentHex}70, transparent 74%)`,
        }}
      />
      {/* Depth bokeh — large, heavily blurred, slowest */}
      {bokeh.map((p) => (
        <motion.span
          key={p.id}
          initial={{ opacity: 0, y: 0, x: 0 }}
          animate={{
            opacity: [0, 0.26, 0],
            y: -STAGE_PARTICLE_TRAVEL_PX,
            x: p.drift,
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            times: [0, 0.45, 1],
            ease: 'linear',
            y: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
            x: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
          }}
          className="absolute rounded-full"
          style={{
            left: `${p.leftPct}%`,
            top: '104%',
            width: p.size,
            height: p.size,
            filter: 'blur(11px)',
            background: `radial-gradient(circle, ${theme.glowPrimary} 0%, transparent 72%)`,
          }}
        />
      ))}
      {/* Glowing orbs — the main confetti of light */}
      {orbs.map((p) => (
        <motion.span
          key={p.id}
          initial={{ opacity: 0, y: 0, x: 0 }}
          animate={{
            opacity: [0, 0.98, 0.9, 0],
            y: -STAGE_PARTICLE_TRAVEL_PX,
            x: p.drift,
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            times: [0, 0.2, 0.8, 1],
            ease: 'linear',
            y: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
            x: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
          }}
          className="absolute rounded-full"
          style={{
            left: `${p.leftPct}%`,
            top: '104%',
            width: p.size,
            height: p.size,
            filter: p.blurPx ? `blur(${p.blurPx}px)` : undefined,
            background: orbBackground(p),
            boxShadow: `0 0 ${p.size * 2.4}px ${theme.accentHex}80, 0 0 ${p.size * 4}px ${theme.accentHex}33`,
          }}
        />
      ))}
      {/* Ember streaks — fast thin sparks shooting upward */}
      {sparks.map((p) => (
        <motion.span
          key={p.id}
          initial={{ opacity: 0, y: 0, x: 0 }}
          animate={{
            opacity: [0, 1, 0],
            y: -STAGE_PARTICLE_TRAVEL_PX * 1.04,
            x: p.drift,
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            times: [0, 0.35, 1],
            ease: 'linear',
            y: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
            x: { duration: p.duration, delay: p.delay, ease: 'easeOut' },
          }}
          className="absolute rounded-full"
          style={{
            left: `${p.leftPct}%`,
            top: '104%',
            width: 2,
            height: p.height,
            filter: 'blur(0.4px)',
            background: `linear-gradient(to top, transparent, ${theme.glowSecondary}, rgba(255,255,255,0.9))`,
          }}
        />
      ))}
    </div>
  );
};

/**
 * Presence-aware Hero Scene for all 5 platforms (identical choreography,
 * zero layout shift, and strict singleton testIds during overlapping cross-fades).
 */
const PlatformHeroStage: React.FC<{
  platform: SupportedPlatformLogoId;
  theme: PlatformStageTheme;
  zeroMotion: boolean;
  travelDirection?: number;
}> = ({ platform, theme, zeroMotion, travelDirection = 0 }) => {
  const isPresent = useIsPresent();

  return (
    <motion.div
      initial={
        zeroMotion
          ? false
          : {
              opacity: 0,
              x: travelDirection * 18,
              y: 14,
              scale: 0.94,
              filter: 'blur(6px)',
            }
      }
      animate={{
        opacity: 1,
        x: 0,
        y: 0,
        scale: 1,
        filter: 'blur(0px)',
        transition: zeroMotion
          ? { duration: 0 }
          : { duration: 0.5, ease: [0.16, 1, 0.3, 1] },
      }}
      exit={
        zeroMotion
          ? undefined
          : {
              opacity: 0,
              y: -8,
              scale: 0.9,
              filter: 'blur(7px)',
              transition: { duration: 0.26, ease: [0.5, 0, 0.75, 0.4] },
            }
      }
      className={`absolute inset-0 flex flex-col items-center justify-center space-y-2.5 ${
        isPresent ? '' : 'pointer-events-none'
      }`}
    >
      <div className="relative flex items-center justify-center">
        {/* Ambient static halo bloom */}
        <motion.div
          aria-hidden="true"
          initial={zeroMotion ? false : { opacity: 0, scale: 0.68 }}
          animate={{ opacity: 0.85, scale: 1 }}
          transition={
            zeroMotion
              ? { duration: 0 }
              : { duration: 0.56, ease: [0.16, 1, 0.3, 1] }
          }
          className="absolute -inset-3.5 rounded-[28px] blur-xl pointer-events-none"
          style={{
            background:
              platform === 'tiktok'
                ? `linear-gradient(135deg, ${theme.glowPrimary}, ${theme.glowSecondary})`
                : theme.glowPrimary,
          }}
        />
        {/* One-shot soft recognition pulse ring (settles to opacity 0) */}
        {!zeroMotion && (
          <motion.span
            aria-hidden="true"
            initial={{ opacity: 0.55, scale: 0.78 }}
            animate={{ opacity: 0, scale: 1.48 }}
            transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute inset-0 rounded-[22px] border"
            style={{ borderColor: theme.heroTileBorder }}
          />
        )}

        {/* 82x82 Frosted Hero Squircle */}
        <motion.div
          initial={zeroMotion ? false : { scale: 0.74, y: 8, opacity: 0 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          transition={
            zeroMotion ? { duration: 0 } : { ...STAGE_SPRING, delay: 0.02 }
          }
          className="relative w-[82px] h-[82px] rounded-[20px] border flex items-center justify-center overflow-hidden"
          style={{
            background: theme.heroTileBg,
            borderColor: theme.heroTileBorder,
            boxShadow: theme.heroTileShadow,
          }}
        >
          {!zeroMotion && (
            <motion.span
              aria-hidden="true"
              initial={{ x: '-140%' }}
              animate={{ x: '185%' }}
              transition={{ duration: 0.76, delay: 0.12, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-y-0 w-2/3 -skew-x-12 z-20"
              style={{
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.12) 50%, transparent 100%)',
              }}
            />
          )}
          <SuppliedPlatformLogo
            platform={platform}
            size={HERO_EMBLEM_SIZES[platform]}
            variant="hero"
            testId={isPresent ? 'media-hero-logo' : undefined}
          />
        </motion.div>
      </div>

      <motion.div
        initial={zeroMotion ? false : { opacity: 0, y: 9 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          zeroMotion
            ? { duration: 0 }
            : { duration: 0.42, delay: 0.1, ease: STAGE_EASE }
        }
        className="space-y-0.5 pt-0.5"
      >
        <h3
          data-testid={isPresent ? 'media-hero-title' : undefined}
          className="text-[21px] leading-tight font-extrabold tracking-tight text-[var(--text-primary)]"
        >
          {theme.title}
        </h3>
        <p className="text-[12.5px] text-[var(--text-secondary)]">
          {theme.tagline}
        </p>
      </motion.div>

      <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        {theme.capabilities.map((cap, idx) => (
          <motion.span
            key={cap}
            initial={zeroMotion ? false : { opacity: 0, y: 7, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={
              zeroMotion
                ? { duration: 0 }
                : {
                    duration: 0.38,
                    delay: 0.17 + idx * 0.055,
                    ease: STAGE_EASE,
                  }
            }
            className="nexus-glass-chip px-3 py-[3px] rounded-full text-[11px] font-semibold border text-[var(--text-primary)]"
            style={
              platform === 'tiktok'
                ? {
                    border: '1px solid transparent',
                    background:
                      'linear-gradient(var(--media-stage-surface), var(--media-stage-surface)) padding-box, linear-gradient(90deg, rgba(37, 244, 238, 0.45), rgba(254, 44, 85, 0.45)) border-box',
                  }
                : {
                    backgroundColor: theme.capabilityPillBg,
                    borderColor: theme.capabilityPillBorder,
                  }
            }
          >
            {cap}
          </motion.span>
        ))}
      </div>
    </motion.div>
  );
};

const NeutralHeroStage: React.FC<{
  hasNonPlatformUrl: boolean;
  zeroMotion: boolean;
}> = ({ hasNonPlatformUrl, zeroMotion }) => {
  const isPresent = useIsPresent();

  return (
    <motion.div
      initial={
        zeroMotion
          ? false
          : { opacity: 0, y: 10, scale: 0.95, filter: 'blur(5px)' }
      }
      animate={{
        opacity: 1,
        y: 0,
        scale: 1,
        filter: 'blur(0px)',
        transition: zeroMotion
          ? { duration: 0 }
          : { duration: 0.42, ease: [0.16, 1, 0.3, 1] },
      }}
      exit={
        zeroMotion
          ? undefined
          : {
              opacity: 0,
              y: -10,
              scale: 0.94,
              filter: 'blur(5px)',
              transition: { duration: 0.3, ease: [0.4, 0, 0.2, 1] },
            }
      }
      className={`absolute inset-0 flex flex-col items-center justify-center space-y-2.5 ${
        isPresent ? '' : 'pointer-events-none'
      }`}
    >
      <div
        data-testid={isPresent ? 'media-neutral-logo-constellation' : undefined}
        style={{
          backgroundColor: 'var(--media-stage-strip-bg)',
          borderColor: 'var(--media-stage-strip-border)',
        }}
        className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-[20px] border"
      >
        {PLATFORM_ORDER.map((pk) => (
          <SuppliedPlatformLogo
            key={pk}
            platform={pk}
            size={36}
            testId={isPresent ? `media-neutral-logo-${pk}` : undefined}
          />
        ))}
      </div>
      <div className="space-y-0.5 pt-0.5">
        <h3
          data-testid={isPresent ? 'media-hero-title' : undefined}
          className="text-[21px] leading-tight font-extrabold tracking-tight text-[var(--text-primary)]"
        >
          {hasNonPlatformUrl ? 'Universal Web Stream' : 'Paste any link...'}
        </h3>
        <p className="text-[12.5px] text-[var(--text-secondary)]">
          {hasNonPlatformUrl
            ? 'Direct HTTP/HTTPS stream or non-platform link — click Inspect Media to probe formats'
            : 'Instant auto-detection for YouTube, TikTok, Instagram, Facebook, X & direct web streams'}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        {['4K / 60fps Video', '320 kbps Audio', 'Playlists & Batch'].map((cap) => (
          <span
            key={cap}
            style={{
              backgroundColor: 'var(--media-stage-subbtn-bg)',
              borderColor: 'var(--media-stage-subbtn-border)',
            }}
            className="nexus-glass-chip px-3 py-[3px] rounded-full text-[11px] font-semibold border text-[var(--text-secondary)]"
          >
            {cap}
          </span>
        ))}
      </div>
    </motion.div>
  );
};

const UrlLeadingIcon: React.FC<{
  platform: SupportedPlatformLogoId | null;
  isDetected: boolean;
  zeroMotion: boolean;
}> = ({ platform, isDetected, zeroMotion }) => {
  const isPresent = useIsPresent();

  if (platform) {
    return (
      <motion.span
        initial={zeroMotion ? false : { opacity: 0, scale: 0.58 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={
          zeroMotion
            ? undefined
            : { opacity: 0, scale: 0.58, transition: { duration: 0.22 } }
        }
        transition={zeroMotion ? { duration: 0 } : STAGE_SPRING}
        className="absolute inset-0 flex items-center justify-center"
      >
        <SuppliedPlatformLogo
          platform={platform}
          size={23}
          testId={
            isPresent
              ? isDetected
                ? 'media-detected-logo'
                : 'media-hint-logo'
              : undefined
          }
        />
      </motion.span>
    );
  }

  return (
    <motion.span
      data-testid={isPresent ? 'media-url-neutral-icon' : undefined}
      initial={zeroMotion ? false : { opacity: 0, scale: 0.68 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={
        zeroMotion
          ? undefined
          : { opacity: 0, scale: 0.68, transition: { duration: 0.2 } }
      }
      transition={{ duration: zeroMotion ? 0 : 0.28, ease: STAGE_EASE }}
      className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)]"
    >
      <Link2 className="w-4 h-4" />
    </motion.span>
  );
};

function formatDuration(secs?: number | null): string | null {
  if (!secs || secs <= 0) return null;
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = Math.floor(secs % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export const MediaDownloader: React.FC<Props> = ({ onNavigate, notify }) => {
  const [tab, setTab] = useState<'single' | 'batch' | 'history'>('single');
  const [url, setUrl] = useState('');
  const [selectedPlatformHint, setSelectedPlatformHint] =
    useState<SupportedPlatformLogoId | null>(null);
  const [moreSourcesOpen, setMoreSourcesOpen] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [meta, setMeta] = useState<MediaMetadata | null>(null);
  // r31 Part E: brand-aware accent driven by the BACKEND-detected provider
  // (never by URL string matching). Falls back to NEXUS blue for unknown hosts.
  const providerTheme = useMemo(() => providerThemeFor(meta?.platform), [meta?.platform]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Output Mode & Format State
  const [outputMode, setOutputMode] = useState<'video' | 'audio' | 'image'>('video');
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [selectedAudioFormat, setSelectedAudioFormat] = useState<'mp3' | 'm4a' | 'wav'>('mp3');
  const [selectedImageId, setSelectedImageId] = useState<string>('');
  const [selectedCollection, setSelectedCollection] = useState<number[]>([]);
  const [playlistView, setPlaylistView] = useState<'list' | 'grid'>('list');
  const [playlistFilter, setPlaylistFilter] = useState<string>('');
  const [downloading, setDownloading] = useState(false);
  const [lastCompletedFile, setLastCompletedFile] = useState<MediaHistoryEntry | null>(null);

  // Stream Engine Status
  const [engineStatus, setEngineStatus] = useState<{
    ytdlp_available: boolean;
    ffmpeg_available: boolean;
  } | null>(null);
  const [installingEngine, setInstallingEngine] = useState(false);

  // Batch Mode
  const [batchText, setBatchText] = useState('');
  const [batchAudioOnly, setBatchAudioOnly] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);

  // History
  const [history, setHistory] = useState<MediaHistoryEntry[]>([]);

  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const autoInspectTimerRef = useRef<number | null>(null);
  const lastAutoInspectedRef = useRef<string>('');
  const unmountedRef = useRef<boolean>(false);
  const activeSessionIdRef = useRef<number>(0);

  // Honors explicit user Reduced Motion in NEXUS Settings while running smoothly on Windows OS Perf Mode
  const isZeroMotion = isMotionDisabled();

  // Strict hostname+slash-validated platform recognition (never rewrites user input)
  const detectedPlatform = useMemo<SupportedPlatformLogoId | null>(
    () => detectMediaPlatform(url),
    [url]
  );

  // r20: secondary platforms (TamilMV / 4KHDHub) — hostname-validated detection.
  // Revealed only when a typed/pasted URL actually matches; never a capability claim.
  const detectedSecondary = useMemo<SecondaryPlatformId | null>(
    () => detectSecondaryPlatform(url),
    [url]
  );

  // True only once `/` appears after a valid host (keeps bare domains like `youtube.com` calm & neutral)
  const hasSlashAfterHost = useMemo<boolean>(
    () => hasUrlSlashAfterHost(url),
    [url]
  );

  // Active graphical stage platform:
  // - Opens in clean neutral "Paste any link..." state (`null`) when URL is empty and no chip is manually toggled
  // - Automatically transitions to `detectedPlatform` the instant a supported link is pasted or typed
  const activeStagePlatform: SupportedPlatformLogoId | null =
    url.trim().length > 0 ? detectedPlatform : selectedPlatformHint;

  const activeStageTheme = activeStagePlatform
    ? PLATFORM_STAGE_THEMES[activeStagePlatform]
    : null;

  // r27 Nexus Special: travel direction of the platform strip (−1 left, 1 right,
  // 0 for neutral↔brand transitions) drives the directional hero entry. Derived
  // during render with a prev-ref so the mounting hero reads the correct value.
  const prevStagePlatformRef = useRef<SupportedPlatformLogoId | null>(null);
  let heroTravelDirection = 0;
  if (prevStagePlatformRef.current !== activeStagePlatform) {
    const prevPlatform = prevStagePlatformRef.current;
    if (prevPlatform && activeStagePlatform) {
      const fromIdx = PLATFORM_ORDER.indexOf(prevPlatform);
      const toIdx = PLATFORM_ORDER.indexOf(activeStagePlatform);
      if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
        heroTravelDirection = toIdx > fromIdx ? 1 : -1;
      }
    }
    prevStagePlatformRef.current = activeStagePlatform;
  }

  // r22: platform strip now rides the shared SegmentedGlassBar spring pill —
  // same selection semantics as the former chips (URL kept/cleared identically).
  const selectPlatform = (pk: SupportedPlatformLogoId) => {
    setMoreSourcesOpen(false);
    if (url.trim().length > 0 && detectedPlatform !== pk) {
      setUrl('');
      setMeta(null);
      setErrorMsg(null);
      setLastCompletedFile(null);
      lastAutoInspectedRef.current = '';
      setSelectedPlatformHint(pk);
    } else {
      setSelectedPlatformHint(
        activeStagePlatform === pk && url.trim().length === 0 ? null : pk
      );
    }
    urlInputRef.current?.focus();
  };

  const metaPlatformLogo = useMemo<SupportedPlatformLogoId | null>(
    () => (meta ? detectMediaPlatform(meta.source_url) : null),
    [meta]
  );

  const videoFormats = useMemo<MediaFormatOption[]>(
    () => (meta ? meta.formats.filter((f) => !f.is_audio_only && !f.is_image) : []),
    [meta]
  );
  const audioFormats = useMemo<MediaFormatOption[]>(
    () => (meta ? meta.formats.filter((f) => f.is_audio_only) : []),
    [meta]
  );
  const imageFormats = useMemo<MediaFormatOption[]>(
    () => (meta ? meta.formats.filter((f) => f.is_image) : []),
    [meta]
  );

  const loadHistory = async () => {
    try {
      const h = await nexusRpc<MediaHistoryEntry[]>('media_history');
      if (!unmountedRef.current) setHistory(h);
    } catch {
      // ignore transient error
    }
  };

  const refreshEngineStatus = async () => {
    try {
      const st = await nexusRpc<{ ytdlp_available: boolean; ffmpeg_available: boolean }>(
        'media_engine_status'
      );
      if (!unmountedRef.current) setEngineStatus(st);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    unmountedRef.current = false;
    refreshEngineStatus();
    loadHistory();
    return () => {
      unmountedRef.current = true;
      if (autoInspectTimerRef.current) {
        window.clearTimeout(autoInspectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (tab === 'history') loadHistory();
  }, [tab]);

  const hasActiveQueueJobs = useMemo(
    () =>
      history.some((h) => {
        const s = (h.status || '').toLowerCase();
        return s === 'queued' || s === 'downloading';
      }),
    [history]
  );

  useEffect(() => {
    if (!hasActiveQueueJobs) return;
    let inFlight = false;
    const poll = () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      Promise.resolve(loadHistory()).finally(() => {
        inFlight = false;
      });
    };
    const timer = window.setInterval(poll, 650);
    const onVis = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasActiveQueueJobs]);

  const applyInspectedMetadata = (m: MediaMetadata) => {
    setMeta(m);
    setPlaylistFilter('');
    const vids = m.formats.filter((f) => !f.is_audio_only && !f.is_image);
    const auds = m.formats.filter((f) => f.is_audio_only);
    const imgs = m.formats.filter((f) => f.is_image);

    if (vids.length > 0) {
      const preferred1080 = vids.find((v) => v.id === 'res-1080');
      setSelectedVideoId(preferred1080 ? preferred1080.id : vids[0].id);
      setOutputMode('video');
    } else if (auds.length > 0) {
      setOutputMode('audio');
    } else if (imgs.length > 0) {
      setSelectedImageId(imgs[0].id);
      setOutputMode('image');
    }
    if (imgs.length > 0) {
      setSelectedImageId(imgs[0].id);
    }
    setSelectedCollection(
      m.is_playlist || m.collection_items.length > 1
        ? m.collection_items.map((c) => c.index)
        : []
    );
    refreshEngineStatus();
  };

  const inspectForUrl = async (rawTarget: string, silentToast = false) => {
    const trimmed = rawTarget.trim();
    if (!trimmed || !hasUrlSlashAfterHost(trimmed)) return;
    activeSessionIdRef.current += 1;
    const reqId = activeSessionIdRef.current;
    setDownloading(false);
    setInspecting(true);
    setErrorMsg(null);
    setMeta(null);
    setLastCompletedFile(null);
    lastAutoInspectedRef.current = trimmed;
    try {
      const m = await nexusRpc<MediaMetadata>('media_inspect', { url: trimmed });
      if (activeSessionIdRef.current !== reqId) return;
      applyInspectedMetadata(m);
      if (!silentToast) {
        notify(`Detected ${m.platform}: "${m.title}"`, 'info');
      }
    } catch (e: unknown) {
      if (activeSessionIdRef.current !== reqId) return;
      const msg = e instanceof Error ? e.message : String(e);
      setErrorMsg(msg);
      if (!silentToast) {
        notify(msg, 'error');
      }
    } finally {
      if (activeSessionIdRef.current === reqId) {
        setInspecting(false);
      }
    }
  };

  const handleInspect = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await inspectForUrl(url, false);
  };

  const handleUrlPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').trim();
    if (
      (pasted.startsWith('http://') || pasted.startsWith('https://')) &&
      hasUrlSlashAfterHost(pasted) &&
      pasted !== lastAutoInspectedRef.current
    ) {
      if (autoInspectTimerRef.current) {
        window.clearTimeout(autoInspectTimerRef.current);
      }
      autoInspectTimerRef.current = window.setTimeout(() => {
        inspectForUrl(pasted, false);
      }, 160);
    }
  };

  const handleInstallEngine = async () => {
    setInstallingEngine(true);
    try {
      await nexusRpc('media_install_engine');
      await refreshEngineStatus();
      notify('Official yt-dlp stream engine activated locally.', 'success');
      if (url.trim()) {
        await inspectForUrl(url.trim(), true);
      }
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to install yt-dlp engine', 'error');
    } finally {
      setInstallingEngine(false);
    }
  };

  const handleStartDownload = async () => {
    if (!meta) return;
    const runSessionId = activeSessionIdRef.current;
    setDownloading(true);
    setLastCompletedFile(null);
    try {
      let chosenFormatId: string | null = null;
      let extractAudio = false;
      let audioFmt = selectedAudioFormat;

      if (outputMode === 'video') {
        chosenFormatId = selectedVideoId || videoFormats[0]?.id || null;
      } else if (outputMode === 'audio') {
        const dedicatedAudio = audioFormats.find((a) => a.container === selectedAudioFormat);
        if (dedicatedAudio) {
          chosenFormatId = dedicatedAudio.id;
          extractAudio = true;
          audioFmt = selectedAudioFormat;
        } else {
          chosenFormatId = videoFormats[0]?.id || audioFormats[0]?.id || null;
          extractAudio = true;
        }
      } else if (outputMode === 'image') {
        chosenFormatId = selectedImageId || imageFormats[0]?.id || null;
      }

      const isMultiCollection = meta.is_playlist || meta.collection_items.length > 1;
      if (isMultiCollection && selectedCollection.length === 0) {
        notify('Select at least one video from the playlist to download.', 'info');
        setDownloading(false);
        return;
      }

      const useBatchCollection =
        (isMultiCollection || meta.formats.length === 0) &&
        outputMode !== 'image' &&
        selectedCollection.length > 0;

      const entries = await nexusRpc<MediaHistoryEntry[]>('media_download', {
        source_url: meta.source_url,
        format_id: chosenFormatId,
        extract_audio: extractAudio,
        audio_format: audioFmt,
        selected_collection_indices: useBatchCollection ? selectedCollection : null,
      });

      await loadHistory();

      if (useBatchCollection && entries.length > 0) {
        notify(
          `Queued ${entries.length} selected playlist item(s) — live progress active below.`,
          'success'
        );
        setDownloading(false);
        return;
      }

      const firstCompleted = entries.find((e) => e.status === 'completed' && e.output_path);
      const pendingStream =
        !useBatchCollection && entries.length === 1
          ? entries.find((e) => e.status === 'downloading' || e.status === 'queued')
          : entries.find((e) => e.status === 'downloading');

      if (firstCompleted) {
        setLastCompletedFile(firstCompleted);
        notify(`Downloaded "${firstCompleted.title}" (${firstCompleted.quality}).`, 'success');
        setDownloading(false);
        loadHistory();
        return;
      }

      if (pendingStream) {
        notify(
          `Downloading & muxing "${pendingStream.title}" (${pendingStream.quality})…`,
          'info'
        );
        const targetId = pendingStream.id;
        for (let tick = 0; tick < 300; tick++) {
          await new Promise((r) => setTimeout(r, 1000));
          if (unmountedRef.current || activeSessionIdRef.current !== runSessionId) return;
          try {
            const hist = await nexusRpc<MediaHistoryEntry[]>('media_history');
            if (unmountedRef.current || activeSessionIdRef.current !== runSessionId) return;
            setHistory(hist);
            const match = hist.find((h) => h.id === targetId);
            if (!match) break;
            if (match.status === 'completed') {
              setLastCompletedFile(match);
              notify(`Downloaded "${match.title}" (${match.quality}).`, 'success');
              break;
            }
            if (match.status === 'failed') {
              const reason = match.error_msg || 'Media extraction failed.';
              setErrorMsg(reason);
              notify(reason, 'error');
              break;
            }
          } catch {
            // ignore transient poll hiccup
          }
        }
        if (!unmountedRef.current && activeSessionIdRef.current === runSessionId) {
          setDownloading(false);
        }
        return;
      }

      notify(
        `Queued ${entries.length} media transfer(s) in Download Manager.`,
        'success'
      );
      loadHistory();
      setDownloading(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Download failed';
      setErrorMsg(msg);
      notify(msg, 'error');
      setDownloading(false);
    }
  };

  const handleBatchDownload = async () => {
    const urls = batchText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      notify('Enter at least one media URL.', 'error');
      return;
    }
    setBatchRunning(true);
    try {
      const res = await nexusRpc<{
        queued: MediaHistoryEntry[];
        errors: { url: string; error: string }[];
      }>('media_batch_download', {
        urls,
        extract_audio: batchAudioOnly,
      });
      if (res.queued.length > 0) {
        notify(`Processed ${res.queued.length} batch media URL(s).`, 'success');
      }
      if (res.errors.length > 0) {
        notify(`${res.errors.length} URL(s) restricted or failed.`, 'error');
      }
      setBatchText('');
      loadHistory();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Batch submission failed', 'error');
    } finally {
      setBatchRunning(false);
    }
  };

  const clearHistory = async () => {
    await nexusRpc('media_clear_history');
    setHistory([]);
    notify('Media history cleared.', 'info');
  };

  const toggleCollectionItem = (idx: number) => {
    setSelectedCollection((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const activeVideoOption =
    videoFormats.find((f) => f.id === selectedVideoId) || videoFormats[0] || null;

  const filteredCollectionItems = useMemo(() => {
    if (!meta) return [];
    const q = playlistFilter.trim().toLowerCase();
    if (!q) return meta.collection_items;
    return meta.collection_items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        (it.author && it.author.toLowerCase().includes(q))
    );
  }, [meta, playlistFilter]);

  const selectedPlaylistDurationSecs = useMemo(() => {
    if (!meta) return 0;
    const set = new Set(selectedCollection);
    return meta.collection_items.reduce(
      (sum, it) => (set.has(it.index) && it.duration_secs ? sum + it.duration_secs : sum),
      0
    );
  }, [meta, selectedCollection]);

  const primaryDownloadLabel = useMemo(() => {
    if (downloading) return 'Downloading Stream…';
    if (
      meta &&
      (meta.is_playlist || meta.collection_items.length > 1 || meta.formats.length === 0) &&
      outputMode !== 'image'
    ) {
      return selectedCollection.length > 0
        ? `Download Selected (${selectedCollection.length})`
        : 'Select Videos to Download';
    }
    if (outputMode === 'audio') {
      return `Extract ${selectedAudioFormat.toUpperCase()} Audio`;
    }
    if (outputMode === 'image') {
      return 'Download Cover Thumbnail';
    }
    if (activeVideoOption) {
      return `Download ${activeVideoOption.quality} (${activeVideoOption.container.toUpperCase()})`;
    }
    return 'Download Media';
  }, [
    downloading,
    meta,
    selectedCollection.length,
    outputMode,
    selectedAudioFormat,
    activeVideoOption,
  ]);

  return (
    <div className="space-y-5" data-testid="media-downloader-module">
      {/* Header & Sliding Liquid Glass Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="nexus-module-header-badge">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Universal Media Downloader</h2>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Zero-login stream &amp; playlist inspector, 4K/HD quality selector &amp; studio audio extractor
            </p>
          </div>
        </div>
        <SegmentedGlassBar<'single' | 'batch' | 'history'>
          layoutId="media-mode-switcher"
          fusion
          value={tab}
          onChange={setTab}
          options={[
            {
              id: 'single',
              label: 'Single / Playlist URL',
              icon: <Link2 className="w-3.5 h-3.5" />,
              accent: '#1D4ED8', // NEXUS royal blue
              testId: 'media-tab-single',
            },
            {
              id: 'batch',
              label: 'Batch Multi-URL',
              icon: <Layers className="w-3.5 h-3.5" />,
              accent: '#7C3AED', // violet
              testId: 'media-tab-batch',
            },
            {
              id: 'history',
              label: 'History',
              icon: <History className="w-3.5 h-3.5" />,
              badge: history.length > 0 ? history.length : undefined,
              accent: '#0D9488', // teal
              testId: 'media-tab-history',
            },
          ]}
        />
      </div>

      <AnimatedTabViewport activeKey={tab} className="space-y-5">
      {tab === 'single' && (
        <>
          {/* Signature Brand-Reactive Architectural Stream Stage (Calculated 386px Geometry, 0px Shift, Smooth 7-Layer Choreography) */}
          <motion.div
            data-testid={
              activeStagePlatform
                ? `platform-stage-${activeStagePlatform}`
                : 'platform-stage-idle'
            }
            initial={false}
            animate={{
              boxShadow: activeStageTheme
                ? activeStageTheme.cardOuterShadow
                : '0 18px 44px -22px rgba(0, 0, 0, 0.55)',
            }}
            transition={{ duration: isZeroMotion ? 0 : 0.52, ease: STAGE_EASE }}
            className="nexus-media-glass-stage px-[25px] py-[23px] rounded-[22px] flex flex-col gap-[18px] relative overflow-hidden"
            style={{
              backgroundColor: 'var(--media-stage-surface)',
            }}
          >
            {/* Precision 40x40px Architectural Grid + Smooth Cross-Fading Brand Border & Aura */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, var(--media-stage-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--media-stage-grid) 1px, transparent 1px)',
                  backgroundSize: '40px 40px',
                  backgroundPosition: 'center center',
                  WebkitMaskImage:
                    'radial-gradient(ellipse 86% 88% at 50% 48%, #000 38%, rgba(0,0,0,0.45) 74%, transparent 100%)',
                  maskImage:
                    'radial-gradient(ellipse 86% 88% at 50% 48%, #000 38%, rgba(0,0,0,0.45) 74%, transparent 100%)',
                }}
              />

              {/* r27: drifting aurora colour field (pure decoration, motion-off aware) */}
              <div aria-hidden="true" className="nexus-media-aurora">
                <span />
                <span />
                <span />
              </div>

              {/* Base neutral 1px card border ring */}
              <div
                className="absolute inset-0 rounded-[22px]"
                style={{
                  padding: '1px',
                  background: 'linear-gradient(135deg, var(--glass-border), var(--solid-card-border))',
                  WebkitMask:
                    'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  WebkitMaskComposite: 'xor',
                  maskComposite: 'exclude',
                }}
              />

              {/* Smooth cross-fading ambient brand aura + 1px gradient card border */}
              <AnimatePresence initial={false}>
                {activeStageTheme && (
                  <motion.div
                    key={`stage-aura-${activeStageTheme.id}`}
                    initial={isZeroMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={
                      isZeroMotion
                        ? undefined
                        : { opacity: 0, transition: { duration: 0.3, ease: 'easeOut' } }
                    }
                    transition={{
                      duration: isZeroMotion ? 0 : 0.42,
                      ease: STAGE_EASE,
                    }}
                    className="absolute inset-0"
                  >
                    <motion.div
                      initial={isZeroMotion ? false : { scale: 0.93, opacity: 0 }}
                      animate={{ scale: 1, opacity: 0.78 }}
                      transition={{
                        duration: isZeroMotion ? 0 : 0.62,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="absolute inset-0"
                      style={{
                        background:
                          activeStageTheme.id === 'tiktok'
                            ? `radial-gradient(48% 72% at 38% 36%, ${activeStageTheme.glowPrimary} 0%, transparent 66%), radial-gradient(48% 72% at 62% 40%, ${activeStageTheme.glowSecondary} 0%, transparent 66%), radial-gradient(55% 60% at 15% 100%, ${activeStageTheme.glowPrimary} 0%, transparent 65%), radial-gradient(55% 60% at 85% 100%, ${activeStageTheme.glowSecondary} 0%, transparent 65%)`
                            : `radial-gradient(52% 76% at 50% 34%, ${activeStageTheme.glowPrimary} 0%, transparent 68%), radial-gradient(64% 65% at 50% 100%, ${activeStageTheme.glowSecondary} 0%, transparent 64%)`,
                      }}
                    />
                    <div
                      className="absolute inset-0 rounded-[22px]"
                      style={{
                        padding: '1px',
                        background: activeStageTheme.cardBorderGradient,
                        WebkitMask:
                          'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        WebkitMaskComposite: 'xor',
                        maskComposite: 'exclude',
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* r28: contrast scrim — deepens the liquid glass beneath the brand
                  aura and entry particles so their glow reads against a darker
                  surface (theme-aware via --media-stage-scrim). Static layer. */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ background: 'var(--media-stage-scrim)' }}
              />

              {/* r27 Nexus Special: one-shot box-wide recognition wave on every
                  platform change — 1.5px brand ring wave + brand light flash.
                  Transform/opacity only, self-unmounting, motion-off aware. */}
              <AnimatePresence initial={false}>
                {activeStageTheme && !isZeroMotion && (
                  <motion.div
                    key={`stage-wave-${activeStageTheme.id}`}
                    initial={{ opacity: 1 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.18 } }}
                    className="pointer-events-none absolute inset-0"
                  >
                    <motion.span
                      initial={{ opacity: 0.5, scale: 0.962 }}
                      animate={{ opacity: 0, scale: 1.016 }}
                      transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-[7px] rounded-[18px]"
                      style={{ border: `1.5px solid ${activeStageTheme.accentHex}` }}
                    />
                    <motion.span
                      initial={{ opacity: 0.26, scale: 0.985 }}
                      animate={{ opacity: 0, scale: 1.05 }}
                      transition={{ duration: 0.6, ease: 'easeOut' }}
                      className="absolute inset-0 rounded-[22px]"
                      style={{
                        background: `radial-gradient(ellipse 64% 58% at 50% 46%, ${activeStageTheme.accentHex}38, transparent 72%)`,
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* r27c Superstar Entry: one-shot brand particle rise (bottom → top) */}
              <AnimatePresence initial={false}>
                {activeStageTheme && !isZeroMotion && (
                  <motion.div
                    key={`stage-particles-${activeStageTheme.id}`}
                    exit={{ opacity: 0, transition: { duration: 0.15 } }}
                    className="absolute inset-0"
                  >
                    <PlatformEntryParticles theme={activeStageTheme} />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* r28: liquid glass sheen — slow diagonal highlight sweep across the
                  darker stage glass (transform-only, motion-off aware) */}
              <div aria-hidden="true" className="nexus-media-stage-sheen" />
            </div>

            {/* Row 1: 5-Platform Selector Capsule (+ More) & Brand-Harmonized Stream Engine Ready Pill */}
            <div className="relative z-20 min-h-[38px] flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative inline-flex items-center">
                <SegmentedGlassBar<SupportedPlatformLogoId>
                  layoutId="media-platform-strip"
                  size="sm"
                  fusion
                  ariaLabel="Supported stream platforms"
                  value={activeStagePlatform}
                  onChange={selectPlatform}
                  style={{
                    backgroundColor: 'var(--media-stage-strip-bg)',
                    border: '1px solid var(--media-stage-strip-border)',
                    borderRadius: '999px',
                    backdropFilter: 'blur(18px) saturate(160%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(160%)',
                  }}
                  options={PLATFORM_ORDER.map((pk) => ({
                    id: pk,
                    label: PLATFORM_STAGE_THEMES[pk].shortName,
                    icon: (
                      <SuppliedPlatformLogo
                        platform={pk}
                        size={16}
                        variant="inline"
                      />
                    ),
                    testId: `platform-chip-${pk}`,
                    accent: PLATFORM_STAGE_THEMES[pk].accentHex,
                  }))}
                  trailing={
                    <button
                      type="button"
                      data-testid="platform-chip-more"
                      onClick={() => setMoreSourcesOpen((prev) => !prev)}
                      className={`h-[30px] inline-flex items-center gap-1 px-3 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                        moreSourcesOpen
                          ? 'text-[var(--text-primary)] bg-[var(--mat-interactive-active-bg)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>More</span>
                    </button>
                  }
                />
                {/* Organized + More Supported Sources Popover */}
                <AnimatePresence>
                  {moreSourcesOpen && (
                    <motion.div
                      data-material-role="floating"
                      initial={isZeroMotion ? false : { opacity: 0, y: 6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={isZeroMotion ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: isZeroMotion ? 0 : 0.18 }}
                      className="absolute left-0 top-[44px] z-30 w-72 p-3 rounded-2xl nexus-floating-surface space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          Extended Universal Streams
                        </span>
                        <button
                          type="button"
                          onClick={() => setMoreSourcesOpen(false)}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <XIcon className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <span className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          Secondary platforms — recognized by URL
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(Object.keys(SECONDARY_PLATFORMS) as SecondaryPlatformId[]).map((sid) => {
                            const sp = SECONDARY_PLATFORMS[sid];
                            return (
                              <button
                                key={sid}
                                type="button"
                                data-testid={`more-platform-${sid}`}
                                onClick={() => {
                                  setMoreSourcesOpen(false);
                                  urlInputRef.current?.focus();
                                  notify(
                                    `Paste a ${sp.label} link to recognize it — extraction support depends on the source.`,
                                    'info'
                                  );
                                }}
                                className="flex items-center gap-2 p-2 rounded-xl liquid-glass-subtle text-left transition-colors hover:text-[var(--text-primary)] text-[var(--text-secondary)]"
                              >
                                <span
                                  className="w-7 h-7 rounded-lg grid place-items-center text-[11px] font-extrabold shrink-0"
                                  style={{
                                    color: sp.accent,
                                    background: `color-mix(in srgb, ${sp.accent} 14%, transparent)`,
                                    border: `1px solid color-mix(in srgb, ${sp.accent} 38%, transparent)`,
                                  }}
                                >
                                  {sp.monogram}
                                </span>
                                <span className="min-w-0">
                                  <span className="block text-[12px] font-semibold text-[var(--text-primary)] truncate">
                                    {sp.label}
                                  </span>
                                  <span className="block text-[10px] truncate">rotating domain</span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {EXTRA_STREAM_SOURCES.map((srcName) => (
                          <button
                            key={srcName}
                            type="button"
                            onClick={() => {
                              setSelectedPlatformHint(null);
                              setMoreSourcesOpen(false);
                              urlInputRef.current?.focus();
                            }}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-medium liquid-glass-subtle hover:text-[var(--text-primary)] text-[var(--text-secondary)] transition-colors"
                          >
                            {srcName}
                          </button>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {engineStatus && (
                <div className="inline-flex items-center gap-2 text-[11.5px]">
                  {engineStatus.ytdlp_available ? (
                    <span
                      data-testid="media-engine-ready-pill"
                      style={{
                        ...(activeStageTheme
                          ? {
                              backgroundColor: activeStageTheme.engineBadgeBg,
                              borderColor: activeStageTheme.engineBadgeBorder,
                              color: activeStageTheme.engineBadgeText,
                            }
                          : {}),
                        transition:
                          'background-color 460ms cubic-bezier(0.22, 1, 0.36, 1), border-color 460ms cubic-bezier(0.22, 1, 0.36, 1), color 460ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                      className={`h-[30px] inline-flex items-center gap-2 px-3.5 rounded-full font-semibold border ${
                        activeStageTheme ? '' : 'tone-success-badge'
                      }`}
                    >
                      <motion.span
                        initial={false}
                        animate={{
                          backgroundColor: activeStageTheme
                            ? activeStageTheme.engineDotHex
                            : '#10B981',
                          boxShadow: activeStageTheme
                            ? `0 0 8px ${activeStageTheme.engineDotHex}`
                            : '0 0 8px rgba(16, 185, 129, 0.7)',
                        }}
                        transition={{ duration: isZeroMotion ? 0 : 0.46, ease: STAGE_EASE }}
                        className="w-2 h-2 rounded-full shrink-0"
                      />
                      <span>Stream Engine Ready</span>
                    </span>
                  ) : (
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      onClick={handleInstallEngine}
                      disabled={installingEngine}
                    >
                      {installingEngine ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {installingEngine ? 'Activating Engine…' : 'Activate HD Stream Engine'}
                    </GlassButton>
                  )}
                </div>
              )}
            </div>

            {/* Row 2: Precision 82x82 Hero Squircle + Title + Capability Pills (Fixed 192px = 0.00px Shift, Overlapping Cross-Fade) */}
            <div
              data-testid="media-hero-showcase"
              className="relative z-10 h-[192px] text-center"
            >
              <AnimatePresence initial={false}>
                {activeStageTheme && activeStagePlatform ? (
                  <PlatformHeroStage
                    key={`hero-${activeStagePlatform}`}
                    platform={activeStagePlatform}
                    theme={activeStageTheme}
                    zeroMotion={isZeroMotion}
                    travelDirection={heroTravelDirection}
                  />
                ) : (
                  <NeutralHeroStage
                    key={hasSlashAfterHost ? 'hero-web-stream' : 'hero-universal'}
                    hasNonPlatformUrl={hasSlashAfterHost}
                    zeroMotion={isZeroMotion}
                  />
                )}
              </AnimatePresence>
            </div>

            {/* Row 3: Smooth Cross-Fading Gradient URL Input + Inspect Media CTA (Calculated 52px Height = 0.00px Shift) */}
            <form
              onSubmit={handleInspect}
              className="relative z-10 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
            >
              <div className="relative flex-1">
                {/* Fixed 28x28 Icon Slot — Smooth Cross-Fade & Spring, Zero Layout Shift */}
                <div
                  data-testid="media-url-logo-slot"
                  className="z-10 w-7 h-7 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                >
                  <AnimatePresence initial={false}>
                    <UrlLeadingIcon
                      key={
                        activeStagePlatform
                          ? `in-logo-${activeStagePlatform}-${detectedPlatform ? 'det' : 'hint'}`
                          : 'in-logo-neutral'
                      }
                      platform={activeStagePlatform}
                      isDetected={Boolean(detectedPlatform)}
                      zeroMotion={isZeroMotion}
                    />
                  </AnimatePresence>
                </div>

                <input
                  ref={urlInputRef}
                  data-testid="media-url-input"
                  type="text"
                  value={url}
                  onPaste={handleUrlPaste}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={
                    activeStageTheme
                      ? activeStageTheme.placeholder
                      : 'Paste any link — YouTube, TikTok, Instagram, Facebook, X, MP4, MP3...'
                  }
                  aria-label="Media URL"
                  style={{
                    backgroundColor: 'var(--media-stage-input-bg)',
                    border: '1px solid var(--media-stage-subbtn-border)',
                    boxShadow: activeStageTheme
                      ? activeStageTheme.inputGlowShadow
                      : undefined,
                    transition: 'box-shadow 480ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                  className={`w-full h-[52px] rounded-2xl pl-12 ${
                    url.length > 0 ? 'pr-[244px]' : 'pr-[170px]'
                  } text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none`}
                />

                {/* Smoothly Cross-Fading 1px Gradient Input Rim */}
                <AnimatePresence initial={false}>
                  {activeStageTheme && (
                    <motion.span
                      key={`in-rim-${activeStageTheme.id}`}
                      aria-hidden="true"
                      initial={isZeroMotion ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={isZeroMotion ? undefined : { opacity: 0 }}
                      transition={{
                        duration: isZeroMotion ? 0 : 0.46,
                        ease: STAGE_EASE,
                      }}
                      className="pointer-events-none z-[5] absolute inset-0 rounded-2xl"
                      style={{
                        padding: '1px',
                        background: activeStageTheme.inputBorderGradient,
                        WebkitMask:
                          'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                        WebkitMaskComposite: 'xor',
                        maskComposite: 'exclude',
                      }}
                    />
                  )}
                </AnimatePresence>

                {/* Precision Right Micro-Buttons: Paste from Clipboard + Clear */}
                <div className="z-10 absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="media-paste-url-btn"
                    onClick={async () => {
                      try {
                        const clip = await navigator.clipboard.readText();
                        if (!clip.trim()) {
                          notify('Clipboard is empty — copy a media URL first.', 'info');
                          return;
                        }
                        setUrl(clip);
                        const trimmedClip = clip.trim();
                        if (/^https?:\/\//i.test(trimmedClip)) {
                          lastAutoInspectedRef.current = trimmedClip;
                          inspectForUrl(trimmedClip, true);
                        }
                      } catch {
                        urlInputRef.current?.focus();
                        notify('Press Ctrl+V inside the URL box to paste your link.', 'info');
                      }
                    }}
                    title="Paste URL from clipboard"
                    style={{
                      backgroundColor: 'var(--media-stage-subbtn-bg)',
                      borderColor: 'var(--media-stage-subbtn-border)',
                    }}
                    className="h-[31px] inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2.5 rounded-xl border font-medium transition-colors cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Paste from Clipboard</span>
                  </button>

                  <AnimatePresence initial={false}>
                    {url.length > 0 && (
                      <motion.button
                        key="clear-url-btn"
                        type="button"
                        data-testid="media-clear-url-btn"
                        initial={isZeroMotion ? false : { opacity: 0, scale: 0.88 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          isZeroMotion
                            ? undefined
                            : { opacity: 0, scale: 0.88, transition: { duration: 0.18 } }
                        }
                        transition={{ duration: isZeroMotion ? 0 : 0.24, ease: STAGE_EASE }}
                        onClick={() => {
                          setUrl('');
                          setSelectedPlatformHint(null);
                          setMeta(null);
                          setErrorMsg(null);
                          setLastCompletedFile(null);
                          lastAutoInspectedRef.current = '';
                          urlInputRef.current?.focus();
                        }}
                        title="Clear URL"
                        style={{
                          backgroundColor: 'var(--media-stage-subbtn-bg)',
                          borderColor: 'var(--media-stage-subbtn-border)',
                        }}
                        className="h-[31px] inline-flex items-center gap-1 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2.5 rounded-xl border font-medium transition-colors cursor-pointer"
                      >
                        <XIcon className="w-3.5 h-3.5" />
                        <span>Clear</span>
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Inspect Media CTA with Smooth Cross-Fading Brand Gradient Fill */}
              <button
                type="submit"
                onClick={(e) => fireButtonFx(e, 'inspect')}
                data-testid="media-inspect-btn"
                disabled={inspecting || !hasSlashAfterHost}
                style={{
                  background: 'var(--cta-gradient)',
                  color: activeStageTheme ? activeStageTheme.buttonTextHex : '#FFFFFF',
                  borderColor: activeStageTheme
                    ? activeStageTheme.buttonBorder
                    : 'rgba(255, 255, 255, 0.16)',
                  boxShadow: activeStageTheme
                    ? !inspecting && hasSlashAfterHost
                      ? activeStageTheme.buttonShadow
                      : undefined
                    : 'var(--cta-shadow)',
                  textShadow:
                    !activeStageTheme || activeStageTheme.buttonTextHex === '#FFFFFF'
                      ? '0 1px 2px rgba(0, 0, 0, 0.25)'
                      : undefined,
                  transition:
                    'box-shadow 480ms cubic-bezier(0.22, 1, 0.36, 1), border-color 460ms cubic-bezier(0.22, 1, 0.36, 1), color 360ms ease, opacity 240ms ease',
                }}
                className="relative overflow-hidden h-[52px] sm:w-[178px] px-5 rounded-2xl font-bold text-[14px] inline-flex items-center justify-center gap-2 shrink-0 border hover:brightness-105 active:scale-[0.985] disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer"
              >
                <AnimatePresence initial={false}>
                  {activeStageTheme && (
                    <motion.span
                      key={`cta-fill-${activeStageTheme.id}`}
                      aria-hidden="true"
                      initial={isZeroMotion ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={isZeroMotion ? undefined : { opacity: 0 }}
                      transition={{
                        duration: isZeroMotion ? 0 : 0.46,
                        ease: STAGE_EASE,
                      }}
                      className="pointer-events-none absolute inset-0 rounded-[15px]"
                      style={{ background: activeStageTheme.buttonGradient }}
                    />
                  )}
                </AnimatePresence>

                <span className="relative z-10 inline-flex items-center justify-center gap-2">
                  {inspecting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <motion.span
                      key={`spark-${activeStagePlatform ?? 'idle'}`}
                      initial={isZeroMotion ? false : { scale: 0.82, rotate: -14 }}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={
                        isZeroMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 260, damping: 18 }
                      }
                      className="inline-flex"
                    >
                      <Sparkles className="w-4 h-4" />
                    </motion.span>
                  )}
                  <span>{inspecting ? 'Inspecting…' : 'Inspect Media'}</span>
                </span>
              </button>
            </form>

            {/* Row 4: Footer Provenance & Live Auto-Matched Recognition Status */}
            <AnimatePresence initial={false}>
              {detectedSecondary && !detectedPlatform && (
                <motion.div
                  key={`secondary-${detectedSecondary}`}
                  data-testid="media-secondary-card"
                  initial={isZeroMotion ? false : { opacity: 0, y: 8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={
                    isZeroMotion
                      ? undefined
                      : { opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.2 } }
                  }
                  transition={
                    isZeroMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 }
                  }
                  className="flex items-center gap-3 p-3 rounded-2xl liquid-glass-subtle border border-[var(--glass-border)]"
                  style={{ ['--sec-accent' as string]: SECONDARY_PLATFORMS[detectedSecondary].accent }}
                >
                  <span
                    className="w-11 h-11 rounded-xl grid place-items-center text-[15px] font-extrabold tracking-tight"
                    style={{
                      color: SECONDARY_PLATFORMS[detectedSecondary].accent,
                      background: `color-mix(in srgb, ${SECONDARY_PLATFORMS[detectedSecondary].accent} 14%, transparent)`,
                      border: `1px solid color-mix(in srgb, ${SECONDARY_PLATFORMS[detectedSecondary].accent} 38%, transparent)`,
                    }}
                  >
                    {SECONDARY_PLATFORMS[detectedSecondary].monogram}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[var(--text-primary)]">
                        {SECONDARY_PLATFORMS[detectedSecondary].label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold glass-track text-[var(--text-secondary)]">
                        secondary source
                      </span>
                    </span>
                    <span className="block text-[11.5px] leading-snug text-[var(--text-secondary)] mt-0.5">
                      {isDirectSignedMediaUrl(url.trim())
                        ? 'Direct signed download link detected (filename embeds the source). Inspect loads it straight from the CDN — signed links can expire.'
                        : SECONDARY_PLATFORMS[detectedSecondary].note}
                    </span>
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="relative z-10 min-h-[20px] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
              <motion.span
                key={`status-${detectedPlatform ?? 'idle'}`}
                data-testid="media-recognition-status"
                initial={isZeroMotion ? false : { opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: isZeroMotion ? 0 : 0.34, ease: STAGE_EASE }}
              >
                {detectedPlatform
                  ? `${PLATFORM_STAGE_THEMES[detectedPlatform].title} URL detected — click Inspect Media to load available video & audio streams.`
                  : detectedSecondary
                    ? `${SECONDARY_PLATFORMS[detectedSecondary].label} recognized as a secondary source — Inspect attempts real extraction; availability depends on the source.`
                    : 'Zero-login public stream inspection for YouTube, TikTok, Instagram, Facebook & X — no accounts or cookies required.'}
              </motion.span>
              <AnimatePresence initial={false}>
                {detectedPlatform && (
                  <motion.span
                    key={`matched-${detectedPlatform}`}
                    initial={isZeroMotion ? false : { opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={
                      isZeroMotion
                        ? undefined
                        : { opacity: 0, x: 6, transition: { duration: 0.2 } }
                    }
                    transition={{
                      duration: isZeroMotion ? 0 : 0.38,
                      delay: isZeroMotion ? 0 : 0.06,
                      ease: STAGE_EASE,
                    }}
                    className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[var(--text-primary)]"
                  >
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: PLATFORM_STAGE_THEMES[detectedPlatform].checkColor }}
                    />
                    <span>Auto-matched {PLATFORM_STAGE_THEMES[detectedPlatform].autoMatchedLabel}</span>
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </motion.div>

          {/* Error / Restriction Notice */}
          <AnimatePresence>
            {errorMsg && (
              <motion.div
                initial={isZeroMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={isZeroMotion ? undefined : { opacity: 0 }}
                transition={{ duration: isZeroMotion ? 0 : 0.16 }}
              >
                <GlassCard className="border-[var(--status-danger-border)]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <AlertTriangle className="w-5 h-5 text-[var(--status-danger-text)] shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <div className="text-sm font-semibold text-[var(--status-danger-text)]">
                          Stream Inspection Notice
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed break-words">
                          {errorMsg}
                        </p>
                      </div>
                    </div>
                    {url.trim() && (
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        onClick={() => inspectForUrl(url, false)}
                        disabled={inspecting}
                      >
                        Retry
                      </GlassButton>
                    )}
                  </div>
                </GlassCard>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Completed Direct Download Banner */}
          <AnimatePresence>
            {lastCompletedFile && lastCompletedFile.output_path && (
              <motion.div
                initial={isZeroMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={isZeroMotion ? undefined : { opacity: 0 }}
                transition={{ duration: isZeroMotion ? 0 : 0.16 }}
              >
                <GlassCard className="border-emerald-500/35">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl tone-success-badge flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">
                          Ready: {lastCompletedFile.title}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] truncate">
                          {lastCompletedFile.platform} • {lastCompletedFile.quality}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          const ok = await revealOutputFile(lastCompletedFile.output_path!);
                          if (!ok) notify('Could not open the containing folder.', 'error');
                        }}
                      >
                        <FolderOpen className="w-3.5 h-3.5" /> View in Folder
                      </GlassButton>
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={async () => {
                          const ok = await saveOutputFile(
                            lastCompletedFile.output_path!,
                            lastCompletedFile.output_path!.split(/[\\/]/).pop()
                          );
                          if (!ok) notify('File unavailable on disk — it may have been moved or deleted.', 'error');
                        }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Save / Open File
                      </GlassButton>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Inspected Media Preview + Quality / Audio Selector */}
          {meta && (
            <motion.div
              key={meta.source_url}
              initial={isZeroMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: isZeroMotion ? 0 : 0.2, ease: 'easeOut' }}
            >
                <GlassCard className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left Preview Column */}
                    <div className="lg:col-span-5 space-y-3.5">
                      <div className="relative aspect-video rounded-2xl overflow-hidden liquid-glass-subtle flex items-center justify-center">
                        {meta.thumbnail_url ? (
                          <img
                            src={meta.thumbnail_url}
                            alt={meta.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center gap-2 py-8">
                            {metaPlatformLogo ? (
                              <SuppliedPlatformLogo platform={metaPlatformLogo} size={40} />
                            ) : (
                              <Globe className="w-8 h-8 text-[var(--text-muted)]" />
                            )}
                            <span className="text-xs text-[var(--text-muted)]">
                              {meta.platform} Stream
                            </span>
                          </div>
                        )}

                        {/* Discreet Platform Badge Overlay */}
                        <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl nexus-dark-pill text-white text-[11px] font-semibold backdrop-blur-md">
                          {metaPlatformLogo ? (
                            <SuppliedPlatformLogo platform={metaPlatformLogo} size={16} />
                          ) : (
                            <Globe className="w-3.5 h-3.5" />
                          )}
                          <span>{meta.platform}</span>
                        </div>

                        {formatDuration(meta.duration_secs) && (
                          <div className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg nexus-dark-pill text-white text-[11px] font-semibold tabular-nums backdrop-blur-md">
                            <Clock className="w-3 h-3" />
                            {formatDuration(meta.duration_secs)}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            label={meta.ytdlp_available ? 'Formats detected' : 'Metadata Mode'}
                            tone={meta.ytdlp_available ? 'success' : 'accent'}
                          />
                          {videoFormats.length > 0 && (
                            <StatusBadge
                              label={`${videoFormats.length} Formats`}
                              tone="neutral"
                            />
                          )}
                        </div>
                        <h3 className="text-base font-bold leading-snug">{meta.title}</h3>
                        {meta.author && (
                          <p className="text-xs text-[var(--text-muted)]">
                            Creator:{' '}
                            <span className="font-medium text-[var(--text-secondary)]">
                              {meta.author}
                            </span>
                          </p>
                        )}
                      </div>

                      {meta.restriction_notice && (
                        <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/30 text-xs tone-warning-text flex items-start gap-2.5">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <div className="space-y-2">
                            <span>{meta.restriction_notice}</span>
                            {!meta.ytdlp_available && (
                              <div>
                                <GlassButton
                                  size="sm"
                                  variant="secondary"
                                  onClick={handleInstallEngine}
                                  disabled={installingEngine}
                                >
                                  <RefreshCw
                                    className={`w-3.5 h-3.5 ${
                                      installingEngine ? 'animate-spin' : ''
                                    }`}
                                  />
                                  {installingEngine
                                    ? 'Installing yt-dlp…'
                                    : 'Install Official yt-dlp Engine'}
                                </GlassButton>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right Quality & Audio Selector — provider theme scope */}
                    <div
                      className="lg:col-span-7 flex flex-col justify-between space-y-4"
                      style={providerThemeStyleVars(providerTheme) as React.CSSProperties}
                    >
                      <div className="space-y-4">
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                            Download Mode
                          </label>
                          <SegmentedGlassBar<'video' | 'audio' | 'image'>
                            layoutId="media-output-mode-seg"
                            fullWidth
                            ariaLabel="Download mode"
                            value={outputMode}
                            onChange={(next) => setOutputMode(next)}
                            options={[
                              {
                                id: 'video',
                                label: 'Video + Audio',
                                icon: <Film className="w-3.5 h-3.5" />,
                                testId: 'media-mode-video',
                                disabled: videoFormats.length === 0,
                                accent: providerTheme.accent,
                              },
                              {
                                id: 'audio',
                                label: 'Audio Only',
                                icon: <Music className="w-3.5 h-3.5" />,
                                testId: 'media-mode-audio',
                                disabled:
                                  videoFormats.length === 0 && audioFormats.length === 0,
                                accent: providerTheme.accent,
                              },
                              {
                                id: 'image',
                                label: 'Cover Image',
                                icon: <ImageIcon className="w-3.5 h-3.5" />,
                                testId: 'media-mode-image',
                                disabled: imageFormats.length === 0,
                                accent: providerTheme.accent,
                              },
                            ]}
                          />
                        </div>

                        <AnimatedTabViewport activeKey={outputMode}>
                        {outputMode === 'video' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                Video Quality
                              </label>
                              <span className="text-[11px] text-[var(--text-muted)]">
                                MP4 (H.264 / AAC)
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                              {videoFormats.map((vf) => {
                                const active =
                                  (selectedVideoId || videoFormats[0]?.id) === vf.id;
                                return (
                                  <button
                                    key={vf.id}
                                    type="button"
                                    data-testid={`media-quality-${vf.id}`}
                                    onClick={() => setSelectedVideoId(vf.id)}
                                    className={`text-left p-3 rounded-xl transition-all flex items-center justify-between gap-2 ${
                                      active
                                        ? 'liquid-active-pill font-semibold'
                                        : 'liquid-glass-subtle glass-hover'
                                    }`}
                                    style={
                                      active
                                        ? {
                                            border: `1px solid ${providerTheme.accent}`,
                                            background: providerTheme.accentSoft,
                                          }
                                        : undefined
                                    }
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold truncate">
                                        {vf.quality}
                                      </div>
                                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                        {vf.container.toUpperCase()}
                                        {vf.filesize_bytes
                                          ? ` • ~${formatBytes(vf.filesize_bytes)}`
                                          : ' • Auto Mux'}
                                      </div>
                                    </div>
                                    <div
                                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                                        active
                                          ? 'border-transparent'
                                          : 'border-[var(--glass-border)]'
                                      }`}
                                      style={
                                        active
                                          ? {
                                              backgroundColor: providerTheme.accent,
                                              color: providerTheme.ctaText,
                                            }
                                          : undefined
                                      }
                                    >
                                      {active && <Check className="w-3 h-3" />}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {outputMode === 'audio' && (
                          <div className="space-y-2">
                            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                              Audio Format
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              {[
                                {
                                  fmt: 'mp3' as const,
                                  title: 'MP3',
                                  sub: '320 kbps Universal',
                                },
                                {
                                  fmt: 'm4a' as const,
                                  title: 'M4A',
                                  sub: 'Original AAC Stream',
                                },
                                {
                                  fmt: 'wav' as const,
                                  title: 'WAV',
                                  sub: 'Uncompressed PCM',
                                },
                              ].map((af) => {
                                const active = selectedAudioFormat === af.fmt;
                                return (
                                  <button
                                    key={af.fmt}
                                    type="button"
                                    data-testid={`media-audio-${af.fmt}`}
                                    onClick={() => setSelectedAudioFormat(af.fmt)}
                                    className={`text-left p-3.5 rounded-xl transition-all flex flex-col justify-between gap-1.5 ${
                                      active
                                        ? 'liquid-active-pill'
                                        : 'liquid-glass-subtle glass-hover'
                                    }`}
                                  >
                                    <span className="text-sm font-bold">{af.title}</span>
                                    <span className="text-[11px] text-[var(--text-muted)]">
                                      {af.sub}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {outputMode === 'image' && (
                          <div className="space-y-2">
                            <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                              Cover Artwork
                            </label>
                            <div className="grid grid-cols-1 gap-2">
                              {imageFormats.map((imgf) => {
                                const active =
                                  (selectedImageId || imageFormats[0]?.id) === imgf.id;
                                return (
                                  <button
                                    key={imgf.id}
                                    type="button"
                                    onClick={() => setSelectedImageId(imgf.id)}
                                    className={`text-left p-3.5 rounded-xl flex items-center justify-between ${
                                      active
                                        ? 'liquid-active-pill'
                                        : 'liquid-glass-subtle glass-hover'
                                    }`}
                                  >
                                    <div>
                                      <div className="text-xs font-bold">{imgf.label}</div>
                                      <div className="text-[11px] text-[var(--text-muted)]">
                                        Original Artwork ({imgf.container.toUpperCase()})
                                      </div>
                                    </div>
                                    <Check className="w-4 h-4 text-[var(--status-success-text)]" />
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        </AnimatedTabViewport>

                        {/* Playlist & Collection Picker */}
                        {(meta.is_playlist || meta.collection_items.length > 1) && (
                          <div
                            data-testid="playlist-picker-panel"
                            className="space-y-3 pt-2 border-t border-[var(--glass-border)]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                                  <ListVideo className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                                  {meta.is_playlist ? 'Playlist Videos' : 'Collection Items'}
                                </span>
                                <span
                                  data-testid="playlist-selection-count"
                                  className="px-2 py-0.5 rounded-full text-[11px] font-semibold accent-pill tabular-nums"
                                >
                                  {selectedCollection.length} of {meta.collection_items.length}{' '}
                                  selected
                                </span>
                                {selectedPlaylistDurationSecs > 0 && (
                                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                    • {formatDuration(selectedPlaylistDurationSecs)} total
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {meta.collection_items.length >= 4 && (
                                  <input
                                    type="text"
                                    value={playlistFilter}
                                    onChange={(e) => setPlaylistFilter(e.target.value)}
                                    placeholder="Filter playlist..."
                                    className="liquid-input px-2.5 py-1 rounded-lg text-xs w-36"
                                  />
                                )}
                                <button
                                  type="button"
                                  data-testid="playlist-select-all-btn"
                                  onClick={() =>
                                    setSelectedCollection(
                                      meta.collection_items.map((c) => c.index)
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold liquid-glass-subtle glass-hover text-[var(--nexus-accent-ink)]"
                                >
                                  Select All
                                </button>
                                <button
                                  type="button"
                                  data-testid="playlist-deselect-all-btn"
                                  onClick={() => setSelectedCollection([])}
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium liquid-glass-subtle glass-hover text-[var(--text-secondary)]"
                                >
                                  Deselect All
                                </button>
                                <SegmentedGlassBar<'list' | 'grid'>
                                  layoutId="media-playlist-view-seg"
                                  size="xs"
                                  ariaLabel="Playlist view mode"
                                  value={playlistView}
                                  onChange={(next) => setPlaylistView(next)}
                                  options={[
                                    {
                                      id: 'list',
                                      label: '',
                                      icon: <List className="w-3.5 h-3.5" />,
                                      title: 'List view',
                                      testId: 'media-playlist-view-list',
                                    },
                                    {
                                      id: 'grid',
                                      label: '',
                                      icon: <Grid className="w-3.5 h-3.5" />,
                                      title: 'Grid view',
                                      testId: 'media-playlist-view-grid',
                                    },
                                  ]}
                                />
                              </div>
                            </div>

                            <div
                              className={
                                playlistView === 'grid'
                                  ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1'
                                  : 'space-y-2 max-h-72 overflow-y-auto pr-1'
                              }
                            >
                              {filteredCollectionItems.map((item) => {
                                const checked = selectedCollection.includes(item.index);
                                const dur = formatDuration(item.duration_secs);
                                return (
                                  <div
                                    key={item.index}
                                    data-testid={`playlist-item-${item.index}`}
                                    onClick={() => toggleCollectionItem(item.index)}
                                    className={`rounded-xl border p-2 flex ${
                                      playlistView === 'grid'
                                        ? 'flex-col gap-2'
                                        : 'items-center gap-3'
                                    } cursor-pointer transition select-none ${
                                      checked
                                        ? 'border-[rgba(var(--nexus-accent-rgb),0.55)] bg-[rgba(var(--nexus-accent-rgb),0.08)]'
                                        : 'border-[var(--solid-card-border)] solid-surface-subtle opacity-80 hover:opacity-100'
                                    }`}
                                  >
                                    <div
                                      className={`relative rounded-lg overflow-hidden bg-[var(--surface-code)] border border-[var(--solid-card-border)] shrink-0 flex items-center justify-center ${
                                        playlistView === 'grid' ? 'w-full h-28' : 'w-24 h-14'
                                      }`}
                                    >
                                      {item.thumbnail_url ? (
                                        <img
                                          src={item.thumbnail_url}
                                          alt={item.title}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <Video className="w-4 h-4 text-sky-400/75 nexus-dark-pill border-0 bg-transparent" />
                                      )}
                                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded nexus-dark-pill text-[9px] font-bold text-white">
                                        #{item.index + 1}
                                      </span>
                                      {dur && (
                                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded nexus-dark-pill text-[9px] font-mono font-semibold">
                                          {dur}
                                        </span>
                                      )}
                                    </div>

                                    <div className="flex-1 min-w-0 flex items-center justify-between gap-2.5 w-full">
                                      <div className="min-w-0">
                                        <p className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2">
                                          {item.title}
                                        </p>
                                        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-[var(--text-muted)]">
                                          {item.author && (
                                            <span className="truncate">{item.author}</span>
                                          )}
                                          <span className="uppercase">{item.media_type}</span>
                                        </div>
                                      </div>
                                      <div className="shrink-0">
                                        {checked ? (
                                          <CheckSquare className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                                        ) : (
                                          <Square className="w-4 h-4 text-[var(--text-muted)]" />
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Primary Action Footer */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--glass-border)]">
                        <GlassButton
                          size="sm"
                          variant="tinted"
                          onClick={() => onNavigate('downloads')}
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Open Queue
                        </GlassButton>

                        <button
                          type="button"
                          data-testid="media-download-btn"
                          disabled={
                            downloading ||
                            (meta.formats.length === 0 && meta.collection_items.length === 0) ||
                            ((meta.is_playlist || meta.collection_items.length > 1) &&
                              outputMode !== 'image' &&
                              selectedCollection.length === 0)
                          }
                          onClick={(e) => {
                            fireButtonFx(
                              e,
                              outputMode === 'audio' ? 'extract' : outputMode === 'image' ? 'image' : 'download'
                            );
                            handleStartDownload();
                          }}
                          className="md-provider-cta h-10 px-5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-45 disabled:pointer-events-none"
                          style={{
                            background: providerTheme.gradient ?? providerTheme.accent,
                            color: providerTheme.ctaText,
                          }}
                        >
                          {downloading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : outputMode === 'audio' ? (
                            <Music className="w-4 h-4" />
                          ) : (
                            <Download className="w-4 h-4" />
                          )}
                          <span>{primaryDownloadLabel}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
          )}

          {/* Active / Recent Queue */}
          {history.length > 0 && (
            <GlassCard className="space-y-3" testId="media-live-queue" padding="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {hasActiveQueueJobs ? (
                    <Loader2 className="w-4 h-4 text-[var(--nexus-accent-ink)] animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  )}
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {hasActiveQueueJobs ? 'Active Download Queue' : 'Recent Downloads'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('history')}
                  className="text-xs text-[var(--nexus-accent-ink)] hover:underline"
                >
                  View All ({history.length})
                </button>
              </div>

              <div className="space-y-2">
                {history.slice(0, 6).map((h) => {
                  const s = (h.status || '').toLowerCase();
                  const pct =
                    s === 'completed'
                      ? 100
                      : Math.max(0, Math.min(100, h.progress_pct ?? 0));
                  const isRunning = s === 'queued' || s === 'downloading';
                  // r36: honest indeterminate state — before the backend has
                  // measured ANY bytes there is no percentage to show. A static
                  // fake floor (3%) was the "stuck bar" the engine replaced.
                  const hasMeasuredProgress =
                    pct > 0 ||
                    (typeof h.downloaded_bytes === 'number' && h.downloaded_bytes > 0);
                  const pLogo = detectMediaPlatform(h.source_url);

                  return (
                    <div
                      key={h.id}
                      data-testid={`media-queue-item-${h.id}`}
                      className="rounded-xl border border-[var(--solid-card-border)] solid-surface-subtle p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {pLogo ? (
                            <SuppliedPlatformLogo platform={pLogo} size={22} />
                          ) : (
                            <Globe className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs sm:text-sm font-semibold truncate">
                                {h.title}
                              </span>
                              <StatusBadge
                                label={
                                  s === 'completed'
                                    ? 'Completed'
                                    : s === 'downloading'
                                      ? 'Downloading'
                                      : s === 'queued'
                                        ? 'Queued'
                                        : s === 'failed'
                                          ? 'Failed'
                                          : h.status
                                }
                                pulse={s === 'downloading'}
                                tone={
                                  s === 'completed'
                                    ? 'success'
                                    : s === 'failed'
                                      ? 'danger'
                                      : s === 'queued'
                                        ? 'warning'
                                        : 'accent'
                                }
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] mt-0.5">
                              <span>{h.quality}</span>
                              {isRunning && h.phase && PHASE_LABELS[h.phase] && (
                                <span className="text-[var(--nexus-accent-ink)] font-medium">
                                  • {PHASE_LABELS[h.phase]}
                                  {h.detail ? ` · ${h.detail}` : ''}
                                </span>
                              )}
                              {isRunning &&
                                typeof h.downloaded_bytes === 'number' &&
                                h.downloaded_bytes > 0 && (
                                  <span className="font-mono">
                                    • {fmtBytes(h.downloaded_bytes)}
                                    {typeof h.total_bytes === 'number' && h.total_bytes > 0
                                      ? ` / ${fmtBytes(h.total_bytes)}`
                                      : ''}
                                  </span>
                                )}
                              {h.speed_text && (
                                <span className="text-[var(--nexus-accent-ink)] font-mono">
                                  • {h.speed_text}
                                </span>
                              )}
                              {h.eta_text && <span>• ETA {h.eta_text}</span>}
                              {h.error_msg && (
                                <span className="text-rose-400">• {h.error_msg}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isRunning && (
                            <span className="text-xs font-mono font-semibold text-[var(--nexus-accent-ink)] tabular-nums">
                              {hasMeasuredProgress
                                ? `${pct.toFixed(0)}%`
                                : s === 'downloading'
                                  ? 'Starting…'
                                  : 'Queued…'}
                            </span>
                          )}
                          {s === 'completed' && h.output_path && (
                            <>
                              <GlassButton
                                size="sm"
                                variant="ghost"
                                onClick={async () => {
                                  const ok = await revealOutputFile(h.output_path!);
                                  if (!ok) notify('Could not open the containing folder.', 'error');
                                }}
                              >
                                <FolderOpen className="w-3.5 h-3.5" /> View in Folder
                              </GlassButton>
                              <GlassButton
                                size="sm"
                                variant="secondary"
                                onClick={async () => {
                                  const ok = await saveOutputFile(
                                    h.output_path!,
                                    h.output_path!.split(/[\\/]/).pop()
                                  );
                                  if (!ok) notify('File unavailable on disk — it may have been moved or deleted.', 'error');
                                }}
                              >
                                <ExternalLink className="w-3.5 h-3.5" /> Save
                              </GlassButton>
                            </>
                          )}
                        </div>
                      </div>

                      {(isRunning || s === 'completed') && (
                        <div className="h-1.5 w-full rounded-full glass-track overflow-hidden">
                          {isRunning && !hasMeasuredProgress ? (
                            // Indeterminate: pulsing short bar — honest "no data
                            // yet", never a fabricated percentage ramp.
                            <div
                              className="h-full w-1/4 rounded-full animate-pulse"
                              style={{ backgroundColor: 'var(--nexus-accent)' }}
                            />
                          ) : (
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${pct}%`,
                                backgroundColor:
                                  s === 'completed' ? '#10b981' : 'var(--nexus-accent)',
                              }}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </GlassCard>
          )}
        </>
      )}

      {tab === 'batch' && (
        <GlassCard className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold">Batch Multi-URL Submission</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Paste one HTTP/HTTPS media link per line across YouTube, TikTok, Instagram, Facebook,
              X, or direct web files.
            </p>
          </div>
          <textarea
            rows={6}
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
            placeholder={'https://youtu.be/...\nhttps://www.tiktok.com/...\nhttps://x.com/...'}
            className="liquid-input w-full rounded-xl p-3 text-xs font-mono"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={batchAudioOnly}
                onChange={(e) => setBatchAudioOnly(e.target.checked)}
                className="rounded accent-[var(--nexus-accent)]"
              />
              <span>Extract Audio Only (MP3) for all batch items</span>
            </label>
            <GlassButton
              variant="primary"
              disabled={batchRunning}
              onClick={handleBatchDownload}
            >
              <Layers className="w-4 h-4" />
              {batchRunning ? 'Submitting Batch…' : 'Queue Batch Downloads'}
            </GlassButton>
          </div>
        </GlassCard>
      )}

      {tab === 'history' && (
        <GlassCard>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold">Media Inspection &amp; Download History</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Persisted locally in SQLite with direct file access
              </p>
            </div>
            {history.length > 0 && (
              <GlassButton size="sm" variant="ghost" onClick={clearHistory}>
                <Trash2 className="w-3.5 h-3.5" /> Clear History
              </GlassButton>
            )}
          </div>
          {history.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No media downloads recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--glass-border)]">
              {history.map((h) => {
                const pLogo = detectMediaPlatform(h.source_url);
                return (
                  <div
                    key={h.id}
                    className="py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {pLogo ? (
                        <SuppliedPlatformLogo platform={pLogo} size={24} />
                      ) : (
                        <Globe className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">{h.title}</div>
                        <div className="text-[var(--text-muted)] truncate">
                          {h.platform} • {h.quality}
                          {h.audio_only ? ' • Audio' : ''} • {h.source_url}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {h.status === 'completed' && h.output_path && (
                        <>
                          <GlassButton
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              const ok = await revealOutputFile(h.output_path!);
                              if (!ok) notify('Could not open the containing folder.', 'error');
                            }}
                          >
                            <FolderOpen className="w-3.5 h-3.5" /> View in Folder
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const ok = await saveOutputFile(
                                h.output_path!,
                                h.output_path!.split(/[\\/]/).pop()
                              );
                              if (!ok) notify('File unavailable on disk — it may have been moved or deleted.', 'error');
                            }}
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Save
                          </GlassButton>
                        </>
                      )}
                      <StatusBadge
                        label={h.status}
                        tone={
                          h.status === 'completed'
                            ? 'success'
                            : h.status === 'failed'
                              ? 'danger'
                              : 'accent'
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      )}
      </AnimatedTabViewport>
    </div>
  );
};
