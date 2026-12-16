/**
 * NEX-6 r24 — Platform auto-recognition (site / iOS / PC).
 * Detects OS family + input modality once at boot and exposes it to CSS
 * via data attributes / classes on <html>, so the UI adapts natively:
 *  - iOS/iPadOS: safe-area handling, momentum scrolling, tap feedback
 *  - Android: touch modality
 *  - Windows/macOS/Linux (fine pointer): hover states, cursor affordances
 * No UA sniffing for features — capability-based classes only.
 */
export type NexusPlatform = 'ios' | 'android' | 'windows' | 'macos' | 'linux' | 'unknown';

export interface PlatformInfo {
  platform: NexusPlatform;
  platformLabel: string;
  touch: boolean;
  finePointer: boolean;
  reducedMotion: boolean;
}

export function detectPlatformInfo(): PlatformInfo {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const ua = nav.userAgent || '';
  const rawTouch = (nav.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const finePointer = window.matchMedia?.('(pointer: fine)')?.matches ?? false;
  const reducedMotion =
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  // iPadOS 13+ masquerades as Macintosh with touch points.
  const isIPadOS = /iPad/.test(ua) || (rawTouch && /Macintosh/.test(ua));
  let platform: NexusPlatform = 'unknown';
  let platformLabel = 'Unknown';
  if (/iPhone|iPod/.test(ua) || isIPadOS) {
    platform = 'ios';
    platformLabel = isIPadOS ? 'iPadOS' : 'iOS';
  } else if (/Android/.test(ua)) {
    platform = 'android';
    platformLabel = 'Android';
  } else if (/Windows|Win32|Win64/.test(ua) || nav.userAgentData?.platform === 'Windows') {
    platform = 'windows';
    platformLabel = 'Windows';
  } else if (/Macintosh|Mac OS X/.test(ua)) {
    platform = 'macos';
    platformLabel = 'macOS';
  } else if (/Linux|X11/.test(ua)) {
    platform = 'linux';
    platformLabel = 'Linux';
  }
  return {
    platform,
    platformLabel,
    touch: rawTouch && (coarse || !finePointer),
    finePointer,
    reducedMotion,
  };
}

export function applyPlatformAttributes(): PlatformInfo {
  const info = detectPlatformInfo();
  const html = document.documentElement;
  html.dataset.platform = info.platform;
  html.dataset.platformLabel = info.platformLabel;
  html.dataset.inputMode = info.touch ? 'touch' : 'pointer';
  html.classList.toggle('nexus-touch', info.touch);
  html.classList.toggle('nexus-fine-pointer', info.finePointer && !info.touch);
  return info;
}
