import React, { useLayoutEffect, useRef } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { Globe, Link2 } from 'lucide-react';
import { SUPPLIED_PLATFORM_LOGOS, type SupportedPlatformLogoId } from '../../utils/platformDetect';
import { LANDING } from './PlatformShow';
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

/** Letters come up one after the other. Read aloud it stays one word. */
const Letters: React.FC<{ text: string; wait: number; still: boolean }> = ({ text, wait, still }) =>
  still ? (
    <>{text}</>
  ) : (
    <>
      {[...text].map((ch, i) =>
        ch === ' ' ? ' ' : (
          <motion.span key={i} className="inline-block" initial={{ opacity: 0, y: 20, rotateX: -70 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 24, delay: wait + i * 0.024 }}>
            {ch}
          </motion.span>
        )
      )}
    </>
  );

/** How each logo takes the landing. */
const LANDINGS: Record<SupportedPlatformLogoId, Keyframe[]> = {
  youtube: [{ transform: 'scale(1)' }, { transform: 'scale(0.82)', offset: 0.18 }, { transform: 'scale(1.1)', offset: 0.46 }, { transform: 'scale(0.98)', offset: 0.72 }, { transform: 'scale(1)' }],
  tiktok: [{ transform: 'scale(1) rotate(0)' }, { transform: 'scale(1.12) rotate(-9deg)', offset: 0.2 }, { transform: 'scale(0.96) rotate(7deg)', offset: 0.44 }, { transform: 'scale(1.04) rotate(-3deg)', offset: 0.7 }, { transform: 'scale(1) rotate(0)' }],
  instagram: [{ transform: 'rotate(-200deg) scale(0.86)' }, { transform: 'rotate(14deg) scale(1.1)', offset: 0.56 }, { transform: 'rotate(0) scale(1)' }],
  facebook: [{ transform: 'translateY(0) scale(1.12, 0.84)' }, { transform: 'translateY(-15px) scale(0.95, 1.07)', offset: 0.34 }, { transform: 'translateY(0) scale(1.05, 0.94)', offset: 0.66 }, { transform: 'translateY(0) scale(1)' }],
  x: [{ transform: 'perspective(500px) rotateY(0) scale(1)' }, { transform: 'perspective(500px) rotateY(180deg) scale(1.14)', offset: 0.45 }, { transform: 'perspective(500px) rotateY(360deg) scale(1)' }],
};

/**
 * The scene of a platform. Its logo leaves the place where the link was
 * written (or the button that was pressed), flies to the middle and lands.
 */
export const PlatformHeroStage: React.FC<{
  platform: SupportedPlatformLogoId;
  theme: PlatformStageTheme;
  zeroMotion: boolean;
  /** Where the logo comes from. */
  from: 'field' | 'strip';
  /** What is being waited for, while a link is read. */
  reading?: string | null;
}> = ({ platform, theme, zeroMotion, from, reading = null }) => {
  const isPresent = useIsPresent();
  const tile = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = tile.current;
    if (zeroMotion || !el || !el.animate) return undefined;
    const stage = el.closest('.md-stage');
    const src = stage?.querySelector(from === 'field' ? '[data-testid="media-url-logo-slot"]' : `[data-testid="platform-chip-${platform}"]`);
    const a = src?.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const dx = a ? a.left + Math.min(a.width, 34) / 2 - (b.left + b.width / 2) : 0;
    const dy = a ? a.top + a.height / 2 - (b.top + b.height / 2) : 60;
    const up = Math.min(0, dy) - 26;
    const fly = el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(0.3) rotate(${dx < 0 ? -24 : 24}deg)`, opacity: 0, easing: 'cubic-bezier(0.3, 0, 0.6, 1)' },
        { opacity: 1, offset: 0.16 },
        { transform: `translate(${dx * 0.34}px, ${up}px) scale(0.86) rotate(${dx < 0 ? -10 : 10}deg)`, offset: 0.62, easing: 'cubic-bezier(0.4, 0, 0.8, 0.6)' },
        { transform: 'translate(0, 0) scale(1) rotate(0deg)', opacity: 1 },
      ],
      { duration: LANDING * 1000, fill: 'backwards' }
    );
    const land = logo.current?.animate(LANDINGS[platform], { duration: 760, delay: LANDING * 1000, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    return () => {
      fly.cancel();
      land?.cancel();
    };
    // Only when the scene opens: a link typed later must not throw the logo again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <motion.div
      initial={false}
      exit={zeroMotion ? undefined : { opacity: 0, scale: 0.86, y: -10, transition: { duration: 0.2, ease: [0.5, 0, 0.9, 0.5] } }}
      className={`md-hero absolute inset-0 flex flex-col items-center justify-center space-y-2.5 ${isPresent ? '' : 'pointer-events-none'}`}
      data-platform={platform}
    >
      <div ref={tile} className="md-tile-fly relative flex items-center justify-center">
        <motion.div
          aria-hidden="true"
          initial={zeroMotion ? false : { opacity: 0, scale: 0.4 }}
          animate={{ opacity: 0.9, scale: 1 }}
          transition={zeroMotion ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 18, delay: LANDING }}
          className="md-halo absolute -inset-4 rounded-[30px] blur-xl pointer-events-none"
          style={{ background: platform === 'tiktok' ? `linear-gradient(135deg, ${theme.glowPrimary}, ${theme.glowSecondary})` : theme.glowPrimary }}
        />
        <div ref={logo} className="relative">
          <div
            className="relative w-[84px] h-[84px] rounded-[21px] border flex items-center justify-center overflow-hidden"
            style={{ background: theme.heroTileBg, borderColor: theme.heroTileBorder, boxShadow: theme.heroTileShadow }}
          >
            {!zeroMotion && (
              <motion.span
                aria-hidden="true"
                initial={{ x: '-160%' }}
                animate={{ x: '200%' }}
                transition={{ duration: 0.8, delay: LANDING + 0.2, ease: 'easeInOut' }}
                className="pointer-events-none absolute inset-y-0 w-2/3 -skew-x-12 z-20"
                style={{ background: 'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.34), transparent)' }}
              />
            )}
            <SuppliedPlatformLogo platform={platform} size={HERO_EMBLEM_SIZES[platform]} variant="hero" testId={isPresent ? 'media-hero-logo' : undefined} />
          </div>
        </div>
        {reading !== null && <ReadingRing color={theme.accentHex} />}
      </div>

      <div className="space-y-0.5 pt-0.5">
        <h3
          data-testid={isPresent ? 'media-hero-title' : undefined}
          className="text-[22px] leading-tight font-extrabold tracking-tight text-[var(--text-primary)]"
          style={{ perspective: 400 }}
        >
          <Letters text={theme.title} wait={LANDING + 0.02} still={zeroMotion} />
        </h3>
        <motion.p initial={zeroMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={zeroMotion ? { duration: 0 } : { duration: 0.4, delay: LANDING + 0.18, ease: STAGE_EASE }} className="text-[13.5px] text-[var(--text-secondary)]">
          {reading ?? theme.tagline}
        </motion.p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
        {theme.capabilities.map((cap, idx) => (
          <motion.span
            key={cap}
            initial={zeroMotion ? false : { opacity: 0, x: (1 - idx) * 46, scale: 0.6 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            transition={zeroMotion ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 24, delay: LANDING + 0.24 + idx * 0.05 }}
            className="nexus-glass-chip px-3 py-[3px] rounded-full text-[11.5px] font-semibold border text-[var(--text-primary)]"
            style={
              platform === 'tiktok'
                ? { border: '1px solid transparent', background: 'linear-gradient(var(--media-stage-surface), var(--media-stage-surface)) padding-box, linear-gradient(90deg, rgba(37, 244, 238, 0.6), rgba(254, 44, 85, 0.6)) border-box' }
                : { background: `linear-gradient(${theme.capabilityPillBg}, ${theme.capabilityPillBg}), var(--media-stage-surface)`, borderColor: theme.capabilityPillBorder }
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
          {PLATFORM_ORDER.map((pk, i) => (
            <motion.span
              key={pk}
              className="md-dock"
              style={{ animationDelay: `${1.4 + i * 0.11}s` }}
              initial={zeroMotion ? false : { opacity: 0, y: 16, scale: 0.5 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={zeroMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 20, delay: 0.06 + i * 0.05 }}
            >
              <SuppliedPlatformLogo platform={pk} size={36} testId={isPresent ? `media-neutral-logo-${pk}` : undefined} />
            </motion.span>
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
