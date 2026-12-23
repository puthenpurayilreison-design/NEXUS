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
import { Busy } from '../components/sea';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Showcase } from '../components/Showcase';
import { ChannelsScene, GuideScene, TvScene } from '../components/showcaseTools';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity, CalendarClock, CircleAlert, Clock, Eye, FolderMinus, Globe, Heart, Languages, Maximize2, Pause, PictureInPicture2, Play, Plus, RefreshCw, Search, Settings2, Trash2, Tv, Volume2, VolumeX, X,
} from 'lucide-react';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { PageHead } from '../components/PageHead';
import { Pick, Row, SwitchRow } from '../components/Rows';
import { nexusRpc } from '../api/client';
import { stageWorkspaceFile } from '../api/client';
import type { ModuleId } from '../types/nexus';
import { LANG } from '../utils/lang';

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
    subtitle: 'Your own TV playlists',
    addPlaylist: 'Add playlist',
    allPlaylists: 'All playlists',
    viewAll: 'All',
    viewFavorites: 'Favorites',
    viewRecent: 'Recent',
    search: 'Search a channel',
    category: 'Category',
    country: 'Country',
    language: 'Language',
    sortNameAsc: 'Name A→Z',
    sortNameDesc: 'Name Z→A',
    sortGroup: 'Category',
    sortRecent: 'Recently played',
    manageGroups: 'Hide categories',
    checkVisible: 'Check if they work',
    healthReport: 'Health report',
    readingPlaylists: 'Reading your playlists',
    emptyNoPlaylists: 'Watch your own TV playlists',
    emptyNoPlaylistsHint:
      'Add a list from a file, a link or your provider (Xtream Codes).',
    tryPublicTest: 'Try a public list',
    tryPublicTestNote:
      'The public list comes from the iptv-org community. NEXUS contains no channels.',
    emptyFilters: 'No channel matches.',
    play: 'Play',
    favorites: 'Favorites',
    recent: 'Recent',
    countryUnspecified: 'Country not specified',
    states: {
      untested: 'Not checked',
      reachable: 'Works',
      unavailable: 'Unavailable',
      temporary_error: 'Not answering now',
      unsupported: 'Unsupported',
    } as Record<ChannelState, string>,
    import: {
      xtream: 'Provider',
      m3uUrl: 'Link',
      m3uFile: 'File',
      name: 'Name',
      host: 'Address of the provider',
      username: 'Username',
      password: 'Password',
      reveal: 'Show password',
      hide: 'Hide password',
      urlLabel: 'Link of the list (.m3u, .m3u8)',
      fileLabel: 'Choose the file',
      epgUrl: 'Link of the TV guide, if you have one',
      importing: 'Importing…',
      importBtn: 'Add',
      note:
        'The password is kept in the password store of the system.',
    },
    manage: {
      title: 'Playlist',
      rename: 'Name',
      refreshEvery: 'Read it again',
      off: 'Only when I ask',
      minutes: 'min',
      epg: 'TV guide',
      remove: 'Remove playlist',
      removeWarn: 'Its channels, favorites, guide and saved password go away. This cannot be undone.',
      disable: 'Disabled — excluded from catalog and refresh',
      save: 'Save',
    },
    player: {
      now: 'Now',
      next: 'Next',
      noEpg: 'No programme known',
      buffering: 'Loading',
      connecting: 'Connecting',
      failed: 'This channel does not play',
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
    epg: { import: 'Import EPG (XMLTV)', imported: 'programmes added' },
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
    subtitle: 'Le tue playlist TV',
    addPlaylist: 'Aggiungi playlist',
    allPlaylists: 'Tutte le playlist',
    viewAll: 'Tutti',
    viewFavorites: 'Preferiti',
    viewRecent: 'Recenti',
    search: 'Cerca un canale',
    category: 'Categoria',
    country: 'Paese',
    language: 'Lingua',
    sortNameAsc: 'Nome A→Z',
    sortNameDesc: 'Nome Z→A',
    sortGroup: 'Categoria',
    sortRecent: 'Riproduzione recente',
    manageGroups: 'Nascondi categorie',
    checkVisible: 'Controlla se funzionano',
    healthReport: 'Report disponibilità',
    readingPlaylists: 'Leggo le tue playlist',
    emptyNoPlaylists: 'Guarda le tue playlist TV',
    emptyNoPlaylistsHint:
      'Aggiungi una lista da un file, da un link o dal tuo fornitore (Xtream Codes).',
    tryPublicTest: 'Prova una lista pubblica',
    tryPublicTestNote:
      'La lista pubblica è della comunità iptv-org. NEXUS non contiene canali.',
    emptyFilters: 'Nessun canale trovato.',
    play: 'Riproduci',
    favorites: 'Preferiti',
    recent: 'Recenti',
    countryUnspecified: 'Paese non specificato',
    states: {
      untested: 'Non controllato',
      reachable: 'Funziona',
      unavailable: 'Non disponibile',
      temporary_error: 'Ora non risponde',
      unsupported: 'Non supportato',
    } as Record<ChannelState, string>,
    import: {
      xtream: 'Fornitore',
      m3uUrl: 'Link',
      m3uFile: 'File',
      name: 'Nome',
      host: 'Indirizzo del fornitore',
      username: 'Nome utente',
      password: 'Password',
      reveal: 'Mostra password',
      hide: 'Nascondi password',
      urlLabel: 'Link della lista (.m3u, .m3u8)',
      fileLabel: 'Scegli il file',
      epgUrl: 'Link della guida TV, se ce l’hai',
      importing: 'Importazione…',
      importBtn: 'Aggiungi',
      note:
        'La password resta nell’archivio password del sistema.',
    },
    manage: {
      title: 'Playlist',
      rename: 'Nome',
      refreshEvery: 'Rileggila',
      off: 'Solo quando chiedo',
      minutes: 'min',
      epg: 'Guida TV',
      remove: 'Rimuovi playlist',
      removeWarn: 'Spariscono canali, preferiti, guida e password salvata. Non si può annullare.',
      disable: 'Disabilitata — esclusa da catalogo e aggiornamenti',
      save: 'Salva',
    },
    player: {
      now: 'Adesso',
      next: 'Dopo',
      noEpg: 'Programma non disponibile',
      buffering: 'Caricamento',
      connecting: 'Connessione',
      failed: 'Questo canale non parte',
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
    epg: { import: 'Importa EPG (XMLTV)', imported: 'programmi aggiunti' },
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
  useEffect(() => setState(url ? 'loading' : 'error'), [url]);
  return (
    <span className="lv-logo" data-state={state}>
      <b data-testid="live-logo-fallback" aria-hidden="true" data-letters={initialsFor(name)} />
      {url && state !== 'error' && <img src={liveLogoProxy(url)} alt="" loading="lazy" decoding="async" data-testid="live-logo-img" onLoad={() => setState('ok')} onError={() => setState('error')} />}
    </span>
  );
}

function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words.map((w) => (w[0] ?? '').toUpperCase()).join('') || 'TV';
}

/** Short localized clock time for EPG rows. */
function fmtTime(iso: string | undefined, lang: Lang): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString(lang === 'it' ? 'it-IT' : LANG, {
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
  const [paused, setPaused] = useState(false);
  const [awake, setAwake] = useState(true);
  const awakeTimer = useRef<number | null>(null);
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setPlaylistsLoading(false);
    }
  }, [rpc, notify]);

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
        notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
      } finally {
        setChannelsLoading(false);
      }
    },
    [rpc, selectedPlaylist, view, search, group, country, language, sort, notify]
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

  // What is on now, for the channels on the page
  const loadEpgNow = useCallback(async () => {
    const ids = channels.map((c) => c.id);
    if (ids.length === 0) {
      setEpgNow({});
      return;
    }
    try {
      const byList = new Map<string, string[]>();
      for (const c of channels.slice(0, PAGE_SIZE)) byList.set(c.playlist_id, [...(byList.get(c.playlist_id) ?? []), c.id]);
      const map: Record<string, EpgNowRow> = {};
      await Promise.all(
        [...byList].map(async ([playlist_id, channel_ids]) => {
          const res = await rpc<{ entries: EpgNowRow[] }>('live_epg_now', { playlist_id, channel_ids });
          for (const row of res.entries ?? []) map[row.channel_id] = row;
        })
      );
      setEpgNow(map);
    } catch {
      /* EPG optional — silence */
    }
  }, [rpc, channels]);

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
        setPlayerError(e instanceof Error ? e.message : String(e));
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
    } catch (e) {
      setChannels((prev) =>
        prev.map((c) => (c.id === channel.id ? { ...c, favorite: !next } : c))
      );
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify('iptv-org', 'success');
      setImportOpen(false);
      setSelectedPlaylist(res.playlist?.id ?? 'all');
      await loadPlaylists();
      await loadFacets();
      await loadGroups();
    } catch (e) {
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
          } catch (e) {
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const importEpg = async (pid: string, url?: string, file?: File) => {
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
      notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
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

  const still = isMotionDisabled();
  const it = lang === 'it';
  const stage = playing !== null;
  const current = playing ? channels.find((c) => c.id === playing.id) ?? playing : null;
  const programme = playing ? epgNow[playing.id] : undefined;
  const filtered = Boolean(group || country || language);

  const wake = useCallback(() => {
    setAwake(true);
    if (awakeTimer.current) window.clearTimeout(awakeTimer.current);
    awakeTimer.current = window.setTimeout(() => setAwake(false), 2600);
  }, []);
  useEffect(() => () => { if (awakeTimer.current) window.clearTimeout(awakeTimer.current); }, []);
  useEffect(() => { if (videoRef.current) videoRef.current.volume = volume; }, [volume]);
  const stop = () => {
    playGenRef.current += 1;
    teardownPlayer();
    setPlaying(null);
    setPlayerStatus('idle');
    if (document.fullscreenElement) void document.exitFullscreen();
  };
  const toggle = () => {
    const v = videoRef.current;
    if (!v || playerStatus === 'connecting' || playerStatus === 'error') return;
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
    wake();
  };
  const askGuideFile = (pid: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xml,.xmltv,.gz';
    input.onchange = () => { const f = input.files?.[0]; if (f) void importEpg(pid, undefined, f); };
    input.click();
  };
  const listed = playlists.find((p) => p.id === selectedPlaylist);
  const totals = Object.values(healthReport ?? {}).reduce<{ ok: number; bad: number }>((a, s) => ({ ok: a.ok + (s.reachable ?? 0), bad: a.bad + (s.unavailable ?? 0) + (s.temporary_error ?? 0) + (s.unsupported ?? 0) }), { ok: 0, bad: 0 });

  return (
    <div className="fw" data-testid="nexus-live-root">
      <div>
      <PageHead id="live" note={t.subtitle}>
        <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="nx-icon-btn" data-testid="live-lang-toggle" title={it ? 'English' : 'Italiano'} aria-label={it ? 'English' : 'Italiano'} onClick={() => setLang((l) => (l === 'en' ? 'it' : 'en'))}><Languages size={18} /></button>
        {playlists.length > 0 && <GlassButton variant="primary" onClick={() => openImport('m3uUrl')} testId="live-add-playlist"><Plus className="w-4 h-4" /> {t.addPlaylist}</GlassButton>}
        </div>
      </PageHead>

      {/* The video element is always here, the stage only opens with a channel. */}
      <div className="lv-open" data-open={stage} data-testid="nexus-live-player">
        <div>
          <div
            ref={containerRef}
            className="lv-stage"
            data-awake={awake || paused || playerStatus !== 'playing'}
            tabIndex={stage ? 0 : -1}
            role="group"
            aria-label={playing?.name}
            onPointerMove={wake}
            onPointerLeave={() => setAwake(false)}
            onDoubleClick={goFullscreen}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
              if (e.key === 'f') goFullscreen();
              if (e.key === 'm') toggleMute();
            }}
          >
            <video ref={videoRef} playsInline data-testid="live-video" onClick={toggle} onPlaying={() => { setPaused(false); setPlayerStatus('playing'); wake(); }} onWaiting={() => setPlayerStatus('buffering')} onPause={() => setPaused(true)} onPlay={() => setPaused(false)} />
            <AnimatePresence>
              {(playerStatus === 'connecting' || playerStatus === 'buffering') && (
                <motion.div key="wait" className="lv-mid" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: still ? 0 : 0.2 } }} exit={{ opacity: 0 }}>
                  <Busy size={34} /><span>{playerStatus === 'connecting' ? t.player.connecting : t.player.buffering}</span>
                </motion.div>
              )}
              {playerStatus === 'error' && (
                <motion.div key="bad" className="lv-mid" data-testid={`live-error-kind-${playerFailureKind}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <CircleAlert size={34} />
                  <strong>{t.player.failed}</strong>
                  <span>{playerError}</span>
                  <GlassButton variant="primary" onClick={handleRetry} testId="live-player-retry">{t.player.retry}</GlassButton>
                  <small data-testid="live-diag">{diagBusy ? <Busy size={14} /> : diag && diag.summary.includes(' ') ? diag.summary : null}</small>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="lv-top">
              <div><strong>{playing?.name}</strong><small>{programme?.now?.title ? `${programme.now.title}, ${fmtTime(programme.now.start, lang)}` : t.player.noEpg}{programme?.next?.title ? `. ${t.player.next}: ${programme.next.title}` : ''}</small></div>
              <button type="button" aria-label={it ? 'Chiudi' : 'Close'} title={it ? 'Chiudi' : 'Close'} data-testid="live-player-close" onClick={stop}><X size={19} /></button>
            </div>
            <div className="lv-bar">
              <button type="button" data-testid="live-player-pause" aria-label={paused ? t.play : it ? 'Pausa' : 'Pause'} onClick={toggle}>{paused ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}</button>
              <button type="button" aria-label={t.player.mute} aria-pressed={muted} title={t.player.mute} onClick={toggleMute}>{muted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}</button>
              <input type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} style={{ '--at': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties} aria-label="Volume" onChange={(e) => changeVolume(Number(e.target.value))} />
              <i />
              {current && <button type="button" aria-label={t.favorites} aria-pressed={current.favorite} title={t.favorites} onClick={() => void toggleFavorite(current)}><Heart size={18} fill={current.favorite ? 'currentColor' : 'none'} /></button>}
              {pipSupported && <button type="button" aria-label={t.player.pip} title={t.player.pip} onClick={() => void goPip()}><PictureInPicture2 size={18} /></button>}
              <button type="button" aria-label={t.player.fullscreen} title={t.player.fullscreen} onClick={goFullscreen}><Maximize2 size={18} /></button>
            </div>
          </div>
        </div>
      </div>

      </div>

      {playlistsLoading ? (
        <section className="nx-card tm-start" aria-busy="true"><Busy size={26} /><p>{t.readingPlaylists}</p></section>
      ) : playlists.length === 0 ? (
        <section className="nx-card tm-start" data-testid="nexus-live-empty">
          <i className="tm-art"><Tv size={38} /></i>
          <h3>{t.emptyNoPlaylists}</h3>
          <p>{t.emptyNoPlaylistsHint}</p>
          <div>
            <GlassButton variant="primary" size="lg" onClick={() => openImport('m3uUrl')} testId="live-empty-add">{t.addPlaylist}</GlassButton>
            <GlassButton size="lg" loading={importBusy} onClick={() => void importPublicTest()} testId="live-import-iptvorg">{t.tryPublicTest}</GlassButton>
          </div>
          <small className="lv-small">{t.tryPublicTestNote}</small>
          <div className="tm-show">
            <Showcase
              label="What NEXUS LIVE does"
              testId="live-showcase"
              items={[
                { id: 'tv', title: 'Your TV in a window', text: 'Plays M3U and HLS streams right in NEXUS.', scene: <TvScene />, run: () => openImport('m3uUrl') },
                { id: 'channels', title: 'Every channel in order', text: 'Search, favourites, categories, recently played.', scene: <ChannelsScene />, run: () => openImport('m3uUrl') },
                { id: 'guide', title: 'What is on now', text: 'The programme guide from your provider.', scene: <GuideScene />, run: () => openImport('m3uUrl') },
              ]}
            />
          </div>
        </section>
      ) : (
        <>
          <div className="lv-lists" data-testid="nexus-live-playlists" role="radiogroup" aria-label={t.allPlaylists}>
            {playlists.length > 1 && <button type="button" role="radio" aria-checked={selectedPlaylist === 'all'} data-testid="live-playlist-all" onClick={() => setSelectedPlaylist('all')}>{t.allPlaylists}</button>}
            {playlists.map((p) => (
              <span key={p.id} data-off={!p.enabled || undefined}>
                <button type="button" role="radio" aria-checked={selectedPlaylist === p.id || playlists.length === 1} data-testid={`live-playlist-${p.id}`} title={p.enabled ? undefined : t.manage.disable} onClick={() => setSelectedPlaylist(p.id)}><span>{p.name}</span><em>{p.channel_count.toLocaleString(lang)}</em></button>
                <button type="button" className="nx-icon-btn" data-testid={`live-manage-${p.id}`} aria-label={`${t.manage.title}: ${p.name}`} title={t.manage.title} onClick={() => openManage(p)}><Settings2 size={15} /></button>
              </span>
            ))}
          </div>

          <div className="lv-tools" data-testid="nexus-live-filters">
            <SegmentedGlassBar<'all' | 'favorites' | 'recent'> ariaLabel={t.viewAll} size="sm" value={view} onChange={setView} options={[{ id: 'all', label: t.viewAll, testId: 'live-view-all' }, { id: 'favorites', label: t.viewFavorites, testId: 'live-view-favorites' }, { id: 'recent', label: t.viewRecent, testId: 'live-view-recent' }]} />
            <label className="nx-field"><Search size={16} /><input data-testid="live-search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder={t.search} aria-label={t.search} /></label>
            {visibleGroups.length > 1 && (
              <Pick testId="live-filter-group" aria-label={t.category} value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">{t.category}</option>
                {visibleGroups.filter((g) => !g.hidden).map((g) => <option key={`${g.playlist_id}-${g.group}`} value={g.group}>{g.group} ({g.count})</option>)}
              </Pick>
            )}
            {countries.length > 1 && (
              <Pick aria-label={t.country} value={country} onChange={(e) => setCountry(e.target.value)}>
                <option value="">{t.country}</option>
                {countries.map((c) => <option key={c.value} value={c.value}>{countryFlag(c.value) ?? ''} {c.value} ({c.count})</option>)}
              </Pick>
            )}
            {languages.length > 1 && (
              <Pick aria-label={t.language} value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">{t.language}</option>
                {languages.map((l) => <option key={l.value} value={l.value}>{l.value} ({l.count})</option>)}
              </Pick>
            )}
            {filtered && <button type="button" className="rw-btn" onClick={() => { setGroup(''); setCountry(''); setLanguage(''); }}>{it ? 'Togli i filtri' : 'Clear'}</button>}
            <ActionMenu
              label={it ? 'Altro' : 'More'}
              testId="live-more"
              actions={[
                { id: 'az', label: sort === 'name_asc' ? t.sortNameDesc : t.sortNameAsc, icon: Clock, run: () => setSort(sort === 'name_asc' ? 'name_desc' : 'name_asc') },
                { id: 'bygroup', label: it ? 'Ordina per categoria' : 'Sort by category', icon: Clock, run: () => setSort('group_asc') },
                { id: 'check', label: healthBusy ? t.health.checking : t.checkVisible, icon: Activity, apart: true, run: () => { if (!healthBusy) void checkVisibleChannels(); } },
                { id: 'groups', label: t.manageGroups, icon: FolderMinus, run: () => setGroupsPanelOpen(true) },
                ...(listed ?? playlists[0] ? [{ id: 'guide', label: it ? 'Aggiungi la guida TV da un file' : 'Add the TV guide from a file', icon: CalendarClock, run: () => askGuideFile((listed ?? playlists[0]).id) }] : []),
              ]}
            />
          </div>
          {(healthBusy || healthReport) && (
            <p className="lv-health">{healthBusy ? <><Busy size={14} /> {t.health.checking}</> : it ? `${totals.ok} funzionano, ${totals.bad} no` : `${totals.ok} work, ${totals.bad} do not`}</p>
          )}

          {channels.length === 0 && !channelsLoading ? (
            <p className="vt-none" data-testid="nexus-live-empty-filters">{view === 'favorites' && !search && !filtered ? (it ? 'Tocca il cuore su un canale per tenerlo qui.' : 'Press the heart on a channel to keep it here.') : t.emptyFilters}</p>
          ) : (
            <section className="lv-grid" data-testid="nexus-live-catalog" aria-busy={channelsLoading}>
              {channels.map((c) => {
                const now = epgNow[c.id]?.now;
                const checking = checkingIds.has(c.id);
                return (
                  <article key={c.id} data-testid={`live-channel-${c.id}`} data-on={playing?.id === c.id || undefined}>
                    <button type="button" className="lv-tile" data-testid="live-play-btn" aria-label={`${t.play}: ${c.name}`} onClick={() => { handlePlay(c); containerRef.current?.closest('main')?.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' }); }}>
                      <LiveLogo url={c.logo_url} name={c.name} />
                      <span className="lv-play"><Play size={20} fill="currentColor" /></span>
                      {playing?.id === c.id && playerStatus === 'playing' && !paused && <span className="lv-eq"><i /><i /><i /></span>}
                    </button>
                    <div>
                      <strong title={c.name}>{c.state !== 'untested' && <i className="tm-dot" data-state={c.state === 'reachable' ? 'good' : c.state === 'temporary_error' ? 'wait' : 'bad'} title={c.state_detail ?? t.states[c.state]} />}{c.name}</strong>
                      <small title={now?.title}>{now?.title ?? [countryFlag(c.country), c.group].filter(Boolean).join(' ')}</small>
                    </div>
                    <button type="button" className="nx-icon-btn lv-heart" data-testid={`live-fav-${c.id}`} aria-pressed={c.favorite} aria-label={t.favorites} title={t.favorites} onClick={() => void toggleFavorite(c)}><Heart size={16} fill={c.favorite ? 'currentColor' : 'none'} /></button>
                    <button type="button" className="nx-icon-btn lv-check" data-testid={`live-check-${c.id}`} disabled={checking} aria-label={t.checkVisible} title={t.checkVisible} onClick={() => void checkChannel(c)}>{checking ? <Busy size={15} /> : <Activity size={15} />}</button>
                  </article>
                );
              })}
            </section>
          )}
          <div ref={sentinelRef} className="h-1" />
          {channelsLoading && <p className="vt-none"><Busy size={22} className="mx-auto" /></p>}
          {channels.length > 0 && <p className="lv-health">{channels.length.toLocaleString(lang)} / {total.toLocaleString(lang)} {t.ofChannels}</p>}
        </>
      )}

      <GlassModal open={importOpen} onClose={() => !importBusy && setImportOpen(false)} title={t.addPlaylist} maxWidth="max-w-md" testId="nexus-live-import-modal">
        <form className="tm-sheet dl-form" onSubmit={(e) => { e.preventDefault(); void runImport(); }}>
          <SegmentedGlassBar<'xtream' | 'm3uUrl' | 'm3uFile'> ariaLabel={t.addPlaylist} value={importTab} onChange={setImportTab} options={[{ id: 'm3uUrl', label: t.import.m3uUrl, testId: 'live-import-tab-url' }, { id: 'm3uFile', label: t.import.m3uFile, testId: 'live-import-tab-file' }, { id: 'xtream', label: t.import.xtream, testId: 'live-import-tab-xtream' }]} />
          {importTab === 'm3uFile' && (
            <div>
              <button type="button" className="vt-file w-full" data-testid="live-import-filepick" data-has={Boolean(impFilePath)} onClick={() => fileInputRef.current?.click()}><Tv size={20} /><span>{impFilePath ? impName || t.import.fileLabel : t.import.fileLabel}</span></button>
              <input ref={fileInputRef} type="file" accept=".m3u,.m3u8,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickM3uFile(f); }} />
            </div>
          )}
          {importTab === 'm3uUrl' && <label><span>{t.import.urlLabel}</span><input data-testid="live-import-url" spellCheck={false} value={impUrl} onChange={(e) => setImpUrl(e.target.value)} placeholder="https://" /></label>}
          <label><span>{t.import.name}</span><input data-testid="live-import-name" value={impName} onChange={(e) => setImpName(e.target.value)} /></label>
          {importTab === 'xtream' && (
            <>
              <label><span>{t.import.host}</span><input data-testid="live-import-host" spellCheck={false} value={impHost} onChange={(e) => setImpHost(e.target.value)} placeholder="http://portal.example:8080" /></label>
              <div className="dl-form-two">
                <label><span>{t.import.username}</span><input data-testid="live-import-username" autoComplete="off" spellCheck={false} value={impUser} onChange={(e) => setImpUser(e.target.value)} /></label>
                <label>
                  <span>{t.import.password}</span>
                  <div className="vt-pass">
                    <input data-testid="live-import-password" type={impShowPass ? 'text' : 'password'} autoComplete="new-password" value={impPass} onChange={(e) => setImpPass(e.target.value)} />
                    <button type="button" className="nx-icon-btn" data-testid="live-import-reveal" aria-label={impShowPass ? t.import.hide : t.import.reveal} onClick={() => setImpShowPass((v) => !v)}><Eye size={16} /></button>
                  </div>
                </label>
              </div>
              <label><span>{t.import.epgUrl}</span><input spellCheck={false} value={impEpgUrl} onChange={(e) => setImpEpgUrl(e.target.value)} placeholder="https://" /></label>
              <small>{t.import.note}</small>
            </>
          )}
          <footer>
            <GlassButton variant="ghost" disabled={importBusy} onClick={() => setImportOpen(false)}>{it ? 'Annulla' : 'Cancel'}</GlassButton>
            <GlassButton type="submit" variant="primary" loading={importBusy} testId="live-import-submit" disabled={!impName.trim() || (importTab === 'xtream' && (!impHost.trim() || !impUser.trim() || !impPass.trim())) || (importTab === 'm3uUrl' && !impUrl.trim()) || (importTab === 'm3uFile' && !impFilePath)}>{importBusy ? t.import.importing : t.import.importBtn}</GlassButton>
          </footer>
        </form>
      </GlassModal>

      <GlassModal open={managePlaylist !== null} onClose={() => setManageId(null)} title={managePlaylist?.name ?? t.manage.title} maxWidth="max-w-md" testId="nexus-live-manage-modal">
        {managePlaylist && (
          <div className="tm-sheet">
            <div className="rw-box tm-inner">
              <Row title={t.manage.rename}><input className="rw-input" aria-label={t.manage.rename} value={mgName} onChange={(e) => setMgName(e.target.value)} /></Row>
              <SwitchRow title={it ? 'Mostra i suoi canali' : 'Show its channels'} on={managePlaylist.enabled} onChange={() => void togglePlaylistEnabled(managePlaylist)} testId="live-manage-toggle" />
              <Row title={t.manage.refreshEvery}>
                <Pick aria-label={t.manage.refreshEvery} value={mgInterval} onChange={(e) => setMgInterval(Number(e.target.value))}>
                  <option value={0}>{t.manage.off}</option>
                  {[15, 30, 60, 120].map((n) => <option key={n} value={n}>{it ? `ogni ${n} min` : `every ${n} min`}</option>)}
                </Pick>
              </Row>
              <Row title={t.manage.epg} stack>
                <div className="rw-path w-full">
                  <input aria-label={t.manage.epg} spellCheck={false} value={mgEpg} onChange={(e) => setMgEpg(e.target.value)} placeholder="https://" />
                  <button type="button" className="rw-btn" disabled={epgBusy || !mgEpg.trim()} data-testid="live-manage-epg-import" onClick={() => void importEpg(managePlaylist.id, mgEpg.trim())}>{epgBusy ? <Busy size={15} /> : null} {it ? 'Leggi' : 'Read'}</button>
                </div>
              </Row>
            </div>
            <div className="lv-manage">
              <button type="button" className="rw-btn" data-testid="live-manage-refresh" onClick={() => void refreshPlaylist(managePlaylist.id)}><RefreshCw size={15} /> {it ? 'Rileggi ora' : 'Read again now'}</button>
              <button type="button" className="rw-btn tm-red" data-testid="live-manage-remove" onClick={() => setRemoveConfirm(true)}><Trash2 size={15} /> {t.manage.remove}</button>
            </div>
            <footer>
              <GlassButton variant="ghost" onClick={() => setManageId(null)}>{it ? 'Annulla' : 'Cancel'}</GlassButton>
              <GlassButton variant="primary" loading={mgBusy} disabled={!mgName.trim()} onClick={() => void saveManage()} testId="live-manage-save">{t.manage.save}</GlassButton>
            </footer>
          </div>
        )}
      </GlassModal>

      <GlassModal unsaved={false} open={groupsPanelOpen} onClose={() => setGroupsPanelOpen(false)} title={t.groups.title} maxWidth="max-w-md">
        <div className="rw-box tm-inner tm-tidy">
          {visibleGroups.length === 0 && <p className="vt-none"><Globe size={22} className="mx-auto mb-2" />{t.emptyFilters}</p>}
          {visibleGroups.map((g) => <SwitchRow key={`${g.playlist_id}-${g.group}`} title={g.group} note={`${g.count} ${t.ofChannels}`} on={!g.hidden} onChange={() => void setGroupHidden(g)} />)}
        </div>
      </GlassModal>

      <ConfirmDialog open={removeConfirm} title={t.manage.remove} message={t.manage.removeWarn} danger confirmLabel={t.manage.remove} onConfirm={() => { setRemoveConfirm(false); void doRemove(); }} onCancel={() => setRemoveConfirm(false)} />
      <span className="hidden" data-testid="nexus-live-report-dump">{importReport ? JSON.stringify(importReport.reasons?.slice(0, 3) ?? []) : ''}</span>
    </div>
  );
};

export default NexusLive;
