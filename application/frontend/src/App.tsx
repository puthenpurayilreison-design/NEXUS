import React, {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  Bell,
  Bot,
  Check,
  ChevronLeft,
  Cpu,
  Globe,
  Home,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  Mail,
  Minimize2,
  Moon,
  Palette,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  Tv,
  Unlock,
  X,
  Smartphone,
} from 'lucide-react';
import {
  AppNotification,
  AppSettings,
  DashboardOverview,
  ModuleId,
  PdfStudioTabId,
  ThemeId,
} from './types/nexus';
import { copyTextToClipboard, nexusRpc } from './api/client';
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
  APPLE_SPRING_SNAPPY,
  GlassButton,
  GlassModal,
  ModuleErrorBoundary,
  NexusLogoMark,
  StatusBadge,
  ToolCascadeStage,
} from './components/GlassUI';
import { HomeDashboard } from './modules/HomeDashboard';
import { AboutModal } from './components/AboutModal';
import { LiveIsland } from './components/LiveIsland';
import { Spotlight } from './components/Spotlight';
import { subscribeLink, subscribeSettled } from './state/activity';
import { detectMediaPlatform } from './utils/platformDetect';
import { handOff } from './utils/handoff';
import {
  NavGroupKey,
  SidebarNav,
  SidebarNavItemSpec,
} from './components/SidebarNav';
import { nexusAiStore, useNexusAiStore } from './api/aiService';

const MODULE_LOADERS = {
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
  qr: () => import('./modules/QrStudio').then((m) => ({ default: m.QrStudio })),
  vault: () =>
    import('./modules/PrivateVault').then((m) => ({ default: m.PrivateVault })),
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

const AiAssistant = React.lazy(MODULE_LOADERS.ai);
const MediaDownloader = React.lazy(MODULE_LOADERS.media);
const NexusLive = React.lazy(MODULE_LOADERS.live);
const DownloadManager = React.lazy(MODULE_LOADERS.downloads);
const FileConverter = React.lazy(MODULE_LOADERS.converter);
const UniversalCompressor = React.lazy(MODULE_LOADERS.compressor);
const PdfStudio = React.lazy(MODULE_LOADERS['images-pdf']);
const QrStudio = React.lazy(MODULE_LOADERS.qr);
const PrivateVault = React.lazy(MODULE_LOADERS.vault);
const TempMail = React.lazy(MODULE_LOADERS.tempmail);
const TempNumber = React.lazy(MODULE_LOADERS.tempnumber);
const PcAnalyzer = React.lazy(MODULE_LOADERS.analyzer);
const SystemCleaner = React.lazy(MODULE_LOADERS.cleaner);
const SettingsCenter = React.lazy(MODULE_LOADERS.settings);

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

// Definitive sidebar hierarchy (user-mandated): 10 primary modules always
// visible, 4 secondary modules inside the expandable OTHER section.
// HOME keeps its route/id but is presented by the brand button (group
// r37: HOME is rendered as the very first navigation item (top of the
// sidebar, below the brand header) via SidebarNav's homeItem prop).
const NAV_ITEMS: readonly SidebarNavItemSpec[] = [
  { id: 'home', label: 'HOME', subtitle: 'Overview', group: 'Home', icon: Home },
  { id: 'ai', label: 'NEXUS AI', subtitle: 'Runs on this computer', group: 'Core & Intelligence', icon: Bot },
  { id: 'analyzer', label: 'PC ANALYZER', subtitle: 'Hardware and performance', group: 'Core & Intelligence', icon: Cpu },
  { id: 'media', label: 'MEDIA DOWNLOADER', subtitle: 'Video and audio', group: 'Media & Transfers', icon: Globe },
  { id: 'converter', label: 'FILE CONVERTER', subtitle: 'Change the format', group: 'File & Document Studio', icon: RefreshCw },
  { id: 'compressor', label: 'COMPRESSOR', subtitle: 'Smaller files', group: 'File & Document Studio', icon: Minimize2 },
  { id: 'images-pdf', label: 'PDF STUDIO', subtitle: 'Everything for PDFs', group: 'File & Document Studio', icon: Layers },
  { id: 'vault', label: 'PRIVATE VAULT', subtitle: 'Passwords and notes', group: 'System & Security', icon: Lock },
  { id: 'cleaner', label: 'SYSTEM CLEANER', subtitle: 'Free up space', group: 'System & Security', icon: Sparkles },
  { id: 'settings', label: 'SETTINGS', subtitle: 'Preferences', group: 'System & Security', icon: Settings },
  // r37: NEXUS LIVE moved from the main sidebar into the collapsible OTHER
  // section (user requirement) — same module id/route, first OTHER entry.
  { id: 'live', label: 'NEXUS LIVE', subtitle: 'Your TV playlists', group: 'Altro', icon: Tv },
  { id: 'tempmail', label: 'TEMP MAIL', subtitle: 'Throwaway addresses', group: 'Altro', icon: Mail },
  { id: 'tempnumber', label: 'TEMP NUMBER', subtitle: 'Public SMS numbers', group: 'Altro', icon: Smartphone },
  { id: 'qr', label: 'QR STUDIO', subtitle: 'Create and read codes', group: 'Altro', icon: QrCode },
  { id: 'downloads', label: 'DOWNLOAD MANAGER', subtitle: 'Files from any link', group: 'Altro', icon: ArrowDownToLine },
];

const NAV_GROUPS: NavGroupKey[] = [
  'Core & Intelligence',
  'Media & Transfers',
  'File & Document Studio',
  'System & Security',
  'Altro',
];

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
  if (clean === 'ai' || clean === 'nexus-ai' || clean === 'ollama') {
    return { moduleId: 'ai' };
  }
  if (clean === 'vault' || clean === 'pc-vault' || clean === 'private-vault') {
    return { moduleId: 'vault' };
  }
  if (clean === 'tempmail' || clean === 'temp-mail' || clean === 'disposable-mail') {
    return { moduleId: 'tempmail' };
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
  notifications_enabled: true,
  launch_on_startup: false,
  start_minimized: false,
  minimize_to_tray: false,
  update_channel: 'stable',
  auto_check_updates: true,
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
  const [navPulse, setNavPulse] = useState<{ id: ModuleId; seq: number } | null>(
    null
  );
  const [bellPulseSeq, setBellPulseSeq] = useState(0);
  const navDelayTimerRef = useRef<number | null>(null);
  /** For effects that run before the function below exists. */
  const navigateRef = useRef<(id: ModuleId) => void>(() => undefined);
  const mainScrollRef = useRef<HTMLElement | null>(null);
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
        if (navDelayTimerRef.current !== null) {
          window.clearTimeout(navDelayTimerRef.current);
          navDelayTimerRef.current = null;
        }
        setPendingModule(target.moduleId);
        setActiveModule(target.moduleId);
        if (target.pdfTab) setPdfInitialTab(target.pdfTab);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    // Warm lazy module chunks shortly after initial paint so the very first click
    // on every tool plays its tactile beat + stagger cascade with zero chunk-fetch lag.
    const warmTimer = window.setTimeout(() => {
      (Object.keys(MODULE_LOADERS) as ModuleId[]).forEach((id) =>
        preloadModuleChunk(id)
      );
    }, 180);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.clearTimeout(warmTimer);
      if (navDelayTimerRef.current !== null) {
        window.clearTimeout(navDelayTimerRef.current);
      }
    };
  }, []);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [notifications, setNotifications] = useState<UiToast[]>([]);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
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
  useEffect(() => {
    notificationsEnabledRef.current = settings.notifications_enabled;
  }, [settings.notifications_enabled]);

  const notify = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
      const entry: UiToast = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title:
          tone === 'success' ? 'Done' : tone === 'error' ? 'That did not work' : 'NEXUS',
        message,
        tone,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        at: Date.now(),
        read: !notificationsEnabledRef.current && tone !== 'error',
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 50));
      if (notificationsEnabledRef.current || tone === 'error') {
        setToasts((prev) => [entry, ...prev].slice(0, 2));
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== entry.id));
        }, Math.min(9000, 3200 + Math.max(0, message.length - 60) * 35));
      }
    },
    []
  );

  // One question at a time: on a busy machine the answers used to pile up and
  // an old one could replace a newer one.
  const overviewAsked = useRef(false);
  const refreshOverview = useCallback(async () => {
    if (overviewAsked.current) return;
    overviewAsked.current = true;
    try {
      const ov = await nexusRpc<DashboardOverview>('dashboard_overview');
      setOverview(ov);
    } catch {
      // ignore transient startup poll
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
          timestamp: new Date(r.created_at).toLocaleTimeString([], {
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
          void nexusRpc('settings_save', merged as unknown as Record<string, unknown>).catch(
            () => undefined
          );
        }
        setSettings(merged);
      })
      .catch(() => {});
    loadNotifications();
    refreshOverview();
  }, [refreshOverview, loadNotifications]);

  // Subscribe to OS prefers-reduced-motion media query
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (ev: MediaQueryListEvent) => setOsReducedMotion(ev.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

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
    if (!overview?.vault?.unlocked || activeModule === 'home' || activeModule === 'vault') {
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
  }, [overview?.vault?.unlocked, activeModule, refreshOverview]);

  // Synchronously apply universal theme tokens, appearance mode & motion state before paint
  useLayoutEffect(() => {
    applyThemeToDocument(settings, osReducedMotion);
  }, [settings, osReducedMotion]);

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
        setSearchOpen((prev) => !prev);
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
      await nexusRpc('clipboard_clear_secret').catch(() => undefined);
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
      wipeClipboard().then((done) => {
        if (done) setClipboardDue(false);
      });
    };
    tryNow();
    window.addEventListener('focus', tryNow);
    return () => window.removeEventListener('focus', tryNow);
  }, [clipboardDue, wipeClipboard]);

  const handleSensitiveCopy = useCallback(
    async (text: string, label: string) => {
      const clearSecs = Math.max(5, settings.clipboard_auto_clear_secs || 25);
      const native = await nexusRpc<{ native: boolean }>('clipboard_copy_secret', {
        text,
        clear_after_secs: clearSecs,
      })
        .then((r) => r.native)
        .catch(() => false);
      if (!native && !(await copyTextToClipboard(text))) {
        notify(`${label} could not be copied.`, 'error');
        return;
      }
      secretRef.current = { text, native };
      stopClipboardClock();
      setClipboardDue(false);
      setClipboardRemaining(clearSecs);
      notify(`${label} copied. It leaves the clipboard in ${clearSecs} seconds.`, 'info');
      const end = Date.now() + clearSecs * 1000;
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
    },
    [notify, settings.clipboard_auto_clear_secs, stopClipboardClock]
  );

  const clearSensitiveClipboardNow = () => {
    stopClipboardClock();
    setClipboardRemaining(0);
    setClipboardDue(true);
    notify('The clipboard is empty.', 'success');
  };

  const toggleSidebar = async () => {
    const next = { ...settings, sidebar_collapsed: !settings.sidebar_collapsed };
    setSettings(next);
    try {
      await nexusRpc('settings_save', next as unknown as Record<string, unknown>);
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
    setSettings(next);
    try {
      await nexusRpc('settings_save', next as unknown as Record<string, unknown>);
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
    setSettings(next);
    setThemeMenuOpen(false);
    try {
      await nexusRpc('settings_save', next as unknown as Record<string, unknown>);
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

  const aiSnap = useNexusAiStore();
  const unreadCount = notifications.filter((n) => !n.read).length;
  const disableMotion = Boolean(
    settings.reduced_motion || settings.animation_intensity === 'none'
  );

  // Tactile slight-delay module navigation: immediately glides the sidebar pill,
  // rail, click-ripple, and topbar breadcrumb first, then mounts the tool with a
  // multi-row stagger cascade opening transition (~72ms tactile beat).
  // r31 Part A: ALTRO section toggle — persisted with the existing settings
  // system (settings_save), same persistence path as sidebar_collapsed.
  const toggleAltro = async (fromUser = true) => {
    const next = { ...settings, sidebar_altro_open: !settings.sidebar_altro_open };
    if (fromUser) {
      altroUserClosedRef.current = !next.sidebar_altro_open;
    }
    setSettings(next);
    try {
      await nexusRpc('settings_save', next as unknown as Record<string, unknown>);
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
    void nexusRpc('settings_save', next as unknown as Record<string, unknown>).catch(
      () => undefined
    );
  }, []);

  const navigateToModule = useCallback(
    (nextId: ModuleId) => {
      if (ALTRO_MODULE_IDS.includes(nextId)) {
        altroNavIntentRef.current = true;
        ensureAltroRevealed(nextId);
      }
      preloadModuleChunk(nextId);
      setNavPulse({ id: nextId, seq: Date.now() });
      if (disableMotion) {
        if (navDelayTimerRef.current !== null) {
          window.clearTimeout(navDelayTimerRef.current);
          navDelayTimerRef.current = null;
        }
        setPendingModule(nextId);
        setActiveModule(nextId);
        mainScrollRef.current?.scrollTo({ top: 0 });
        return;
      }
      setPendingModule(nextId);
      if (nextId === activeModule) {
        mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (navDelayTimerRef.current !== null) {
        window.clearTimeout(navDelayTimerRef.current);
      }
      navDelayTimerRef.current = window.setTimeout(() => {
        navDelayTimerRef.current = null;
        setActiveModule(nextId);
        mainScrollRef.current?.scrollTo({ top: 0 });
      }, 72);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeModule, disableMotion, ensureAltroRevealed]
  );

  navigateRef.current = navigateToModule;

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
  const vaultStatus = overview?.vault ?? null;
  const vaultUnlocked = Boolean(vaultStatus?.unlocked);
  const vaultStateLabel = !vaultStatus?.initialized ? 'Passwords and notes' : vaultUnlocked ? 'Open' : 'Locked';
  const currentNav = NAV_ITEMS.find((n) => n.id === pendingModule) || NAV_ITEMS[0];
  const ActiveNavIcon =
    currentNav.id === 'vault' && vaultUnlocked ? Unlock : currentNav.icon;
  const currentNavSubtitle =
    currentNav.id === 'vault' ? vaultStateLabel : currentNav.subtitle;

  // ═══ NEX-6 r24: glass slidable tab bar — sliding indicator + auto-center ═══
  const tabbarBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [tabbarIndicator, setTabbarIndicator] = useState({ x: 0, w: 0 });
  React.useLayoutEffect(() => {
    const scroller = document.querySelector<HTMLElement>(
      '[data-testid="mobile-tabbar-scroller"]'
    );
    const update = () => {
      const el = tabbarBtnRefs.current[currentNav.id];
      if (!el) return;
      setTabbarIndicator({ x: el.offsetLeft, w: el.offsetWidth });
      if (scroller) {
        const target = el.offsetLeft - (scroller.clientWidth - el.offsetWidth) / 2;
        if (Math.abs(scroller.scrollLeft - target) > 24) {
          scroller.scrollTo({
            left: target,
            behavior: disableMotion ? 'auto' : 'smooth',
          });
        }
      }
    };
    update();
    const raf = requestAnimationFrame(update);
    const t = window.setTimeout(update, 260);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
      window.removeEventListener('resize', update);
    };
  }, [currentNav.id, disableMotion]);

  return (
    <div
      className="nexus-ambient-bg h-screen w-screen overflow-hidden flex select-none"
      style={{ height: '100dvh' }}
    >
      {/* Persistent Floating Apple Liquid Glass Sidebar (Role 4 Elevated) */}
      <motion.aside
        data-testid="nexus-sidebar"
        data-surface="liquid-glass-nav"
        data-material-role="elevated"
        initial={false}
        animate={{ width: railed ? 76 : 254 }}
        transition={disableMotion ? { duration: 0 } : APPLE_SPRING_SIDEBAR}
        className="nexus-sidebar-desktop liquid-glass-elevated border-r border-[var(--glass-border)] h-full hidden lg:flex lg:flex-col justify-between z-20 shrink-0 overflow-hidden"
      >
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Brand Header with Full-Bleed Liquid Glass Squircle Icon + Top-Right About Info Button */}
          <div
            className={`${
              railed
                ? 'py-2.5 px-2 flex flex-col items-center justify-center gap-1.5'
                : 'h-16 px-3.5 flex items-center justify-between gap-2'
            } border-b border-[var(--glass-border)] shrink-0 transition-all duration-200`}
          >
            <motion.button
              type="button"
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                navigateToModule('home');
              }}
              whileHover={disableMotion ? undefined : { scale: 1.02 }}
              whileTap={disableMotion ? undefined : { scale: 0.96 }}
              transition={APPLE_SPRING_SNAPPY}
              title={railed ? 'NEXUS — Command Center' : undefined}
              className={`flex items-center ${
                railed ? 'justify-center' : 'gap-3'
              } min-w-0 text-left group`}
            >
              <motion.div
                animate={disableMotion ? undefined : { scale: railed ? 0.94 : 1 }}
                transition={APPLE_SPRING_SNAPPY}
                className="shrink-0 inline-flex items-center justify-center"
              >
                <NexusLogoMark size={railed ? 34 : 36} />
              </motion.div>
              <AnimatePresence initial={false}>
                {!railed && (
                  <motion.div
                    key="brand-wordmark"
                    initial={disableMotion ? false : { opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={disableMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
                    transition={{ duration: disableMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="min-w-0 overflow-hidden"
                  >
                    <div className="text-[15px] font-black tracking-[0.2em] leading-tight whitespace-nowrap transition-colors group-hover:text-[var(--nexus-accent-ink)]">
                      NEXUS
                    </div>
                    <div className="text-[10px] tracking-widest uppercase text-[var(--text-muted)] whitespace-nowrap">
                      Desktop Utility Suite
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.button>

            <motion.button
              type="button"
              data-testid="nexus-about-btn"
              aria-label="About NEXUS"
              title="About NEXUS"
              whileHover={disableMotion ? undefined : { scale: 1.06 }}
              whileTap={disableMotion ? undefined : { scale: 0.92 }}
              transition={APPLE_SPRING_SNAPPY}
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                setAboutOpen(true);
              }}
              className={`${
                railed ? 'h-6 w-8 rounded-lg' : 'h-7 w-7 rounded-xl'
              } liquid-glass-subtle glass-hover flex items-center justify-center shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--nexus-accent)] transition-colors`}
            >
              <Info className="w-3.5 h-3.5" />
            </motion.button>
          </div>

          <SidebarNav
            homeItem={NAV_ITEMS.find((it) => it.group === 'Home')}
            items={NAV_ITEMS}
            groups={NAV_GROUPS}
            pendingModule={pendingModule}
            sidebarCollapsed={railed}
            disableMotion={disableMotion}
            vaultInitialized={Boolean(vaultStatus?.initialized)}
            vaultUnlocked={vaultUnlocked}
            vaultStateLabel={vaultStateLabel}
            aiGenerating={aiSnap.generating}
            navPulse={navPulse}
            onPreload={preloadModuleChunk}
            onNavigate={navigateToModule}
            altroOpen={settings.sidebar_altro_open}
            onToggleAltro={toggleAltro}
          />
        </div>

        {/* Collapse Footer with Spring Chevron Rotation */}
        <div className={`p-3 border-t border-[var(--glass-border)]${tight ? ' hidden' : ''}`}>
          <motion.button
            type="button"
            data-testid="sidebar-collapse-btn"
            aria-label={railed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            whileHover={disableMotion ? undefined : { scale: 1.015 }}
            whileTap={disableMotion ? undefined : { scale: 0.97 }}
            transition={APPLE_SPRING_SNAPPY}
            onClick={toggleSidebar}
            className="group w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl liquid-segmented-strip text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] glass-hover transition-colors whitespace-nowrap overflow-hidden"
          >
            <motion.span
              animate={
                disableMotion ? undefined : { rotate: railed ? 180 : 0 }
              }
              transition={APPLE_SPRING_SNAPPY}
              className="inline-flex items-center justify-center shrink-0"
            >
              <ChevronLeft className="w-4 h-4 transition-transform duration-150 group-hover:-translate-x-0.5" />
            </motion.span>
            <AnimatePresence initial={false}>
              {!railed && (
                <motion.span
                  key="collapse-label"
                  initial={disableMotion ? false : { opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: 'auto' }}
                  exit={disableMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
                  transition={{ duration: disableMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  Collapse Sidebar
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
      </motion.aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col h-full min-w-0 relative z-10 nexus-tabbar-pad">
        {/* Top Translucent Liquid Glass Command Header (Role 4 Elevated) */}
        <header
          data-surface="liquid-glass-topbar"
          data-material-role="elevated"
          className="h-16 px-4 sm:px-6 border-b border-[var(--glass-border)] liquid-glass-elevated flex items-center justify-between gap-4 shrink-0 relative z-30"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {/* Active Module Breadcrumb Pill with Cross-Slide Transition */}
            <div
              data-testid="topbar-module-breadcrumb"
              className="hidden xl:inline-flex items-center px-3 py-1.5 rounded-xl solid-surface-subtle shrink-0 overflow-hidden"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={currentNav.id}
                  initial={disableMotion ? false : { opacity: 0, y: 7 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={disableMotion ? undefined : { opacity: 0, y: -7 }}
                  transition={{
                    duration: disableMotion ? 0 : 0.2,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="inline-flex items-center gap-2"
                >
                  <ActiveNavIcon className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                  <span className="text-xs font-bold tracking-wide text-[var(--text-primary)]">
                    {currentNav.label}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    • {currentNavSubtitle}
                  </span>
                </motion.div>
              </AnimatePresence>
            </div>

            <motion.button
              type="button"
              data-testid="global-search-trigger"
              data-surface="liquid-glass-segmented"
              whileHover={disableMotion ? undefined : { y: -1, scale: 1.006 }}
              whileTap={disableMotion ? undefined : { scale: 0.985 }}
              transition={APPLE_SPRING_SNAPPY}
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                setSearchOpen(true);
              }}
              className="liquid-segmented-strip liquid-glass-interactive rounded-xl px-3.5 py-2 w-full max-w-md flex items-center justify-between text-xs text-[var(--text-secondary)]"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                <span className="truncate">
                  Search or paste a link
                </span>
              </span>
              <kbd className="nx-kbd px-1.5 py-0.5 rounded glass-track text-[10px] font-mono shrink-0 ml-2">
                Ctrl+K
              </kbd>
            </motion.button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LiveIsland onNavigate={navigateToModule} />
            {(clipboardRemaining > 0 || clipboardDue) && (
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

            {/* Independent Quick Theme Selector Popover */}
            <div ref={themeMenuRef} className="relative">
              <motion.button
                type="button"
                data-testid="topbar-theme-picker-btn"
                aria-haspopup="menu"
                aria-expanded={themeMenuOpen}
                whileHover={disableMotion ? undefined : { y: -1, scale: 1.03 }}
                whileTap={disableMotion ? undefined : { scale: 0.95 }}
                transition={APPLE_SPRING_SNAPPY}
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur();
                  setThemeMenuOpen((o) => !o);
                }}
                title="Select Theme (Independent of Dark/Light Mode)"
                className="h-9 px-3 rounded-xl liquid-segmented-strip liquid-glass-interactive inline-flex items-center justify-center gap-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Palette className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                <span className="hidden sm:inline">{activeThemeDef.shortLabel}</span>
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
                    className="absolute right-0 mt-2 w-64 rounded-2xl nexus-floating-surface p-2 z-50 space-y-1"
                  >
                    <div className="px-2.5 py-1.5 flex items-center justify-between border-b border-[var(--border-subtle)]">
                      <span className="nexus-eyebrow">Theme System</span>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        {settings.theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                      </span>
                    </div>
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
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-4 h-4 rounded-md shrink-0 border"
                              style={{
                                background: spec.materials.ambient.canvasBase,
                                borderColor: spec.semantic.defaultAccentHex,
                                boxShadow: `inset 0 0 0 3px ${spec.materials.standard.bg}`,
                              }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{def.label}</div>
                              <div className="text-[10px] text-[var(--text-muted)] truncate">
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
              whileHover={disableMotion ? undefined : { y: -1, scale: 1.05 }}
              whileTap={disableMotion ? undefined : { scale: 0.92 }}
              transition={APPLE_SPRING_SNAPPY}
              onClick={(e) => {
                if (e.detail > 0) e.currentTarget.blur();
                quickToggleTheme();
              }}
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl liquid-segmented-strip liquid-glass-interactive text-[var(--text-secondary)] hover:text-[var(--nexus-accent-ink)] overflow-hidden"
              title="Switch Dark / Light Appearance"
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
              whileHover={disableMotion ? undefined : { y: -1, scale: 1.05 }}
              whileTap={disableMotion ? undefined : { scale: 0.92 }}
              transition={APPLE_SPRING_SNAPPY}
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
              className="relative h-9 w-9 inline-flex items-center justify-center rounded-xl liquid-segmented-strip liquid-glass-interactive text-[var(--text-secondary)] hover:text-[var(--nexus-accent-ink)]"
              title="Notification Center"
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
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--control-checked-bg)] text-[10px] leading-none font-extrabold text-[var(--control-checked-fg)] flex items-center justify-center tabular-nums shadow-sm">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </motion.button>
          </div>
        </header>

        {/* Scrollable Workspace Viewport */}
        <main
          ref={mainScrollRef}
          className="flex-1 overflow-y-auto p-4 sm:p-6 select-text"
        >
          <div className="max-w-[1360px] mx-auto">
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
                  subtle={settings.animation_intensity === 'subtle'}
                >
                {activeModule === 'home' && (
                  <HomeDashboard
                    overview={overview}
                    settings={settings}
                    onNavigate={navigateToModule}
                    onSettingsUpdated={setSettings}
                    onRefresh={refreshOverview}
                    notify={notify}
                  />
                )}
                {activeModule === 'ai' && (
                  <AiAssistant settings={settings} notify={notify} />
                )}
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
                {activeModule === 'qr' && <QrStudio notify={notify} />}
                {activeModule === 'vault' && (
                  <PrivateVault
                    settings={settings}
                    initialStatus={overview?.vault ?? null}
                    onCopySensitive={handleSensitiveCopy}
                    onVaultStateChanged={refreshOverview}
                    notify={notify}
                  />
                )}
                {activeModule === 'tempmail' && (
                  <TempMail
                    settings={settings}
                    onNavigate={navigateToModule}
                    onCopySensitive={handleSensitiveCopy}
                    notify={notify}
                  />
                )}
                {activeModule === 'tempnumber' && (
                  <TempNumber
                    settings={settings}
                    notify={notify}
                  />
                )}
                {activeModule === 'analyzer' && (
                  <PcAnalyzer
                    fallbackSummary={overview?.system ?? null}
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
                    onOpenAbout={() => setAboutOpen(true)}
                  />
                )}
                </ToolCascadeStage>
              </Suspense>
            </ModuleErrorBoundary>
          </div>
        </main>
      </div>

      {/* Global search, Ctrl+K */}
      <Spotlight
        open={searchOpen}
        onClose={closeSearch}
        pages={NAV_ITEMS}
        onOpenPage={navigateToModule}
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
          } else if (r.kind === 'Media') {
            handOff({ module: 'media', intent: `show:${r.id}` });
          }
          navigateToModule(r.module);
        }}
      />

      {/* Notification Center Drawer */}
      <GlassModal
        open={notifDrawerOpen}
        title="Notifications"
        onClose={() => setNotifDrawerOpen(false)}
      >
        <div className="space-y-3">
          <div className="flex justify-between items-center">
            <span className="text-xs text-[var(--text-muted)]">
              {notifications.length === 1 ? '1 message' : `${notifications.length} messages`}
            </span>
            {notifications.length > 0 && (
              <GlassButton
                size="sm"
                variant="ghost"
                onClick={() => {
                  setNotifications([]);
                  nexusRpc('notifications_clear').catch(() => {});
                }}
              >
                Clear All
              </GlassButton>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-8 text-center">
              Nothing new.
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto space-y-2">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className="liquid-glass-subtle rounded-xl p-3 text-xs space-y-1"
                >
                  <div className="flex justify-between items-center">
                    <StatusBadge
                      label={n.title}
                      tone={
                        n.tone === 'success'
                          ? 'success'
                          : n.tone === 'error'
                            ? 'danger'
                            : 'accent'
                      }
                    />
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {n.timestamp}
                    </span>
                  </div>
                  <p className="text-[var(--text-primary)]">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </GlassModal>

      {/* About NEXUS & Credits Modal */}
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />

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
              const item = NAV_ITEMS.find((n) => n.id === id);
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
                    {item.label === 'MEDIA DOWNLOADER'
                      ? 'MEDIA'
                      : item.label === 'DOWNLOAD MANAGER'
                        ? 'DOWNLOADS'
                        : item.label === 'PRIVATE VAULT'
                          ? 'VAULT'
                          : item.label}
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
              className="nexus-tab-item text-[var(--text-muted)]"
            >
              <span className="p-1.5">
                <LayoutGrid className="w-5 h-5" />
              </span>
              <span className="nexus-tab-label">MORE</span>
            </button>
          </div>
        </div>
      </nav>

      {/* NEX-6: mobile all-modules sheet */}
      <GlassModal
        open={mobileMoreOpen}
        title="All NEXUS Modules"
        subtitle="Tap to navigate — desktop edition keeps the full sidebar"
        onClose={() => setMobileMoreOpen(false)}
        maxWidth="max-w-md"
      >
        <div className="grid grid-cols-3 gap-2.5" data-testid="mobile-more-grid">
          {NAV_GROUPS.map((group) => (
            <React.Fragment key={group}>
              {NAV_ITEMS.filter((n) => n.group === group).map((item) => {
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
                        ? 'border-[var(--nexus-accent)] bg-[var(--nexus-accent-soft)]'
                        : 'border-[var(--solid-card-border)]'
                    }`}
                  >
                    <span className={`p-2 rounded-xl ${active ? 'accent-pill' : 'liquid-glass-subtle'}`}>
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className="text-[10px] font-semibold text-center leading-tight">
                      {item.label === 'MEDIA DOWNLOADER'
                        ? 'Media'
                        : item.label === 'DOWNLOAD MANAGER'
                          ? 'Downloads'
                          : item.label === 'PRIVATE VAULT'
                            ? 'Vault'
                            : item.label === 'CLEANER & X-RAY'
                              ? 'Cleaner'
                              : item.label === 'FILE CONVERTER'
                                ? 'Converter'
                                : item.label}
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
                onClick={() => {
                  const t = editCtxMenu.target;
                  if (t) {
                    const s = t.selectionStart ?? 0;
                    const eIdx = t.selectionEnd ?? 0;
                    const chunk = t.value.slice(s, eIdx);
                    if (chunk) {
                      navigator.clipboard?.writeText(chunk).catch(() => {});
                      t.focus();
                      t.setRangeText('', s, eIdx, 'end');
                      t.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                  }
                  setEditCtxMenu(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none"
              >
                <span>Cut</span>
                <span className="text-[10px] text-[var(--text-muted)]">Ctrl+X</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              disabled={!editCtxMenu.hasSelection}
              onClick={() => {
                const t = editCtxMenu.target;
                if (t) {
                  const s = t.selectionStart ?? 0;
                  const eIdx = t.selectionEnd ?? 0;
                  const chunk = t.value.slice(s, eIdx);
                  if (chunk) navigator.clipboard?.writeText(chunk).catch(() => {});
                } else {
                  const sel = window.getSelection()?.toString() || '';
                  if (sel) navigator.clipboard?.writeText(sel).catch(() => {});
                }
                setEditCtxMenu(null);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none"
            >
              <span>Copy</span>
              <span className="text-[10px] text-[var(--text-muted)]">Ctrl+C</span>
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
                      // Clipboard read blocked in restricted browser contexts
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between glass-hover text-[var(--text-primary)]"
                >
                  <span>Paste</span>
                  <span className="text-[10px] text-[var(--text-muted)]">Ctrl+V</span>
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
                  <span className="text-[10px] text-[var(--text-muted)]">Ctrl+A</span>
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Role-5 Toasts */}
      <div className="nx-toasts">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              data-testid="nexus-toast"
              data-material-role="floating"
              initial={disableMotion ? false : { opacity: 0, y: 10, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={disableMotion ? undefined : { opacity: 0, y: 6, scale: 0.98 }}
              transition={{
                duration: disableMotion ? 0 : 0.16,
                ease: [0.22, 1, 0.36, 1],
              }}
              role={t.tone === 'error' ? 'alert' : 'status'}
              className="nexus-floating-surface rounded-xl px-4 py-3 text-[13px] flex items-start justify-between gap-2 pointer-events-none"
            >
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
