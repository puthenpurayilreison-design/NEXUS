/** Temp Mail page: disposable addresses, their mail, codes found in it, and the services behind them. */
import { Busy } from '../components/sea';
import { PageTitle } from '../components/PageHead';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SPRING } from '../utils/motion';
import { Showcase } from '../components/Showcase';
import { AliasScene, CodeMailScene, InboxScene } from '../components/showcaseTools';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpRight, AtSign, Check, ChevronLeft, CircleAlert, Copy, Download, FileText, Globe, Image as ImageIcon, Inbox, KeyRound, Link2,
  ListChecks, Paperclip, Plus, QrCode, RefreshCw, Search, ShieldAlert, SlidersHorizontal, Trash2, WifiOff, X,
} from 'lucide-react';
import {
  AppSettings,
  ModuleId,
  TempMailAttachmentMeta,
  TempMailDomainOption,
  TempMailExtractedLink,
  TempMailMailbox,
  TempMailMessageDetail,
  TempMailMessageSummary,
  TempMailProviderHealth,
  TempMailStateSnapshot,
} from '../types/nexus';
import {
  copyTextToClipboard,
  formatBytes,
  nexusRpc,
  openExternalUrl,
  triggerBrowserDownload,
} from '../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { AsCode } from '../components/AsCode';
import { CodeOptions } from '../components/CodeOptions';
import { useHandoff } from '../utils/handoff';
import { Win, tint } from '../components/Win';
import { Group, Pick, Row, SwitchRow } from '../components/Rows';
import { LANG } from '../utils/lang';

/** How long things stay, as each service says on its own site (providers.rs has the sources). */
const LIFE: Record<string, { mail: string; address: string }> = {
  mailtm: { mail: '7 days', address: 'Always' },
  mailgw: { mail: '7 days', address: 'Always' },
  dropmail: { mail: 'While NEXUS runs', address: 'Can be opened again' },
  guerrillamail: { mail: 'About 1 hour', address: 'Can be opened again' },
  maildrop: { mail: '24 hours without use', address: 'Always' },
  tempmailplus: { mail: '', address: 'Always' },
  tempmaillol: { mail: '1 hour', address: '1 hour' },
};
const lifeOf = (id: string) => LIFE[id.replace(/[^a-z]/gi, '').toLowerCase()] ?? { mail: '', address: '' };

type TempMailTabId = 'inbox' | 'providers';
type InboxFilterId = 'all' | 'unread' | 'otp' | 'attachments';
type ReaderViewMode = 'html' | 'text' | 'headers';

/** The sheet a mail lies on: background, words, quiet words, links. Light and dark for each family of themes. */
type Sheet = [string, string, string, string];
const SHEETS: Record<'gold' | 'classic' | 'blue', [Sheet, Sheet]> & { paper: Sheet } = {
  paper: ['#FFFFFF', '#1B1F27', '#5B6472', '#1D4ED8'],
  gold: [['#FAF6EE', '#1C160C', '#6B5B3E', '#92620A'], ['#120F0B', '#F5EFE2', '#B5A689', '#EAB308']],
  classic: [['#FFFFFF', '#1D1D1F', '#6E6E73', '#0066CC'], ['#1C1C1E', '#F5F5F7', '#A1A1A6', '#4DA3FF']],
  blue: [['#F8FAFC', '#0F172A', '#475569', '#1D4ED8'], ['#091124', '#E6EEF8', '#94A3B8', '#60A5FA']],
};

/** How bright a CSS colour is, 0–1; null when it says nothing (transparent, inherit, a name that does not exist). */
const pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
const brightness = (css: string): number | null => {
  if (!pen || !css.trim() || !CSS.supports('color', css) || /^(inherit|currentcolor|transparent|initial|unset)$/i.test(css.trim())) return null;
  pen.fillStyle = css;
  const v = String(pen.fillStyle);
  const [r, g, b, a = 1] = v[0] === '#' ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : (v.match(/[\d.]+/g) ?? []).map(Number);
  return a < 0.35 ? null : (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};
/**
 * White words whose dark box was in a part of the mail that is not kept (a style sheet, a picture) would be white on
 * white paper. They lose their colour and are read like the rest. The one-pixel lines senders hide stay hidden.
 */
const withoutLostWords = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.body.querySelectorAll<HTMLElement>('[style*="color"]').forEach((el) => {
    const ink = brightness(el.style.color);
    if (ink === null || parseFloat(el.style.fontSize) < 6) return;
    let sheet: number | null = null;
    for (let up: HTMLElement | null = el; up && sheet === null; up = up.parentElement) sheet = brightness(up.style.backgroundColor || up.getAttribute('bgcolor') || '');
    if (Math.abs(ink - (sheet ?? 1)) < 0.1) el.style.removeProperty('color');
  });
  return doc.body.innerHTML;
};

/**
 * The only script that runs in the null-origin (`sandbox="allow-scripts"`) frame of a mail: no script and no handler of the
 * mail can. It tells the page which link was clicked and how tall the sheet is, whenever that changes: at its first drawing (on
 * a slow computer long after it was read), with a picture that comes, with another width. It measures what is written, not
 * `scrollHeight`, which is never less than the frame: a frame as tall as itself plus a little grew for ever, up to 1800 pixels
 * under three lines of mail. For a mail that is itself measured in parts of its window it says so twelve times, not without an end.
 */
const IFRAME_BRIDGE_SCRIPT = `(function(){
  var width = 0, turns = 0;
  function anew(){ turns = 0; }
  document.addEventListener("click", function(e){
    var el = e.target;
    while (el && el.tagName !== "A") el = el.parentElement;
    if (el && el.getAttribute("href")) {
      e.preventDefault();
      e.stopPropagation();
      parent.postMessage({ type: "nexus_tempmail_iframe_link", href: el.getAttribute("href") }, "*");
    }
  }, true);
  document.addEventListener("load", anew, true);
  document.addEventListener("error", anew, true);
  new ResizeObserver(function(){
    var sheet = document.documentElement;
    if (sheet.clientWidth !== width) { width = sheet.clientWidth; turns = 0; }
    if (turns++ < 12) parent.postMessage({ type: "nexus_tempmail_iframe_height", height: Math.ceil(sheet.getBoundingClientRect().height) }, "*");
  }).observe(document.documentElement);
})();`;

/** Its fingerprint. The same value stands in `nexus-host/build.rs`, because the frame inherits the policy of the page. Where the two differ from the script it does not run, and `qa/pages.mjs` finds a mail that never tells its height. */
const IFRAME_BRIDGE_SHA256 = 'sha256-K5ek1NJnjJ8RUOST/HIEehyPogI53Xr66SB71wcmopU=';

/** The tallest sheet of a mail. A longer one scrolls in its own box: nobody's mail may make a page without an end. */
const TALLEST_MAIL = 12_000;

/** What a person can make of it; the words of the server stay in the tip. */
const plainly = (e: string): string => /429|rate|too many/i.test(e) ? 'It asks to slow down. NEXUS tries it again later.' : /key|account|401|403/i.test(e) ? 'It does not let NEXUS in at the moment.' : 'It did not answer the last time. NEXUS uses another one.';

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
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

interface Props {
  settings: AppSettings;
  onNavigate?: (mod: ModuleId) => void;
  onCopySensitive?: (text: string, label: string) => void;
  onSettings: (s: AppSettings) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TempMail: React.FC<Props> = ({
  settings,
  onCopySensitive,
  onSettings,
  notify,
}) => {
  const [asCode, setAsCode] = useState<string | null>(null);
  const wantedUntil = useRef(0);
  const [activeTab, setActiveTab] = useState<TempMailTabId>('inbox');
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  // Backend state snapshot
  const [activeMailbox, setActiveMailbox] = useState<TempMailMailbox | null>(null);
  const [mailboxes, setMailboxes] = useState<TempMailMailbox[]>([]);
  const [messages, setMessages] = useState<TempMailMessageSummary[]>([]);
  const [providers, setProviders] = useState<TempMailProviderHealth[]>([]);
  const [domains, setDomains] = useState<TempMailDomainOption[]>([]);
  
  // Mailbox generator controls
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>('auto');
  const [selectedDomain, setSelectedDomain] = useState<string>('');
  const [customUsername, setCustomUsername] = useState<string>('');
  const [allowPublicMaildrop, setAllowPublicMaildrop] = useState<boolean>(false);
  const [creatingMailbox, setCreatingMailbox] = useState<boolean>(false);

  // Sync & adaptive polling state
  const [syncing, setSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  /** The addresses that are being looked at now. One at a time for all of them left the one just opened without its mail. */
  const inFlightSyncRef = useRef(new Map<string, Promise<void>>());
  const lastActivityTsRef = useRef<number>(Date.now());

  // Inbox filtering & selected message detail
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [inboxFilter, setInboxFilter] = useState<InboxFilterId>('all');
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [messageDetail, setMessageDetail] = useState<TempMailMessageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [readerMode, setReaderMode] = useState<ReaderViewMode>('html');
  const [allowRemoteImages, setAllowRemoteImages] = useState<boolean>(false);
  const [iframeHeight, setIframeHeight] = useState<number>(280);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Link inspection modal (never auto-opens external links!)
  const [inspectedLink, setInspectedLink] = useState<TempMailExtractedLink | null>(null);

  // Mailbox deletion modal (distinguishes local history removal vs remote account purge)
  const [deleteTargetMailbox, setDeleteTargetMailbox] = useState<TempMailMailbox | null>(null);
  const [deletingMailboxBusy, setDeletingMailboxBusy] = useState<boolean>(false);

  // r18: multi-select bulk removal in Session History (local removal only;
  // remote purge stays a deliberate per-mailbox action through its own modal).
  const [historySelection, setHistorySelection] = useState<Set<string>>(new Set());
  const [bulkDeletingHistory, setBulkDeletingHistory] = useState<boolean>(false);

  //Attachment download busy tracking
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);

  const [refreshingProviders, setRefreshingProviders] = useState<boolean>(false);
  const [lolApiKey, setLolApiKey] = useState<string>('');
  const [savingLolKey, setSavingLolKey] = useState<boolean>(false);

  // Copy feedback states (with guaranteed timer cleanup on unmount)
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const markCopied = useCallback(
    async (key: string, text: string, label: string, sensitive = false) => {
      if (sensitive && onCopySensitive) {
        onCopySensitive(text, label);
      } else {
        if (!(await copyTextToClipboard(text))) return notify(`${label} not copied. Select it and copy it by hand.`, 'error');
        notify(`${label} copied.`, 'success');
      }
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    },
    [notify, onCopySensitive]
  );

  /** Several things ask for the whole state, sometimes together: only the last answer is the state of now. */
  const stateTurn = useRef(0);
  const stateRun = useRef<Promise<void>>(Promise.resolve());
  const readState = useCallback(
    async (refreshCatalog: boolean) => {
      const mine = (stateTurn.current += 1);
      setBootError(null);
      try {
        const snap = await nexusRpc<TempMailStateSnapshot>('tempmail_get_state', {
          refresh_providers: refreshCatalog,
        });
        if (mine !== stateTurn.current) return;
        setActiveMailbox(snap.active_mailbox);
        setMailboxes(snap.mailboxes);
        setMessages(snap.messages);
        setProviders(snap.providers);
        setDomains(snap.domains);
      } catch (err: unknown) {
        if (mine === stateTurn.current) setBootError(err instanceof Error ? err.message : 'Temp Mail did not start.');
      } finally {
        if (mine === stateTurn.current) setBootLoading(false);
      }
    },
    []
  );
  /** Whoever waits for the state waits for the newest one. */
  const loadInitialState = useCallback(
    async (refreshCatalog = false) => {
      let run = (stateRun.current = readState(refreshCatalog));
      for (await run; run !== stateRun.current; await run) run = stateRun.current;
    },
    [readState]
  );

  useEffect(() => {
    loadInitialState(false);
  }, [loadInitialState]);

  const openIdRef = useRef<string | null>(null);
  openIdRef.current = activeMailbox?.id ?? null;
  const lookAt = useCallback(
    async (mailboxId: string, quiet: boolean) => {
      try {
        const res = await nexusRpc<{
          mailbox: TempMailMailbox;
          messages: TempMailMessageSummary[];
          new_messages: TempMailMessageSummary[];
          synced_at: string;
        }>('tempmail_sync_mailbox', { mailbox_id: mailboxId });

        setMailboxes((prev) =>
          prev.map((m) => (m.id === res.mailbox.id ? res.mailbox : m))
        );
        // The answer for an address that is not open any more used to take the place of the one that is.
        if (openIdRef.current !== mailboxId) return;
        setActiveMailbox(res.mailbox);
        setMessages(res.messages);
        setLastSyncedAt(Date.now());

        if (res.new_messages.length > 0) {
          // Told by the island, on every page (island/codes.ts).
          lastActivityTsRef.current = Date.now();
        }
      } catch (err: unknown) {
        // Refresh local state so degraded/expired badge reflects honest status
        nexusRpc<TempMailStateSnapshot>('tempmail_get_state', {
          refresh_providers: false,
        })
          .then((snap) => {
            if (openIdRef.current !== mailboxId) return;
            setActiveMailbox(snap.active_mailbox);
            setMailboxes(snap.mailboxes);
          })
          .catch(() => {});
        if (!quiet) {
          notify(
            err instanceof Error ? err.message : 'The service did not answer.',
            'error'
          );
        }
      }
    },
    [notify]
  );
  const syncActiveMailbox = useCallback(
    async (mailboxId: string, quiet = true) => {
      if (!quiet) setSyncing(true);
      const all = inFlightSyncRef.current;
      // Already looking there: "Check now" waits for that answer instead of doing nothing.
      const now = all.get(mailboxId) ?? lookAt(mailboxId, quiet).finally(() => all.delete(mailboxId));
      all.set(mailboxId, now);
      await now;
      if (!quiet) setSyncing(false);
    },
    [lookAt]
  );

  // Trigger initial sync when an active mailbox is loaded
  useEffect(() => {
    if (activeMailbox?.id) {
      syncActiveMailbox(activeMailbox.id, true);
    }
  }, [activeMailbox?.id, syncActiveMailbox]);

  // Real-time WebSocket push listener (`Mercure SSE` & `IMAP IDLE` events from Rust)
  useEffect(() => {
    const onWsPush = (ev: Event) => {
      const custom = ev as CustomEvent<{
        event?: string;
        payload?: { mailbox_id?: string };
      }>;
      const detail = custom.detail;
      if (!detail) return;
      if (detail.event === 'new_messages' || detail.event === 'mailbox_switched') {
        // Not when a certain mail is being opened: it is in the address that was just switched to.
        if (detail.event === 'mailbox_switched' && Date.now() > wantedUntil.current) {
          setSelectedMessageId(null);
          setMessageDetail(null);
        }
        loadInitialState(false);
      }
    };
    window.addEventListener('nexus:tempmail-event', onWsPush);
    return () => window.removeEventListener('nexus:tempmail-event', onWsPush);
  }, [loadInitialState]);

  const activeMailboxId = activeMailbox?.id ?? null;
  const activeMailboxStatus = activeMailbox?.status ?? null;
  const activeMailboxRealtime = activeMailbox?.realtime_mode ?? null;

  // Adaptive non-overlapping polling schedule (scales back when real-time push is active or idle)
  useEffect(() => {
    if (!activeMailboxId || activeMailboxStatus === 'expired') return;

    let timerId: number | null = null;
    let cancelled = false;

    const computeNextIntervalMs = (): number => {
      // When Mercure SSE or IMAP IDLE push is active, only run a light safety reconciliation poll
      if (
        activeMailboxRealtime === 'mercure_sse' ||
        activeMailboxRealtime === 'imap_idle'
      ) {
        return 25_000;
      }
      const idleMs = Date.now() - lastActivityTsRef.current;
      let base = 5_000;
      if (idleMs > 10 * 60_000) {
        base = 24_000;
      } else if (idleMs > 2 * 60_000) {
        base = 10_000;
      }
      // Jitter (+0..900ms) avoids synchronized bursts
      return base + Math.floor((Date.now() % 9) * 100);
    };

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(async () => {
        if (cancelled) return;
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          await syncActiveMailbox(activeMailboxId, true);
        }
        scheduleNext();
      }, computeNextIntervalMs());
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeMailboxId, activeMailboxStatus, activeMailboxRealtime, syncActiveMailbox]);

  // Listen for sandboxed iframe height & link click relays
  useEffect(() => {
    const handleIframeMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'nexus_tempmail_iframe_height' && typeof data.height === 'number') {
        // Two pixels more: at 125% Windows rounds the frame down, and a sheet one pixel short gets a scroll bar.
        setIframeHeight(Math.min(Math.max(data.height + 2, 140), TALLEST_MAIL));
      } else if (data.type === 'nexus_tempmail_iframe_link' && typeof data.href === 'string') {
        const rawHref = data.href.trim();
        try {
          const parsed = new URL(rawHref);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            const existing = messageDetail?.all_links.find((l) => l.url === rawHref);
            const hostLower = parsed.hostname.toLowerCase();
            const warnings: string[] = [];
            if (parsed.protocol === 'http:') {
              warnings.push('The connection is not encrypted');
            }
            if (parsed.username || parsed.password) {
              warnings.push('The address hides where it goes (it contains an @)');
            }
            if (
              hostLower === 'localhost' ||
              hostLower.endsWith('.localhost') ||
              hostLower.endsWith('.local') ||
              hostLower === '127.0.0.1' ||
              hostLower === '0.0.0.0' ||
              hostLower === '[::1]'
            ) {
              warnings.push('It points to this computer or to your own network');
            }
            setInspectedLink(
              existing || {
                url: parsed.toString(),
                destination_domain: hostLower,
                anchor_text: hostLower,
                is_verification: false,
                scheme: parsed.protocol.replace(':', ''),
                is_unencrypted_http: parsed.protocol === 'http:',
                warning: warnings.length > 0 ? warnings.join(' • ') : null,
              }
            );
          }
        } catch {
          // Ignore malformed non-URL
        }
      }
    };
    window.addEventListener('message', handleIframeMessage);
    return () => window.removeEventListener('message', handleIframeMessage);
  }, [messageDetail]);

  /** An address that is copied is about to be used: from now on the engine looks for what arrives there. */
  const copyAddress = (key: string, m: TempMailMailbox) => {
    void markCopied(key, m.address, 'Address');
    void nexusRpc('tempmail_watch', { mailbox_id: m.id }).catch(() => undefined);
  };

  const selectedMessageReqRef = useRef<number>(0);
  const handleCloseMessage = useCallback(() => {
    // One that is still coming does not open any more.
    selectedMessageReqRef.current += 1;
    setLoadingDetail(false);
    setSelectedMessageId(null);
    setMessageDetail(null);
  }, []);
  // The mail of an address that is not open any more, or was removed, goes with it.
  useEffect(() => {
    if (messageDetail && messageDetail.summary.mailbox_id !== activeMailboxId) handleCloseMessage();
  }, [messageDetail, activeMailboxId, handleCloseMessage]);

  // Open full message detail when user selects an inbox row
  const handleSelectMessage = useCallback(
    async (msgId: string) => {
      const reqSeq = ++selectedMessageReqRef.current;
      setSelectedMessageId(msgId);
      setAllowRemoteImages(false);
      setLoadingDetail(true);
      lastActivityTsRef.current = Date.now();
      try {
        const detail = await nexusRpc<TempMailMessageDetail>('tempmail_get_message', {
          message_id: msgId,
        });
        if (selectedMessageReqRef.current !== reqSeq) return;
        setMessageDetail(detail);
        setReaderMode(detail.security_report.had_html ? 'html' : 'text');
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === msgId ? { ...m, is_read: true } : m));
          const nextUnread = next.filter((m) => !m.is_read).length;
          setActiveMailbox((cur) =>
            cur && cur.id === detail.summary.mailbox_id
              ? { ...cur, unread_count: nextUnread }
              : cur
          );
          setMailboxes((list) =>
            list.map((mbx) =>
              mbx.id === detail.summary.mailbox_id
                ? { ...mbx, unread_count: nextUnread }
                : mbx
            )
          );
          return next;
        });
      } catch (err: unknown) {
        if (selectedMessageReqRef.current === reqSeq) {
          // Nothing is chosen that is not shown: the list said one mail and the reader another.
          handleCloseMessage();
          notify(
            err instanceof Error ? err.message : 'This mail did not open.',
            'error'
          );
        }
      } finally {
        if (selectedMessageReqRef.current === reqSeq) {
          setLoadingDetail(false);
        }
      }
    },
    [notify, handleCloseMessage]
  );

  // "Open the mail" in the island: the address it came to, then the mail.
  useHandoff('tempmail', (h) => {
    const [boxId, id] = (h.intent?.startsWith('show:') ? h.intent.slice(5) : '').split('/');
    if (!id) return;
    wantedUntil.current = Date.now() + 4000;
    setActiveTab('inbox');
    void nexusRpc('tempmail_switch_mailbox', { mailbox_id: boxId }).then(() => loadInitialState(false)).then(() => handleSelectMessage(id)).catch(() => notify('This mail is not there any more.', 'info'));
  });

  // Filter domains matching selected provider
  const filteredDomainOptions = useMemo(() => {
    return domains.filter((d) => {
      if (
        d.is_public_inbox &&
        !allowPublicMaildrop &&
        selectedProvider !== 'maildrop' &&
        selectedProvider !== 'tempmail_plus'
      ) {
        return false;
      }
      if (selectedProvider === 'auto') return true;
      return d.provider_id === selectedProvider;
    });
  }, [domains, selectedProvider, allowPublicMaildrop]);

  // Blocklist Radar state of the ACTIVE mailbox domain (advisory only)
  const activeDomainRadar = useMemo(() => {
    if (!activeMailbox) return { known: false, listed: false, expiresAt: null as string | null };
    const hit = domains.find(
      (d) => d.domain.toLowerCase() === activeMailbox.domain.toLowerCase(),
    );
    if (!hit) return { known: false, listed: false, expiresAt: null as string | null };
    return { known: true, listed: hit.radar_listed, expiresAt: hit.expires_at };
  }, [activeMailbox, domains]);

  // Privacy-preserving heads-up: a GitHub security/account email landed in this mailbox
  const hasGitHubSecurityEmail = useMemo(
    () =>
      messages.some((m) => {
        const from = (m.from_address || '').toLowerCase();
        const subject = (m.subject || '').toLowerCase();
        return from.includes('github.com') || subject.includes('github');
      }),
    [messages],
  );

  // ESC closes the open email detail (never a modal — modals own their own ESC)
  useEffect(() => {
    if (!selectedMessageId && !messageDetail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Modal layers take precedence; the detail view closes only when none is open
      if (inspectedLink || deleteTargetMailbox || generatorOpen || tidyOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      handleCloseMessage();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedMessageId, messageDetail, inspectedLink, deleteTargetMailbox, generatorOpen, tidyOpen, handleCloseMessage]);

  // Check whether custom username is supported for the current generator selection
  const customUsernameCapability = useMemo(() => {
    if (selectedDomain) {
      const domObj = domains.find((d) => d.domain === selectedDomain);
      if (domObj && !domObj.supports_custom_username) {
        return {
          supported: false,
          reason: `${domObj.provider_name} chooses the name itself.`,
        };
      }
    }
    if (selectedProvider === 'dropmail') {
      return {
        supported: false,
        reason: 'DropMail chooses the name itself.',
      };
    }
    if (selectedProvider === 'temp_mail_io') {
      return {
        supported: false,
        reason: 'Temp-Mail.io chooses the name itself.',
      };
    }
    return { supported: true, reason: null };
  }, [selectedProvider, selectedDomain, domains]);

  const handleCreateMailbox = useCallback(
    async (quickRandom = false) => {
      if (creatingMailbox) return;
      setCreatingMailbox(true);
      lastActivityTsRef.current = Date.now();
      try {
        const res = await nexusRpc<{
          mailbox: TempMailMailbox;
          used_fallback: boolean;
          fallback_notice: string | null;
        }>('tempmail_create_mailbox', {
          provider_id: quickRandom ? 'auto' : selectedProvider,
          domain: quickRandom || !selectedDomain ? null : selectedDomain,
          custom_username:
            quickRandom || !customUsernameCapability.supported || !customUsername.trim()
              ? null
              : customUsername.trim(),
          allow_public_inbox: allowPublicMaildrop || selectedProvider === 'maildrop',
        });

        setActiveMailbox(res.mailbox);
        setMailboxes((prev) => [
          res.mailbox,
          ...prev.filter((m) => m.id !== res.mailbox.id).map((m) => ({ ...m, is_active: false })),
        ]);
        setMessages([]);
        setSelectedMessageId(null);
        setMessageDetail(null);
        setCustomUsername('');
        setGeneratorOpen(false);
        setActiveTab('inbox');

        if (res.used_fallback && res.fallback_notice) {
          notify(res.fallback_notice, 'info');
        } else {
          notify(`${res.mailbox.address} is ready.`, 'success');
        }
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'No address could be created.',
          'error'
        );
      } finally {
        setCreatingMailbox(false);
      }
    },
    [
      creatingMailbox,
      selectedProvider,
      selectedDomain,
      customUsername,
      customUsernameCapability.supported,
      allowPublicMaildrop,
      notify,
    ]
  );

  const handleSwitchMailbox = useCallback(
    async (mbxId: string) => {
      lastActivityTsRef.current = Date.now();
      try {
        const res = await nexusRpc<{
          mailbox: TempMailMailbox;
          messages: TempMailMessageSummary[];
        }>('tempmail_switch_mailbox', { mailbox_id: mbxId });
        setActiveMailbox(res.mailbox);
        setMailboxes((prev) =>
          prev.map((m) => ({ ...m, is_active: m.id === res.mailbox.id }))
        );
        setMessages(res.messages);
        handleCloseMessage();
        setActiveTab('inbox');
        void syncActiveMailbox(res.mailbox.id, true);
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'This address did not open.',
          'error'
        );
      }
    },
    [notify, syncActiveMailbox, handleCloseMessage]
  );

  const handleDeleteMessage = useCallback(
    async (msgId: string) => {
      try {
        const res = await nexusRpc<{
          deleted: boolean;
          remote_deleted: boolean;
          mailbox: TempMailMailbox;
        }>('tempmail_delete_message', { message_id: msgId });
        setMessages((prev) => prev.filter((m) => m.id !== msgId));
        setActiveMailbox(res.mailbox);
        setMailboxes((prev) =>
          prev.map((m) => (m.id === res.mailbox.id ? res.mailbox : m))
        );
        if (selectedMessageId === msgId) {
          setSelectedMessageId(null);
          setMessageDetail(null);
        }
        notify(
          res.remote_deleted
            ? 'Mail deleted.'
            : 'Mail removed from NEXUS.',
          'info'
        );
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'This mail was not deleted.',
          'error'
        );
      }
    },
    [selectedMessageId, notify]
  );

  const executeDeleteMailbox = useCallback(
    async (deleteRemote: boolean) => {
      if (!deleteTargetMailbox || deletingMailboxBusy) return;
      setDeletingMailboxBusy(true);
      try {
        const res = await nexusRpc<{
          removed_locally: boolean;
          remote_deleted: boolean;
          remote_note: string;
          next_active_mailbox_id: string | null;
        }>('tempmail_delete_mailbox', {
          mailbox_id: deleteTargetMailbox.id,
          delete_remote: deleteRemote,
        });
        setDeleteTargetMailbox(null);
        if (selectedMessageId && activeMailbox?.id === deleteTargetMailbox.id) {
          setSelectedMessageId(null);
          setMessageDetail(null);
        }
        await loadInitialState(false);
        notify(res.remote_note, 'info');
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'The address was not removed.',
          'error'
        );
      } finally {
        setDeletingMailboxBusy(false);
      }
    },
    [deleteTargetMailbox, deletingMailboxBusy, selectedMessageId, activeMailbox?.id, loadInitialState, notify]
  );

  const toggleHistorySelect = useCallback((id: string) => {
    setHistorySelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleHistorySelectAll = useCallback(() => {
    setHistorySelection((prev) => {
      if (prev.size === mailboxes.length && mailboxes.length > 0) return new Set();
      return new Set(mailboxes.map((mb) => mb.id));
    });
  }, [mailboxes]);

  const executeBulkDeleteHistory = useCallback(async () => {
    if (historySelection.size === 0 || bulkDeletingHistory) return;
    setBulkDeletingHistory(true);
    let removed = 0;
    let failed = 0;
    // Sequential (never parallel): honors provider pacing and keeps
    // local SQLite writes serialized.
    for (const id of historySelection) {
      try {
        await nexusRpc('tempmail_delete_mailbox', { mailbox_id: id, delete_remote: false });
        removed += 1;
      } catch {
        failed += 1;
      }
    }
    setHistorySelection(new Set());
    await loadInitialState(false);
    notify(
      failed === 0
        ? removed === 1 ? '1 address removed.' : `${removed} addresses removed.`
        : `${removed} removed, ${failed} did not work.`,
      failed === 0 ? 'success' : 'error'
    );
    setBulkDeletingHistory(false);
  }, [historySelection, bulkDeletingHistory, loadInitialState, notify]);

  const handleDownloadAttachment = useCallback(
    async (att: TempMailAttachmentMeta) => {
      if (!messageDetail || downloadingAttId) return;
      setDownloadingAttId(att.id);
      try {
        const res = await nexusRpc<{
          saved_path: string;
          filename: string;
          size_bytes: number;
          is_dangerous_executable: boolean;
        }>('tempmail_download_attachment', {
          message_id: messageDetail.summary.id,
          attachment_id: att.id,
        });
        triggerBrowserDownload(res.saved_path, res.filename);
        notify(
          res.is_dangerous_executable
            ? `${res.filename} is a program. Open it only if you trust who sent it.`
            : `${res.filename} saved.`,
          res.is_dangerous_executable ? 'info' : 'success'
        );
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'The file was not saved.',
          'error'
        );
      } finally {
        setDownloadingAttId(null);
      }
    },
    [messageDetail, downloadingAttId, notify]
  );

  const handleRefreshProviders = useCallback(async () => {
    if (refreshingProviders) return;
    setRefreshingProviders(true);
    try {
      const res = await nexusRpc<{
        providers: TempMailProviderHealth[];
        domains: TempMailDomainOption[];
      }>('tempmail_refresh_providers');
      setProviders(res.providers);
      setDomains(res.domains);
      // Opportunistic weekly Blocklist Radar refresh (failure is advisory-only)
      try {
        await nexusRpc<{ refreshed: boolean }>('tempmail_refresh_blocklist', {
          force: false,
        });
      } catch {
        /* embedded snapshot keeps working offline */
      }
      notify('Services checked.', 'success');
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : 'The services were not checked.',
        'error'
      );
    } finally {
      setRefreshingProviders(false);
    }
  }, [refreshingProviders, notify]);

  const handleSaveLolKey = useCallback(
    async (clear = false) => {
      if (savingLolKey) return;
      setSavingLolKey(true);
      try {
        const key = clear ? '' : lolApiKey.trim();
        const res = await nexusRpc<{
          provider_id: string;
          stored: boolean;
          backend: string;
        }>('tempmail_set_provider_api_key', {
          provider_id: 'tempmail_lol',
          api_key: key,
        });
        if (res.stored) {
          notify('Key saved.', 'success');
        } else {
          notify('Key removed.', 'success');
        }
        setLolApiKey('');
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'The key was not saved.',
          'error',
        );
      } finally {
        setSavingLolKey(false);
      }
    },
    [savingLolKey, lolApiKey, notify],
  );

  // Filtered inbox list
  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (inboxFilter === 'unread' && m.is_read) return false;
      if (inboxFilter === 'otp' && !m.top_otp && !m.has_verification_link) return false;
      if (inboxFilter === 'attachments' && !m.has_attachments) return false;
      if (!q) return true;
      return (
        m.subject.toLowerCase().includes(q) ||
        m.from_name.toLowerCase().includes(q) ||
        m.from_address.toLowerCase().includes(q) ||
        m.preview.toLowerCase().includes(q) ||
        (m.top_otp?.code.toLowerCase().includes(q) ?? false)
      );
    });
  }, [messages, inboxFilter, searchQuery]);

  // Build isolated theme-harmonized srcDoc for sandboxed email HTML reader
  const sandboxedSrcDoc = useMemo(() => {
    if (!messageDetail) return '';
    const kept = allowRemoteImages
      ? messageDetail.sanitized_html_images_allowed
      : messageDetail.sanitized_html_blocked;

    // A mail that brings its own colours was made for white paper: dark grey words, white boxes. On a dark sheet they
    // disappeared one into the other. It gets its paper; one without colours takes those of NEXUS.
    const own = /[\s;"'](?:color|background(?:-color)?)\s*:|\sbgcolor\s*=/i.test(kept);
    const htmlPayload = own ? withoutLostWords(kept) : kept;
    const isLight = own || settings.theme === 'light';
    const [bgHex, fgHex, mutedHex, linkHex] = own ? SHEETS.paper : SHEETS[settings.theme_id === 'gold' || settings.theme_id === 'classic' ? settings.theme_id : 'blue'][isLight ? 0 : 1];
    const borderHex = isLight ? 'rgba(15,23,42,0.14)' : 'rgba(148,163,184,0.22)';
    const imgSrcPolicy = allowRemoteImages ? 'img-src https: http: data:;' : 'img-src data:;';

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src '${IFRAME_BRIDGE_SHA256}'; style-src 'unsafe-inline'; ${imgSrcPolicy} font-src 'none'; connect-src 'none'; form-action 'none'; frame-src 'none';">
<style>
  html, body {
    margin: 0;
    padding: 14px 16px;
    background: ${bgHex};
    color: ${fgHex};
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    font-size: 13.5px;
    line-height: 1.6;
    word-break: break-word;
    overflow-x: auto;
  }
  a { color: ${linkHex}; text-decoration: underline; cursor: pointer; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    background: rgba(128,128,128,0.12);
    padding: 2px 5px;
    border-radius: 5px;
  }
  blockquote {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid ${borderHex};
    color: ${mutedHex};
  }
  table { max-width: 100%; border-collapse: collapse; }
  img { max-width: 100%; height: auto; border-radius: 6px; }
  .nexus-blocked-img {
    display: inline-block;
    margin: 4px 0;
    padding: 4px 9px;
    font-size: 11.5px;
    border-radius: 6px;
    border: 1px dashed ${borderHex};
    color: ${mutedHex};
  }
</style>
</head>
<body>
${htmlPayload}
<script>${IFRAME_BRIDGE_SCRIPT}</script>
</body>
</html>`;
  }, [messageDetail, allowRemoteImages, settings.theme, settings.theme_id]);

  const still = isMotionDisabled();
  const mail = messageDetail;
  const box = activeMailbox;
  const codes = messages.filter((m) => m.top_otp || m.has_verification_link).length;
  const files = messages.filter((m) => m.has_attachments).length;
  const unread = messages.filter((m) => !m.is_read).length;
  const lastCode = messages.find((m) => m.top_otp) ?? null;
  const life = lifeOf(box?.provider_id ?? '');
  const filters = (
    [
      { id: 'all', label: 'All', n: messages.length },
      { id: 'unread', label: 'Unread', n: unread },
      { id: 'otp', label: 'Codes', n: codes },
      { id: 'attachments', label: 'Files', n: files },
    ] as { id: InboxFilterId; label: string; n: number }[]
  ).filter((f) => f.id === 'all' || f.n > 0 || f.id === inboxFilter);
  const copyIcon = (key: string, size = 16) => (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={copiedKey === key ? 'yes' : 'no'} className="tm-swap" initial={still ? false : { scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={still ? undefined : { scale: 0.5, opacity: 0 }} transition={{ duration: still ? 0 : 0.11 }}>
        {copiedKey === key ? <Check size={size} /> : <Copy size={size} />}
      </motion.span>
    </AnimatePresence>
  );

  const shell = (children: React.ReactNode, notices?: React.ReactNode) => (
    <Win
      left={!bootLoading && !bootError && (
        <SegmentedGlassBar<TempMailTabId>
          layoutId="tempmail-top-tabs"
          size="sm"
          ariaLabel="What to show"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { id: 'inbox', label: 'Mail', badge: box?.unread_count || undefined, testId: 'tempmail-tab-inbox' },
            { id: 'providers', label: 'Options', testId: 'tempmail-tab-providers' },
          ]}
        />
      )}
      middle={
        <>
          <PageTitle id="tempmail" className={activeTab === 'inbox' && box ? 'sr-only' : undefined} />
          {activeTab === 'inbox' && box && (
            <div className="tm-url" data-testid="tempmail-hero-card" data-state={box.status}>
              <i title={box.status === 'active' ? 'This address works' : 'This address does not answer'} />
              <div>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.code key={box.id} data-testid="tempmail-active-address" initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={still ? undefined : { opacity: 0, y: -14 }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}>
                    {box.address}
                  </motion.code>
                </AnimatePresence>
                <small>{box.status === 'active' ? (box.realtime_mode === 'adaptive_poll' ? 'Looks for new mail by itself, also while you are elsewhere' : 'New mail appears at once, also while you are elsewhere') : box.status === 'expired' ? 'This address has ended' : 'The service does not answer, NEXUS keeps trying'}</small>
              </div>
              <button type="button" className="nx-icon-btn tm-sync" aria-label="Check now" title={lastSyncedAt ? `Checked ${formatRelativeTime(new Date(lastSyncedAt).toISOString()).toLowerCase()}` : 'Check now'} data-testid="tempmail-sync-btn" disabled={syncing} data-busy={syncing || undefined} onClick={() => { lastActivityTsRef.current = Date.now(); void syncActiveMailbox(box.id, false); }}>
                <RefreshCw size={16} />
              </button>
              <button type="button" className="tm-url-copy" data-testid="tempmail-copy-address-btn" onClick={() => copyAddress('hero-addr', box)}>
                {copyIcon('hero-addr', 15)} {copiedKey === 'hero-addr' ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </>
      }
      right={!bootLoading && !bootError && mailboxes.length > 0 && (
        <>
          <button type="button" className="nx-win-do" data-testid="tempmail-new-random-btn" disabled={creatingMailbox} onClick={() => handleCreateMailbox(true)}>
            {creatingMailbox ? <Busy size={16} /> : <Plus size={16} />} <span>New address</span>
          </button>
          <ActionMenu
            label="More for Temp Mail"
            testId="tempmail-more"
            actions={[
              { id: 'own', label: 'Choose the address', icon: SlidersHorizontal, run: () => setGeneratorOpen(true) },
              ...(box ? [{ id: 'code', label: 'Type it on the phone', icon: QrCode, run: () => setAsCode(box.address) }] : []),
              ...(box ? [{ id: 'drop', label: 'Remove this address', icon: Trash2, danger: true, apart: true, run: () => setDeleteTargetMailbox(box) }] : []),
              { id: 'tidy', label: 'Remove several addresses', icon: ListChecks, run: () => { setHistorySelection(new Set()); setTidyOpen(true); } },
            ]}
          />
        </>
      )}
      notices={notices}
    >
      {children}
    </Win>
  );

  if (bootLoading || bootError) {
    return (
      <div className="fw" data-testid={bootError ? 'tempmail-error-view' : 'tempmail-loading-view'}>
        {/* Inside the window: below it, the reason and "Try again" were under the edge of the screen. */}
        {shell(
        <section className="tm-start" aria-busy={!bootError}>
          {bootError ? (
            <>
              <i className="tm-art"><CircleAlert size={34} /></i>
              <h3>Temp Mail did not start</h3>
              <p>{bootError}</p>
              <GlassButton variant="primary" onClick={() => { setBootLoading(true); void loadInitialState(true); }}>Try again</GlassButton>
            </>
          ) : (
            <>
              <Busy size={26} />
              <p>Looking for your addresses</p>
            </>
          )}
        </section>,
        )}
      </div>
    );
  }

  return (
    <div className="fw" data-testid="tempmail-module-root">
      {shell(
        activeTab === 'providers' ? (
        <div className="tm-services" data-testid="tempmail-providers-view">
          <CodeOptions settings={settings} onSettings={onSettings} notify={notify} />
          <Group
            title="Services"
            end={<button type="button" className="rw-btn" disabled={refreshingProviders} data-testid="tempmail-refresh-providers-btn" onClick={() => void handleRefreshProviders()}><RefreshCw size={14} className={refreshingProviders ? 'animate-spin' : ''} /> Check</button>}
            note="When one does not answer, NEXUS takes the next. No throwaway address is accepted everywhere: sites keep lists of them, and the lists grow."
          >
            {providers.map((p) => (
              <div key={p.provider_id} data-testid={`tempmail-provider-card-${p.provider_id}`} className="rw-row">
                <i className="tm-dot" data-state={p.circuit_state === 'open' ? 'wait' : p.healthy ? 'good' : 'idle'} />
                <div className="rw-text">
                  <strong>{p.display_name}</strong>
                  <small>
                    {p.capabilities.retention_summary}
                    {p.capabilities.is_public_inbox ? ' Anyone can read it.' : ''}
                    {p.radar_status === 'listed' ? ' Often refused by sites.' : p.radar_status === 'partial' ? ' Sometimes refused by sites.' : ''}
                  </small>
                  {p.last_error && <small data-tone="warn" title={p.last_error}>{plainly(p.last_error)}</small>}
                </div>
                <span className="tm-ping">{p.circuit_state === 'open' ? `again in ${p.cooldown_remaining_secs} s` : p.latency_ms !== null ? `${p.latency_ms} ms` : 'not used yet'}</span>
              </div>
            ))}
          </Group>
          <Group title="TempMail.lol" note="Optional. With a key from a free account, NEXUS can also use this service. The key is kept in the password store of the system.">
            <Row title="Key" stack>
              <form className="rw-path" data-testid="tempmail-lol-key-section" onSubmit={(e) => { e.preventDefault(); if (lolApiKey.trim()) void handleSaveLolKey(false); }}>
                <input type="password" autoComplete="off" data-testid="tempmail-lol-key-input" aria-label="TempMail.lol key" value={lolApiKey} onChange={(e) => setLolApiKey(e.target.value)} />
                <button type="submit" className="rw-btn" disabled={savingLolKey || !lolApiKey.trim()} data-testid="tempmail-lol-key-save-btn">Save</button>
                <button type="button" className="rw-btn" disabled={savingLolKey} onClick={() => void handleSaveLolKey(true)}>Remove</button>
              </form>
            </Row>
          </Group>
        </div>
        ) : !box ? (
        <section className="tm-start" data-testid="tempmail-hero-card">
          <i className="tm-art"><AtSign size={38} /></i>
          <h3>Sign up without your real address</h3>
          <p>NEXUS gets you a working address. The mail that arrives shows up here, and codes are ready to copy.</p>
          <div>
            <GlassButton variant="primary" size="lg" loading={creatingMailbox} onClick={() => handleCreateMailbox(true)} testId="tempmail-quick-create-btn">Get an address</GlassButton>
            <GlassButton size="lg" onClick={() => setGeneratorOpen(true)} testId="tempmail-customize-toggle-btn">Choose it yourself</GlassButton>
          </div>
          <div className="tm-show">
            <Showcase
              label="What Temp Mail does"
              testId="tempmail-showcase"
              items={[
                { id: 'alias', title: 'An address in a second', text: 'Yours, working, not your real one.', scene: <AliasScene />, run: () => void handleCreateMailbox(true) },
                { id: 'inbox', title: 'Mail arrives here', text: 'Newest first, read on this computer.', scene: <InboxScene />, run: () => void handleCreateMailbox(true) },
                { id: 'code', title: 'Codes ready to copy', text: 'The login code is picked out for you.', scene: <CodeMailScene />, run: () => void handleCreateMailbox(true) },
              ]}
            />
          </div>
        </section>
        ) : (
          <section className="vt-work tm-work" data-picked={Boolean(selectedMessageId)}>
            <nav aria-label="Addresses">
              <h3>Addresses</h3>
              {mailboxes.map((m) => (
                <button key={m.id} type="button" aria-pressed={m.id === box.id} data-tone={m.status === 'expired' ? 'warn' : undefined} data-testid={`tempmail-history-item-${m.id}`} title={m.address} onClick={() => m.id !== box.id && void handleSwitchMailbox(m.id)}>
                  <span>{m.local_part}<small>@{m.domain}</small>{(m.used_for?.length ?? 0) > 0 && <small className="tm-for">{m.used_for!.join(', ')}</small>}</span>
                  {m.unread_count > 0 && <em className="tm-count">{m.unread_count}</em>}
                </button>
              ))}
              <div className="tm-now">
                {lastCode ? (
                  <button type="button" className="tm-last" data-testid="tempmail-last-code" title="Copy the code" onClick={() => void markCopied('last-code', lastCode.top_otp!.code, 'Code', true)}>
                    <small>Last code, {lastCode.from_name || lastCode.from_address}</small>
                    <strong>{lastCode.top_otp!.code}</strong>
                    <b>{copyIcon('last-code', 14)} {copiedKey === 'last-code' ? 'Copied' : 'Copy'}</b>
                  </button>
                ) : null}
                <dl>
                  {life.mail && <div><dt>Mail stays</dt><dd>{life.mail}</dd></div>}
                  {life.address && <div><dt>Address stays</dt><dd>{life.address}</dd></div>}
                  <div><dt>Who can read</dt><dd data-tone={box.capabilities.is_public_inbox ? 'warn' : undefined}>{box.capabilities.is_public_inbox ? 'Everyone' : 'Only you'}</dd></div>
                </dl>
                {(box.capabilities.retention_source_url || box.capabilities.attribution_url) && (
                  <button type="button" className="tm-from" data-testid="tempmail-retention-source-link" title={`Open the site of ${box.provider_name}`} onClick={() => openExternalUrl((box.capabilities.attribution_url || box.capabilities.retention_source_url)!)}>{box.capabilities.attribution_label ?? box.provider_name} <ArrowUpRight size={13} /></button>
                )}
              </div>
            </nav>

            <div className="vt-list" data-testid="tempmail-inbox-list-card">
              {messages.length > 0 && (
                <>
                  <label className="nx-field">
                    <Search size={16} />
                    <input data-testid="tempmail-search-input" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search" aria-label="Search the mail" />
                  </label>
                  {filters.length > 1 && (
                    <div className="tm-filters" role="radiogroup" aria-label="Which mail">
                      {filters.map((f) => (
                        <button key={f.id} type="button" role="radio" aria-checked={inboxFilter === f.id} onClick={() => setInboxFilter(f.id)}>{f.label}{f.id !== 'all' && <em>{f.n}</em>}</button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {visibleMessages.length === 0 ? (
                messages.length === 0 ? (
                  <div className="tm-wait" data-testid="tempmail-empty-inbox">
                    <i><Inbox size={26} /></i>
                    <strong>Waiting for mail</strong>
                    <p>Use the address on a site. What arrives shows up here.</p>
                  </div>
                ) : (
                  <p className="vt-none" data-testid="tempmail-empty-inbox">No mail matches.</p>
                )
              ) : (
                <ul>
                  <AnimatePresence initial={false}>
                    {visibleMessages.map((m) => (
                      <motion.li key={m.id} layout={!still} initial={still ? false : { opacity: 0, y: -18 }} animate={{ opacity: 1, y: 0 }} exit={still ? undefined : { opacity: 0, x: -30 }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}>
                        <button type="button" aria-pressed={selectedMessageId === m.id} data-unread={!m.is_read || undefined} data-testid={`tempmail-msg-row-${m.id}`} onClick={() => void handleSelectMessage(m.id)}>
                          <span className="vt-avatar" data-tint={tint(m.from_name || m.from_address || '?')}>{(m.from_name || m.from_address || '?').trim().charAt(0).toUpperCase()}</span>
                          <span>
                            <strong><span>{m.from_name || m.from_address || 'Unknown sender'}</span><time>{formatRelativeTime(m.received_at)}</time></strong>
                            <small className="tm-subject">{m.subject || 'No subject'}{m.has_attachments && <Paperclip size={12} />}</small>
                            {m.preview && <small>{m.preview}</small>}
                          </span>
                        </button>
                        {m.top_otp && (
                          <button type="button" className="tm-code" data-testid={`tempmail-inline-copy-otp-${m.id}`} title="Copy the code" onClick={() => void markCopied(`row-otp-${m.id}`, m.top_otp!.code, 'Code', true)}>
                            {m.top_otp.code} {copyIcon(`row-otp-${m.id}`, 13)}
                          </button>
                        )}
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </div>

            <div className="vt-side" data-testid="tempmail-reader-card">
              <AnimatePresence mode="wait" initial={false}>
                {loadingDetail && !mail ? (
                  <motion.p key="wait" className="vt-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.05 } }}><Busy size={22} /></motion.p>
                ) : !mail ? (
                  <motion.div key="none" className="tm-idle" initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.05 } }} data-testid="tempmail-glance">
                    <i className="tm-art"><AtSign size={32} /></i>
                    <h3>{unread ? `${unread} ${unread === 1 ? 'mail' : 'mails'} to read` : messages.length ? 'All read' : 'Ready for mail'}</h3>
                    <p>{box.address}</p>
                    <div>
                      <GlassButton variant="primary" onClick={() => copyAddress('glance', box)}>{copyIcon('glance', 15)} {copiedKey === 'glance' ? 'Copied' : 'Copy address'}</GlassButton>
                      {messages.length > 0 && <GlassButton onClick={() => void handleSelectMessage((messages.find((m) => !m.is_read) ?? messages[0]).id)}>{unread ? 'Read the newest' : 'Open the last one'}</GlassButton>}
                    </div>
                  </motion.div>
                ) : (
                  <motion.article key={mail.summary.id} className="vt-detail tm-mail" data-testid="tempmail-message-detail" initial={still ? false : { opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={still ? undefined : { opacity: 0, transition: { duration: 0.07 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}>
                    <header>
                      <button type="button" className="nx-icon-btn vt-back" aria-label="Back to the list" onClick={handleCloseMessage}><ChevronLeft size={20} /></button>
                      <span className="vt-avatar" data-tint={tint(mail.summary.from_name || mail.summary.from_address || '?')} aria-hidden="true">{(mail.summary.from_name || mail.summary.from_address || '?').trim().charAt(0).toUpperCase()}</span>
                      <div>
                        <h3>{mail.summary.subject || 'No subject'}</h3>
                        {/* Where there is no room for it on one line, an address goes on after its @ and not in the middle of "com". */}
                        <p>{mail.summary.from_name ? `${mail.summary.from_name}, ` : ''}{(mail.summary.from_address || 'Unknown sender').split(/(?<=@)/).map((t, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{t}</React.Fragment>)}</p>
                        <p>{new Date(mail.summary.received_at).toLocaleString(LANG, { dateStyle: 'medium', timeStyle: 'short' })}</p>
                      </div>
                      <button type="button" className="nx-icon-btn" title="Copy the text" aria-label="Copy the text" data-testid="tempmail-copy-body-btn" onClick={() => void markCopied('msg-body', mail.text_body || '', 'Text')}>{copyIcon('msg-body', 17)}</button>
                      <button type="button" className="nx-icon-btn" title="Delete" aria-label="Delete" data-testid="tempmail-delete-msg-btn" onClick={() => void handleDeleteMessage(mail.summary.id)}><Trash2 size={17} /></button>
                      <button type="button" className="nx-icon-btn tm-close" title="Close" aria-label="Close" data-testid="tempmail-close-detail-btn" onClick={handleCloseMessage}><X size={17} /></button>
                    </header>

                    {(mail.otp_candidates.length > 0 || mail.verification_links.length > 0) && (
                      <div className="tm-found" data-testid="tempmail-smart-otp-banner">
                        {mail.otp_candidates.length > 1 && mail.otp_candidates[0].confidence === 'ambiguous' && <p>More than one number could be the code.</p>}
                        {(mail.otp_candidates[0]?.confidence === 'ambiguous' ? mail.otp_candidates : mail.otp_candidates.slice(0, 1)).map((c, i) => (
                          <button key={c.code} type="button" className="tm-big" data-testid={i === 0 ? 'tempmail-copy-otp-btn' : undefined} onClick={() => void markCopied(`cand-${c.code}`, c.code, 'Code', true)}>
                            <KeyRound size={20} />
                            <span><code data-testid={i === 0 ? 'tempmail-detected-otp-code' : undefined}>{c.code}</code>{c.confidence === 'ambiguous' && <small>{c.context_snippet}</small>}</span>
                            <b>{copyIcon(`cand-${c.code}`)} {copiedKey === `cand-${c.code}` ? 'Copied' : 'Copy'}</b>
                          </button>
                        ))}
                        {mail.verification_links.map((l, i) => (
                          <button key={l.url} type="button" className="tm-big" data-testid={`tempmail-inspect-link-btn-${i}`} onClick={() => setInspectedLink(l)}>
                            <Link2 size={20} />
                            <span><strong>{l.anchor_text}</strong><small data-tone={l.warning ? 'warn' : undefined}>{l.warning ?? l.destination_domain}</small></span>
                            <b><ArrowUpRight size={16} /> Open</b>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="tm-view">
                      <SegmentedGlassBar<ReaderViewMode>
                        size="sm"
                        ariaLabel="How to show it"
                        value={readerMode}
                        onChange={setReaderMode}
                        options={[
                          { id: 'html', label: 'Mail', disabled: !mail.security_report.had_html, testId: 'tempmail-reader-mode-html' },
                          { id: 'text', label: 'Text', testId: 'tempmail-reader-mode-text' },
                          { id: 'headers', label: 'Details', testId: 'tempmail-reader-mode-headers' },
                        ]}
                      />
                      {readerMode === 'html' && mail.security_report.blocked_remote_images_count > mail.security_report.blocked_trackers_count && (
                        <button type="button" className="rw-btn" data-testid="tempmail-toggle-images-btn" onClick={() => setAllowRemoteImages((v) => !v)}><ImageIcon size={15} /> {allowRemoteImages ? 'Hide pictures' : 'Show pictures'}</button>
                      )}
                    </div>
                    {readerMode === 'html' && mail.security_report.had_html ? (
                      <iframe
                        key={`${mail.summary.id}-${allowRemoteImages ? 'img' : 'noimg'}-${settings.theme}-${settings.theme_id}`}
                        ref={iframeRef}
                        title="The mail"
                        data-testid="tempmail-sandboxed-iframe"
                        sandbox="allow-scripts"
                        referrerPolicy="no-referrer"
                        srcDoc={sandboxedSrcDoc}
                        style={{ height: `${iframeHeight}px` }}
                        className="tm-frame"
                      />
                    ) : readerMode === 'headers' ? (
                      <pre className="nx-look-text" data-testid="tempmail-raw-headers">{mail.raw_headers || 'No details.'}</pre>
                    ) : (
                      <div className="tm-text" data-testid="tempmail-plain-text-body">{mail.text_body || 'This mail has no text.'}</div>
                    )}

                    {mail.attachments.length > 0 && (
                      <div className="tm-files" data-testid="tempmail-attachments-section">
                        {mail.attachments.map((a) => (
                          <button key={a.id} type="button" className="tm-big" data-testid={`tempmail-download-att-${a.id}`} disabled={downloadingAttId !== null} onClick={() => void handleDownloadAttachment(a)}>
                            {a.is_dangerous_executable ? <ShieldAlert size={20} /> : <FileText size={20} />}
                            <span><strong>{a.filename}</strong><small data-tone={a.is_dangerous_executable ? 'warn' : undefined}>{formatBytes(a.size_bytes)}{a.is_dangerous_executable ? ', a program: open it only if you trust the sender' : ''}</small></span>
                            <b>{downloadingAttId === a.id ? <Busy size={16} /> : <Download size={16} />} Save</b>
                          </button>
                        ))}
                      </div>
                    )}
                    <footer>
                      {[
                        mail.security_report.blocked_trackers_count > 0 && `${mail.security_report.blocked_trackers_count} hidden ${mail.security_report.blocked_trackers_count === 1 ? 'tracker' : 'trackers'} blocked`,
                        mail.security_report.stripped_scripts_count + mail.security_report.stripped_event_handlers_count > 0 && 'scripts removed',
                      ].filter(Boolean).join(', ') || 'No trackers or scripts found'}
                    </footer>
                  </motion.article>
                )}
              </AnimatePresence>
            </div>
          </section>
        ),
        activeTab === 'inbox' && box && (
          <>
          {box.status !== 'active' && box.status_reason && (
            <div className="md-notice" data-testid="tempmail-degraded-reason"><WifiOff className="w-4 h-4" /><span>{box.status_reason}</span></div>
          )}
          {activeDomainRadar.listed && (
            <div className="md-notice" data-testid="tempmail-radar-listed-warning"><CircleAlert className="w-4 h-4" /><span>@{box.domain} is on public lists of throwaway addresses, so some sites do not accept it.</span></div>
          )}
          {box.capabilities.is_public_inbox && (
            <div className="md-notice"><CircleAlert className="w-4 h-4" /><span>Anyone who knows this address can read its mail.</span></div>
          )}
          {hasGitHubSecurityEmail && (
            <div className="md-notice" data-testid="tempmail-github-email-warning"><CircleAlert className="w-4 h-4" /><span>You use this address for a GitHub account. When it ends, GitHub can no longer reach you: save your recovery codes or change the address there.</span></div>
          )}

          </>
        )
      )}

      <AsCode text={asCode} title="Your address, on the phone" onClose={() => setAsCode(null)} />
      <GlassModal open={generatorOpen} onClose={() => setGeneratorOpen(false)} title="Choose the address" maxWidth="max-w-md">
        <div className="tm-sheet" data-testid="tempmail-generator-panel">
          <div className="rw-box tm-inner">
            <Row title="Name" note={customUsernameCapability.supported ? undefined : customUsernameCapability.reason} off={!customUsernameCapability.supported}>
              <input className="rw-input" data-testid="tempmail-custom-username-input" aria-label="Name" spellCheck={false} disabled={!customUsernameCapability.supported} value={customUsername} onChange={(e) => setCustomUsername(e.target.value)} placeholder="any" />
            </Row>
            <Row title="Service">
              <Pick testId="tempmail-provider-select" aria-label="Service" value={selectedProvider} onChange={(e) => { setSelectedProvider(e.target.value); setSelectedDomain(''); }}>
                <option value="auto">The best one now</option>
                {providers.filter((p) => !p.capabilities.is_public_inbox || allowPublicMaildrop).map((p) => <option key={p.provider_id} value={p.provider_id}>{p.display_name}{p.circuit_state === 'open' ? ', not answering' : ''}</option>)}
              </Pick>
            </Row>
            <Row title="Ending">
              <Pick testId="tempmail-domain-select" aria-label="Ending" value={selectedDomain} onChange={(e) => setSelectedDomain(e.target.value)}>
                <option value="">Any</option>
                {filteredDomainOptions.map((d) => <option key={d.id} value={d.domain}>@{d.domain}{d.radar_listed ? ', often refused' : ''}</option>)}
              </Pick>
            </Row>
            <SwitchRow title="Also services without a password" note="Anyone who knows the address can read the mail." on={allowPublicMaildrop} onChange={setAllowPublicMaildrop} />
          </div>
          <footer>
            <GlassButton variant="ghost" onClick={() => setGeneratorOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={creatingMailbox} onClick={() => handleCreateMailbox(false)} testId="tempmail-create-custom-btn">Get this address</GlassButton>
          </footer>
        </div>
      </GlassModal>

      <GlassModal open={tidyOpen} onClose={() => !bulkDeletingHistory && setTidyOpen(false)} title="Remove addresses" subtitle="They disappear from NEXUS with their mail. The services delete them later by themselves." maxWidth="max-w-md">
        <div className="tm-sheet" data-testid="tempmail-history-view">
          <ul className="rw-box tm-inner tm-tidy">
            {mailboxes.map((m) => (
              <li key={m.id}>
                <label className="rw-row rw-tap">
                  <input type="checkbox" data-testid={`tempmail-history-select-${m.id}`} checked={historySelection.has(m.id)} onChange={() => toggleHistorySelect(m.id)} />
                  <span className="rw-text"><strong>{m.address}</strong><small>{m.message_count === 1 ? '1 mail' : `${m.message_count} mails`}, {formatRelativeTime(m.created_at)}</small></span>
                </label>
              </li>
            ))}
          </ul>
          <footer>
            <GlassButton variant="ghost" onClick={toggleHistorySelectAll} testId="tempmail-history-select-all">{historySelection.size === mailboxes.length ? 'Choose none' : 'Choose all'}</GlassButton>
            <GlassButton variant="danger" loading={bulkDeletingHistory} disabled={historySelection.size === 0} testId="tempmail-history-delete-selected" onClick={() => void executeBulkDeleteHistory().then(() => setTidyOpen(false))}>
              Remove{historySelection.size > 0 ? ` ${historySelection.size}` : ''}
            </GlassButton>
          </footer>
        </div>
      </GlassModal>

      <GlassModal open={inspectedLink !== null} onClose={() => setInspectedLink(null)} title="Open this link?" maxWidth="max-w-md">
        {inspectedLink && (
          <div className="tm-sheet" data-testid="tempmail-link-inspector-modal">
            <p className="tm-host"><Globe size={20} /> {inspectedLink.destination_domain}</p>
            {inspectedLink.warning && <div className="md-notice"><CircleAlert className="w-4 h-4" /><span>{inspectedLink.warning}</span></div>}
            <code className="md-raw">{inspectedLink.url}</code>
            <footer>
              <GlassButton variant="ghost" onClick={() => void markCopied('inspected-url', inspectedLink.url, 'Link')}>{copyIcon('inspected-url', 15)} Copy</GlassButton>
              <GlassButton variant="primary" testId="tempmail-confirm-open-link-btn" onClick={() => { const to = inspectedLink.url; setInspectedLink(null); openExternalUrl(to); }}>Open in the browser</GlassButton>
            </footer>
          </div>
        )}
      </GlassModal>

      <GlassModal open={deleteTargetMailbox !== null} onClose={() => !deletingMailboxBusy && setDeleteTargetMailbox(null)} title="Remove this address?" subtitle={deleteTargetMailbox?.address} maxWidth="max-w-md">
        {deleteTargetMailbox && (
          <div className="tm-sheet" data-testid="tempmail-delete-mailbox-modal">
            <button type="button" className="tm-big" disabled={deletingMailboxBusy} data-testid="tempmail-delete-local-only-btn" onClick={() => void executeDeleteMailbox(false)}>
              <Trash2 size={20} /><span><strong>Remove from NEXUS</strong><small>The service deletes the address later by itself.</small></span>
            </button>
            {deleteTargetMailbox.capabilities.supports_remote_delete_mailbox && (
              <button type="button" className="tm-big" data-danger="true" disabled={deletingMailboxBusy} data-testid="tempmail-delete-remote-and-local-btn" onClick={() => void executeDeleteMailbox(true)}>
                <ShieldAlert size={20} /><span><strong>Delete everywhere, now</strong><small>The address and its mail cannot come back.</small></span>
              </button>
            )}
          </div>
        )}
      </GlassModal>
    </div>
  );
};
