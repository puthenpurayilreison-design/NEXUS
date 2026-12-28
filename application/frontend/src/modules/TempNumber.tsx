/** Temp Number page: public numbers that receive SMS, the messages, and the sources they come from. */
import { Busy } from '../components/sea';
import { PageTitle } from '../components/PageHead';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SPRING } from '../utils/motion';
import { Showcase } from '../components/Showcase';
import { CountriesScene, OtpScene, PhoneScene } from '../components/showcaseTools';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, Check, ChevronLeft, ChevronRight, CircleAlert, Copy, Globe, KeyRound, Link2, MessageCircle, QrCode, RefreshCw, Search, Star, Trash2, Wand2, X,
} from 'lucide-react';
import {
  AppSettings,
  ModuleId,
  TempNumberAutoPickDecision,
  TempNumberCountry,
  TempNumberFavorite,
  TempNumberMessagesResponse,
  TempNumberPublicNumber,
  TempNumberSms,
  TempNumberSourceStatus,
  TempNumberStateSnapshot,
} from '../types/nexus';
import { CountryFlag } from '../components/CountryFlag';
import { copyTextToClipboard, nexusRpc, openExternalUrl } from '../api/client';
import { GlassButton, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { AsCode } from '../components/AsCode';
import { CodeOptions } from '../components/CodeOptions';
import { useHandoff } from '../utils/handoff';
import { Win } from '../components/Win';
import { Group, Pick, SwitchRow } from '../components/Rows';
import { LANG } from '../utils/lang';

type TempNumberTabId = 'numbers' | 'explorer' | 'providers';

interface Props {
  settings: AppSettings;
  onSettings: (s: AppSettings) => void;
  onCopySensitive?: (text: string, label: string) => void;
  onNavigate?: (mod: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function relTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return dt.toLocaleDateString(LANG, { month: 'short', day: 'numeric' });
}

const HEALTH: Record<string, { label: string; dot: string }> = {
  healthy: { label: 'works', dot: 'good' },
  degraded: { label: 'slow or incomplete', dot: 'wait' },
  unreachable: { label: 'does not answer', dot: 'bad' },
};

/** r17: honest restriction labels — the Explorer explains the real reason
 * a country is not selectable instead of failing mysteriously on click. */
const RESTRICTION_LABELS: Record<string, string> = {
  account_gate: 'needs an account',
  rate_limit: 'too many requests, try later',
  network: 'does not answer',
  parse: 'cannot be read now',
};

/** What a person can do about it, not what the server said. */
const plain = (e: string): string =>
  /account_gate|requires a free account|wants an account/.test(e)
    ? 'This site now wants an account for these numbers. Choose another country or another source.'
    : /rate_limit/.test(e)
      ? 'The site asks to slow down. Try again in a minute.'
      : /HTTP (403|503)/.test(e)
        ? 'The site does not let NEXUS in at the moment. Try the other source.'
        : /HTTP 404/.test(e)
          ? 'The site has taken this number away.'
          : /network:|request failed|All known sources/.test(e)
            ? 'The site does not answer. Check the connection, or try the other source.'
            : e.replace(/^\w+: /, '');

/** Only the reasons a person can use. The points stay inside. */
const WHY: Record<string, string> = {
  source_healthy: 'its site works',
  inbox_verified: 'its messages can be read',
  otp_evidence: 'codes arrived there',
  active_inbox: 'it is in use',
  fresh_listing: 'it is new',
  recent_activity: 'a message came recently',
  favourite: 'it is in your list',
};

/** One message among those for everybody else (tempnumber/wait.rs). */
interface Wait { on: boolean; e164?: string; word?: string; until_ms?: number; looked_ms?: number | null; others?: number; found?: { id: string; code: string | null; sender: string; body: string } | null; error?: string | null }

export const TempNumber: React.FC<Props> = ({ settings, onSettings, onCopySensitive, notify }) => {
  const [asCode, setAsCode] = useState<string | null>(null);
  const [wait, setWait] = useState<Wait>({ on: false });
  const [word, setWord] = useState('');
  const [activeTab, setActiveTab] = useState<TempNumberTabId>('numbers');
  const [snapshot, setSnapshot] = useState<TempNumberStateSnapshot | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  // Explorer state
  const [explorerSource, setExplorerSource] = useState<string>('smstome');
  const [countryQuery, setCountryQuery] = useState('');
  const [countries, setCountries] = useState<TempNumberCountry[]>([]);
  const [countriesLoading, setCountriesLoading] = useState(false);
  const [countriesError, setCountriesError] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<TempNumberCountry | null>(null);
  const [numbers, setNumbers] = useState<TempNumberPublicNumber[] | null>(null);
  const [numbersLoading, setNumbersLoading] = useState(false);
  const [numbersError, setNumbersError] = useState<string | null>(null);

  // Inbox state (active number being consulted)
  const [activeInbox, setActiveInbox] = useState<{ e164: string; country: TempNumberCountry | null; source?: string } | null>(null);
  const [inbox, setInbox] = useState<TempNumberMessagesResponse | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [notifications, setNotifications] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TempNumberSms[] | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  // Auto-pick engine state + stale-response guard (latest decision wins)
  const [autoLoading, setAutoLoading] = useState(false);
  const [autoDecision, setAutoDecision] = useState<TempNumberAutoPickDecision | null>(null);
  const autoSeqRef = useRef(0);
  // Inbox stale-response guard: only the most recent load may render
  const inboxSeqRef = useRef(0);

  const loadState = useCallback(async (showError = false) => {
    try {
      const snap = await nexusRpc<TempNumberStateSnapshot>('tempnumber_get_state', {});
      setSnapshot(snap);
      setBootError(null);
    } catch (err) {
      if (showError) setBootError(err instanceof Error ? err.message : String(err));
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState(true);
  }, [loadState]);

  // These answers come from the sites, some at once and some after many seconds: only the last one asked for is shown.
  const countriesSeqRef = useRef(0);
  const numbersSeqRef = useRef(0);
  const loadCountries = useCallback(
    async (sourceId: string, refresh = false) => {
      const seq = ++countriesSeqRef.current;
      setCountriesLoading(true);
      setCountriesError(null);
      try {
        const res = await nexusRpc<TempNumberCountry[]>('tempnumber_countries', {
          source_id: sourceId,
          refresh,
        });
        if (countriesSeqRef.current === seq) setCountries(res || []);
      } catch (err) {
        if (countriesSeqRef.current !== seq) return;
        setCountries([]);
        setCountriesError(err instanceof Error ? err.message : String(err));
      } finally {
        if (countriesSeqRef.current === seq) setCountriesLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setCountries([]);
    setSelectedCountry(null);
    numbersSeqRef.current += 1;
    setNumbers(null);
    setNumbersLoading(false);
    setNumbersError(null);
    void loadCountries(explorerSource);
  }, [explorerSource, loadCountries]);

  const loadInbox = useCallback(
    async (e164: string, source: string | undefined, refresh: boolean) => {
      const seq = ++inboxSeqRef.current;
      setInboxLoading(true);
      setInboxError(null);
      try {
        const res = await nexusRpc<TempNumberMessagesResponse>('tempnumber_messages', {
          e164,
          source_id: source,
          refresh,
        });
        if (inboxSeqRef.current !== seq) return; // a newer load superseded this one
        setInbox(res);
        setActiveInbox((prev) =>
          prev && prev.e164 === e164 ? { ...prev, source: res.source_used } : prev,
        );
        void loadState();
      } catch (err) {
        if (inboxSeqRef.current !== seq) return;
        setInbox(null);
        setInboxError(err instanceof Error ? err.message : String(err));
      } finally {
        if (inboxSeqRef.current === seq) setInboxLoading(false);
      }
    },
    [loadState],
  );

  const openInbox = useCallback(
    (e164: string, country: TempNumberCountry | null, source?: string) => {
      setActiveTab('numbers');
      setInbox((old) => (old?.e164 === e164 ? old : null));
      setActiveInbox({ e164, country, source });
      setSearchResults(null);
      setSearchQuery('');
      void loadInbox(e164, source, true);
    },
    [loadInbox],
  );

  // The ones it gave already: "another one" is really another one.
  const triedRef = useRef<string[]>([]);
  const runAutoPick = useCallback(async () => {
    const seq = ++autoSeqRef.current;
    setAutoLoading(true);
    try {
      const decision = await nexusRpc<TempNumberAutoPickDecision>('tempnumber_auto_pick', { not: triedRef.current });
      if (autoSeqRef.current !== seq) return;
      setAutoDecision(decision);
      triedRef.current = [...triedRef.current, decision.picked.e164].slice(-40);
      const pickedCountry: TempNumberCountry = {
        source_id: decision.picked.source_id,
        code: decision.picked.country_code,
        name: decision.picked.country_name,
        dial_code: '',
        flag: '',
        numbers_count: 0,
        listing_path: '',
      };
      openInbox(decision.picked.e164, pickedCountry, decision.picked.source_id);
    } catch (err) {
      if (autoSeqRef.current !== seq) return;
      setAutoDecision(null);
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      if (autoSeqRef.current === seq) setAutoLoading(false);
    }
  }, [openInbox, notify]);

  // Live WS push — the polite background poller reports new public SMS
  useEffect(() => {
    const onWsPush = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as {
        event?: string;
        payload?: { e164?: string; count?: number };
      };
      if (detail?.event === 'wait_looked' || detail?.event === 'wait_over' || detail?.event === 'code_for_you') {
        const w = detail.payload as Wait;
        setWait(w);
        if (w.e164 && w.e164 === activeInbox?.e164) void loadInbox(w.e164, undefined, false);
      } else if (detail?.event === 'new_public_sms' && detail.payload?.e164) {
        if (notifications) {
          notify(`New message on ${detail.payload.e164}.`, 'info');
        }
        void loadState();
        if (activeInbox?.e164 === detail.payload.e164) {
          void loadInbox(activeInbox.e164, undefined, true);
        }
      } else if (detail?.event === 'favorite_changed') {
        void loadState();
      }
    };
    window.addEventListener('nexus:tempnumber-event', onWsPush);
    return () => window.removeEventListener('nexus:tempnumber-event', onWsPush);
  }, [notifications, notify, loadState, loadInbox, activeInbox?.e164]);

  // Auto-refresh the open inbox on a polite interval (never below the
  // backend's own rate-limiting — this simply re-reads through the cache).
  useEffect(() => {
    if (!autoRefresh || !activeInbox) return;
    const id = window.setInterval(() => {
      void loadInbox(activeInbox.e164, undefined, false);
    }, 90_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, activeInbox, loadInbox]);

  const tick = useCallback((key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1600);
  }, []);
  const handleCopy = useCallback(
    async (text: string, label: string, key: string) => {
      if (!(await copyTextToClipboard(text))) return notify(`${label} not copied. Select it and copy it by hand.`, 'error');
      tick(key);
      notify(`${label} copied.`, 'success');
    },
    [notify, tick],
  );

  // Waiting goes on in the engine while another tool is open.
  useEffect(() => { void nexusRpc<Wait>('tempnumber_wait_state').then((w) => { setWait(w); if (w.word) setWord(w.word); }, () => undefined); }, []);
  useHandoff('tempnumber', (h) => { if (h.intent?.startsWith('show:')) openInbox(h.intent.slice(5), null); });
  const waitFor = async (e164: string, whom = word) => {
    try {
      const begun = await nexusRpc<Wait>('tempnumber_wait_start', { e164, word: whom.trim() });
      // The code may be there already: then the engine has told it before this answer was read.
      setWait((w) => (w.e164 === begun.e164 && w.until_ms === begun.until_ms ? w : begun));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };
  const stopWait = () => void nexusRpc<Wait>('tempnumber_wait_stop').then((w) => { setWait(w); setWord(''); }, () => undefined);
  const copyCode = (code: string, key: string) => (onCopySensitive ? (onCopySensitive(code, 'Code'), tick(key)) : void handleCopy(code, 'Code', key));

  const toggleFavorite = useCallback(
    async (e164: string, country: TempNumberCountry | null) => {
      try {
        const res = await nexusRpc<{ e164: string; favorited: boolean }>('tempnumber_toggle_favorite', {
          e164,
          country_code: country?.code,
          country_name: country?.name,
        });
        notify(res.favorited ? 'In your list. NEXUS looks for new messages.' : 'Removed from your list.', 'success');
        await loadState();
        setInbox((prev) => (prev && prev.e164 === e164 ? { ...prev, favorited: res.favorited } : prev));
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [loadState, notify],
  );

  // r18: when a source account-gates a country, probe the OTHER enabled
  // sources live; if one lists the same country, offer a one-click switch.
  // Nothing is invented: the suggestion only appears if the other source
  // really answers with that country right now.
  const [gateSuggestion, setGateSuggestion] = useState<{ source_id: string; source_name: string } | null>(null);

  const probeOtherSourcesForCountry = useCallback(
    async (failedSourceId: string, country: TempNumberCountry, errText: string) => {
      const seq = numbersSeqRef.current, late = () => numbersSeqRef.current !== seq;
      if (!errText.includes('account_gate') && !errText.includes('Account required')) {
        setGateSuggestion(null);
        return;
      }
      try {
        const state = await nexusRpc<{ sources: TempNumberSourceStatus[] }>('tempnumber_get_state', {});
        const others = (state.sources || []).filter(
          (s) => s.source_id !== failedSourceId && s.enabled,
        );
        for (const other of others) {
          try {
            const res = await nexusRpc<TempNumberCountry[]>('tempnumber_countries', {
              source_id: other.source_id,
            });
            if (late()) return; // another country was chosen meanwhile
            const hit = (res || []).find((c) => c.code === country.code && (c.numbers_count ?? 0) > 0);
            if (hit) {
              setGateSuggestion({ source_id: other.source_id, source_name: other.display_name });
              return;
            }
          } catch {
            // other source unreachable — keep probing honestly, no claims
          }
        }
        if (!late()) setGateSuggestion(null);
      } catch {
        if (!late()) setGateSuggestion(null);
      }
    },
    [],
  );

  const browseNumbers = useCallback(
    async (sourceId: string, country: TempNumberCountry, page = 1) => {
      const seq = ++numbersSeqRef.current;
      setNumbersLoading(true);
      setNumbersError(null);
      setNumbers(null);
      try {
        const res = await nexusRpc<TempNumberPublicNumber[]>('tempnumber_numbers', {
          source_id: sourceId,
          country_code: country.code,
          page,
        });
        if (numbersSeqRef.current !== seq) return;
        setNumbers(res || []);
        setGateSuggestion(null);
      } catch (err) {
        if (numbersSeqRef.current !== seq) return;
        const text = err instanceof Error ? err.message : String(err);
        setNumbersError(text);
        void probeOtherSourcesForCountry(sourceId, country, text);
      } finally {
        if (numbersSeqRef.current === seq) setNumbersLoading(false);
      }
    },
    [probeOtherSourcesForCountry],
  );
  const sourceRef = useRef(explorerSource);
  sourceRef.current = explorerSource;
  const switchExplorerSource = useCallback(
    async (sourceId: string) => {
      setExplorerSource(sourceId);
      setGateSuggestion(null);
      if (selectedCountry) {
        try {
          const res = await nexusRpc<TempNumberCountry[]>('tempnumber_countries', { source_id: sourceId });
          if (sourceRef.current !== sourceId) return; // yet another source was chosen
          const hit = (res || []).find((c) => c.code === selectedCountry.code);
          if (hit) {
            setSelectedCountry(hit);
            void browseNumbers(sourceId, hit);
            return;
          }
        } catch {
          // fall through: Explorer will show the new source's country list
        }
      }
      notify('Choose the country again.', 'info');
    },
    [selectedCountry, browseNumbers, notify],
  );


  const runSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    try {
      const res = await nexusRpc<TempNumberSms[]>('tempnumber_search_messages', { query: q });
      setSearchResults(res || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [searchQuery, notify]);

  const clearHistory = useCallback(async () => {
    try {
      await nexusRpc('tempnumber_clear_history', {});
      notify('Recent numbers cleared.', 'success');
      await loadState();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [loadState, notify]);

  const eraseCached = useCallback(
    async (e164: string) => {
      try {
        await nexusRpc('tempnumber_delete_cached_messages', { e164 });
        notify('The messages kept here are gone.', 'success');
        if (activeInbox?.e164 === e164) setInbox(null);
        await loadState();
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [loadState, notify, activeInbox?.e164],
  );

  const toggleSource = useCallback(
    async (source: TempNumberSourceStatus) => {
      try {
        await nexusRpc('tempnumber_set_source_enabled', {
          source_id: source.source_id,
          enabled: !source.enabled,
        });
        notify(`${source.display_name} is ${source.enabled ? 'off' : 'on'}.`, 'success');
        await loadState();
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [loadState, notify],
  );

  // ── Derived ──────────────────────────────────────────────────────────────────

  const favoriteByE164 = useMemo(() => {
    const map = new Map<string, TempNumberFavorite>();
    snapshot?.favorites.forEach((f) => map.set(f.e164, f));
    return map;
  }, [snapshot]);

  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || c.dial_code.includes(q),
    );
  }, [countries, countryQuery]);

  const still = isMotionDisabled();
  const open = activeInbox;
  const copyIcon = (key: string, size = 15) => (copiedKey === key ? <Check size={size} /> : <Copy size={size} />);
  const favourites = snapshot?.favorites ?? [];
  const recent = (snapshot?.history ?? []).filter((h) => !favoriteByE164.has(h.e164)).slice(0, 12);
  const shown = searchResults ?? inbox?.messages ?? [];
  const picked = autoDecision && open?.e164 === autoDecision.picked.e164 ? autoDecision : null;
  const reasons = picked ? picked.signals.filter((x) => x.points > 0 && WHY[x.signal]).map((x) => WHY[x.signal]).slice(0, 3) : [];
  const names = useMemo(() => new Map(snapshot?.sources.map((s) => [s.source_id, s.display_name]) ?? []), [snapshot]);

  const shell = (children: React.ReactNode) => (
    <Win
      left={!bootLoading && !bootError && (
        <SegmentedGlassBar<TempNumberTabId>
          layoutId="tempnumber-tabs"
          size="sm"
          ariaLabel="What to show"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { id: 'numbers', label: 'Messages', testId: 'tempnumber-tab-numbers' },
            { id: 'explorer', label: 'Find a number', testId: 'tempnumber-tab-explorer' },
            { id: 'providers', label: 'Options', testId: 'tempnumber-tab-providers' },
          ]}
        />
      )}
      middle={<PageTitle id="tempnumber" />}
      right={!bootLoading && !bootError && (
        <button type="button" className="nx-win-do" data-testid="tempnumber-auto-pick-button" disabled={autoLoading} onClick={() => void runAutoPick()}>
          {autoLoading ? <Busy size={16} /> : <Wand2 size={16} />} <span>{autoLoading ? 'Looking for one that works' : open ? 'Another number' : 'Pick one for me'}</span>
        </button>
      )}
      notices={
        <p className="nx-win-note" data-testid="tempnumber-privacy-notice">
          <CircleAlert size={15} />
          <span><b>Everyone can read these messages.</b> Never use these numbers for a bank, an account you care about or anything you may need to get back into.</span>
        </p>
      }
    >
      {children}
    </Win>
  );

  if (bootLoading || bootError) {
    return (
      <div className="fw" data-testid={bootError ? 'tempnumber-error-view' : 'tempnumber-loading-view'}>
        {shell(
        <section className="tm-start" aria-busy={!bootError}>
          {bootError ? (
            <>
              <i className="tm-art"><CircleAlert size={34} /></i>
              <h3>Temp Number did not start</h3>
              <p>{bootError}</p>
              <GlassButton variant="primary" onClick={() => void loadState(true)}>Try again</GlassButton>
            </>
          ) : (
            <>
              <Busy size={26} />
              <p>Looking for your numbers</p>
            </>
          )}
        </section>,
        )}
      </div>
    );
  }

  const star = (e164: string, country: TempNumberCountry | null) => (
    <button type="button" className="nx-icon-btn tn-star" aria-pressed={favoriteByE164.has(e164)} data-testid={`tempnumber-favorite-${e164}`} title={favoriteByE164.has(e164) ? 'Remove from your list' : 'Keep in your list'} aria-label={favoriteByE164.has(e164) ? 'Remove from your list' : 'Keep in your list'} onClick={() => void toggleFavorite(e164, country)}>
      <Star size={17} fill={favoriteByE164.has(e164) ? 'currentColor' : 'none'} />
    </button>
  );
  const copyNumber = (e164: string) => (
    <button type="button" className="nx-icon-btn tn-copy" title="Copy the number" aria-label={`Copy ${e164}`} data-testid={`tempnumber-copy-${e164}`} onClick={() => void handleCopy(e164, 'Number', `n-${e164}`)}>{copyIcon(`n-${e164}`, 16)}</button>
  );
  const entry = (e164: string, code: string, name: string, note: string, testId?: string) => (
    <li key={e164}>
      <button type="button" aria-pressed={open?.e164 === e164} data-testid={testId} onClick={() => openInbox(e164, code ? ({ source_id: '', code, name, dial_code: '', flag: '', numbers_count: 0, listing_path: '' } as TempNumberCountry) : null)}>
        <span className="vt-avatar"><CountryFlag code={code} name={name} size="md" /></span>
        <span><strong>{e164}</strong><small>{note}</small></span>
      </button>
      {copyNumber(e164)}
    </li>
  );

  return (
    <div className="fw" data-testid="tempnumber-module-root">
      {shell(
        <>
      {activeTab === 'numbers' && !open && favourites.length === 0 && recent.length === 0 && (
        <section className="tm-start" data-testid="tempnumber-numbers-view">
          <i className="tm-art"><MessageCircle size={38} /></i>
          <h3>Receive a message without giving your number</h3>
          <p>Choose a country, or let NEXUS pick a number where messages really arrive. Not every site accepts them.</p>
          <div>
            <GlassButton variant="primary" size="lg" loading={autoLoading} onClick={() => void runAutoPick()}>Pick one for me</GlassButton>
            <GlassButton size="lg" onClick={() => setActiveTab('explorer')} testId="tempnumber-open-explorer">Choose a country</GlassButton>
          </div>
          <div className="tm-show">
            <Showcase
              label="What Temp Number does"
              testId="tempnumber-showcase"
              items={[
                { id: 'phone', title: 'Messages, not your number', text: 'Public numbers where texts really arrive.', scene: <PhoneScene />, run: () => void runAutoPick() },
                { id: 'otp', title: 'The code, picked out', text: 'Verification codes shown big, one click to copy.', scene: <OtpScene />, run: () => void runAutoPick() },
                { id: 'world', title: 'Many countries', text: 'Choose where, or let NEXUS find one that works.', scene: <CountriesScene />, run: () => setActiveTab('explorer') },
              ]}
            />
          </div>
        </section>
      )}

      {activeTab === 'numbers' && (open || favourites.length > 0 || recent.length > 0) && (
        <section className="vt-work tn-work" data-picked={Boolean(open)} data-testid="tempnumber-numbers-view">
          <div className="vt-list tn-list">
            {favourites.length > 0 && (
              <>
                <h3>Your list</h3>
                <ul data-testid="tempnumber-favorites-list">{favourites.map((f) => entry(f.e164, f.country_code, f.country_name, f.country_name || f.country_code, `tempnumber-favorite-row-${f.e164}`))}</ul>
              </>
            )}
            {recent.length > 0 && (
              <>
                <h3>Recent <button type="button" className="md-link" data-testid="tempnumber-clear-history" onClick={() => void clearHistory()}>Clear</button></h3>
                <ul data-testid="tempnumber-history-list">{recent.map((h) => entry(h.e164, h.country_code, h.country_name, `${h.country_name || h.country_code || 'Opened'}, ${relTime(h.last_viewed).toLowerCase()}`))}</ul>
              </>
            )}
            {favourites.length === 0 && recent.length === 0 && <p className="vt-none">Numbers you open appear here.</p>}
          </div>
          <div className="vt-side tn-chat" data-testid="tempnumber-inbox">
            {!open ? (
              <div className="tm-idle">
                <i className="tm-art"><MessageCircle size={32} /></i>
                <h3>Which number?</h3>
                <p>Open one of yours, or get one where messages arrive now.</p>
                <div><GlassButton variant="primary" loading={autoLoading} onClick={() => void runAutoPick()}>Pick one for me</GlassButton><GlassButton onClick={() => setActiveTab('explorer')}>Choose a country</GlassButton></div>
              </div>
            ) : (
              <>
                <header>
                  <button type="button" className="nx-icon-btn vt-back" aria-label="Back to the list" onClick={() => { setActiveInbox(null); setInbox(null); setInboxError(null); }}><ChevronLeft size={20} /></button>
                  {open.country && <CountryFlag code={open.country.code} name={open.country.name} size="lg" />}
                  <div>
                    <h3><button type="button" className="tn-number" title="Copy the number" onClick={() => void handleCopy(open.e164, 'Number', 'number')}><span data-testid="tempnumber-inbox-e164">{open.e164}</span></button></h3>
                    <p>{inbox ? `From ${names.get(inbox.source_used) ?? inbox.source_used}` : inboxLoading ? 'Reading the messages' : 'Public number'}</p>
                  </div>
                  <button type="button" className="rw-btn" data-testid="tempnumber-copy-number" onClick={() => void handleCopy(open.e164, 'Number', 'number')}>{copyIcon('number')} {copiedKey === 'number' ? 'Copied' : 'Copy number'}</button>
                  {star(open.e164, open.country)}
                  <button type="button" className="nx-icon-btn tm-sync tn-sync" data-busy={inboxLoading || undefined} disabled={inboxLoading} aria-label="Check now" title="Check now" data-testid="tempnumber-inbox-refresh" onClick={() => void loadInbox(open.e164, undefined, true)}><RefreshCw size={17} /></button>
                  <ActionMenu
                    label="More for this number"
                    actions={[
                      { id: 'code', label: 'Type it on the phone', icon: QrCode, run: () => setAsCode(open.e164) },
                      { id: 'auto', label: autoRefresh ? 'Stop checking by itself' : 'Check by itself', icon: RefreshCw, run: () => setAutoRefresh((v) => !v) },
                      { id: 'tell', label: notifications ? 'Do not tell me about new ones' : 'Tell me about new ones', icon: MessageCircle, run: () => setNotifications((v) => !v) },
                      { id: 'erase', label: 'Erase what is kept here', icon: Trash2, danger: true, apart: true, run: () => void eraseCached(open.e164) },
                    ]}
                  />
                </header>
                {wait.e164 === open.e164 && wait.found ? (
                  <div className="tm-found tn-found" data-testid="tempnumber-found">
                    <button type="button" className="tm-big" onClick={() => wait.found!.code ? copyCode(wait.found!.code, 'found') : void handleCopy(wait.found!.body, 'Message', 'found')} data-testid="tempnumber-found-copy">
                      <KeyRound size={20} />
                      <span><code>{wait.found.code ?? wait.word}</code><small>{wait.found.body}</small></span>
                      <b>{copyIcon('found')} {copiedKey === 'found' ? 'Copied' : 'Copy'}</b>
                    </button>
                    <p>Anyone may have asked {wait.word || 'for this'} for a code just now. <button type="button" className="md-link" data-testid="tempnumber-found-other" onClick={() => void waitFor(open.e164, wait.word ?? '')}>Not mine, look again</button> <button type="button" className="md-link" data-testid="tempnumber-found-done" onClick={stopWait}>Done</button></p>
                  </div>
                ) : wait.on && wait.e164 === open.e164 ? (
                  <div className="tn-wait" data-on="true" data-testid="tempnumber-waiting" role="status">
                    <Busy size={18} />
                    <span><strong>Waiting for {wait.word ? `a message from ${wait.word}` : 'the next code'}</strong><small>{wait.error ? 'The site does not answer now, NEXUS keeps trying' : `Looks every 20 seconds until ${new Date(wait.until_ms ?? 0).toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' })}, also while you are elsewhere`}{wait.others ? `. ${wait.others} for other people` : ''}</small></span>
                    <GlassButton size="sm" onClick={stopWait}>Stop</GlassButton>
                  </div>
                ) : (
                  <form className="tn-wait" data-testid="tempnumber-wait-form" onSubmit={(e) => { e.preventDefault(); void waitFor(open.e164); }}>
                    <BellRing size={18} />
                    <label><span>Waiting for a code? From whom?</span><input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Discord, Google, Telegram…" maxLength={40} spellCheck={false} data-testid="tempnumber-wait-word" /></label>
                    <GlassButton size="sm" type="submit" variant="primary" testId="tempnumber-wait-start">Tell me</GlassButton>
                  </form>
                )}
                {wait.e164 === open.e164 && Boolean(wait.until_ms) && !wait.on && !wait.found && <p className="tn-why" data-testid="tempnumber-wait-over">Nothing from {wait.word || 'anybody'} in ten minutes. Ask the site to send it again, or take another number: many sites refuse public ones.</p>}
                {reasons.length > 0 && <p className="tn-why" data-testid="tempnumber-auto-decision">Chosen because {reasons.length > 1 ? `${reasons.slice(0, -1).join(', ')} and ${reasons[reasons.length - 1]}` : reasons[0]}.</p>}
                {inbox?.notice && <p className="tn-why">{inbox.notice}</p>}
                {(shown.length > 3 || searchResults) && (
                  <label className="nx-field">
                    <Search size={16} />
                    <input data-testid="tempnumber-search-input" value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); if (!e.target.value.trim()) setSearchResults(null); }} onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }} placeholder="Search all messages, then Enter" aria-label="Search all messages" />
                    {searchResults && <button type="button" className="nx-icon-btn" aria-label="Clear the search" onClick={() => { setSearchResults(null); setSearchQuery(''); }}><X size={15} /></button>}
                  </label>
                )}
                {inboxError ? (
                  <div className="tm-wait" data-testid="tempnumber-inbox-error"><i><CircleAlert size={26} /></i><strong>This number cannot be read now</strong><p>{plain(inboxError)}</p><GlassButton variant="primary" loading={autoLoading} onClick={() => void runAutoPick()}>Find another one</GlassButton></div>
                ) : inboxLoading && !inbox ? (
                  <p className="vt-none"><Busy size={22} className="mx-auto" /></p>
                ) : shown.length === 0 ? (
                  <div className="tm-wait"><i><MessageCircle size={26} /></i><strong>{searchResults ? 'No message matches' : 'No messages now'}</strong>{!searchResults && <p>On shared numbers they come and go all the time.</p>}</div>
                ) : (
                  <ul className="tn-bubbles" data-testid="tempnumber-inbox-messages">
                    <AnimatePresence initial={false}>
                      {shown.map((m, i) => (
                        <motion.li key={m.id} layout={!still} data-testid={`tempnumber-sms-${m.id}`} data-mine={wait.found?.id === m.id || undefined} initial={still ? false : { opacity: 0, scale: 0.86, y: -14 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}>
                          <small><b data-testid="tempnumber-sms-sender">{m.sender || 'Unknown sender'}</b> {m.received_rel || relTime(m.fetched_at)}</small>
                          <p data-testid="tempnumber-sms-body">{m.body}</p>
                          {(m.otp_candidates.length > 0 || m.links.length > 0) && (
                            <div>
                              {m.otp_candidates.map((o, n) => (
                                <button key={n} type="button" data-testid={`tempnumber-otp-${i}`} title="Copy the code" onClick={() => void handleCopy(o.code, 'Code', `otp-${m.id}-${n}`)}><b>{o.code}</b> {copyIcon(`otp-${m.id}-${n}`, 14)}</button>
                              ))}
                              {m.links.map((l, n) => (
                                <button key={`l${n}`} type="button" title={l.warning ? `${l.warning}. Copy the link` : 'Copy the link'} data-tone={l.warning ? 'warn' : undefined} onClick={() => void handleCopy(l.url, 'Link', `link-${m.id}-${n}`)}><Link2 size={14} /> {l.destination_domain} {copyIcon(`link-${m.id}-${n}`, 14)}</button>
                              ))}
                            </div>
                          )}
                        </motion.li>
                      ))}
                    </AnimatePresence>
                  </ul>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {activeTab === 'explorer' && (
        <section className="vt-work tn-work" data-picked={Boolean(selectedCountry)} data-testid="tempnumber-explorer-view">
          <div className="vt-list tn-list">
            <div className="tn-from">
              <Pick testId="tempnumber-source-select" aria-label="Source" value={explorerSource} onChange={(e) => setExplorerSource(e.target.value)}>
                {(snapshot?.sources ?? []).filter((s) => s.enabled).map((s) => <option key={s.source_id} value={s.source_id}>{s.display_name}</option>)}
              </Pick>
              <button type="button" className="nx-icon-btn tm-sync tn-sync" data-busy={countriesLoading || undefined} disabled={countriesLoading} aria-label="Read the countries again" title="Read the countries again" data-testid="tempnumber-refresh-countries" onClick={() => void loadCountries(explorerSource, true)}><RefreshCw size={16} /></button>
            </div>
            <label className="nx-field">
              <Search size={16} />
              <input data-testid="tempnumber-country-search" value={countryQuery} onChange={(e) => setCountryQuery(e.target.value)} placeholder="Country" aria-label="Search a country" />
            </label>
            {countriesError && <p className="vt-none" data-tone="bad">{plain(countriesError)}</p>}
            {countriesLoading && countries.length === 0 ? (
              <p className="vt-none"><Busy size={22} className="mx-auto" /></p>
            ) : (
              <ul data-testid="tempnumber-country-grid">
                {filteredCountries.map((c) => (
                  <li key={`${c.source_id}-${c.code}`}>
                    <button type="button" aria-pressed={selectedCountry?.code === c.code && selectedCountry.source_id === c.source_id} data-testid={`tempnumber-country-${c.code}`} onClick={() => { setSelectedCountry(c); void browseNumbers(c.source_id, c); }}>
                      <span className="vt-avatar"><CountryFlag code={c.code} name={c.name} size="md" /></span>
                      <span><strong>{c.name}</strong><small data-testid={c.restriction ? `tempnumber-country-restricted-${c.code}` : undefined} data-tone={c.restriction ? 'warn' : undefined}>{c.restriction ? `This source ${RESTRICTION_LABELS[c.restriction] ?? c.restriction}` : c.numbers_count > 0 ? `${c.numbers_count} ${c.numbers_count === 1 ? 'number' : 'numbers'}` : c.dial_code}</small></span>
                      <ChevronRight size={16} className="tn-go" />
                    </button>
                  </li>
                ))}
                {filteredCountries.length === 0 && !countriesError && <li className="vt-none">No country matches.</li>}
              </ul>
            )}
          </div>
          <div className="vt-side tn-chat" data-testid="tempnumber-numbers-panel">
            {!selectedCountry ? (
              <div className="tm-idle"><i className="tm-art"><Globe size={32} /></i><h3>Choose a country</h3><p>Its numbers appear here.</p></div>
            ) : (
              <>
                <header>
                  <button type="button" className="nx-icon-btn vt-back" aria-label="Back to the countries" onClick={() => setSelectedCountry(null)}><ChevronLeft size={20} /></button>
                  <CountryFlag code={selectedCountry.code} name={selectedCountry.name} size="lg" />
                  <div><h3>{selectedCountry.name}</h3><p>{names.get(selectedCountry.source_id) ?? selectedCountry.source_id}</p></div>
                  <button type="button" className="nx-icon-btn tm-sync tn-sync" data-busy={numbersLoading || undefined} disabled={numbersLoading} aria-label="Read the numbers again" title="Read the numbers again" data-testid="tempnumber-refresh-numbers" onClick={() => void browseNumbers(selectedCountry.source_id, selectedCountry)}><RefreshCw size={17} /></button>
                </header>
                {numbersError && <div className="md-notice"><CircleAlert className="w-4 h-4" /><span>{plain(numbersError)}</span></div>}
                {gateSuggestion && (
                  <div className="md-notice" data-testid={`tempnumber-gate-suggestion-${gateSuggestion.source_id}`}>
                    <Globe className="w-4 h-4" /><span>{gateSuggestion.source_name} shows this country without an account.</span>
                    <GlassButton size="sm" testId={`tempnumber-gate-switch-${gateSuggestion.source_id}`} onClick={() => void switchExplorerSource(gateSuggestion.source_id)}>Use it</GlassButton>
                  </div>
                )}
                {numbersLoading ? (
                  <p className="vt-none"><Busy size={22} className="mx-auto" /></p>
                ) : !numbers?.length ? (
                  !numbersError && <p className="vt-none">No numbers here now.</p>
                ) : (
                  <ul className="tn-numbers" data-testid="tempnumber-numbers-grid">
                    {numbers.map((n) => (
                      <li key={`${n.source_id}-${n.e164}`} data-testid={`tempnumber-number-${n.e164}`}>
                        <button type="button" onClick={() => openInbox(n.e164, selectedCountry, n.source_id)}>
                          <span><strong>{n.display}</strong>{n.last_activity && <small>Last message {n.last_activity}</small>}</span>
                          <b>Messages</b>
                        </button>
                        {copyNumber(n.e164)}
                        {star(n.e164, selectedCountry)}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {activeTab === 'providers' && (
        <div className="tm-services" data-testid="tempnumber-providers-view">
          <CodeOptions settings={settings} onSettings={onSettings} notify={notify} />
          <Group title="Where the numbers come from" note="NEXUS reads public pages that allow it, slowly and without an account. When a site changes or closes, it says so here. Messages carry only a rough time, because the sites show nothing more.">
            {(snapshot?.sources ?? []).map((s) => {
              const h = HEALTH[s.health] ?? { label: 'not checked yet', dot: 'idle' };
              return (
                <div key={s.source_id} className="tn-source" data-testid={`tempnumber-source-${s.source_id}`}>
                  <SwitchRow
                    title={s.display_name}
                    testId={`tempnumber-source-toggle-${s.source_id}`}
                    on={s.enabled}
                    onChange={() => void toggleSource(s)}
                    note={<><i className="tm-dot" data-state={h.dot} /> {h.label}{s.last_check ? `, checked ${relTime(s.last_check).toLowerCase()}` : ''}{s.countries_cached > 0 ? `, ${s.countries_cached} countries` : ''}</>}
                  />
                  {s.last_error && <p>{s.last_error}</p>}
                  <p><button type="button" className="md-link" onClick={() => openExternalUrl(s.homepage)}>Site</button> <button type="button" className="md-link" onClick={() => openExternalUrl(s.terms_url)}>Rules</button></p>
                </div>
              );
            })}
          </Group>
        </div>
      )}
        </>
      )}
      <AsCode text={asCode} title="The number, on the phone" onClose={() => setAsCode(null)} />
    </div>
  );
};
