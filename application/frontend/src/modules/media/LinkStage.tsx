/** Media Downloader: the link field, Paste, and the stage that recognises the platform. */
import { Busy } from '../../components/sea';
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ClipboardPaste, CornerDownLeft, Plus, X } from 'lucide-react';
import type { MediaEngineStatus } from '../../types/nexus';
import { SegmentedGlassBar } from '../../components/GlassUI';
import { detectMediaPlatform, hasUrlSlashAfterHost, type SupportedPlatformLogoId } from '../../utils/platformDetect';
import { fireButtonFx } from '../../utils/buttonFx';
import { isMotionDisabled, SPRING } from '../../utils/motion';
import { heroGlass } from '../../utils/pointerLight';
import { hostOf } from './model';
import { buttonLook, PLATFORM_ORDER, PLATFORM_STAGE_THEMES } from './stageThemes';
import { Shelf, STAGE_EASE, StageWords, SuppliedPlatformLogo, UrlLeadingIcon } from './StageScene';

const MORE_SITES = ['Vimeo', 'SoundCloud', 'Reddit', 'Twitch clips', 'Dailymotion', 'Links to MP4, MP3, WebM'];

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
  const readRef = useRef<HTMLButtonElement>(null);
  // Read wears the site colour as glass and bends its edge; Read again is quiet.
  useEffect(() => heroGlass(readRef.current, !read && hasLink && reading === null), [read, hasLink, reading]);
  const site = !platform && hasLink ? hostOf(url) : null;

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

  /** The shelf leans a little toward the hand. */
  const lean = (e: React.PointerEvent<HTMLElement>) => {
    if (still || compact || e.pointerType === 'touch') return;
    const r = e.currentTarget.getBoundingClientRect(), row = e.currentTarget.querySelector<HTMLElement>('.md-fan-row');
    if (row) row.style.transform = `rotateY(${((((e.clientX - r.left) / r.width) * 2 - 1) * 5).toFixed(2)}deg) rotateX(${((((e.clientY - r.top) / r.height) * 2 - 1) * -3).toFixed(2)}deg)`;
  };
  const rest = (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.querySelector<HTMLElement>('.md-fan-row')?.style.removeProperty('transform');
  };

  return (
    <section
      data-testid={platform ? `platform-stage-${platform}` : 'platform-stage-idle'}
      aria-label="Link"
      className="md-stage"
      data-compact={compact}
      data-lamp={theme ? 'on' : 'off'}
      style={theme ? { ['--lamp-a' as string]: theme.light[0], ['--lamp-b' as string]: theme.light[1] } : undefined}
      onPointerMove={lean}
      onPointerLeave={rest}
    >
      <div aria-hidden="true" className="md-lamp" />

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
        animate={{ height: compact ? 0 : 212, opacity: compact ? 0 : 1 }}
        transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.move }}
        className="md-stage-scene"
        aria-hidden={compact}
      >
        <div data-testid="media-hero-showcase" className="md-scene">
          <Shelf platform={platform} site={site} reading={reading} still={still} />
          <div className="md-words-box">
            <AnimatePresence initial={false}>
              <StageWords
                key={theme?.id ?? (site ? 'site' : 'idle')}
                still={still}
                title={theme?.title ?? site ?? 'Paste any link...'}
                line={reading ?? theme?.tagline ?? (site ? 'NEXUS looks for video, audio and pictures on this page' : 'From YouTube, TikTok, Instagram, Facebook, X and many other sites')}
              />
            </AnimatePresence>
          </div>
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
        <div className="md-field" data-reading={reading !== null || undefined}>
          <span data-testid="media-url-logo-slot" className="relative w-7 h-7 shrink-0 pointer-events-none">
            <UrlLeadingIcon platform={platform} isDetected={Boolean(detected)} still={still} />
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
        </div>

        <button
          ref={readRef}
          type={read ? 'button' : 'submit'}
          data-testid="media-inspect-btn"
          disabled={reading !== null || !hasLink}
          onClick={(e) => {
            fireButtonFx(e, 'inspect');
            if (read) onRead();
          }}
          className="md-read"
          style={read || (!hasLink && reading === null) ? undefined : look}
          data-quiet={read}
          data-empty={(!read && !hasLink && reading === null) || undefined}
        >
          {reading !== null ? <Busy size={16} /> : !read && <CornerDownLeft className="w-4 h-4" />}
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
                <Check className="w-3.5 h-3.5 nx-draw" style={{ color: PLATFORM_STAGE_THEMES[detected].checkColor }} />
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
    </section>
  );
};
