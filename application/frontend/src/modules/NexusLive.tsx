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
import {
  Activity, CalendarClock, Clock, Columns2, Eye, FolderMinus, Globe, Heart, Languages, Play, Plus, RefreshCw, Search, Settings2, Trash2, Tv,
} from 'lucide-react';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { PageHead } from '../components/PageHead';
import { Pick, Row, SwitchRow } from '../components/Rows';
import { nexusRpc } from '../api/client';
import { stageWorkspaceFile } from '../api/client';
import type { ModuleId } from '../types/nexus';
import { Stage } from './live/Stage';
import { Recorded } from './live/Recorded';
import { runs, useRecordings } from './live/recordings';
import { beside, MOST, useWall, watch } from './live/wall';
import type { ChannelState, EpgNowRow, Lang, LiveChannel } from './live/types';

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

const liveLogoProxy = (raw: string) => `/api/live/logo?url=${encodeURIComponent(raw)}`;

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
  const [view, setView] = useState<'all' | 'favorites' | 'recent' | 'recorded'>('all');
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
  /** The last page of channels did not come: it is asked for again only when somebody wants it, not over and over. */
  const [stuck, setStuck] = useState(false);
  /** One more each time the lists themselves have changed: read again, removed, shown or hidden. */
  const [round, setRound] = useState(0);
  const again = useCallback(() => setRound((n) => n + 1), []);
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
  const wall = useWall();
  const [epgNow, setEpgNow] = useState<Record<string, EpgNowRow>>({});
  /** The channels whose programme has been asked for, each with its list. */
  const guideOf = useRef(new Map<string, string>());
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

  /** The answer that counts is the last one asked for: an older one that comes late is of filters nobody sees any more. */
  const turn = useRef(0);
  const loadChannelsPage = useCallback(
    async (nextOffset: number, replace: boolean) => {
      const mine = (turn.current += 1);
      setChannelsLoading(true);
      setStuck(false);
      try {
        const res = await rpc<{ total: number; channels: LiveChannel[] }>('live_channels', {
          playlist_id: selectedPlaylist === 'all' ? undefined : selectedPlaylist,
          view: view === 'recorded' ? 'all' : view,
          search: search || undefined,
          group: group || undefined,
          country: country || undefined,
          language: language || undefined,
          sort,
          offset: nextOffset,
          limit: PAGE_SIZE,
        });
        if (mine !== turn.current) return;
        setTotal(res.total ?? 0);
        setChannels((prev) => (replace ? res.channels : [...prev, ...res.channels]));
        setOffset(nextOffset + (res.channels?.length ?? 0));
      } catch (e) {
        if (mine !== turn.current) return;
        setStuck(true);
        notify(`${e instanceof Error ? e.message : String(e)}`, 'error');
      } finally {
        if (mine === turn.current) setChannelsLoading(false);
      }
    },
    [rpc, selectedPlaylist, view, search, group, country, language, sort, notify]
  );

  useEffect(() => {
    void loadPlaylists();
  }, [loadPlaylists]);

  // What can be chosen from: the categories, countries and languages of the list that is open.
  useEffect(() => {
    let gone = false;
    const of = { playlist_id: selectedPlaylist === 'all' ? undefined : selectedPlaylist };
    rpc<{ countries: Facet[]; languages: Facet[] }>('live_facets', of).then((r) => {
      if (gone) return;
      setCountries(r.countries ?? []);
      setLanguages(r.languages ?? []);
    }, () => undefined);
    rpc<{ groups: GroupRow[] }>('live_groups', of).then((r) => { if (!gone) setGroups(r.groups ?? []); }, () => undefined);
    return () => { gone = true; };
  }, [rpc, selectedPlaylist, round]);

  useEffect(() => {
    void loadChannelsPage(0, true);
  }, [loadChannelsPage, round]);

  /** What is on now on these channels. The guide is an extra: without an answer they are only without a title. */
  const askGuide = useCallback(async (of: [id: string, playlist: string][]) => {
    const lists = new Map<string, string[]>();
    for (const [id, playlist] of of) {
      guideOf.current.set(id, playlist);
      const ids = lists.get(playlist);
      if (ids) ids.push(id);
      else lists.set(playlist, [id]);
    }
    await Promise.all([...lists].map(async ([playlist_id, channel_ids]) => {
      const res = await rpc<{ entries: EpgNowRow[] }>('live_epg_now', { playlist_id, channel_ids }).catch(() => null);
      if (!res) return;
      setEpgNow((was) => {
        const next = { ...was };
        for (const id of channel_ids) delete next[id];
        for (const row of res.entries ?? []) next[row.channel_id] = row;
        return next;
      });
    }));
  }, [rpc]);
  // Each channel once, when it comes into the list.
  useEffect(() => {
    const fresh = channels.filter((c) => !guideOf.current.has(c.id));
    if (fresh.length) void askGuide(fresh.map((c) => [c.id, c.playlist_id]));
  }, [channels, askGuide]);
  // Programmes end: the ones that are over are asked for again.
  const guideNow = useRef(epgNow);
  guideNow.current = epgNow;
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const now = Date.now(), past = (t?: string | null) => Boolean(t) && Date.parse(t!) <= now;
      const over = Object.values(guideNow.current).filter((r) => past(r.now?.stop) || past(r.next?.start));
      if (over.length) void askGuide(over.map((r) => [r.channel_id, guideOf.current.get(r.channel_id)!]));
    }, 30_000);
    return () => window.clearInterval(id);
  }, [askGuide]);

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

  // Search debounce
  useEffect(() => {
    const id = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  // =========================================================================
  // Actions
  // =========================================================================

  /** Another list has other categories: what was chosen in the one before would leave it empty. Read anew also when it is the one already open. */
  const openList = (id: string) => {
    if (id !== selectedPlaylist) { setGroup(''); setCountry(''); setLanguage(''); }
    setSelectedPlaylist(id);
    again();
  };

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
      again();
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
      again();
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
      openList(res.playlist?.id ?? 'all');
      await loadPlaylists();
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
      openList(res.playlist?.id ?? 'all');
      await loadPlaylists();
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
      openList('all');
      notify(t.removed, 'success');
      await loadPlaylists();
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
      again();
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
      await askGuide(channels.filter((c) => c.playlist_id === pid).map((c) => [c.id, c.playlist_id]));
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
          !stuck &&
          channels.length < total
        ) {
          void loadChannelsPage(offset, false);
        }
      },
      { rootMargin: '600px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [channelsLoading, stuck, channels.length, total, offset, loadChannelsPage]);

  const still = isMotionDisabled();
  const it = lang === 'it';
  const filtered = Boolean(group || country || language);
  const films = useRecordings();
  /** What is on the wall, and whether it is really moving. */
  const onAir = new Map(wall.screens.map((s) => [s.channel.id, s.status === 'playing' && !s.paused]));
  const filmed = new Set(films.filter(runs).map((r) => r.channel_id));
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

      <Stage lang={lang} guide={epgNow} list={channels} notify={notify} onFavorite={(c) => void toggleFavorite(c)} />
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
            {playlists.length > 1 && <span><button type="button" role="radio" aria-checked={selectedPlaylist === 'all'} data-testid="live-playlist-all" onClick={() => openList('all')}>{t.allPlaylists}</button></span>}
            {playlists.map((p) => (
              <span key={p.id} data-off={!p.enabled || undefined}>
                <button type="button" role="radio" aria-checked={selectedPlaylist === p.id || playlists.length === 1} data-testid={`live-playlist-${p.id}`} title={p.enabled ? undefined : t.manage.disable} onClick={() => openList(p.id)}><span>{p.name}</span><em>{p.channel_count.toLocaleString(lang)}</em></button>
                <button type="button" className="nx-icon-btn" data-testid={`live-manage-${p.id}`} aria-label={`${t.manage.title}: ${p.name}`} title={t.manage.title} onClick={() => openManage(p)}><Settings2 size={15} /></button>
              </span>
            ))}
          </div>

          <div className="lv-tools" data-testid="nexus-live-filters">
            <SegmentedGlassBar<'all' | 'favorites' | 'recent' | 'recorded'> ariaLabel={t.viewAll} size="sm" value={view} onChange={setView} options={[{ id: 'all', label: t.viewAll, testId: 'live-view-all' }, { id: 'favorites', label: t.viewFavorites, testId: 'live-view-favorites' }, { id: 'recent', label: t.viewRecent, testId: 'live-view-recent' }, { id: 'recorded', label: it ? 'Registrati' : 'Recorded', testId: 'live-view-recorded' }]} />
            {view !== 'recorded' && <>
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
            </>}
          </div>
          {view !== 'recorded' && (healthBusy || healthReport) && (
            <p className="lv-health">{healthBusy ? <><Busy size={14} /> {t.health.checking}</> : it ? `${totals.ok} funzionano, ${totals.bad} no` : `${totals.ok} work, ${totals.bad} do not`}</p>
          )}

          {view === 'recorded' ? <Recorded lang={lang} notify={notify} /> : channels.length === 0 && !channelsLoading ? (
            <p className="vt-none" data-testid="nexus-live-empty-filters">{view === 'favorites' && !search && !filtered ? (it ? 'Tocca il cuore su un canale per tenerlo qui.' : 'Press the heart on a channel to keep it here.') : t.emptyFilters}</p>
          ) : (
            <section className="lv-grid" data-testid="nexus-live-catalog" aria-busy={channelsLoading}>
              {channels.map((c) => {
                const now = epgNow[c.id]?.now;
                const checking = checkingIds.has(c.id);
                return (
                  <article key={c.id} data-testid={`live-channel-${c.id}`} data-on={onAir.has(c.id) || undefined}>
                    <button type="button" className="lv-tile" data-testid="live-play-btn" aria-label={`${t.play}: ${c.name}`} onClick={(e) => { watch(c); e.currentTarget.closest('main')?.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' }); }}>
                      <LiveLogo url={c.logo_url} name={c.name} />
                      <span className="lv-play"><Play size={20} fill="currentColor" /></span>
                      {onAir.get(c.id) && <span className="lv-eq"><i /><i /><i /></span>}
                      {filmed.has(c.id) && <span className="lv-dot" title={it ? 'Sto registrando' : 'Recording'} />}
                    </button>
                    <div>
                      <strong title={c.name}>{c.state !== 'untested' && <i className="tm-dot" data-state={c.state === 'reachable' ? 'good' : c.state === 'temporary_error' ? 'wait' : 'bad'} title={c.state_detail ?? t.states[c.state]} />}{c.name}</strong>
                      <small title={now?.title}>{now?.title ?? [countryFlag(c.country), c.group].filter(Boolean).join(' ')}</small>
                    </div>
                    <button type="button" className="nx-icon-btn lv-heart" data-testid={`live-fav-${c.id}`} aria-pressed={c.favorite} aria-label={t.favorites} title={t.favorites} onClick={() => void toggleFavorite(c)}><Heart size={16} fill={c.favorite ? 'currentColor' : 'none'} /></button>
                    {wall.screens.length > 0 && !onAir.has(c.id) && <button type="button" className="nx-icon-btn lv-beside" data-testid={`live-beside-${c.id}`} aria-label={it ? `Guarda ${c.name} accanto` : `Watch ${c.name} beside`} title={it ? 'Guarda accanto' : 'Watch beside'} onClick={(e) => { if (beside(c)) e.currentTarget.closest('main')?.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' }); else notify(it ? `Al massimo ${MOST} canali insieme.` : `At most ${MOST} channels at once.`, 'info'); }}><Columns2 size={15} /></button>}
                    <button type="button" className="nx-icon-btn lv-check" data-testid={`live-check-${c.id}`} disabled={checking} aria-label={t.checkVisible} title={t.checkVisible} onClick={() => void checkChannel(c)}>{checking ? <Busy size={15} /> : <Activity size={15} />}</button>
                  </article>
                );
              })}
            </section>
          )}
          <div ref={sentinelRef} className="h-1" />
          {view !== 'recorded' && channelsLoading && <p className="vt-none"><Busy size={22} className="mx-auto" /></p>}
          {view !== 'recorded' && stuck && <p className="vt-none"><button type="button" className="rw-btn" data-testid="live-again" onClick={() => void loadChannelsPage(channels.length ? offset : 0, !channels.length)}><RefreshCw size={15} /> {it ? 'Riprova' : 'Try again'}</button></p>}
          {view !== 'recorded' && channels.length > 0 && <p className="lv-health">{channels.length.toLocaleString(lang)} / {total.toLocaleString(lang)} {t.ofChannels}</p>}
        </>
      )}

      <GlassModal open={importOpen} onClose={() => !importBusy && setImportOpen(false)} title={t.addPlaylist} maxWidth="max-w-md" testId="nexus-live-import-modal">
        <form className="tm-sheet dl-form" onSubmit={(e) => { e.preventDefault(); void runImport(); }}>
          <SegmentedGlassBar<'xtream' | 'm3uUrl' | 'm3uFile'> ariaLabel={t.addPlaylist} value={importTab} onChange={setImportTab} options={[{ id: 'm3uUrl', label: t.import.m3uUrl, testId: 'live-import-tab-url' }, { id: 'm3uFile', label: t.import.m3uFile, testId: 'live-import-tab-file' }, { id: 'xtream', label: t.import.xtream, testId: 'live-import-tab-xtream' }]} />
          {importTab === 'm3uFile' && (
            <div>
              <button type="button" className="vt-file w-full" data-testid="live-import-filepick" data-has={Boolean(impFilePath)} onClick={() => fileInputRef.current?.click()}><Tv size={20} /><span>{impFilePath ? impName || t.import.fileLabel : t.import.fileLabel}</span></button>
              <input ref={fileInputRef} type="file" accept=".m3u,.m3u8,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pickM3uFile(f); }} />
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
