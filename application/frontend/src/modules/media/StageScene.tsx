/**
 * Media Downloader: the shelf behind the link. Five cards, one for each site. A site that is
 * chosen or recognised comes to the middle, and all of them take the shape of what it publishes:
 * wide for YouTube, tall for TikTok. It is the same five cards all the time, so every change is
 * one movement. Only transforms move, and nothing is drawn while nothing changes.
 */
import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { Globe, Link2 } from 'lucide-react';
import { SPRING } from '../../utils/motion';
import { SUPPLIED_PLATFORM_LOGOS, type SupportedPlatformLogoId } from '../../utils/platformDetect';
import { PLATFORM_ORDER, PLATFORM_STAGE_THEMES } from './stageThemes';

/** One of the five logos supplied with NEXUS, square, on nothing. */
export const SuppliedPlatformLogo: React.FC<{
  platform: SupportedPlatformLogoId;
  size?: number;
  testId?: string;
}> = ({ platform, size = 22, testId }) => {
  const spec = SUPPLIED_PLATFORM_LOGOS[platform];
  return (
    <span data-testid={testId} data-platform={platform} style={{ width: size, height: size }} className="inline-flex items-center justify-center shrink-0 select-none">
      <img src={spec.assetPath} alt={`${spec.label} logo`} width={size} height={size} draggable={false} className="block h-full w-full select-none object-contain pointer-events-none" />
    </span>
  );
};

export const STAGE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const SITE_CARD = [150, 116] as const;
const DOCK_CARD = [64, 64] as const;

/** Where a card stands: `slot` is -2 to 2, 0 in the middle. */
function place(slot: number, card: readonly [number, number], dock: boolean) {
  const [w, h] = card;
  const far = Math.abs(slot), side = Math.sign(slot);
  if (dock) return { x: slot * 80, scale: 1, rotateY: 0, opacity: 1, width: w, height: h, borderRadius: 17 };
  const x = far === 0 ? 0 : side * (w * 0.88 + 14 + (far - 1) * (w * 0.72 + 20));
  return { x, scale: [1, 0.84, 0.7][far], rotateY: side * -26, opacity: [1, 0.86, 0.5][far], width: w, height: h, borderRadius: 18 };
}

export const Shelf: React.FC<{
  platform: SupportedPlatformLogoId | null;
  /** A link of another site: its name. */
  site: string | null;
  reading: string | null;
  still: boolean;
}> = ({ platform, site, reading, still }) => {
  const dock = !platform && !site;
  const chosen = platform ? PLATFORM_ORDER.indexOf(platform) : 2;
  const card = platform ? PLATFORM_STAGE_THEMES[platform].card : site ? SITE_CARD : DOCK_CARD;
  const slots = PLATFORM_ORDER.map((_, i) => ((i - chosen + 7) % 5) - 2);
  const before = useRef(slots);
  useEffect(() => {
    before.current = slots;
  });
  return (
    <div className="md-fan" data-dock={dock} data-reading={reading !== null || undefined} data-testid={dock ? 'media-neutral-logo-constellation' : undefined}>
      <div className="md-fan-row">
        {PLATFORM_ORDER.map((p, i) => {
          const slot = slots[i];
          const middle = slot === 0;
          const to = place(slot, card, dock);
          // Going around the back: out of sight on the way.
          const around = Math.abs(slot - before.current[i]) > 2;
          const logo = dock || (middle && platform !== null);
          return (
            <motion.div
              key={p}
              className="md-card"
              data-middle={middle && !dock}
              style={{ zIndex: 5 - Math.abs(slot), ['--i' as string]: slot }}
              initial={still ? false : { ...to, opacity: 0, scale: to.scale * 0.8 }}
              animate={{ ...to, opacity: around && !still ? [null, 0, to.opacity] : to.opacity }}
              transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move, opacity: { duration: around ? 0.44 : 0.3, ease: 'easeOut' } }}
            >
              <motion.span
                className="md-card-logo"
                initial={false}
                animate={{ opacity: logo ? 1 : 0, scale: logo ? (dock ? 1 : 1.42) : 0.7 }}
                transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move, opacity: { duration: logo ? 0.3 : 0.14 } }}
              >
                <SuppliedPlatformLogo platform={p} size={38} testId={middle && platform ? 'media-hero-logo' : dock ? `media-neutral-logo-${p}` : undefined} />
              </motion.span>
              {middle && site && !platform && <Globe className="md-card-globe nx-draw" strokeWidth={1.5} />}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
};

/** The name of the site and what comes from it. */
export const StageWords: React.FC<{ title: string; line: string; still: boolean }> = ({ title, line, still }) => {
  const isPresent = useIsPresent();
  return (
    <motion.div
      className="md-words"
      initial={still ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: still ? { duration: 0 } : { duration: 0.4, delay: 0.06, ease: STAGE_EASE } }}
      exit={still ? undefined : { opacity: 0, y: -6, transition: { duration: 0.14, ease: 'easeIn' } }}
    >
      <h3 data-testid={isPresent ? 'media-hero-title' : undefined}>{title}</h3>
      <p>{line}</p>
    </motion.div>
  );
};

/** What stands at the beginning of the field: the logo of the site, or a link. */
export const UrlLeadingIcon: React.FC<{ platform: SupportedPlatformLogoId | null; isDetected: boolean; still: boolean }> = ({ platform, isDetected, still }) => (
  <AnimatePresence initial={false}>
    <motion.span
      key={platform ?? 'link'}
      data-testid={platform ? undefined : 'media-url-neutral-icon'}
      className="absolute inset-0 flex items-center justify-center text-[var(--text-muted)]"
      initial={still ? false : { opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={still ? undefined : { opacity: 0, scale: 0.6, transition: { duration: 0.14 } }}
      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
    >
      {platform ? <SuppliedPlatformLogo platform={platform} size={23} testId={isDetected ? 'media-detected-logo' : 'media-hint-logo'} /> : <Link2 className="w-4 h-4" />}
    </motion.span>
  </AnimatePresence>
);
