/** The shell of the app: sidebar, top bar, Dynamic Island, the page that is open, search (Ctrl+K) and messages. The list of pages is NAV_ITEMS. */
import { WindowLights } from './components/WindowLights';
import { SPRING } from './utils/motion';
import React, {
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  Check,
  Info,
  PanelLeft,
  LayoutGrid,
  Moon,
  Palette,
  Search,
  ShieldAlert,
  Sun,
  Unlock,
  X,

} from 'lucide-react';
import {
  AppNotification,
  AppSettings,
  DashboardOverview,
  ModuleId,
  PdfStudioTabId,
  ThemeId,
} from './types/nexus';
import { copyTextToClipboard, nexusRpc, NexusRpcError } from './api/client';
import {
  applyThemeToDocument,
  normalizeAppearance,
  normalizeThemeId,
  readThemeBootSnapshot,
  REGISTERED_THEME_IDS,
  THEME_REGISTRY,
} from './theme/themeRegistry';
import {
  APPLE_SPRING_SIDEBAR,
  GlassModal,
  ModuleErrorBoundary,
  Quiet,
  NexusLogoMark,
  ToolCascadeStage,
  isDialogOpen,
} from './components/GlassUI';
import { HomeDashboard as HomePage } from './modules/HomeDashboard';
import { Backdrop } from './modules/home/Backdrop';
import { IslandView } from './island/IslandView';
import { LiveDockHost } from './modules/live/DockHost';
import { island } from './island';
import { TestBar } from './island/TestBar';
import { useIslandSources } from './island/sources';
import { useCodes } from './island/codes';
import { useCountReminders } from './modules/count/reminders';
import { NotificationPanel } from './components/NotificationPanel';
import { revealLook } from './utils/reveal';
import { GlassLights } from './components/GlassLights';
import { Tips } from './components/Tips';
import { startPointerLight } from './utils/pointerLight';
import { startChoices } from './utils/choices';
import { Spotlight } from './components/Spotlight';
import { subscribeLink, subscribeSettled } from './state/activity';
import { lastOverview, tellOverview, useOverview } from './state/overview';
import { detectMediaPlatform } from './utils/platformDetect';
import { handOff } from './utils/handoff';
import { opened } from './utils/ask';
import { tellMoment } from './utils/settledMoment';
import { Moments } from './components/Moment';
import { saidCopied, watchCopies } from './utils/copied';
import { isMotionDisabled, watchCalm } from './utils/motion';
import { watchScreen } from './utils/pace';
import {
  SidebarNav,
} from './components/SidebarNav';
import { applyLayout } from './types/sidebar';
import { nexusAiStore, useNexusAiPart } from './api/aiService';

const MODULE_LOADERS = {
  transfers: () => import('./modules/Transfers').then(m => ({default:m.Transfers})),
  ai: () => import('./modules/AiAssistant').then((m) => ({ default: m.AiAssistant })),
  media: () =>
    import('./modules/MediaDownloader').then((m) => ({ default: m.MediaDownloader })),
  live: () =>
    import('./modules/NexusLive').then((m) => ({ default: m.NexusLive })),
  downloads: () =>
    import('./modules/DownloadManager').then((m) => ({ default: m.DownloadManager })),
  converter: () =>
    import('./modules/FileConverter').then((m) => ({ default: m.FileConverter })),
  compressor: () =>
    import('./modules/UniversalCompressor').then((m) => ({
      default: m.UniversalCompressor,
    })),
  'images-pdf': () =>
    import('./modules/PdfStudio').then((m) => ({ default: m.PdfStudio })),
  virus: () => import('./modules/VirusTotal').then((m) => ({ default: m.VirusTotal })),
  security: () => import('./modules/Security').then((m) => ({ default: m.Security })),
  imgworkshop: () => import('./modules/ImgWorkshop').then((m) => ({ default: m.ImgWorkshop })),
  qr: () => import('./modules/QrStudio').then((m) => ({ default: m.QrStudio })),
  vault: () =>
    import('./modules/PrivateVault').then((m) => ({ default: m.PrivateVault })),
  count: () => import('./modules/NxCount').then((m) => ({ default: m.NxCount })),
  tempmail: () =>
    import('./modules/TempMail').then((m) => ({ default: m.TempMail })),
  tempnumber: () =>
    import('./modules/TempNumber').then((m) => ({ default: m.TempNumber })),
  analyzer: () =>
    import('./modules/PcAnalyzer').then((m) => ({ default: m.PcAnalyzer })),
  cleaner: () =>
    import('./modules/SystemCleaner').then((m) => ({ default: m.SystemCleaner })),
  settings: () =>
    import('./modules/SettingsCenter').then((m) => ({ default: m.SettingsCenter })),
} as const;

/** Like the others below: a click in the sidebar must not draw again the whole page that is being left. */
const HomeDashboard = React.memo(HomePage);
const SmoothTest = React.lazy(() => import('./components/SmoothTest').then((m) => ({ default: m.SmoothTest })));
const AboutModal = React.lazy(() => import('./components/AboutModal').then((m) => ({ default: m.AboutModal })));
const Transfers = React.memo(React.lazy(MODULE_LOADERS.transfers));
const AiAssistant = React.memo(React.lazy(MODULE_LOADERS.ai));
const MediaDownloader = React.memo(React.lazy(MODULE_LOADERS.media));
const NexusLive = React.memo(React.lazy(MODULE_LOADERS.live));
const DownloadManager = React.memo(React.lazy(MODULE_LOADERS.downloads));
const FileConverter = React.memo(React.lazy(MODULE_LOADERS.converter));
const UniversalCompressor = React.memo(React.lazy(MODULE_LOADERS.compressor));
const PdfStudio = React.memo(React.lazy(MODULE_LOADERS['images-pdf']));
const VirusTotal = React.memo(React.lazy(MODULE_LOADERS.virus));
const Security = React.memo(React.lazy(MODULE_LOADERS.security));
const ImgWorkshop = React.memo(React.lazy(MODULE_LOADERS.imgworkshop));
const QrStudio = React.memo(React.lazy(MODULE_LOADERS.qr));
const PrivateVault = React.memo(React.lazy(MODULE_LOADERS.vault));
const NxCount = React.memo(React.lazy(MODULE_LOADERS.count));
const TempMail = React.memo(React.lazy(MODULE_LOADERS.tempmail));
const TempNumber = React.memo(React.lazy(MODULE_LOADERS.tempnumber));
const PcAnalyzer = React.memo(React.lazy(MODULE_LOADERS.analyzer));
const SystemCleaner = React.memo(React.lazy(MODULE_LOADERS.cleaner));
const SettingsCenter = React.memo(React.lazy(MODULE_LOADERS.settings));

function preloadModuleChunk(id: ModuleId) {
  if (id === 'home') return;
  const loader = MODULE_LOADERS[id as keyof typeof MODULE_LOADERS];
  if (loader) {
    loader().catch(() => {});
  }
}

interface UiToast {
  id: string;
  title: string;
  message: string;
  tone: 'success' | 'error' | 'info';
  timestamp: string;
  at: number;
  /** Comes from the engine, not from this window. */
  stored?: boolean;
  read: boolean;
}

import { NAV_GROUPS, NAV_ITEMS } from './navItems';
import { ToolNames } from './components/PageHead';
import { Shortcuts } from './components/Shortcuts';
import { DropAnywhere } from './components/DropAnywhere';
import { WhenDone } from './components/WhenDone';
import { useAround } from './utils/around';
import { SMOOTH_TEST } from './utils/smooth';
import { onPhone } from './utils/phone';
import { bendCards, liquidRef } from './utils/liquid';
import { startDrop } from './utils/drop';
import { LANG } from './utils/lang';

const paneOfBar = liquidRef({ edge: 14, bend: 46, blur: 4, split: 0.1 });
const paneOfSide = liquidRef({ edge: 26, bend: 70, blur: 7 });

/** Names that fit under an icon on a phone. */
const SHORT_LABEL: Partial<Record<ModuleId, string>> = { media: 'Media', downloads: 'Downloads', vault: 'Vault', cleaner: 'Cleaner', converter: 'Converter' };

const navIndex = (id: ModuleId) => NAV_ITEMS.findIndex((n) => n.id === id);

/** Modules presented exclusively inside the expandable OTHER section. */
const ALTRO_MODULE_IDS: readonly ModuleId[] = [
  'live',
  'tempmail',
  'tempnumber',
  'qr',
  'downloads',
];

function resolveRouteFromHash(rawHash: string): {
  moduleId: ModuleId | null;
  pdfTab?: PdfStudioTabId;
} {
  const clean = rawHash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!clean) return { moduleId: null };
  if (['ai', 'nexus-ai', 'ollama', 'multibrain', 'nexus-multibrain', 'agents', 'agent-ai', 'agentai', 'workflow'].includes(clean)) {
    return { moduleId: 'ai' };
  }
  if (clean === 'vault' || clean === 'pc-vault' || clean === 'private-vault') {
    return { moduleId: 'vault' };
  }
  if (clean === 'tempmail' || clean === 'tempalias' || clean === 'temp-alias' || clean === 'temp-mail' || clean === 'disposable-mail') {
    return { moduleId: 'tempmail' };
  }
  if (['count', 'nx-count', 'nxcount', 'countdown', 'countdowns'].includes(clean)) {
    return { moduleId: 'count' };
  }
  if (['virus', 'virus-total', 'virustotal', 'antivirus'].includes(clean)) {
    return { moduleId: 'virus' };
  }
  if (clean === 'analyzer' || clean === 'pc-analyzer') {
    return { moduleId: 'analyzer' };
  }
  if (
    clean === 'cleaner' ||
    clean === 'system-cleaner' ||
    clean === 'storage-xray' ||
    clean === 'xray'
  ) {
    return { moduleId: 'cleaner' };
  }
  if (clean === 'compressor' || clean === 'universal-compressor' || clean === 'compress') {
    return { moduleId: 'compressor' };
  }
  if (clean === 'live' || clean === 'nexus-live' || clean === 'iptv') {
    return { moduleId: 'live' };
  }
  if (['imgworkshop', 'img-workshop', 'poster', 'poster-studio', 'bg-remover', 'remove-background', 'cutout'].includes(clean)) {
    return { moduleId: 'imgworkshop' };
  }
  if (['security', 'nexus-security', 'redact', 'blur', 'encrypt', 'lock'].includes(clean)) {
    return { moduleId: 'security' };
  }
  if (clean === 'pdf' || clean === 'pdf-studio') {
    return { moduleId: 'images-pdf', pdfTab: 'compress' };
  }
  if (clean === 'images-pdf' || clean === 'images-to-pdf' || clean === 'img2pdf') {
    return { moduleId: 'images-pdf', pdfTab: 'images-to-pdf' };
  }
  const direct = NAV_ITEMS.find((n) => n.id === clean);
  return { moduleId: direct ? direct.id : null };
}

const BOOT_SNAPSHOT = readThemeBootSnapshot();

const DEFAULT_SETTINGS: AppSettings = {
  transfers_share_base: 'https://puthenpurayilreison-design.github.io/NEXUS/',
  theme_id: BOOT_SNAPSHOT.theme_id,
  theme: BOOT_SNAPSHOT.theme,
  accent_color: BOOT_SNAPSHOT.accent_color,
  animation_intensity: BOOT_SNAPSHOT.animation_intensity,
  reduced_motion: BOOT_SNAPSHOT.reduced_motion,
  sidebar_collapsed: false,
  sidebar_altro_open: false,
  download_dir: '',
  max_simultaneous_downloads: 3,
  speed_limit_kbps: 0,
  auto_organize_folders: true,
  default_conversion_quality: 'high',
  preserve_metadata: true,
  conversion_output_dir: '',
  vault_auto_lock_minutes: 15,
  clipboard_auto_clear_secs: 20,
  redact_previews: true,
  backup_dir: '',
  auto_backup_enabled: false,
  code_copy: false,
  code_system: false,
  notifications_enabled: true,
  launch_on_startup: false,
  start_minimized: false,
  minimize_to_tray: false,
  hotkey: '',
  send_to: true,
  clipboard_offers: true,
  keep_awake: true,
  play_aside: true,
  play_downloads_wait: false,
  copy_every: 'never',
  copy_keep: 5,
  update_channel: 'stable',
  auto_check_updates: true,
  dynamic_island: true,
  dashboard_widgets: [
    { id: 'telemetry', title: 'Live System Telemetry', visible: true, order: 0 },
    { id: 'downloads', title: 'Active Downloads', visible: true, order: 1 },
    { id: 'vault', title: 'Private Vault Status', visible: true, order: 2 },
    { id: 'quick_launch', title: 'Quick Module Launch', visible: true, order: 3 },
    { id: 'recent_files', title: 'Recent Files & Conversions', visible: true, order: 4 },
  ],
};

export const App: React.FC = () => {
  const initialRoute =
    typeof window !== 'undefined' && window.location.hash
      ? resolveRouteFromHash(window.location.hash)
      : { moduleId: null };

  const [activeModule, setActiveModule] = useState<ModuleId>(
    initialRoute.moduleId || 'home'
  );
  const [pendingModule, setPendingModule] = useState<ModuleId>(
    initialRoute.moduleId || 'home'
  );
  const [bellPulseSeq, setBellPulseSeq] = useState(0);
  const activeModuleRef = useRef(activeModule);
  activeModuleRef.current = activeModule;
  /** 1 when the next page stands below in the sidebar, -1 when above. */
  const pageWay = useRef<1 | -1>(1);
  /** For effects that run before the function below exists. */
  const navigateRef = useRef<(id: ModuleId) => void>(() => undefined);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const [titleAway, setTitleAway] = useState(false);
  /** Something of the page is under the bar above. */
  const [under, setUnder] = useState(false);
  const [pdfInitialTab, setPdfInitialTab] = useState<PdfStudioTabId>(
    initialRoute.pdfTab || 'images-to-pdf'
  );

  useEffect(() => {
    const onHashChange = () => {
      const target = resolveRouteFromHash(window.location.hash);
      if (target.moduleId && ALTRO_MODULE_IDS.includes(target.moduleId)) {
        altroNavIntentRef.current = true;
        ensureAltroRevealed(target.moduleId);
      }
      if (target.moduleId) {
        const next = target.moduleId, tab = target.pdfTab;
        pageWay.current = navIndex(next) >= navIndex(activeModuleRef.current) ? 1 : -1;
        setPendingModule(next);
        startTransition(() => {
          setActiveModule(next);
          if (tab) setPdfInitialTab(tab);
        });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    // Warm lazy module chunks shortly after initial paint so the very first click
    // on every tool plays its tactile beat + stagger cascade with zero chunk-fetch lag.
    // One after the other and only in quiet moments: all at once they competed with
    // the first page for the processor.
    const waiting = Object.keys(MODULE_LOADERS) as ModuleId[];
    let warmTimer = 0;
    const warm = () => {
      const id = waiting.shift();
      if (!id) return setAboutNear(true);
      preloadModuleChunk(id);
      warmTimer = window.setTimeout(() => window.requestIdleCallback(warm, { timeout: 1500 }), 60);
    };
    warmTimer = window.setTimeout(warm, 900);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.clearTimeout(warmTimer);
    };
  }, []);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const [notifications, setNotifications] = useState<UiToast[]>([]);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false), [keysOpen, setKeysOpen] = useState(false), openKeys = useCallback(() => setKeysOpen(true), []);
  const navRef = useRef<{ id: ModuleId }[]>([]), visited = useRef(false);
  // The credits come in when the pages are warm, or at once if someone asks before; then they stay, to close softly.
  const [aboutNear, setAboutNear] = useState(false);
  useEffect(() => {
    if (aboutOpen) setAboutNear(true);
  }, [aboutOpen]);
  const [toasts, setToasts] = useState<UiToast[]>([]);
  const [editCtxMenu, setEditCtxMenu] = useState<{
    x: number;
    y: number;
    isInput: boolean;
    hasSelection: boolean;
    target: HTMLInputElement | HTMLTextAreaElement | null;
  } | null>(null);

  // Suppress browser context menus (Edge/Chromium QR/Translate/Inspect) and provide a native Glassmorphic edit menu on inputs/text
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const el = e.target as HTMLElement | null;
      const inputEl = el?.closest(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]), textarea'
      ) as HTMLInputElement | HTMLTextAreaElement | null;

      if (inputEl && !inputEl.disabled) {
        const isPass = inputEl instanceof HTMLInputElement && inputEl.type === 'password';
        const selStart = inputEl.selectionStart ?? 0;
        const selEnd = inputEl.selectionEnd ?? 0;
        const hasSel = !isPass && selEnd > selStart;
        const menuW = 168;
        const menuH = 152;
        setEditCtxMenu({
          x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
          y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8)),
          isInput: !inputEl.readOnly,
          hasSelection: hasSel,
          target: inputEl,
        });
        return;
      }

      const winSel = window.getSelection()?.toString() || '';
      if (winSel.trim().length > 0) {
        const menuW = 168;
        const menuH = 56;
        setEditCtxMenu({
          x: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
          y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8)),
          isInput: false,
          hasSelection: true,
          target: null,
        });
        return;
      }

      setEditCtxMenu(null);
    };

    const closeCtx = () => setEditCtxMenu(null);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditCtxMenu(null);
    };

    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('mousedown', closeCtx);
    window.addEventListener('scroll', closeCtx, true);
    window.addEventListener('resize', closeCtx);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('mousedown', closeCtx);
      window.removeEventListener('scroll', closeCtx, true);
      window.removeEventListener('resize', closeCtx);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

  useEffect(() => startPointerLight(), []);
  useEffect(startChoices, []);
  useEffect(() => watchCopies(), []);

  // Global Spotlight Search
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  // Sensitive Clipboard Auto-Clear Countdown
  const [clipboardRemaining, setClipboardRemaining] = useState<number>(0);
  const clipboardTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (clipboardTimerRef.current) {
        window.clearInterval(clipboardTimerRef.current);
      }
    },
    []
  );

  const notificationsEnabledRef = useRef<boolean>(true);
  const islandOn = settings.dynamic_island !== false;
  const islandRef = useRef(islandOn);
  islandRef.current = islandOn;
  useEffect(() => {
    notificationsEnabledRef.current = settings.notifications_enabled;
  }, [settings.notifications_enabled]);

  const notify = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info', as?: { kind: string; title: string; open?: () => void }) => {
      const entry: UiToast = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title:
          tone === 'success' ? 'Done' : tone === 'error' ? 'That did not work' : 'NEXUS',
        message,
        tone,
        timestamp: new Date().toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' }),
        at: Date.now(),
        read: !notificationsEnabledRef.current && tone !== 'error',
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 50));
      if (islandRef.current && (notificationsEnabledRef.current || tone === 'error')) {
        const short = !as && tone !== 'error' && message.length < 64;
        island.alert({
          id: `note:${tone}:${message}`,
          open: as?.open,
          kind: as ? as.kind : tone === 'success' ? 'done' : tone === 'error' ? 'error' : 'note',
          title: as?.title ?? (short ? message : entry.title),
          text: short ? undefined : message,
          ttl: Math.min(9000, (tone === 'error' ? 5200 : 2800) + Math.max(0, message.length - 60) * 35),
        });
        return;
      }
      if (notificationsEnabledRef.current || tone === 'error') {
        setToasts((prev) => [entry, ...prev].slice(0, 2));
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== entry.id));
        }, Math.min(9000, 3200 + Math.max(0, message.length - 60) * 35));
      }
    },
    []
  );

  /** Cut and Copy of the menu above a text. In a field the browser does it itself: Ctrl+Z knows what was there, and nothing is taken away that was not copied. */
  const take = (what: 'cut' | 'copy') => {
    const field = editCtxMenu?.target;
    setEditCtxMenu(null);
    if (field) {
      field.focus();
      if (!document.execCommand(what)) notify(`That did not work. Press Ctrl+${what === 'cut' ? 'X' : 'C'} instead.`, 'info');
      return;
    }
    const words = window.getSelection()?.toString();
    if (words) void copyTextToClipboard(words).then((ok) => { if (!ok) notify('That was not copied. Press Ctrl+C instead.', 'info'); });
  };

  // Something asked by hand that did not work always says why, also where a page forgot to.
  useEffect(() => {
    let hand = 0;
    const touch = () => {
      hand = Date.now();
    };
    const lost = (e: PromiseRejectionEvent) => {
      if (!(e.reason instanceof NexusRpcError)) {
        // Not an answer of the engine: a picture that does not open, a piece of the page. It stays in the console as it is.
        const what = `${e.reason?.name ?? ''} ${e.reason?.message ?? e.reason ?? ''}`;
        if (Date.now() - hand < 4000 && !/abort|interrupted|skipped|NotAllowed|ResizeObserver/i.test(what)) notify('Something went wrong with that. Try once more.', 'error');
        return;
      }
      e.preventDefault();
      if (Date.now() - hand < 12_000) notify(e.reason.message, 'error');
      else console.warn('Not answered:', e.reason.message);
    };
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    window.addEventListener('unhandledrejection', lost);
    return () => {
      window.removeEventListener('pointerdown', touch, true);
      window.removeEventListener('keydown', touch, true);
      window.removeEventListener('unhandledrejection', lost);
    };
  }, [notify]);

  // Of the readings only the padlock is of interest here: the whole window must not be drawn again every two seconds.
  const vaultInitialized = useOverview((o) => Boolean(o?.vault?.initialized));
  const vaultUnlocked = useOverview((o) => Boolean(o?.vault?.unlocked));

  // One question at a time: on a busy machine the answers used to pile up and
  // an old one could replace a newer one.
  const overviewAsked = useRef(false);
  const refreshOverview = useCallback(async () => {
    if (overviewAsked.current) return;
    overviewAsked.current = true;
    try {
      tellOverview({ reading: await nexusRpc<DashboardOverview>('dashboard_overview'), wrong: null });
    } catch (e) {
      // Said only by a Home that has nothing to show: the next reading comes in a moment.
      tellOverview({ wrong: e instanceof Error ? e.message : String(e) });
    } finally {
      overviewAsked.current = false;
    }
  }, []);

  // Stored notifications (finished downloads, mails, conversions). They were
  // read at the start only: whatever happened later never reached this list.
  const loadNotifications = useCallback(() => {
    nexusRpc<AppNotification[]>('notifications_list')
      .then((rows) => {
        if (!Array.isArray(rows)) return;
        const stored: UiToast[] = rows.map((r) => ({
          id: r.id,
          title: r.title,
          message: r.message,
          tone: r.level === 'error' ? 'error' : r.level === 'success' ? 'success' : 'info',
          timestamp: new Date(r.created_at).toLocaleTimeString(LANG, {
            hour: '2-digit',
            minute: '2-digit',
          }),
          at: new Date(r.created_at).getTime(),
          stored: true,
          read: r.read,
        }));
        setNotifications((prev) =>
          [...prev.filter((p) => !p.stored), ...stored]
            .sort((a, b) => b.at - a.at)
            .slice(0, 60)
        );
      })
      .catch(() => {});
  }, []);
  useEffect(
    () => subscribeSettled(() => window.setTimeout(loadNotifications, 250)),
    [loadNotifications]
  );

  useEffect(() => subscribeSettled((s) => void tellMoment(s)), []);

  // Load persisted settings, SQLite notifications & dashboard overview on startup
  useEffect(() => {
    nexusRpc<AppSettings>('settings_get')
      .then((loaded) => {
        const merged: AppSettings = {
          ...loaded,
          theme_id: normalizeThemeId(loaded.theme_id),
          theme: normalizeAppearance(loaded.theme),
        };
        // r37: if the mount deep-linked into an OTHER module, keep the section
        // open even when the persisted payload still says closed (the mount
        // effect has already persisted the open state); an explicit user
        // close always wins over both.
        if (
          altroNavIntentRef.current &&
          ALTRO_MODULE_IDS.includes(pendingModuleRef.current) &&
          !altroUserClosedRef.current &&
          !merged.sidebar_altro_open
        ) {
          merged.sidebar_altro_open = true;
          void nexusRpc('settings_change', { sidebar_altro_open: true }).catch(
            () => undefined
          );
        }
        setSettings(merged);
      })
      .catch(() => {});
    loadNotifications();
    refreshOverview();
  }, [refreshOverview, loadNotifications]);

  useEffect(() => watchCalm(), []);
  useEffect(() => watchScreen(), []);

  // Dismiss quick theme popover on outside click or Escape
  useEffect(() => {
    if (!themeMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setThemeMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [themeMenuOpen]);

  // Live poll overview while on Home Dashboard & window visible
  useEffect(() => {
    if (activeModule !== 'home') return;
    refreshOverview();
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      refreshOverview();
    }, 2000);
    return () => window.clearInterval(id);
  }, [activeModule, refreshOverview]);

  // Keep Vault lock indicator synchronized across Sidebar & Topbar if auto-lock expires in background
  useEffect(() => {
    if (!vaultUnlocked || activeModule === 'home' || activeModule === 'vault') {
      return;
    }
    let inFlight = false;
    const checkVaultLock = async () => {
      if (inFlight || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      inFlight = true;
      try {
        const st = await nexusRpc<{ unlocked: boolean }>('vault_status');
        if (!st.unlocked) {
          refreshOverview();
        }
      } catch {
        // ignore transient poll error
      } finally {
        inFlight = false;
      }
    };
    const id = window.setInterval(checkVaultLock, 5000);
    const onVis = () => {
      if (document.visibilityState === 'visible') checkVaultLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [vaultUnlocked, activeModule, refreshOverview]);

  // Synchronously apply universal theme tokens, appearance mode & motion state before paint
  useLayoutEffect(() => {
    applyThemeToDocument(settings);
  }, [settings]);

  // A link from the browser: through the engine (`/capture`) when this window is
  // already open, or in the address when it was opened for it. The page only
  // gets the link filled in. Any web site can send one, so nothing is read or
  // downloaded before a click.
  useEffect(() => {
    const show = (link: string) => {
      if (!/^https?:\/\//i.test(link)) return;
      const isFile = /\.(zip|7z|rar|exe|msi|iso|pdf|docx?|xlsx?|pptx?|apk|dmg|gz|tar)(\?|#|$)/i.test(link);
      const module = isFile && !detectMediaPlatform(link) ? 'downloads' : 'media';
      handOff({ module, url: link, intent: 'fill' });
      navigateRef.current(module);
    };
    const q = new URLSearchParams(window.location.search);
    const link = q.get('capture')?.trim();
    if (link) {
      q.delete('capture');
      const rest = q.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
      show(link);
    }
    return subscribeLink(show);
  }, []);

  // Global Ctrl+K / Cmd+K search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // Not on top of another window: it may be half filled in.
        setSearchOpen((prev) => !prev && !isDialogOpen());
        return;
      }
      if (e.defaultPrevented || isDialogOpen()) return;
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        window.history.go(e.key === 'ArrowLeft' ? -1 : 1);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === ',' || /^[1-9]$/.test(e.key))) {
        const id = e.key === ',' ? 'settings' : navRef.current[Number(e.key) - 1]?.id;
        if (!id) return;
        e.preventDefault();
        navigateRef.current(id);
      } else if (e.key === '?' && !(e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) {
        e.preventDefault();
        setKeysOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keep desktop host window-presence alive via persistent WebSocket + relative heartbeat
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let unmounted = false;

    const ping = () => {
      // Skip redundant HTTP wakeups when minimized and WebSocket presence channel is already open
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden' &&
        ws?.readyState === WebSocket.OPEN
      ) {
        return;
      }
      fetch('./api/heartbeat', { method: 'POST' }).catch(() => {});
    };
    ping();
    const hb = window.setInterval(ping, 4000);
    const onFocusOrVis = () => {
      if (document.visibilityState === 'visible') {
        ping();
        refreshOverview();
      }
    };
    window.addEventListener('focus', onFocusOrVis);
    document.addEventListener('visibilitychange', onFocusOrVis);

    const connectPresenceSocket = () => {
      if (unmounted || typeof window === 'undefined') return;
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const basePath = window.location.pathname.replace(/\/[^/]*$/, '');
        const wsUrl = `${proto}//${window.location.host}${basePath}/api/ws`;
        ws = new WebSocket(wsUrl);
        ws.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          try {
            const parsed = JSON.parse(ev.data);
            if (parsed?.type === 'tempmail_event') {
              window.dispatchEvent(
                new CustomEvent('nexus:tempmail-event', { detail: parsed })
              );
              refreshOverview();
            }
            if (parsed?.type === 'around') window.dispatchEvent(new CustomEvent('nexus:around', { detail: parsed }));
            if (parsed?.type === 'tempnumber_event') {
              window.dispatchEvent(
                new CustomEvent('nexus:tempnumber-event', { detail: parsed })
              );
            }
          } catch {
            // ignore non-json frames
          }
        };
        ws.onclose = () => {
          if (!unmounted) {
            reconnectTimer = window.setTimeout(connectPresenceSocket, 2500);
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {
            // ignore
          }
        };
      } catch {
        if (!unmounted) {
          reconnectTimer = window.setTimeout(connectPresenceSocket, 3500);
        }
      }
    };

    connectPresenceSocket();

    return () => {
      unmounted = true;
      window.clearInterval(hb);
      window.removeEventListener('focus', onFocusOrVis);
      document.removeEventListener('visibilitychange', onFocusOrVis);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [refreshOverview]);

  // A password on the clipboard is removed after a while. In the Windows app the
  // engine does it natively, also while this window is in the background. In a
  // browser it can only happen while the page has the focus, so it is done on
  // return, and the pill says so.
  const secretRef = useRef<{ text: string; native: boolean } | null>(null);
  const [clipboardDue, setClipboardDue] = useState(false);
  const [clipboardClock, setClipboardClock] = useState<{ until: number; span: number } | null>(null);

  const stopClipboardClock = useCallback(() => {
    if (clipboardTimerRef.current) {
      window.clearInterval(clipboardTimerRef.current);
      clipboardTimerRef.current = null;
    }
  }, []);

  const wipeClipboard = useCallback(async (): Promise<boolean> => {
    const secret = secretRef.current;
    if (!secret) return true;
    if (secret.native) {
      if (!(await nexusRpc('clipboard_clear_secret').then(() => true, () => false))) return false;
    } else {
      if (!document.hasFocus()) return false;
      try {
        // Something copied later belongs to the person, not to the vault.
        const now = await navigator.clipboard.readText().catch(() => secret.text);
        if (now === secret.text) await navigator.clipboard.writeText('');
      } catch {
        return false;
      }
    }
    secretRef.current = null;
    return true;
  }, []);

  useEffect(() => {
    if (!clipboardDue) return undefined;
    const tryNow = () => {
      void wipeClipboard().then((done) => {
        if (done) setClipboardDue(false);
      });
    };
    tryNow();
    window.addEventListener('focus', tryNow);
    return () => window.removeEventListener('focus', tryNow);
  }, [clipboardDue, wipeClipboard]);

  const handleSensitiveCopy = useCallback(
    async (text: string, label: string, then?: { label: string; run: () => void }, quiet = false): Promise<boolean> => {
      const clearSecs = Math.max(5, settings.clipboard_auto_clear_secs || 25);
      // On a phone it belongs on the clipboard of the phone, not on the one of the computer.
      const native = !onPhone && (await nexusRpc<{ native: boolean }>('clipboard_copy_secret', { text, clear_after_secs: clearSecs }).then((r) => r.native, () => false));
      if (!native && !(await copyTextToClipboard(text))) {
        if (!quiet) notify(`${label} could not be copied.`, 'error');
        return false;
      }
      saidCopied();
      secretRef.current = { text, native };
      stopClipboardClock();
      setClipboardDue(false);
      setClipboardRemaining(clearSecs);
      // One message for whatever was copied last: the one before makes room at once.
      if (quiet) island.dismiss('copied');
      else if (islandRef.current && notificationsEnabledRef.current) island.alert({ id: 'copied', kind: 'note', title: `${label} copied`, text: `It leaves the clipboard in ${clearSecs} seconds.`, ttl: then ? 9000 : 2800, actions: then ? [then] : undefined });
      else notify(`${label} copied. It leaves the clipboard in ${clearSecs} seconds.`, 'info');
      const end = Date.now() + clearSecs * 1000;
      setClipboardClock({ until: end, span: clearSecs * 1000 });
      clipboardTimerRef.current = window.setInterval(() => {
        const left = Math.ceil((end - Date.now()) / 1000);
        if (left > 0) {
          setClipboardRemaining(left);
          return;
        }
        stopClipboardClock();
        setClipboardRemaining(0);
        setClipboardDue(true);
      }, 1000);
      return true;
    },
    [notify, settings.clipboard_auto_clear_secs, stopClipboardClock]
  );

  const clearSensitiveClipboardNow = () => {
    stopClipboardClock();
    setClipboardRemaining(0);
    // Said when it is so, not before.
    void wipeClipboard().then((done) => (done ? notify('The clipboard is empty.', 'success') : setClipboardDue(true)));
  };

  const aiWrites = useNexusAiPart((s) => s.generating);
  useIslandSources({ on: islandOn, writing: aiWrites, page: pendingModule, clipboard: clipboardRemaining > 0 ? clipboardClock : null, wipeClipboard: clearSensitiveClipboardNow, go: (m) => navigateRef.current(m) });
  useCodes({ on: settings.notifications_enabled, live: islandOn, copyIt: settings.code_copy, system: settings.code_system, page: pendingModule, copy: handleSensitiveCopy, notify, open: (m, ref) => { if (ref) handOff({ module: m, intent: `show:${ref}` }); navigateRef.current(m); } });
  useCountReminders(settings.notifications_enabled, islandOn, (id) => { handOff({ module: 'count', intent: `show:${id}` }); navigateRef.current('count'); }, loadNotifications);
  useAround({ offers: settings.clipboard_offers !== false && islandOn, search: { open: searchOpen, set: setSearchOpen }, go: (m) => navigateRef.current(m), notify });
  const [smoothTest, setSmoothTest] = useState(false);
  useEffect(() => {
    const begin = () => setSmoothTest(true);
    window.addEventListener(SMOOTH_TEST, begin);
    return () => window.removeEventListener(SMOOTH_TEST, begin);
  }, []);
  const [islandTest, setIslandTest] = useState(false);
  useEffect(() => {
    const show = () => setIslandTest(true);
    window.addEventListener('nexus-island-test', show);
    return () => window.removeEventListener('nexus-island-test', show);
  }, []);

  const toggleSidebar = async () => {
    const next = { ...settings, sidebar_collapsed: !settings.sidebar_collapsed };
    setSettings(next);
    try {
      await nexusRpc('settings_change', { sidebar_collapsed: next.sidebar_collapsed });
    } catch {
      // ignore
    }
  };

  const quickToggleTheme = async () => {
    const nextTheme: AppSettings['theme'] =
      settings.theme === 'dark' ? 'light' : 'dark';
    const next: AppSettings = {
      ...settings,
      theme_id: normalizeThemeId(settings.theme_id),
      theme: nextTheme,
    };
    revealLook(() => setSettings(next));
    try {
      await nexusRpc('settings_change', { theme_id: next.theme_id, theme: next.theme });
    } catch {
      // ignore
    }
  };

  const selectThemeId = async (nextThemeId: ThemeId) => {
    const next: AppSettings = {
      ...settings,
      theme_id: nextThemeId,
      theme: normalizeAppearance(settings.theme),
    };
    revealLook(() => {
      setSettings(next);
      setThemeMenuOpen(false);
    });
    try {
      await nexusRpc('settings_change', { theme_id: next.theme_id, theme: next.theme });
    } catch {
      // ignore
    }
  };

  // Below this width the open sidebar would take a third of the window. The
  // saved preference is not touched.
  const [tight, setTight] = useState(() => window.matchMedia('(max-width: 900px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const on = () => setTight(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const railed = settings.sidebar_collapsed || tight;

  const unreadCount = notifications.filter((n) => !n.read).length;
  const disableMotion = Boolean(
    settings.reduced_motion || settings.animation_intensity === 'none'
  );

  // Tactile slight-delay module navigation: immediately glides the sidebar pill,
  // rail, click-ripple, and topbar breadcrumb first, then mounts the tool with a
  // multi-row stagger cascade opening transition (~72ms tactile beat).
  // r31 Part A: ALTRO section toggle — persisted with the existing settings
  // system (settings_change), same persistence path as sidebar_collapsed.
  const toggleAltro = async (fromUser = true) => {
    const next = { ...settings, sidebar_altro_open: !settings.sidebar_altro_open };
    if (fromUser) {
      altroUserClosedRef.current = !next.sidebar_altro_open;
    }
    setSettings(next);
    try {
      await nexusRpc('settings_change', { sidebar_altro_open: next.sidebar_altro_open });
    } catch {
      // ignore
    }
  };

  const altroNavIntentRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // r37: deterministic OTHER reveal for in-session navigation toward one of
  // its modules — invoked directly from navigateToModule and onHashChange so
  // it also fires when the target module is ALREADY pending (effect deps
  // would otherwise skip the update entirely).
  const ensureAltroRevealed = useCallback((target: ModuleId) => {
    if (!ALTRO_MODULE_IDS.includes(target)) return;
    if (altroUserClosedRef.current) {
      // explicit in-session navigation supersedes the earlier manual close
      altroUserClosedRef.current = false;
    }
    const cur = settingsRef.current;
    if (cur.sidebar_altro_open) return;
    const next = { ...cur, sidebar_altro_open: true };
    settingsRef.current = next;
    setSettings(next);
    void nexusRpc('settings_change', { sidebar_altro_open: true }).catch(
      () => undefined
    );
  }, []);

  const navigateToModule = useCallback(
    (nextId: ModuleId) => {
      opened(nextId);
      if (ALTRO_MODULE_IDS.includes(nextId)) {
        altroNavIntentRef.current = true;
        ensureAltroRevealed(nextId);
      }
      preloadModuleChunk(nextId);
      if (disableMotion) {
        setPendingModule(nextId);
        setActiveModule(nextId);
        mainScrollRef.current?.scrollTo({ top: 0 });
        return;
      }
      pageWay.current = navIndex(nextId) >= navIndex(activeModuleRef.current) ? 1 : -1;
      setPendingModule(nextId);
      if (nextId === activeModuleRef.current) {
        mainScrollRef.current?.scrollTo({ top: 0, behavior: isMotionDisabled() ? 'auto' : 'smooth' });
        return;
      }
      // The sidebar answers at once. The next page is built in small pieces, and the one you leave stays
      // until it is ready: no empty moment, and nothing on the screen stops while it is built.
      startTransition(() => setActiveModule(nextId));
    },
    [disableMotion, ensureAltroRevealed]
  );
  // A new page begins at its top, in the same picture in which it appears.
  const scrolled = useRef(false);
  useEffect(() => bendCards(mainScrollRef.current), []);
  useEffect(startDrop, []);
  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return undefined;
    const seen = () => (scrolled.current = true);
    el.addEventListener('scroll', seen, { passive: true });
    return () => el.removeEventListener('scroll', seen);
  }, []);
  useLayoutEffect(() => {
    // Asking a page to go where it already is makes the browser lay out all of it first.
    if (scrolled.current) mainScrollRef.current?.scrollTo({ top: 0 });
    scrolled.current = false;
  }, [activeModule]);

  const openAbout = useCallback(() => setAboutOpen(true), []);
  navigateRef.current = navigateToModule;
  // The address follows the page. An old one stayed there, and then a tool that sends you to that same page
  // ("Send with a link", "Make a PDF") changed nothing, because the address was already that.
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    const there = hash ? resolveRouteFromHash(hash).moduleId : null; // an address that is no page is left alone
    const to = `${pathname}${search}#${pendingModule}`;
    // The first page only gets its address. Each one after that is a step you can take back: Alt+Left, or the side
    // button of the mouse.
    if (!hash) window.history[visited.current ? 'pushState' : 'replaceState'](null, '', to);
    else if (there && there !== pendingModule) window.history.pushState(null, '', to);
    visited.current = true;
  }, [pendingModule]);
  // Under an open window nothing moves: what is written in it would be lost.
  useEffect(() => {
    const side = (e: MouseEvent) => (e.button === 3 || e.button === 4) && isDialogOpen() && e.preventDefault();
    window.addEventListener('mouseup', side, true);
    window.addEventListener('mousedown', side, true);
    return () => {
      window.removeEventListener('mouseup', side, true);
      window.removeEventListener('mousedown', side, true);
    };
  }, []);

  // r31.1: modules living inside the collapsible OTHER section auto-expand it
  // whenever they become the target — user navigation AND deep links (#hash
  // on first mount), so the active page is never hidden behind a closed group.
  // r37: hydration-aware. The async settings_get response used to overwrite
  // the auto-opened state with the stale persisted value (deep-link #live
  // collapsed again right after mount). Now the hydrated payload is merged
  // with the mount intent, and an explicit user close always wins.
  const pendingModuleRef = useRef<ModuleId>(pendingModule);
  pendingModuleRef.current = pendingModule;
  const altroUserClosedRef = useRef(false);
  // r37: in-session navigation intent toward an OTHER module (user click or
  // hashchange deep link). A plain reload restores the persisted UI state
  // instead of force-reopening the section over the user's last close.

  useEffect(() => {
    if (
      altroNavIntentRef.current &&
      ALTRO_MODULE_IDS.includes(pendingModule) &&
      !settings.sidebar_altro_open
    ) {
      void toggleAltro();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingModule]);

  const activeThemeId = normalizeThemeId(settings.theme_id);
  const activeThemeDef = THEME_REGISTRY[activeThemeId];
  // Your own sidebar (Settings › Sidebar): order, names, subtitles, sections.
  const nav = useMemo(() => applyLayout(NAV_ITEMS, NAV_GROUPS, settings.sidebar_layout), [settings.sidebar_layout]);
  navRef.current = nav.items;
  const toolNames = useMemo(() => Object.fromEntries(nav.items.map((n) => [n.id, n.label])), [nav]);
  const currentNav = nav.items.find((n) => n.id === pendingModule) || nav.items[0];
  const ActiveNavIcon =
    currentNav.id === 'vault' && vaultUnlocked ? Unlock : currentNav.icon;

  // ═══ NEX-6 r24: glass slidable tab bar — sliding indicator + auto-center ═══
  const tabbarBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [tabbarIndicator, setTabbarIndicator] = useState({ x: 0, w: 0 });
  React.useLayoutEffect(() => {
    const scroller = document.querySelector<HTMLElement>('[data-testid="mobile-tabbar-scroller"]');
    if (!scroller) return undefined;
    // The observer speaks once at the start, only if the bar is on the screen, and after the browser has laid the page
    // out. On a computer the bar is hidden: measuring it there made every change of tool lay out the page three times.
    const ro = new ResizeObserver(() => {
      // A page without its own place in the bar lives under More.
      const el = tabbarBtnRefs.current[currentNav.id] ?? tabbarBtnRefs.current.more;
      if (!el?.offsetWidth) return;
      const x = el.offsetLeft, w = el.offsetWidth;
      setTabbarIndicator((o) => (o.x === x && o.w === w ? o : { x, w }));
      const target = x - (scroller.clientWidth - w) / 2;
      if (Math.abs(scroller.scrollLeft - target) > 24) scroller.scrollTo({ left: target, behavior: disableMotion ? 'auto' : 'smooth' });
    });
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [currentNav.id, disableMotion]);

  return (
    <div
      className="nexus-ambient-bg h-screen w-screen overflow-hidden flex select-none"
      style={{ height: '100dvh' }}
    >
      <Backdrop page={pendingModule} mode={normalizeAppearance(settings.theme)} />
      {activeThemeId === 'glassmorphism' && <GlassLights page={navIndex(pendingModule)} />}
      <Tips />
      <motion.aside
        ref={paneOfSide}
        data-testid="nexus-sidebar"
        data-surface="liquid-glass-nav"
        data-material-role="elevated"
        data-railed={railed}
        initial={false}
        animate={{ width: railed ? 72 : 244 }}
        transition={disableMotion ? { duration: 0 } : APPLE_SPRING_SIDEBAR}
        className="nexus-sidebar-desktop nx-side liquid-glass-elevated z-20 shrink-0"
      >
        <header>
          {activeThemeId === 'classic' && !railed && <WindowLights />}
          <button type="button" className="nx-brand" aria-label="NEXUS, Home" title={railed ? 'Home' : undefined} onClick={(e) => { if (e.detail > 0) e.currentTarget.blur(); navigateToModule('home'); }}>
            <NexusLogoMark size={34} />
            <span>NEXUS</span>
          </button>
          {!tight && (
            <button type="button" className="nx-icon-btn" data-testid="sidebar-collapse-btn" aria-label={railed ? 'Expand the menu' : 'Collapse the menu'} title={railed ? 'Expand the menu' : 'Collapse the menu'} onClick={toggleSidebar}>
              <PanelLeft size={17} />
            </button>
          )}
        </header>
        <SidebarNav
          items={nav.items}
          groups={nav.groups}
          titles={nav.titles}
          pendingModule={pendingModule}
          railed={railed}
          vaultInitialized={vaultInitialized}
          vaultUnlocked={vaultUnlocked}
          aiGenerating={aiWrites}
          onPreload={preloadModuleChunk}
          onNavigate={navigateToModule}
          moreOpen={settings.sidebar_altro_open}
          onToggleMore={toggleAltro}
        />
        <footer>
          <button type="button" className="nx-side-about" data-testid="nexus-about-btn" aria-label="About NEXUS" title={railed ? 'About NEXUS' : undefined} onClick={(e) => { if (e.detail > 0) e.currentTarget.blur(); setAboutOpen(true); }}>
            <Info size={16} /> <span>About NEXUS</span>
          </button>
        </footer>
      </motion.aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col h-full min-w-0 relative z-10 nexus-tabbar-pad">
        <header data-surface="liquid-glass-topbar" className="nx-bar" data-over={under || undefined}>
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button type="button" data-testid="global-search-trigger" ref={paneOfBar} className="nx-search" onClick={(e) => { if (e.detail > 0) e.currentTarget.blur(); setSearchOpen(true); }}>
              <Search size={15} aria-hidden="true" /><span>Search or paste a link</span> <kbd>Ctrl K</kbd>
            </button>
            {/* The name of the page comes up here when its title has scrolled away. */}
            <button
              type="button"
              data-testid="topbar-module-breadcrumb"
              className="nx-bar-title"
              data-on={titleAway || undefined}
              tabIndex={titleAway ? 0 : -1}
              aria-hidden={!titleAway}
              title={titleAway ? 'Back to the top' : undefined}
              onClick={() => mainScrollRef.current?.scrollTo({ top: 0, behavior: disableMotion ? 'auto' : 'smooth' })}
            >
              <ActiveNavIcon className="w-4 h-4 shrink-0" />
              <span>{currentNav.label}</span>
            </button>
          </div>

          {islandOn && <IslandView />}
          <div className="flex items-center gap-2 shrink-0">
            {(clipboardDue || (!islandOn && clipboardRemaining > 0)) && (
              <button
                type="button"
                data-testid="clipboard-countdown-pill"
                onClick={clearSensitiveClipboardNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl tone-warning-badge text-xs tabular-nums"
                title="Remove it now"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {clipboardRemaining > 0
                  ? `Clipboard clears in ${clipboardRemaining} s`
                  : 'Clipboard still holds a secret'}
              </button>
            )}

            <div ref={paneOfBar} className="nx-bar-group relative">
            <WhenDone on={islandOn} notify={notify} />
            <div ref={themeMenuRef}>
              <motion.button
                type="button"
                data-testid="topbar-theme-picker-btn"
                aria-haspopup="menu"
                aria-expanded={themeMenuOpen}
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur();
                  setThemeMenuOpen((o) => !o);
                }}
                title="Theme"
                aria-label={`Theme: ${activeThemeDef.shortLabel}`}
              >
                <Palette className="w-4 h-4" />
              </motion.button>

              <AnimatePresence>
                {themeMenuOpen && (
                  <motion.div
                    role="menu"
                    aria-label="Select application theme"
                    data-testid="topbar-theme-popover"
                    data-material-role="floating"
                    initial={disableMotion ? false : { opacity: 0, scale: 0.96, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={disableMotion ? undefined : { opacity: 0, scale: 0.97, y: -3 }}
                    transition={{
                      duration: disableMotion ? 0 : 0.14,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    style={{ transformOrigin: 'top right' }}
                    className="nx-theme-menu absolute right-0 top-full mt-2 w-72 rounded-2xl nexus-floating-surface p-1.5 z-50"
                  >
                    {REGISTERED_THEME_IDS.map((tid) => {
                      const def = THEME_REGISTRY[tid];
                      const selected = tid === activeThemeId;
                      const spec = def.appearances[settings.theme];
                      return (
                        <button
                          key={tid}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          data-testid={`topbar-select-theme-${tid}`}
                          onClick={() => selectThemeId(tid)}
                          className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors ${
                            selected
                              ? 'liquid-active-pill text-[var(--text-primary)]'
                              : 'glass-hover text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {/* A tiny window in the colours of the theme: sidebar, card, accent. */}
                            <span
                              className="nx-theme-thumb"
                              aria-hidden
                              style={{
                                '--t-canvas': spec.materials.ambient.canvasBase,
                                '--t-side': spec.materials.elevated.bg,
                                '--t-card': spec.materials.solidFallback.bg,
                                '--t-line': spec.materials.standard.border,
                                '--t-accent': spec.semantic.defaultAccentHex,
                                '--t-ink': spec.semantic.textPrimary,
                              } as React.CSSProperties}
                            >
                              <i /><b /><em />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold truncate">{def.shortLabel}</div>
                              <div className="text-xs text-[var(--text-muted)] truncate">
                                {def.materialBadge}
                              </div>
                            </div>
                          </div>
                          {selected && (
                            <Check className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <motion.button
              type="button"
              data-testid="quick-theme-toggle"
              aria-label={
                settings.theme === 'dark'
                  ? 'Switch to Light appearance'
                  : 'Switch to Dark appearance'
              }
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                quickToggleTheme();
              }}
              title={settings.theme === 'dark' ? 'Light' : 'Dark'}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={settings.theme}
                  initial={disableMotion ? false : { opacity: 0, rotate: -75, scale: 0.65 }}
                  animate={{ opacity: 1, rotate: 0, scale: 1 }}
                  exit={disableMotion ? undefined : { opacity: 0, rotate: 75, scale: 0.65 }}
                  transition={{
                    duration: disableMotion ? 0 : 0.22,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="inline-flex items-center justify-center"
                >
                  {settings.theme === 'dark' ? (
                    <Sun className="w-4 h-4" />
                  ) : (
                    <Moon className="w-4 h-4" />
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.button>

            <motion.button
              type="button"
              data-testid="notification-center-btn"
              aria-label="Open Notification Center"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                setBellPulseSeq((s) => s + 1);
                setNotifDrawerOpen((o) => !o);
                nexusRpc('notifications_mark_read')
                  .catch(() => {})
                  .finally(() => {
                    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                    loadNotifications();
                  });
              }}
             
              title="Notifications"
            >
              <motion.span
                key={bellPulseSeq}
                animate={
                  !disableMotion && bellPulseSeq > 0
                    ? { rotate: [0, -15, 13, -7, 0] }
                    : undefined
                }
                transition={{ duration: 0.38, ease: 'easeInOut' }}
                className="inline-flex items-center justify-center"
              >
                <Bell className="w-4 h-4" />
              </motion.span>
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--control-checked-bg)] text-[11px] leading-none font-bold text-[var(--control-checked-fg)] flex items-center justify-center tabular-nums shadow-xs">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </motion.button>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Viewport */}
        <main
          ref={mainScrollRef}
          data-tool={activeModule}
          onScroll={(e) => { if (e.target !== e.currentTarget) return; setTitleAway(e.currentTarget.scrollTop > 72); setUnder(e.currentTarget.scrollTop > 4); }}
          className="nx-main flex-1 overflow-y-auto p-4 sm:p-6 select-text"
        >
          <h1 className="sr-only">NEXUS</h1>
          <div className="max-w-[1360px] mx-auto">
            <ToolNames.Provider value={toolNames}>
            <ModuleErrorBoundary moduleKey={activeModule}>
              <Suspense
                fallback={
                  <div className="min-h-[240px] flex items-center justify-center text-xs text-[var(--text-muted)]">
                    Loading workspace…
                  </div>
                }
              >
                <ToolCascadeStage
                  moduleKey={activeModule}
                  isExitingLeadIn={pendingModule !== activeModule}
                  way={pageWay.current}
                  subtle={settings.animation_intensity === 'subtle'}
                >
                {activeModule === 'home' && (
                  <HomeDashboard
                    settings={settings}
                    onNavigate={navigateToModule}
                    onRefresh={refreshOverview}
                    notify={notify}
                  />
                )}
                {activeModule === 'ai' && (
                  <AiAssistant settings={settings} notify={notify} />
                )}
                {activeModule === 'transfers' && <Transfers notify={notify} />}
                {activeModule === 'media' && (
                  <MediaDownloader
                    onNavigate={navigateToModule}
                    notify={notify}
                  />
                )}
                {activeModule === 'live' && (
                  <NexusLive
                    onNavigate={navigateToModule}
                    notify={notify}
                  />
                )}
                {activeModule === 'downloads' && (
                  <DownloadManager
                    settings={settings}
                    onSettingsUpdated={setSettings}
                    notify={notify}
                  />
                )}
                {activeModule === 'converter' && (
                  <FileConverter
                    settings={settings}
                    onNavigate={navigateToModule}
                    notify={notify}
                  />
                )}
                {activeModule === 'compressor' && (
                  <UniversalCompressor
                    onNavigate={navigateToModule}
                    notify={notify}
                  />
                )}
                {activeModule === 'images-pdf' && (
                  <PdfStudio
                    onNavigate={navigateToModule}
                    notify={notify}
                    initialTab={pdfInitialTab}
                  />
                )}
                {activeModule === 'virus' && <VirusTotal notify={notify} />}
                {activeModule === 'security' && <Security notify={notify} />}
                {activeModule === 'imgworkshop' && <ImgWorkshop notify={notify} />}
                {activeModule === 'qr' && <QrStudio notify={notify} />}
                {activeModule === 'vault' && (
                  <PrivateVault
                    settings={settings}
                    initialStatus={lastOverview()?.vault ?? null}
                    onCopySensitive={handleSensitiveCopy}
                    onVaultStateChanged={refreshOverview}
                    notify={notify}
                  />
                )}
                {activeModule === 'count' && <NxCount notify={notify} />}
                {activeModule === 'tempmail' && (
                  <TempMail
                    settings={settings}
                    onNavigate={navigateToModule}
                    onCopySensitive={(text, label) => void handleSensitiveCopy(text, label)}
                    onSettings={setSettings}
                    notify={notify}
                  />
                )}
                {activeModule === 'tempnumber' && (
                  <TempNumber
                    settings={settings}
                    onSettings={setSettings}
                    onCopySensitive={(text, label) => void handleSensitiveCopy(text, label)}
                    notify={notify}
                  />
                )}
                {activeModule === 'analyzer' && (
                  <PcAnalyzer
                    fallbackSummary={lastOverview()?.system ?? null}
                    notify={notify}
                    onNavigate={navigateToModule}
                  />
                )}
                {activeModule === 'cleaner' && <SystemCleaner notify={notify} />}
                {activeModule === 'settings' && (
                  <SettingsCenter
                    settings={settings}
                    onSettingsUpdated={setSettings}
                    notify={notify}
                    onOpenAbout={openAbout}
                  />
                )}
                </ToolCascadeStage>
              </Suspense>
            </ModuleErrorBoundary>
            </ToolNames.Provider>
          </div>
        </main>
      </div>

      {/* Global search, Ctrl+K */}
      <Spotlight
        open={searchOpen}
        onClose={closeSearch}
        pages={nav.items}
        onOpenPage={navigateToModule}
        onTheme={() => void quickToggleTheme()}
        onAbout={openAbout}
        onKeys={openKeys}
        onSecret={(text, label) => void handleSensitiveCopy(text, label)}
        notify={notify}
        onOpenLink={(url, module) => {
          handOff({ module, url });
          navigateToModule(module);
        }}
        onOpenHit={(r) => {
          if (r.kind === 'ai_conversation' && r.target_id) {
            nexusAiStore.selectConversation(r.target_id);
          } else if (r.kind === 'Mailbox' && r.target_id) {
            nexusRpc('tempmail_switch_mailbox', { mailbox_id: r.target_id })
              .then(() => {
                window.dispatchEvent(
                  new CustomEvent('nexus:tempmail-event', {
                    detail: { event: 'mailbox_switched', payload: { mailbox_id: r.target_id } },
                  })
                );
              })
              .catch(() => {});
          } else if (r.kind === 'Countdown' || r.kind === 'Document') {
            handOff({ module: r.kind === 'Document' ? 'vault' : 'count', intent: `show:${r.id}` });
          } else if (r.kind === 'Media') {
            handOff({ module: 'media', intent: `show:${r.id}` });
          }
          navigateToModule(r.module);
        }}
      />

      <NotificationPanel
        open={notifDrawerOpen}
        entries={notifications}
        onClose={() => setNotifDrawerOpen(false)}
        onClear={() => {
          setNotifications([]);
          nexusRpc('notifications_clear').catch(() => {});
        }}
      />

      <Moments />
      <LiveDockHost off={activeModule === 'live'} go={() => navigateRef.current('live')} />
      {!onPhone && <DropAnywhere onNavigate={navigateToModule} notify={notify} />}

      {/* About NEXUS & Credits Modal */}
      <Shortcuts open={keysOpen} onClose={() => setKeysOpen(false)} />
      {(aboutNear || aboutOpen) && (
        <Quiet wanted={aboutOpen}>
          <Suspense fallback={null}>
            <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
          </Suspense>
        </Quiet>
      )}

      {/* ═══ NEX-6 Mobile Bottom Tab Bar (< lg) — glass slidable nav, REISON VISION mobile ═══ */}
      <nav
        data-testid="nexus-mobile-tabbar"
        data-surface="liquid-glass-nav"
        data-material-role="elevated"
        className="nexus-mobile-tabbar fixed bottom-0 inset-x-0 lg:hidden liquid-glass-elevated border-t border-[var(--glass-border)] z-40"
        style={{ height: 'calc(var(--nexus-tabbar-h) + env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="nexus-tabbar-scroller" data-testid="mobile-tabbar-scroller">
          <div className="nexus-tabbar-track">
            <span
              aria-hidden="true"
              data-testid="mobile-tabbar-indicator"
              className="nexus-tabbar-indicator"
              style={{
                transform: `translateX(${tabbarIndicator.x}px)`,
                width: `${tabbarIndicator.w}px`,
                opacity: tabbarIndicator.w > 0 ? 1 : 0,
              }}
            />
            {(
              ['home', 'ai', 'media', 'downloads', 'vault'] as const
            ).map((id) => {
              const item = nav.items.find((n) => n.id === id);
              if (!item) return null;
              const Icon = item.icon;
              const active = currentNav.id === id;
              return (
                <button
                  key={id}
                  type="button"
                  ref={(el) => { tabbarBtnRefs.current[id] = el; }}
                  data-testid={`mobile-tab-${id}`}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.detail > 0) e.currentTarget.blur();
                    navigateToModule(id);
                  }}
                  className={`nexus-tab-item ${
                    active ? 'text-[var(--nexus-accent-ink)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  <span className="p-1.5">
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="nexus-tab-label">
                    {SHORT_LABEL[item.id] ?? item.label}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              ref={(el) => { tabbarBtnRefs.current['more'] = el; }}
              data-testid="mobile-tab-more"
              aria-label="All modules"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                setMobileMoreOpen(true);
              }}
              aria-current={(['home', 'ai', 'media', 'downloads', 'vault'] as string[]).includes(currentNav.id) ? undefined : 'page'}
              className={`nexus-tab-item ${(['home', 'ai', 'media', 'downloads', 'vault'] as string[]).includes(currentNav.id) ? 'text-[var(--text-muted)]' : 'text-[var(--nexus-accent-ink)]'}`}
            >
              <span className="p-1.5">
                <LayoutGrid className="w-5 h-5" />
              </span>
              <span className="nexus-tab-label">More</span>
            </button>
          </div>
        </div>
      </nav>

      {/* NEX-6: mobile all-modules sheet */}
      <GlassModal
        open={mobileMoreOpen}
        title="All pages"
        onClose={() => setMobileMoreOpen(false)}
        maxWidth="max-w-md"
      >
        <div className="grid grid-cols-3 gap-2.5" data-testid="mobile-more-grid">
          {nav.groups.map((group) => (
            <React.Fragment key={group}>
              {nav.items.filter((n) => n.group === group).map((item) => {
                const Icon = item.icon;
                const active = currentNav.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`mobile-more-${item.id}`}
                    onClick={(e) => {
                      if (e.detail > 0) e.currentTarget.blur();
                      setMobileMoreOpen(false);
                      navigateToModule(item.id);
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-2xl border p-3 transition-all ${
                      active
                        ? 'border-[var(--nexus-accent)] bg-[color-mix(in_srgb,var(--nexus-accent)_14%,transparent)]'
                        : 'border-[var(--solid-card-border)]'
                    }`}
                  >
                    <span className={`p-2 rounded-xl ${active ? 'accent-pill' : 'liquid-glass-subtle'}`}>
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className="text-[11px] font-semibold text-center leading-tight">
                      {SHORT_LABEL[item.id] ?? item.label}
                    </span>
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </GlassModal>

      {/* Native Glassmorphic Edit Context Menu (Replaces Browser Context Menu) */}
      <AnimatePresence>
        {editCtxMenu && (
          <motion.div
            role="menu"
            data-testid="nexus-edit-context-menu"
            data-material-role="floating"
            initial={disableMotion ? false : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={disableMotion ? undefined : { opacity: 0, scale: 0.97 }}
            transition={{ duration: disableMotion ? 0 : 0.12, ease: [0.22, 1, 0.36, 1] }}
            style={{ left: editCtxMenu.x, top: editCtxMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[70] w-40 rounded-xl nexus-floating-surface p-1.5 text-xs space-y-0.5 select-none"
          >
            {editCtxMenu.isInput && editCtxMenu.target && (
              <button
                type="button"
                role="menuitem"
                disabled={!editCtxMenu.hasSelection}
                onClick={() => take('cut')}
                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>Cut</span>
                <span className="text-[11px] text-[var(--text-muted)]">Ctrl+X</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={!editCtxMenu.hasSelection}
              onClick={() => take('copy')}
              className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <span>Copy</span>
              <span className="text-[11px] text-[var(--text-muted)]">Ctrl+C</span>
            </button>

            {editCtxMenu.isInput && editCtxMenu.target && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    const t = editCtxMenu.target;
                    setEditCtxMenu(null);
                    if (!t) return;
                    try {
                      const clip = await navigator.clipboard.readText();
                      if (clip) {
                        t.focus();
                        // Written by the browser itself, Ctrl+Z still knows what was there before.
                        if (document.execCommand('insertText', false, clip)) return;
                        // Number and e-mail fields report no caret and throw
                        // when one is set: the paste never reached the page.
                        const s = t.selectionStart ?? t.value.length;
                        const eIdx = t.selectionEnd ?? t.value.length;
                        const proto =
                          t instanceof HTMLTextAreaElement
                            ? window.HTMLTextAreaElement.prototype
                            : window.HTMLInputElement.prototype;
                        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                        const nextVal = t.value.slice(0, s) + clip + t.value.slice(eIdx);
                        if (setter) setter.call(t, nextVal);
                        else t.value = nextVal;
                        const caret = s + clip.length;
                        if (t.selectionStart !== null) t.setSelectionRange(caret, caret);
                        t.dispatchEvent(new Event('input', { bubbles: true }));
                      }
                    } catch {
                      notify('The clipboard could not be read. Press Ctrl+V instead.', 'info');
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)]"
                >
                  <span>Paste</span>
                  <span className="text-[11px] text-[var(--text-muted)]">Ctrl+V</span>
                </button>
                <div className="my-0.5 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const t = editCtxMenu.target;
                    if (t) {
                      t.focus();
                      t.select();
                    }
                    setEditCtxMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)]"
                >
                  <span>Select All</span>
                  <span className="text-[11px] text-[var(--text-muted)]">Ctrl+A</span>
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {islandTest && islandOn && <TestBar onClose={() => setIslandTest(false)} />}
      {smoothTest && <Suspense fallback={null}><SmoothTest theme={activeThemeDef.shortLabel} onNavigate={navigateToModule} onEnd={(done) => { setSmoothTest(false); navigateToModule('settings'); if (!done) notify('The test was stopped.', 'info'); }} /></Suspense>}

      {/* Floating Role-5 Toasts */}
      <div className="nx-toasts">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              data-testid="nexus-toast"
              data-material-role="floating"
              layout={!disableMotion}
              initial={disableMotion ? false : { opacity: 0, x: 60, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={disableMotion ? undefined : { opacity: 0, x: 120, transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
              transition={disableMotion ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
              drag={disableMotion ? false : 'x'}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={{ left: 0.04, right: 0.9 }}
              onDragEnd={(_, d) => {
                if (d.offset.x > 90 || d.velocity.x > 500) setToasts((prev) => prev.filter((item) => item.id !== t.id));
              }}
              role={t.tone === 'error' ? 'alert' : 'status'}
              className="nx-toast nexus-floating-surface"
              data-tone={t.tone}
            >
              <i aria-hidden="true">{t.tone === 'success' ? <Check size={16} /> : t.tone === 'error' ? <X size={16} /> : <Info size={16} />}</i>
              <div className="space-y-0.5 min-w-0 break-words">
                <div className="font-semibold">{t.title}</div>
                <div className="text-[var(--text-secondary)]">{t.message}</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((item) => item.id !== t.id))
                }
                aria-label="Close message"
                className="pointer-events-auto text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
};
