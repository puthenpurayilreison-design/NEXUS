/** The four themes (NEXUS, Glassmorphism, Gold, Apple Classic), light and dark: every colour and surface as CSS variables. */
import { AppSettings, AppearanceMode, ThemeId } from '../types/nexus';

export const REGISTERED_THEME_IDS: readonly ThemeId[] = [
  'nexus',
  'glassmorphism',
  'gold',
  'classic',
] as const;

export const REGISTERED_APPEARANCES: readonly AppearanceMode[] = [
  'dark',
  'light',
] as const;

export const DEFAULT_THEME_ID: ThemeId = 'glassmorphism';
export const DEFAULT_APPEARANCE: AppearanceMode = 'dark';
export const DEFAULT_ACCENT_HEX = '#38BDF8';
export const THEME_BOOT_STORAGE_KEY = 'nexus.theme.boot.v1';

export interface StatusToneSpec {
  hex: string;
  rgb: string;
  bg: string;
  text: string;
  border: string;
}

/**
 * Explicit 7 Material Roles required for Glassmorphism & Universal Surface Hierarchy:
 * 1. ambient        — App canvas & multi-stop atmospheric background
 * 2. subtle         — Low-elevation secondary groupings, inset strips, passive containers
 * 3. standard       — Primary module cards, workspace panels, settings sections
 * 4. elevated       — Navigation sidebar, top command bar, raised active containers
 * 5. floating       — Modals, Spotlight search, ConfirmDialogs, drawers, popovers, toasts
 * 6. interactive    — Segmented rails, active pills, ghost/secondary buttons, tabs
 * 7. solidFallback  — Dense telemetry cards, inputs, spec tables, code/log surfaces (zero blur)
 */
export interface MaterialRoleSet {
  ambient: {
    canvasBase: string;
    canvasSecondary: string;
    canvasElevated: string;
    gradient: string;
  };
  subtle: {
    bg: string;
    border: string;
    blur: string;
    shadow: string;
  };
  standard: {
    bg: string;
    hoverBg: string;
    border: string;
    hoverBorder: string;
    blur: string;
    shadow: string;
    hoverShadow: string;
  };
  elevated: {
    bg: string;
    border: string;
    blur: string;
    shadow: string;
  };
  floating: {
    bg: string;
    border: string;
    blur: string;
    shadow: string;
    backdropScrim: string;
  };
  interactive: {
    bg: string;
    hoverBg: string;
    activeBg: string;
    border: string;
    blur: string;
    activePillBg: string;
    activePillBorder: string;
    activePillShadow: string;
  };
  solidFallback: {
    bg: string;
    elevatedBg: string;
    subtleBg: string;
    inputBg: string;
    codeBg: string;
    codeHeaderBg: string;
    border: string;
    hoverBorder: string;
    shadow: string;
    elevatedShadow: string;
  };
}

export interface ThemeSemanticPalette {
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textSubtle: string;
  textOnPrimary: string;
  textCode: string;

  royalHex: string;
  royalRgb: string;
  defaultAccentHex: string;
  defaultAccentRgb: string;
  useThemeNativeAccentByDefault: boolean;

  ctaGradient: string;
  ctaBorder: string;
  ctaShadow: string;
  ctaText: string;

  tintedCtaBg: string;
  tintedCtaText: string;
  tintedCtaBorder: string;

  accentPillBg: string;
  accentPillText: string;
  accentPillBorder: string;

  statusSuccess: StatusToneSpec;
  statusWarning: StatusToneSpec;
  statusDanger: StatusToneSpec;
  statusInfo: StatusToneSpec;

  chartGrid: string;
  chartAxis: string;
  scrollbarThumb: string;
  scrollbarThumbHover: string;
  brandMarkShadow: string;
}

export interface ThemeAppearanceSpec {
  themeId: ThemeId;
  appearance: AppearanceMode;
  isGlassTheme: boolean;
  materials: MaterialRoleSet;
  semantic: ThemeSemanticPalette;
}

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  shortLabel: string;
  materialBadge: string;
  description: string;
  appearances: Record<AppearanceMode, ThemeAppearanceSpec>;
}

export function isRegisteredThemeId(val: unknown): val is ThemeId {
  return (
    typeof val === 'string' &&
    (REGISTERED_THEME_IDS as readonly string[]).includes(val)
  );
}

export function isRegisteredAppearance(val: unknown): val is AppearanceMode {
  return (
    typeof val === 'string' &&
    (REGISTERED_APPEARANCES as readonly string[]).includes(val)
  );
}

export function normalizeThemeId(val: unknown): ThemeId {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (isRegisteredThemeId(clean)) return clean;
  }
  return DEFAULT_THEME_ID;
}

export function normalizeAppearance(val: unknown): AppearanceMode {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (isRegisteredAppearance(clean)) return clean;
  }
  return DEFAULT_APPEARANCE;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [56, 189, 248];
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function rgbTupleToCss(rgb: [number, number, number]): string {
  return `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
}

export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Computes a WCAG-legible foreground accent hex against the active surface background
 * (>= 4.5:1 contrast) so custom user swatches remain readable in both Dark and Light modes.
 */
export function deriveAccessibleAccentInk(
  accentHex: string,
  surfaceHex: string,
  appearance: AppearanceMode
): string {
  let [r, g, b] = parseHexRgb(accentHex);
  const bgLum = relativeLuminance(parseHexRgb(surfaceHex));
  const ratioOf = (rr: number, gg: number, bb: number) => {
    const fgLum = relativeLuminance([rr, gg, bb]);
    return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  };
  const minTarget = appearance === 'light' ? 6.4 : 5.2;
  if (ratioOf(r, g, b) >= minTarget) {
    return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  for (let step = 0; step < 32; step++) {
    if (appearance === 'light') {
      r = Math.max(0, Math.round(r * 0.88));
      g = Math.max(0, Math.round(g * 0.88));
      b = Math.max(0, Math.round(b * 0.88));
    } else {
      r = Math.min(255, Math.round(r + (255 - r) * 0.14));
      g = Math.min(255, Math.round(g + (255 - g) * 0.14));
      b = Math.min(255, Math.round(b + (255 - b) * 0.14));
    }
    if (ratioOf(r, g, b) >= minTarget) break;
  }
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * Computes a WCAG AA-compliant solid fill stop (`>= minRatio` against `ctaTextHex`)
 * so primary CTA button gradients maintain >= 4.5:1 text contrast across every stop,
 * including bright cyan/gold/emerald custom user accent colors.
 */
export function resolveAccessibleCtaFillStop(
  fillHex: string,
  ctaTextHex: string,
  minRatio = 4.85
): string {
  let [r, g, b] = parseHexRgb(fillHex);
  const fgLum = relativeLuminance(parseHexRgb(ctaTextHex));
  const darkText = fgLum < 0.35;
  const ratioOf = (rr: number, gg: number, bb: number) => {
    const bgLum = relativeLuminance([rr, gg, bb]);
    return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  };
  if (ratioOf(r, g, b) >= minRatio) {
    return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  for (let step = 0; step < 36; step++) {
    if (darkText) {
      r = Math.min(255, Math.round(r + (255 - r) * 0.14));
      g = Math.min(255, Math.round(g + (255 - g) * 0.14));
      b = Math.min(255, Math.round(b + (255 - b) * 0.14));
    } else {
      r = Math.max(0, Math.round(r * 0.88));
      g = Math.max(0, Math.round(g * 0.88));
      b = Math.max(0, Math.round(b * 0.88));
    }
    if (ratioOf(r, g, b) >= minRatio) break;
  }
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export const THEME_REGISTRY: Record<ThemeId, ThemeDefinition> = {
  nexus: {
    id: 'nexus',
    label: 'NEXUS Signature',
    shortLabel: 'NEXUS',
    materialBadge: 'Clean and precise',
    description:
      'Selective translucent shell paired with opaque high-contrast data surfaces and royal-blue identity.',
    appearances: {
      dark: {
        themeId: 'nexus',
        appearance: 'dark',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#040814',
            canvasSecondary: '#081022',
            canvasElevated: '#0D172E',
            gradient:
              'radial-gradient(64% 52% at 12% 6%, rgba(var(--nexus-royal-rgb), 0.18), transparent 68%), radial-gradient(52% 46% at 88% 10%, rgba(var(--nexus-accent-rgb), 0.14), transparent 68%), radial-gradient(48% 48% at 50% 98%, rgba(79, 70, 229, 0.10), transparent 72%), linear-gradient(160deg, #040814 0%, #081022 100%)',
          },
          subtle: {
            bg: '#081020',
            border: 'rgba(148, 163, 184, 0.14)',
            blur: 'none',
            shadow: 'inset 0 1px 2px rgba(2, 6, 23, 0.34)',
          },
          standard: {
            bg: '#0C152B',
            hoverBg: '#111D38',
            border: 'rgba(148, 163, 184, 0.17)',
            hoverBorder: 'rgba(var(--nexus-accent-rgb), 0.44)',
            blur: 'none',
            shadow:
              '0 14px 30px -12px rgba(2, 6, 23, 0.64), 0 2px 6px rgba(2, 6, 23, 0.28), inset 0 1px 0 0 rgba(255, 255, 255, 0.06)',
            hoverShadow:
              '0 20px 42px -12px rgba(2, 6, 23, 0.76), 0 4px 10px rgba(2, 6, 23, 0.32), inset 0 1px 0 0 rgba(255, 255, 255, 0.09)',
          },
          elevated: {
            bg: 'rgba(10, 18, 36, 0.78)',
            border: 'rgba(148, 163, 184, 0.17)',
            blur: 'blur(20px) saturate(170%)',
            shadow:
              '0 20px 46px -14px rgba(2, 6, 23, 0.72), inset 0 1px 0 0 rgba(255, 255, 255, 0.10)',
          },
          floating: {
            bg: '#0D172D', // whole: nothing is blurred in this theme, and words behind a menu would be read through it
            border: 'rgba(148, 163, 184, 0.25)',
            blur: 'none',
            shadow:
              '0 26px 58px -12px rgba(2, 6, 23, 0.84), 0 4px 12px rgba(2, 6, 23, 0.36), inset 0 1px 0 0 rgba(255, 255, 255, 0.14)',
            backdropScrim: 'rgba(2, 6, 23, 0.66)',
          },
          interactive: {
            bg: 'rgba(7, 14, 29, 0.72)',
            hoverBg: 'rgba(148, 163, 184, 0.14)',
            activeBg: 'rgba(148, 163, 184, 0.20)',
            border: 'rgba(148, 163, 184, 0.16)',
            blur: 'blur(16px) saturate(165%)',
            activePillBg:
              'linear-gradient(135deg, rgba(var(--nexus-royal-rgb), 0.30) 0%, rgba(var(--nexus-accent-rgb), 0.22) 100%)',
            activePillBorder: 'rgba(var(--nexus-accent-rgb), 0.44)',
            activePillShadow:
              'inset 0 1px 0 0 rgba(255, 255, 255, 0.20), 0 6px 18px -6px rgba(var(--nexus-accent-rgb), 0.30)',
          },
          solidFallback: {
            bg: '#0B1326',
            elevatedBg: '#101B34',
            subtleBg: '#080F1F',
            inputBg: '#0A1224',
            codeBg: '#070D1B',
            codeHeaderBg: '#0E182E',
            border: 'rgba(148, 163, 184, 0.16)',
            hoverBorder: 'rgba(var(--nexus-accent-rgb), 0.44)',
            shadow:
              '0 12px 28px -10px rgba(2, 6, 23, 0.62), inset 0 1px 0 0 rgba(255, 255, 255, 0.05)',
            elevatedShadow:
              '0 20px 40px -12px rgba(2, 6, 23, 0.76), inset 0 1px 0 0 rgba(255, 255, 255, 0.08)',
          },
        },
        semantic: {
          textPrimary: '#F8FAFC',
          textSecondary: '#CBD5E1',
          textMuted: '#94A3B8',
          textSubtle: '#64748B',
          textOnPrimary: '#FFFFFF',
          textCode: '#E2E8F0',

          royalHex: '#2563EB',
          royalRgb: '37, 99, 235',
          defaultAccentHex: '#38BDF8',
          defaultAccentRgb: '56, 189, 248',
          useThemeNativeAccentByDefault: false,

          ctaGradient:
            'linear-gradient(180deg, #196FE6 0%, #0A5BD3 100%)',
          ctaBorder: 'rgba(255, 255, 255, 0.26)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.34), 0 8px 22px -6px rgba(var(--nexus-accent-rgb), 0.42)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(var(--nexus-accent-rgb), 0.14)',
          tintedCtaText: '#7DD3FC',
          tintedCtaBorder: 'rgba(var(--nexus-accent-rgb), 0.32)',

          accentPillBg: 'rgba(var(--nexus-accent-rgb), 0.14)',
          accentPillText: '#7DD3FC',
          accentPillBorder: 'rgba(var(--nexus-accent-rgb), 0.30)',

          statusSuccess: {
            hex: '#34D399',
            rgb: '52, 211, 153',
            bg: 'rgba(16, 185, 129, 0.14)',
            text: '#34D399',
            border: 'rgba(16, 185, 129, 0.34)',
          },
          statusWarning: {
            hex: '#FBBF24',
            rgb: '251, 191, 36',
            bg: 'rgba(245, 158, 11, 0.14)',
            text: '#FBBF24',
            border: 'rgba(245, 158, 11, 0.34)',
          },
          statusDanger: {
            hex: '#FB7185',
            rgb: '251, 113, 133',
            bg: 'rgba(244, 63, 94, 0.14)',
            text: '#FB7185',
            border: 'rgba(244, 63, 94, 0.34)',
          },
          statusInfo: {
            hex: '#60A5FA',
            rgb: '96, 165, 250',
            bg: 'rgba(59, 130, 246, 0.15)',
            text: '#93C5FD',
            border: 'rgba(59, 130, 246, 0.34)',
          },

          chartGrid: 'rgba(148, 163, 184, 0.12)',
          chartAxis: '#94A3B8',
          scrollbarThumb: 'rgba(148, 163, 184, 0.26)',
          scrollbarThumbHover: 'rgba(148, 163, 184, 0.44)',
          brandMarkShadow: 'drop-shadow(0 6px 15px rgba(28, 99, 242, 0.44))',
        },
      },
      light: {
        themeId: 'nexus',
        appearance: 'light',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#EEF3F9',
            canvasSecondary: '#E3EBF6',
            canvasElevated: '#FFFFFF',
            gradient:
              'radial-gradient(60% 50% at 10% 6%, rgba(37, 99, 235, 0.09), transparent 68%), radial-gradient(50% 44% at 90% 10%, rgba(var(--nexus-accent-rgb), 0.10), transparent 68%), linear-gradient(160deg, #EEF3F9 0%, #E3EBF6 100%)',
          },
          subtle: {
            bg: '#EDF2F8',
            border: 'rgba(15, 23, 42, 0.09)',
            blur: 'none',
            shadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.04)',
          },
          standard: {
            bg: '#FFFFFF',
            hoverBg: '#F8FAFC',
            border: 'rgba(15, 23, 42, 0.10)',
            hoverBorder: 'rgba(37, 99, 235, 0.38)',
            blur: 'none',
            shadow:
              '0 10px 26px -10px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.04)',
            hoverShadow:
              '0 16px 36px -10px rgba(15, 23, 42, 0.13), 0 2px 6px rgba(15, 23, 42, 0.05)',
          },
          elevated: {
            bg: 'rgba(255, 255, 255, 0.86)',
            border: 'rgba(15, 23, 42, 0.10)',
            blur: 'blur(18px) saturate(165%)',
            shadow:
              '0 14px 32px -12px rgba(15, 23, 42, 0.09), inset 0 1px 0 0 rgba(255, 255, 255, 0.96)',
          },
          floating: {
            bg: '#FFFFFF',
            border: 'rgba(15, 23, 42, 0.14)',
            blur: 'none',
            shadow:
              '0 24px 54px -12px rgba(15, 23, 42, 0.18), 0 3px 10px rgba(15, 23, 42, 0.06)',
            backdropScrim: 'rgba(15, 23, 42, 0.38)',
          },
          interactive: {
            bg: 'rgba(232, 239, 248, 0.92)',
            hoverBg: 'rgba(15, 23, 42, 0.07)',
            activeBg: 'rgba(15, 23, 42, 0.12)',
            border: 'rgba(15, 23, 42, 0.10)',
            blur: 'blur(14px) saturate(160%)',
            activePillBg:
              'linear-gradient(135deg, rgba(37, 99, 235, 0.14) 0%, rgba(var(--nexus-accent-rgb), 0.16) 100%)',
            activePillBorder: 'rgba(37, 99, 235, 0.32)',
            activePillShadow:
              'inset 0 1px 0 0 rgba(255, 255, 255, 0.88), 0 4px 12px -4px rgba(37, 99, 235, 0.16)',
          },
          solidFallback: {
            bg: '#FFFFFF',
            elevatedBg: '#F8FAFC',
            subtleBg: '#F1F5F9',
            inputBg: '#FFFFFF',
            codeBg: '#F8FAFC',
            codeHeaderBg: '#EEF2F7',
            border: 'rgba(15, 23, 42, 0.12)',
            hoverBorder: 'rgba(37, 99, 235, 0.40)',
            shadow:
              '0 8px 24px -8px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.04)',
            elevatedShadow:
              '0 16px 36px -10px rgba(15, 23, 42, 0.13), 0 2px 6px rgba(15, 23, 42, 0.05)',
          },
        },
        semantic: {
          textPrimary: '#0F172A',
          textSecondary: '#334155',
          textMuted: '#404E63',
          textSubtle: '#64748B',
          textOnPrimary: '#FFFFFF',
          textCode: '#0F172A',

          royalHex: '#2563EB',
          royalRgb: '37, 99, 235',
          defaultAccentHex: '#38BDF8',
          defaultAccentRgb: '56, 189, 248',
          useThemeNativeAccentByDefault: false,

          ctaGradient:
            'linear-gradient(180deg, #196FE6 0%, #0A5BD3 100%)',
          ctaBorder: 'rgba(15, 23, 42, 0.12)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.30), 0 8px 20px -6px rgba(37, 99, 235, 0.34)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(37, 99, 235, 0.10)',
          tintedCtaText: '#1E40AF',
          tintedCtaBorder: 'rgba(37, 99, 235, 0.28)',

          accentPillBg: 'rgba(37, 99, 235, 0.10)',
          accentPillText: '#1E40AF',
          accentPillBorder: 'rgba(37, 99, 235, 0.26)',

          statusSuccess: {
            hex: '#059669',
            rgb: '5, 150, 105',
            bg: 'rgba(16, 185, 129, 0.13)',
            text: '#064E3B',
            border: 'rgba(5, 150, 105, 0.34)',
          },
          statusWarning: {
            hex: '#D97706',
            rgb: '217, 119, 6',
            bg: 'rgba(245, 158, 11, 0.14)',
            text: '#78350F',
            border: 'rgba(217, 119, 6, 0.36)',
          },
          statusDanger: {
            hex: '#E11D48',
            rgb: '225, 29, 72',
            bg: 'rgba(244, 63, 94, 0.12)',
            text: '#881337',
            border: 'rgba(225, 29, 72, 0.34)',
          },
          statusInfo: {
            hex: '#2563EB',
            rgb: '37, 99, 235',
            bg: 'rgba(37, 99, 235, 0.10)',
            text: '#1E40AF',
            border: 'rgba(37, 99, 235, 0.28)',
          },

          chartGrid: 'rgba(15, 23, 42, 0.09)',
          chartAxis: '#475569',
          scrollbarThumb: 'rgba(15, 23, 42, 0.22)',
          scrollbarThumbHover: 'rgba(15, 23, 42, 0.38)',
          brandMarkShadow: 'drop-shadow(0 6px 14px rgba(37, 99, 235, 0.28))',
        },
      },
    },
  },

  glassmorphism: {
    id: 'glassmorphism',
    label: 'Glassmorphism',
    shortLabel: 'Glassmorphism',
    materialBadge: 'Frosted glass and light',
    description:
      'Disciplined translucent glass hierarchy with calibrated frost, fine specular edge hairlines, soft depth, and crisp solid telemetry fallbacks.',
    appearances: {
      dark: {
        themeId: 'glassmorphism',
        appearance: 'dark',
        isGlassTheme: true,
        materials: {
          ambient: {
            canvasBase: '#050B1A',
            canvasSecondary: '#07142E',
            canvasElevated: '#0E2044',
            gradient:
              'radial-gradient(46% 36% at 14% 3%, rgba(218, 168, 92, 0.13) 0%, rgba(218, 168, 92, 0) 68%), radial-gradient(64% 56% at 88% 48%, rgba(29, 92, 238, 0.42) 0%, rgba(9, 34, 112, 0.22) 48%, rgba(5, 11, 26, 0) 76%), radial-gradient(56% 48% at 56% 12%, rgba(37, 99, 235, 0.28) 0%, rgba(5, 11, 26, 0) 70%), radial-gradient(60% 52% at 90% 94%, rgba(14, 116, 204, 0.26) 0%, rgba(5, 11, 26, 0) 72%), linear-gradient(132deg, #050B1A 0%, #06122C 42%, #081D52 72%, #051636 100%)',
          },
          subtle: {
            bg: 'rgba(7, 16, 36, 0.56)',
            border: 'rgba(154, 194, 250, 0.16)',
            blur: 'none',
            shadow:
              'inset 0 1px 2px rgba(2, 6, 23, 0.36), inset 0 0 0 1px rgba(255, 255, 255, 0.04)',
          },
          standard: {
            bg: 'rgba(17, 31, 66, 0.46)',
            hoverBg: 'rgba(26, 45, 90, 0.54)',
            border: 'rgba(190, 216, 255, 0.13)',
            hoverBorder: 'rgba(var(--nexus-accent-rgb), 0.52)',
            blur: 'none',
            shadow:
              '0 18px 40px -14px rgba(2, 6, 23, 0.66), 0 2px 8px rgba(2, 6, 23, 0.28), inset 0 1px 0 0 rgba(232, 244, 255, 0.21)',
            hoverShadow:
              '0 22px 46px -12px rgba(2, 6, 23, 0.76), 0 4px 12px rgba(2, 6, 23, 0.34), inset 0 1px 0 0 rgba(255, 248, 232, 0.26)',
          },
          elevated: {
            bg: 'rgba(10, 22, 52, 0.52)',
            border: 'rgba(190, 216, 255, 0.13)',
            blur: 'blur(34px) saturate(155%)',
            shadow:
              '0 22px 48px -14px rgba(2, 6, 23, 0.76), inset 0 1px 0 0 rgba(232, 244, 255, 0.18)',
          },
          floating: {
            bg: 'rgba(16, 30, 66, 0.72)',
            border: 'rgba(200, 224, 255, 0.16)',
            blur: 'blur(44px) saturate(160%)',
            shadow:
              '0 28px 60px -14px rgba(2, 6, 23, 0.86), 0 4px 14px rgba(2, 6, 23, 0.38), inset 0 1px 0 0 rgba(236, 246, 255, 0.24)',
            backdropScrim: 'rgba(3, 8, 22, 0.46)',
          },
          interactive: {
            bg: 'rgba(7, 15, 34, 0.62)',
            hoverBg: 'rgba(186, 214, 255, 0.15)',
            activeBg: 'rgba(186, 214, 255, 0.23)',
            border: 'rgba(165, 198, 245, 0.18)',
            blur: 'none',
            activePillBg:
              'linear-gradient(135deg, rgba(37, 99, 235, 0.46) 0%, rgba(var(--nexus-accent-rgb), 0.28) 74%, rgba(217, 169, 91, 0.18) 100%)',
            activePillBorder: 'rgba(var(--nexus-accent-rgb), 0.56)',
            activePillShadow:
              'inset 0 1px 0 0 rgba(255, 248, 228, 0.28), 0 8px 20px -6px rgba(var(--nexus-accent-rgb), 0.36)',
          },
          solidFallback: {
            bg: '#091326',
            elevatedBg: '#0F1E3A',
            subtleBg: '#070F1F',
            inputBg: 'rgba(3, 9, 26, 0.46)',
            codeBg: '#060D1C',
            codeHeaderBg: '#0D1B36',
            border: 'rgba(182, 214, 255, 0.20)',
            hoverBorder: 'rgba(var(--nexus-accent-rgb), 0.48)',
            shadow:
              '0 14px 30px -10px rgba(2, 6, 23, 0.62), inset 0 1px 0 0 rgba(232, 244, 255, 0.10)',
            elevatedShadow:
              '0 18px 38px -10px rgba(2, 6, 23, 0.74), inset 0 1px 0 0 rgba(232, 244, 255, 0.14)',
          },
        },
        semantic: {
          textPrimary: '#F8FAFC',
          textSecondary: '#D8E3F2',
          textMuted: '#B7C6DD',
          textSubtle: '#92A5C2',
          textOnPrimary: '#FFFFFF',
          textCode: '#E6EFFB',

          royalHex: '#2563EB',
          royalRgb: '37, 99, 235',
          defaultAccentHex: '#38BDF8',
          defaultAccentRgb: '56, 189, 248',
          useThemeNativeAccentByDefault: false,

          ctaGradient:
            'linear-gradient(180deg, #196FE6 0%, #0A5BD3 100%)',
          ctaBorder: 'rgba(255, 255, 255, 0.30)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.38), 0 10px 24px -6px rgba(var(--nexus-accent-rgb), 0.44)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(var(--nexus-accent-rgb), 0.16)',
          tintedCtaText: '#7DD3FC',
          tintedCtaBorder: 'rgba(var(--nexus-accent-rgb), 0.36)',

          accentPillBg: 'rgba(var(--nexus-accent-rgb), 0.16)',
          accentPillText: '#7DD3FC',
          accentPillBorder: 'rgba(var(--nexus-accent-rgb), 0.34)',

          statusSuccess: {
            hex: '#34D399',
            rgb: '52, 211, 153',
            bg: 'rgba(16, 185, 129, 0.16)',
            text: '#34D399',
            border: 'rgba(52, 211, 153, 0.36)',
          },
          statusWarning: {
            hex: '#FBBF24',
            rgb: '251, 191, 36',
            bg: 'rgba(245, 158, 11, 0.16)',
            text: '#FBBF24',
            border: 'rgba(251, 191, 36, 0.36)',
          },
          statusDanger: {
            hex: '#FB7185',
            rgb: '251, 113, 133',
            bg: 'rgba(244, 63, 94, 0.16)',
            text: '#FB7185',
            border: 'rgba(251, 113, 133, 0.36)',
          },
          statusInfo: {
            hex: '#60A5FA',
            rgb: '96, 165, 250',
            bg: 'rgba(59, 130, 246, 0.16)',
            text: '#93C5FD',
            border: 'rgba(96, 165, 250, 0.36)',
          },

          chartGrid: 'rgba(186, 214, 255, 0.13)',
          chartAxis: '#9FB2CC',
          scrollbarThumb: 'rgba(186, 214, 255, 0.26)',
          scrollbarThumbHover: 'rgba(186, 214, 255, 0.44)',
          brandMarkShadow: 'drop-shadow(0 6px 16px rgba(37, 99, 235, 0.48))',
        },
      },
      light: {
        themeId: 'glassmorphism',
        appearance: 'light',
        isGlassTheme: true,
        materials: {
          ambient: {
            canvasBase: '#E4EDF8',
            canvasSecondary: '#D8E5F5',
            canvasElevated: '#F6FAFF',
            gradient:
              'radial-gradient(56% 46% at 12% 8%, rgba(37, 99, 235, 0.14), transparent 66%), radial-gradient(48% 42% at 88% 12%, rgba(14, 165, 233, 0.13), transparent 64%), radial-gradient(50% 44% at 50% 96%, rgba(99, 102, 241, 0.09), transparent 70%), linear-gradient(155deg, #E8F0FA 0%, #DCE8F7 52%, #E5EEF9 100%)',
          },
          subtle: {
            bg: 'rgba(225, 236, 249, 0.64)',
            border: 'rgba(15, 23, 42, 0.09)',
            blur: 'none',
            shadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.05)',
          },
          standard: {
            bg: 'rgba(255, 255, 255, 0.54)',
            hoverBg: 'rgba(255, 255, 255, 0.70)',
            border: 'rgba(15, 23, 42, 0.10)',
            hoverBorder: 'rgba(37, 99, 235, 0.38)',
            blur: 'none',
            shadow:
              '0 14px 32px -12px rgba(15, 23, 42, 0.09), 0 1px 3px rgba(15, 23, 42, 0.04), inset 0 1px 0 0 rgba(255, 255, 255, 0.94)',
            hoverShadow:
              '0 18px 38px -10px rgba(15, 23, 42, 0.13), 0 2px 6px rgba(15, 23, 42, 0.05), inset 0 1px 0 0 rgba(255, 255, 255, 0.98)',
          },
          elevated: {
            bg: 'rgba(248, 251, 255, 0.58)',
            border: 'rgba(15, 23, 42, 0.11)',
            blur: 'blur(34px) saturate(190%)',
            shadow:
              '0 16px 36px -12px rgba(15, 23, 42, 0.10), inset 0 1px 0 0 rgba(255, 255, 255, 0.95)',
          },
          floating: {
            bg: 'rgba(255, 255, 255, 0.84)',
            border: 'rgba(15, 23, 42, 0.14)',
            blur: 'blur(44px) saturate(200%)',
            shadow:
              '0 26px 56px -14px rgba(15, 23, 42, 0.18), 0 3px 10px rgba(15, 23, 42, 0.06), inset 0 1px 0 0 #FFFFFF',
            backdropScrim: 'rgba(30, 52, 92, 0.16)',
          },
          interactive: {
            bg: 'rgba(220, 232, 247, 0.76)',
            hoverBg: 'rgba(15, 23, 42, 0.07)',
            activeBg: 'rgba(15, 23, 42, 0.12)',
            border: 'rgba(15, 23, 42, 0.10)',
            blur: 'none',
            activePillBg: 'color-mix(in srgb, var(--nexus-accent) 15%, #ffffff)',
            activePillBorder: 'rgba(37, 99, 235, 0.30)',
            activePillShadow:
              'inset 0 1px 0 0 #FFFFFF, 0 4px 12px -4px rgba(15, 23, 42, 0.12)',
          },
          solidFallback: {
            bg: '#F8FBFF',
            elevatedBg: '#FFFFFF',
            subtleBg: '#EDF3FB',
            inputBg: 'rgba(255, 255, 255, 0.66)',
            codeBg: '#F4F8FD',
            codeHeaderBg: '#E7EFFA',
            border: 'rgba(15, 23, 42, 0.12)',
            hoverBorder: 'rgba(37, 99, 235, 0.40)',
            shadow:
              '0 8px 22px -8px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.04)',
            elevatedShadow:
              '0 14px 32px -10px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.05)',
          },
        },
        semantic: {
          textPrimary: '#0B1324',
          textSecondary: '#28364D',
          textMuted: '#3E4F69',
          textSubtle: '#64748B',
          textOnPrimary: '#FFFFFF',
          textCode: '#0F172A',

          royalHex: '#2563EB',
          royalRgb: '37, 99, 235',
          defaultAccentHex: '#38BDF8',
          defaultAccentRgb: '56, 189, 248',
          useThemeNativeAccentByDefault: false,

          ctaGradient:
            'linear-gradient(180deg, #196FE6 0%, #0A5BD3 100%)',
          ctaBorder: 'rgba(255, 255, 255, 0.42)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.38), 0 8px 20px -6px rgba(37, 99, 235, 0.34)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(37, 99, 235, 0.11)',
          tintedCtaText: '#1E40AF',
          tintedCtaBorder: 'rgba(37, 99, 235, 0.28)',

          accentPillBg: 'rgba(37, 99, 235, 0.11)',
          accentPillText: '#1E40AF',
          accentPillBorder: 'rgba(37, 99, 235, 0.28)',

          statusSuccess: {
            hex: '#059669',
            rgb: '5, 150, 105',
            bg: 'rgba(16, 185, 129, 0.14)',
            text: '#064E3B',
            border: 'rgba(5, 150, 105, 0.34)',
          },
          statusWarning: {
            hex: '#D97706',
            rgb: '217, 119, 6',
            bg: 'rgba(245, 158, 11, 0.15)',
            text: '#78350F',
            border: 'rgba(217, 119, 6, 0.36)',
          },
          statusDanger: {
            hex: '#E11D48',
            rgb: '225, 29, 72',
            bg: 'rgba(244, 63, 94, 0.13)',
            text: '#881337',
            border: 'rgba(225, 29, 72, 0.34)',
          },
          statusInfo: {
            hex: '#2563EB',
            rgb: '37, 99, 235',
            bg: 'rgba(37, 99, 235, 0.11)',
            text: '#1E40AF',
            border: 'rgba(37, 99, 235, 0.28)',
          },

          chartGrid: 'rgba(15, 23, 42, 0.09)',
          chartAxis: '#475873',
          scrollbarThumb: 'rgba(15, 23, 42, 0.22)',
          scrollbarThumbHover: 'rgba(15, 23, 42, 0.38)',
          brandMarkShadow: 'drop-shadow(0 6px 14px rgba(37, 99, 235, 0.28))',
        },
      },
    },
  },

  gold: {
    id: 'gold',
    label: 'Gold Sovereign',
    shortLabel: 'Gold',
    materialBadge: 'Warm and matte',
    description:
      'Non-glass architectural matte surfaces with brushed champagne-aurum accents in Dark and warm parchment-bronze precision in Light.',
    appearances: {
      dark: {
        themeId: 'gold',
        appearance: 'dark',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#0C0A08',
            canvasSecondary: '#14100C',
            canvasElevated: '#1C1711',
            gradient:
              'radial-gradient(60% 48% at 14% 8%, rgba(212, 168, 83, 0.13), transparent 66%), radial-gradient(50% 44% at 88% 12%, rgba(180, 130, 46, 0.10), transparent 66%), linear-gradient(160deg, #0C0A08 0%, #14100C 100%)',
          },
          subtle: {
            bg: '#110E09',
            border: 'rgba(218, 182, 110, 0.14)',
            blur: 'none',
            shadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.42)',
          },
          standard: {
            bg: '#18140E',
            hoverBg: '#211B13',
            border: 'rgba(218, 182, 110, 0.18)',
            hoverBorder: 'rgba(212, 168, 83, 0.46)',
            blur: 'none',
            shadow:
              '0 14px 30px -12px rgba(0, 0, 0, 0.74), 0 2px 6px rgba(0, 0, 0, 0.34), inset 0 1px 0 0 rgba(255, 236, 195, 0.06)',
            hoverShadow:
              '0 20px 42px -12px rgba(0, 0, 0, 0.84), 0 4px 10px rgba(0, 0, 0, 0.40), inset 0 1px 0 0 rgba(255, 236, 195, 0.10)',
          },
          elevated: {
            bg: '#13100B',
            border: 'rgba(218, 182, 110, 0.19)',
            blur: 'none',
            shadow:
              '0 18px 42px -14px rgba(0, 0, 0, 0.78), inset 0 1px 0 0 rgba(255, 236, 195, 0.06)',
          },
          floating: {
            bg: '#201A13',
            border: 'rgba(218, 182, 110, 0.28)',
            blur: 'none',
            shadow:
              '0 26px 58px -12px rgba(0, 0, 0, 0.88), 0 4px 14px rgba(0, 0, 0, 0.42), inset 0 1px 0 0 rgba(255, 236, 195, 0.10)',
            backdropScrim: 'rgba(6, 5, 3, 0.74)',
          },
          interactive: {
            bg: '#100D09',
            hoverBg: 'rgba(218, 182, 110, 0.13)',
            activeBg: 'rgba(218, 182, 110, 0.20)',
            border: 'rgba(218, 182, 110, 0.18)',
            blur: 'none',
            activePillBg:
              'linear-gradient(135deg, rgba(184, 134, 45, 0.30) 0%, rgba(212, 168, 83, 0.20) 100%)',
            activePillBorder: 'rgba(212, 168, 83, 0.48)',
            activePillShadow:
              'inset 0 1px 0 0 rgba(255, 242, 214, 0.16), 0 6px 16px -6px rgba(184, 134, 45, 0.28)',
          },
          solidFallback: {
            bg: '#17130E',
            elevatedBg: '#201A13',
            subtleBg: '#120E0A',
            inputBg: '#100D09',
            codeBg: '#0E0B08',
            codeHeaderBg: '#1A150F',
            border: 'rgba(218, 182, 110, 0.17)',
            hoverBorder: 'rgba(212, 168, 83, 0.46)',
            shadow:
              '0 12px 28px -10px rgba(0, 0, 0, 0.72), inset 0 1px 0 0 rgba(255, 236, 195, 0.05)',
            elevatedShadow:
              '0 20px 40px -12px rgba(0, 0, 0, 0.82), inset 0 1px 0 0 rgba(255, 236, 195, 0.09)',
          },
        },
        semantic: {
          textPrimary: '#FAF7F0',
          textSecondary: '#D8D0C3',
          textMuted: '#B3A897',
          textSubtle: '#786E5F',
          textOnPrimary: '#140F08',
          textCode: '#F3EDE2',

          royalHex: '#B8862D',
          royalRgb: '184, 134, 45',
          defaultAccentHex: '#D4A853',
          defaultAccentRgb: '212, 168, 83',
          useThemeNativeAccentByDefault: true,

          ctaGradient:
            'linear-gradient(135deg, #C69334 0%, #DFB660 55%, #B88428 100%)',
          ctaBorder: 'rgba(255, 246, 224, 0.34)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 250, 235, 0.42), 0 8px 22px -6px rgba(212, 168, 83, 0.38)',
          ctaText: '#161109',

          tintedCtaBg: 'rgba(212, 168, 83, 0.15)',
          tintedCtaText: '#E7C173',
          tintedCtaBorder: 'rgba(212, 168, 83, 0.36)',

          accentPillBg: 'rgba(212, 168, 83, 0.15)',
          accentPillText: '#E7C173',
          accentPillBorder: 'rgba(212, 168, 83, 0.34)',

          statusSuccess: {
            hex: '#34D399',
            rgb: '52, 211, 153',
            bg: 'rgba(16, 185, 129, 0.14)',
            text: '#4ADE80',
            border: 'rgba(52, 211, 153, 0.34)',
          },
          statusWarning: {
            hex: '#FBBF24',
            rgb: '251, 191, 36',
            bg: 'rgba(245, 158, 11, 0.15)',
            text: '#FCD34D',
            border: 'rgba(251, 191, 36, 0.36)',
          },
          statusDanger: {
            hex: '#FB7185',
            rgb: '251, 113, 133',
            bg: 'rgba(244, 63, 94, 0.15)',
            text: '#FDA4AF',
            border: 'rgba(251, 113, 133, 0.36)',
          },
          statusInfo: {
            hex: '#D4A853',
            rgb: '212, 168, 83',
            bg: 'rgba(212, 168, 83, 0.15)',
            text: '#E7C173',
            border: 'rgba(212, 168, 83, 0.34)',
          },

          chartGrid: 'rgba(218, 182, 110, 0.12)',
          chartAxis: '#A39887',
          scrollbarThumb: 'rgba(218, 182, 110, 0.24)',
          scrollbarThumbHover: 'rgba(218, 182, 110, 0.42)',
          brandMarkShadow: 'drop-shadow(0 6px 14px rgba(28, 99, 242, 0.38))',
        },
      },
      light: {
        themeId: 'gold',
        appearance: 'light',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#F5F0E6',
            canvasSecondary: '#ECE4D4',
            canvasElevated: '#FDFBF7',
            gradient:
              'radial-gradient(60% 48% at 12% 8%, rgba(180, 128, 34, 0.09), transparent 66%), radial-gradient(48% 42% at 88% 10%, rgba(154, 107, 18, 0.07), transparent 66%), linear-gradient(160deg, #F6F2E9 0%, #EDE5D6 100%)',
          },
          subtle: {
            bg: '#EDE6D7',
            border: 'rgba(68, 50, 20, 0.12)',
            blur: 'none',
            shadow: 'inset 0 1px 2px rgba(56, 40, 14, 0.05)',
          },
          standard: {
            bg: '#FDFBF7',
            hoverBg: '#F8F3E8',
            border: 'rgba(68, 50, 20, 0.13)',
            hoverBorder: 'rgba(154, 107, 18, 0.42)',
            blur: 'none',
            shadow:
              '0 10px 26px -10px rgba(56, 40, 14, 0.09), 0 1px 3px rgba(56, 40, 14, 0.05)',
            hoverShadow:
              '0 16px 34px -10px rgba(56, 40, 14, 0.13), 0 2px 6px rgba(56, 40, 14, 0.06)',
          },
          elevated: {
            bg: '#F8F3E8',
            border: 'rgba(68, 50, 20, 0.14)',
            blur: 'none',
            shadow: '0 12px 28px -10px rgba(56, 40, 14, 0.09)',
          },
          floating: {
            bg: '#FFFDF9',
            border: 'rgba(68, 50, 20, 0.18)',
            blur: 'none',
            shadow:
              '0 24px 52px -12px rgba(42, 30, 10, 0.20), 0 3px 10px rgba(42, 30, 10, 0.07)',
            backdropScrim: 'rgba(32, 23, 9, 0.42)',
          },
          interactive: {
            bg: '#EFE9DC',
            hoverBg: 'rgba(68, 50, 20, 0.07)',
            activeBg: 'rgba(68, 50, 20, 0.12)',
            border: 'rgba(68, 50, 20, 0.13)',
            blur: 'none',
            activePillBg:
              'linear-gradient(135deg, rgba(154, 107, 18, 0.15) 0%, rgba(184, 134, 45, 0.14) 100%)',
            activePillBorder: 'rgba(146, 98, 14, 0.36)',
            activePillShadow:
              'inset 0 1px 0 0 rgba(255, 255, 255, 0.85), 0 4px 12px -4px rgba(146, 98, 14, 0.16)',
          },
          solidFallback: {
            bg: '#FDFBF7',
            elevatedBg: '#F8F3E8',
            subtleBg: '#EFE9DC',
            inputBg: '#FFFFFF',
            codeBg: '#F6F1E6',
            codeHeaderBg: '#EAE2D2',
            border: 'rgba(68, 50, 20, 0.14)',
            hoverBorder: 'rgba(154, 107, 18, 0.42)',
            shadow:
              '0 8px 22px -8px rgba(56, 40, 14, 0.08), 0 1px 2px rgba(56, 40, 14, 0.05)',
            elevatedShadow:
              '0 16px 34px -10px rgba(56, 40, 14, 0.13), 0 2px 6px rgba(56, 40, 14, 0.06)',
          },
        },
        semantic: {
          textPrimary: '#1B1712',
          textSecondary: '#433B30',
          textMuted: '#665A4A',
          textSubtle: '#7D705E',
          textOnPrimary: '#FFFFFF',
          textCode: '#1F1A14',

          royalHex: '#8C5E0E',
          royalRgb: '140, 94, 14',
          defaultAccentHex: '#9A6B12',
          defaultAccentRgb: '154, 107, 18',
          useThemeNativeAccentByDefault: true,

          ctaGradient:
            'linear-gradient(135deg, #6E4808 0%, #7C520A 55%, #85580C 100%)',
          ctaBorder: 'rgba(56, 38, 8, 0.22)',
          ctaShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 8px 20px -6px rgba(140, 94, 14, 0.30)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(154, 107, 18, 0.11)',
          tintedCtaText: '#6E4808',
          tintedCtaBorder: 'rgba(154, 107, 18, 0.30)',

          accentPillBg: 'rgba(154, 107, 18, 0.11)',
          accentPillText: '#6E4808',
          accentPillBorder: 'rgba(154, 107, 18, 0.28)',

          statusSuccess: {
            hex: '#047857',
            rgb: '4, 120, 87',
            bg: 'rgba(5, 150, 105, 0.12)',
            text: '#064E3B',
            border: 'rgba(5, 150, 105, 0.32)',
          },
          statusWarning: {
            hex: '#B45309',
            rgb: '180, 83, 9',
            bg: 'rgba(217, 119, 6, 0.13)',
            text: '#78350F',
            border: 'rgba(180, 83, 9, 0.34)',
          },
          statusDanger: {
            hex: '#BE123C',
            rgb: '190, 18, 60',
            bg: 'rgba(225, 29, 72, 0.11)',
            text: '#881337',
            border: 'rgba(190, 18, 60, 0.32)',
          },
          statusInfo: {
            hex: '#8C5E0E',
            rgb: '140, 94, 14',
            bg: 'rgba(154, 107, 18, 0.11)',
            text: '#6E4808',
            border: 'rgba(154, 107, 18, 0.28)',
          },

          chartGrid: 'rgba(68, 50, 20, 0.10)',
          chartAxis: '#665A4A',
          scrollbarThumb: 'rgba(68, 50, 20, 0.22)',
          scrollbarThumbHover: 'rgba(68, 50, 20, 0.38)',
          brandMarkShadow: 'drop-shadow(0 6px 14px rgba(37, 99, 235, 0.24))',
        },
      },
    },
  },
  classic: {
    id: 'classic',
    label: 'Apple Classic',
    shortLabel: 'Apple Classic',
    materialBadge: 'Like a Mac app',
    description:
      'The look of a Mac app: system greys, the blue of macOS, line icons in the sidebar, the three window buttons, flat cards with hairline borders.',
    appearances: {
      dark: {
        themeId: 'classic',
        appearance: 'dark',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#1C1C1E',
            canvasSecondary: '#161618',
            canvasElevated: '#232325',
            gradient: 'linear-gradient(180deg, #1C1C1E 0%, #161618 100%)',
          },
          subtle: { bg: '#202022', border: 'rgba(255, 255, 255, 0.09)', blur: 'none', shadow: 'none' },
          standard: {
            bg: '#2A2A2C',
            hoverBg: '#313133',
            border: 'rgba(255, 255, 255, 0.09)',
            hoverBorder: 'rgba(255, 255, 255, 0.09)',
            blur: 'none',
            shadow: '0 1px 2px rgba(0, 0, 0, 0.32), 0 8px 24px -12px rgba(0, 0, 0, 0.55)',
            hoverShadow: '0 2px 4px rgba(0, 0, 0, 0.36), 0 12px 30px -12px rgba(0, 0, 0, 0.6)',
          },
          elevated: { bg: 'rgba(40, 40, 42, 0.86)', border: 'rgba(255, 255, 255, 0.09)', blur: 'blur(30px) saturate(180%)', shadow: '0 1px 2px rgba(0, 0, 0, 0.32), 0 8px 24px -12px rgba(0, 0, 0, 0.55)' },
          floating: {
            bg: '#2C2C2E',
            border: 'rgba(255, 255, 255, 0.09)',
            blur: 'none',
            shadow: '0 0 0 0.5px rgba(255, 255, 255, 0.09), 0 22px 48px -12px rgba(0, 0, 0, 0.6)',
            backdropScrim: 'rgba(0, 0, 0, 0.5)',
          },
          interactive: {
            bg: 'rgba(255, 255, 255, 0.1)',
            hoverBg: 'rgba(255, 255, 255, 0.07)',
            activeBg: 'rgba(255, 255, 255, 0.12)',
            border: 'rgba(255, 255, 255, 0.08)',
            blur: 'none',
            activePillBg: '#3A3A3C',
            activePillBorder: 'rgba(255, 255, 255, 0.08)',
            activePillShadow: '0 1px 2px rgba(0, 0, 0, 0.4), 0 0 0 0.5px rgba(255, 255, 255, 0.09)',
          },
          solidFallback: {
            bg: '#2A2A2C',
            elevatedBg: '#2C2C2E',
            subtleBg: '#202022',
            inputBg: '#1A1A1C',
            codeBg: '#141416',
            codeHeaderBg: '#222224',
            border: 'rgba(255, 255, 255, 0.09)',
            hoverBorder: 'rgba(10, 132, 255, 0.55)',
            shadow: '0 1px 2px rgba(0, 0, 0, 0.32), 0 8px 24px -12px rgba(0, 0, 0, 0.55)',
            elevatedShadow: '0 2px 4px rgba(0, 0, 0, 0.36), 0 12px 30px -12px rgba(0, 0, 0, 0.6)',
          },
        },
        semantic: {
          textPrimary: '#F5F5F7',
          textSecondary: '#C7C7CC',
          textMuted: '#B4B4BA',
          textSubtle: '#636366',
          textOnPrimary: '#FFFFFF',
          textCode: '#F2F2F7',

          royalHex: '#0A84FF',
          royalRgb: '10, 132, 255',
          defaultAccentHex: '#0A84FF',
          defaultAccentRgb: '10, 132, 255',
          useThemeNativeAccentByDefault: true,

          ctaGradient: 'linear-gradient(180deg, #0974DF 0%, #0872DB 100%)',
          ctaBorder: 'rgba(0, 0, 0, 0)',
          ctaShadow: '0 1px 2px rgba(0, 0, 0, 0.3)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(10, 132, 255, 0.16)',
          tintedCtaText: '#409CFF',
          tintedCtaBorder: 'rgba(10, 132, 255, 0)',

          accentPillBg: 'rgba(10, 132, 255, 0.16)',
          accentPillText: '#409CFF',
          accentPillBorder: 'rgba(10, 132, 255, 0)',

          statusSuccess: { hex: '#30D158', rgb: '48, 209, 88', bg: 'rgba(48, 209, 88, 0.14)', text: '#30D158', border: 'rgba(48, 209, 88, 0.34)' },
          statusWarning: { hex: '#FF9F0A', rgb: '255, 159, 10', bg: 'rgba(255, 159, 10, 0.14)', text: '#FFB340', border: 'rgba(255, 159, 10, 0.34)' },
          statusDanger: { hex: '#FF453A', rgb: '255, 69, 58', bg: 'rgba(255, 69, 58, 0.14)', text: '#FF6961', border: 'rgba(255, 69, 58, 0.34)' },
          statusInfo: { hex: '#0A84FF', rgb: '10, 132, 255', bg: 'rgba(10, 132, 255, 0.14)', text: '#409CFF', border: 'rgba(10, 132, 255, 0.34)' },

          chartGrid: 'rgba(255, 255, 255, 0.07)',
          chartAxis: '#8E8E93',
          scrollbarThumb: 'rgba(255, 255, 255, 0.22)',
          scrollbarThumbHover: 'rgba(255, 255, 255, 0.36)',
          brandMarkShadow: 'drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4))',
        },
      },
      light: {
        themeId: 'classic',
        appearance: 'light',
        isGlassTheme: false,
        materials: {
          ambient: {
            canvasBase: '#F5F5F7',
            canvasSecondary: '#EFEFF2',
            canvasElevated: '#FFFFFF',
            gradient: 'linear-gradient(180deg, #F5F5F7 0%, #EFEFF2 100%)',
          },
          subtle: { bg: '#F0F0F3', border: 'rgba(0, 0, 0, 0.08)', blur: 'none', shadow: 'none' },
          standard: {
            bg: '#FFFFFF',
            hoverBg: '#FAFAFC',
            border: 'rgba(0, 0, 0, 0.08)',
            hoverBorder: 'rgba(0, 0, 0, 0.08)',
            blur: 'none',
            shadow: '0 1px 2px rgba(0, 0, 0, 0.05), 0 6px 18px -10px rgba(0, 0, 0, 0.12)',
            hoverShadow: '0 2px 4px rgba(0, 0, 0, 0.06), 0 10px 26px -10px rgba(0, 0, 0, 0.16)',
          },
          elevated: { bg: 'rgba(236, 236, 240, 0.82)', border: 'rgba(0, 0, 0, 0.08)', blur: 'blur(30px) saturate(180%)', shadow: '0 1px 2px rgba(0, 0, 0, 0.05), 0 6px 18px -10px rgba(0, 0, 0, 0.12)' },
          floating: {
            bg: '#FFFFFF',
            border: 'rgba(0, 0, 0, 0.08)',
            blur: 'none',
            shadow: '0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 22px 48px -12px rgba(0, 0, 0, 0.22)',
            backdropScrim: 'rgba(0, 0, 0, 0.22)',
          },
          interactive: {
            bg: 'rgba(0, 0, 0, 0.07)',
            hoverBg: 'rgba(0, 0, 0, 0.045)',
            activeBg: 'rgba(0, 0, 0, 0.08)',
            border: 'rgba(0, 0, 0, 0.05)',
            blur: 'none',
            activePillBg: '#E5E5EA', // on white cards; the pill of a bar is white by itself (shell.css)
            activePillBorder: 'rgba(0, 0, 0, 0.05)',
            activePillShadow: '0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.08)',
          },
          solidFallback: {
            bg: '#FFFFFF',
            elevatedBg: '#FFFFFF',
            subtleBg: '#F0F0F3',
            inputBg: '#FFFFFF',
            codeBg: '#F5F5F7',
            codeHeaderBg: '#EBEBEF',
            border: 'rgba(0, 0, 0, 0.08)',
            hoverBorder: 'rgba(0, 122, 255, 0.45)',
            shadow: '0 1px 2px rgba(0, 0, 0, 0.05), 0 6px 18px -10px rgba(0, 0, 0, 0.12)',
            elevatedShadow: '0 2px 4px rgba(0, 0, 0, 0.06), 0 10px 26px -10px rgba(0, 0, 0, 0.16)',
          },
        },
        semantic: {
          textPrimary: '#1D1D1F',
          textSecondary: '#3A3A3C',
          textMuted: '#5C5C61',
          textSubtle: '#AEAEB2',
          textOnPrimary: '#FFFFFF',
          textCode: '#1D1D1F',

          royalHex: '#007AFF',
          royalRgb: '0, 122, 255',
          defaultAccentHex: '#007AFF',
          defaultAccentRgb: '0, 122, 255',
          useThemeNativeAccentByDefault: true,

          // White text on it reads at 4.6:1 (the blue of the accent gives 4.0).
          ctaGradient: 'linear-gradient(180deg, #0071EC 0%, #006FE8 100%)',
          ctaBorder: 'rgba(0, 0, 0, 0)',
          ctaShadow: '0 1px 2px rgba(0, 0, 0, 0.12)',
          ctaText: '#FFFFFF',

          tintedCtaBg: 'rgba(0, 122, 255, 0.1)',
          tintedCtaText: '#0062CC',
          tintedCtaBorder: 'rgba(0, 122, 255, 0)',

          accentPillBg: 'rgba(0, 122, 255, 0.1)',
          accentPillText: '#0062CC',
          accentPillBorder: 'rgba(0, 122, 255, 0)',

          statusSuccess: { hex: '#28A745', rgb: '40, 167, 69', bg: 'rgba(40, 167, 69, 0.1)', text: '#177032', border: 'rgba(40, 167, 69, 0.28)' },
          statusWarning: { hex: '#FF9500', rgb: '255, 149, 0', bg: 'rgba(255, 149, 0, 0.1)', text: '#8F5400', border: 'rgba(255, 149, 0, 0.28)' },
          statusDanger: { hex: '#FF3B30', rgb: '255, 59, 48', bg: 'rgba(255, 59, 48, 0.1)', text: '#D70015', border: 'rgba(255, 59, 48, 0.28)' },
          statusInfo: { hex: '#007AFF', rgb: '0, 122, 255', bg: 'rgba(0, 122, 255, 0.1)', text: '#0062CC', border: 'rgba(0, 122, 255, 0.28)' },

          chartGrid: 'rgba(0, 0, 0, 0.07)',
          chartAxis: '#6E6E73',
          scrollbarThumb: 'rgba(0, 0, 0, 0.2)',
          scrollbarThumbHover: 'rgba(0, 0, 0, 0.34)',
          brandMarkShadow: 'drop-shadow(0 2px 6px rgba(0, 0, 0, 0.14))',
        },
      },
    },
  },
};

/**
 * r43: colours of the live charts and rings. One hue per resource, the same one
 * everywhere, checked for colour-blind separation and for contrast on the card
 * surface of each theme. They do not follow the accent colour: an accent close
 * to another resource made two lines look the same.
 */
interface VizPalette {
  cpu: string;
  gpu: string;
  ram: string;
  disk: string;
  down: string;
  up: string;
}
const VIZ_BLUE: Record<AppearanceMode, VizPalette> = {
  dark: { cpu: '#338ced', gpu: '#e76624', ram: '#00a888', disk: '#d28e05', down: '#338ced', up: '#e24d8b' },
  light: { cpu: '#1f74d8', gpu: '#d9571a', ram: '#008f73', disk: '#b87a00', down: '#1f74d8', up: '#c93a77' },
};
/** The system colours of macOS, for Apple Classic. */
const VIZ_APPLE: Record<AppearanceMode, VizPalette> = {
  dark: { cpu: '#0A84FF', gpu: '#FF9F0A', ram: '#30D158', disk: '#FFD60A', down: '#0A84FF', up: '#FF375F' },
  light: { cpu: '#007AFF', gpu: '#FF9500', ram: '#28A745', disk: '#E6A800', down: '#007AFF', up: '#FF2D55' },
};
const VIZ_GOLD: Record<AppearanceMode, VizPalette> = {
  dark: { cpu: '#c08c28', gpu: '#7e97e6', ram: '#2fa37a', disk: '#d9704a', down: '#c08c28', up: '#7e97e6' },
  light: { cpu: '#9a6812', gpu: '#4f66c4', ram: '#0b7f5c', disk: '#c24a22', down: '#9a6812', up: '#4f66c4' },
};

export interface ResolvedThemeVariableMap {
  themeId: ThemeId;
  appearance: AppearanceMode;
  isGlassTheme: boolean;
  cssVars: Record<string, string>;
}

export function resolveThemeVariables(
  settings: Pick<AppSettings, 'theme_id' | 'theme' | 'accent_color'>
): ResolvedThemeVariableMap {
  const themeId = normalizeThemeId(settings.theme_id);
  const appearance = normalizeAppearance(settings.theme);
  const spec = THEME_REGISTRY[themeId].appearances[appearance];
  const { materials: m, semantic: s } = spec;
  const viz = (themeId === 'gold' ? VIZ_GOLD : themeId === 'classic' ? VIZ_APPLE : VIZ_BLUE)[appearance];

  const userHex =
    typeof settings.accent_color === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(settings.accent_color.trim())
      ? settings.accent_color.trim().toUpperCase()
      : DEFAULT_ACCENT_HEX;

  const hasCustomNonDefaultAccent = userHex !== DEFAULT_ACCENT_HEX;
  const activeAccentHex =
    s.useThemeNativeAccentByDefault && !hasCustomNonDefaultAccent
      ? s.defaultAccentHex
      : userHex;
  const activeAccentRgb = rgbTupleToCss(parseHexRgb(activeAccentHex));
  const accessibleAccentInk = deriveAccessibleAccentInk(
    activeAccentHex,
    m.solidFallback.bg,
    appearance
  );

  // On a pane of glass (styles/buttons.css) the ground is not that of the card: a wash of its colour, and light over it. Coloured words there are
  // worked out against that ground, or gold on gold and blue on blue are hard to read. How much of each was read off the pictures of every page.
  const [wash, light] = appearance === 'light' ? [0.3, 0.05] : themeId === 'gold' ? [0.42, 0.06] : themeId === 'classic' ? [0.26, 0.06] : [0.3, 0.09];
  const onPane = (hex: string): string => {
    const card = parseHexRgb(m.solidFallback.bg), tint = parseHexRgb(hex), over = appearance === 'dark' ? 255 : 0;
    const ground = card.map((c, i) => { const v = c + (tint[i] - c) * wash; return Math.round(v + (over - v) * light).toString(16).padStart(2, '0'); }).join('');
    return deriveAccessibleAccentInk(hex, `#${ground}`, appearance);
  };

  // Compute checked-control fill that guarantees >= 3.2:1 against BOTH inputBg and its checkmark
  const checkedBg =
    appearance === 'dark'
      ? accessibleAccentInk
      : resolveAccessibleCtaFillStop(activeAccentHex, '#FFFFFF', 4.85);
  const checkedBgLum = relativeLuminance(parseHexRgb(checkedBg));
  const checkedFg = checkedBgLum > 0.24 ? '#0B1120' : '#FFFFFF';
  const checkedMarkSvg =
    checkedBgLum > 0.24
      ? `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%230b1120' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.2 6.6 11.3 12.5 4.8'/%3E%3C/svg%3E")`
      : `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23ffffff' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.2 6.6 11.3 12.5 4.8'/%3E%3C/svg%3E")`;

  const cssVars: Record<string, string> = {
    '--nexus-royal': s.royalHex,
    '--nexus-royal-rgb': s.royalRgb,
    '--nexus-accent': activeAccentHex,
    '--nexus-accent-rgb': activeAccentRgb,
    '--nexus-accent-ink': accessibleAccentInk,
    '--pane-ink': onPane(activeAccentHex),
    '--pane-danger': onPane(s.statusDanger.hex),
    '--brand-mark-shadow': s.brandMarkShadow,

    // Role 1: Ambient Canvas
    '--bg-base': m.ambient.canvasBase,
    '--bg-secondary': m.ambient.canvasSecondary,
    '--bg-elevated': m.ambient.canvasElevated,
    '--canvas-bg': m.ambient.canvasBase,
    '--canvas-secondary': m.ambient.canvasSecondary,
    '--mat-ambient-gradient': m.ambient.gradient,

    // Role 2: Subtle Surface
    '--mat-subtle-bg': m.subtle.bg,
    '--mat-subtle-border': m.subtle.border,
    '--mat-subtle-blur': m.subtle.blur,
    '--mat-subtle-shadow': m.subtle.shadow,

    // Role 3: Standard Card Surface
    '--mat-standard-bg': m.standard.bg,
    '--mat-standard-hover-bg': m.standard.hoverBg,
    '--mat-standard-border': m.standard.border,
    '--mat-standard-hover-border': m.standard.hoverBorder,
    '--mat-standard-blur': m.standard.blur,
    '--mat-standard-shadow': m.standard.shadow,
    '--mat-standard-hover-shadow': m.standard.hoverShadow,

    // Role 4: Elevated Shell Surface (Sidebar, Topbar, Raised Bars)
    '--mat-elevated-bg': m.elevated.bg,
    '--mat-elevated-border': m.elevated.border,
    '--mat-elevated-blur': m.elevated.blur,
    '--mat-elevated-shadow': m.elevated.shadow,

    // Role 5: Floating Surface (Modals, Spotlight, Drawers, Toasts, Popovers)
    '--mat-floating-bg': m.floating.bg,
    '--mat-floating-border': m.floating.border,
    '--mat-floating-blur': m.floating.blur,
    '--mat-floating-shadow': m.floating.shadow,
    '--backdrop-scrim': m.floating.backdropScrim,

    // Role 6: Interactive Controls & Segmented Strips
    '--mat-interactive-bg': m.interactive.bg,
    '--mat-interactive-hover-bg': m.interactive.hoverBg,
    '--mat-interactive-active-bg': m.interactive.activeBg,
    '--mat-interactive-border': m.interactive.border,
    '--mat-interactive-blur': m.interactive.blur,
    '--mat-active-pill-bg': m.interactive.activePillBg,
    '--mat-active-pill-border': m.interactive.activePillBorder,
    '--mat-active-pill-shadow': m.interactive.activePillShadow,

    // Role 7: Solid Fallback Surface (Telemetry, Inputs, Spec Tables, Code)
    '--solid-card-bg': m.solidFallback.bg,
    '--solid-card-elevated': m.solidFallback.elevatedBg,
    '--solid-card-subtle': m.solidFallback.subtleBg,
    '--glass-input': m.solidFallback.inputBg,
    '--surface-code': m.solidFallback.codeBg,
    '--surface-code-header': m.solidFallback.codeHeaderBg,
    '--solid-card-border': m.solidFallback.border,
    '--solid-card-hover-border': m.solidFallback.hoverBorder,
    '--solid-shadow': m.solidFallback.shadow,
    '--solid-shadow-elevated': m.solidFallback.elevatedShadow,

    // Legacy & Shared Token Aliases (Zero Stale Token Leakage)
    '--glass-surface': m.elevated.bg,
    '--glass-surface-hover': m.standard.hoverBg,
    '--glass-subtle': m.interactive.bg,
    '--glass-track': m.interactive.hoverBg,
    '--glass-border': m.elevated.border,
    '--glass-border-strong': m.floating.border,
    '--glass-shadow': m.elevated.shadow,
    '--border-subtle': m.subtle.border,

    // Typography Hierarchy
    '--text-primary': s.textPrimary,
    '--text-secondary': s.textSecondary,
    '--text-muted': s.textMuted,
    '--text-subtle': s.textSubtle,
    '--text-on-primary': s.textOnPrimary,
    '--text-code': s.textCode,

    // Primary & Tinted Actions
    '--cta-gradient': hasCustomNonDefaultAccent
      ? `linear-gradient(135deg, ${resolveAccessibleCtaFillStop(s.royalHex, s.ctaText, 4.85)} 0%, ${resolveAccessibleCtaFillStop(activeAccentHex, s.ctaText, 4.85)} 100%)`
      : s.ctaGradient,
    // The two stops on their own, for a primary button made of coloured
    // glass (styles/buttons.css): the same accessible fills as the gradient,
    // never the raw accent, and the floor its words are read against.
    '--cta-fill': resolveAccessibleCtaFillStop(s.royalHex, s.ctaText, 4.85),
    '--cta-fill-2': resolveAccessibleCtaFillStop(activeAccentHex, s.ctaText, 4.85),
    '--cta-floor': relativeLuminance(parseHexRgb(s.ctaText)) < 0.35 ? '#FFF6DE' : '#020617',
    '--cta-border': s.ctaBorder,
    '--cta-shadow': s.ctaShadow,
    '--cta-text': s.ctaText,
    '--focus-ring-color': accessibleAccentInk,
    '--focus-ring-glow': `rgba(${rgbTupleToCss(parseHexRgb(accessibleAccentInk))}, 0.24)`,
    '--control-checked-bg': checkedBg,
    '--control-checked-fg': checkedFg,
    // Under the glass of a chosen button: light where its words are dark.
    '--control-checked-floor': checkedFg === '#FFFFFF' ? '#020617' : '#FFFFFF',
    '--control-checked-mark': checkedMarkSvg,
    '--tinted-cta-bg': s.tintedCtaBg,
    '--tinted-cta-text': hasCustomNonDefaultAccent
      ? accessibleAccentInk
      : s.tintedCtaText,
    '--tinted-cta-border': s.tintedCtaBorder,
    '--accent-pill-bg': s.accentPillBg,
    '--accent-pill-text': hasCustomNonDefaultAccent
      ? accessibleAccentInk
      : s.accentPillText,
    '--accent-pill-border': s.accentPillBorder,

    // Semantic Status Tokens
    '--tone-emerald': s.statusSuccess.hex,
    '--tone-emerald-rgb': s.statusSuccess.rgb,
    '--status-success-bg': s.statusSuccess.bg,
    '--status-success-text': s.statusSuccess.text,
    '--status-success-border': s.statusSuccess.border,

    '--tone-amber': s.statusWarning.hex,
    '--tone-amber-rgb': s.statusWarning.rgb,
    '--status-warning-bg': s.statusWarning.bg,
    '--status-warning-text': s.statusWarning.text,
    '--status-warning-border': s.statusWarning.border,

    '--tone-rose': s.statusDanger.hex,
    '--tone-rose-rgb': s.statusDanger.rgb,
    '--status-danger-bg': s.statusDanger.bg,
    '--status-danger-text': s.statusDanger.text,
    '--status-danger-border': s.statusDanger.border,

    '--tone-indigo': s.statusInfo.hex,
    '--tone-indigo-rgb': s.statusInfo.rgb,
    '--status-info-bg': s.statusInfo.bg,
    '--status-info-text': s.statusInfo.text,
    '--status-info-border': s.statusInfo.border,

    // Charts & Scrollbars
    '--viz-cpu': viz.cpu,
    '--viz-gpu': viz.gpu,
    '--viz-gpu2': themeId === 'gold' ? (appearance === 'dark' ? '#d0588f' : '#b03a72') : appearance === 'dark' ? '#8b5cf6' : '#7c4ddb',
    '--viz-ram': viz.ram,
    '--viz-disk': viz.disk,
    '--viz-down': viz.down,
    '--viz-up': viz.up,
    '--chart-grid': s.chartGrid,
    '--chart-axis': s.chartAxis,
    '--scrollbar-thumb': s.scrollbarThumb,
    '--scrollbar-thumb-hover': s.scrollbarThumbHover,
  };

  return {
    themeId,
    appearance,
    isGlassTheme: spec.isGlassTheme,
    cssVars,
  };
}

export interface ThemeBootSnapshot {
  theme_id: ThemeId;
  theme: AppearanceMode;
  accent_color: string;
  animation_intensity: 'fluid' | 'subtle' | 'none';
  reduced_motion: boolean;
}

export function readThemeBootSnapshot(): ThemeBootSnapshot {
  const fallback: ThemeBootSnapshot = {
    theme_id: DEFAULT_THEME_ID,
    theme: DEFAULT_APPEARANCE,
    accent_color: DEFAULT_ACCENT_HEX,
    animation_intensity: 'fluid',
    reduced_motion: false,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(THEME_BOOT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ThemeBootSnapshot>;
    const intensity =
      parsed.animation_intensity === 'subtle' ||
      parsed.animation_intensity === 'none' ||
      parsed.animation_intensity === 'fluid'
        ? parsed.animation_intensity
        : 'fluid';
    const accent =
      typeof parsed.accent_color === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.accent_color)
        ? parsed.accent_color.toUpperCase()
        : DEFAULT_ACCENT_HEX;
    return {
      theme_id: normalizeThemeId(parsed.theme_id),
      theme: normalizeAppearance(parsed.theme),
      accent_color: accent,
      animation_intensity: intensity,
      reduced_motion: Boolean(parsed.reduced_motion),
    };
  } catch {
    return fallback;
  }
}

export function persistThemeBootSnapshot(
  settings: Pick<
    AppSettings,
    'theme_id' | 'theme' | 'accent_color' | 'animation_intensity' | 'reduced_motion'
  >
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: ThemeBootSnapshot = {
      theme_id: normalizeThemeId(settings.theme_id),
      theme: normalizeAppearance(settings.theme),
      accent_color:
        typeof settings.accent_color === 'string' &&
        /^#[0-9a-fA-F]{6}$/.test(settings.accent_color)
          ? settings.accent_color.toUpperCase()
          : DEFAULT_ACCENT_HEX,
      animation_intensity: settings.animation_intensity || 'fluid',
      reduced_motion: Boolean(settings.reduced_motion),
    };
    window.localStorage.setItem(THEME_BOOT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function applyThemeToDocument(
  settings: Pick<
    AppSettings,
    'theme_id' | 'theme' | 'accent_color' | 'animation_intensity' | 'reduced_motion'
  >
): ResolvedThemeVariableMap {
  const resolved = resolveThemeVariables(settings);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolved.appearance);
    root.setAttribute('data-appearance', resolved.appearance);
    root.setAttribute('data-nexus-theme', resolved.themeId);
    root.setAttribute('data-glass-theme', resolved.isGlassTheme ? 'true' : 'false');
    root.style.colorScheme = resolved.appearance;

    const userMotionOff =
      Boolean(settings.reduced_motion) ||
      settings.animation_intensity === 'none';
    root.setAttribute('data-reduced-motion', userMotionOff ? 'true' : 'false');
    root.setAttribute('data-user-motion-off', userMotionOff ? 'true' : 'false');

    for (const [prop, val] of Object.entries(resolved.cssVars)) {
      root.style.setProperty(prop, val);
    }
  }
  persistThemeBootSnapshot(settings);
  return resolved;
}
