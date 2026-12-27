/** Settings page: appearance, living art, downloads, conversions, vault and privacy, and the rest. */
import { setSea, useSea } from '../utils/sea';
import { finishBig, finishesOn, setFinishes, tryFinish, watchFinishes } from '../utils/finish';
import { TmdbAccount } from './settings/TmdbAccount';
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SPRING } from '../utils/motion';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { AppWindow, ArchiveRestore, ArrowDownToLine, Check, Gauge, Image as ImageIcon, Info, Lock, Moon, Orbit, Palette, PanelLeft, RefreshCw, Smartphone, Sun, UserRound } from 'lucide-react';
import { SidebarEditor } from './settings/SidebarEditor';
import { Background } from './settings/Background';
import { Copies } from './settings/Copies';
import { ART } from './home/kinds';
import { homeNow, loadHome, sizeAll, useHomeStore } from './home/store';
import { Outside } from './settings/Outside';
import { Smooth } from './settings/Smooth';
import { SponsorOptions } from './media/SponsorOptions';
import { PixelAccount } from './settings/PixelAccount';
import { PhonePanel } from './settings/PhonePanel';
import { useLaSettings } from '../livingArt/laSettings';
import { SCENE_DEFS } from '../livingArt/scenes';
import { useHandoff } from '../utils/handoff';
import type { LaSceneChoice } from '../livingArt/laTypes';
import { AppInfo, AppSettings, LogEntry, ThemeId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { DEFAULT_ACCENT_HEX, normalizeAppearance, normalizeThemeId, REGISTERED_THEME_IDS, THEME_REGISTRY } from '../theme/themeRegistry';
import { ConfirmDialog, GlassButton, NexusLogoMark, SegmentedGlassBar } from '../components/GlassUI';
import { FolderRow, Group, Pick, Row, Stepper, SwitchRow } from '../components/Rows';
import { isMotionDisabled } from '../utils/motion';
import { revealLook } from '../utils/reveal';
import { bendNow, cardsRest, setBend, watchBend, type Bend } from '../utils/liquid';

const ACCENTS = [
  { name: 'Cyan', hex: '#38BDF8' },
  { name: 'Indigo', hex: '#6366F1' },
  { name: 'Violet', hex: '#A855F7' },
  { name: 'Green', hex: '#10B981' },
  { name: 'Rose', hex: '#F43F5E' },
  { name: 'Amber', hex: '#F59E0B' },
];

const SCENES: { id: LaSceneChoice; label: string }[] = [
  { id: 'auto', label: 'Changes by itself' },
  ...SCENE_DEFS.map((d) => ({ id: d.id as LaSceneChoice, label: d.label })),
];

const SIZES = ['small', 'medium', 'large'] as const;
const SECTIONS = [
  { id: 'look', label: 'Appearance', icon: Palette },
  { id: 'back', label: 'Background', icon: ImageIcon },
  { id: 'sidebar', label: 'Sidebar', icon: PanelLeft },
  { id: 'art', label: 'Living Art', icon: Orbit },
  { id: 'downloads', label: 'Downloads', icon: ArrowDownToLine },
  { id: 'files', label: 'Conversions', icon: RefreshCw },
  { id: 'vault', label: 'Vault and privacy', icon: Lock },
  { id: 'copies', label: 'Copies', icon: ArchiveRestore },
  { id: 'accounts', label: 'Accounts', icon: UserRound },
  { id: 'phone', label: 'Phone', icon: Smartphone },
  { id: 'smooth', label: 'Smoothness', icon: Gauge },
  { id: 'app', label: 'App and start-up', icon: AppWindow },
  { id: 'about', label: 'About', icon: Info },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/** One settings section. The one on its way out is only a picture of where you were: it says so
 *  (aria-hidden, inert), so nothing in it is offered as if it were still there to be used. */
const Section: React.FC<{ way: number; still: boolean; title: string; children: React.ReactNode }> = ({ way, still, title, children }) => {
  const present = useIsPresent();
  return (
    <motion.div
      custom={way}
      variants={{
        from: (w: number) => ({ opacity: 0, y: still ? 0 : 22 * w }),
        here: { opacity: 1, y: 0 },
        gone: (w: number) => ({ opacity: 0, y: still ? 0 : -14 * w, transition: { duration: still ? 0 : 0.12 } }),
      }}
      initial="from"
      animate="here"
      exit="gone"
      transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
      className="st-section"
      aria-hidden={!present || undefined}
      inert={!present}
    >
      <h2>{title}</h2>
      {children}
    </motion.div>
  );
};
const PLACE = 'nexus.settings.section';
const remembered = (): SectionId => {
  try {
    const v = sessionStorage.getItem(PLACE);
    return SECTIONS.find((s) => s.id === v)?.id ?? 'look';
  } catch {
    return 'look';
  }
};

interface Props {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenAbout?: () => void;
}

/** A small window in the colours of the theme it stands for. */
const ThemeCard: React.FC<{ id: ThemeId; mode: 'dark' | 'light'; accent: string; on: boolean; pick: () => void }> = ({ id, mode, accent, on, pick }) => {
  const def = THEME_REGISTRY[id];
  const { materials: m, semantic: s } = def.appearances[mode];
  const tint = s.useThemeNativeAccentByDefault && accent.toUpperCase() === DEFAULT_ACCENT_HEX ? s.defaultAccentHex : accent;
  return (
    <button type="button" role="radio" aria-checked={on} className="st-theme" data-testid={`settings-theme-card-${id}`} onClick={pick}>
      <span className="st-mini" style={{ background: m.ambient.gradient }} aria-hidden="true">
        <span style={{ background: m.elevated.bg, borderColor: m.elevated.border }}>
          <i style={{ background: tint }} />
          <i style={{ background: s.textMuted, opacity: 0.5 }} />
          <i style={{ background: s.textMuted, opacity: 0.5 }} />
          <i style={{ background: s.textMuted, opacity: 0.5 }} />
        </span>
        <span style={{ background: m.standard.bg, borderColor: m.standard.border }}>
          <b style={{ background: s.textPrimary }} />
          <b style={{ background: s.textMuted, opacity: 0.6 }} />
          <u style={{ background: tint }} />
        </span>
      </span>
      <span className="st-theme-name">
        {def.shortLabel}
        {on && <Check size={15} />}
      </span>
    </button>
  );
};

export const SettingsCenter: React.FC<Props> = ({ settings, onSettingsUpdated, notify, onOpenAbout }) => {
  const [at, setAt] = useState<SectionId>(remembered);
  const [way, setWay] = useState(1);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [askReset, setAskReset] = useState(false);
  const [la, setLa] = useLaSettings();
  // How large it is belongs to its widget; by hand it can have any size, and then none of the three is chosen.
  const art = useHomeStore((s) => s.home?.pages.flatMap((p) => p.items).find((i) => i.kind === 'art')), artSize = SIZES[ART.findIndex(([w, h]) => w === art?.w && h === art.h)] ?? null;
  useEffect(() => { if (!homeNow().home) void loadHome(); }, []);
  const bend = useSyncExternalStore(watchBend, bendNow), rests = useSyncExternalStore(watchBend, cardsRest);
  const sea = useSea();
  const moments = useSyncExternalStore(watchFinishes, finishesOn);
  const still = isMotionDisabled();

  useEffect(() => {
    nexusRpc<AppInfo>('app_info').then(setInfo).catch(() => undefined);
    nexusRpc<LogEntry[]>('logs_recent').then(setLogs).catch(() => undefined);
  }, []);

  // Every change is kept at once. Saves run one after the other, so a slow one
  // can never put back an older value, and only what changed is sent: a phone may
  // have changed something else in the meantime.
  const now = useRef(settings);
  now.current = settings;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const edit = useRef(0);
  const unsent = useRef<Partial<AppSettings>>({});
  const change = useCallback(
    (patch: Partial<AppSettings>) => {
      const next = { ...now.current, ...patch };
      now.current = next;
      onSettingsUpdated(next);
      unsent.current = { ...unsent.current, ...patch };
      const me = ++edit.current;
      queue.current = queue.current.then(async () => {
        if (me !== edit.current) return;
        const some = unsent.current;
        unsent.current = {};
        try {
          const saved = await nexusRpc<AppSettings>('settings_change', some as Record<string, unknown>);
          if (me === edit.current) onSettingsUpdated(saved);
        } catch (e) {
          notify(e instanceof Error ? e.message : 'This setting was not saved.', 'error');
          const real = await nexusRpc<AppSettings>('settings_get').catch(() => null);
          if (real && me === edit.current) onSettingsUpdated(real);
        }
      });
    },
    [notify, onSettingsUpdated]
  );
  const look = (patch: Partial<AppSettings>) => revealLook(() => change(patch));

  const open = (id: SectionId) => {
    if (id === at) return;
    const i = (x: SectionId) => SECTIONS.findIndex((s) => s.id === x);
    setWay(i(id) > i(at) ? 1 : -1);
    setAt(id);
    try { sessionStorage.setItem(PLACE, id); } catch { /* only a convenience */ }
  };

  /** A copy of NEXUS that was brought here, and the part of the settings somebody asked for elsewhere. */
  const [given, setGiven] = useState<File | null>(null);
  useHandoff('settings', (h) => {
    const id = SECTIONS.find((s) => s.id === h.intent)?.id;
    if (id) open(id);
    if (id === 'copies' && h.files?.length) setGiven(h.files[0]);
  });

  const reset = async () => {
    setAskReset(false);
    try {
      const fresh = await nexusRpc<AppSettings>('settings_reset');
      edit.current++;
      revealLook(() => onSettingsUpdated(fresh));
      notify('All settings are back to the start.', 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The settings were not reset.', 'error');
    }
  };

  const themeId = normalizeThemeId(settings.theme_id);
  const mode = normalizeAppearance(settings.theme);
  const gold = themeId === 'gold';
  const accent = settings.accent_color.toUpperCase();
  // Gold and Apple Classic have a colour of their own, shown first: gold, and the blue of macOS.
  const classic = themeId === 'classic';
  const native = (gold || classic) && accent === DEFAULT_ACCENT_HEX;
  const goldHex = gold ? (mode === 'dark' ? '#D4A853' : '#9A6B12') : mode === 'dark' ? '#0A84FF' : '#007AFF';
  const accents = gold || classic ? [{ name: gold ? 'Gold' : 'Blue', hex: DEFAULT_ACCENT_HEX, show: goldHex }, ...ACCENTS.filter((a) => a.hex !== DEFAULT_ACCENT_HEX)] : ACCENTS;
  const own = !accents.some((a) => a.hex === accent);
  const colourTimer = useRef<number | null>(null);
  const colour = (hex: string) => {
    onSettingsUpdated({ ...now.current, accent_color: hex });
    if (colourTimer.current) window.clearTimeout(colourTimer.current);
    colourTimer.current = window.setTimeout(() => change({ accent_color: hex }), 220);
  };

  const pages: Record<SectionId, React.ReactNode> = {
    back: <Background notify={notify} />,
    accounts: <><TmdbAccount notify={notify} /><PixelAccount/></>,
    sidebar: <SidebarEditor layout={settings.sidebar_layout} onChange={(sidebar_layout) => change({ sidebar_layout })} />,
    look: (
      <>
        <Group title="Theme">
          <div className="st-themes" role="radiogroup" aria-label="Theme">
            {REGISTERED_THEME_IDS.map((id) => (
              <ThemeCard key={id} id={id} mode={mode} accent={settings.accent_color} on={themeId === id} pick={() => themeId !== id && look({ theme_id: id, theme: mode })} />
            ))}
          </div>
          <Row title="Brightness">
            <SegmentedGlassBar<'dark' | 'light'>
              ariaLabel="Brightness"
              size="sm"
              value={mode}
              onChange={(theme) => look({ theme, theme_id: themeId })}
              options={[
                { id: 'light', label: 'Light', icon: <Sun size={14} />, testId: 'settings-theme-light' },
                { id: 'dark', label: 'Dark', icon: <Moon size={14} />, testId: 'settings-theme-dark' },
              ]}
            />
          </Row>
          <Row title="Accent colour">
            <div className="st-dots" role="radiogroup" aria-label="Accent colour">
              {accents.map((a) => {
                const shown = 'show' in a ? (a as { show: string }).show : a.hex;
                return (
                  <button key={a.hex} type="button" role="radio" aria-checked={accent === a.hex} aria-label={a.name} title={a.name} data-testid={a.name === 'Gold' ? 'accent-swatch-gold-default' : `accent-swatch-${a.hex}`} style={{ '--dot': shown } as React.CSSProperties} onClick={() => change({ accent_color: a.hex })} />
                );
              })}
              <label data-on={own || undefined} title="Another colour">
                <input type="color" aria-label="Another colour" value={native ? goldHex : accent} onChange={(e) => colour(e.target.value.toUpperCase())} />
              </label>
            </div>
          </Row>
        </Group>
        <Group title="Liquid glass">
          <Row title="Edges bend the background" off={themeId !== 'glassmorphism'} note={themeId !== 'glassmorphism' ? 'For the glass theme.' : rests ? 'The cards rest now: bending was too much for this graphics card. “Strong” does it all the same.' : 'Like thick glass. It shows best over a picture of yours. Auto stops it on the cards if this computer slows down.'}>
            <SegmentedGlassBar<Bend> ariaLabel="Liquid glass" size="sm" value={bend} onChange={setBend} options={[{ id: 'auto', label: 'Auto', testId: 'settings-bend-auto' }, { id: 'strong', label: 'Strong', testId: 'settings-bend-strong' }, { id: 'soft', label: 'Soft', testId: 'settings-bend-soft' }, { id: 'off', label: 'Off', testId: 'settings-bend-off' }]} />
          </Row>
        </Group>
        <Group title="Motion">
          <Row title="Animations" note="How much things move in the whole app.">
            <SegmentedGlassBar<AppSettings['animation_intensity']>
              ariaLabel="Animations"
              size="sm"
              value={settings.reduced_motion ? 'none' : settings.animation_intensity}
              onChange={(v) => change(v === 'none' ? { animation_intensity: v } : { animation_intensity: v, reduced_motion: false })}
              options={[
                { id: 'fluid', label: 'Full', testId: 'settings-motion-fluid' },
                { id: 'subtle', label: 'Less', testId: 'settings-motion-subtle' },
                { id: 'none', label: 'Off', testId: 'settings-motion-none' },
              ]}
            />
          </Row>
          <SwitchRow title="Reduce motion" note="Turns off everything that moves." on={settings.reduced_motion} onChange={(reduced_motion) => change({ reduced_motion })} testId="settings-reduced-motion" />
          <SwitchRow title="Finish animations" note="A small scene when a download, a conversion or a clean-up ends, fireworks when a countdown arrives." on={moments} onChange={setFinishes} testId="settings-moments" />
          <Row title="See them" off={!moments || isMotionDisabled()}>
            <button type="button" className="rw-btn" data-testid="settings-moments-try" disabled={!moments || isMotionDisabled()} onClick={() => tryFinish()}>Play one</button>
            <button type="button" className="rw-btn" data-testid="settings-moments-big" disabled={!moments || isMotionDisabled()} onClick={() => finishBig({ title: 'Summer holidays', text: 'The day has come' })}>Fireworks</button>
          </Row>
          <SwitchRow title="Sea details" note="A compass while NEXUS looks for something, water that rises while it works, a flag when it lands." on={sea} onChange={setSea} testId="settings-sea" />
        </Group>
        <Group title="Dynamic Island">
          <SwitchRow title="Show it at the top" note="Downloads, timers and messages in one pill. Off: small cards in the corner." on={settings.dynamic_island !== false} onChange={(dynamic_island) => change({ dynamic_island })} testId="settings-dynamic-island" />
          <Row title="Try it" note="Sends made-up messages, also very many at once." off={settings.dynamic_island === false}>
            <button type="button" className="rw-btn" data-testid="settings-island-test" disabled={settings.dynamic_island === false} onClick={() => window.dispatchEvent(new Event('nexus-island-test'))}>Open the test bar</button>
          </Row>
        </Group>
      </>
    ),
    art: (
      <>
        <Group note="A small world in 3D on your Home, and nothing around it. A tap on it opens the whole window." testId="settings-living-art-card">
          <SwitchRow title="Show it on Home" on={la.enabled} onChange={(enabled) => setLa({ enabled })} testId="settings-la-enabled" />
        </Group>
        <Group title="Picture">
          <div className="st-scenes" role="radiogroup" aria-label="Picture" data-off={!la.enabled || undefined}>
            {SCENES.map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={la.scene === o.id} disabled={!la.enabled} data-testid={`settings-la-scene-${o.id}`} onClick={() => setLa({ scene: o.id })}>
                {o.label}
              </button>
            ))}
          </div>
          <SwitchRow title="Changes over time" note="Colours and movement follow the minutes." on={la.autoEvolve} off={!la.enabled} onChange={(autoEvolve) => setLa({ autoEvolve })} testId="settings-la-evolution" />
        </Group>
        <Group title="Size and quality">
          <Row title="Size" note={art ? "On Home its corner can be pulled to any other size." : "Put Living Art on Home first: Customize, then Add widgets."} off={!la.enabled || !art}>
            <SegmentedGlassBar<'small' | 'medium' | 'large'> ariaLabel="Size" size="sm" value={artSize} onChange={(size) => sizeAll('art', ART[SIZES.indexOf(size)])} options={[{ id: 'small', label: 'Small', testId: 'settings-la-size-small' }, { id: 'medium', label: 'Medium', testId: 'settings-la-size-medium' }, { id: 'large', label: 'Big', testId: 'settings-la-size-large' }]} />
          </Row>
          <Row title="Movement" off={!la.enabled}>
            <SegmentedGlassBar<'low' | 'balanced' | 'high'> ariaLabel="Movement" size="sm" value={la.intensity} onChange={(intensity) => setLa({ intensity })} options={[{ id: 'low', label: 'Calm', testId: 'settings-la-intensity-low' }, { id: 'balanced', label: 'Balanced', testId: 'settings-la-intensity-balanced' }, { id: 'high', label: 'Lively', testId: 'settings-la-intensity-high' }]} />
          </Row>
          <Row title="Quality" note="Lower is lighter on the graphics card." off={!la.enabled}>
            <SegmentedGlassBar<'auto' | 'high' | 'medium' | 'low'> ariaLabel="Quality" size="sm" value={la.quality} onChange={(quality) => setLa({ quality })} options={[{ id: 'auto', label: 'Auto', testId: 'settings-la-quality-auto' }, { id: 'high', label: 'High', testId: 'settings-la-quality-high' }, { id: 'medium', label: 'Medium', testId: 'settings-la-quality-medium' }, { id: 'low', label: 'Low', testId: 'settings-la-quality-low' }]} />
          </Row>
          <SwitchRow title="Still picture" note="Shows the picture without moving it." on={la.reducedMotion} off={!la.enabled} onChange={(reducedMotion) => setLa({ reducedMotion })} testId="settings-la-reduced-motion" />
        </Group>
      </>
    ),
    downloads: (
      <><Group note="For the Download Manager.">
        <FolderRow title="Folder" value={settings.download_dir} onChange={(download_dir) => change({ download_dir })} onError={(m) => notify(m, 'error')} testId="settings-download-dir" />
        <SwitchRow title="Sort into folders" note="Videos, music, pictures, documents and so on." on={settings.auto_organize_folders} onChange={(auto_organize_folders) => change({ auto_organize_folders })} />
        <Row title="At the same time" note="The others wait for their turn.">
          <Stepper label="Downloads at the same time" testId="settings-max-downloads" min={1} max={16} value={settings.max_simultaneous_downloads} onChange={(max_simultaneous_downloads) => change({ max_simultaneous_downloads })} />
        </Row>
        <SwitchRow title="Speed limit" on={settings.speed_limit_kbps > 0} onChange={(on) => change({ speed_limit_kbps: on ? 2048 : 0 })} testId="settings-speed-limit-on" />
        {settings.speed_limit_kbps > 0 && (
          <Row title="Not faster than">
            <Stepper label="Speed limit" unit="KB/s" step={256} min={16} max={1048576} value={settings.speed_limit_kbps} onChange={(speed_limit_kbps) => change({ speed_limit_kbps })} testId="settings-speed-limit" />
          </Row>
        )}
      </Group><SponsorOptions/></>
    ),
    files: (
      <Group note="For the Converter and PDF Studio.">
        <FolderRow title="Folder" value={settings.conversion_output_dir} onChange={(conversion_output_dir) => change({ conversion_output_dir })} onError={(m) => notify(m, 'error')} testId="settings-conversion-dir" />
        <Row title="Quality" note="You can change it for each conversion.">
          <Pick aria-label="Quality" value={settings.default_conversion_quality} onChange={(e) => change({ default_conversion_quality: e.target.value as AppSettings['default_conversion_quality'] })}>
            <option value="lossless">Best possible</option>
            <option value="high">High</option>
            <option value="balanced">Balanced</option>
            <option value="compact">Small files</option>
          </Pick>
        </Row>
        <SwitchRow title="Keep details of the file" note="Date, camera, place and similar, where the new format has room for them." on={settings.preserve_metadata} onChange={(preserve_metadata) => change({ preserve_metadata })} />
      </Group>
    ),
    vault: (
      <>
        <Group title="Private Vault">
          <Row title="Locks by itself after">
            <Stepper label="Minutes until the vault locks" unit="min" min={1} max={1440} value={settings.vault_auto_lock_minutes} onChange={(vault_auto_lock_minutes) => change({ vault_auto_lock_minutes })} />
          </Row>
          <Row title="Copied passwords disappear after" note="They are removed from the clipboard.">
            <Stepper label="Seconds until the clipboard is emptied" unit="s" step={5} min={5} max={300} value={settings.clipboard_auto_clear_secs} onChange={(clipboard_auto_clear_secs) => change({ clipboard_auto_clear_secs })} />
          </Row>
          <SwitchRow title="Hide notes in the list" on={settings.redact_previews} onChange={(redact_previews) => change({ redact_previews })} />
        </Group>
      </>
    ),
    copies: <Copies change={change} notify={notify} given={given} />,
    smooth: <Smooth settings={settings} info={info} change={look} notify={notify} />,
    app: (
      <>
        <Outside settings={settings} change={change} onSaved={onSettingsUpdated} notify={notify} />
        <Group title="Messages">
          <SwitchRow title="Show messages" note="Problems are always shown." on={settings.notifications_enabled} onChange={(notifications_enabled) => change({ notifications_enabled })} />
        </Group>
        <Group title="Start-up and closing" note="Start-up works in the Windows app.">
          <SwitchRow title="Open when I sign in" on={settings.launch_on_startup} onChange={(launch_on_startup) => change({ launch_on_startup })} testId="settings-startup" />
          <SwitchRow title="Start hidden" note="Only when it opens by itself." on={settings.start_minimized} off={!settings.launch_on_startup} onChange={(start_minimized) => change({ start_minimized })} />
          <SwitchRow title="Keep running when I close the window" note="NEXUS stays beside the clock." on={Boolean(settings.minimize_to_tray)} onChange={(minimize_to_tray) => change({ minimize_to_tray })} testId="settings-tray" />
        </Group>
        <Group>
          <Row title="Start over" note="Your passwords, files and downloads stay.">
            <GlassButton size="sm" variant="danger" onClick={() => setAskReset(true)} testId="settings-reset-btn">Reset settings</GlassButton>
          </Row>
        </Group>
      </>
    ),
    phone: <PhonePanel on={Boolean(settings.phone_access)} onChange={(phone_access) => change({ phone_access })} />,
    about: (
      <>
        <div className="st-about" data-testid="settings-about-card">
          <NexusLogoMark size={84} />
          <h3>NEXUS</h3>
          <p>{info ? `Version ${info.version}${info.portable_mode ? ', portable' : ''}` : ' '}</p>
          {onOpenAbout && <GlassButton size="sm" onClick={onOpenAbout} testId="settings-open-credits-btn">Credits</GlassButton>}
        </div>
        <Group note="NEXUS does not look for new versions by itself. You install them from the Setup.">
          <Row title="Data folder" stack><code className="rw-code">{info?.data_dir ?? ''}</code></Row>
          {info && <Row title="Vault protection" stack><code className="rw-code">{info.security.kdf}, {info.security.cipher}</code></Row>}
        </Group>
        {logs.length > 0 && (
          <Group title="Recent activity" note="Useful when something goes wrong. Passwords are never written here.">
            <ul className="st-log">
              {logs.slice(0, 20).map((l, i) => (
                <li key={i} data-level={l.level.toLowerCase()}><b>{l.module}</b> {l.message}</li>
              ))}
            </ul>
          </Group>
        )}
      </>
    ),
  };

  const title = SECTIONS.find((s) => s.id === at)!.label;
  return (
    <div className="fw st" data-testid="settings-module">
      <div className="st-work">
        <nav aria-label="Settings" className="st-nav nexus-card-standard">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={id === at ? 'page' : undefined} data-testid={`settings-section-${id}`} onClick={(e) => { open(id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center', behavior: still ? 'auto' : 'smooth' }); }}>
              {id === at && <motion.i layoutId="st-pill" className="st-pill" transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }} />}
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="st-page">
          <AnimatePresence mode="popLayout" initial={false} custom={way}>
            <Section key={at} way={way} still={still} title={title}>{pages[at]}</Section>
          </AnimatePresence>
        </div>
      </div>
      <ConfirmDialog open={askReset} title="Reset all settings?" message="Appearance, folders and limits go back to how they were at the start. Passwords, files and downloads stay." confirmLabel="Reset settings" danger onCancel={() => setAskReset(false)} onConfirm={reset} />
    </div>
  );
};
