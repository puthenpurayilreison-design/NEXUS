/**
 * NEXUS LIVE — r31 Part B (frontend).
 *
 * Personal IPTV media center: multi-playlist manager (Xtream Codes + M3U/M3U8),
 * catalog with logos/flags/groups, favorites, hidden groups, search/filters,
 * real HLS player (hls.js with native fallback), EPG (XMLTV) Now/Next and a
 * Health Engine over real probes. No channels are bundled; playlists are
 * imported by the user only. Secrets stay in the OS keyring (backend vault) —
 * the UI never stores or logs them.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Heart,
  Loader2,
  Maximize2,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Star,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { GlassButton, GlassCard, ConfirmDialog, SegmentedGlassBar } from '../components/GlassUI';
import { nexusRpc } from '../api/client';
import { stageWorkspaceFile } from '../api/client';
import type { ModuleId } from '../types/nexus';

// ---------------------------------------------------------------------------
// Types (mirror backend JSON)
// ---------------------------------------------------------------------------

interface LivePlaylist {
  id: string;
  name: string;
  kind: 'm3u' | 'xtream';
  source_url: string | null;
  file_path: string | null;
  host: string | null;
  username: string | null;
  epg_url: string | null;
  refresh_interval_mins: number;
  enabled: boolean;
  channel_count: number;
  last_refresh_at: string | null;
  last_refresh_report: { imported?: number; skipped?: number; refreshed_at?: string } | null;
  created_at: string;
  updated_at: string;
}

type ChannelState = 'untested' | 'reachable' | 'unavailable' | 'temporary_error' | 'unsupported';

interface LiveChannel {
  id: string;
  playlist_id: string;
  name: string;
  tvg_id: string | null;
  tvg_name: string | null;
  logo_url: string | null;
  group: string | null;
  country: string | null;
  language: string | null;
  state: ChannelState;
  state_detail: string | null;
  last_checked_at: string | null;
  favorite: boolean;
  play_count: number;
  last_played_at: string | null;
  playlist_name: string;
}

interface Facet {
  value: string;
  count: number;
}

interface GroupRow {
  playlist_id: string;
  group: string;
  count: number;
  hidden: boolean;
}

interface EpgNowEntry {
  start?: string;
  stop?: string;
  title?: string;
  description?: string;
}

interface EpgNowRow {
  channel_id: string;
  channel_name: string;
  tvg_id: string;
  now: EpgNowEntry | null;
  next: EpgNowEntry | null;
}

interface ImportReport {
  imported?: number;
  skipped?: number;
  total_lines?: number;
  reasons?: { line: number; reason: string }[];
}

interface Props {
  onNavigate?: (m: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

// ---------------------------------------------------------------------------
// Strings (EN / IT) — module-local, switchable in the header
// ---------------------------------------------------------------------------

type Lang = 'en' | 'it';
const STRINGS = {
  en: {
    title: 'NEXUS LIVE',
    subtitle: 'Your personal IPTV media center — no channels are bundled.',
    addPlaylist: 'Add playlist',
    allPlaylists: 'All playlists',
    viewAll: 'All',
    viewFavorites: 'Favorites',
    viewRecent: 'Recent',
    search: 'Search channels…',
    category: 'Category',
    country: 'Country',
    language: 'Language',
    sortNameAsc: 'Name A→Z',
    sortNameDesc: 'Name Z→A',
    sortGroup: 'Category',
    sortRecent: 'Recently played',
    manageGroups: 'Manage categories',
    checkVisible: 'Check visible channels',
    healthReport: 'Health report',
    emptyNoPlaylists: 'No playlist yet',
    emptyNoPlaylistsHint:
      'Import an M3U/M3U8 playlist or connect an Xtream Codes portal. Nothing is preinstalled — you choose what to add.',
    tryPublicTest: 'Import public test playlist (iptv-org)',
    tryPublicTestNote:
      'External source: iptv-org community index (~10k public channels). Not bundled with NEXUS and added only on your explicit click.',
    emptyFilters: 'No channel matches the current filters.',
    play: 'Play',
    favorites: 'Favorites',
    recent: 'Recent',
    countryUnspecified: 'Country not specified',
    states: {
      untested: 'Untested',
      reachable: 'Reachable',
      unavailable: 'Unavailable',
      temporary_error: 'Temporary error',
      unsupported: 'Unsupported',
    } as Record<ChannelState, string>,
    import: {
      xtream: 'Xtream Codes',
      m3uUrl: 'M3U / M3U8 URL',
      m3uFile: 'M3U / M3U8 file',
      name: 'Playlist name',
      host: 'Portal host (e.g. http://portal.example:8080)',
      username: 'Username',
      password: 'Password',
      reveal: 'Show password',
      hide: 'Hide password',
      urlLabel: 'Playlist URL (.m3u / .m3u8)',
      fileLabel: 'Choose local file',
      epgUrl: 'EPG XMLTV URL (optional)',
      importing: 'Importing…',
      importBtn: 'Import',
      note:
        'The portal password is stored in the OS credential vault (never on disk in plaintext). Everything runs locally.',
    },
    manage: {
      title: 'Playlist settings',
      rename: 'Name',
      refreshEvery: 'Auto-refresh',
      off: 'Manual only',
      minutes: 'min',
      epg: 'EPG (XMLTV)',
      remove: 'Remove playlist',
      removeWarn: 'Deletes all its channels, favorites, history, EPG data and the stored portal secret. This cannot be undone.',
      disable: 'Disabled — excluded from catalog and refresh',
      save: 'Save',
    },
    player: {
      now: 'Now',
      next: 'Next',
      noEpg: 'No EPG data for this channel',
      buffering: 'Buffering…',
      connecting: 'Connecting…',
      failed: 'Playback failed',
      retry: 'Retry',
      pip: 'Picture-in-Picture',
      fullscreen: 'Fullscreen',
      mute: 'Mute',
      stopped: 'Select a channel to start watching',
      unsupported: 'This stream uses a protocol the in-app player cannot play (e.g. rtmp/rtp).',
    },
    health: {
      checking: 'Probing',
      checked: 'checked',
      reportTitle: 'Availability',
      lastCheck: 'Last check',
    },
    groups: {
      title: 'Categories',
      hide: 'Hide',
      show: 'Unhide',
      hidden: 'hidden',
    },
    epg: { import: 'Import EPG (XMLTV)', imported: 'EPG entries imported' },
    refreshed: 'Playlist refreshed',
    removed: 'Playlist removed',
    favAdded: 'Added to favorites',
    favRemoved: 'Removed from favorites',
    loadMore: 'Load more channels',
    ofChannels: 'channels',
    errorPrefix: 'NEXUS LIVE',
  },
  it: {
    title: 'NEXUS LIVE',
    subtitle: 'Il tuo centro media IPTV personale — nessun canale preinserito.',
    addPlaylist: 'Aggiungi playlist',
    allPlaylists: 'Tutte le playlist',
    viewAll: 'Tutti',
    viewFavorites: 'Preferiti',
    viewRecent: 'Recenti',
    search: 'Cerca canali…',
    category: 'Categoria',
    country: 'Paese',
    language: 'Lingua',
    sortNameAsc: 'Nome A→Z',
    sortNameDesc: 'Nome Z→A',
    sortGroup: 'Categoria',
    sortRecent: 'Riproduzione recente',
    manageGroups: 'Gestisci categorie',
    checkVisible: 'Verifica canali visibili',
    healthReport: 'Report disponibilità',
    emptyNoPlaylists: 'Nessuna playlist',
    emptyNoPlaylistsHint:
      'Importa una playlist M3U/M3U8 o collega un portale Xtream Codes. Nulla è preinstallato: scegli tu cosa aggiungere.',
    tryPublicTest: 'Importa playlist di prova pubblica (iptv-org)',
    tryPublicTestNote:
      'Fonte esterna: indice community iptv-org (~10k canali pubblici). Non inclusa in NEXUS; viene aggiunta solo con un tuo clic esplicito.',
    emptyFilters: 'Nessun canale corrisponde ai filtri attuali.',
    play: 'Riproduci',
    favorites: 'Preferiti',
    recent: 'Recenti',
    countryUnspecified: 'Paese non specificato',
    states: {
      untested: 'Non verificato',
      reachable: 'Raggiungibile',
      unavailable: 'Non disponibile',
      temporary_error: 'Errore temporaneo',
      unsupported: 'Non supportato',
    } as Record<ChannelState, string>,
    import: {
      xtream: 'Xtream Codes',
      m3uUrl: 'URL M3U / M3U8',
      m3uFile: 'File M3U / M3U8',
      name: 'Nome playlist',
      host: 'Host del portale (es. http://portal.example:8080)',
      username: 'Nome utente',
      password: 'Password',
      reveal: 'Mostra password',
      hide: 'Nascondi password',
      urlLabel: 'URL playlist (.m3u / .m3u8)',
      fileLabel: 'Scegli file locale',
      epgUrl: 'URL EPG XMLTV (opzionale)',
      importing: 'Importazione…',
      importBtn: 'Importa',
      note:
        'La password del portale è salvata nel vault credenziali del sistema (mai in chiaro su disco). Tutto avviene in locale.',
    },
    manage: {
      title: 'Impostazioni playlist',
      rename: 'Nome',
      refreshEvery: 'Auto-aggiornamento',
      off: 'Solo manuale',
      minutes: 'min',
      epg: 'EPG (XMLTV)',
      remove: 'Rimuovi playlist',
      removeWarn: 'Elimina tutti i suoi canali, preferiti, cronologia, dati EPG e il segreto del portale salvato. Operazione irreversibile.',
      disable: 'Disabilitata — esclusa da catalogo e aggiornamenti',
      save: 'Salva',
    },
    player: {
      now: 'Adesso',
      next: 'Dopo',
      noEpg: 'Nessun dato EPG per questo canale',
      buffering: 'Buffering…',
      connecting: 'Connessione…',
      failed: 'Riproduzione non riuscita',
      retry: 'Riprova',
      pip: 'Picture-in-Picture',
      fullscreen: 'Schermo intero',
      mute: 'Muto',
      stopped: 'Seleziona un canale per iniziare',
      unsupported: 'Questo stream usa un protocollo non riproducibile nel player (es. rtmp/rtp).',
    },
    health: {
      checking: 'Verifica',
      checked: 'verificati',
      reportTitle: 'Disponibilità',
      lastCheck: 'Ultima verifica',
    },
    groups: {
      title: 'Categorie',
      hide: 'Nascondi',
      show: 'Mostra',
      hidden: 'nascoste',
    },
    epg: { import: 'Importa EPG (XMLTV)', imported: 'voci EPG importate' },
    refreshed: 'Playlist aggiornata',
    removed: 'Playlist rimossa',
    favAdded: 'Aggiunto ai preferiti',
    favRemoved: 'Rimosso dai preferiti',
    loadMore: 'Carica altri canali',
    ofChannels: 'canali',
    errorPrefix: 'NEXUS LIVE',
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PAGE_SIZE = 300;

/** 2-letter country code → emoji flag (regional indicators); null → globe. */
function countryFlag(code: string | null | undefined): string | null {
  if (!code) return null;
  const first = code.split(/[,;]/)[0].trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(first)) return null;
  return String.fromCodePoint(
    ...first.split('').map((c) => 0x1f1e6 + (c.charCodeAt(0) - 97))
  );
}

// ===========================================================================
// r35: same-origin proxy plumbing + honest error classification + logo engine
// ===========================================================================
//
// The WebView is a secure context with CSP `connect-src 'self'`, so provider
// URLs can never be fetched directly by the player (that was the universal
// manifestLoadError). All playback now flows through the backend HLS proxy
// and all logos through the backend logo proxy (same origin, CSP-safe).
// Raw provider URLs (which can embed portal credentials) never reach the DOM.

const liveHlsProxyChannel = (channelId: string) =>
  `/api/live/hls?ch=${encodeURIComponent(channelId)}`;
const liveLogoProxy = (raw: string) =>
  `/api/live/logo?url=${encodeURIComponent(raw)}`;

type PlayerErrorKind =
  | 'manifest-load'
  | 'manifest-parse'
  | 'level-load'
  | 'frag-load'
  | 'network'
  | 'media'
  | 'unsupported'
  | 'auth'
  | 'expired'
  | 'unknown';

interface PlayerFailure {
  kind: PlayerErrorKind;
  transient: boolean;
  code?: number;
  /** Technical hls.js detail shown alongside the human message. */
  detail?: string;
}

interface DiagStep {
  name: string;
  ok: boolean;
  detail: string;
}

interface DiagResult {
  channel_id: string;
  steps: DiagStep[];
  stream_type: string;
  summary: string;
  logo_url_available: boolean;
}

const FAILURE_TEXT: Record<PlayerErrorKind, { en: string; it: string }> = {
  'manifest-load': {
    en: 'Could not load the stream playlist (network error or provider blocking).',
    it: 'Impossibile caricare la playlist del canale (errore di rete o blocco del provider).',
  },
  'manifest-parse': {
    en: 'The server responded, but the playlist is not a valid HLS manifest.',
    it: 'Il server ha risposto, ma la playlist non è un manifest HLS valido.',
  },
  'level-load': {
    en: 'A variant playlist could not be reloaded.',
    it: 'Ricaricamento di una playlist variante non riuscito.',
  },
  'frag-load': {
    en: 'A media segment could not be loaded.',
    it: 'Caricamento di un segmento multimediale non riuscito.',
  },
  network: {
    en: 'The provider is temporarily unreachable — try again shortly.',
    it: 'Il provider è momentaneamente irraggiungibile — riprova tra poco.',
  },
  media: {
    en: 'The media could not be decoded (unsupported codec or corrupted stream).',
    it: 'Flusso non decodificabile (codec non supportato o stream corrotto).',
  },
  unsupported: {
    en: 'This stream format or container is not supported by the in-app engine.',
    it: 'Questo formato o contenitore non è supportato dal player interno.',
  },
  auth: {
    en: 'The stream server rejected access — credentials may be wrong or expired.',
    it: 'Il server ha negato l’accesso — credenziali errate o scadute.',
  },
  expired: {
    en: 'The stream URL no longer exists (the channel may have moved).',
    it: 'L’URL del canale non esiste più (il canale potrebbe essere stato spostato).',
  },
  unknown: {
    en: 'Playback failed.',
    it: 'Riproduzione non riuscita.',
  },
};

function describeFailure(failure: PlayerFailure, lang: Lang): string {
  const pack = FAILURE_TEXT[failure.kind] ?? FAILURE_TEXT.unknown;
  const base = lang.startsWith('it') ? pack.it : pack.en;
  let out = failure.code ? `${base} (HTTP ${failure.code})` : base;
  if (failure.detail && failure.detail !== 'unknown') {
    out += ` [${failure.detail}]`;
  }
  return out;
}

/** hls.js fatal error details → honest class + recovery policy. */
function classifyHlsError(details: string, responseCode?: number): PlayerFailure {
  const code = responseCode ?? 0;
  switch (details) {
    case 'manifestParsingError':
      return { kind: 'manifest-parse', transient: false };
    case 'manifestLoadTimeOut':
      return { kind: 'network', transient: true };
    case 'manifestLoadError':
      if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
      if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
      return { kind: 'manifest-load', transient: true, code: code || undefined };
    case 'levelLoadError':
    case 'levelLoadTimeOut':
      return { kind: 'level-load', transient: true };
    case 'fragLoadError':
    case 'fragLoadTimeOut':
    case 'fragParsingError':
      return { kind: 'frag-load', transient: true };
    case 'keyLoadError':
      return { kind: 'unsupported', transient: false };
    case 'manifestIncompatibleCodecsError':
    case 'bufferAddCodecError':
    case 'bufferIncompatibleCodecsError':
      // MSE rejected the codecs (e.g. proprietary-codec-less browser builds):
      // a real capability limit of the environment, not a network problem.
      return { kind: 'unsupported', transient: false };
    case 'bufferStalledError':
    case 'bufferNudgeOnStall':
      return { kind: 'media', transient: true };
    case 'mediaError':
      return { kind: 'media', transient: false };
    default:
      return { kind: 'unknown', transient: false };
  }
}

/** Proxy probe HTTP status → honest class. */
function classifyHttpFailure(code: number): PlayerFailure {
  if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
  if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
  return { kind: 'network', transient: true, code };
}

/**
 * Channel logo with a guaranteed non-empty render: initials are always shown
 * until the real image has loaded; any failure falls back to initials. The
 * original logo URL stays server-side (backend cache keyed by the channel's
 * own URL); the DOM only ever sees the same-origin proxy URL.
 */
function LiveLogo({ url, name }: { url: string | null; name: string }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>(url ? 'loading' : 'error');
  useEffect(() => {
    setState(url ? 'loading' : 'error');
  }, [url]);
  return (
    <span className="relative flex items-center justify-center w-full h-full">
      <span
        data-testid="live-logo-fallback"
        className={`absolute text-lg font-bold text-[var(--text-muted)] select-none transition-opacity duration-300 ${
          state === 'ok' ? 'opacity-0' : 'opacity-100'
        }`}
      >
        {initialsFor(name)}
      </span>
      {url && (
        <img
          src={liveLogoProxy(url)}
          alt={name}
          loading="lazy"
          decoding="async"
          title={name}
          data-testid="live-logo-img"
          className={`relative max-h-full max-w-full object-contain p-2 transition-opacity duration-300 ${
            state === 'ok' ? 'opacity-100' : 'opacity-0'
          }`}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
        />
      )}
    </span>
  );
}

function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words.map((w) => (w[0] ?? '').toUpperCase()).join('') || 'TV';
}

const STATE_STYLE: Record<ChannelState, string> = {
  untested: 'text-[var(--text-muted)] bg-[var(--mat-interactive-hover-bg)]',
  reachable: 'tone-success-badge',
  unavailable: 'tone-danger-badge',
  temporary_error: 'tone-warning-badge',
  unsupported: 'text-[var(--text-secondary)] bg-[var(--mat-interactive-hover-bg)]',
};

/** Short localized clock time for EPG rows. */
function fmtTime(iso: string | undefined, lang: Lang): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString(lang === 'it' ? 'it-IT' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const NexusLive: React.FC<Props> = ({ notify }) => {
  const [lang, setLang] = useState<Lang>(() =>
    typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('it') ? 'it' : 'en'
  );
  const t = STRINGS[lang];

  // --- playlists -----------------------------------------------------------
  const [playlists, setPlaylists] = useState<LivePlaylist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [selectedPlaylist, setSelectedPlaylist] = useState<string>('all');

  // --- catalog -------------------------------------------------------------
  const [view, setView] = useState<'all' | 'favorites' | 'recent'>('all');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [group, setGroup] = useState('');
  const [country, setCountry] = useState('');
  const [language, setLanguage] = useState('');
  const [sort, setSort] = useState('name_asc');
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [checkingIds, setCheckingIds] = useState<Set<string>>(new Set());

  // --- facets / groups -----------------------------------------------------
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [countries, setCountries] = useState<Facet[]>([]);
  const [languages, setLanguages] = useState<Facet[]>([]);
  const [groupsPanelOpen, setGroupsPanelOpen] = useState(false);

  // --- import modal --------------------------------------------------------
  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<'xtream' | 'm3uUrl' | 'm3uFile'>('xtream');
  const [importBusy, setImportBusy] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [impName, setImpName] = useState('');
  const [impHost, setImpHost] = useState('');
  const [impUser, setImpUser] = useState('');
  const [impPass, setImpPass] = useState('');
  const [impUrl, setImpUrl] = useState('');
  const [impEpgUrl, setImpEpgUrl] = useState('');
  const [impShowPass, setImpShowPass] = useState(false);
  const [impFilePath, setImpFilePath] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // --- manage modal --------------------------------------------------------
  const [manageId, setManageId] = useState<string | null>(null);
  const managePlaylist = playlists.find((p) => p.id === manageId) ?? null;
  const [mgName, setMgName] = useState('');
  const [mgEpg, setMgEpg] = useState('');
  const [mgInterval, setMgInterval] = useState(0);
  const [mgBusy, setMgBusy] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(false);

  // --- player --------------------------------------------------------------
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const [playing, setPlaying] = useState<LiveChannel | null>(null);
  const [playerStatus, setPlayerStatus] = useState<'idle' | 'connecting' | 'buffering' | 'playing' | 'error'>('idle');
  const [playerError, setPlayerError] = useState('');
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [attempts, setAttempts] = useState(0);
  const [pipSupported, setPipSupported] = useState(false);
  const [playerFailureKind, setPlayerFailureKind] = useState<PlayerErrorKind>('unknown');
  const [diag, setDiag] = useState<DiagResult | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const playGenRef = useRef(0);
  const hlsRecoverRef = useRef(false);
  const playedLoggedRef = useRef<string | null>(null);

  // --- EPG -----------------------------------------------------------------
  const [epgNow, setEpgNow] = useState<Record<string, EpgNowRow>>({});
  const [epgBusy, setEpgBusy] = useState(false);

  // --- health --------------------------------------------------------------
  const [healthReport, setHealthReport] = useState<Record<string, Record<string, number>> | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);

  const rpc = useCallback(
    async <T,>(cmd: string, args: Record<string, unknown> = {}): Promise<T> =>
      (await nexusRpc<T>(cmd, args as never)) as T,
    []
  );

  // =========================================================================
  // Data loading
  // =========================================================================

  const loadPlaylists = useCallback(async () => {
    try {
      const res = await rpc<{ playlists: LivePlaylist[] }>('live_playlists_list');
      setPlaylists(res.playlists ?? []);
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setPlaylistsLoading(false);
    }
  }, [rpc, notify, t.errorPrefix]);

  const loadFacets = useCallback(async () => {
    try {
      const res = await rpc<{ countries: Facet[]; languages: Facet[] }>('live_facets', {
        playlist_id: selectedPlaylist === 'all' ? undefined : selectedPlaylist,
      });
      setCountries(res.countries ?? []);
      setLanguages(res.languages ?? []);
    } catch {
      /* non-blocking */
    }
  }, [rpc, selectedPlaylist]);

  const loadGroups = useCallback(async () => {
    try {
      const res = await rpc<{ groups: GroupRow[] }>('live_groups', {
        playlist_id: selectedPlaylist === 'all' ? undefined : selectedPlaylist,
      });
      setGroups(res.groups ?? []);
    } catch {
      /* non-blocking */
    }
  }, [rpc, selectedPlaylist]);

  const loadChannelsPage = useCallback(
    async (nextOffset: number, replace: boolean) => {
      setChannelsLoading(true);
      try {
        const res = await rpc<{ total: number; channels: LiveChannel[] }>('live_channels', {
          playlist_id: selectedPlaylist === 'all' ? undefined : selectedPlaylist,
          view,
          search: search || undefined,
          group: group || undefined,
          country: country || undefined,
          language: language || undefined,
          sort,
          offset: nextOffset,
          limit: PAGE_SIZE,
        });
        setTotal(res.total ?? 0);
        setChannels((prev) => (replace ? res.channels : [...prev, ...res.channels]));
        setOffset(nextOffset + (res.channels?.length ?? 0));
      } catch (e) {
        notify(`${t.errorPrefix}: ${String(e)}`, 'error');
      } finally {
        setChannelsLoading(false);
      }
    },
    [rpc, selectedPlaylist, view, search, group, country, language, sort, notify, t.errorPrefix]
  );

  useEffect(() => {
    void loadPlaylists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadFacets();
    void loadGroups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlaylist]);

  useEffect(() => {
    void loadChannelsPage(0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlaylist, view, search, group, country, language, sort]);

  // EPG Now/Next for the current page (when any playlist has EPG)
  const epgPlaylistIds = useMemo(
    () => Array.from(new Set(playlists.map((p) => p.id))),
    [playlists]
  );
  const loadEpgNow = useCallback(async () => {
    const ids = channels.map((c) => c.id);
    if (ids.length === 0) {
      setEpgNow({});
      return;
    }
    try {
      const target = selectedPlaylist !== 'all' ? selectedPlaylist : epgPlaylistIds[0];
      if (!target) return;
      const res = await rpc<{ entries: EpgNowRow[] }>('live_epg_now', {
        playlist_id: target,
        channel_ids: ids.slice(0, PAGE_SIZE),
      });
      const map: Record<string, EpgNowRow> = {};
      for (const row of res.entries ?? []) map[row.channel_id] = row;
      setEpgNow(map);
    } catch {
      /* EPG optional — silence */
    }
  }, [rpc, channels, selectedPlaylist, epgPlaylistIds]);

  useEffect(() => {
    void loadEpgNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels.length]);

  // Auto-refresh tick (playlists with refresh_interval_mins > 0)
  useEffect(() => {
    const anyAuto = playlists.some((p) => p.enabled && p.refresh_interval_mins > 0);
    if (!anyAuto) return;
    const id = window.setInterval(() => {
      void (async () => {
        try {
          await rpc('live_refresh_due');
          await loadPlaylists();
        } catch {
          /* next tick retries */
        }
      })();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [playlists, rpc, loadPlaylists]);

  // Player capability probe (real PiP support detection)
  useEffect(() => {
    setPipSupported(
      typeof document !== 'undefined' &&
        'pictureInPictureEnabled' in document &&
        Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled)
    );
  }, []);

  // Search debounce
  useEffect(() => {
    const id = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  // =========================================================================
  // Player (real HLS with graceful native fallback + bounded retry)
  // =========================================================================

  const teardownPlayer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.pause();
      } catch {
        /* already stopped */
      }
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        /* no-op */
      }
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        /* already destroyed */
      }
      hlsRef.current = null;
    }
  }, []);

  const startPlayback = useCallback(
    async (channel: LiveChannel, attempt: number) => {
      const gen = ++playGenRef.current;
      teardownPlayer();
      setPlaying(channel);
      setPlayerStatus('connecting');
      setPlayerError('');
      setPlayerFailureKind('unknown');
      setAttempts(attempt);
      setDiag(null);
      try {
        // Resolve first (credential substitution happens server-side), then
        // route ALL playback through the same-origin proxy: CSP-safe, CORS-free
        // and credential-free (the raw URL never reaches this component).
        const resolved = await rpc<{ url: string }>('live_channel_resolve', { id: channel.id });
        if (gen !== playGenRef.current) return;
        const rootUrl = liveHlsProxyChannel(channel.id);
        const video = videoRef.current;
        if (!video) return;

        // Probe through the proxy: the backend sniffs the upstream body and
        // reports honestly whether this is HLS or a direct stream, so the
        // player never guesses and direct TS never becomes manifestLoadError.
        let streamType = 'hls';
        let probeCode = 0;
        try {
          const probe = await fetch(rootUrl, { headers: { Range: 'bytes=0-255' } });
          probeCode = probe.status;
          streamType = probe.headers.get('x-nexus-stream-type') ?? (probe.ok ? 'hls' : 'direct');
          try {
            await probe.arrayBuffer();
          } catch {
            /* socket release is best-effort */
          }
          if (!probe.ok) {
            if (gen !== playGenRef.current) return;
            const failure = classifyHttpFailure(probeCode);
            setPlayerFailureKind(failure.kind);
            setPlayerError(describeFailure(failure, lang));
            setPlayerStatus('error');
            return;
          }
        } catch {
          if (gen !== playGenRef.current) return;
          const failure: PlayerFailure = { kind: 'network', transient: true };
          setPlayerFailureKind(failure.kind);
          setPlayerError(describeFailure(failure, lang));
          setPlayerStatus('error');
          return;
        }
        if (gen !== playGenRef.current) return;

        const HlsMod = await import('hls.js');
        const Hls = HlsMod.default;
        const logPlayed = () => {
          if (playedLoggedRef.current === channel.id) return;
          playedLoggedRef.current = channel.id;
          void rpc('live_channel_played', { id: channel.id }).catch(() => undefined);
          void loadPlaylists();
        };

        if (streamType === 'hls') {
          if (Hls.isSupported()) {
            const hls = new Hls({
              maxBufferLength: 30,
              maxMaxBufferLength: 60,
              manifestLoadingTimeOut: 15_000,
              manifestLoadingMaxRetry: 2,
              fragLoadingTimeOut: 20_000,
            });
            hlsRef.current = hls;
            hlsRecoverRef.current = false;
            hls.attachMedia(video);
            hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(rootUrl));
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (gen !== playGenRef.current) return;
              void video.play().catch(() => undefined);
            });
            hls.on(Hls.Events.FRAG_BUFFERED, () => {
              if (gen !== playGenRef.current) return;
              logPlayed();
              setPlayerStatus((s) => (s === 'error' ? s : 'playing'));
            });
            hls.on(Hls.Events.ERROR, (_evt, data) => {
              if (gen !== playGenRef.current || !data.fatal) return;
              // One bounded media-decode recovery before giving up.
              if (
                data.type === Hls.ErrorTypes.MEDIA_ERROR &&
                !hlsRecoverRef.current
              ) {
                hlsRecoverRef.current = true;
                try {
                  hls.recoverMediaError();
                } catch {
                  /* classified below */
                }
                return;
              }
              const failure = classifyHlsError(
                String(data.details),
                (data as { response?: { code?: number } }).response?.code
              );
              failure.detail = String(data.details);
              if (failure.transient && attempt < 2) {
                setPlayerStatus('connecting');
                const backoff = 1000 * Math.pow(2, attempt);
                retryTimerRef.current = window.setTimeout(() => {
                  void startPlayback(channel, attempt + 1);
                }, backoff);
                return;
              }
              setPlayerFailureKind(failure.kind);
              setPlayerError(describeFailure(failure, lang));
              setPlayerStatus('error');
            });
          } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            // Native HLS fallback (still proxied, CSP-safe).
            video.src = rootUrl;
            void video.play().catch(() => undefined);
          } else {
            const failure: PlayerFailure = { kind: 'unsupported', transient: false };
            setPlayerFailureKind(failure.kind);
            setPlayerError(describeFailure(failure, lang));
            setPlayerStatus('error');
          }
        } else {
          // Direct stream (non-HLS body sniffed server-side).
          if (resolved.url && /\.(mp4|m4v|webm|mov)(\?|$)/i.test(resolved.url)) {
            video.src = rootUrl;
            try {
              await video.play();
              logPlayed();
            } catch {
              /* autoplay may be blocked; user can press play */
            }
          } else {
            const failure: PlayerFailure = {
              kind: 'unsupported',
              transient: false,
            };
            setPlayerFailureKind(failure.kind);
            setPlayerError(describeFailure(failure, lang));
            setPlayerStatus('error');
          }
        }
      } catch (e) {
        if (gen !== playGenRef.current) return;
        setPlayerFailureKind('unknown');
        setPlayerError(String(e));
        setPlayerStatus('error');
      }
    },
    [rpc, teardownPlayer, lang, loadPlaylists]
  );

  const handlePlay = useCallback(
    (channel: LiveChannel) => {
      void startPlayback(channel, 0);
    },
    [startPlayback]
  );

  const handleRetry = useCallback(() => {
    if (playing) void startPlayback(playing, Math.min(attempts + 1, 2));
  }, [playing, attempts, startPlayback]);

  useEffect(() => () => teardownPlayer(), [teardownPlayer]);

  // r35: independent stream diagnostics — auto-run when playback fails so the
  // user sees exactly which stage broke. Logo metadata is reported separately
  // and never conflates with stream health.
  useEffect(() => {
    if (playerStatus !== 'error' || !playing) return;
    let cancelled = false;
    setDiagBusy(true);
    void rpc<DiagResult>('live_channel_diag', { id: playing.id })
      .then((d) => {
        if (!cancelled) setDiag(d);
      })
      .catch(() => {
        if (!cancelled) setDiag(null);
      })
      .finally(() => {
        if (!cancelled) setDiagBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playerStatus, playing, rpc]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  };

  const changeVolume = (v: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = v;
    if (v > 0 && video.muted) {
      video.muted = false;
      setMuted(false);
    }
    setVolume(v);
  };

  const goFullscreen = () => {
    const el = containerRef.current;
    if (el?.requestFullscreen) void el.requestFullscreen();
  };

  const goPip = async () => {
    const video = videoRef.current as
      | (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> })
      | null;
    if (video?.requestPictureInPicture) {
      try {
        await video.requestPictureInPicture();
      } catch {
        notify(t.player.pip, 'info');
      }
    }
  };

  // =========================================================================
  // Actions
  // =========================================================================

  const toggleFavorite = async (channel: LiveChannel) => {
    const next = !channel.favorite;
    setChannels((prev) =>
      prev.map((c) => (c.id === channel.id ? { ...c, favorite: next } : c))
    );
    try {
      await rpc('live_channel_favorite', { id: channel.id, favorite: next });
      notify(next ? t.favAdded : t.favRemoved, next ? 'success' : 'info');
    } catch (e) {
      setChannels((prev) =>
        prev.map((c) => (c.id === channel.id ? { ...c, favorite: !next } : c))
      );
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    }
  };

  const checkChannel = async (channel: LiveChannel) => {
    setCheckingIds((prev) => new Set(prev).add(channel.id));
    try {
      const res = await rpc<{ state: ChannelState; detail: string }>('live_channel_check', {
        id: channel.id,
      });
      setChannels((prev) =>
        prev.map((x) =>
          x.id === channel.id
            ? { ...x, state: res.state, state_detail: res.detail || null }
            : x
        )
      );
      await loadPlaylistHealth();
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setCheckingIds((prev) => {
        const next = new Set(prev);
        next.delete(channel.id);
        return next;
      });
    }
  };

  const checkVisibleChannels = async () => {
    setHealthBusy(true);
    let checked = 0;
    try {
      for (const c of channels) {
        if (checkingIds.has(c.id)) continue;
        setCheckingIds((prev) => new Set(prev).add(c.id));
        try {
          const res = await rpc<{ state: ChannelState; detail: string }>('live_channel_check', {
            id: c.id,
          });
          setChannels((prev) =>
            prev.map((x) =>
              x.id === c.id
                ? { ...x, state: res.state, state_detail: res.detail || null }
                : x
            )
          );
          checked += 1;
        } catch {
          /* per-channel errors are reported in state */
        } finally {
          setCheckingIds((prev) => {
            const next = new Set(prev);
            next.delete(c.id);
            return next;
          });
        }
      }
      notify(`${checked} ${t.health.checked}`, 'info');
      await loadPlaylistHealth();
    } finally {
      setHealthBusy(false);
    }
  };

  const loadPlaylistHealth = useCallback(async () => {
    try {
      const map: Record<string, Record<string, number>> = {};
      for (const p of playlists.filter((x) => x.enabled)) {
        const res = await rpc<{ states: Record<string, number> }>('live_playlist_health_report', {
          id: p.id,
        });
        map[p.id] = res.states ?? {};
      }
      setHealthReport(map);
    } catch {
      /* non-blocking */
    }
  }, [rpc, playlists]);

  const refreshPlaylist = async (id: string) => {
    try {
      const res = await rpc<{ channel_count: number }>('live_playlist_refresh', { id });
      notify(`${t.refreshed} (${res.channel_count})`, 'success');
      await loadPlaylists();
      await loadChannelsPage(0, true);
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    }
  };

  const setGroupHidden = async (row: GroupRow) => {
    try {
      await rpc('live_group_set_hidden', {
        playlist_id: row.playlist_id,
        group: row.group,
        hidden: !row.hidden,
      });
      await loadGroups();
      await loadChannelsPage(0, true);
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    }
  };

  // --- import ---------------------------------------------------------------

  const openImport = (tab: 'xtream' | 'm3uUrl' | 'm3uFile') => {
    setImportTab(tab);
    setImportReport(null);
    setImpName('');
    setImpHost('');
    setImpUser('');
    setImpPass('');
    setImpUrl('');
    setImpEpgUrl('');
    setImpFilePath('');
    setImpShowPass(false);
    setImportOpen(true);
  };

  const pickM3uFile = async (file: File) => {
    try {
      const staged = await stageWorkspaceFile(file);
      setImpFilePath(staged.staged_path);
      if (!impName.trim()) setImpName(file.name.replace(/\.(m3u8?|txt)$/i, ''));
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    }
  };

  const runImport = async () => {
    setImportBusy(true);
    setImportReport(null);
    try {
      let res: { playlist?: { id: string; channel_count?: number }; report?: ImportReport };
      if (importTab === 'xtream') {
        res = await rpc('live_playlist_import_xtream', {
          name: impName,
          host: impHost,
          username: impUser,
          password: impPass,
          epg_url: impEpgUrl || undefined,
        });
      } else if (importTab === 'm3uUrl') {
        res = await rpc('live_playlist_import_m3u', {
          name: impName,
          url: impUrl,
        });
      } else {
        res = await rpc('live_playlist_import_m3u', {
          name: impName,
          file_path: impFilePath,
        });
      }
      setImportReport(res.report ?? null);
      notify(
        `${res.playlist?.channel_count ?? 0} ${t.ofChannels}`,
        'success'
      );
      setImportOpen(false);
      setSelectedPlaylist(res.playlist?.id ?? 'all');
      await loadPlaylists();
      await loadFacets();
      await loadGroups();
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setImportBusy(false);
    }
  };

  const importPublicTest = async () => {
    setImportBusy(true);
    try {
      const res = await rpc<{ playlist?: { id: string } }>('live_playlist_import_m3u', {
        name: 'iptv-org (public test)',
        url: 'https://iptv-org.github.io/iptv/index.m3u',
      });
      notify('iptv-org test playlist imported', 'success');
      setImportOpen(false);
      setSelectedPlaylist(res.playlist?.id ?? 'all');
      await loadPlaylists();
      await loadFacets();
      await loadGroups();
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setImportBusy(false);
    }
  };

  // --- manage ---------------------------------------------------------------

  const openManage = (p: LivePlaylist) => {
    setManageId(p.id);
    setMgName(p.name);
    setMgEpg(p.epg_url ?? '');
    setMgInterval(p.refresh_interval_mins);
  };

  const saveManage = async () => {
    if (!manageId) return;
    setMgBusy(true);
    try {
      await rpc('live_playlist_update', {
        id: manageId,
        name: mgName,
        epg_url: mgEpg || null,
        refresh_interval_mins: mgInterval,
      });
      setManageId(null);
      await loadPlaylists();
      notify(t.manage.save, 'success');
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setMgBusy(false);
    }
  };

  const doRemove = async () => {
    if (!manageId) return;
    setMgBusy(true);
    try {
      await rpc('live_playlist_remove', { id: manageId, confirm: true });
      setManageId(null);
      setSelectedPlaylist('all');
      notify(t.removed, 'success');
      await loadPlaylists();
      await loadFacets();
      await loadGroups();
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setMgBusy(false);
    }
  };

  const togglePlaylistEnabled = async (p: LivePlaylist) => {
    try {
      await rpc('live_playlist_set_enabled', { id: p.id, enabled: !p.enabled });
      await loadPlaylists();
      await loadChannelsPage(0, true);
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    }
  };

  const importEpgForSelected = async (url?: string, file?: File) => {
    const pid = selectedPlaylist !== 'all' ? selectedPlaylist : playlists[0]?.id;
    if (!pid) return;
    if (!url && !file) return;
    setEpgBusy(true);
    try {
      let res: { imported: number };
      if (file) {
        const staged = await stageWorkspaceFile(file);
        res = await rpc('live_epg_import', { playlist_id: pid, file_path: staged.staged_path });
      } else {
        res = await rpc('live_epg_import', { playlist_id: pid, url });
      }
      notify(`${res.imported} ${t.epg.imported}`, 'success');
      await loadEpgNow();
      await loadPlaylists();
    } catch (e) {
      notify(`${t.errorPrefix}: ${String(e)}`, 'error');
    } finally {
      setEpgBusy(false);
    }
  };

  // =========================================================================
  // Derived
  // =========================================================================

  const visibleGroups = useMemo(
    () => groups.filter((g) => (selectedPlaylist === 'all' ? true : g.playlist_id === selectedPlaylist)),
    [groups, selectedPlaylist]
  );
  const hiddenCount = visibleGroups.filter((g) => g.hidden).length;

  // Infinite scroll sentinel
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (
          entries[0]?.isIntersecting &&
          !channelsLoading &&
          channels.length < total
        ) {
          void loadChannelsPage(offset, false);
        }
      },
      { rootMargin: '600px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [channelsLoading, channels.length, total, offset, loadChannelsPage]);

  // =========================================================================
  // Render
  // =========================================================================

  return (
    <div className="space-y-4" data-testid="nexus-live-root">
      {/* Header */}
      <GlassCard padding="p-4" testId="nexus-live-header">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-9 w-9 rounded-xl bg-[var(--accent-pill-bg)] inline-flex items-center justify-center text-[var(--nexus-accent-ink)]">
              <Tv className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-base font-bold text-[var(--text-primary)] tracking-wide">
                {t.title}
              </h1>
              <p className="text-[11.5px] text-[var(--text-muted)]">{t.subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="live-lang-toggle"
              onClick={() => setLang((l) => (l === 'en' ? 'it' : 'en'))}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-[var(--text-secondary)] bg-[var(--mat-interactive-hover-bg)] hover:text-[var(--text-primary)] transition-colors"
            >
              {lang === 'en' ? 'IT' : 'EN'}
            </button>
            <GlassButton
              size="sm"
              variant="tinted"
              onClick={() => openImport('xtream')}
              testId="live-add-playlist"
            >
              <Plus className="w-3.5 h-3.5" /> {t.addPlaylist}
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {/* Playlists bar */}
      <GlassCard padding="p-3" testId="nexus-live-playlists">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="live-playlist-all"
            onClick={() => setSelectedPlaylist('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedPlaylist === 'all'
                ? 'text-[var(--text-primary)] liquid-active-pill'
                : 'text-[var(--text-secondary)] bg-[var(--mat-interactive-hover-bg)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.allPlaylists} ({playlists.reduce((n, p) => n + (p.enabled ? p.channel_count : 0), 0)})
          </button>
          {playlists.map((p) => (
            <span key={p.id} className="inline-flex items-center">
              <button
                type="button"
                data-testid={`live-playlist-${p.id}`}
                onClick={() => setSelectedPlaylist(p.id)}
                title={
                  p.enabled
                    ? `${p.name} · ${p.channel_count}`
                    : `${p.name} — ${t.manage.disable}`
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
                  selectedPlaylist === p.id
                    ? 'text-[var(--text-primary)] liquid-active-pill'
                    : 'text-[var(--text-secondary)] bg-[var(--mat-interactive-hover-bg)] hover:text-[var(--text-primary)]'
                } ${p.enabled ? '' : 'opacity-55'}`}
              >
                <Radio className="w-3 h-3" />
                {p.name}
                <span className="text-[10px] text-[var(--text-muted)]">{p.channel_count}</span>
              </button>
              <button
                type="button"
                data-testid={`live-manage-${p.id}`}
                onClick={() => openManage(p)}
                title={t.manage.title}
                className="ml-1 p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--mat-interactive-hover-bg)]"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
              {!p.enabled && (
                <button
                  type="button"
                  onClick={() => void togglePlaylistEnabled(p)}
                  title="Enable"
                  className="p-1.5 rounded-md text-[var(--status-success-text)] hover:bg-[var(--mat-interactive-hover-bg)]"
                >
                  <Play className="w-3.5 h-3.5" />
                </button>
              )}
            </span>
          ))}
          {playlistsLoading && <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" />}
        </div>
      </GlassCard>

      {/* Player */}
      <GlassCard padding="p-4" testId="nexus-live-player">
        <div ref={containerRef} className="relative rounded-xl overflow-hidden bg-black/60">
          <div className="aspect-video w-full flex items-center justify-center relative">
            <video
              ref={videoRef}
              className="h-full w-full object-contain"
              playsInline
              controls={false}
              data-testid="live-video"
              onPlaying={() => setPlayerStatus('playing')}
              onWaiting={() => setPlayerStatus('buffering')}
            />
            {playerStatus === 'idle' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
                <MonitorPlay className="w-10 h-10" />
                <span className="text-xs">{t.player.stopped}</span>
              </div>
            )}
            {(playerStatus === 'connecting' || playerStatus === 'buffering') && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                <div className="flex items-center gap-2 text-xs text-[var(--text-primary)] bg-black/60 px-3 py-1.5 rounded-lg">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {playerStatus === 'connecting' ? t.player.connecting : t.player.buffering}
                </div>
              </div>
            )}
            {playerStatus === 'error' && (
              <div
                className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55"
                data-testid={`live-error-kind-${playerFailureKind}`}
              >
                <XCircle className="w-8 h-8 text-[var(--status-danger-text)]" />
                <span className="text-xs text-[var(--text-primary)] max-w-md text-center break-words">
                  {t.player.failed}
                  {playerError ? ` — ${playerError}` : ''}
                </span>
                <GlassButton size="sm" variant="tinted" onClick={handleRetry} testId="live-player-retry">
                  <RotateCcw className="w-3.5 h-3.5" /> {t.player.retry}
                </GlassButton>
                <div data-testid="live-diag" className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg px-3">
                  {diagBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-muted)]" />}
                  {diag?.steps.map((s) => (
                    <span
                      key={s.name}
                      title={s.detail}
                      className={`px-1.5 py-0.5 rounded-md text-[9px] font-semibold inline-flex items-center gap-1 ${
                        s.ok
                          ? 'text-emerald-300 bg-emerald-500/15'
                          : 'text-rose-300 bg-rose-500/15'
                      }`}
                    >
                      {s.ok ? (
                        <CheckCircle2 className="w-2.5 h-2.5" />
                      ) : (
                        <XCircle className="w-2.5 h-2.5" />
                      )}
                      {s.name}
                    </span>
                  ))}
                  {diag && (
                    <span
                      title={
                        diag.logo_url_available
                          ? 'Logo URL present in playlist metadata'
                          : 'No logo URL in playlist metadata'
                      }
                      className={`px-1.5 py-0.5 rounded-md text-[9px] font-semibold inline-flex items-center gap-1 ${
                        diag.logo_url_available
                          ? 'text-sky-300 bg-sky-500/15'
                          : 'text-white/50 bg-white/10'
                      }`}
                    >
                      logo
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
          {/* Controls */}
          <div className="flex items-center gap-3 px-3 py-2.5 bg-black/70">
            {playing && playerStatus !== 'idle' ? (
              <button
                type="button"
                data-testid="live-player-pause"
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  if (v.paused) void v.play();
                  else v.pause();
                }}
                className="p-2 rounded-lg text-white hover:bg-white/15"
                title={t.play}
              >
                <Pause className="w-4 h-4" />
              </button>
            ) : (
              <span className="p-2 rounded-lg text-white/50">
                <Play className="w-4 h-4" />
              </span>
            )}
            <button
              type="button"
              onClick={toggleMute}
              className="p-2 rounded-lg text-white hover:bg-white/15"
              title={t.player.mute}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              onChange={(e) => changeVolume(Number(e.target.value))}
              aria-label="Volume"
              className="w-24 accent-[var(--nexus-accent)]"
            />
            <div className="flex-1 min-w-0 px-2">
              <div className="text-xs font-semibold text-white truncate">
                {playing ? playing.name : '—'}
              </div>
              <div className="text-[10.5px] text-white/60 truncate">
                {playing && epgNow[playing.id]?.now ? (
                  <>
                    {t.player.now}: {epgNow[playing.id].now?.title} (
                    {fmtTime(epgNow[playing.id].now?.start, lang)})
                    {epgNow[playing.id].next?.title
                      ? ` · ${t.player.next}: ${epgNow[playing.id].next?.title}`
                      : ''}
                  </>
                ) : playing ? (
                  t.player.noEpg
                ) : (
                  ''
                )}
              </div>
            </div>
            {pipSupported && (
              <button
                type="button"
                onClick={() => void goPip()}
                className="p-2 rounded-lg text-white hover:bg-white/15"
                title={t.player.pip}
              >
                <MonitorPlay className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={goFullscreen}
              className="p-2 rounded-lg text-white hover:bg-white/15"
              title={t.player.fullscreen}
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </GlassCard>

      {/* Views + filters */}
      <GlassCard padding="p-3" testId="nexus-live-filters">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedGlassBar
            ariaLabel={t.viewAll}
            value={view}
            onChange={(v) => setView(v)}
            options={[
              { id: 'all', label: t.viewAll, testId: 'live-view-all' },
              { id: 'favorites', label: t.viewFavorites, testId: 'live-view-favorites' },
              { id: 'recent', label: t.viewRecent, testId: 'live-view-recent' },
            ]}
          />
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
            <input
              data-testid="live-search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t.search}
              className="w-full pl-8 pr-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
            />
          </div>
          <select
            data-testid="live-filter-group"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            className="px-2.5 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none"
            aria-label={t.category}
          >
            <option value="">{t.category}</option>
            {visibleGroups.map((g) => (
              <option key={`${g.playlist_id}-${g.group}`} value={g.group}>
                {g.group} ({g.count})
              </option>
            ))}
          </select>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="px-2.5 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none"
            aria-label={t.country}
          >
            <option value="">{t.country}</option>
            {countries.map((c) => (
              <option key={c.value} value={c.value}>
                {countryFlag(c.value) ?? '🌐'} {c.value} ({c.count})
              </option>
            ))}
          </select>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="px-2.5 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none"
            aria-label={t.language}
          >
            <option value="">{t.language}</option>
            {languages.map((l) => (
              <option key={l.value} value={l.value}>
                {l.value} ({l.count})
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-2.5 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none"
            aria-label="Sort"
          >
            <option value="name_asc">{t.sortNameAsc}</option>
            <option value="name_desc">{t.sortNameDesc}</option>
            <option value="group_asc">{t.sortGroup}</option>
            <option value="recent">{t.sortRecent}</option>
          </select>
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => setGroupsPanelOpen((v) => !v)}
            testId="live-groups-toggle"
          >
            <Eye className="w-3.5 h-3.5" /> {t.manageGroups}
            {hiddenCount > 0 && (
              <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                ({hiddenCount} {t.groups.hidden})
              </span>
            )}
          </GlassButton>
          <GlassButton
            size="sm"
            variant="ghost"
            disabled={healthBusy || channels.length === 0}
            onClick={() => void checkVisibleChannels()}
            testId="live-check-visible"
          >
            {healthBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            {healthBusy ? t.health.checking : t.checkVisible}
          </GlassButton>
          <GlassButton
            size="sm"
            variant="ghost"
            disabled={epgBusy || playlists.length === 0}
            onClick={() => {
              const pid = selectedPlaylist !== 'all' ? selectedPlaylist : playlists[0]?.id;
              const p = playlists.find((x) => x.id === pid);
              if (p) openManage(p);
              else notify(t.errorPrefix, 'error');
            }}
            testId="live-epg-import-url"
          >
            {epgBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
            {t.epg.import}
          </GlassButton>
          <GlassButton
            size="sm"
            variant="ghost"
            onClick={() => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = '.xml,.xmltv,.gz';
              input.onchange = () => {
                const f = input.files?.[0];
                if (f) void importEpgForSelected(undefined, f);
              };
              input.click();
            }}
            disabled={epgBusy || playlists.length === 0}
            testId="live-epg-import-file"
          >
            <Clock className="w-3.5 h-3.5" /> XMLTV
          </GlassButton>
        </div>

        {/* Hidden-groups manager */}
        {groupsPanelOpen && (
          <div className="mt-3 pt-3 border-t border-[var(--glass-border)]">
            <div className="flex flex-wrap gap-2">
              {visibleGroups.length === 0 && (
                <span className="text-[11px] text-[var(--text-muted)]">—</span>
              )}
              {visibleGroups.map((g) => (
                <button
                  key={`${g.playlist_id}-${g.group}`}
                  type="button"
                  onClick={() => void setGroupHidden(g)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 ${
                    g.hidden
                      ? 'text-[var(--text-muted)] bg-[var(--mat-interactive-hover-bg)] line-through'
                      : 'text-[var(--text-secondary)] bg-[var(--mat-interactive-hover-bg)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {g.hidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  {g.group} ({g.count})
                  <span className="text-[9px] text-[var(--text-muted)]">
                    {g.hidden ? t.groups.show : t.groups.hide}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Health report strip */}
        {healthReport && (
          <div className="mt-3 pt-3 border-t border-[var(--glass-border)] flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]">
            <span className="font-semibold">{t.health.reportTitle}:</span>
            {Object.entries(healthReport).map(([pid, states]) => {
              const p = playlists.find((x) => x.id === pid);
              return (
                <span key={pid} className="inline-flex items-center gap-1.5">
                  <span className="font-semibold">{p?.name ?? pid}</span>
                  <span className={STATE_STYLE.reachable}>✓ {states.reachable ?? 0}</span>
                  <span className={STATE_STYLE.unavailable}>✕ {states.unavailable ?? 0}</span>
                  <span className={STATE_STYLE.temporary_error}>
                    ⚠ {states.temporary_error ?? 0}
                  </span>
                  <span className={STATE_STYLE.untested}>? {states.untested ?? 0}</span>
                </span>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Catalog */}
      {playlists.length === 0 && !playlistsLoading ? (
        <GlassCard padding="p-8" testId="nexus-live-empty">
          <div className="flex flex-col items-center gap-3 text-center max-w-lg mx-auto">
            <Tv className="w-10 h-10 text-[var(--text-muted)]" />
            <h2 className="text-sm font-bold text-[var(--text-primary)]">{t.emptyNoPlaylists}</h2>
            <p className="text-xs text-[var(--text-muted)]">{t.emptyNoPlaylistsHint}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <GlassButton size="sm" variant="tinted" onClick={() => openImport('xtream')} testId="live-empty-add">
                <Plus className="w-3.5 h-3.5" /> {t.addPlaylist}
              </GlassButton>
              <GlassButton
                size="sm"
                variant="ghost"
                disabled={importBusy}
                onClick={() => void importPublicTest()}
                testId="live-import-iptvorg"
              >
                {importBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                {t.tryPublicTest}
              </GlassButton>
            </div>
            <p className="text-[10.5px] text-[var(--text-muted)] flex items-start gap-1.5 text-left">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--status-warning-text)]" />
              {t.tryPublicTestNote}
            </p>
          </div>
        </GlassCard>
      ) : channels.length === 0 && !channelsLoading ? (
        <GlassCard padding="p-8" testId="nexus-live-empty-filters">
          <p className="text-xs text-[var(--text-muted)] text-center">{t.emptyFilters}</p>
        </GlassCard>
      ) : (
        <GlassCard padding="p-3" testId="nexus-live-catalog">
          <div className="flex items-center justify-between px-1 pb-2">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              {channels.length} / {total} {t.ofChannels}
            </span>
            {channelsLoading && <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" />}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {channels.map((c) => {
              const row = epgNow[c.id];
              const checking = checkingIds.has(c.id);
              return (
                <div
                  key={c.id}
                  data-testid={`live-channel-${c.id}`}
                  className="liquid-glass-subtle rounded-xl p-2.5 flex flex-col gap-2 group"
                >
                  <button
                    type="button"
                    onClick={() => handlePlay(c)}
                    className="relative h-24 rounded-lg bg-black/30 overflow-hidden flex items-center justify-center"
                    title={`${t.play}: ${c.name}`}
                  >
                    <LiveLogo url={c.logo_url} name={c.name} />
                    <span className="absolute inset-0 hidden group-hover:flex items-center justify-center bg-black/45">
                      <Play className="w-7 h-7 text-white" />
                    </span>
                    <span
                      className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-semibold ${STATE_STYLE[c.state]}`}
                      title={c.state_detail ?? t.states[c.state]}
                    >
                      {t.states[c.state]}
                    </span>
                  </button>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {c.name}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {c.group ?? '—'} · {c.playlist_name}
                    </div>
                    <div className="flex items-center gap-1.5 mt-1 text-[10px] text-[var(--text-secondary)]">
                      <span
                        title={c.country ? c.country : t.countryUnspecified}
                        className="inline-flex items-center gap-1"
                      >
                        {countryFlag(c.country) ?? <Globe className="w-3 h-3 opacity-60" />}
                      </span>
                      {c.language && <span>· {c.language}</span>}
                      {c.favorite && <Star className="w-3 h-3 text-[var(--status-warning-text)]" />}
                      {row?.now?.title && (
                        <span className="truncate ml-auto max-w-[55%]" title={row.now.title}>
                          {t.player.now}: {row.now.title}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <GlassButton size="sm" variant="tinted" onClick={() => handlePlay(c)} testId="live-play-btn">
                      <Play className="w-3 h-3" /> {t.play}
                    </GlassButton>
                    <button
                      type="button"
                      data-testid={`live-fav-${c.id}`}
                      onClick={() => void toggleFavorite(c)}
                      className={`p-1.5 rounded-md hover:bg-[var(--mat-interactive-hover-bg)] ${
                        c.favorite
                          ? 'text-[var(--status-warning-text)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                      title={t.favorites}
                    >
                      <Heart className={`w-3.5 h-3.5 ${c.favorite ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      type="button"
                      data-testid={`live-check-${c.id}`}
                      disabled={checking}
                      onClick={() => void checkChannel(c)}
                      className={`p-1.5 rounded-md hover:bg-[var(--mat-interactive-hover-bg)] text-[var(--text-muted)] ${
                        checking ? 'opacity-60' : ''
                      }`}
                      title={t.checkVisible}
                    >
                      {checking ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div ref={sentinelRef} className="h-1" />
          {channels.length < total && (
            <div className="flex justify-center pt-3">
              <GlassButton
                size="sm"
                variant="ghost"
                disabled={channelsLoading}
                onClick={() => void loadChannelsPage(offset, false)}
                testId="live-load-more"
              >
                <ChevronDown className="w-3.5 h-3.5" /> {t.loadMore}
              </GlassButton>
            </div>
          )}
        </GlassCard>
      )}

      {/* Import modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <GlassCard padding="p-5" testId="nexus-live-import-modal" className="w-full max-w-lg">
            <div className="flex items-center justify-between pb-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">{t.addPlaylist}</h2>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--mat-interactive-hover-bg)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <SegmentedGlassBar
              ariaLabel={t.addPlaylist}
              value={importTab}
              onChange={(v) => setImportTab(v)}
              options={[
                { id: 'xtream', label: t.import.xtream, testId: 'live-import-tab-xtream' },
                { id: 'm3uUrl', label: t.import.m3uUrl, testId: 'live-import-tab-url' },
                { id: 'm3uFile', label: t.import.m3uFile, testId: 'live-import-tab-file' },
              ]}
            />
            <div className="pt-3 space-y-2.5">
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {t.import.name}
                <input
                  data-testid="live-import-name"
                  value={impName}
                  onChange={(e) => setImpName(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                />
              </label>
              {importTab === 'xtream' && (
                <>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t.import.host}
                    <input
                      data-testid="live-import-host"
                      value={impHost}
                      onChange={(e) => setImpHost(e.target.value)}
                      placeholder="http://portal.example:8080"
                      className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                    />
                  </label>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t.import.username}
                    <input
                      data-testid="live-import-username"
                      value={impUser}
                      onChange={(e) => setImpUser(e.target.value)}
                      autoComplete="off"
                      className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                    />
                  </label>
                  <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                    {t.import.password}
                    <span className="relative mt-1 block">
                      <input
                        data-testid="live-import-password"
                        type={impShowPass ? 'text' : 'password'}
                        value={impPass}
                        onChange={(e) => setImpPass(e.target.value)}
                        autoComplete="new-password"
                        className="w-full px-3 py-2 pr-9 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                      />
                      <button
                        type="button"
                        data-testid="live-import-reveal"
                        onClick={() => setImpShowPass((v) => !v)}
                        title={impShowPass ? t.import.hide : t.import.reveal}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        {impShowPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </span>
                  </label>
                </>
              )}
              {importTab === 'm3uUrl' && (
                <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t.import.urlLabel}
                  <input
                    data-testid="live-import-url"
                    value={impUrl}
                    onChange={(e) => setImpUrl(e.target.value)}
                    placeholder="https://example.com/playlist.m3u8"
                    className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                  />
                </label>
              )}
              {importTab === 'm3uFile' && (
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t.import.fileLabel}
                  <button
                    type="button"
                    data-testid="live-import-filepick"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-1 w-full px-3 py-2 rounded-lg text-xs text-left bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] hover:bg-[var(--accent-pill-bg)] transition-colors truncate"
                  >
                    {impFilePath || '…'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".m3u,.m3u8,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void pickM3uFile(f);
                    }}
                  />
                </div>
              )}
              {(importTab === 'xtream' || importTab === 'm3uUrl') && (
                <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                  {t.import.epgUrl}
                  <input
                    value={impEpgUrl}
                    onChange={(e) => setImpEpgUrl(e.target.value)}
                    placeholder="https://example.com/epg.xml"
                    className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                  />
                </label>
              )}
              <p className="text-[10px] text-[var(--text-muted)]">{t.import.note}</p>
              {importTab === 'm3uFile' && !impFilePath && (
                <p className="text-[10px] text-[var(--status-warning-text)]">
                  {t.import.fileLabel} → {t.import.importBtn}
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <GlassButton size="sm" variant="ghost" onClick={() => setImportOpen(false)}>
                  <X className="w-3.5 h-3.5" />
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="tinted"
                  disabled={
                    importBusy ||
                    !impName.trim() ||
                    (importTab === 'xtream' && (!impHost.trim() || !impUser.trim() || !impPass.trim())) ||
                    (importTab === 'm3uUrl' && !impUrl.trim()) ||
                    (importTab === 'm3uFile' && !impFilePath)
                  }
                  onClick={() => void runImport()}
                  testId="live-import-submit"
                >
                  {importBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  {importBusy ? t.import.importing : t.import.importBtn}
                </GlassButton>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Manage modal */}
      {managePlaylist && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <GlassCard padding="p-5" testId="nexus-live-manage-modal" className="w-full max-w-md">
            <div className="flex items-center justify-between pb-3">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">{t.manage.title}</h2>
              <button
                type="button"
                onClick={() => setManageId(null)}
                className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--mat-interactive-hover-bg)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {t.manage.rename}
                <input
                  value={mgName}
                  onChange={(e) => setMgName(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                />
              </label>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {t.manage.refreshEvery}
                <select
                  value={mgInterval}
                  onChange={(e) => setMgInterval(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none"
                >
                  <option value={0}>{t.manage.off}</option>
                  <option value={15}>15 {t.manage.minutes}</option>
                  <option value={30}>30 {t.manage.minutes}</option>
                  <option value={60}>60 {t.manage.minutes}</option>
                  <option value={120}>120 {t.manage.minutes}</option>
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                {t.manage.epg}
                <input
                  value={mgEpg}
                  onChange={(e) => setMgEpg(e.target.value)}
                  placeholder="https://…/epg.xml"
                  className="mt-1 w-full px-3 py-2 rounded-lg text-xs bg-[var(--mat-interactive-hover-bg)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--nexus-accent)]"
                />
              </label>
              <GlassButton
                size="sm"
                variant="ghost"
                disabled={epgBusy || !mgEpg.trim()}
                onClick={() => void importEpgForSelected(mgEpg.trim())}
                testId="live-manage-epg-import"
              >
                {epgBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Clock className="w-3.5 h-3.5" />
                )}
                {t.epg.import}
              </GlassButton>
              <div className="flex items-center gap-2">
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void refreshPlaylist(managePlaylist.id)}
                  testId="live-manage-refresh"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void togglePlaylistEnabled(managePlaylist)}
                  testId="live-manage-toggle"
                >
                  {managePlaylist.enabled ? <EyeOff className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {managePlaylist.enabled ? 'Disable' : 'Enable'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setRemoveConfirm(true)}
                  testId="live-manage-remove"
                >
                  <Trash2 className="w-3.5 h-3.5" /> {t.manage.remove}
                </GlassButton>
              </div>
              {!managePlaylist.enabled && (
                <p className="text-[10px] text-[var(--status-warning-text)]">{t.manage.disable}</p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <GlassButton size="sm" variant="ghost" onClick={() => setManageId(null)}>
                  <X className="w-3.5 h-3.5" />
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="tinted"
                  disabled={mgBusy || !mgName.trim()}
                  onClick={() => void saveManage()}
                  testId="live-manage-save"
                >
                  {mgBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {t.manage.save}
                </GlassButton>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      <ConfirmDialog
        open={removeConfirm}
        title={t.manage.remove}
        message={t.manage.removeWarn}
        danger
        confirmLabel={t.manage.remove}
        onConfirm={() => {
          setRemoveConfirm(false);
          void doRemove();
        }}
        onCancel={() => setRemoveConfirm(false)}
      />

      {/* hidden import report sink keeps last report accessible for debugging */}
      <span className="hidden" data-testid="nexus-live-report-dump">
        {importReport ? JSON.stringify(importReport.reasons?.slice(0, 3) ?? []) : ''}
      </span>
    </div>
  );
};

export default NexusLive;
