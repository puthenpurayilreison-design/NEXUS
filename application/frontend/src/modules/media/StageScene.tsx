import React, { useMemo } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { Globe, Link2 } from 'lucide-react';
import { SUPPLIED_PLATFORM_LOGOS, type SupportedPlatformLogoId } from '../../utils/platformDetect';
import { PLATFORM_ORDER, type PlatformStageTheme } from './stageThemes';

/* The signature scenes of the link stage (r27, r28), moved here unchanged in
   their choreography. r43 adds the state in which a link is being read. */

const HERO_EMBLEM_SIZES: Record<SupportedPlatformLogoId, number> = {
  youtube: 48,
  tiktok: 54,
  instagram: 50,
  facebook: 48,
  x: 52,
};

/** Turns around the tile for as long as the site takes to answer. */
const ReadingRing: React.FC<{ color: string }> = ({ color }) => (
  <svg className="md-reading" viewBox="0 0 100 100" aria-hidden="true">
    <rect x="3" y="3" width="94" height="94" rx="26" pathLength={100} stroke={color} />
  </svg>
);

/**
 * Renders one of the five uniform 512x512 32-bit RGBA platform logos
 * with true transparent exterior and preserved 1:1 aspect ratio.
 */
export const SuppliedPlatformLogo: React.FC<{
  platform: SupportedPlatformLogoId;
  size?: number;
  variant?: 'inline' | 'hero';
  testId?: string;
}> = ({ platform, size = 22, variant = 'inline', testId }) => {
  const spec = SUPPLIED_PLATFORM_LOGOS[platform];
  const isHero = variant === 'hero';

  return (
    <span
      data-testid={testId}
      data-platform={platform}
      style={{ width: size, height: size }}
      className="inline-flex items-center justify-center shrink-0 select-none"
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

export const STAGE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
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

export const PlatformEntryParticles: React.FC<{ theme: PlatformStageTheme }> = ({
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
export const PlatformHeroStage: React.FC<{
  platform: SupportedPlatformLogoId;
  theme: PlatformStageTheme;
  zeroMotion: boolean;
  travelDirection?: number;
  /** What is being waited for, while a link is read. */
  reading?: string | null;
}> = ({ platform, theme, zeroMotion, travelDirection = 0, reading = null }) => {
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
        {reading !== null && <ReadingRing color={theme.accentHex} />}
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
        <p className="text-[13.5px] text-[var(--text-secondary)]">{reading ?? theme.tagline}</p>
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

export const NeutralHeroStage: React.FC<{
  /** Name of the site, once the link has one. */
  site: string | null;
  zeroMotion: boolean;
  reading?: string | null;
}> = ({ site, zeroMotion, reading = null }) => {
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
      {site ? (
        <div className="relative grid place-items-center w-[82px] h-[82px] rounded-[20px] border border-[var(--media-stage-strip-border)] bg-[var(--media-stage-strip-bg)] text-[var(--nexus-accent-ink)]">
          <Globe className="w-9 h-9" strokeWidth={1.6} />
          {reading !== null && <ReadingRing color="var(--nexus-accent)" />}
        </div>
      ) : (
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
      )}
      <div className="space-y-0.5 pt-0.5">
        <h3
          data-testid={isPresent ? 'media-hero-title' : undefined}
          className="text-[21px] leading-tight font-extrabold tracking-tight text-[var(--text-primary)]"
        >
          {site ?? 'Paste any link...'}
        </h3>
        <p className="text-[13.5px] text-[var(--text-secondary)]">
          {reading ??
            (site
              ? 'NEXUS looks for video, audio and pictures on this page'
              : 'From YouTube, TikTok, Instagram, Facebook, X and many other sites')}
        </p>
      </div>
    </motion.div>
  );
};

export const UrlLeadingIcon: React.FC<{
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
