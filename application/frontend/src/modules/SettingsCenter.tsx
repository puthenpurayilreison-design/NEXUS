import React, { useEffect, useState } from 'react';
import {
  Check,
  Info,
  Moon,
  Palette,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
} from 'lucide-react';
import { useLaSettings } from '../livingArt/laSettings';
import { SCENE_DEFS } from '../livingArt/scenes';
import type { LaSceneChoice } from '../livingArt/laTypes';
import { SegmentedGlassBar } from '../components/GlassUI';
import { AppInfo, AppSettings, LogEntry } from '../types/nexus';
import { nexusRpc } from '../api/client';
import {
  DEFAULT_ACCENT_HEX,
  normalizeAppearance,
  normalizeThemeId,
  REGISTERED_THEME_IDS,
  THEME_REGISTRY,
} from '../theme/themeRegistry';
import {
  ConfirmDialog,
  GlassButton,
  GlassCard,
  NexusLogoMark,
  StatusBadge,
} from '../components/GlassUI';

const ACCENT_SWATCHES = [
  { name: 'Electric Cyan', hex: '#38BDF8' },
  { name: 'Sapphire Indigo', hex: '#6366F1' },
  { name: 'Ultraviolet', hex: '#A855F7' },
  { name: 'Emerald Glass', hex: '#10B981' },
  { name: 'Rose Quartz', hex: '#F43F5E' },
  { name: 'Amber Gold', hex: '#F59E0B' },
];

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenAbout?: () => void;
}

/* ===================== Living Art configuration (r42) =====================
   The ONLY configuration surface for the compact Living Art signature — the
   Home page renders no Living Art controls. Every change applies live via the
   laSettings store (localStorage, cross-tab sync) without restarting the app. */

const LA_SCENE_OPTIONS: { id: LaSceneChoice; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto Rotation', hint: 'Seeded rotation through every scene' },
  ...SCENE_DEFS.map((d) => ({ id: d.id as LaSceneChoice, label: d.label, hint: d.subtitle })),
];

const segBtnCls = (active: boolean): string =>
  `rounded-xl px-3 py-2 text-xs font-semibold transition-all border text-left ${
    active
      ? 'border-[var(--nexus-accent)] ring-2 ring-[rgba(var(--nexus-accent-rgb),0.26)] bg-[var(--mat-standard-hover-bg)] text-[var(--text-primary)]'
      : 'border-[var(--mat-standard-border)] bg-[var(--mat-subtle-bg)] text-[var(--text-secondary)] hover:border-[var(--mat-standard-hover-border)]'
  }`;

const LivingArtSettingsCard: React.FC = () => {
  const [la, setLa] = useLaSettings();

  return (
    <GlassCard className="space-y-4" testId="settings-living-art-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
          <div>
            <h3 className="text-sm font-semibold">Living Art — Compact Signature</h3>
            <p className="text-xs text-[var(--text-muted)]">
              The animated artwork beside the Home widgets. Configuration lives only here — changes apply live, no restart.
            </p>
          </div>
        </div>
        <StatusBadge label={la.enabled ? 'Active' : 'Disabled'} tone={la.enabled ? 'accent' : 'neutral'} />
      </div>

      <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none text-[var(--text-primary)]">
        <input
          data-testid="settings-la-enabled"
          type="checkbox"
          checked={la.enabled}
          onChange={(e) => setLa({ enabled: e.target.checked })}
        />
        <span>Show Living Art on Home</span>
      </label>

      <div className={`space-y-4 ${la.enabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none text-[var(--text-primary)]">
          <input
            data-testid="settings-la-evolution"
            type="checkbox"
            checked={la.autoEvolve}
            onChange={(e) => setLa({ autoEvolve: e.target.checked })}
          />
          <span>Automatic evolution (moods &amp; scene rotation)</span>
        </label>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">Scene</label>
          <div role="radiogroup" aria-label="Living Art scene" className="grid grid-cols-2 md:grid-cols-3 gap-2">
            {LA_SCENE_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={la.scene === o.id}
                data-testid={`settings-la-scene-${o.id}`}
                title={o.hint}
                onClick={() => setLa({ scene: o.id })}
                className={segBtnCls(la.scene === o.id)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">Placement</label>
            <SegmentedGlassBar<'left' | 'right'>
              options={[
                { id: 'left', label: 'Left', testId: 'settings-la-side-left' },
                { id: 'right', label: 'Right', testId: 'settings-la-side-right' },
              ]}
              value={la.side}
              onChange={(side) => setLa({ side })}
              size="sm"
              ariaLabel="Living Art placement (widgets take the opposite side)"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">Compact size</label>
            <SegmentedGlassBar<'small' | 'medium' | 'large'>
              options={[
                { id: 'small', label: 'Small', testId: 'settings-la-size-small' },
                { id: 'medium', label: 'Medium', testId: 'settings-la-size-medium' },
                { id: 'large', label: 'Large', testId: 'settings-la-size-large' },
              ]}
              value={la.size}
              onChange={(size) => setLa({ size })}
              size="sm"
              ariaLabel="Living Art compact footprint"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">Animation intensity</label>
            <SegmentedGlassBar<'low' | 'balanced' | 'high'>
              options={[
                { id: 'low', label: 'Low', testId: 'settings-la-intensity-low' },
                { id: 'balanced', label: 'Balanced', testId: 'settings-la-intensity-balanced' },
                { id: 'high', label: 'High', testId: 'settings-la-intensity-high' },
              ]}
              value={la.intensity}
              onChange={(intensity) => setLa({ intensity })}
              size="sm"
              ariaLabel="Living Art animation intensity"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">Quality / performance</label>
            <SegmentedGlassBar<'auto' | 'high' | 'medium' | 'low'>
              options={[
                { id: 'auto', label: 'Auto', testId: 'settings-la-quality-auto' },
                { id: 'high', label: 'High', testId: 'settings-la-quality-high' },
                { id: 'medium', label: 'Medium', testId: 'settings-la-quality-medium' },
                { id: 'low', label: 'Low', testId: 'settings-la-quality-low' },
              ]}
              value={la.quality}
              onChange={(quality) => setLa({ quality })}
              size="sm"
              ariaLabel="Living Art quality tier"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none text-[var(--text-primary)]">
          <input
            data-testid="settings-la-reduced-motion"
            type="checkbox"
            checked={la.reducedMotion}
            onChange={(e) => setLa({ reducedMotion: e.target.checked })}
          />
          <span>Reduced motion for Living Art (accessibility — shows a static poster)</span>
        </label>
      </div>
    </GlassCard>
  );
};

export const SettingsCenter: React.FC<Props> = ({
  settings,
  onSettingsUpdated,
  notify,
  onOpenAbout,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [startupConfirmOpen, setStartupConfirmOpen] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    nexusRpc<AppInfo>('app_info').then(setAppInfo).catch(() => {});
    nexusRpc<LogEntry[]>('logs_recent').then(setLogs).catch(() => {});
  }, []);

  const persist = async (nextDraft: AppSettings, msg = 'Settings saved persistently.') => {
    setDraft(nextDraft);
    onSettingsUpdated(nextDraft);
    try {
      const saved = await nexusRpc<AppSettings>('settings_save', nextDraft as unknown as Record<string, unknown>);
      setDraft(saved);
      onSettingsUpdated(saved);
      notify(msg, 'success');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Failed to save settings', 'error');
    }
  };

  const handleReset = async () => {
    try {
      const reset = await nexusRpc<AppSettings>('settings_reset');
      setDraft(reset);
      onSettingsUpdated(reset);
      setResetConfirmOpen(false);
      notify('All settings restored to factory defaults.', 'info');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Reset failed', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="nexus-module-header-badge">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Settings & Personalization</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Universal themes, appearance mode, accessibility, transfer engine limits, Vault security & diagnostics
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton
            variant="ghost"
            onClick={() => setResetConfirmOpen(true)}
            testId="settings-reset-btn"
          >
            <RotateCcw className="w-4 h-4" /> Reset Defaults
          </GlassButton>
          <GlassButton
            variant="primary"
            onClick={() => persist(draft)}
            testId="settings-save-btn"
          >
            <Save className="w-4 h-4" /> Save All Changes
          </GlassButton>
        </div>
      </div>

      {/* 1. Universal Theme System, Appearance & Motion */}
      <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Palette className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
            <div>
              <h3 className="text-sm font-semibold">Appearance, Theme & Motion</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Select a visual theme and independently choose Dark or Light appearance
              </p>
            </div>
          </div>
          <StatusBadge
            label={`${THEME_REGISTRY[normalizeThemeId(draft.theme_id)].shortLabel} • ${
              normalizeAppearance(draft.theme) === 'dark' ? 'Dark' : 'Light'
            }`}
            tone="accent"
          />
        </div>

        {/* Theme Selector with Live Token-Driven Material Preview Cards */}
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
            Visual Theme
          </label>
          <div
            role="radiogroup"
            aria-label="Visual Theme"
            className="grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            {REGISTERED_THEME_IDS.map((tid) => {
              const def = THEME_REGISTRY[tid];
              const activeMode = normalizeAppearance(draft.theme);
              const spec = def.appearances[activeMode];
              const isSelected = normalizeThemeId(draft.theme_id) === tid;
              const previewAccent =
                spec.semantic.useThemeNativeAccentByDefault &&
                draft.accent_color.toUpperCase() === DEFAULT_ACCENT_HEX
                  ? spec.semantic.defaultAccentHex
                  : draft.accent_color;

              return (
                <button
                  key={tid}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`settings-theme-card-${tid}`}
                  onClick={() => {
                    const next: AppSettings = {
                      ...draft,
                      theme_id: tid,
                      theme: activeMode,
                    };
                    persist(next, `Theme set to ${def.label} (${activeMode} mode).`);
                  }}
                  className={`group rounded-2xl p-3 text-left transition-all border ${
                    isSelected
                      ? 'border-[var(--nexus-accent)] ring-2 ring-[rgba(var(--nexus-accent-rgb),0.26)] bg-[var(--mat-standard-hover-bg)]'
                      : 'border-[var(--mat-standard-border)] bg-[var(--mat-subtle-bg)] hover:border-[var(--mat-standard-hover-border)]'
                  }`}
                >
                  {/* Live Token-Accurate Miniature Shell Preview */}
                  <div
                    className="h-20 w-full rounded-xl overflow-hidden border mb-2.5 flex p-1.5 gap-1.5"
                    style={{
                      background: spec.materials.ambient.gradient,
                      borderColor: spec.materials.standard.border,
                    }}
                  >
                    {/* Miniature Sidebar */}
                    <div
                      className="w-10 h-full rounded-lg border p-1 flex flex-col justify-between shrink-0"
                      style={{
                        background: spec.materials.elevated.bg,
                        borderColor: spec.materials.elevated.border,
                      }}
                    >
                      <div className="space-y-1">
                        <div
                          className="h-2 w-full rounded-sm"
                          style={{ background: previewAccent, opacity: 0.85 }}
                        />
                        <div
                          className="h-1.5 w-4/5 rounded-sm"
                          style={{ background: spec.semantic.textMuted, opacity: 0.45 }}
                        />
                        <div
                          className="h-1.5 w-3/4 rounded-sm"
                          style={{ background: spec.semantic.textMuted, opacity: 0.3 }}
                        />
                      </div>
                      <div
                        className="h-1.5 w-full rounded-sm"
                        style={{ background: spec.materials.interactive.hoverBg }}
                      />
                    </div>

                    {/* Miniature Workspace Cards */}
                    <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                      <div
                        className="h-4 w-full rounded-md border px-1.5 flex items-center justify-between"
                        style={{
                          background: spec.materials.elevated.bg,
                          borderColor: spec.materials.elevated.border,
                        }}
                      >
                        <span
                          className="h-1.5 w-10 rounded-sm"
                          style={{ background: spec.semantic.textPrimary, opacity: 0.8 }}
                        />
                        <span
                          className="h-2 w-5 rounded-sm"
                          style={{ background: spec.semantic.ctaGradient }}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 flex-1">
                        <div
                          className="rounded-lg border p-1.5 flex flex-col justify-between"
                          style={{
                            background: spec.materials.standard.bg,
                            borderColor: spec.materials.standard.border,
                            boxShadow: spec.isGlassTheme
                              ? 'inset 0 1px 0 rgba(255,255,255,0.28)'
                              : 'none',
                          }}
                        >
                          <span
                            className="h-1.5 w-8 rounded-sm"
                            style={{ background: spec.semantic.textMuted, opacity: 0.6 }}
                          />
                          <span
                            className="h-2 w-11 rounded-sm"
                            style={{ background: spec.semantic.textPrimary, opacity: 0.9 }}
                          />
                        </div>
                        <div
                          className="rounded-lg border p-1.5 flex flex-col justify-between"
                          style={{
                            background: spec.materials.solidFallback.bg,
                            borderColor: spec.materials.solidFallback.border,
                          }}
                        >
                          <span
                            className="h-1.5 w-7 rounded-sm"
                            style={{ background: previewAccent, opacity: 0.9 }}
                          />
                          <span
                            className="h-2 w-10 rounded-sm"
                            style={{ background: spec.semantic.textSecondary, opacity: 0.8 }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                        {def.label}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {def.materialBadge}
                      </div>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                        isSelected
                          ? 'bg-[var(--control-checked-bg)] border-[var(--control-checked-bg)] text-[var(--control-checked-fg)]'
                          : 'border-[var(--glass-border-strong)] bg-transparent'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" />}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1.5 leading-relaxed line-clamp-2">
                    {def.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Independent Appearance Mode, Animation Profile & Reduced Motion */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1 border-t border-[var(--border-subtle)]">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Appearance Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['dark', 'light'] as const).map((t) => (
                <GlassButton
                  key={t}
                  size="sm"
                  variant={draft.theme === t ? 'primary' : 'secondary'}
                  onClick={() => {
                    const next: AppSettings = {
                      ...draft,
                      theme_id: normalizeThemeId(draft.theme_id),
                      theme: t,
                    };
                    persist(next, `Switched appearance to ${t} mode.`);
                  }}
                  testId={`settings-theme-${t}`}
                >
                  {t === 'dark' ? (
                    <>
                      <Moon className="w-3.5 h-3.5" /> Dark Mode
                    </>
                  ) : (
                    <>
                      <Sun className="w-3.5 h-3.5" /> Light Mode
                    </>
                  )}
                </GlassButton>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Animation Profile
            </label>
            <select
              value={draft.animation_intensity}
              onChange={(e) => {
                const next: AppSettings = {
                  ...draft,
                  animation_intensity: e.target.value as AppSettings['animation_intensity'],
                };
                persist(next, `Animation profile set to ${next.animation_intensity}.`);
              }}
              className="liquid-input w-full rounded-xl px-3 py-2 text-xs h-[34px]"
            >
              <option value="fluid">Fluid Spring Physics</option>
              <option value="subtle">Subtle Transitions</option>
              <option value="none">Instant (No Animations)</option>
            </select>
          </div>

          <div className="flex items-end pb-1.5">
            <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none text-[var(--text-primary)]">
              <input
                data-testid="settings-reduced-motion"
                type="checkbox"
                checked={draft.reduced_motion}
                onChange={(e) => {
                  const next: AppSettings = {
                    ...draft,
                    reduced_motion: e.target.checked,
                  };
                  persist(next, 'Accessibility motion preference updated.');
                }}
              />
              <span>Enforce Reduced Motion (Accessibility)</span>
            </label>
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Accent Color Palette
            </label>
            {normalizeThemeId(draft.theme_id) === 'gold' &&
              draft.accent_color.toUpperCase() !== DEFAULT_ACCENT_HEX && (
                <button
                  type="button"
                  onClick={() => {
                    const next: AppSettings = {
                      ...draft,
                      accent_color: DEFAULT_ACCENT_HEX,
                    };
                    persist(next, 'Restored Gold theme native aurum accent.');
                  }}
                  className="text-[11px] font-medium text-[var(--nexus-accent-ink)] hover:underline"
                >
                  Use Gold Native Aurum Accent
                </button>
              )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {normalizeThemeId(draft.theme_id) === 'gold' && (() => {
              const goldNativeHex = draft.theme === 'dark' ? '#D4A853' : '#9A6B12';
              const isGoldNative = draft.accent_color.toUpperCase() === DEFAULT_ACCENT_HEX;
              return (
                <button
                  type="button"
                  data-testid="accent-swatch-gold-default"
                  onClick={() => {
                    const next: AppSettings = { ...draft, accent_color: DEFAULT_ACCENT_HEX };
                    persist(next, 'Accent set to Gold Native Aurum.');
                  }}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs transition-colors ${
                    isGoldNative
                      ? 'liquid-active-pill text-[var(--text-primary)] font-semibold'
                      : 'liquid-glass-subtle glass-hover text-[var(--text-secondary)]'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                    style={{ backgroundColor: goldNativeHex }}
                  >
                    {isGoldNative && (
                      <Check
                        className="w-3 h-3"
                        style={{ color: draft.theme === 'dark' ? '#0B1120' : '#FFFFFF' }}
                      />
                    )}
                  </span>
                  <span>Gold Aurum (Default)</span>
                </button>
              );
            })()}
            {ACCENT_SWATCHES.map((sw) => {
              const isGoldTheme = normalizeThemeId(draft.theme_id) === 'gold';
              const selected =
                draft.accent_color.toUpperCase() === sw.hex &&
                !(isGoldTheme && sw.hex === DEFAULT_ACCENT_HEX);
              if (isGoldTheme && sw.hex === DEFAULT_ACCENT_HEX) {
                return null;
              }
              const lightFill = ['#38BDF8', '#10B981', '#F59E0B', '#D4A853'].includes(
                sw.hex.toUpperCase()
              );
              return (
                <button
                  key={sw.hex}
                  type="button"
                  data-testid={`accent-swatch-${sw.hex}`}
                  onClick={() => {
                    const next: AppSettings = { ...draft, accent_color: sw.hex };
                    persist(next, `Accent set to ${sw.name}.`);
                  }}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs transition-colors ${
                    selected
                      ? 'liquid-active-pill text-[var(--text-primary)] font-semibold'
                      : 'liquid-glass-subtle glass-hover text-[var(--text-secondary)]'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-full flex items-center justify-center shrink-0"
                    style={{ backgroundColor: sw.hex }}
                  >
                    {selected && (
                      <Check
                        className="w-3 h-3"
                        style={{ color: lightFill ? '#0B1120' : '#FFFFFF' }}
                      />
                    )}
                  </span>
                  <span>{sw.name}</span>
                </button>
              );
            })}
            {(() => {
              const effectiveDisplayAccentHex =
                normalizeThemeId(draft.theme_id) === 'gold' &&
                draft.accent_color.toUpperCase() === DEFAULT_ACCENT_HEX
                  ? draft.theme === 'dark'
                    ? '#D4A853'
                    : '#9A6B12'
                  : draft.accent_color.toUpperCase();
              return (
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl liquid-glass-subtle text-xs cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="color"
                    value={effectiveDisplayAccentHex}
                    onChange={(e) =>
                      setDraft({ ...draft, accent_color: e.target.value.toUpperCase() })
                    }
                    className="w-4 h-4 border-0 bg-transparent cursor-pointer"
                  />
                  <span className="font-mono">{effectiveDisplayAccentHex}</span>
                </label>
              );
            })()}
          </div>
        </div>
      </GlassCard>

      {/* 1-bis. Living Art — compact signature (r42): configuration lives ONLY
          here; the Home composition updates live. Stored in localStorage via
          useLaSettings — no AppSettings schema involvement. */}
      <LivingArtSettingsCard />

      {/* 2. Downloads & Converter Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard className="space-y-3.5">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
            <h3 className="text-sm font-semibold">Downloads & Transfer Queue</h3>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Default Download Destination
            </label>
            <input
              type="text"
              value={draft.download_dir}
              onChange={(e) => setDraft({ ...draft, download_dir: e.target.value })}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">
                Max Simultaneous Downloads (1–16)
              </label>
              <input
                data-testid="settings-max-downloads"
                type="number"
                min={1}
                max={16}
                value={draft.max_simultaneous_downloads}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    max_simultaneous_downloads: Number(e.target.value),
                  })
                }
                className="liquid-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">
                Speed Limit (KB/s, 0 = Unlimited)
              </label>
              <input
                type="number"
                min={0}
                value={draft.speed_limit_kbps}
                onChange={(e) =>
                  setDraft({ ...draft, speed_limit_kbps: Number(e.target.value) })
                }
                className="liquid-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={draft.auto_organize_folders}
              onChange={(e) =>
                setDraft({ ...draft, auto_organize_folders: e.target.checked })
              }
              className="rounded accent-[var(--nexus-accent)]"
            />
            Automatically organize downloads into category subfolders
          </label>
        </GlassCard>

        <GlassCard className="space-y-3.5">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
            <h3 className="text-sm font-semibold">Universal File Converter</h3>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Conversion Output Directory
            </label>
            <input
              type="text"
              value={draft.conversion_output_dir}
              onChange={(e) =>
                setDraft({ ...draft, conversion_output_dir: e.target.value })
              }
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Default Conversion Quality
            </label>
            <select
              value={draft.default_conversion_quality}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  default_conversion_quality:
                    e.target.value as AppSettings['default_conversion_quality'],
                })
              }
              className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
            >
              <option value="lossless">Lossless / Maximum</option>
              <option value="high">High Quality</option>
              <option value="balanced">Balanced</option>
              <option value="compact">Compact Size</option>
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={draft.preserve_metadata}
              onChange={(e) =>
                setDraft({ ...draft, preserve_metadata: e.target.checked })
              }
              className="rounded accent-[var(--nexus-accent)]"
            />
            Preserve EXIF / container metadata where supported
          </label>
        </GlassCard>
      </div>

      {/* 3. Privacy, Vault Security, Notifications & Startup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard className="space-y-3.5">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold">Privacy, Vault Security & Backups</h3>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">
                Vault Auto-Lock (Minutes)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={draft.vault_auto_lock_minutes}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    vault_auto_lock_minutes: Number(e.target.value),
                  })
                }
                className="liquid-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">
                Clipboard Auto-Clear (Seconds)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={draft.clipboard_auto_clear_secs}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    clipboard_auto_clear_secs: Number(e.target.value),
                  })
                }
                className="liquid-input w-full rounded-xl px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">
              Encrypted Backup Directory
            </label>
            <input
              type="text"
              value={draft.backup_dir}
              onChange={(e) => setDraft({ ...draft, backup_dir: e.target.value })}
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={draft.redact_previews}
              onChange={(e) =>
                setDraft({ ...draft, redact_previews: e.target.checked })
              }
              className="rounded accent-[var(--nexus-accent)]"
            />
            Redact private note previews in Vault list view
          </label>
        </GlassCard>

        <GlassCard className="space-y-3.5">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
            <h3 className="text-sm font-semibold">Notifications, Startup & Updates</h3>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.notifications_enabled}
                onChange={(e) =>
                  setDraft({ ...draft, notifications_enabled: e.target.checked })
                }
                className="rounded accent-[var(--nexus-accent)]"
              />
              Enable in-app Notification Center alerts
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.launch_on_startup}
                onChange={() => setStartupConfirmOpen(true)}
                className="rounded accent-[var(--nexus-accent)]"
              />
              Launch NEXUS on Windows sign-in
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.start_minimized}
                onChange={(e) =>
                  setDraft({ ...draft, start_minimized: e.target.checked })
                }
                className="rounded accent-[var(--nexus-accent)]"
              />
              Start minimized when launched automatically
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(draft.minimize_to_tray)}
                onChange={(e) =>
                  setDraft({ ...draft, minimize_to_tray: e.target.checked })
                }
                className="rounded accent-[var(--nexus-accent)]"
              />
              Keep NEXUS host running in background when window closes
            </label>
          </div>

          <div className="pt-2 border-t border-[var(--glass-border)] flex items-center justify-between text-xs">
            <div>
              <div className="font-medium">Update Channel: {draft.update_channel.toUpperCase()}</div>
              <div className="text-[var(--text-muted)]">
                NEXUS v{appInfo?.version ?? '1.0.41'} is up to date (local offline build — zero background telemetry)
              </div>
            </div>
            <StatusBadge label="v1.0.0 Current" tone="success" />
          </div>
        </GlassCard>
      </div>

      {/* 4. About NEXUS & Structured Redacted Logs */}
      <GlassCard className="space-y-4" testId="settings-about-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <NexusLogoMark size={44} />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold">NEXUS — Ultimate PC Toolbox</h3>
                <StatusBadge label={`v${appInfo?.version ?? '1.0.41'}`} tone="accent" />
                {appInfo?.portable_mode && <StatusBadge label="Portable Mode" tone="warning" />}
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Tauri 2 + Rust Core + React/TypeScript + SQLite WAL + {appInfo?.security.kdf} +{' '}
                {appInfo?.security.cipher}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-xs text-[var(--text-muted)] font-mono">
              Data Dir: {appInfo?.data_dir}
            </div>
            {onOpenAbout && (
              <GlassButton
                size="sm"
                variant="secondary"
                testId="settings-open-credits-btn"
                onClick={onOpenAbout}
              >
                <Info className="w-3.5 h-3.5" />
                Credits
              </GlassButton>
            )}
          </div>
        </div>

        {logs.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[var(--glass-border)]">
            <div className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Terminal className="w-3.5 h-3.5" /> Structured Audit Log (Automatic Secret Redaction Active)
            </div>
            <div className="liquid-glass-subtle rounded-xl p-3 max-h-36 overflow-y-auto font-mono text-[11px] space-y-1">
              {logs.slice(0, 20).map((l, idx) => (
                <div key={idx} className="text-[var(--text-muted)]">
                  <span className="text-[var(--nexus-accent-ink)]">[{l.level}]</span> [{l.module}]{' '}
                  {l.message}
                </div>
              ))}
            </div>
          </div>
        )}
      </GlassCard>

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reset Settings to Defaults?"
        message="Appearance, queue limits, and folder paths will be reset to defaults. Your Vault records and downloaded files will not be deleted."
        confirmLabel="Reset Settings"
        danger
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={handleReset}
      />

      <ConfirmDialog
        open={startupConfirmOpen}
        title="Confirm Startup Preference Change"
        message={`Do you want to ${
          draft.launch_on_startup ? 'disable' : 'enable'
        } launching NEXUS at system sign-in?`}
        confirmLabel="Confirm"
        onCancel={() => setStartupConfirmOpen(false)}
        onConfirm={() => {
          const next = { ...draft, launch_on_startup: !draft.launch_on_startup };
          setStartupConfirmOpen(false);
          persist(next, 'Startup preference updated.');
        }}
      />
    </div>
  );
};
