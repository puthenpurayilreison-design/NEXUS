#!/usr/bin/env node
/**
 * NEXUS Universal Theme Engine & Token Validation Unit Suite
 * Validates registry completeness, 7 material roles, non-glass isolation,
 * independent theme/appearance resolution, safe fallbacks, zero-leakage CSS keys,
 * and WCAG AA contrast ratios across all theme x appearance combinations.
 */

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const esbuild = require(path.join(
  __dirname,
  '../application/frontend/node_modules/esbuild'
));

const bundled = esbuild.buildSync({
  entryPoints: [
    path.join(__dirname, '../application/frontend/src/theme/themeRegistry.ts'),
  ],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
});

const mod = { exports: {} };
new Function('exports', 'module', 'require', bundled.outputFiles[0].text)(
  mod.exports,
  mod,
  require
);

const {
  REGISTERED_THEME_IDS,
  REGISTERED_APPEARANCES,
  THEME_REGISTRY,
  normalizeThemeId,
  normalizeAppearance,
  parseHexRgb,
  relativeLuminance,
  contrastRatioHex,
  deriveAccessibleAccentInk,
  resolveThemeVariables,
} = mod.exports;

function parseCssRgba(str, vars) {
  let s = String(str).trim();
  s = s.replace(/var\((--[a-zA-Z0-9-]+)\)/g, (_, k) => vars[k] ?? '');
  if (s.startsWith('#')) {
    const [r, g, b] = parseHexRgb(s);
    return [r, g, b, 1];
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`Cannot parse color: ${str} -> ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

function compositeOver(fg, bg) {
  const a = fg[3] + bg[3] * (1 - fg[3]);
  if (a === 0) return [0, 0, 0, 0];
  return [
    (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
    (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
    (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
    a,
  ];
}

function contrastRgb(c1, c2) {
  const l1 = relativeLuminance([c1[0], c1[1], c1[2]]);
  const l2 = relativeLuminance([c2[0], c2[1], c2[2]]);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractGradientStops(gradStr, vars) {
  const resolved = gradStr.replace(/var\((--[a-zA-Z0-9-]+)\)/g, (_, k) => vars[k] ?? '');
  const matches = resolved.match(/#[0-9a-fA-F]{6}|rgba?\([^)]+\)/g) || [];
  return matches.map((m) => parseCssRgba(m, vars));
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}

console.log('==> Running NEXUS Universal Theme Engine Unit Suite...');

test('Registry exposes nexus, glassmorphism, and gold with dark and light appearances', () => {
  assert.deepEqual([...REGISTERED_THEME_IDS], ['nexus', 'glassmorphism', 'gold']);
  assert.deepEqual([...REGISTERED_APPEARANCES], ['dark', 'light']);
  for (const tid of REGISTERED_THEME_IDS) {
    const def = THEME_REGISTRY[tid];
    assert.ok(def, `Missing definition for ${tid}`);
    assert.ok(def.label.length > 0);
    assert.ok(def.description.length > 0);
    for (const mode of REGISTERED_APPEARANCES) {
      const spec = def.appearances[mode];
      assert.ok(spec, `Missing ${mode} appearance for ${tid}`);
      assert.equal(spec.themeId, tid);
      assert.equal(spec.appearance, mode);
    }
  }
});

test('Safe fallback normalizes invalid, corrupted, or missing theme/appearance inputs', () => {
  assert.equal(normalizeThemeId(undefined), 'glassmorphism');
  assert.equal(normalizeThemeId(null), 'glassmorphism');
  assert.equal(normalizeThemeId(''), 'glassmorphism');
  assert.equal(normalizeThemeId('nonexistent_cyber_theme'), 'glassmorphism');
  assert.equal(normalizeThemeId('  GLASSMORPHISM '), 'glassmorphism');
  assert.equal(normalizeThemeId('NEXUS'), 'nexus');
  assert.equal(normalizeThemeId('GOLD'), 'gold');

  assert.equal(normalizeAppearance(undefined), 'dark');
  assert.equal(normalizeAppearance('sepia_unknown'), 'dark');
  assert.equal(normalizeAppearance(' LIGHT '), 'light');
  assert.equal(normalizeAppearance('dark'), 'dark');
});

test('All 6 theme x appearance combinations emit identical CSS token keys (zero stale leakage)', () => {
  let referenceKeys = null;
  for (const tid of REGISTERED_THEME_IDS) {
    for (const mode of REGISTERED_APPEARANCES) {
      const res = resolveThemeVariables({
        theme_id: tid,
        theme: mode,
        accent_color: '#38BDF8',
      });
      const keys = Object.keys(res.cssVars).sort();
      assert.ok(keys.length >= 55, `Expected >= 55 CSS tokens, got ${keys.length}`);
      if (!referenceKeys) {
        referenceKeys = keys;
      } else {
        assert.deepEqual(
          keys,
          referenceKeys,
          `Token key mismatch on ${tid}:${mode}`
        );
      }
    }
  }
});

test('Glassmorphism implements all 7 material roles while Gold remains strictly non-glass', () => {
  for (const mode of REGISTERED_APPEARANCES) {
    const glass = THEME_REGISTRY.glassmorphism.appearances[mode];
    assert.equal(glass.isGlassTheme, true);
    assert.match(glass.materials.subtle.blur, /blur\(/);
    assert.match(glass.materials.standard.blur, /blur\(/);
    assert.match(glass.materials.elevated.blur, /blur\(/);
    assert.match(glass.materials.floating.blur, /blur\(/);
    assert.match(glass.materials.interactive.blur, /blur\(/);
    assert.ok(glass.materials.solidFallback.bg.startsWith('#'));

    const gold = THEME_REGISTRY.gold.appearances[mode];
    assert.equal(gold.isGlassTheme, false);
    assert.equal(gold.materials.subtle.blur, 'none');
    assert.equal(gold.materials.standard.blur, 'none');
    assert.equal(gold.materials.elevated.blur, 'none');
    assert.equal(gold.materials.floating.blur, 'none');
    assert.equal(gold.materials.interactive.blur, 'none');
  }
});

test('Changing theme_id preserves appearance mode and changing appearance preserves theme_id', () => {
  const gLight = resolveThemeVariables({
    theme_id: 'glassmorphism',
    theme: 'light',
    accent_color: '#38BDF8',
  });
  assert.equal(gLight.themeId, 'glassmorphism');
  assert.equal(gLight.appearance, 'light');

  const goldLight = resolveThemeVariables({
    theme_id: 'gold',
    theme: gLight.appearance,
    accent_color: '#38BDF8',
  });
  assert.equal(goldLight.themeId, 'gold');
  assert.equal(goldLight.appearance, 'light');
  assert.equal(goldLight.cssVars['--nexus-accent'], '#9A6B12');

  const goldDark = resolveThemeVariables({
    theme_id: goldLight.themeId,
    theme: 'dark',
    accent_color: '#38BDF8',
  });
  assert.equal(goldDark.themeId, 'gold');
  assert.equal(goldDark.appearance, 'dark');
  assert.equal(goldDark.cssVars['--nexus-accent'], '#D4A853');
});

test('All 54 foreground/background token pairs across all 6 combinations pass WCAG AA (>= 4.5:1)', () => {
  for (const tid of REGISTERED_THEME_IDS) {
    for (const mode of REGISTERED_APPEARANCES) {
      const spec = THEME_REGISTRY[tid].appearances[mode];
      const bg = spec.materials.solidFallback.bg;
      const resolved = resolveThemeVariables({
        theme_id: tid,
        theme: mode,
        accent_color: '#38BDF8',
      });
      const pairs = [
        ['textPrimary', spec.semantic.textPrimary, 7.0],
        ['textSecondary', spec.semantic.textSecondary, 4.5],
        ['textMuted', spec.semantic.textMuted, 4.5],
        ['chartAxis', spec.semantic.chartAxis, 4.5],
        ['accentInk', resolved.cssVars['--nexus-accent-ink'], 4.5],
        ['statusSuccess', spec.semantic.statusSuccess.text, 4.5],
        ['statusWarning', spec.semantic.statusWarning.text, 4.5],
        ['statusDanger', spec.semantic.statusDanger.text, 4.5],
        ['statusInfo', spec.semantic.statusInfo.text, 4.5],
      ];
      for (const [label, fg, min] of pairs) {
        const ratio = contrastRatioHex(fg, bg);
        assert.ok(
          ratio >= min,
          `${tid}:${mode} ${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 < ${min}:1`
        );
      }
    }
  }
});

test('Custom user accent swatches automatically derive WCAG-legible ink in both Dark and Light', () => {
  const swatches = ['#38BDF8', '#6366F1', '#A855F7', '#10B981', '#F43F5E', '#F59E0B'];
  for (const sw of swatches) {
    const lightInk = deriveAccessibleAccentInk(sw, '#FFFFFF', 'light');
    assert.ok(
      contrastRatioHex(lightInk, '#FFFFFF') >= 4.5,
      `Swatch ${sw} light ink ${lightInk} failed >= 4.5:1`
    );
    const darkInk = deriveAccessibleAccentInk(sw, '#0B1326', 'dark');
    assert.ok(
      contrastRatioHex(darkInk, '#0B1326') >= 4.5,
      `Swatch ${sw} dark ink ${darkInk} failed >= 4.5:1`
    );
  }
});

test('Alpha-composited translucent surfaces, status badges, and pills pass WCAG AA (>= 4.5:1) over actual canvas', () => {
  for (const tid of REGISTERED_THEME_IDS) {
    for (const mode of REGISTERED_APPEARANCES) {
      const spec = THEME_REGISTRY[tid].appearances[mode];
      const { cssVars } = resolveThemeVariables({
        theme_id: tid,
        theme: mode,
        accent_color: '#38BDF8',
      });
      const canvas = parseCssRgba(spec.materials.ambient.canvasBase, cssVars);
      const canvasSec = parseCssRgba(spec.materials.ambient.canvasSecondary, cssVars);
      const surfaces = [
        ['subtle@canvas', compositeOver(parseCssRgba(spec.materials.subtle.bg, cssVars), canvas)],
        ['standard@canvas', compositeOver(parseCssRgba(spec.materials.standard.bg, cssVars), canvas)],
        ['standard@canvasSec', compositeOver(parseCssRgba(spec.materials.standard.bg, cssVars), canvasSec)],
        ['elevated@canvas', compositeOver(parseCssRgba(spec.materials.elevated.bg, cssVars), canvas)],
        ['floating@scrim', compositeOver(
          parseCssRgba(spec.materials.floating.bg, cssVars),
          compositeOver(parseCssRgba(spec.materials.floating.backdropScrim, cssVars), canvas)
        )],
        ['interactive@elevated', compositeOver(
          parseCssRgba(spec.materials.interactive.bg, cssVars),
          compositeOver(parseCssRgba(spec.materials.elevated.bg, cssVars), canvas)
        )],
      ];
      for (const [sName, surfBg] of surfaces) {
        for (const [tName, tHex, min] of [
          ['textPrimary', spec.semantic.textPrimary, 7.0],
          ['textSecondary', spec.semantic.textSecondary, 4.5],
          ['textMuted', spec.semantic.textMuted, 4.5],
          ['accentInk', cssVars['--nexus-accent-ink'], 4.5],
        ]) {
          const fg = compositeOver(parseCssRgba(tHex, cssVars), surfBg);
          const ratio = contrastRgb(fg, surfBg);
          assert.ok(
            ratio >= min,
            `${tid}:${mode} ${tName} on ${sName} composited contrast ${ratio.toFixed(2)}:1 < ${min}:1`
          );
        }
      }
      // Status badges & accent pills composited directly over ambient canvas & standard card
      const stdCard = compositeOver(parseCssRgba(spec.materials.standard.bg, cssVars), canvas);
      for (const [bName, bgTok, fgTok] of [
        ['statusSuccess', cssVars['--status-success-bg'], cssVars['--status-success-text']],
        ['statusWarning', cssVars['--status-warning-bg'], cssVars['--status-warning-text']],
        ['statusDanger', cssVars['--status-danger-bg'], cssVars['--status-danger-text']],
        ['statusInfo', cssVars['--status-info-bg'], cssVars['--status-info-text']],
        ['accentPill', cssVars['--accent-pill-bg'], cssVars['--accent-pill-text']],
        ['tintedCta', cssVars['--tinted-cta-bg'], cssVars['--tinted-cta-text']],
      ]) {
        for (const [hostName, hostBg] of [['canvas', canvas], ['standardCard', stdCard]]) {
          const badgeBg = compositeOver(parseCssRgba(bgTok, cssVars), hostBg);
          const badgeFg = compositeOver(parseCssRgba(fgTok, cssVars), badgeBg);
          const ratio = contrastRgb(badgeFg, badgeBg);
          assert.ok(
            ratio >= 4.5,
            `${tid}:${mode} ${bName} on ${hostName} composited contrast ${ratio.toFixed(2)}:1 < 4.5:1`
          );
        }
      }
    }
  }
});

test('Primary CTA gradient stops, focus rings, and checked controls pass WCAG contrast across all 6 combos & custom swatches', () => {
  const swatches = ['#38BDF8', '#10B981', '#F59E0B', '#FBBF24', '#EC4899', '#8B5CF6', '#1E293B'];
  for (const tid of REGISTERED_THEME_IDS) {
    for (const mode of REGISTERED_APPEARANCES) {
      const spec = THEME_REGISTRY[tid].appearances[mode];
      for (const accent of swatches) {
        const { cssVars } = resolveThemeVariables({
          theme_id: tid,
          theme: mode,
          accent_color: accent,
        });
        const cardBg = compositeOver(
          parseCssRgba(spec.materials.standard.bg, cssVars),
          parseCssRgba(spec.materials.ambient.canvasBase, cssVars)
        );
        const ctaFg = parseCssRgba(cssVars['--cta-text'], cssVars);
        const stops = extractGradientStops(cssVars['--cta-gradient'], cssVars);
        assert.ok(stops.length >= 2, `Missing CTA stops for ${tid}:${mode}`);
        for (const stop of stops) {
          const effStop = compositeOver(stop, cardBg);
          const ratio = contrastRgb(ctaFg, effStop);
          assert.ok(
            ratio >= 4.5,
            `${tid}:${mode} (${accent}) CTA stop contrast ${ratio.toFixed(2)}:1 < 4.5:1`
          );
        }
        const focusColor = parseCssRgba(cssVars['--focus-ring-color'], cssVars);
        assert.ok(
          contrastRgb(focusColor, cardBg) >= 3.0,
          `${tid}:${mode} (${accent}) focus ring contrast < 3.0:1`
        );
        const chkBg = parseCssRgba(cssVars['--control-checked-bg'], cssVars);
        const chkFg = parseCssRgba(cssVars['--control-checked-fg'], cssVars);
        assert.ok(
          contrastRgb(chkFg, chkBg) >= 3.0,
          `${tid}:${mode} (${accent}) checkbox mark contrast < 3.0:1`
        );
        const inputBg = parseCssRgba(spec.materials.solidFallback.inputBg, cssVars);
        assert.ok(
          contrastRgb(chkBg, inputBg) >= 3.0,
          `${tid}:${mode} (${accent}) checkbox fill vs input contrast < 3.0:1`
        );
      }
    }
  }
});

console.log(`==> Theme Engine Unit Suite Complete: ${passed}/${passed} tests passed.`);
