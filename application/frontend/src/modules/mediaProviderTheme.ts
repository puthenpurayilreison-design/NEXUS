/**
 * r31 Part E — Brand-aware provider design tokens for the Media Downloader.
 *
 * The accent is driven by the provider DETECTED BY THE BACKEND (meta.provider,
 * from the real platform adapters), never by fragile URL string matching.
 * Only providers actually recognized by nexus-core adapters are themed:
 *   YouTube · TikTok · Instagram · Facebook · X
 * Everything else — including direct/web media and unrecognized hosts —
 * falls back to the NEXUS blue identity. Twitch/Vimeo are intentionally NOT
 * themed: NEXUS has no adapters for them and the spec forbids inventing
 * supported providers.
 *
 * Tokens are LOCAL to the Media Downloader (scoped CSS variables) and never
 * mutate the suite-wide primary color. State meaning never relies on color
 * alone: icons, text labels and check marks remain.
 */

export interface ProviderThemeTokens {
  /** Primary brand accent (solid, AA-contrast aware usage). */
  accent: string;
  /** Hover variant of the accent. */
  accentHover: string;
  /** Pressed/active variant of the accent. */
  accentPressed: string;
  /** Soft translucent surface derived from the accent (selected card bg). */
  accentSoft: string;
  /** Optional restrained gradient for CTA; falls back to solid accent. */
  gradient?: string;
  /** Focus ring color (accessible on both themes). */
  focusRing: string;
  /** Text color placed on the accent/gradient CTA. */
  ctaText: string;
  /** Text color placed on accentSoft surfaces. */
  onSoft: string;
}

const NEXUS_FALLBACK: ProviderThemeTokens = {
  accent: '#1E5FCC',
  accentHover: '#2B6FDE',
  accentPressed: '#1749A8',
  accentSoft: 'rgba(30, 95, 204, 0.14)',
  focusRing: 'rgba(30, 95, 204, 0.55)',
  ctaText: '#FFFFFF',
  onSoft: 'var(--text-primary, #F2F6FF)',
};

function tokens(
  accent: string,
  accentHover: string,
  accentPressed: string,
  accentSoft: string,
  focusRing: string,
  ctaText = '#FFFFFF',
  gradient?: string,
): ProviderThemeTokens {
  return {
    accent,
    accentHover,
    accentPressed,
    accentSoft,
    gradient,
    focusRing,
    ctaText,
    onSoft: 'var(--text-primary, #F2F6FF)',
  };
}

/** Central, typed provider → tokens map. Keys mirror backend adapter names. */
const PROVIDER_THEMES: Readonly<Record<string, ProviderThemeTokens>> = {
  // YouTube red, accessible hover/pressed variants.
  YouTube: tokens('#FF0000', '#FF1A1A', '#CC0000', 'rgba(255, 0, 0, 0.13)', 'rgba(255, 0, 0, 0.55)'),
  // TikTok: dark identity with cyan/magenta accents kept readable.
  TikTok: tokens('#EE1D52', '#F63E68', '#C11440', 'rgba(238, 29, 82, 0.13)', 'rgba(37, 244, 238, 0.5)', '#FFFFFF'),
  // Instagram: restrained official-palette gradient only on CTA/selected pill.
  Instagram: tokens(
    '#D62976',
    '#E13A85',
    '#B01E63',
    'rgba(214, 41, 118, 0.12)',
    'rgba(214, 41, 118, 0.55)',
    '#FFFFFF',
    'linear-gradient(135deg, #833AB4 0%, #D62976 52%, #F58529 100%)',
  ),
  // Facebook blue.
  Facebook: tokens('#1877F2', '#2F88F4', '#0E63D0', 'rgba(24, 119, 242, 0.13)', 'rgba(24, 119, 242, 0.55)'),
  // X: high-contrast monochrome, no gradient.
  X: tokens('#2A2A2E', '#3D3D42', '#1A1A1D', 'rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0.45)', '#FFFFFF'),
};

export function providerThemeFor(provider: string | null | undefined): ProviderThemeTokens {
  if (!provider) return NEXUS_FALLBACK;
  return PROVIDER_THEMES[provider] ?? NEXUS_FALLBACK;
}

export function isNexusFallbackTheme(provider: string | null | undefined): boolean {
  const t = providerThemeFor(provider);
  return t === NEXUS_FALLBACK;
}

/**
 * Scoped CSS variables for a provider theme. Apply to the Media Downloader
 * controls container; components consume `var(--mdp-*)`. Unknown providers
 * receive the NEXUS blue tokens, and switching providers leaves zero residue
 * because the variables live only on this subtree.
 */
export function providerThemeStyleVars(t: ProviderThemeTokens): Record<string, string> {
  return {
    '--mdp-accent': t.accent,
    '--mdp-accent-hover': t.accentHover,
    '--mdp-accent-pressed': t.accentPressed,
    '--mdp-accent-soft': t.accentSoft,
    '--mdp-gradient': t.gradient ?? t.accent,
    '--mdp-focus-ring': t.focusRing,
    '--mdp-cta-text': t.ctaText,
    '--mdp-on-soft': t.onSoft,
  };
}
