/** Media Downloader: the link field, Paste, and the stage that recognises the platform. */
import React, { useEffect, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ClipboardPaste, CornerDownLeft, Loader2, Plus, X } from 'lucide-react';
import type { MediaEngineStatus } from '../../types/nexus';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { detectMediaPlatform, hasUrlSlashAfterHost, type SupportedPlatformLogoId } from '../../utils/platformDetect';
import { fireButtonFx } from '../../utils/buttonFx';
import { isMotionDisabled } from '../../utils/motion';
import { hostOf } from './model';
import { buttonLook, PLATFORM_ORDER, PLATFORM_STAGE_THEMES } from './stageThemes';
import { PlatformShow } from './PlatformShow';
import {
  NeutralHeroStage,
  PlatformHeroStage,
  STAGE_EASE,
  SuppliedPlatformLogo,
  UrlLeadingIcon,
} from './StageScene';

const MORE_SITES = ['Vimeo', 'SoundCloud', 'Reddit', 'Twitch clips', 'Dailymotion', 'Links to MP4, MP3, WebM'];

/** One pixel of gradient around a rounded box. */
const rim = (background: string) => ({
  padding: 1,
  background,
  WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
  WebkitMaskComposite: 'xor' as const,
  maskComposite: 'exclude' as const,
});

export interface LinkStageProps {
  url: string;
  onUrl: (v: string) => void;
  hint: SupportedPlatformLogoId | null;
  onHint: (p: SupportedPlatformLogoId | null) => void;
  /** A link is being read: what to say meanwhile. */
  reading: string | null;
  /** The options are on screen: the scene makes room for them. */
  compact: boolean;
  /** This very link was read already. */
  read: boolean;
  onRead: () => void;
  /** Enter on a link that was read: take it. */
  onTake: () => void;
  onPaste: (text: string) => boolean;
  onClear: () => void;
  engine: MediaEngineStatus | null;
  onEngine: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const LinkStage: React.FC<LinkStageProps> = ({
  url,
  onUrl,
  hint,
  onHint,
  reading,
  compact,
  read,
  onRead,
  onTake,
  onPaste,
  onClear,
  engine,
  onEngine,
  inputRef,
  notify,
}) => {
  const still = isMotionDisabled();
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const detected = detectMediaPlatform(url);
  const hasLink = hasUrlSlashAfterHost(url);
  // With an empty field the strip can be used to look around.
  const platform = url.trim() ? detected : hint;
  const theme = platform ? PLATFORM_STAGE_THEMES[platform] : null;
  const light = document.documentElement.dataset.theme === 'light';
  const look = buttonLook(theme, light);
  const world = platform ?? (hasLink ? 'site' : 'idle');

  useEffect(() => {
    if (!more) return undefined;
    const away = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMore(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMore(false);
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
    };
  }, [more]);

  const pick = (p: SupportedPlatformLogoId) => {
    setMore(false);
    if (url.trim() && detected !== p) {
      onClear();
      onHint(p);
    } else {
      onHint(platform === p && !url.trim() ? null : p);
    }
    inputRef.current?.focus();
  };

  const pasteFromClipboard = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        notify('The clipboard is empty. Copy a link first.', 'info');
        return;
      }
      if (!onPaste(text)) {
        onUrl(text);
        inputRef.current?.focus();
      }
    } catch {
      inputRef.current?.focus();
      notify('Press Ctrl+V in the field to paste.', 'info');
    }
  };

  const engineReady = engine?.ytdlp_available === true;
  const engineOld = engineReady && (engine?.ytdlp_age_days ?? 0) > 45;
  const engineText = engine?.installing
    ? 'Installing engine'
    : engineReady
      ? engineOld
        ? 'Engine is out of date'
        : 'Engine ready'
      : 'Set up the engine';

  return (
    <motion.section
      data-testid={platform ? `platform-stage-${platform}` : 'platform-stage-idle'}
      aria-label="Link"
      initial={false}
      animate={{ boxShadow: theme ? theme.cardOuterShadow : '0 18px 44px -22px rgba(8, 22, 60, 0.42)' }}
      transition={{ duration: still ? 0 : 0.52, ease: STAGE_EASE }}
      className="nexus-media-glass-stage md-stage"
      data-compact={compact}
    >
      {/* Background: grid, colour field, platform light, entrance */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[22px]">
        <div className="md-stage-grid" />
        <div className="nexus-media-aurora">
          <span />
          <span />
          <span />
        </div>
        <div className="absolute inset-0 rounded-[22px]" style={rim('linear-gradient(135deg, var(--glass-border), var(--solid-card-border))')} />
        <AnimatePresence initial={false}>
          {theme && (
            <motion.div
              key={`aura-${theme.id}`}
              initial={still ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={still ? undefined : { opacity: 0, transition: { duration: 0.3, ease: 'easeOut' } }}
              transition={{ duration: still ? 0 : 0.42, ease: STAGE_EASE }}
              className="absolute inset-0"
            >
              <motion.div
                initial={still ? false : { scale: 0.93, opacity: 0 }}
                animate={{ scale: 1, opacity: 0.78 }}
                transition={{ duration: still ? 0 : 0.62, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-0"
                style={{
                  background:
                    theme.id === 'tiktok'
                      ? `radial-gradient(48% 72% at 38% 36%, ${theme.glowPrimary} 0%, transparent 66%), radial-gradient(48% 72% at 62% 40%, ${theme.glowSecondary} 0%, transparent 66%), radial-gradient(55% 60% at 15% 100%, ${theme.glowPrimary} 0%, transparent 65%), radial-gradient(55% 60% at 85% 100%, ${theme.glowSecondary} 0%, transparent 65%)`
                      : `radial-gradient(52% 76% at 50% 34%, ${theme.glowPrimary} 0%, transparent 68%), radial-gradient(64% 65% at 50% 100%, ${theme.glowSecondary} 0%, transparent 64%)`,
                }}
              />
              <div className="absolute inset-0 rounded-[22px]" style={rim(theme.cardBorderGradient)} />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="absolute inset-0" style={{ background: 'var(--media-stage-scrim)' }} />
        <AnimatePresence initial={false}>
          {theme && !still && (
            <motion.div key={`wave-${theme.id}`} exit={{ opacity: 0, transition: { duration: 0.18 } }} className="absolute inset-0">
              <motion.span
                initial={{ opacity: 0, scale: 0.962 }}
                animate={{ opacity: [0.6, 0], scale: [0.962, 1.016] }}
                transition={{ duration: 0.85, delay: 0.44, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-[7px] rounded-[18px]"
                style={{ border: `1.5px solid ${theme.accentHex}` }}
              />
              <motion.span
                initial={{ opacity: 0, scale: 0.985 }}
                animate={{ opacity: [0.5, 0], scale: [0.985, 1.05] }}
                transition={{ duration: 0.6, delay: 0.44, ease: 'easeOut' }}
                className="absolute inset-0 rounded-[22px]"
                style={{ background: `radial-gradient(ellipse 64% 58% at 50% 46%, ${theme.accentHex}38, transparent 72%)` }}
              />
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {!still && (
            <motion.div key={`show-${world}`} className="absolute inset-0" exit={{ opacity: 0, transition: { duration: 0.22 } }}>
              <PlatformShow id={world} reading={reading !== null} light={light} gold={document.documentElement.dataset.nexusTheme === 'gold'} quiet={compact} delay={platform ? undefined : world === 'idle' ? 0.5 : 0} />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="nexus-media-stage-sheen" />
      </div>

      {/* Sites and engine */}
      <div className="md-stage-top">
        <div className="relative inline-flex min-w-0" ref={moreRef}>
          <SegmentedGlassBar<SupportedPlatformLogoId>
            layoutId="media-platform-strip"
            size="sm"
            fusion
            ariaLabel="Sites"
            value={platform}
            onChange={pick}
            className="md-strip"
            style={{
              backgroundColor: 'var(--media-stage-strip-bg)',
              border: '1px solid var(--media-stage-strip-border)',
              borderRadius: 999,
            }}
            options={PLATFORM_ORDER.map((p) => ({
              id: p,
              label: PLATFORM_STAGE_THEMES[p].shortName,
              icon: <SuppliedPlatformLogo platform={p} size={16} />,
              testId: `platform-chip-${p}`,
              accent: PLATFORM_STAGE_THEMES[p].accentHex,
            }))}
            trailing={
              <button
                type="button"
                data-testid="platform-chip-more"
                aria-expanded={more}
                aria-label="More sites"
                onClick={() => setMore((o) => !o)}
                className="md-more"
              >
                <Plus className="w-3.5 h-3.5" /> <span>More</span>
              </button>
            }
          />
          <AnimatePresence>
            {more && (
              <motion.div
                data-material-role="floating"
                initial={still ? false : { opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={still ? undefined : { opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: still ? 0 : 0.18 }}
                className="md-more-panel nexus-floating-surface"
              >
                <p>The video engine knows many more sites. These work too:</p>
                <ul>
                  {MORE_SITES.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
                <p>Paste the link and NEXUS tells you what it finds.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {engine && (
          <button
            type="button"
            className="md-engine-pill"
            data-testid={engineReady ? 'media-engine-ready-pill' : 'media-engine-missing-pill'}
            data-state={engine.installing ? 'busy' : engineReady ? (engineOld ? 'old' : 'ready') : 'missing'}
            title={engineText}
            aria-label={engineText}
            onClick={onEngine}
          >
            <i />
            <span>{engineText}</span>
          </button>
        )}
      </div>

      {/* The scene. It folds away when the options need the space. */}
      <motion.div
        initial={false}
        animate={{ height: compact ? 0 : 192, opacity: compact ? 0 : 1 }}
        transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
        className="md-stage-scene"
        aria-hidden={compact}
      >
        <div data-testid="media-hero-showcase" className="relative h-[192px] text-center">
          <AnimatePresence initial={false}>
            {theme && platform ? (
              <PlatformHeroStage
                key={`hero-${platform}`}
                platform={platform}
                theme={theme}
                zeroMotion={still}
                from={detected ? 'field' : 'strip'}
                reading={reading}
              />
            ) : (
              <NeutralHeroStage
                key={hasLink ? 'hero-site' : 'hero-empty'}
                site={hasLink ? hostOf(url) : null}
                zeroMotion={still}
                reading={reading}
              />
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      {/* Link */}
      <form
        className="md-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!hasLink || reading !== null) return;
          if (read) onTake();
          else onRead();
        }}
      >
        <div className="md-field" style={{ boxShadow: theme ? theme.inputGlowShadow : undefined }}>
          <span data-testid="media-url-logo-slot" className="relative w-7 h-7 shrink-0 pointer-events-none">
            <AnimatePresence initial={false}>
              <UrlLeadingIcon
                key={platform ? `logo-${platform}-${detected ? 'det' : 'hint'}` : 'logo-neutral'}
                platform={platform}
                isDetected={Boolean(detected)}
                zeroMotion={still}
              />
            </AnimatePresence>
          </span>
          <input
            ref={inputRef}
            data-testid="media-url-input"
            type="text"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            aria-label="Link"
            value={url}
            placeholder={theme ? theme.placeholder : 'Paste a link'}
            onChange={(e) => onUrl(e.target.value)}
            onPaste={(e) => {
              // Only when the link replaces everything: pasting a piece into a
              // longer text stays an ordinary edit.
              const el = e.currentTarget;
              const whole = !el.value.trim() || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
              if (whole && onPaste(e.clipboardData.getData('text'))) e.preventDefault();
            }}
          />
          <button type="button" data-testid="media-paste-url-btn" className="md-field-btn" title="Paste from the clipboard" onClick={pasteFromClipboard}>
            <ClipboardPaste className="w-4 h-4" />
            <span>Paste</span>
          </button>
          <button
            type="button"
            data-testid="media-clear-url-btn"
            className="md-field-btn md-field-clear"
            data-shown={url.length > 0}
            tabIndex={url.length > 0 ? 0 : -1}
            aria-hidden={url.length === 0}
            aria-label="Clear"
            title="Clear"
            onClick={() => {
              onClear();
              onHint(null);
              inputRef.current?.focus();
            }}
          >
            <X className="w-4 h-4" />
          </button>
          <AnimatePresence initial={false}>
            {theme && (
              <motion.span
                key={`rim-${theme.id}`}
                aria-hidden="true"
                initial={still ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={still ? undefined : { opacity: 0 }}
                transition={{ duration: still ? 0 : 0.46, ease: STAGE_EASE }}
                className="pointer-events-none absolute inset-0 rounded-2xl"
                style={rim(theme.inputBorderGradient)}
              />
            )}
          </AnimatePresence>
        </div>

        <button
          type={read ? 'button' : 'submit'}
          data-testid="media-inspect-btn"
          disabled={reading !== null || !hasLink}
          onClick={(e) => {
            fireButtonFx(e, 'inspect');
            if (read) onRead();
          }}
          className="md-read"
          style={read || (!hasLink && reading === null) ? undefined : { ...look, boxShadow: hasLink && reading === null ? look.boxShadow : 'none' }}
          data-quiet={read}
        >
          {reading !== null ? <Loader2 className="w-4 h-4 animate-spin" /> : !read && <CornerDownLeft className="w-4 h-4" />}
          <span>{reading !== null ? 'Reading' : read ? 'Read again' : 'Show options'}</span>
        </button>
      </form>

      <div className="md-stage-foot">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={detected ?? (hasLink ? 'site' : 'idle')}
            data-testid="media-recognition-status"
            initial={still ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={still ? undefined : { opacity: 0, y: -3, transition: { duration: 0.1 } }}
            transition={{ duration: still ? 0 : 0.24, ease: STAGE_EASE }}
          >
            {detected ? (
              <>
                <Check className="w-3.5 h-3.5" style={{ color: PLATFORM_STAGE_THEMES[detected].checkColor }} />
                This is {/^(I|X)/.test(PLATFORM_STAGE_THEMES[detected].shortName) ? 'an' : 'a'} {PLATFORM_STAGE_THEMES[detected].shortName} link
              </>
            ) : hasLink ? (
              `Link to ${hostOf(url)}`
            ) : (
              'Public links only. NEXUS never signs in and never removes copy protection.'
            )}
          </motion.span>
        </AnimatePresence>
      </div>
    </motion.section>
  );
};
