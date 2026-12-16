import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Globe,
  History,
  Inbox,
  Info,
  KeyRound,
  Link2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppSettings,
  ModuleId,
  TempNumberAutoPickDecision,
  TempNumberCountry,
  TempNumberFavorite,
  TempNumberLink,
  TempNumberMessagesResponse,
  TempNumberPublicNumber,
  TempNumberSms,
  TempNumberSourceStatus,
  TempNumberStateSnapshot,
} from '../types/nexus';
import { CountryFlag } from '../components/CountryFlag';
import { nexusRpc, openExternalUrl } from '../api/client';
import {
  EmptyStatePanel,
  GlassButton,
  GlassCard,
  SectionHeader,
  SegmentedGlassBar,
  SegmentedOption,
  StatusBadge,
} from '../components/GlassUI';

type TempNumberTabId = 'numbers' | 'explorer' | 'providers';

interface Props {
  settings: AppSettings;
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
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function fmtApprox(iso: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function healthBadge(health: string): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  switch (health) {
    case 'healthy':
      return { label: 'HEALTHY', tone: 'success' };
    case 'degraded':
      return { label: 'DEGRADED', tone: 'warning' };
    case 'unreachable':
      return { label: 'UNREACHABLE', tone: 'danger' };
    default:
      return { label: 'NOT CHECKED YET', tone: 'neutral' };
  }
}

/** Human labels for auto-pick evidence signals. */
/** r17: honest restriction labels — the Explorer explains the real reason
 * a country is not selectable instead of failing mysteriously on click. */
const RESTRICTION_LABELS: Record<string, string> = {
  account_gate: 'Account required by source',
  rate_limit: 'Source rate-limited',
  network: 'Source unreachable',
  parse: 'Listing format changed',
};

const AUTO_SIGNAL_LABELS: Record<string, string> = {
  source_healthy: 'Source healthy',
  source_unprobed: 'Source unprobed',
  source_degraded: 'Source degraded',
  inbox_verified: 'Inbox verified',
  otp_evidence: 'OTP evidence',
  active_inbox: 'Active inbox',
  fresh_listing: 'Fresh listing',
  recent_activity: 'Recent activity',
  favourite: 'Favourite',
  consulted_before: 'Consulted before',
  recent_source_error: 'Recent source error',
  source_responsive: 'Fast source response',
};

export const TempNumber: React.FC<Props> = ({ notify }) => {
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

  const loadCountries = useCallback(
    async (sourceId: string, refresh = false) => {
      setCountriesLoading(true);
      setCountriesError(null);
      try {
        const res = await nexusRpc<TempNumberCountry[]>('tempnumber_countries', {
          source_id: sourceId,
          refresh,
        });
        setCountries(res || []);
      } catch (err) {
        setCountries([]);
        setCountriesError(err instanceof Error ? err.message : String(err));
      } finally {
        setCountriesLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setCountries([]);
    setSelectedCountry(null);
    setNumbers(null);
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
      setActiveInbox({ e164, country, source });
      setSearchResults(null);
      setSearchQuery('');
      void loadInbox(e164, source, true);
    },
    [loadInbox],
  );

  const runAutoPick = useCallback(async () => {
    const seq = ++autoSeqRef.current;
    setAutoLoading(true);
    try {
      const decision = await nexusRpc<TempNumberAutoPickDecision>('tempnumber_auto_pick', {});
      if (autoSeqRef.current !== seq) return;
      setAutoDecision(decision);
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
      notify(decision.headline, 'success');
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
      if (detail?.event === 'new_public_sms' && detail.payload?.e164) {
        if (notifications) {
          notify(`New public SMS for ${detail.payload.e164} (${detail.payload.count}).`, 'info');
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

  const handleCopy = useCallback(
    (text: string, label: string, key: string) => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
        notify(`${label} copied to clipboard.`, 'success');
      }
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1600);
    },
    [notify],
  );

  const toggleFavorite = useCallback(
    async (e164: string, country: TempNumberCountry | null) => {
      try {
        const res = await nexusRpc<{ e164: string; favorited: boolean }>('tempnumber_toggle_favorite', {
          e164,
          country_code: country?.code,
          country_name: country?.name,
        });
        notify(res.favorited ? `${e164} added to favourites — background polling enabled.` : `${e164} removed from favourites.`, 'success');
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
            const hit = (res || []).find((c) => c.code === country.code && (c.numbers_count ?? 0) > 0);
            if (hit) {
              setGateSuggestion({ source_id: other.source_id, source_name: other.display_name });
              return;
            }
          } catch {
            // other source unreachable — keep probing honestly, no claims
          }
        }
        setGateSuggestion(null);
      } catch {
        setGateSuggestion(null);
      }
    },
    [],
  );

  const browseNumbers = useCallback(
    async (sourceId: string, country: TempNumberCountry, page = 1) => {
      setNumbersLoading(true);
      setNumbersError(null);
      setNumbers(null);
      try {
        const res = await nexusRpc<TempNumberPublicNumber[]>('tempnumber_numbers', {
          source_id: sourceId,
          country_code: country.code,
          page,
        });
        setNumbers(res || []);
        setGateSuggestion(null);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        setNumbersError(text);
        void probeOtherSourcesForCountry(sourceId, country, text);
      } finally {
        setNumbersLoading(false);
      }
    },
    [probeOtherSourcesForCountry],
  );
  const switchExplorerSource = useCallback(
    async (sourceId: string) => {
      setExplorerSource(sourceId);
      setGateSuggestion(null);
      if (selectedCountry) {
        try {
          const res = await nexusRpc<TempNumberCountry[]>('tempnumber_countries', { source_id: sourceId });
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
      notify(`Switched source — reload the country in the Explorer.`, 'info');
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
      notify('Consultation history cleared.', 'success');
      await loadState();
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [loadState, notify]);

  const eraseCached = useCallback(
    async (e164: string) => {
      try {
        const res = await nexusRpc<{ deleted_messages: number }>('tempnumber_delete_cached_messages', { e164 });
        notify(`${res.deleted_messages} locally cached message(s) erased for ${e164}.`, 'success');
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
        notify(`${source.display_name} ${source.enabled ? 'disabled' : 'enabled'}.`, 'success');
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

  const topTabs: SegmentedOption<TempNumberTabId>[] = useMemo(
    () => [
      {
        id: 'numbers',
        label: 'My Numbers',
        icon: <Smartphone className="w-3.5 h-3.5" />,
        badge: snapshot?.favorites.length ? snapshot.favorites.length : undefined,
        testId: 'tempnumber-tab-numbers',
      },
      {
        id: 'explorer',
        label: 'Country Explorer',
        icon: <Globe className="w-3.5 h-3.5" />,
        testId: 'tempnumber-tab-explorer',
      },
      {
        id: 'providers',
        label: 'Providers',
        icon: <KeyRound className="w-3.5 h-3.5" />,
        testId: 'tempnumber-tab-providers',
      },
    ],
    [snapshot?.favorites.length],
  );

  const renderSmsCard = (msg: TempNumberSms, idx: number) => (
    <div
      key={msg.id}
      className="rounded-xl p-3.5 glass-track border border-[var(--solid-card-border)] space-y-2.5"
      data-testid={`tempnumber-sms-${msg.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono font-semibold text-[var(--text-primary)]" data-testid="tempnumber-sms-sender">
            {msg.sender || '(unknown sender)'}
          </span>
          <span className="text-[10px] text-[var(--text-muted)] uppercase">via {msg.source_id}</span>
        </div>
        <span
          className="text-[10.5px] text-[var(--text-muted)]"
          title={msg.received_at_approx ? `≈ ${fmtApprox(msg.received_at_approx)} (approximate — the source publishes relative times)` : undefined}
        >
          {msg.received_rel || relTime(msg.fetched_at)}
          {msg.received_rel ? ' ≈' : ''}
        </span>
      </div>

      {/* Original body — never altered or filtered by NEXUS */}
      <div className="text-[12.5px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words font-mono" data-testid="tempnumber-sms-body">
        {msg.body}
      </div>

      {msg.otp_candidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {msg.otp_candidates.map((otp, i) => (
            <button
              key={`${msg.id}-otp-${i}`}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg accent-pill font-mono text-xs font-bold"
              onClick={() => handleCopy(otp.code, `Code ${otp.code}`, `otp-${msg.id}-${i}`)}
              title={`${otp.label} (${otp.confidence}) — click to copy`}
              data-testid={`tempnumber-otp-${idx}`}
            >
              {copiedKey === `otp-${msg.id}-${i}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {otp.code}
              <span className="text-[10px] font-medium opacity-70">{otp.confidence}</span>
            </button>
          ))}
        </div>
      )}

      {msg.links.length > 0 && (
        <div className="space-y-1.5">
          {msg.links.map((link, i) => (
            <LinkRow
              key={`${msg.id}-link-${i}`}
              link={link}
              copiedKey={copiedKey}
              onCopy={handleCopy}
            />
          ))}
        </div>
      )}
    </div>
  );

  if (bootLoading) {
    return (
      <div className="space-y-6" data-testid="tempnumber-loading-view">
        <SectionHeader
          title="Temp Number"
          subtitle="Initializing free public-SMS aggregator…"
          icon={<Phone className="w-6 h-6" />}
        />
        <GlassCard className="p-10 flex items-center justify-center gap-3 text-sm text-[var(--text-secondary)]">
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--nexus-accent)]" />
          <span>Loading public sources…</span>
        </GlassCard>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="space-y-6" data-testid="tempnumber-error-view">
        <SectionHeader
          title="Temp Number"
          subtitle="Free public SMS aggregator — shared public inboxes"
          icon={<Phone className="w-6 h-6" />}
        />
        <GlassCard className="p-7 space-y-4">
          <div className="flex items-center gap-3 text-sm font-semibold">
            <AlertTriangle className="w-5 h-5 text-[var(--status-warning-text)]" />
            <span>{bootError}</span>
          </div>
          <GlassButton variant="primary" size="sm" onClick={() => void loadState(true)}>
            <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
          </GlassButton>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="tempnumber-module-root">
      <SectionHeader
        title="Temp Number"
        subtitle="Free public SMS aggregator — shared public inboxes, zero cost"
        icon={<Phone className="w-6 h-6" />}
        actions={<StatusBadge label="100% FREE · NO ACCOUNTS · NO KEYS" tone="success" />}
      />

      {/* PUBLIC privacy notice — mandatory honesty surface */}
      <GlassCard className="p-4 border border-[var(--solid-card-border)]" data-testid="tempnumber-privacy-notice">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-4.5 h-4.5 mt-0.5 shrink-0 text-[var(--status-warning-text)]" />
          <div className="text-xs leading-relaxed text-[var(--text-secondary)] space-y-1.5">
            <p>
              <span className="font-semibold text-[var(--text-primary)]">
                All inboxes here are PUBLIC and SHARED
              </span>{' '}
              — anyone who knows the number can read its messages, and codes may be claimed by
              someone else first.
            </p>
            <p>
              Never use public numbers for banking, sensitive accounts or anything you need to
              recover. This module is for legitimate, low-stakes use only — never to circumvent
              identity checks or anti-abuse systems. OTP codes are detected contextually and the
              original message text is never altered.
            </p>
          </div>
        </div>
      </GlassCard>

      <SegmentedGlassBar options={topTabs} value={activeTab} onChange={setActiveTab} layoutId="tempnumber-tabs" />

      {/* ── Active inbox (opened from Explorer, favourites or history) ─────── */}
      {activeInbox && (
        <GlassCard className="p-5 space-y-4" data-testid="tempnumber-inbox">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-10 rounded-xl glass-track border border-[var(--solid-card-border)] flex items-center justify-center">
                {activeInbox.country ? (
                  <CountryFlag code={activeInbox.country.code} name={activeInbox.country.name} size="lg" />
                ) : (
                  <Inbox className="w-4.5 h-4.5 text-[var(--text-muted)]" />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums" data-testid="tempnumber-inbox-e164">
                    {activeInbox.e164}
                  </span>
                  {inbox?.favorited ? (
                    <StatusBadge label="FAVOURITE · AUTO-POLLED" tone="success" />
                  ) : (
                    <StatusBadge label="PUBLIC · SHARED" tone="neutral" />
                  )}
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
                  Public inbox — {inbox?.source_used || 'resolving source'} · background poll every{' '}
                  {snapshot?.polling_interval_secs || 75}s only while favourited
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <GlassButton
                size="sm"
                variant={inbox?.favorited ? 'tinted' : 'secondary'}
                onClick={() => void toggleFavorite(activeInbox.e164, activeInbox.country)}
                testId={`tempnumber-favorite-${activeInbox.e164}`}
              >
                <Star className="w-3.5 h-3.5" /> {inbox?.favorited ? 'Favourited' : 'Favourite'}
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                loading={inboxLoading}
                onClick={() => void loadInbox(activeInbox.e164, undefined, true)}
                testId="tempnumber-inbox-refresh"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </GlassButton>
              <button
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  autoRefresh
                    ? 'accent-pill border-transparent'
                    : 'glass-track border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                }`}
                onClick={() => setAutoRefresh((v) => !v)}
                title="Re-read the public inbox every 90 s while open"
                data-testid="tempnumber-auto-refresh-toggle"
              >
                <RefreshCw className="w-3 h-3" /> Auto
              </button>
              <button
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  notifications
                    ? 'accent-pill border-transparent'
                    : 'glass-track border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                }`}
                onClick={() => setNotifications((v) => !v)}
                title="Desktop notification when the background poller finds new SMS on favourites"
                data-testid="tempnumber-notifications-toggle"
              >
                <Info className="w-3 h-3" /> Notify
              </button>
              <button
                className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)] transition-colors"
                onClick={() => void eraseCached(activeInbox.e164)}
                title="Erase all locally cached messages for this number (privacy)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                onClick={() => {
                  setActiveInbox(null);
                  setInbox(null);
                  setInboxError(null);
                }}
                title="Close inbox"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {inbox?.notice && (
            <div className="flex items-center gap-2 text-[11px] text-[var(--status-warning-text)]">
              <Info className="w-3.5 h-3.5" /> {inbox.notice}
            </div>
          )}

          {/* Message search within the consulted inbox */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch();
                }}
                placeholder="Search cached messages (sender or text)…"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-transparent border border-[var(--solid-card-border)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--nexus-accent)]"
                data-testid="tempnumber-search-input"
              />
            </div>
            <GlassButton size="sm" variant="secondary" onClick={() => void runSearch()}>
              Search
            </GlassButton>
            {searchResults && (
              <GlassButton size="sm" variant="ghost" onClick={() => { setSearchResults(null); setSearchQuery(''); }}>
                Clear
              </GlassButton>
            )}
          </div>

          {inboxError ? (
            <div className="flex items-center gap-2 text-xs text-[var(--status-danger-text)]" data-testid="tempnumber-inbox-error">
              <AlertTriangle className="w-4 h-4" /> {inboxError}
            </div>
          ) : inboxLoading && !inbox ? (
            <div className="p-6 flex items-center justify-center text-xs text-[var(--text-muted)]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin mr-2" /> Reading public inbox…
            </div>
          ) : searchResults ? (
            <div className="space-y-2.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {searchResults.length} cached match(es) across every consulted number
              </div>
              {searchResults.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">No matches in the local cache.</p>
              ) : (
                searchResults.map((m, i) => renderSmsCard(m, i))
              )}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1" data-testid="tempnumber-inbox-messages">
              {(inbox?.messages.length || 0) === 0 ? (
                <EmptyStatePanel
                  icon={<Inbox className="w-5 h-5 text-[var(--text-muted)]" />}
                  title="No messages right now"
                  description="The public inbox is empty at the moment. Messages on shared numbers appear and disappear constantly — refresh, or favourite the number to let the polite background poller watch it for you."
                />
              ) : (
                inbox!.messages.map((m, i) => renderSmsCard(m, i))
              )}
            </div>
          )}
        </GlassCard>
      )}

      {/* ── TAB: MY NUMBERS ─────────────────────────────────────────────── */}
      {activeTab === 'numbers' && (
        <div className="space-y-5" data-testid="tempnumber-numbers-view">
          {/* Auto-pick — dynamic selection from real observed evidence */}
          <GlassCard className="p-4 space-y-3" data-testid="tempnumber-auto-pick-card">
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-10 h-10 rounded-2xl glass-track border border-[var(--solid-card-border)] flex items-center justify-center">
                <Sparkles className="w-4.5 h-4.5 text-[var(--nexus-accent)]" />
              </div>
              <div className="flex-1 min-w-[220px]">
                <div className="text-sm font-semibold text-[var(--text-primary)]">Auto-pick a public number</div>
                <div className="text-[11px] text-[var(--text-muted)] leading-relaxed mt-0.5">
                  Ranks what NEXUS actually observed — source health, verified inboxes, OTP
                  evidence, listing freshness, your favourites — and explains the choice.
                  Never simulated; never a guarantee that a site will accept the number.
                </div>
              </div>
              <GlassButton
                variant="primary"
                size="sm"
                loading={autoLoading}
                onClick={() => void runAutoPick()}
                testId="tempnumber-auto-pick-button"
              >
                <Sparkles className="w-3.5 h-3.5" /> Auto-pick
              </GlassButton>
            </div>
            {autoDecision && (
              <div className="rounded-xl glass-track border border-[var(--solid-card-border)] p-3 space-y-2" data-testid="tempnumber-auto-decision">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">{autoDecision.headline}</span>
                  <span className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">{autoDecision.picked.e164}</span>
                  <CountryFlag code={autoDecision.picked.country_code} name={autoDecision.picked.country_name} size="sm" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {autoDecision.signals.map((sig) => (
                    <span
                      key={sig.signal}
                      title={sig.detail}
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                        sig.points >= 0
                          ? 'accent-pill border-transparent'
                          : 'border-[var(--solid-card-border)] text-[var(--status-warning-text)]'
                      }`}
                    >
                      {AUTO_SIGNAL_LABELS[sig.signal] || sig.signal.replace(/_/g, ' ')}
                      <span className="tabular-nums opacity-80">{sig.points >= 0 ? `+${sig.points}` : sig.points}</span>
                    </span>
                  ))}
                </div>
                <p className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
                  {autoDecision.disclaimer} · ranked from {autoDecision.considered} number(s) with
                  live evidence · {relTime(autoDecision.generated_at)}
                </p>
              </div>
            )}
          </GlassCard>

          {/* Favourites */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                <Star className="w-3.5 h-3.5 text-[var(--nexus-accent)]" /> Favourites — watched by the background poller
              </div>
              <span className="text-[10.5px] text-[var(--text-muted)]">polite polling · adaptive backoff · every {snapshot?.polling_interval_secs || 75}s</span>
            </div>
            {(snapshot?.favorites.length || 0) === 0 ? (
              <EmptyStatePanel
                icon={<Star className="w-5 h-5 text-[var(--text-muted)]" />}
                title="No favourites yet"
                description="Open any public number (Country Explorer or History) and press Favourite to let NEXUS watch its public inbox politely in the background."
                action={
                  <GlassButton variant="primary" size="sm" onClick={() => setActiveTab('explorer')} testId="tempnumber-open-explorer">
                    <Globe className="w-3.5 h-3.5" /> Open Country Explorer
                  </GlassButton>
                }
              />
            ) : (
              <div className="space-y-2.5" data-testid="tempnumber-favorites-list">
                {snapshot!.favorites.map((fav) => {
                  const country = countries.find((c) => c.code === fav.country_code) || null;
                  return (
                    <GlassCard key={fav.e164} className="p-3.5">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          className="flex items-center gap-3 flex-1 min-w-[200px] text-left"
                          onClick={() => openInbox(fav.e164, country)}
                          data-testid={`tempnumber-favorite-row-${fav.e164}`}
                        >
                          <div className="w-10 h-9 rounded-xl glass-track border border-[var(--solid-card-border)] flex items-center justify-center">
                            <CountryFlag code={fav.country_code} name={fav.country_name} size="md" />
                          </div>
                          <div>
                            <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">{fav.e164}</div>
                            <div className="text-[10.5px] text-[var(--text-muted)]">
                              {fav.country_name || fav.country_code} · added {relTime(fav.added_at)}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-2">
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            onClick={() => handleCopy(fav.e164, fav.e164, `fav-${fav.e164}`)}
                          >
                            {copiedKey === `fav-${fav.e164}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} E.164
                          </GlassButton>
                          <GlassButton
                            size="sm"
                            variant="danger"
                            onClick={() => void toggleFavorite(fav.e164, country)}
                            testId={`tempnumber-unfavorite-${fav.e164}`}
                          >
                            <Star className="w-3.5 h-3.5" /> Remove
                          </GlassButton>
                        </div>
                      </div>
                    </GlassCard>
                  );
                })}
              </div>
            )}
          </div>

          {/* History */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-[var(--nexus-accent)]" /> Consultation history
              </div>
              {(snapshot?.history.length || 0) > 0 && (
                <GlassButton size="sm" variant="ghost" onClick={() => void clearHistory()} testId="tempnumber-clear-history">
                  <Trash2 className="w-3.5 h-3.5" /> Clear history
                </GlassButton>
              )}
            </div>
            {(snapshot?.history.length || 0) === 0 ? (
              <EmptyStatePanel
                icon={<History className="w-5 h-5 text-[var(--text-muted)]" />}
                title="No history yet"
                description="Numbers you consult appear here (stored locally only) for one-click access."
              />
            ) : (
              <div className="space-y-2" data-testid="tempnumber-history-list">
                {snapshot!.history.slice(0, 12).map((h) => (
                  <div
                    key={h.e164}
                    className="flex flex-wrap items-center gap-3 rounded-xl glass-track border border-[var(--solid-card-border)] px-3.5 py-2.5"
                  >
                    <button className="flex items-center gap-3 flex-1 text-left" onClick={() => openInbox(h.e164, null)}>
                      <CountryFlag code={h.country_code} name={h.country_name} size="sm" />
                      <span className="font-mono text-xs font-semibold text-[var(--text-primary)] tabular-nums">{h.e164}</span>
                      <span className="text-[10.5px] text-[var(--text-muted)] truncate">
                        {h.country_name || h.country_code || ''} · viewed {h.view_count}× · last {relTime(h.last_viewed)}
                      </span>
                    </button>
                    <button
                      className={`text-sm ${favoriteByE164.has(h.e164) ? 'text-[var(--nexus-accent)]' : 'text-[var(--text-muted)] hover:text-[var(--nexus-accent)]'}`}
                      onClick={() => void toggleFavorite(h.e164, null)}
                      title={favoriteByE164.has(h.e164) ? 'Remove from favourites' : 'Add to favourites'}
                    >
                      <Star className="w-3.5 h-3.5" fill={favoriteByE164.has(h.e164) ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB: COUNTRY EXPLORER ───────────────────────────────────────── */}
      {activeTab === 'explorer' && (
        <div className="space-y-5" data-testid="tempnumber-explorer-view">
          <GlassCard className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={explorerSource}
                onChange={(e) => setExplorerSource(e.target.value)}
                className="px-3 py-2 rounded-xl bg-transparent border border-[var(--solid-card-border)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--nexus-accent)]"
                data-testid="tempnumber-source-select"
              >
                {(snapshot?.sources || [])
                  .filter((s) => s.enabled)
                  .map((s) => (
                    <option key={s.source_id} value={s.source_id}>
                      {s.display_name}
                    </option>
                  ))}
              </select>
              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
                <input
                  value={countryQuery}
                  onChange={(e) => setCountryQuery(e.target.value)}
                  placeholder="Search country (name, ISO code, +prefix)…"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-transparent border border-[var(--solid-card-border)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--nexus-accent)]"
                  data-testid="tempnumber-country-search"
                />
              </div>
              <GlassButton
                size="sm"
                variant="secondary"
                loading={countriesLoading}
                onClick={() => void loadCountries(explorerSource, true)}
                testId="tempnumber-refresh-countries"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </GlassButton>
            </div>
            <p className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
              Countries and numbers come live from the selected free public source — nothing is
              cached as fact or invented. Every inbox is public.
            </p>
            {countriesError && (
              <div className="flex items-center gap-2 text-[11px] text-[var(--status-danger-text)]">
                <AlertTriangle className="w-3.5 h-3.5" /> {countriesError}
              </div>
            )}
          </GlassCard>

          {countriesLoading && countries.length === 0 ? (
            <div className="p-8 flex items-center justify-center text-xs text-[var(--text-muted)]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin mr-2" /> Loading country coverage…
            </div>
          ) : (
            <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3" data-testid="tempnumber-country-grid">
              {filteredCountries.map((c) => (
                <button
                  key={`${c.source_id}-${c.code}`}
                  className={`rounded-2xl p-3 border text-left transition-colors space-y-1.5 ${
                    selectedCountry?.code === c.code && selectedCountry?.source_id === c.source_id
                      ? 'border-[var(--nexus-accent)] solid-surface-subtle'
                      : 'glass-track border-[var(--solid-card-border)] hover:border-[var(--nexus-accent)]'
                  }`}
                  onClick={() => {
                    setSelectedCountry(c);
                    void browseNumbers(c.source_id, c);
                  }}
                  data-testid={`tempnumber-country-${c.code}`}
                >
                  <div className="flex items-center gap-2.5">
                    <CountryFlag code={c.code} name={c.name} size="md" />
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate" title={c.name}>{c.name}</span>
                    {c.dial_code && <span className="ml-auto text-[10.5px] text-[var(--text-muted)] font-mono tabular-nums">{c.dial_code}</span>}
                  </div>
                  {c.restriction ? (
                    <div
                      className="text-[10px] text-[var(--status-warning-text)]"
                      data-testid={`tempnumber-country-restricted-${c.code}`}
                    >
                      {RESTRICTION_LABELS[c.restriction] ?? c.restriction} — no anonymous access on this source
                    </div>
                  ) : c.numbers_count > 0 && (
                    <div className="text-[10px] text-[var(--text-muted)]">{c.numbers_count} public number(s) on this source</div>
                  )}
                </button>
              ))}
              {filteredCountries.length === 0 && !countriesLoading && (
                <div className="col-span-full">
                  <EmptyStatePanel
                    icon={<Globe className="w-5 h-5 text-[var(--text-muted)]" />}
                    title="No country matches"
                    description="Try a different search or refresh the source coverage."
                  />
                </div>
              )}
            </div>
          )}

          {selectedCountry && (
            <GlassCard className="p-4 space-y-3" data-testid="tempnumber-numbers-panel">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-[var(--text-secondary)]">
                  Public numbers · {selectedCountry.name} · via {selectedCountry.source_id}
                </div>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  loading={numbersLoading}
                  onClick={() => void browseNumbers(selectedCountry.source_id, selectedCountry)}
                  testId="tempnumber-refresh-numbers"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh availability
                </GlassButton>
              </div>
              {numbersError && (
                <div className="flex items-center gap-2 text-[11px] text-[var(--status-danger-text)]">
                  <AlertTriangle className="w-3.5 h-3.5" /> {numbersError}
                </div>
              )}
              {gateSuggestion && (
                <div
                  className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--status-success-text)] p-2 rounded-xl glass-track border border-[var(--solid-card-border)]"
                  data-testid={`tempnumber-gate-suggestion-${gateSuggestion.source_id}`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>
                    {selectedCountry?.name} is listed anonymously on <b>{gateSuggestion.source_name}</b> right now — switch source?
                  </span>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void switchExplorerSource(gateSuggestion.source_id)}
                    testId={`tempnumber-gate-switch-${gateSuggestion.source_id}`}
                  >
                    Switch to {gateSuggestion.source_name}
                  </GlassButton>
                </div>
              )}
              {numbersLoading ? (
                <div className="p-5 flex items-center justify-center text-xs text-[var(--text-muted)]">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin mr-2" /> Reading the source's public listing…
                </div>
              ) : (numbers?.length || 0) === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">No numbers published on this page right now.</p>
              ) : (
                <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1" data-testid="tempnumber-numbers-grid">
                  {numbers!.map((n) => (
                    <div
                      key={`${n.source_id}-${n.e164}`}
                      className="rounded-xl glass-track border border-[var(--solid-card-border)] p-3 flex flex-wrap items-center gap-3"
                      data-testid={`tempnumber-number-${n.e164}`}
                    >
                      <button className="flex-1 min-w-[180px] text-left flex items-center gap-2.5" onClick={() => openInbox(n.e164, selectedCountry, n.source_id)}>
                        <CountryFlag code={selectedCountry.code} name={selectedCountry.name} size="sm" />
                        <div className="min-w-0">
                          <div className="font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{n.display}</div>
                          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5 truncate">
                            {n.last_activity ? `last activity: ${n.last_activity}` : 'activity unknown — open the inbox to check'}
                          </div>
                        </div>
                      </button>
                      <button
                        className={`text-sm ${favoriteByE164.has(n.e164) ? 'text-[var(--nexus-accent)]' : 'text-[var(--text-muted)] hover:text-[var(--nexus-accent)]'}`}
                        onClick={() => void toggleFavorite(n.e164, selectedCountry)}
                        title={favoriteByE164.has(n.e164) ? 'Remove from favourites' : 'Add to favourites'}
                      >
                        <Star className="w-3.5 h-3.5" fill={favoriteByE164.has(n.e164) ? 'currentColor' : 'none'} />
                      </button>
                      <GlassButton size="sm" variant="secondary" onClick={() => openInbox(n.e164, selectedCountry, n.source_id)}>
                        <Inbox className="w-3.5 h-3.5" /> Open inbox
                      </GlassButton>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </div>
      )}

      {/* ── TAB: PROVIDERS ──────────────────────────────────────────────── */}
      {activeTab === 'providers' && (
        <div className="space-y-5" data-testid="tempnumber-providers-view">
          {(snapshot?.sources || []).map((s) => {
            const badge = healthBadge(s.health);
            return (
              <GlassCard key={s.source_id} className="p-5 space-y-4" data-testid={`tempnumber-source-${s.source_id}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl glass-track border border-[var(--solid-card-border)] flex items-center justify-center">
                      {s.health === 'unreachable' ? (
                        <ShieldAlert className="w-4.5 h-4.5 text-[var(--status-danger-text)]" />
                      ) : (
                        <Globe className="w-4.5 h-4.5 text-[var(--nexus-accent)]" />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-[var(--text-primary)]">{s.display_name}</div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        access: {s.access_mode} · {s.countries_cached} countries · {s.numbers_cached} numbers cached
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={badge.label} tone={badge.tone} />
                    <StatusBadge label={s.enabled ? 'ENABLED' : 'DISABLED'} tone={s.enabled ? 'accent' : 'neutral'} />
                    <GlassButton size="sm" variant="secondary" onClick={() => void toggleSource(s)} testId={`tempnumber-source-toggle-${s.source_id}`}>
                      {s.enabled ? 'Disable' : 'Enable'}
                    </GlassButton>
                    <button
                      className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--nexus-accent)] inline-flex items-center gap-1"
                      onClick={() => openExternalUrl(s.homepage)}
                    >
                      <ExternalLink className="w-3 h-3" /> Source
                    </button>
                    <button
                      className="text-[10.5px] text-[var(--text-muted)] hover:text-[var(--nexus-accent)] inline-flex items-center gap-1"
                      onClick={() => openExternalUrl(s.terms_url)}
                    >
                      <ExternalLink className="w-3 h-3" /> Terms
                    </button>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{s.notes}</p>

                <div className="grid gap-2 text-[10.5px] text-[var(--text-muted)] md:grid-cols-4">
                  <div>last check: {s.last_check ? relTime(s.last_check) : 'never'}</div>
                  <div>last success: {s.last_success ? relTime(s.last_success) : 'never'}</div>
                  <div className="tabular-nums">
                    {typeof s.last_latency_ms === 'number'
                      ? `round-trip: ${s.last_latency_ms} ms`
                      : 'round-trip: not measured yet'}
                  </div>
                  <div className="md:col-span-1">
                    {s.last_error && (
                      <span className="text-[var(--status-danger-text)]">last error: {s.last_error}</span>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}

          <GlassCard className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
              <AlertTriangle className="w-4.5 h-4.5 text-[var(--status-warning-text)]" />
              Honest limits & source policy
            </div>
            <ul className="text-xs leading-relaxed text-[var(--text-secondary)] space-y-2 list-disc pl-5">
              <li>Everything in this module is <span className="text-[var(--text-primary)] font-semibold">100% free</span>: no rentals, no purchases, no subscriptions, no API keys, no accounts, no hidden costs — and no purchase buttons exist by design.</li>
              <li>Sources are integrated only when their robots.txt and terms permit automated reading of public pages/APIs and no login or captcha stands in the way. Sites that bot-check automated clients (sms24.me, receive-smss.com), gate automation behind paid tiers (quackr free), or gate their API behind a business request (temp-number.org) are deliberately NOT integrated.</li>
              <li>Public inboxes are shared: messages can be read by anyone and codes can be claimed by someone else first. Timestamps are approximate because the sources publish only relative times.</li>
              <li>Sources are polled politely (adaptive intervals with exponential backoff, per-source request gaps). A failing source is flagged UNREACHABLE and the other source serves the number when it knows it.</li>
              <li>If a source changes its pages or shuts down, NEXUS reports it honestly here instead of simulating data.</li>
              <li>OTP detection reuses the Temp Mail intelligence engine; links are shown with destination transparency and never opened automatically.</li>
            </ul>
          </GlassCard>
        </div>
      )}
    </div>
  );
};

/** Transparent link row: destination domain + warnings; copy-only, never auto-opened. */
const LinkRow: React.FC<{
  link: TempNumberLink;
  copiedKey: string | null;
  onCopy: (text: string, label: string, key: string) => void;
}> = ({ link, copiedKey, onCopy }) => (
  <div
    className={`flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 border text-[11px] ${
      link.is_verification
        ? 'border-[var(--nexus-accent)] solid-surface-subtle'
        : 'glass-track border-[var(--solid-card-border)]'
    }`}
  >
    <Link2 className={`w-3.5 h-3.5 shrink-0 ${link.is_verification ? 'text-[var(--nexus-accent)]' : 'text-[var(--text-muted)]'}`} />
    <span className="text-[var(--text-muted)]">
      {link.is_verification ? 'Verification' : 'Link'} →{' '}
      <span className="font-semibold text-[var(--text-primary)]">{link.destination_domain}</span>
      {link.scheme === 'http' && <span className="text-[var(--status-danger-text)]"> · insecure http</span>}
    </span>
    {link.warning && <span className="text-[var(--status-warning-text)]">⚠ {link.warning}</span>}
    <span className="flex-1" />
    <button
      className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--nexus-accent)] transition-colors"
      onClick={() => onCopy(link.url, 'Link URL', `link-${link.url}`)}
      title="Copy URL (NEXUS never opens links automatically)"
    >
      {copiedKey === `link-${link.url}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} Copy
    </button>
  </div>
);
