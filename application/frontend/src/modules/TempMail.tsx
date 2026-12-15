import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  HeartPulse,
  History,
  Image as ImageIcon,
  Inbox,
  KeyRound,
  Lock,
  Mail,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Timer,
  Trash2,
  Wifi,
  WifiOff,
  X,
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
  TempMailPrivateImapConfig,
  TempMailProviderHealth,
  TempMailStateSnapshot,
} from '../types/nexus';
import {
  formatBytes,
  nexusRpc,
  openExternalUrl,
  triggerBrowserDownload,
} from '../api/client';
import {
  AnimatedTabViewport,
  Badge,
  EmptyStatePanel,
  GlassButton,
  GlassCard,
  GlassModal,
  SectionHeader,
  SegmentedGlassBar,
  SegmentedOption,
  StatusBadge,
  TelemetryCard,
  isMotionDisabled,
} from '../components/GlassUI';

type TempMailTabId = 'inbox' | 'history' | 'private_imap' | 'providers';
type InboxFilterId = 'all' | 'unread' | 'otp' | 'attachments';
type ReaderViewMode = 'html' | 'text' | 'headers';

/**
 * Exact UTF-8 script pinned by SHA-256 CSP (`sha256-KEz5CPzq0vUZGrL3oPN0CBJbed6mNxNV7w1af95c6jo=`)
 * inside the null-origin (`sandbox="allow-scripts"`) email iframe.
 * Zero email scripts or inline event handlers can execute.
 */
const IFRAME_BRIDGE_SCRIPT = `(function(){
  function reportHeight(){
    var h = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, 120);
    parent.postMessage({ type: "nexus_tempmail_iframe_height", height: h }, "*");
  }
  document.addEventListener("click", function(e){
    var el = e.target;
    while (el && el.tagName !== "A") el = el.parentElement;
    if (el && el.getAttribute("href")) {
      e.preventDefault();
      e.stopPropagation();
      parent.postMessage({ type: "nexus_tempmail_iframe_link", href: el.getAttribute("href") }, "*");
    }
  }, true);
  window.addEventListener("load", reportHeight);
  window.addEventListener("resize", reportHeight);
  setTimeout(reportHeight, 30);
  setTimeout(reportHeight, 200);
})();`;

const IFRAME_BRIDGE_SHA256 = 'sha256-KEz5CPzq0vUZGrL3oPN0CBJbed6mNxNV7w1af95c6jo=';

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
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface Props {
  settings: AppSettings;
  onNavigate?: (mod: ModuleId) => void;
  onCopySensitive?: (text: string, label: string) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TempMail: React.FC<Props> = ({
  settings,
  onNavigate,
  onCopySensitive,
  notify,
}) => {
  const [activeTab, setActiveTab] = useState<TempMailTabId>('inbox');
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  // Backend state snapshot
  const [activeMailbox, setActiveMailbox] = useState<TempMailMailbox | null>(null);
  const [mailboxes, setMailboxes] = useState<TempMailMailbox[]>([]);
  const [messages, setMessages] = useState<TempMailMessageSummary[]>([]);
  const [providers, setProviders] = useState<TempMailProviderHealth[]>([]);
  const [domains, setDomains] = useState<TempMailDomainOption[]>([]);
  const [privateImap, setPrivateImap] = useState<TempMailPrivateImapConfig | null>(null);
  const [secretBackendLabel, setSecretBackendLabel] = useState<string>('OS Credential Vault');

  // Mailbox generator controls
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<string>('auto');
  const [selectedDomain, setSelectedDomain] = useState<string>('');
  const [customUsername, setCustomUsername] = useState<string>('');
  const [allowPublicMaildrop, setAllowPublicMaildrop] = useState<boolean>(false);
  const [creatingMailbox, setCreatingMailbox] = useState<boolean>(false);

  // Sync & adaptive polling state
  const [syncing, setSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const inFlightSyncRef = useRef<boolean>(false);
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

  //Attachment download busy tracking
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);

  // Private IMAP form state
  const [imapEnabled, setImapEnabled] = useState<boolean>(false);
  const [imapHost, setImapHost] = useState<string>('');
  const [imapPort, setImapPort] = useState<number>(993);
  const [imapSecurity, setImapSecurity] = useState<'tls' | 'starttls'>('tls');
  const [imapAccountEmail, setImapAccountEmail] = useState<string>('');
  const [imapCustomDomain, setImapCustomDomain] = useState<string>('');
  const [imapPasswordDraft, setImapPasswordDraft] = useState<string>('');
  const [savingImap, setSavingImap] = useState<boolean>(false);
  const [verifyingCatchAll, setVerifyingCatchAll] = useState<boolean>(false);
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
    (key: string, text: string, label: string, sensitive = false) => {
      if (sensitive && onCopySensitive) {
        onCopySensitive(text, label);
      } else {
        navigator.clipboard?.writeText(text).catch(() => {});
        notify(`${label} copied to clipboard.`, 'success');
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

  const hydrateImapForm = useCallback((cfg: TempMailPrivateImapConfig) => {
    setImapEnabled(cfg.enabled);
    setImapHost(cfg.imap_host);
    setImapPort(cfg.imap_port || 993);
    setImapSecurity(cfg.security_mode === 'starttls' ? 'starttls' : 'tls');
    setImapAccountEmail(cfg.account_email);
    setImapCustomDomain(cfg.custom_domain);
  }, []);

  const loadInitialState = useCallback(
    async (refreshCatalog = false) => {
      setBootError(null);
      try {
        const snap = await nexusRpc<TempMailStateSnapshot>('tempmail_get_state', {
          refresh_providers: refreshCatalog,
        });
        setActiveMailbox(snap.active_mailbox);
        setMailboxes(snap.mailboxes);
        setMessages(snap.messages);
        setProviders(snap.providers);
        setDomains(snap.domains);
        setPrivateImap(snap.private_imap);
        setSecretBackendLabel(snap.secret_storage_backend);
        hydrateImapForm(snap.private_imap);
      } catch (err: unknown) {
        setBootError(err instanceof Error ? err.message : 'Failed to initialize Temp Mail');
      } finally {
        setBootLoading(false);
      }
    },
    [hydrateImapForm]
  );

  useEffect(() => {
    loadInitialState(false);
  }, [loadInitialState]);

  const syncActiveMailbox = useCallback(
    async (mailboxId: string, quiet = true) => {
      if (inFlightSyncRef.current) return;
      inFlightSyncRef.current = true;
      if (!quiet) setSyncing(true);
      try {
        const res = await nexusRpc<{
          mailbox: TempMailMailbox;
          messages: TempMailMessageSummary[];
          new_messages: TempMailMessageSummary[];
          synced_at: string;
        }>('tempmail_sync_mailbox', { mailbox_id: mailboxId });

        setActiveMailbox(res.mailbox);
        setMailboxes((prev) =>
          prev.map((m) => (m.id === res.mailbox.id ? res.mailbox : m))
        );
        setMessages(res.messages);
        setLastSyncedAt(Date.now());

        if (res.new_messages.length > 0) {
          lastActivityTsRef.current = Date.now();
          const first = res.new_messages[0];
          if (first.top_otp) {
            notify(
              `New verification code ${first.top_otp.code} received (${first.subject})`,
              'success'
            );
          } else {
            notify(`New email received: ${first.subject}`, 'info');
          }
        }
      } catch (err: unknown) {
        // Refresh local state so degraded/expired badge reflects honest status
        nexusRpc<TempMailStateSnapshot>('tempmail_get_state', {
          refresh_providers: false,
        })
          .then((snap) => {
            setActiveMailbox(snap.active_mailbox);
            setMailboxes(snap.mailboxes);
          })
          .catch(() => {});
        if (!quiet) {
          notify(
            err instanceof Error ? err.message : 'Unable to sync mailbox with provider',
            'error'
          );
        }
      } finally {
        inFlightSyncRef.current = false;
        if (!quiet) setSyncing(false);
      }
    },
    [notify]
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
        if (detail.event === 'mailbox_switched') {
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
        setIframeHeight(Math.min(Math.max(data.height + 20, 140), 1800));
      } else if (data.type === 'nexus_tempmail_iframe_link' && typeof data.href === 'string') {
        const rawHref = data.href.trim();
        try {
          const parsed = new URL(rawHref);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            const existing = messageDetail?.all_links.find((l) => l.url === rawHref);
            const hostLower = parsed.hostname.toLowerCase();
            const warnings: string[] = [];
            if (parsed.protocol === 'http:') {
              warnings.push('Unencrypted HTTP connection');
            }
            if (parsed.username || parsed.password) {
              warnings.push('Deceptive URL userinfo (@) — verify destination host');
            }
            if (
              hostLower === 'localhost' ||
              hostLower.endsWith('.localhost') ||
              hostLower.endsWith('.local') ||
              hostLower === '127.0.0.1' ||
              hostLower === '0.0.0.0' ||
              hostLower === '[::1]'
            ) {
              warnings.push('Localhost / private network target — do not open unless expected');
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

  const selectedMessageReqRef = useRef<number>(0);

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
          notify(
            err instanceof Error ? err.message : 'Failed to open message',
            'error'
          );
        }
      } finally {
        if (selectedMessageReqRef.current === reqSeq) {
          setLoadingDetail(false);
        }
      }
    },
    [notify]
  );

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

  const handleCloseMessage = useCallback(() => {
    setSelectedMessageId(null);
    setMessageDetail(null);
  }, []);

  // ESC closes the open email detail (never a modal — modals own their own ESC)
  useEffect(() => {
    if (!selectedMessageId && !messageDetail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Modal layers take precedence; the detail view closes only when none is open
      if (inspectedLink || deleteTargetMailbox || deleteTargetMessage) return;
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
  }, [selectedMessageId, messageDetail, inspectedLink, deleteTargetMailbox, deleteTargetMessage, handleCloseMessage]);

  // Check whether custom username is supported for the current generator selection
  const customUsernameCapability = useMemo(() => {
    if (selectedDomain) {
      const domObj = domains.find((d) => d.domain === selectedDomain);
      if (domObj && !domObj.supports_custom_username) {
        return {
          supported: false,
          reason: `${domObj.provider_name} (@${domObj.domain}) generates cryptographic usernames server-side.`,
        };
      }
    }
    if (selectedProvider === 'dropmail') {
      return {
        supported: false,
        reason: 'DropMail assigns cryptographic usernames server-side. Choose Auto, Mail.tm, Guerrilla Mail, or Private Domain IMAP for a custom username.',
      };
    }
    if (selectedProvider === 'temp_mail_io') {
      return {
        supported: false,
        reason: 'Temp-Mail.io assigns cryptographic usernames server-side. Choose Auto, Mail.tm, Guerrilla Mail, or Private Domain IMAP for a custom username.',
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
          notify(`Verified inbox ${res.mailbox.address} ready.`, 'success');
        }
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Failed to create temporary mailbox',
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
        setSelectedMessageId(null);
        setMessageDetail(null);
        setActiveTab('inbox');
        syncActiveMailbox(res.mailbox.id, true);
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Failed to switch mailbox',
          'error'
        );
      }
    },
    [notify, syncActiveMailbox]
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
            ? 'Message deleted locally and from remote server.'
            : 'Message removed from local inbox.',
          'info'
        );
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Failed to delete message',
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
          err instanceof Error ? err.message : 'Failed to remove mailbox',
          'error'
        );
      } finally {
        setDeletingMailboxBusy(false);
      }
    },
    [deleteTargetMailbox, deletingMailboxBusy, selectedMessageId, activeMailbox?.id, loadInitialState, notify]
  );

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
            ? `Saved ${res.filename} — Executable file warning: scan before opening!`
            : `Downloading ${res.filename} (${formatBytes(res.size_bytes)})`,
          res.is_dangerous_executable ? 'info' : 'success'
        );
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Attachment download failed',
          'error'
        );
      } finally {
        setDownloadingAttId(null);
      }
    },
    [messageDetail, downloadingAttId, notify]
  );

  const handleSavePrivateImap = useCallback(
    async (e: React.FormEvent, clearSavedPw = false) => {
      e.preventDefault();
      if (savingImap) return;
      setSavingImap(true);
      try {
        const updated = await nexusRpc<TempMailPrivateImapConfig>('tempmail_save_private_imap', {
          enabled: imapEnabled,
          imap_host: imapHost.trim(),
          imap_port: Number(imapPort) || (imapSecurity === 'starttls' ? 143 : 993),
          security_mode: imapSecurity,
          account_email: imapAccountEmail.trim(),
          custom_domain: imapCustomDomain.trim(),
          app_password: imapPasswordDraft ? imapPasswordDraft : null,
          clear_saved_password: clearSavedPw,
        });
        setPrivateImap(updated);
        hydrateImapForm(updated);
        setImapPasswordDraft(''); // Immediately clear password input state in React!
        await loadInitialState(false);

        if (updated.connection_status === 'verified') {
          notify('IMAP TLS & authentication verified. Password sealed in OS Credential Vault.', 'success');
        } else if (clearSavedPw) {
          notify('Saved IMAP password cleared from OS Credential Vault.', 'info');
        } else {
          notify(updated.connection_detail || 'Configuration saved.', 'info');
        }
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Failed to verify Private IMAP settings',
          'error'
        );
      } finally {
        setSavingImap(false);
      }
    },
    [
      savingImap,
      imapEnabled,
      imapHost,
      imapPort,
      imapSecurity,
      imapAccountEmail,
      imapCustomDomain,
      imapPasswordDraft,
      hydrateImapForm,
      loadInitialState,
      notify,
    ]
  );

  const handleVerifyCatchAllProbe = useCallback(async () => {
    if (verifyingCatchAll) return;
    setVerifyingCatchAll(true);
    try {
      const res = await nexusRpc<{
        verified: boolean;
        message: string;
        config: TempMailPrivateImapConfig;
      }>('tempmail_verify_private_catchall');
      setPrivateImap(res.config);
      notify(res.message, res.verified ? 'success' : 'info');
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : 'Catch-all verification check failed',
        'error'
      );
    } finally {
      setVerifyingCatchAll(false);
    }
  }, [verifyingCatchAll, notify]);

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
      notify('Provider health & Blocklist Radar refreshed.', 'success');
    } catch (err: unknown) {
      notify(
        err instanceof Error ? err.message : 'Provider refresh failed',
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
          notify('TempMail.lol API key sealed in the OS credential vault.', 'success');
        } else {
          notify('TempMail.lol API key cleared.', 'success');
        }
        setLolApiKey('');
      } catch (err: unknown) {
        notify(
          err instanceof Error ? err.message : 'Failed to store API key',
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
    const htmlPayload = allowRemoteImages
      ? messageDetail.sanitized_html_images_allowed
      : messageDetail.sanitized_html_blocked;

    const isLight = settings.theme === 'light';
    const isGold = settings.theme_id === 'gold';
    const bgHex = isGold
      ? isLight
        ? '#FAF6EE'
        : '#120F0B'
      : isLight
        ? '#F8FAFC'
        : '#091124';
    const fgHex = isGold
      ? isLight
        ? '#1C160C'
        : '#F5EFE2'
      : isLight
        ? '#0F172A'
        : '#E6EEF8';
    const mutedHex = isGold
      ? isLight
        ? '#6B5B3E'
        : '#B5A689'
      : isLight
        ? '#475569'
        : '#94A3B8';
    const linkHex = isGold
      ? isLight
        ? '#92620A'
        : '#EAB308'
      : isLight
        ? '#1D4ED8'
        : '#60A5FA';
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

  const topTabs: SegmentedOption<TempMailTabId>[] = useMemo(
    () => [
      {
        id: 'inbox',
        label: 'Unified Inbox',
        icon: <Inbox className="w-3.5 h-3.5" />,
        badge: activeMailbox?.unread_count ? activeMailbox.unread_count : undefined,
        testId: 'tempmail-tab-inbox',
      },
      {
        id: 'history',
        label: 'Session History',
        icon: <History className="w-3.5 h-3.5" />,
        badge: mailboxes.length > 0 ? mailboxes.length : undefined,
        testId: 'tempmail-tab-history',
      },
      {
        id: 'private_imap',
        label: 'Private Mailbox',
        icon: <Server className="w-3.5 h-3.5" />,
        badge:
          privateImap?.enabled && privateImap.connection_status === 'verified'
            ? 'IMAP'
            : undefined,
        testId: 'tempmail-tab-private-imap',
      },
      {
        id: 'providers',
        label: 'Providers',
        icon: <Globe className="w-3.5 h-3.5" />,
        testId: 'tempmail-tab-providers',
      },
    ],
    [activeMailbox?.unread_count, mailboxes.length, privateImap]
  );

  if (bootLoading) {
    return (
      <div className="space-y-6" data-testid="tempmail-loading-view">
        <SectionHeader
          title="Temp Mail"
          subtitle="Initializing multi-provider inbox engine & OS credential vault…"
          icon={<Mail className="w-6 h-6" />}
        />
        <GlassCard className="p-10 flex items-center justify-center gap-3 text-sm text-[var(--text-secondary)]">
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--nexus-accent)]" />
          <span>Loading verified mailbox state…</span>
        </GlassCard>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="space-y-6" data-testid="tempmail-error-view">
        <SectionHeader
          title="Temp Mail"
          subtitle="Disposable Multi-Provider Inboxes & Private Custom-Domain Catch-All IMAP"
          icon={<Mail className="w-6 h-6" />}
        />
        <GlassCard className="p-7 space-y-4">
          <div className="flex items-center gap-3 text-sm font-semibold">
            <AlertTriangle className="w-5 h-5 text-[var(--status-warning-text)]" />
            <span>{bootError}</span>
          </div>
          <GlassButton variant="primary" size="sm" onClick={() => loadInitialState(true)}>
            <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
          </GlassButton>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="tempmail-module-root">
      <SectionHeader
        title="Temp Mail"
        subtitle="Disposable Multi-Provider Inboxes • Contextual OTP Detection • Private Custom-Domain Catch-All IMAP"
        icon={<Mail className="w-6 h-6" />}
        actions={
          <SegmentedGlassBar
            options={topTabs}
            value={activeTab}
            onChange={setActiveTab}
            layoutId="tempmail-top-tabs"
            size="sm"
          />
        }
      />

      <AnimatedTabViewport activeKey={activeTab}>
        {/* ===================================================================
            TAB 1: UNIFIED INBOX & MAILBOX HERO
           =================================================================== */}
        {activeTab === 'inbox' && (
          <div className="space-y-4">
            {/* Active Mailbox Hero Card */}
            <GlassCard className="p-5 space-y-4" testId="tempmail-hero-card">
              {!activeMailbox ? (
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge label="Ready to Provision" tone="accent" />
                      <Badge tone="neutral">
                        <Lock className="w-3 h-3" /> {secretBackendLabel}
                      </Badge>
                    </div>
                    <h3 className="text-lg font-bold tracking-tight">
                      Generate a Verified Disposable or Custom-Domain Inbox
                    </h3>
                    <p className="text-xs text-[var(--text-muted)] max-w-2xl leading-relaxed">
                      Addresses are generated with OS cryptographic randomness (`OsRng`) and never displayed until remote mailbox creation and token authentication succeed.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <GlassButton
                      variant="secondary"
                      size="md"
                      onClick={() => setGeneratorOpen((v) => !v)}
                      testId="tempmail-customize-toggle-btn"
                    >
                      <Sparkles className="w-4 h-4" /> Customize…
                    </GlassButton>
                    <GlassButton
                      variant="primary"
                      size="md"
                      loading={creatingMailbox}
                      onClick={() => handleCreateMailbox(true)}
                      testId="tempmail-quick-create-btn"
                    >
                      <Plus className="w-4 h-4" /> Create Verified Address
                    </GlassButton>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {activeMailbox.status === 'active' ? (
                          <StatusBadge
                            label={
                              activeMailbox.realtime_mode === 'mercure_sse'
                                ? 'Live Push (SSE)'
                                : activeMailbox.realtime_mode === 'imap_idle'
                                  ? 'Live Push (IMAP IDLE)'
                                  : 'Connected (Adaptive Sync)'
                            }
                            tone="success"
                            pulse
                          />
                        ) : activeMailbox.status === 'expired' ? (
                          <StatusBadge label="Remote Mailbox Expired" tone="danger" />
                        ) : (
                          <StatusBadge label="Provider Degraded — Reconnecting" tone="warning" />
                        )}

                        <Badge tone={activeMailbox.is_private_domain ? 'cyan' : 'neutral'}>
                          {activeMailbox.provider_name}
                        </Badge>

                        <Badge tone="neutral">
                          <Clock className="w-3 h-3" /> {activeMailbox.retention_label}
                        </Badge>

                        {activeMailbox.capabilities.is_public_inbox && (
                          <Badge tone="amber">
                            <AlertTriangle className="w-3 h-3" /> Public Tokenless Inbox
                          </Badge>
                        )}

                        {activeDomainRadar.listed && (
                          <span data-testid="tempmail-active-domain-radar-listed">
                            <Badge tone="amber">
                              <Shield className="w-3 h-3" /> Radar: Listed Domain
                            </Badge>
                          </span>
                        )}
                        {!activeDomainRadar.listed && activeDomainRadar.known && (
                          <span data-testid="tempmail-active-domain-radar-clean">
                            <Badge tone="green">
                              <Shield className="w-3 h-3" /> Radar: Clean Domain
                            </Badge>
                          </span>
                        )}
                      </div>

                      {activeDomainRadar.listed && (
                        <p
                          data-testid="tempmail-radar-listed-warning"
                          className="text-[11px] text-[var(--status-warning-text)] leading-relaxed"
                        >
                          Blocklist Radar: <strong>@{activeMailbox.domain}</strong> appears on public
                          disposable-domain blocklists. Sites that subscribe to those lists
                          (GitHub, Discord, many SaaS platforms) may reject signups. For guaranteed
                          acceptance use <strong>Private Mailbox (IMAP)</strong> with your own
                          domain, or provision from a Radar-Clean provider pool.
                        </p>
                      )}

                      {/* Selectable Address Hero */}
                      <div className="flex items-center gap-3 pt-0.5">
                        <code
                          data-testid="tempmail-active-address"
                          className="text-lg sm:text-xl font-bold font-mono tracking-tight text-[var(--text-primary)] select-all break-all"
                        >
                          {activeMailbox.address}
                        </code>
                      </div>

                      {activeMailbox.status_reason && activeMailbox.status !== 'active' && (
                        <p
                          data-testid="tempmail-degraded-reason"
                          className="text-xs text-[var(--status-warning-text)] flex items-center gap-1.5"
                        >
                          <WifiOff className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Existing mailbox identity preserved ({activeMailbox.provider_name}):{' '}
                            {activeMailbox.status_reason}
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Primary Hero Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <GlassButton
                        variant="primary"
                        size="md"
                        onClick={() =>
                          markCopied('hero-addr', activeMailbox.address, 'Email address')
                        }
                        testId="tempmail-copy-address-btn"
                      >
                        {copiedKey === 'hero-addr' ? (
                          <>
                            <Check className="w-4 h-4" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" /> Copy Address
                          </>
                        )}
                      </GlassButton>

                      <GlassButton
                        variant="secondary"
                        size="md"
                        loading={syncing}
                        onClick={() => {
                          lastActivityTsRef.current = Date.now();
                          syncActiveMailbox(activeMailbox.id, false);
                        }}
                        testId="tempmail-sync-btn"
                      >
                        <RefreshCw className="w-4 h-4" /> Sync
                      </GlassButton>

                      <GlassButton
                        variant="secondary"
                        size="md"
                        loading={creatingMailbox}
                        onClick={() => handleCreateMailbox(true)}
                        testId="tempmail-new-random-btn"
                      >
                        <Plus className="w-4 h-4" /> New Address
                      </GlassButton>

                      <GlassButton
                        variant="ghost"
                        size="md"
                        onClick={() => setGeneratorOpen((v) => !v)}
                        testId="tempmail-customize-toggle-btn"
                      >
                        Customize…
                      </GlassButton>
                    </div>
                  </div>

                  {/* Secondary Footer Strip: Quick Switcher + Attribution + Vault Link */}
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <div className="flex flex-wrap items-center gap-3">
                      {mailboxes.length > 1 && (
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold">Switch Inbox:</span>
                          <select
                            aria-label="Switch active mailbox"
                            data-testid="tempmail-quick-switcher"
                            value={activeMailbox.id}
                            onChange={(e) => handleSwitchMailbox(e.target.value)}
                            className="liquid-input rounded-lg px-2 py-1 text-[11px] font-mono"
                          >
                            {mailboxes.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.address} ({m.message_count})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {lastSyncedAt && (
                        <span>Synced {formatRelativeTime(new Date(lastSyncedAt).toISOString())}</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('vault')}
                          className="hover:text-[var(--text-primary)] underline-offset-2 hover:underline inline-flex items-center gap-1"
                        >
                          <Lock className="w-3 h-3" /> Open Private Vault
                        </button>
                      )}
                      {activeMailbox.capabilities.attribution_label &&
                        activeMailbox.capabilities.attribution_url && (
                          <button
                            type="button"
                            onClick={() =>
                              openExternalUrl(activeMailbox.capabilities.attribution_url!)
                            }
                            className="hover:text-[var(--text-primary)] underline-offset-2 hover:underline inline-flex items-center gap-1"
                          >
                            <span>{activeMailbox.capabilities.attribution_label}</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              )}

              {/* Expandable Custom Mailbox Generator */}
              {generatorOpen && (
                <div
                  data-testid="tempmail-generator-panel"
                  className="pt-4 mt-2 border-t border-[var(--border-subtle)] space-y-3.5"
                >
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Provider Strategy
                      </label>
                      <select
                        data-testid="tempmail-provider-select"
                        value={selectedProvider}
                        onChange={(e) => {
                          setSelectedProvider(e.target.value);
                          setSelectedDomain('');
                        }}
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      >
                        <option value="auto">
                          Auto (Radar-Clean First + Provider Failover)
                        </option>
                        {privateImap?.enabled &&
                          privateImap.connection_status === 'verified' &&
                          privateImap.custom_domain && (
                            <option value="private_imap">
                              Private Domain IMAP (@{privateImap.custom_domain})
                            </option>
                          )}
                        {providers.map((p) => {
                          if (p.capabilities.is_public_inbox && !allowPublicMaildrop) {
                            return null;
                          }
                          return (
                            <option key={p.provider_id} value={p.provider_id}>
                              {p.display_name} ({p.domains.length} domain
                              {p.domains.length === 1 ? '' : 's'}
                              {p.radar_status === 'clean'
                                ? ' • Radar Clean ✓'
                                : p.radar_status === 'listed'
                                  ? ' • Radar Listed ⚠'
                                  : p.radar_status === 'partial'
                                    ? ' • Radar Mixed'
                                    : ''}
                              {p.circuit_state === 'open' ? ' • Cooldown' : ''})
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Domain ({filteredDomainOptions.length} available)
                      </label>
                      <select
                        data-testid="tempmail-domain-select"
                        value={selectedDomain}
                        onChange={(e) => setSelectedDomain(e.target.value)}
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      >
                        <option value="">Automatic Recommended Domain</option>
                        {filteredDomainOptions.map((d) => (
                          <option key={d.id} value={d.domain}>
                            @{d.domain} — {d.provider_name}
                            {d.supports_custom_username ? ' (Custom User ✓)' : ''}
                            {d.radar_listed ? ' (Radar ⚠ Listed)' : ' (Radar ✓ Clean)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Optional Custom Username
                      </label>
                      <input
                        data-testid="tempmail-custom-username-input"
                        type="text"
                        disabled={!customUsernameCapability.supported}
                        value={customUsername}
                        onChange={(e) => setCustomUsername(e.target.value)}
                        placeholder={
                          customUsernameCapability.supported
                            ? 'Leave empty for CSPRNG random…'
                            : 'Server-assigned on DropMail'
                        }
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {!customUsernameCapability.supported && customUsernameCapability.reason && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {customUsernameCapability.reason}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allowPublicMaildrop}
                        onChange={(e) => setAllowPublicMaildrop(e.target.checked)}
                        className="rounded accent-[var(--nexus-accent)]"
                      />
                      <span>
                        Include opt-in public inboxes (Maildrop.cc & TempMail.plus — anyone who
                        knows the address can read it)
                      </span>
                    </label>

                    <div className="flex items-center gap-2">
                      <GlassButton
                        variant="ghost"
                        size="sm"
                        onClick={() => setGeneratorOpen(false)}
                      >
                        Cancel
                      </GlassButton>
                      <GlassButton
                        variant="primary"
                        size="sm"
                        loading={creatingMailbox}
                        onClick={() => handleCreateMailbox(false)}
                        testId="tempmail-create-custom-btn"
                      >
                        <Plus className="w-3.5 h-3.5" /> Provision Mailbox
                      </GlassButton>
                    </div>
                  </div>
                </div>
              )}
            </GlassCard>

            {/* Split-Pane Master-Detail Unified Inbox */}
            {activeMailbox && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* LEFT PANE: Message List & Search */}
                <GlassCard className="lg:col-span-5 p-4 space-y-3" testId="tempmail-inbox-list-card">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      data-testid="tempmail-search-input"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search sender, subject, or OTP code…"
                      className="liquid-input w-full rounded-xl pl-8 pr-3 py-2 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `All (${messages.length})` },
                        {
                          id: 'unread',
                          label: `Unread (${messages.filter((m) => !m.is_read).length})`,
                        },
                        {
                          id: 'otp',
                          label: `Codes & Links (${
                            messages.filter((m) => m.top_otp || m.has_verification_link).length
                          })`,
                        },
                        {
                          id: 'attachments',
                          label: `Files (${messages.filter((m) => m.has_attachments).length})`,
                        },
                      ] as { id: InboxFilterId; label: string }[]
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setInboxFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          inboxFilter === f.id
                            ? 'accent-pill'
                            : 'glass-track text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {visibleMessages.length === 0 ? (
                    <div className="py-10 text-center space-y-2" data-testid="tempmail-empty-inbox">
                      <div className="w-11 h-11 rounded-2xl glass-track flex items-center justify-center mx-auto text-[var(--text-muted)]">
                        <Inbox className="w-5 h-5" />
                      </div>
                      <p className="text-xs font-semibold text-[var(--text-secondary)]">
                        {messages.length === 0
                          ? 'Awaiting incoming emails…'
                          : 'No messages match your current filter'}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] max-w-xs mx-auto leading-relaxed">
                        {messages.length === 0
                          ? `Use ${activeMailbox.address} on a signup form. Verification codes and links will appear automatically.`
                          : 'Clear search or switch filter tabs to view all messages.'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-0.5">
                      {visibleMessages.map((msg) => {
                        const isSelected = selectedMessageId === msg.id;
                        const senderDisplay =
                          msg.from_name || msg.from_address || 'Unknown Sender';
                        return (
                          <div
                            key={msg.id}
                            role="button"
                            tabIndex={0}
                            data-testid={`tempmail-msg-row-${msg.id}`}
                            onClick={() => handleSelectMessage(msg.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectMessage(msg.id);
                              }
                            }}
                            className={`w-full text-left rounded-xl p-3 transition-colors cursor-pointer border ${
                              isSelected
                                ? 'liquid-active-pill border-[var(--nexus-accent)]'
                                : 'glass-track border-[var(--solid-card-border)] hover:border-[var(--nexus-accent)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                {!msg.is_read && (
                                  <span
                                    aria-label="Unread"
                                    className="w-2 h-2 rounded-full bg-[var(--nexus-accent)] shrink-0"
                                  />
                                )}
                                <span
                                  className={`text-xs truncate ${
                                    msg.is_read ? 'font-medium' : 'font-bold'
                                  }`}
                                >
                                  {senderDisplay}
                                </span>
                              </div>
                              <span className="text-[10.5px] text-[var(--text-muted)] shrink-0 tabular-nums">
                                {formatRelativeTime(msg.received_at)}
                              </span>
                            </div>

                            <div
                              className={`text-xs mt-1 truncate ${
                                msg.is_read
                                  ? 'text-[var(--text-secondary)]'
                                  : 'font-semibold text-[var(--text-primary)]'
                              }`}
                            >
                              {msg.subject || '(No Subject)'}
                            </div>

                            {msg.preview && (
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5 line-clamp-1">
                                {msg.preview}
                              </p>
                            )}

                            {/* Inline Smart Badges: 1-Click OTP Copy + Link + Attachments */}
                            {(msg.top_otp ||
                              msg.has_verification_link ||
                              msg.has_attachments) && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                                {msg.top_otp && (
                                  <button
                                    type="button"
                                    data-testid={`tempmail-inline-copy-otp-${msg.id}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      markCopied(
                                        `row-otp-${msg.id}`,
                                        msg.top_otp!.code,
                                        `OTP ${msg.top_otp!.code}`,
                                        true
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold font-mono accent-pill"
                                    title="Click to copy verification code"
                                  >
                                    <KeyRound className="w-3 h-3" />
                                    <span>{msg.top_otp.code}</span>
                                    {copiedKey === `row-otp-${msg.id}` ? (
                                      <Check className="w-3 h-3" />
                                    ) : (
                                      <Copy className="w-2.5 h-2.5 opacity-80" />
                                    )}
                                  </button>
                                )}

                                {msg.has_verification_link && (
                                  <Badge tone="green">
                                    <ExternalLink className="w-2.5 h-2.5" /> Verify Link
                                  </Badge>
                                )}

                                {msg.has_attachments && (
                                  <Badge tone="neutral">
                                    <Paperclip className="w-2.5 h-2.5" /> {msg.attachment_count}
                                  </Badge>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </GlassCard>

                {/* RIGHT PANE: Isolated Secure Message Reader */}
                <GlassCard className="lg:col-span-7 p-5 min-h-[420px]" testId="tempmail-reader-card">
                  {loadingDetail ? (
                    <div className="py-20 flex items-center justify-center gap-2.5 text-xs text-[var(--text-muted)]">
                      <RefreshCw className="w-4 h-4 animate-spin text-[var(--nexus-accent)]" />
                      <span>Sanitizing MIME & analyzing verification tokens…</span>
                    </div>
                  ) : !messageDetail ? (
                    <EmptyStatePanel
                      icon={<Mail className="w-7 h-7" />}
                      title="Select an Email to Inspect"
                      description="Emails are parsed locally in Rust with scripts, forms, event handlers, external images, and 1×1 tracking pixels stripped by default."
                    />
                  ) : (
                    <div className="space-y-4" data-testid="tempmail-message-detail">
                      {/* Header Metadata & Reader Toolbar */}
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
                        <div className="space-y-1 min-w-0">
                          <h3 className="text-base font-bold leading-snug break-words">
                            {messageDetail.summary.subject || '(No Subject)'}
                          </h3>
                          <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>
                              <strong className="text-[var(--text-muted)]">From:</strong>{' '}
                              {messageDetail.summary.from_name
                                ? `${messageDetail.summary.from_name} <${messageDetail.summary.from_address}>`
                                : messageDetail.summary.from_address || 'Unknown'}
                            </span>
                            <span>
                              <strong className="text-[var(--text-muted)]">To:</strong>{' '}
                              <code className="font-mono text-[11px]">
                                {messageDetail.summary.to_address}
                              </code>
                            </span>
                            <span className="text-[var(--text-muted)]">
                              {new Date(messageDetail.summary.received_at).toLocaleString()}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <GlassButton
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              markCopied(
                                'msg-body',
                                messageDetail.text_body || '',
                                'Message text'
                              )
                            }
                            testId="tempmail-copy-body-btn"
                          >
                            {copiedKey === 'msg-body' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}{' '}
                            Copy Text
                          </GlassButton>
                          <GlassButton
                            variant="danger"
                            size="sm"
                            onClick={() => handleDeleteMessage(messageDetail.summary.id)}
                            testId="tempmail-delete-msg-btn"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </GlassButton>
                        </div>
                      </div>

                      {/* SMART OTP & CONFIRMATION LINK BANNER */}
                      {(messageDetail.otp_candidates.length > 0 ||
                        messageDetail.verification_links.length > 0) && (
                        <div
                          data-testid="tempmail-smart-otp-banner"
                          className="rounded-2xl p-3.5 glass-track border border-[var(--solid-card-border)] space-y-3"
                        >
                          {messageDetail.otp_candidates.length === 1 ||
                          messageDetail.otp_candidates[0]?.confidence !== 'ambiguous' ? (
                            messageDetail.otp_candidates[0] && (
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                  <div className="p-2.5 rounded-xl accent-pill">
                                    <KeyRound className="w-5 h-5" />
                                  </div>
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        {messageDetail.otp_candidates[0].label}
                                      </span>
                                      <Badge tone="green">
                                        {messageDetail.otp_candidates[0].confidence === 'high'
                                          ? 'High Confidence'
                                          : 'Contextual Match'}
                                      </Badge>
                                    </div>
                                    <code
                                      data-testid="tempmail-detected-otp-code"
                                      className="text-2xl font-extrabold font-mono tracking-widest text-[var(--text-primary)] select-all"
                                    >
                                      {messageDetail.otp_candidates[0].code}
                                    </code>
                                  </div>
                                </div>

                                <GlassButton
                                  variant="primary"
                                  size="md"
                                  onClick={() =>
                                    markCopied(
                                      'banner-otp',
                                      messageDetail.otp_candidates[0].code,
                                      `Code ${messageDetail.otp_candidates[0].code}`,
                                      true
                                    )
                                  }
                                  testId="tempmail-copy-otp-btn"
                                >
                                  {copiedKey === 'banner-otp' ? (
                                    <>
                                      <Check className="w-4 h-4" /> COPIED
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-4 h-4" /> COPY CODE
                                    </>
                                  )}
                                </GlassButton>
                              </div>
                            )
                          ) : (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2 text-xs font-semibold">
                                <KeyRound className="w-4 h-4 text-[var(--nexus-accent)]" />
                                <span>
                                  Multiple Candidate Codes Detected — Verify Context Before Using:
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                {messageDetail.otp_candidates.map((cand) => (
                                  <div
                                    key={cand.code}
                                    className="flex items-center justify-between gap-2 p-2 rounded-xl border border-[var(--border-subtle)]"
                                  >
                                    <div className="min-w-0">
                                      <code className="text-sm font-bold font-mono">
                                        {cand.code}
                                      </code>
                                      <p className="text-[11px] text-[var(--text-muted)] truncate">
                                        “{cand.context_snippet}”
                                      </p>
                                    </div>
                                    <GlassButton
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        markCopied(
                                          `cand-${cand.code}`,
                                          cand.code,
                                          `Code ${cand.code}`,
                                          true
                                        )
                                      }
                                    >
                                      <Copy className="w-3.5 h-3.5" /> Copy
                                    </GlassButton>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Extracted Confirmation / Activation Links */}
                          {messageDetail.verification_links.length > 0 && (
                            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                Confirmation & Activation Links (Inspect Destination Before Opening)
                              </div>
                              {messageDetail.verification_links.map((lnk, idx) => (
                                <div
                                  key={lnk.url}
                                  data-testid={`tempmail-verify-link-${idx}`}
                                  className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--solid-card-border)]"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-semibold truncate">
                                        {lnk.anchor_text}
                                      </span>
                                      <Badge tone={lnk.is_unencrypted_http ? 'amber' : 'cyan'}>
                                        {lnk.scheme}://{lnk.destination_domain}
                                      </Badge>
                                    </div>
                                    <p className="text-[11px] font-mono text-[var(--text-muted)] truncate max-w-md">
                                      {lnk.url}
                                    </p>
                                    {lnk.warning && (
                                      <p className="text-[11px] text-[var(--status-warning-text)] flex items-center gap-1">
                                        <AlertTriangle className="w-3 h-3" /> {lnk.warning}
                                      </p>
                                    )}
                                  </div>
                                  <GlassButton
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => setInspectedLink(lnk)}
                                    testId={`tempmail-inspect-link-btn-${idx}`}
                                  >
                                    <Eye className="w-3.5 h-3.5" /> Inspect & Open
                                  </GlassButton>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Security Shield Bar + View Mode Selector */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="green">
                            <ShieldCheck className="w-3 h-3" /> Isolated Sandbox
                          </Badge>
                          {messageDetail.security_report.blocked_trackers_count > 0 && (
                            <Badge tone="amber">
                              {messageDetail.security_report.blocked_trackers_count} Tracker Pixel(s) Neutralized
                            </Badge>
                          )}
                          {(messageDetail.security_report.stripped_scripts_count > 0 ||
                            messageDetail.security_report.stripped_event_handlers_count > 0) && (
                            <Badge tone="red">
                              Stripped{' '}
                              {messageDetail.security_report.stripped_scripts_count +
                                messageDetail.security_report.stripped_event_handlers_count}{' '}
                              Active Script Vector(s)
                            </Badge>
                          )}
                          {readerMode === 'html' &&
                            messageDetail.security_report.blocked_remote_images_count >
                              messageDetail.security_report.blocked_trackers_count && (
                              <GlassButton
                                variant="ghost"
                                size="sm"
                                onClick={() => setAllowRemoteImages((v) => !v)}
                                testId="tempmail-toggle-images-btn"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                {allowRemoteImages ? 'Block Remote Images' : 'Load Remote Images'}
                              </GlassButton>
                            )}
                        </div>

                        <div className="flex items-center gap-1">
                          {(
                            [
                              { id: 'html', label: 'Sanitized HTML' },
                              { id: 'text', label: 'Plain Text' },
                              { id: 'headers', label: 'Headers' },
                            ] as { id: ReaderViewMode; label: string }[]
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setReaderMode(m.id)}
                              data-testid={`tempmail-reader-mode-${m.id}`}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                readerMode === m.id
                                  ? 'accent-pill'
                                  : 'glass-track text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Reader Viewport */}
                      {readerMode === 'html' && messageDetail.security_report.had_html ? (
                        <div className="rounded-xl overflow-hidden border border-[var(--solid-card-border)]">
                          <iframe
                            key={`${messageDetail.summary.id}-${allowRemoteImages ? 'img' : 'noimg'}-${settings.theme}-${settings.theme_id}`}
                            ref={iframeRef}
                            title="Isolated Sanitized Email Content"
                            data-testid="tempmail-sandboxed-iframe"
                            sandbox="allow-scripts"
                            referrerPolicy="no-referrer"
                            srcDoc={sandboxedSrcDoc}
                            style={{ height: `${iframeHeight}px` }}
                            className="w-full block border-0"
                          />
                        </div>
                      ) : readerMode === 'headers' ? (
                        <pre
                          data-testid="tempmail-raw-headers"
                          className="p-3.5 rounded-xl glass-track border border-[var(--solid-card-border)] text-[11.5px] font-mono whitespace-pre-wrap break-all max-h-[420px] overflow-y-auto"
                        >
                          {messageDetail.raw_headers || 'No raw headers available.'}
                        </pre>
                      ) : (
                        <div
                          data-testid="tempmail-plain-text-body"
                          className="p-4 rounded-xl glass-track border border-[var(--solid-card-border)] text-xs leading-relaxed whitespace-pre-wrap break-words max-h-[480px] overflow-y-auto"
                        >
                          {messageDetail.text_body || '(Empty plain-text body)'}
                        </div>
                      )}

                      {/* Isolated Attachments Section */}
                      {messageDetail.attachments.length > 0 && (
                        <div
                          data-testid="tempmail-attachments-section"
                          className="pt-3 border-t border-[var(--border-subtle)] space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold flex items-center gap-1.5">
                              <Paperclip className="w-3.5 h-3.5 text-[var(--nexus-accent)]" />
                              Attachments ({messageDetail.attachments.length}) — Isolated Non-Executing Download
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {messageDetail.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="p-2.5 rounded-xl glass-track border border-[var(--solid-card-border)] flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                                    <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                                    <span className="truncate">{att.filename}</span>
                                  </div>
                                  <div className="text-[10.5px] text-[var(--text-muted)] flex items-center gap-2 mt-0.5">
                                    <span>{formatBytes(att.size_bytes)}</span>
                                    <span>•</span>
                                    <span className="truncate">{att.mime_type}</span>
                                  </div>
                                  {att.is_dangerous_executable && (
                                    <div className="text-[10.5px] text-[var(--status-danger-text)] font-semibold flex items-center gap-1 mt-0.5">
                                      <ShieldAlert className="w-3 h-3 shrink-0" /> Executable file — do not run untrusted!
                                    </div>
                                  )}
                                </div>
                                <GlassButton
                                  variant="secondary"
                                  size="sm"
                                  loading={downloadingAttId === att.id}
                                  onClick={() => handleDownloadAttachment(att)}
                                  testId={`tempmail-download-att-${att.id}`}
                                >
                                  <Download className="w-3.5 h-3.5" /> Save
                                </GlassButton>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </GlassCard>
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 2: SESSION HISTORY & RECOVERY
           =================================================================== */}
        {activeTab === 'history' && (
          <div className="space-y-4" data-testid="tempmail-history-view">
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold">Persisted Mailbox Session History</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Switch back to earlier addresses to check late-arriving emails. Session tokens and restore keys remain sealed in {secretBackendLabel}.
                  </p>
                </div>
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={creatingMailbox}
                  onClick={() => handleCreateMailbox(true)}
                >
                  <Plus className="w-3.5 h-3.5" /> New Mailbox
                </GlassButton>
              </div>

              {mailboxes.length === 0 ? (
                <EmptyStatePanel
                  icon={<History className="w-7 h-7" />}
                  title="No Mailboxes in Session History"
                  description="Create a temporary or custom-domain mailbox in Unified Inbox to persist it across sessions."
                />
              ) : (
                <div className="space-y-2.5">
                  {mailboxes.map((mbx) => (
                    <div
                      key={mbx.id}
                      data-testid={`tempmail-history-item-${mbx.id}`}
                      className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        mbx.is_active
                          ? 'liquid-active-pill border-[var(--nexus-accent)]'
                          : 'glass-track border-[var(--solid-card-border)]'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="text-sm font-bold font-mono break-all">
                            {mbx.address}
                          </code>
                          {mbx.is_active && <Badge tone="cyan">Active</Badge>}
                          <Badge
                            tone={
                              mbx.status === 'active'
                                ? 'green'
                                : mbx.status === 'expired'
                                  ? 'red'
                                  : 'amber'
                            }
                          >
                            {mbx.status}
                          </Badge>
                          <Badge tone="neutral">{mbx.provider_name}</Badge>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            {mbx.message_count} message(s) ({mbx.unread_count} unread)
                          </span>
                          <span>•</span>
                          <span>Created {formatRelativeTime(mbx.created_at)}</span>
                          <span>•</span>
                          <span>{mbx.retention_label}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <GlassButton
                          variant="ghost"
                          size="sm"
                          onClick={() => markCopied(`hist-${mbx.id}`, mbx.address, 'Address')}
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </GlassButton>
                        {!mbx.is_active && (
                          <GlassButton
                            variant="secondary"
                            size="sm"
                            onClick={() => handleSwitchMailbox(mbx.id)}
                            testId={`tempmail-switch-btn-${mbx.id}`}
                          >
                            Switch & Sync
                          </GlassButton>
                        )}
                        <GlassButton
                          variant="danger"
                          size="sm"
                          onClick={() => setDeleteTargetMailbox(mbx)}
                          testId={`tempmail-remove-mbx-btn-${mbx.id}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove…
                        </GlassButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>
        )}

        {/* ===================================================================
            TAB 3: PRIVATE MAILBOX (CUSTOM DOMAIN CATCH-ALL IMAP)
           =================================================================== */}
        {activeTab === 'private_imap' && privateImap && (
          <div className="space-y-4" data-testid="tempmail-private-imap-view">
            {/* Three Truthful Diagnostic Telemetry Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <TelemetryCard className="p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    1. IMAP TLS & Auth
                  </span>
                  <StatusBadge
                    label={
                      privateImap.connection_status === 'verified'
                        ? 'Verified'
                        : privateImap.connection_status === 'auth_failed'
                          ? 'Auth Failed'
                          : privateImap.connection_status === 'connection_failed'
                            ? 'Failed'
                            : 'Unconfigured'
                    }
                    tone={
                      privateImap.connection_status === 'verified'
                        ? 'success'
                        : privateImap.connection_status === 'unconfigured'
                          ? 'neutral'
                          : 'danger'
                    }
                  />
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {privateImap.connection_detail}
                </p>
              </TelemetryCard>

              <TelemetryCard className="p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    2. Domain DNS MX
                  </span>
                  <StatusBadge
                    label={
                      privateImap.mx_status === 'valid'
                        ? 'MX Active'
                        : privateImap.mx_status === 'unchecked'
                          ? 'Unchecked'
                          : 'No MX Found'
                    }
                    tone={
                      privateImap.mx_status === 'valid'
                        ? 'success'
                        : privateImap.mx_status === 'unchecked'
                          ? 'neutral'
                          : 'warning'
                    }
                  />
                </div>
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  {privateImap.mx_hosts.length > 0
                    ? privateImap.mx_hosts.join(', ')
                    : 'Save your custom domain to inspect live MX routing records.'}
                </p>
              </TelemetryCard>

              <TelemetryCard className="p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    3. Catch-All Routing
                  </span>
                  <StatusBadge
                    label={
                      privateImap.catch_all_status === 'verified'
                        ? 'Empirically Verified'
                        : privateImap.catch_all_status === 'unverified_ready'
                          ? 'Unverified (Ready)'
                          : 'Unverified'
                    }
                    tone={
                      privateImap.catch_all_status === 'verified'
                        ? 'success'
                        : privateImap.catch_all_status === 'unverified_ready'
                          ? 'warning'
                          : 'neutral'
                    }
                  />
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {privateImap.catch_all_status === 'verified'
                    ? 'Wildcard alias delivery confirmed in IMAP INBOX.'
                    : 'IMAP login alone does not prove catch-all routing — run delivery probe below.'}
                </p>
              </TelemetryCard>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <GlassCard className="lg:col-span-7 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold">
                      Private Custom-Domain Catch-All IMAP Configuration
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Generate unlimited <code className="font-mono">random@yourdomain.com</code> aliases backed by your own mail server (Fastmail, Migadu, Proton Bridge, Purelymail, Zoho, or self-hosted Dovecot/Stalwart).
                    </p>
                  </div>
                </div>

                <form onSubmit={(e) => handleSavePrivateImap(e, false)} className="space-y-3.5">
                  <label className="inline-flex items-center gap-2.5 text-xs font-semibold cursor-pointer select-none">
                    <input
                      data-testid="tempmail-imap-enabled-checkbox"
                      type="checkbox"
                      checked={imapEnabled}
                      onChange={(e) => setImapEnabled(e.target.checked)}
                      className="rounded accent-[var(--nexus-accent)]"
                    />
                    <span>Enable Private Domain Alias Generation</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium mb-1">IMAP Server Host</label>
                      <input
                        data-testid="tempmail-imap-host-input"
                        type="text"
                        required={imapEnabled}
                        value={imapHost}
                        onChange={(e) => setImapHost(e.target.value)}
                        placeholder="imap.migadu.com"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Port</label>
                      <input
                        data-testid="tempmail-imap-port-input"
                        type="number"
                        min={1}
                        max={65535}
                        value={imapPort}
                        onChange={(e) => setImapPort(Number(e.target.value))}
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Transport Security</label>
                      <select
                        data-testid="tempmail-imap-security-select"
                        value={imapSecurity}
                        onChange={(e) => {
                          const mode = e.target.value === 'starttls' ? 'starttls' : 'tls';
                          setImapSecurity(mode);
                          if (mode === 'starttls' && imapPort === 993) setImapPort(143);
                          if (mode === 'tls' && imapPort === 143) setImapPort(993);
                        }}
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      >
                        <option value="tls">Implicit TLS / SSL (Port 993 — Recommended)</option>
                        <option value="starttls">Explicit STARTTLS Upgrade (Port 143)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Custom Catch-All Domain
                      </label>
                      <input
                        data-testid="tempmail-imap-domain-input"
                        type="text"
                        required={imapEnabled}
                        value={imapCustomDomain}
                        onChange={(e) => setImapCustomDomain(e.target.value)}
                        placeholder="yourdomain.com"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Catch-All Account Login / Email
                      </label>
                      <input
                        data-testid="tempmail-imap-email-input"
                        type="text"
                        required={imapEnabled}
                        value={imapAccountEmail}
                        onChange={(e) => setImapAccountEmail(e.target.value)}
                        placeholder="catchall@yourdomain.com"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium mb-1">
                        App Password{' '}
                        {privateImap.has_saved_password && (
                          <span className="text-[var(--status-success-text)] font-semibold">(Saved in Vault)</span>
                        )}
                      </label>
                      <input
                        data-testid="tempmail-imap-password-input"
                        type="password"
                        autoComplete="off"
                        value={imapPasswordDraft}
                        onChange={(e) => setImapPasswordDraft(e.target.value)}
                        placeholder={
                          privateImap.has_saved_password
                            ? '•••••••••••• (Leave blank to keep saved)'
                            : 'Enter dedicated IMAP App Password…'
                        }
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl p-3 glass-track border border-[var(--solid-card-border)] flex items-start gap-2.5 text-[11.5px] text-[var(--text-muted)]">
                    <Shield className="w-4 h-4 text-[var(--nexus-accent)] shrink-0 mt-0.5" />
                    <span>
                      Protected by <strong>{privateImap.secret_backend}</strong>. Your App Password is never stored in SQLite plaintext, never logged, and never returned to the UI. X.509 server certificates are strictly verified via WebPKI roots.
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {privateImap.has_saved_password ? (
                      <GlassButton
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={(e) => handleSavePrivateImap(e, true)}
                      >
                        Clear Saved Password
                      </GlassButton>
                    ) : (
                      <span />
                    )}

                    <GlassButton
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={savingImap}
                      testId="tempmail-imap-save-btn"
                    >
                      <ShieldCheck className="w-4 h-4" /> Save & Verify IMAP Connection
                    </GlassButton>
                  </div>
                </form>
              </GlassCard>

              {/* Right Column: Catch-All Delivery Probe & Alias Generator */}
              <GlassCard className="lg:col-span-5 p-5 space-y-4">
                <h3 className="text-base font-bold">Catch-All Delivery Verification & Aliases</h3>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Authenticating to IMAP proves your mailbox credentials work, <strong>not</strong> that your DNS/mail host forwards arbitrary{' '}
                  <code className="font-mono">*@{privateImap.custom_domain || 'yourdomain.com'}</code> aliases into this inbox.
                </p>

                {privateImap.catch_all_probe_address ? (
                  <div className="p-3.5 rounded-2xl glass-track border border-[var(--solid-card-border)] space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      Unique Catch-All Probe Address
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <code
                        data-testid="tempmail-probe-address"
                        className="text-xs font-bold font-mono break-all select-all"
                      >
                        {privateImap.catch_all_probe_address}
                      </code>
                      <GlassButton
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          markCopied(
                            'probe-addr',
                            privateImap.catch_all_probe_address,
                            'Probe address'
                          )
                        }
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </GlassButton>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Send a quick test email from any external account to the probe address above, then click Verify below.
                    </p>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      loading={verifyingCatchAll}
                      disabled={privateImap.connection_status !== 'verified'}
                      onClick={handleVerifyCatchAllProbe}
                      testId="tempmail-verify-catchall-btn"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Verify Catch-All Delivery in INBOX
                    </GlassButton>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl glass-track border border-[var(--solid-card-border)] text-xs text-[var(--text-muted)]">
                    Save your IMAP host and custom domain first to generate a catch-all verification probe address.
                  </div>
                )}

                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                  <div className="text-xs font-semibold">Instant Custom-Domain Alias</div>
                  <GlassButton
                    variant="primary"
                    size="md"
                    className="w-full"
                    disabled={
                      !privateImap.enabled || privateImap.connection_status !== 'verified'
                    }
                    loading={creatingMailbox}
                    onClick={async () => {
                      setSelectedProvider('private_imap');
                      try {
                        const res = await nexusRpc<{ mailbox: TempMailMailbox }>(
                          'tempmail_create_mailbox',
                          {
                            provider_id: 'private_imap',
                            domain: privateImap.custom_domain,
                            custom_username: null,
                            allow_public_inbox: false,
                          }
                        );
                        setActiveMailbox(res.mailbox);
                        await loadInitialState(false);
                        setActiveTab('inbox');
                        notify(`Created private alias ${res.mailbox.address}`, 'success');
                      } catch (err: unknown) {
                        notify(
                          err instanceof Error ? err.message : 'Failed to create alias',
                          'error'
                        );
                      }
                    }}
                    testId="tempmail-generate-private-alias-btn"
                  >
                    <Plus className="w-4 h-4" /> Generate Random @{privateImap.custom_domain || 'domain'} Alias
                  </GlassButton>
                </div>
              </GlassCard>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 4: PROVIDER HEALTH, CIRCUIT BREAKERS & COMPATIBILITY MATRIX
           =================================================================== */}
        {activeTab === 'providers' && (
          <div className="space-y-4" data-testid="tempmail-providers-view">
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold">
                    Multi-Provider Health, Circuit Breakers & Capability Matrix
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Automatic new-mailbox creation routes through healthy private providers and fails over cleanly when a provider rate-limits or goes offline.
                  </p>
                </div>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  loading={refreshingProviders}
                  onClick={handleRefreshProviders}
                  testId="tempmail-refresh-providers-btn"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Probe Providers
                </GlassButton>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {providers.map((p) => (
                  <div
                    key={p.provider_id}
                    data-testid={`tempmail-provider-card-${p.provider_id}`}
                    className="p-4 rounded-2xl glass-track border border-[var(--solid-card-border)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {p.circuit_state === 'closed' ? (
                          <Wifi className="w-4 h-4 text-[var(--status-success-text)]" />
                        ) : (
                          <WifiOff className="w-4 h-4 text-[var(--status-warning-text)]" />
                        )}
                        <span className="text-sm font-bold">{p.display_name}</span>
                        {p.capabilities.is_public_inbox ? (
                          <Badge tone="amber">Public Opt-In</Badge>
                        ) : (
                          <Badge tone="green">Private Auth</Badge>
                        )}
                      </div>

                      <StatusBadge
                        label={
                          p.circuit_state === 'open'
                            ? `Cooldown (${p.cooldown_remaining_secs}s)`
                            : p.latency_ms !== null
                              ? `${p.latency_ms} ms`
                              : 'Standby'
                        }
                        tone={
                          p.circuit_state === 'open'
                            ? 'warning'
                            : p.healthy
                              ? 'success'
                              : 'neutral'
                        }
                      />
                    </div>

                    <p className="text-xs text-[var(--text-muted)]">
                      {p.capabilities.retention_summary}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{p.domains.length} Domain(s)</Badge>
                      {p.radar_status === 'clean' && (
                        <span data-testid="tempmail-radar-clean-badge">
                          <Badge tone="green">Radar: Clean ✓</Badge>
                        </span>
                      )}
                      {p.radar_status === 'partial' && (
                        <span data-testid="tempmail-radar-partial-badge">
                          <Badge tone="amber">Radar: Mixed</Badge>
                        </span>
                      )}
                      {p.radar_status === 'listed' && (
                        <span data-testid="tempmail-radar-listed-badge">
                          <Badge tone="red">Radar: Listed ⚠</Badge>
                        </span>
                      )}
                      {p.capabilities.supports_custom_username && (
                        <Badge tone="cyan">Custom User ✓</Badge>
                      )}
                      {p.capabilities.supports_attachments && (
                        <Badge tone="cyan">Attachments ✓</Badge>
                      )}
                      {p.capabilities.supports_realtime_push && (
                        <Badge tone="green">Real-Time SSE ✓</Badge>
                      )}
                      {p.capabilities.supports_session_recovery && (
                        <Badge tone="neutral">Session Recovery ✓</Badge>
                      )}
                    </div>

                    {p.last_error && (
                      <p className="text-[11px] text-[var(--status-warning-text)] truncate" title={p.last_error}>
                        Last diagnostic: {p.last_error}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </GlassCard>

            {/* Honest Website Compatibility Disclosure */}
            <GlassCard className="p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Shield className="w-4 h-4 text-[var(--nexus-accent)]" />
                <span>Blocklist Radar & Website Acceptance Guidance</span>
              </div>
              <div data-testid="tempmail-radar-guidance" className="space-y-2.5">
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Every provider domain is checked against the open-source disposable-domain
                  blocklists (11,000+ domains, auto-refreshed weekly) that platforms like GitHub,
                  Discord and many SaaS sites use to reject signups. <strong>Radar-Clean ✓</strong>{' '}
                  means the domain is not on those lists; <strong>Radar-Listed ⚠</strong> means it
                  is, and signup rejection is likely. Auto mode now prefers Radar-Clean pools
                  first.
                </p>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                <strong>The honest truth about “works everywhere”:</strong> every public temporary-email
                domain eventually lands on these lists — no provider can guarantee universal acceptance.
                For signups that must never be rejected, configure your own domain in{' '}
                <strong>Private Mailbox (IMAP)</strong> (a domain costs a few dollars a year and is
                never listed), or use a legitimate alias-forwarding service. NEXUS never spoofs
                identity or circumvents platform security controls.
              </p>
              </div>

              <div className="pt-1 space-y-2" data-testid="tempmail-lol-key-section">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  <KeyRound className="w-3.5 h-3.5" /> TempMail.lol API Key (optional — free account)
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    data-testid="tempmail-lol-key-input"
                    type="password"
                    value={lolApiKey}
                    onChange={(e) => setLolApiKey(e.target.value)}
                    placeholder="tempmail.2026…  — create free at tempmail.lol/account"
                    className="liquid-input flex-1 min-w-[240px] rounded-xl px-3 py-2 text-xs font-mono"
                  />
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    loading={savingLolKey}
                    onClick={() => void handleSaveLolKey(false)}
                    testId="tempmail-lol-key-save-btn"
                  >
                    Save Key
                  </GlassButton>
                  <GlassButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setLolApiKey('');
                      void handleSaveLolKey(true);
                    }}
                  >
                    Clear
                  </GlassButton>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  The key is sealed in the OS Credential Vault (never plaintext SQLite) and enables
                  TempMail.lol inbox provisioning for sites that accept its rotating domains.
                </p>
              </div>
            </GlassCard>
          </div>
        )}
      </AnimatedTabViewport>

      {/* =====================================================================
          MODAL 1: EXTERNAL LINK DESTINATION INSPECTOR (ZERO AUTO-OPEN)
         ===================================================================== */}
      <GlassModal
        open={inspectedLink !== null}
        onClose={() => setInspectedLink(null)}
        title="Inspect External Email Link"
        maxWidth="max-w-lg"
      >
        {inspectedLink && (
          <div className="space-y-4" data-testid="tempmail-link-inspector-modal">
            <div className="p-3.5 rounded-xl glass-track border border-[var(--solid-card-border)] space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Destination Host
              </div>
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[var(--nexus-accent)] shrink-0" />
                <code className="text-sm font-bold font-mono break-all">
                  {inspectedLink.destination_domain}
                </code>
                <Badge tone={inspectedLink.is_unencrypted_http ? 'amber' : 'green'}>
                  {inspectedLink.scheme.toUpperCase()}
                </Badge>
              </div>
            </div>

            {inspectedLink.warning && (
              <div className="rounded-xl tone-warning-badge p-3 flex items-start gap-2 text-xs">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{inspectedLink.warning}</span>
              </div>
            )}

            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Full Target URL
              </div>
              <pre className="p-3 rounded-xl glass-track border border-[var(--solid-card-border)] text-[11px] font-mono whitespace-pre-wrap break-all max-h-36 overflow-y-auto select-all">
                {inspectedLink.url}
              </pre>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <GlassButton
                variant="ghost"
                size="sm"
                onClick={() => {
                  markCopied('inspected-url', inspectedLink.url, 'Link URL');
                }}
              >
                <Copy className="w-3.5 h-3.5" /> Copy URL
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="sm"
                onClick={() => setInspectedLink(null)}
              >
                Cancel
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                onClick={() => {
                  const target = inspectedLink.url;
                  setInspectedLink(null);
                  openExternalUrl(target);
                }}
                testId="tempmail-confirm-open-link-btn"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open in Default Browser
              </GlassButton>
            </div>
          </div>
        )}
      </GlassModal>

      {/* =====================================================================
          MODAL 2: MAILBOX REMOVAL (LOCAL HISTORY vs REMOTE ACCOUNT DELETION)
         ===================================================================== */}
      <GlassModal
        open={deleteTargetMailbox !== null}
        onClose={() => !deletingMailboxBusy && setDeleteTargetMailbox(null)}
        title="Remove Mailbox"
        maxWidth="max-w-md"
      >
        {deleteTargetMailbox && (
          <div className="space-y-4" data-testid="tempmail-delete-mailbox-modal">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Choose how to remove{' '}
              <code className="font-mono font-bold">{deleteTargetMailbox.address}</code> (
              {deleteTargetMailbox.provider_name}):
            </p>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={deletingMailboxBusy}
                onClick={() => executeDeleteMailbox(false)}
                data-testid="tempmail-delete-local-only-btn"
                className="w-full text-left p-3.5 rounded-xl glass-track border border-[var(--solid-card-border)] hover:border-[var(--nexus-accent)] transition-colors space-y-1"
              >
                <div className="text-xs font-bold">Remove from Local History Only</div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Clears cached messages and local credentials in NEXUS while leaving the remote address until natural provider expiry.
                </p>
              </button>

              {deleteTargetMailbox.capabilities.supports_remote_delete_mailbox && (
                <button
                  type="button"
                  disabled={deletingMailboxBusy}
                  onClick={() => executeDeleteMailbox(true)}
                  data-testid="tempmail-delete-remote-and-local-btn"
                  className="w-full text-left p-3.5 rounded-xl tone-danger-badge hover:opacity-95 transition-opacity space-y-1"
                >
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5" /> Delete Remote Mailbox & Purge Locally
                  </div>
                  <p className="text-[11px] opacity-90 font-normal">
                    Requests immediate permanent deletion on {deleteTargetMailbox.provider_name}, destroys sealed credentials, and wipes local messages.
                  </p>
                </button>
              )}
            </div>

            <div className="flex justify-end">
              <GlassButton
                variant="ghost"
                size="sm"
                disabled={deletingMailboxBusy}
                onClick={() => setDeleteTargetMailbox(null)}
              >
                Cancel
              </GlassButton>
            </div>
          </div>
        )}
      </GlassModal>
    </div>
  );
};
