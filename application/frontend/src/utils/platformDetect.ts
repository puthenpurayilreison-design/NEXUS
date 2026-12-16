export type SupportedPlatformLogoId =
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'facebook'
  | 'x';

export interface SuppliedPlatformLogoSpec {
  id: SupportedPlatformLogoId;
  label: string;
  assetPath: string;
  /** Uniform 1:1 scale preserving exact aspect ratio inside the rounded icon slot */
  uniformScale: number;
  /** Whether the logo tile fills the rounded slot edge-to-edge */
  clippedTile: boolean;
}

export const SUPPLIED_PLATFORM_LOGOS: Record<
  SupportedPlatformLogoId,
  SuppliedPlatformLogoSpec
> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    assetPath: './platforms/youtube.png',
    uniformScale: 1.0,
    clippedTile: false,
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    assetPath: './platforms/tiktok.png',
    uniformScale: 1.0,
    clippedTile: false,
  },
  instagram: {
    id: 'instagram',
    label: 'Instagram',
    assetPath: './platforms/instagram.png',
    uniformScale: 1.0,
    clippedTile: false,
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    assetPath: './platforms/facebook.png',
    uniformScale: 1.0,
    clippedTile: false,
  },
  x: {
    id: 'x',
    label: 'X',
    assetPath: './platforms/x.png',
    uniformScale: 1.0,
    clippedTile: false,
  },
};

const PLATFORM_CANONICAL_DOMAINS: ReadonlyArray<{
  platform: SupportedPlatformLogoId;
  roots: readonly string[];
}> = [
  {
    platform: 'youtube',
    roots: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  },
  {
    platform: 'tiktok',
    roots: ['tiktok.com', 'tiktokv.com'],
  },
  {
    platform: 'instagram',
    roots: ['instagram.com', 'instagr.am', 'ddinstagram.com'],
  },
  {
    platform: 'facebook',
    roots: ['facebook.com', 'fb.watch', 'fb.com', 'fb.gg'],
  },
  {
    platform: 'x',
    roots: ['x.com', 'twitter.com', 't.co', 'fxtwitter.com', 'vxtwitter.com', 'fixupx.com', 'twittpr.com'],
  },
];

function isExactOrSubdomain(hostname: string, rootDomain: string): boolean {
  return hostname === rootDomain || hostname.endsWith(`.${rootDomain}`);
}

function parseHostWithRequiredTrailingSlash(
  rawInput: string | null | undefined
): string | null {
  if (typeof rawInput !== 'string') return null;

  const trimmed = rawInput.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }

  // Reject path-relative or punctuation-prefixed fragments immediately
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('.') ||
    trimmed.startsWith('?') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('@')
  ) {
    return null;
  }

  let candidateUrl: string;
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(trimmed);

  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    const rest = schemeMatch[2];
    if (scheme !== 'http' && scheme !== 'https') {
      // Allow `host:port/path` such as `youtube.com:443/watch`
      if (/^\d+\//.test(rest) && trimmed.includes('.')) {
        candidateUrl = `https://${trimmed}`;
      } else {
        return null;
      }
    } else {
      if (!rest.startsWith('//')) {
        return null;
      }
      const afterSlashes = rest.slice(2);
      if (!afterSlashes || afterSlashes.startsWith('/')) {
        return null;
      }
      candidateUrl = trimmed;
    }
  } else {
    // Bare domain / progressive typing without scheme (e.g. `youtube.com/`, `www.x.com/status/1`)
    if (!trimmed.includes('.')) {
      return null;
    }
    candidateUrl = `https://${trimmed}`;
  }

  // Require an explicit `/` immediately after the authority (`host[:port]`),
  // rejecting `@` anywhere in the authority and keeping bare domains without `/`
  // (e.g. `youtube.com`, `instagram.com`, `https://www.tiktok.com`, `facebook.com`, `x.com`) neutral.
  const afterScheme = candidateUrl.replace(/^https?:\/\//i, '');
  const authorityPart = afterScheme.split(/[/?#]/, 1)[0];
  if (!authorityPart || authorityPart.includes('@')) {
    return null;
  }
  const remainderAfterAuthority = afterScheme.slice(authorityPart.length);
  if (!remainderAfterAuthority.startsWith('/')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.startsWith('.') || host.endsWith('.')) {
    return null;
  }

  // Validate basic DNS label characters and ensure a real multi-label domain, IPv4, or localhost
  if (
    !/^[a-z0-9.-]+$/.test(host) ||
    host.includes('..') ||
    !(host.includes('.') || host === 'localhost')
  ) {
    return null;
  }

  return host;
}

/**
 * Returns `true` only when `rawInput` contains a valid HTTP(S)/domain host
 * explicitly followed by `/` (e.g. `youtube.com/`, `https://vimeo.com/123`).
 */
export function hasUrlSlashAfterHost(
  rawInput: string | null | undefined
): boolean {
  return parseHostWithRequiredTrailingSlash(rawInput) !== null;
}

/**
 * Strictly parses the hostname of a user-entered URL or bare domain link and
 * returns the recognized platform ONLY when:
 *   1. An explicit `/` path separator appears after the hostname (`youtube.com/`,
 *      `instagram.com/`, `tiktok.com/`, `facebook.com/`, `x.com/`, etc.), AND
 *   2. The canonical hostname matches an official domain or legitimate subdomain
 *      for one of the 5 supported platforms.
 *
 * - Never mutates user input
 * - Keeps bare domains without `/` (`youtube.com`, `instagram.com`, `https://x.com`) neutral (`null`)
 * - Rejects lookalike domains (e.g. `youtube.com.example.org/`, `notyoutube.com/`)
 * - Rejects platform strings occurring only in URL paths, query parameters, or fragments
 * - Rejects credentialed authority spoofing (`https://youtube.com@example.org/`)
 * - Rejects non-HTTP(S) schemes (`javascript:`, `mailto:`, `ftp:`, `data:`)
 * - Gracefully returns `null` for empty, incomplete, or unknown inputs
 */
export function detectMediaPlatform(
  rawInput: string | null | undefined
): SupportedPlatformLogoId | null {
  const host = parseHostWithRequiredTrailingSlash(rawInput);
  if (!host) {
    return null;
  }

  for (const entry of PLATFORM_CANONICAL_DOMAINS) {
    for (const root of entry.roots) {
      if (isExactOrSubdomain(host, root)) {
        return entry.platform;
      }
    }
  }

  return null;
}

// ---- r20 secondary platforms -------------------------------------------------
// Recognized through the SAME hostname-validated pipeline as primary platforms
// (parseHostWithRequiredTrailingSlash), but surfaced differently: they never
// appear as primary selector buttons and are revealed only when a URL matches.
// Mirrors the backend SLD rule: rotating digit prefix (0–2) for TamilMV,
// exact "4khdhub" for 4KHDHub. Capability is never preclaimed by detection.
export type SecondaryPlatformId = 'tamilmv' | '4khdhub';

export interface SecondaryPlatformSpec {
  id: SecondaryPlatformId;
  label: string;
  monogram: string;
  accent: string;
  /** Honest, non-marketing capability line shown in the UI */
  note: string;
}

export const SECONDARY_PLATFORMS: Record<SecondaryPlatformId, SecondaryPlatformSpec> = {
  tamilmv: {
    id: 'tamilmv',
    label: 'TamilMV',
    monogram: 'TM',
    accent: '#7C3AED',
    note: 'Index site with rotating domains. Recognized by hostname; Inspect attempts real extraction — availability depends entirely on the source.',
  },
  '4khdhub': {
    id: '4khdhub',
    label: '4KHDHub',
    monogram: '4K',
    accent: '#0D9488',
    note: 'File-index site. Recognized by hostname; Inspect attempts real extraction — quality varies per source, never guaranteed.',
  },
};

export function detectSecondaryPlatform(
  rawInput: string | null | undefined
): SecondaryPlatformId | null {
  const host = parseHostWithRequiredTrailingSlash(rawInput);
  if (!host) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null;
  const sld = labels[labels.length - 2];
  if (/^\d{0,2}tamilmv$/.test(sld)) return 'tamilmv';
  if (sld === '4khdhub') return '4khdhub';
  // r20b: real-world links from these platforms are direct signed CDN URLs
  // whose FILENAME embeds the source site (juicybits/R2 style). Mirror of the
  // backend `embedded_source_platform` rule: path or disposition filename
  // markers only — never a bare substring in the host.
  let decoded = '';
  try {
    const u = new URL(`https://${rawInput!.replace(/^https?:\/\//i, '')}`);
    decoded = `${decodeURIComponent(u.pathname)} ${u.search}`.toLowerCase();
  } catch {
    return null;
  }
  if (decoded.includes('1tamilmv') || decoded.includes('tamilmv.de')) return 'tamilmv';
  if (decoded.includes('4khdhub')) return '4khdhub';
  return null;
}

/** True when the URL is a direct media file (extension in path or disposition). */
export function isDirectSignedMediaUrl(rawInput: string | null | undefined): boolean {
  if (!rawInput) return false;
  try {
    const u = new URL(`https://${rawInput.replace(/^https?:\/\//i, '')}`);
    const pathExt = u.pathname.split('.').pop() ?? '';
    const dispMatch = /filename%3d%22([^%"]+)/i.exec(u.search) ?? /filename="([^"]+)"/i.exec(u.search);
    const dispExt = dispMatch ? (dispMatch[1].split('.').pop() ?? '') : '';
    const media = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'mp3', 'wav', 'flac', 'm4a', 'ogg'];
    return media.includes(pathExt.toLowerCase()) || media.includes(decodeURIComponent(dispExt).toLowerCase());
  } catch {
    return false;
  }
}
