import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  Download,
  Edit3,
  Eye,
  FileText,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Play,
  Plus,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  WifiOff,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  AiAttachment,
  AiChatMessage,
  AppSettings,
  OmniMessageMetadata,
  OmniSecondaryProvider,
  OmniToolDefinition,
  OmniToolOutput,
  OmniToolTrace,
} from '../types/nexus';
import { formatBytes, nexusRpc } from '../api/client';
import {
  isDeterministicLocalQuery,
  LiveOmniExecution,
  nexusAiStore,
  useNexusAiStore,
} from '../api/aiService';
import {
  Badge,
  ConfirmDialog,
  GlassButton,
  GlassCard,
  GlassModal,
  SectionHeader,
  StatusBadge,
  TelemetryCard,
} from '../components/GlassUI';
import { fireButtonFx } from '../utils/buttonFx';
import { NexusSlider } from '../components/NexusSlider';
import { AiMarkdown } from '../components/AiMarkdown';

interface Props {
  settings: AppSettings;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const SUGGESTED_QWEN35_MODELS = [
  {
    id: 'huihui_ai/qwen3.5-abliterated:9b',
    label: 'huihui_ai/qwen3.5-abliterated:9b',
    desc: 'Qwen 3.5 9B • Uncensored Multimodal Vision & Reasoning • ~6.2 GB',
  },
  {
    id: 'qwen3.5:9b',
    label: 'qwen3.5:9b',
    desc: 'Official Qwen 3.5 9B • Multimodal Vision & Reasoning • ~6.6 GB',
  },
  {
    id: 'qwen3.5:4b',
    label: 'qwen3.5:4b',
    desc: 'Official Qwen 3.5 4B • Low-Latency Fast Tier • ~3.1 GB',
  },
  {
    id: 'qwen3.5:27b',
    label: 'qwen3.5:27b',
    desc: 'Official Qwen 3.5 27B • Deep Architecture, Math & Coding • ~17 GB',
  },
];

const STARTER_PROMPTS = [
  {
    title: 'Precision Math & Verification',
    mode: 'TOOL • 0ms Exact',
    prompt:
      'Compute (987654321 * 123456789) - 111111111 and 7^256 mod 13 with exact integer precision.',
  },
  {
    title: 'Satellite Power & Orbital Audit',
    mode: 'DEEP • Dual-Method',
    prompt:
      'A LEO satellite in a 550 km circular Earth orbit has a 240 Wh battery with an 18% usable reserve and a 42 W continuous load. Can it survive a 68-minute eclipse? Compute usable energy, exact holdover time, and theoretical two-body orbital period, separating supplied facts from theoretical estimates and unknowns.',
  },
  {
    title: 'Architecture & Bug Audit',
    mode: 'CODE • Static Check',
    prompt:
      'Review a Rust or TypeScript async pipeline for race conditions, loop-bound bugs, dimensional unit mismatches, and clean error recovery.',
  },
  {
    title: 'Binary, Hex & JSON Forensics',
    mode: 'TOOL • Deterministic',
    prompt:
      'Decode binary 01001110 01000101 01011000 01010101 01010011 to ASCII text and explain each byte.',
  },
];

function modeBadgeTone(
  mode?: string
): 'blue' | 'cyan' | 'violet' | 'emerald' | 'amber' | 'neutral' {
  switch ((mode || '').toUpperCase()) {
    case 'FAST':
      return 'emerald';
    case 'VISION':
      return 'cyan';
    case 'DEEP':
      return 'violet';
    case 'CODE':
      return 'blue';
    case 'TOOL':
      return 'amber';
    default:
      return 'neutral';
  }
}

const ThinkingAccordion: React.FC<{
  thinking: string;
  isStreamingAnswerEmpty: boolean;
}> = ({ thinking, isStreamingAnswerEmpty }) => {
  // Never leak raw reasoning uninvited: stays collapsed unless user explicitly opens it
  const [isOpen, setIsOpen] = useState<boolean>(false);

  if (!thinking.trim()) return null;

  return (
    <div
      data-testid="ai-thinking-panel"
      className="mb-2.5 rounded-xl solid-surface-subtle overflow-hidden"
    >
      <button
        type="button"
        data-testid="ai-thinking-toggle-btn"
        onClick={() => setIsOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] glass-hover transition"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Brain className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
          <span>Reasoning Trace</span>
          {isStreamingAnswerEmpty && (
            <span className="text-[11px] text-[var(--nexus-accent-ink)] animate-pulse">
              Synthesizing…
            </span>
          )}
        </span>
        {isOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        )}
      </button>
      {isOpen && (
        <div
          data-testid="ai-thinking-content"
          className="px-3.5 py-2.5 border-t border-[var(--solid-card-border)] text-xs text-[var(--text-muted)] leading-relaxed whitespace-pre-wrap font-mono max-h-60 overflow-y-auto"
        >
          {thinking}
        </div>
      )}
    </div>
  );
};

const OmniExecutionBar: React.FC<{
  metadata?: OmniMessageMetadata | null;
  liveExecution?: LiveOmniExecution | null;
  fallbackModel?: string;
}> = ({ metadata, liveExecution, fallbackModel }) => {
  const [evidenceOpen, setEvidenceOpen] = useState(false);

  const execMode =
    metadata?.execution_mode || liveExecution?.executionMode || '';
  const providerUsed =
    metadata?.provider_used || liveExecution?.providerUsed || 'local_ollama';
  const modelUsed =
    metadata?.model_used || liveExecution?.modelUsed || fallbackModel || 'Qwen 3.5';
  const escalatedFrom =
    metadata?.escalated_from || liveExecution?.escalatedFrom || null;
  const tools: OmniToolTrace[] =
    (metadata?.tools && metadata.tools.length > 0
      ? metadata.tools
      : liveExecution?.tools) || [];
  const verification =
    metadata?.verification || liveExecution?.verification || null;

  if (!execMode && tools.length === 0 && !verification) {
    return null;
  }

  const verifStatus = verification?.status || 'model_only';
  const hasEvidence =
    tools.length > 0 ||
    Boolean(verification?.evidence?.length) ||
    Boolean(verification?.confirmed_errors?.length);

  return (
    <div className="space-y-1.5">
      <div
        data-testid="ai-omnibrain-bar"
        className="flex flex-wrap items-center gap-1.5 text-[11px]"
      >
        {execMode && (
          <span data-testid="ai-exec-mode-badge">
            <Badge tone={modeBadgeTone(execMode) === 'emerald' ? 'green' : modeBadgeTone(execMode) === 'amber' ? 'amber' : modeBadgeTone(execMode) === 'cyan' ? 'cyan' : modeBadgeTone(execMode) === 'violet' ? 'violet' : modeBadgeTone(execMode) === 'blue' ? 'blue' : 'neutral'}>
              <Zap className="w-2.5 h-2.5" />
              {execMode}
            </Badge>
          </span>
        )}

        {providerUsed && providerUsed.startsWith('openai_compatible:') && (
          <Badge tone="cyan">
            <Globe className="w-2.5 h-2.5" />
            Failover: {providerUsed.replace(/^openai_compatible:/, '')}
          </Badge>
        )}

        {escalatedFrom && (
          <span data-testid="ai-escalation-badge">
            <Badge tone="violet">
              <ArrowUpRight className="w-2.5 h-2.5" />
              Escalated from {escalatedFrom}
            </Badge>
          </span>
        )}

        {tools.map((t, idx) => (
          <button
            key={`${t.tool}_${idx}`}
            type="button"
            data-testid="ai-tool-chip"
            onClick={() => setEvidenceOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--solid-card-elevated)] border border-[var(--solid-card-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition font-mono text-[10.5px]"
            title={`${t.title}: ${t.summary}`}
          >
            <Wrench className="w-2.5 h-2.5 text-[var(--nexus-accent-ink)] shrink-0" />
            <span>{t.tool}</span>
            <span className="text-[var(--text-muted)] tabular-nums">
              {t.duration_ms}ms
            </span>
          </button>
        ))}

        {verifStatus === 'verified' && (
          <button
            type="button"
            data-testid="ai-verification-badge"
            onClick={() => hasEvidence && setEvidenceOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 font-semibold text-[10.5px]"
          >
            <ShieldCheck className="w-3 h-3 shrink-0" />
            <span>
              Verified
              {verification?.checks_run
                ? ` (${verification.checks_passed}/${verification.checks_run})`
                : ''}
            </span>
          </button>
        )}

        {verifStatus === 'self_corrected' && (
          <button
            type="button"
            data-testid="ai-verification-badge"
            onClick={() => setEvidenceOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/12 border border-sky-500/30 text-sky-500 font-semibold text-[10.5px]"
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            <span>Self-Corrected</span>
          </button>
        )}

        {verifStatus === 'advisory' && (
          <button
            type="button"
            data-testid="ai-verification-badge"
            onClick={() => setEvidenceOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/12 border border-amber-500/30 text-amber-500 font-semibold text-[10.5px]"
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span>Audit Note</span>
          </button>
        )}

        {verification?.dual_method_verified && (
          <span
            data-testid="ai-dual-method-badge"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 font-medium text-[10.5px]"
            title="Verified via two independent mathematical domains (e.g. Wh/W hours vs SI Joules/Seconds)"
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            <span>Dual-Method Exact</span>
          </span>
        )}

        {metadata?.ttft_ms !== undefined && metadata.ttft_ms > 0 && (
          <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums ml-auto">
            TTFT {Math.round(metadata.ttft_ms)}ms
            {metadata.latency_ms ? ` • Total ${Math.round(metadata.latency_ms)}ms` : ''}
          </span>
        )}
      </div>

      {evidenceOpen && hasEvidence && (
        <div
          data-testid="ai-verification-drawer"
          className="rounded-xl p-3 solid-surface-subtle space-y-2 text-xs"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
            <span>
              OmniBrain Verification & Tool Evidence • Routed to{' '}
              <code className="font-mono text-[var(--nexus-accent-ink)]">{modelUsed}</code>
            </span>
            <button
              type="button"
              onClick={() => setEvidenceOpen(false)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {tools.map((t, i) => (
            <div
              key={i}
              className="text-[11px] text-[var(--text-secondary)] flex items-start gap-2"
            >
              <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-[var(--text-primary)]">
                  {t.title}
                </span>{' '}
                <span className="text-[var(--text-muted)]">({t.duration_ms}ms):</span>{' '}
                <span>{t.summary}</span>
              </div>
            </div>
          ))}
          {verification?.evidence?.map((evLine, idx) => (
            <div
              key={`ev_${idx}`}
              className="text-[11px] font-mono text-[var(--text-muted)] pl-5"
            >
              {evLine}
            </div>
          ))}
          {verification?.confirmed_errors?.map((errLine, idx) => (
            <div
              key={`err_${idx}`}
              className="text-[11px] text-amber-500 pl-5"
            >
              Reconciled: {errLine}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const AiAssistant: React.FC<Props> = ({ notify }) => {
  const ai = useNexusAiStore();

  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [convSearch, setConvSearch] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [configTab, setConfigTab] = useState<
    'runtime' | 'memory' | 'providers' | 'tools'
  >('runtime');
  const [omniTools, setOmniTools] = useState<OmniToolDefinition[]>([]);
  const [selectedToolName, setSelectedToolName] = useState<string>(
    'dimensional_physics_engine'
  );
  const [toolInputDraft, setToolInputDraft] = useState<string>(
    'A CubeSat has a 240 Wh battery with 18% usable margin and 42 W emergency load during a 95 minute eclipse at 550 km circular orbit. How long will emergency power last?'
  );
  const [toolExecResult, setToolExecResult] = useState<OmniToolOutput | null>(null);
  const [runningToolExec, setRunningToolExec] = useState(false);
  const [modelInspectDetails, setModelInspectDetails] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [inspectingModel, setInspectingModel] = useState(false);

  // Runtime config draft fields
  const [endpointDraft, setEndpointDraft] = useState(ai.config.endpoint_url);
  const [sysPromptDraft, setSysPromptDraft] = useState(ai.config.system_prompt);

  // Memory form draft
  const [memKeyDraft, setMemKeyDraft] = useState('');
  const [memContentDraft, setMemContentDraft] = useState('');

  // Secondary provider draft
  const [provNameDraft, setProvNameDraft] = useState('');
  const [provUrlDraft, setProvUrlDraft] = useState('');
  const [provModelDraft, setProvModelDraft] = useState('qwen3.5-plus');
  const [provKeyDraft, setProvKeyDraft] = useState('');
  const [provVisionDraft, setProvVisionDraft] = useState(true);

  // Conversation rename & delete dialogs
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteConvTarget, setDeleteConvTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);

  // Inline message editing
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editMsgDraft, setEditMsgDraft] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const copyMsgTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyMsgTimerRef.current !== null) {
        window.clearTimeout(copyMsgTimerRef.current);
      }
    };
  }, []);

  const flashCopiedMsg = (id: string) => {
    setCopiedMsgId(id);
    if (copyMsgTimerRef.current !== null) {
      window.clearTimeout(copyMsgTimerRef.current);
    }
    copyMsgTimerRef.current = window.setTimeout(() => {
      copyMsgTimerRef.current = null;
      setCopiedMsgId(null);
    }, 1500);
  };

  // Image lightbox modal
  const [lightboxAtt, setLightboxAtt] = useState<AiAttachment | null>(null);

  // Explicit model pull modal + confirmation step
  const [pullModalOpen, setPullModalOpen] = useState(false);
  const [pullModelInput, setPullModelInput] = useState('qwen3.5:9b');
  const [pullConfirmTarget, setPullConfirmTarget] = useState<string | null>(null);

  // Drag-and-drop highlight
  const [dragActive, setDragActive] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef<boolean>(true);

  useEffect(() => {
    nexusAiStore.ensureInitialized();
  }, []);

  useEffect(() => {
    setEndpointDraft(ai.config.endpoint_url);
  }, [ai.config.endpoint_url]);

  useEffect(() => {
    setSysPromptDraft(ai.config.system_prompt);
  }, [ai.config.system_prompt]);

  useEffect(() => {
    if (!configOpen || configTab !== 'tools') return;
    nexusRpc<OmniToolDefinition[]>('ai_tools_list')
      .then((list) => {
        if (Array.isArray(list)) setOmniTools(list);
      })
      .catch(() => {});
  }, [configOpen, configTab]);

  const handleRunOmniTool = async () => {
    setRunningToolExec(true);
    try {
      const raw = await nexusRpc<
        { count?: number; outputs?: OmniToolOutput[] } | OmniToolOutput[]
      >('ai_tool_execute', {
        prompt: toolInputDraft,
      });
      const list = Array.isArray(raw) ? raw : raw?.outputs || [];
      const first = list[0] || null;
      setToolExecResult(first);
      if (!first) {
        notify('No deterministic tool matched that prompt; add numbers, units, JSON, hex, or code.', 'info');
      }
    } catch (err) {
      notify(String(err), 'error');
    } finally {
      setRunningToolExec(false);
    }
  };

  const handleInspectActiveModel = async () => {
    const targetModel = ai.config.selected_model || ai.status?.models[0]?.name || 'qwen3.5:9b';
    setInspectingModel(true);
    try {
      const info = await nexusRpc<Record<string, unknown>>('ai_inspect_model', {
        model: targetModel,
      });
      setModelInspectDetails(info);
    } catch (err) {
      notify(`Model inspection requires active Ollama server: ${String(err)}`, 'info');
    } finally {
      setInspectingModel(false);
    }
  };

  // Smooth auto-height composer resize (40px rest -> 144px max)
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = '40px';
    const next = Math.min(144, Math.max(40, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [ai.composerText]);

  const isAutoRouting = ai.config.routing_mode !== 'manual';

  const selectedModel = useMemo(() => {
    if (!ai.status || ai.status.models.length === 0) return null;
    if (isAutoRouting) {
      const target = ai.config.selected_model || ai.status.selected_model;
      return (
        ai.status.models.find((m) => m.name === target) ||
        ai.status.models.find((m) => m.capabilities.supports_vision) ||
        ai.status.models[0] ||
        null
      );
    }
    const target = ai.config.selected_model || ai.status.selected_model;
    return ai.status.models.find((m) => m.name === target) || ai.status.models[0] || null;
  }, [ai.status, ai.config.selected_model, isAutoRouting]);

  const hasEnabledFallback = useMemo(
    () => Boolean((ai.config.fallback_providers || []).some((p) => p.enabled)),
    [ai.config.fallback_providers]
  );

  const supportsVision = useMemo(() => {
    const secondaryVision = (ai.config.fallback_providers || []).some(
      (p) => p.enabled && p.supports_vision
    );
    if (!isAutoRouting) {
      return Boolean(selectedModel?.capabilities.supports_vision);
    }
    return (
      Boolean(ai.status?.models.some((m) => m.capabilities.supports_vision)) ||
      secondaryVision
    );
  }, [ai.status, ai.config.fallback_providers, isAutoRouting, selectedModel]);

  const supportsThinking = useMemo(() => {
    if (!isAutoRouting) {
      return Boolean(selectedModel?.capabilities.supports_thinking);
    }
    return Boolean(ai.status?.models.some((m) => m.capabilities.supports_thinking));
  }, [ai.status, isAutoRouting, selectedModel]);

  const canSendCurrentDraft = useMemo(() => {
    const hasContent =
      Boolean(ai.composerText.trim()) || ai.pendingAttachments.length > 0;
    if (!hasContent || ai.uploadingAttachment) return false;
    if (selectedModel || hasEnabledFallback) return true;
    return (
      ai.pendingAttachments.length === 0 &&
      isDeterministicLocalQuery(ai.composerText)
    );
  }, [
    ai.composerText,
    ai.pendingAttachments.length,
    ai.uploadingAttachment,
    selectedModel,
    hasEnabledFallback,
  ]);

  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    if (!q) return ai.conversations;
    return ai.conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q) ||
        c.model.toLowerCase().includes(q)
    );
  }, [ai.conversations, convSearch]);

  const messages = ai.activeConversation?.messages || [];

  // Auto-scroll smoothly when near bottom during active conversation / streaming
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    if (messages.length === 0) {
      el.scrollTop = 0;
      return;
    }
    if (!stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, ai.generating, ai.liveExecution]);

  const handleViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 96;
  };

  const handleSend = async () => {
    if (ai.generating || !canSendCurrentDraft) return;
    stickToBottomRef.current = true;
    try {
      await nexusAiStore.sendMessage();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleAttachFiles = async (fileList: FileList | File[]) => {
    const { added, errors } = await nexusAiStore.addFiles(fileList);
    if (errors.length > 0) {
      for (const e of errors) notify(e, 'error');
    } else if (added.length > 0) {
      notify(
        `Attached ${added.length} item${added.length === 1 ? '' : 's'}.`,
        'info'
      );
    }
  };

  const handleComposerPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) pastedImages.push(f);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      await handleAttachFiles(pastedImages);
    }
  };

  const handleExportMarkdown = () => {
    const conv = ai.activeConversation;
    if (!conv || conv.messages.length === 0) return;
    const lines: string[] = [`# ${conv.title}`, `Model: \`${conv.model}\``, ''];
    for (const m of conv.messages) {
      const heading =
        m.role === 'user' ? '### User' : `### ${m.model || 'Qwen 3.5'}`;
      lines.push(heading);
      if (m.metadata?.execution_mode) {
        lines.push(
          `> Mode: \`${m.metadata.execution_mode}\` • Model: \`${
            m.metadata.model_used || m.model
          }\` • Verification: \`${m.metadata.verification?.status || 'model_only'}\`\n`
        );
      }
      if (m.thinking.trim()) {
        lines.push(
          '<details><summary>Reasoning Trace</summary>\n\n' +
            m.thinking.trim() +
            '\n</details>\n'
        );
      }
      lines.push(m.content.trim());
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${
      conv.title.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48) || 'nexus_ai_chat'
    }.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    notify('Exported conversation as Markdown (.md).', 'success');
  };

  const handleAddProvider = async () => {
    if (!provNameDraft.trim() || !provUrlDraft.trim() || !provModelDraft.trim()) {
      notify('Enter provider name, base URL, and model identifier.', 'error');
      return;
    }
    const nextProv: OmniSecondaryProvider = {
      id: `prov_${Date.now().toString(36)}`,
      name: provNameDraft.trim(),
      kind: 'openai_compatible',
      base_url: provUrlDraft.trim(),
      api_key: provKeyDraft.trim(),
      default_model: provModelDraft.trim(),
      supports_vision: provVisionDraft,
      enabled: true,
    };
    const nextList = [...(ai.config.fallback_providers || []), nextProv];
    await nexusAiStore.updateConfig({ fallback_providers: nextList });
    setProvNameDraft('');
    setProvUrlDraft('');
    setProvKeyDraft('');
    notify(`Added failover provider "${nextProv.name}".`, 'success');
  };

  const connectionBadge = useMemo(() => {
    if (ai.loadingStatus && !ai.status) {
      return { label: 'Checking Ollama…', tone: 'neutral' as const, pulse: true };
    }
    if (!ai.status) {
      return { label: 'Disconnected', tone: 'danger' as const, pulse: false };
    }
    switch (ai.status.state) {
      case 'ready':
        return {
          label: `Ollama Ready (${ai.status.models.length} Qwen 3.5)`,
          tone: 'success' as const,
          pulse: false,
        };
      case 'no_qwen35_models':
        return {
          label: 'No Qwen 3.5 Model',
          tone: 'warning' as const,
          pulse: false,
        };
      case 'ollama_not_installed':
        return {
          label: 'Ollama Not Installed',
          tone: 'danger' as const,
          pulse: false,
        };
      case 'service_not_running':
        return {
          label: 'Ollama Offline',
          tone: 'warning' as const,
          pulse: false,
        };
      default:
        return {
          label: 'Endpoint Unreachable',
          tone: 'danger' as const,
          pulse: false,
        };
    }
  }, [ai.status, ai.loadingStatus]);

  return (
    <div
      data-testid="ai-module"
      className="space-y-4 max-w-6xl mx-auto"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files?.length) {
          handleAttachFiles(e.dataTransfer.files);
        }
      }}
    >
      <SectionHeader
        title="NEXUS AI"
        subtitle="OmniBrain Multimodal Studio — adaptive Qwen 3.5 routing, deterministic tools, vision & self-verification"
        icon={<Bot className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap xl:flex-nowrap items-center gap-2">
            <span data-testid="ai-connection-badge" className="shrink-0">
              <StatusBadge
                label={connectionBadge.label}
                tone={connectionBadge.tone}
                pulse={connectionBadge.pulse}
              />
            </span>
            <GlassButton
              size="sm"
              variant="secondary"
              testId="ai-refresh-btn"
              loading={ai.loadingStatus}
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => nexusAiStore.refreshStatus()}
              title="Re-scan Ollama connection and local Qwen 3.5 models"
            >
              Refresh
            </GlassButton>
            <GlassButton
              size="sm"
              variant="secondary"
              testId="ai-open-pull-btn"
              icon={<HardDriveDownload className="w-3.5 h-3.5" />}
              onClick={() => setPullModalOpen(true)}
              title="Explicitly download a Qwen 3.5 model via Ollama"
            >
              Pull Qwen 3.5
            </GlassButton>
            <GlassButton
              size="sm"
              variant={configOpen ? 'tinted' : 'secondary'}
              testId="ai-config-toggle-btn"
              icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
              onClick={() => setConfigOpen((o) => !o)}
            >
              Runtime Config
            </GlassButton>
          </div>
        }
      />

      {/* Active User-Initiated Model Pull Progress Banner */}
      {ai.pullState && (
        <TelemetryCard padding="p-3.5" testId="ai-pull-progress-banner">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)] truncate">
                  Pulling {ai.pullState.model} — {ai.pullState.status}
                </span>
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {ai.pullState.totalBytes > 0
                    ? `${formatBytes(ai.pullState.completedBytes)} / ${formatBytes(
                        ai.pullState.totalBytes
                      )} (${ai.pullState.percent ?? 0}%)`
                    : ''}
                </span>
              </div>
              <div className="h-2 w-full rounded-full glass-track overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--nexus-accent)] transition-all duration-200"
                  style={{
                    width: `${Math.max(4, Math.min(100, ai.pullState.percent ?? 12))}%`,
                  }}
                />
              </div>
              {ai.pullState.error && (
                <p className="text-xs text-rose-400">{ai.pullState.error}</p>
              )}
            </div>
            {ai.pullState.active && (
              <GlassButton
                size="sm"
                variant="danger"
                testId="ai-pull-cancel-btn"
                icon={<X className="w-3.5 h-3.5" />}
                onClick={() => nexusAiStore.cancelModelPull()}
              >
                Cancel Pull
              </GlassButton>
            )}
          </div>
        </TelemetryCard>
      )}

      {/* Main Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Conversation History Sidebar */}
        {!historyCollapsed && (
          <GlassCard
            surface="solid"
            padding="p-3.5"
            testId="ai-history-panel"
            className="lg:col-span-3 flex flex-col h-[calc(100vh-225px)] min-h-[500px]"
          >
            <div className="flex items-center gap-2 mb-3">
              <GlassButton
                size="sm"
                variant="primary"
                testId="ai-new-chat-btn"
                icon={<MessageSquarePlus className="w-3.5 h-3.5" />}
                onClick={() => nexusAiStore.startNewConversation()}
                className="flex-1"
              >
                New Chat
              </GlassButton>
              <button
                type="button"
                data-testid="ai-collapse-history-btn"
                onClick={() => setHistoryCollapsed(true)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-xl liquid-glass-subtle glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                title="Hide conversation panel"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            <div className="relative mb-2.5">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-testid="ai-conv-search-input"
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                placeholder="Filter conversations…"
                className="liquid-input w-full rounded-xl pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <div
              data-testid="ai-conv-list"
              className="flex-1 overflow-y-auto space-y-1 pr-0.5"
            >
              {filteredConversations.length === 0 ? (
                <div className="py-10 px-2 text-center text-xs text-[var(--text-muted)]">
                  {convSearch.trim()
                    ? 'No conversations match your filter.'
                    : 'No saved conversations yet. Start chatting below.'}
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const active = ai.activeConversationId === conv.id;
                  const isRenaming = renamingConvId === conv.id;
                  const isStreamingHere =
                    ai.generating && ai.generatingConversationId === conv.id;

                  return (
                    <div
                      key={conv.id}
                      data-testid="ai-conv-item"
                      onClick={() => {
                        if (!isRenaming) nexusAiStore.selectConversation(conv.id);
                      }}
                      className={`group relative rounded-xl px-3 py-2.5 cursor-pointer transition ${
                        active
                          ? 'liquid-active-pill text-[var(--text-primary)]'
                          : 'glass-hover text-[var(--text-secondary)] border border-transparent'
                      }`}
                    >
                      {isRenaming ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            data-testid="ai-conv-rename-input"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && renameDraft.trim()) {
                                nexusAiStore
                                  .renameConversation(conv.id, renameDraft)
                                  .then(() => setRenamingConvId(null))
                                  .catch((err) => notify(String(err), 'error'));
                              } else if (e.key === 'Escape') {
                                setRenamingConvId(null);
                              }
                            }}
                            className="liquid-input w-full rounded-lg px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!renameDraft.trim()) return;
                              nexusAiStore
                                .renameConversation(conv.id, renameDraft)
                                .then(() => setRenamingConvId(null))
                                .catch((err) => notify(String(err), 'error'));
                            }}
                            className="p-1 text-emerald-400 hover:opacity-80"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-semibold truncate flex items-center gap-1.5">
                              {conv.pinned && (
                                <Pin className="w-3 h-3 text-[var(--nexus-accent-ink)] shrink-0" />
                              )}
                              {isStreamingHere && (
                                <Loader2 className="w-3 h-3 text-[var(--nexus-accent-ink)] animate-spin shrink-0" />
                              )}
                              <span className="truncate">{conv.title}</span>
                            </span>
                            <div
                              className="hidden group-hover:flex items-center gap-0.5 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                title={conv.pinned ? 'Unpin' : 'Pin'}
                                onClick={() =>
                                  nexusAiStore.renameConversation(
                                    conv.id,
                                    conv.title,
                                    !conv.pinned
                                  )
                                }
                                className="p-1 rounded glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <Pin className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                data-testid="ai-conv-rename-btn"
                                title="Rename conversation"
                                onClick={() => {
                                  setRenamingConvId(conv.id);
                                  setRenameDraft(conv.title);
                                }}
                                className="p-1 rounded glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                data-testid="ai-conv-delete-btn"
                                title="Delete conversation"
                                onClick={() =>
                                  setDeleteConvTarget({ id: conv.id, title: conv.title })
                                }
                                className="p-1 rounded hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-400"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="truncate">
                              {conv.preview
                                ? conv.preview.replace(/^[#*`>\s-]+/, '')
                                : conv.message_count > 0
                                  ? `${conv.message_count} message${
                                      conv.message_count === 1 ? '' : 's'
                                    }`
                                  : 'New conversation'}
                            </span>
                            <span className="tabular-nums shrink-0">
                              {conv.message_count}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2.5 mt-2 border-t border-[var(--solid-card-border)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="truncate font-mono">{ai.config.endpoint_url}</span>
              {ai.status?.ollama_version && (
                <span className="shrink-0">v{ai.status.ollama_version}</span>
              )}
            </div>
          </GlassCard>
        )}

        {/* Main Chat & Controls Surface */}
        <GlassCard
          surface="solid"
          padding="p-0"
          className={`${
            historyCollapsed ? 'lg:col-span-12' : 'lg:col-span-9'
          } flex flex-col h-[calc(100vh-225px)] min-h-[500px] overflow-hidden ${
            dragActive ? 'ring-2 ring-[var(--nexus-accent)]' : ''
          }`}
        >
          {/* Top OmniBrain Routing & Lifecycle Bar */}
          <div className="px-4 py-2.5 border-b border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {historyCollapsed && (
                <button
                  type="button"
                  data-testid="ai-expand-history-btn"
                  onClick={() => setHistoryCollapsed(false)}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-xl liquid-glass-subtle glass-hover text-[var(--text-secondary)]"
                  title="Show conversation history"
                >
                  <PanelLeftOpen className="w-4 h-4" />
                </button>
              )}

              {/* Strict Qwen 3.5 + Automatic OmniBrain Selector */}
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[var(--nexus-accent-ink)] shrink-0" />
                <select
                  data-testid="ai-model-select"
                  value={
                    !ai.status || ai.status.models.length === 0
                      ? hasEnabledFallback
                        ? 'auto'
                        : ''
                      : isAutoRouting
                        ? 'auto'
                        : selectedModel?.name || ''
                  }
                  disabled={
                    (!ai.status || ai.status.models.length === 0) &&
                    !hasEnabledFallback
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      nexusAiStore
                        .selectModel(e.target.value)
                        .catch((err) => notify(String(err), 'error'));
                    }
                  }}
                  className="liquid-input rounded-xl px-3 py-1.5 text-xs font-semibold min-w-[235px] max-w-[330px]"
                >
                  {(!ai.status || ai.status.models.length === 0) &&
                  !hasEnabledFallback ? (
                    <option value="">No local Qwen 3.5 model installed</option>
                  ) : (
                    <>
                      <option value="auto">
                        Auto — OmniBrain Router
                        {ai.status && ai.status.models.length > 0
                          ? ` (${ai.status.models.length} Qwen 3.5)`
                          : ' (Failover)'}
                      </option>
                      {(ai.status?.models || []).map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name}
                          {m.parameter_size ? ` (${m.parameter_size})` : ''}
                          {m.quantization_level ? ` • ${m.quantization_level}` : ''}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </div>

              {/* Inspected Model Capability & Memory Badges */}
              {(selectedModel || hasEnabledFallback) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedModel && (
                    <span data-testid="ai-model-memory-badge">
                      <Badge tone={selectedModel.loaded ? 'green' : 'neutral'}>
                        {selectedModel.loaded
                          ? `Loaded${
                              selectedModel.vram_bytes
                                ? ` • ${formatBytes(selectedModel.vram_bytes)}`
                                : ''
                            }`
                          : 'On Disk'}
                      </Badge>
                    </span>
                  )}
                  {supportsVision && (
                    <span data-testid="ai-cap-vision">
                      <Badge tone="cyan">
                        <Eye className="w-3 h-3" /> Vision
                      </Badge>
                    </span>
                  )}
                  {supportsThinking && (
                    <span data-testid="ai-cap-thinking">
                      <Badge tone="violet">
                        <Brain className="w-3 h-3" /> Thinking
                      </Badge>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Right Detail Selector, Lifecycle & Generation Status Controls */}
            <div className="flex items-center gap-2">
              <div
                data-testid="ai-detail-selector"
                className="hidden sm:inline-flex items-center rounded-xl p-0.5 solid-surface-subtle text-[11px]"
                title="Response detail preference"
              >
                {(['concise', 'standard', 'detailed'] as const).map((lvl) => {
                  const active = (ai.config.detail_level || 'standard') === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      data-testid={`ai-detail-${lvl}`}
                      onClick={() =>
                        nexusAiStore.updateConfig({ detail_level: lvl }).catch(() => {})
                      }
                      className={`px-2 py-1 rounded-lg font-medium capitalize transition ${
                        active
                          ? 'accent-glow-btn shadow-sm'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>

              {selectedModel && !ai.generating && (
                <>
                  {!selectedModel.loaded ? (
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      testId="ai-load-model-btn"
                      loading={ai.modelLoading}
                      icon={<Zap className="w-3.5 h-3.5 text-amber-400" />}
                      onClick={() =>
                        nexusAiStore
                          .loadSelectedModel()
                          .then(() =>
                            notify(`Loaded ${selectedModel.name} into memory.`, 'success')
                          )
                          .catch((e) => notify(String(e), 'error'))
                      }
                      title="Pre-load Qwen 3.5 model into VRAM/RAM"
                    >
                      Load
                    </GlassButton>
                  ) : (
                    <GlassButton
                      size="sm"
                      variant="ghost"
                      testId="ai-unload-model-btn"
                      loading={ai.modelLoading}
                      icon={<PowerOff className="w-3.5 h-3.5 text-rose-400" />}
                      onClick={() =>
                        nexusAiStore
                          .unloadSelectedModel()
                          .then(() =>
                            notify(
                              `Unloaded ${selectedModel.name} from VRAM/RAM (keep_alive: 0).`,
                              'info'
                            )
                          )
                          .catch((e) => notify(String(e), 'error'))
                      }
                      title="Unload model from GPU VRAM / RAM immediately (keep_alive: 0)"
                    >
                      Unload VRAM
                    </GlassButton>
                  )}
                </>
              )}

              <div data-testid="ai-generation-status">
                {ai.generating ? (
                  <StatusBadge
                    label={
                      ai.liveExecution?.executionMode
                        ? `${ai.liveExecution.executionMode}…`
                        : 'Generating…'
                    }
                    tone="accent"
                    pulse
                  />
                ) : (
                  <StatusBadge label="Idle" tone="neutral" />
                )}
              </div>

              {ai.activeConversation && ai.activeConversation.messages.length > 0 && (
                <GlassButton
                  size="sm"
                  variant="ghost"
                  testId="ai-export-md-btn"
                  icon={<Download className="w-3.5 h-3.5" />}
                  onClick={handleExportMarkdown}
                  title="Export conversation to Markdown (.md)"
                >
                  .MD
                </GlassButton>
              )}
            </div>
          </div>

          {/* Collapsible Runtime, Memory & Failover Configuration Drawer */}
          {configOpen && (
            <div
              data-testid="ai-config-panel"
              className="px-4 py-3.5 border-b border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[var(--solid-card-border)]">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'runtime', label: 'Runtime & Verification', icon: Cpu },
                      {
                        id: 'memory',
                        label: `Approved Memory (${ai.memories.length})`,
                        icon: Database,
                      },
                      {
                        id: 'providers',
                        label: `Failover Providers (${
                          (ai.config.fallback_providers || []).length
                        })`,
                        icon: Globe,
                      },
                      {
                        id: 'tools',
                        label: `OmniBrain Tools (${omniTools.length || 16})`,
                        icon: Wrench,
                      },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = configTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`ai-config-tab-${t.id}`}
                        onClick={() => setConfigTab(t.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                          active
                            ? 'liquid-active-pill text-[var(--text-primary)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                {ai.telemetry && ai.telemetry.total_requests > 0 && (
                  <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Activity className="w-3 h-3 text-[var(--nexus-accent-ink)]" />
                      {ai.telemetry.total_requests} runs
                    </span>
                    <span>{ai.telemetry.verified_requests} verified</span>
                    <span>TTFT {Math.round(ai.telemetry.avg_ttft_ms)}ms</span>
                  </div>
                )}
              </div>

              {configTab === 'runtime' && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-5 space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Ollama Local Endpoint
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          data-testid="ai-endpoint-input"
                          value={endpointDraft}
                          onChange={(e) => setEndpointDraft(e.target.value)}
                          placeholder="http://localhost:11434"
                          className="liquid-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
                        />
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          testId="ai-save-endpoint-btn"
                          onClick={() =>
                            nexusAiStore
                              .updateConfig({ endpoint_url: endpointDraft })
                              .then(() => notify('Saved Ollama endpoint.', 'success'))
                              .catch((e) => notify(String(e), 'error'))
                          }
                        >
                          Apply
                        </GlassButton>
                      </div>
                    </div>

                    <div className="md:col-span-3 space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        <span>Temperature</span>
                        <span className="tabular-nums text-[var(--nexus-accent-ink)]">
                          {ai.config.temperature.toFixed(2)}
                        </span>
                      </div>
                      <NexusSlider
                        variant="energy"
                        size="sm"
                        min={0}
                        max={2}
                        step={0.05}
                        value={ai.config.temperature}
                        onChange={(v) =>
                          nexusAiStore
                            .updateConfig({ temperature: v })
                            .catch(() => {})
                        }
                        ariaLabel="Sampling temperature"
                        formatValue={(v) => v.toFixed(2)}
                        testId="ai-temp-input"
                        className="w-full"
                      />
                    </div>

                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Context (num_ctx)
                      </label>
                      <select
                        data-testid="ai-ctx-select"
                        value={ai.config.num_ctx}
                        onChange={(e) =>
                          nexusAiStore
                            .updateConfig({ num_ctx: parseInt(e.target.value, 10) })
                            .catch((err) => notify(String(err), 'error'))
                        }
                        className="liquid-input w-full rounded-xl px-2.5 py-1.5 text-xs tabular-nums"
                      >
                        {[2048, 4096, 8192, 16384, 32768, 65536, 131072].map((ctx) => (
                          <option key={ctx} value={ctx}>
                            {ctx.toLocaleString()} tok
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2 space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Keep-Alive
                      </label>
                      <select
                        data-testid="ai-keepalive-select"
                        value={ai.config.keep_alive}
                        onChange={(e) =>
                          nexusAiStore
                            .updateConfig({ keep_alive: e.target.value })
                            .catch((err) => notify(String(err), 'error'))
                        }
                        className="liquid-input w-full rounded-xl px-2.5 py-1.5 text-xs"
                      >
                        <option value="0">0 (Unload after reply)</option>
                        <option value="5m">5 minutes</option>
                        <option value="10m">10 minutes</option>
                        <option value="30m">30 minutes</option>
                        <option value="1h">1 hour</option>
                        <option value="-1">Keep loaded (-1)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center pt-1">
                    <div className="md:col-span-7 flex items-center gap-2">
                      <input
                        type="text"
                        data-testid="ai-system-prompt-input"
                        value={sysPromptDraft}
                        onChange={(e) => setSysPromptDraft(e.target.value)}
                        onBlur={() => {
                          if (sysPromptDraft !== ai.config.system_prompt) {
                            nexusAiStore
                              .updateConfig({ system_prompt: sysPromptDraft })
                              .catch((err) => notify(String(err), 'error'));
                          }
                        }}
                        placeholder="Optional custom instruction (persisted locally across conversations)…"
                        className="liquid-input w-full rounded-xl px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div className="md:col-span-5 flex flex-wrap items-center justify-end gap-4">
                      <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="ai-verification-toggle"
                          checked={ai.config.verification_enabled !== false}
                          onChange={(e) =>
                            nexusAiStore
                              .updateConfig({ verification_enabled: e.target.checked })
                              .catch(() => {})
                          }
                          className="rounded accent-[var(--nexus-accent)]"
                        />
                        <span>Self-Verify Output</span>
                      </label>

                      <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="ai-thinking-toggle"
                          checked={ai.config.thinking_enabled}
                          disabled={!supportsThinking}
                          onChange={(e) =>
                            nexusAiStore
                              .updateConfig({ thinking_enabled: e.target.checked })
                              .catch(() => {})
                          }
                          className="rounded accent-[var(--nexus-accent)]"
                        />
                        <span>
                          Reasoning Trace
                          {!supportsThinking && selectedModel ? ' (N/A)' : ''}
                        </span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              {configTab === 'memory' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ai.config.memory_enabled !== false}
                        onChange={(e) =>
                          nexusAiStore
                            .updateConfig({ memory_enabled: e.target.checked })
                            .catch(() => {})
                        }
                        className="rounded accent-[var(--nexus-accent)]"
                      />
                      <span>
                        Inject user-approved local memory into OmniBrain context (100% stored in local SQLite)
                      </span>
                    </label>
                    {ai.memories.length > 0 && (
                      <GlassButton
                        size="sm"
                        variant="danger"
                        testId="ai-memory-clear-btn"
                        onClick={() =>
                          nexusAiStore
                            .clearMemories()
                            .then(() => notify('Cleared all saved AI memories.', 'info'))
                            .catch((e) => notify(String(e), 'error'))
                        }
                      >
                        Wipe All Memory
                      </GlassButton>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                    <input
                      type="text"
                      data-testid="ai-memory-key-input"
                      value={memKeyDraft}
                      onChange={(e) => setMemKeyDraft(e.target.value)}
                      placeholder="Topic / key (e.g. Preferred stack)"
                      className="liquid-input md:col-span-4 rounded-xl px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      data-testid="ai-memory-content-input"
                      value={memContentDraft}
                      onChange={(e) => setMemContentDraft(e.target.value)}
                      placeholder="Approved preference or project constraint…"
                      className="liquid-input md:col-span-6 rounded-xl px-3 py-1.5 text-xs"
                    />
                    <GlassButton
                      size="sm"
                      variant="primary"
                      testId="ai-memory-add-btn"
                      icon={<Plus className="w-3.5 h-3.5" />}
                      className="md:col-span-2"
                      onClick={() => {
                        if (!memKeyDraft.trim() || !memContentDraft.trim()) return;
                        nexusAiStore
                          .upsertMemory({
                            key: memKeyDraft.trim(),
                            content: memContentDraft.trim(),
                            approved: true,
                          })
                          .then(() => {
                            setMemKeyDraft('');
                            setMemContentDraft('');
                            notify('Saved approved memory.', 'success');
                          })
                          .catch((e) => notify(String(e), 'error'));
                      }}
                    >
                      Save
                    </GlassButton>
                  </div>

                  {ai.memories.length > 0 && (
                    <div className="max-h-32 overflow-y-auto space-y-1">
                      {ai.memories.map((mem) => (
                        <div
                          key={mem.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl solid-surface-subtle text-xs"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {mem.key}:
                            </span>{' '}
                            <span className="text-[var(--text-secondary)]">
                              {mem.content}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => nexusAiStore.deleteMemory(mem.id)}
                            className="text-[var(--text-muted)] hover:text-rose-400 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {configTab === 'providers' && (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Optional OpenAI-compatible Qwen failover endpoints (used only if local Ollama cannot serve a capability or goes offline). API keys are redacted on readback.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={provNameDraft}
                      onChange={(e) => setProvNameDraft(e.target.value)}
                      placeholder="Name (e.g. Cloud Qwen)"
                      className="liquid-input md:col-span-2 rounded-xl px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={provUrlDraft}
                      onChange={(e) => setProvUrlDraft(e.target.value)}
                      placeholder="https://api.example.com/v1"
                      className="liquid-input md:col-span-4 rounded-xl px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={provModelDraft}
                      onChange={(e) => setProvModelDraft(e.target.value)}
                      placeholder="qwen3.5-plus"
                      className="liquid-input md:col-span-2 rounded-xl px-2.5 py-1.5 text-xs font-mono"
                    />
                    <input
                      type="password"
                      value={provKeyDraft}
                      onChange={(e) => setProvKeyDraft(e.target.value)}
                      placeholder="API Key (optional)"
                      className="liquid-input md:col-span-2 rounded-xl px-2.5 py-1.5 text-xs font-mono"
                    />
                    <div className="md:col-span-2 flex items-center justify-end gap-2">
                      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={provVisionDraft}
                          onChange={(e) => setProvVisionDraft(e.target.checked)}
                          className="rounded accent-[var(--nexus-accent)]"
                        />
                        <span>VL</span>
                      </label>
                      <GlassButton
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          handleAddProvider().catch((e) => notify(String(e), 'error'))
                        }
                      >
                        Add
                      </GlassButton>
                    </div>
                  </div>

                  {(ai.config.fallback_providers || []).length > 0 && (
                    <div className="space-y-1">
                      {(ai.config.fallback_providers || []).map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl solid-surface-subtle text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={p.enabled}
                              onChange={(e) => {
                                const next = (ai.config.fallback_providers || []).map(
                                  (item) =>
                                    item.id === p.id
                                      ? { ...item, enabled: e.target.checked }
                                      : item
                                );
                                nexusAiStore
                                  .updateConfig({ fallback_providers: next })
                                  .catch(() => {});
                              }}
                              className="rounded accent-[var(--nexus-accent)]"
                            />
                            <span className="font-semibold text-[var(--text-primary)]">
                              {p.name}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                              {p.default_model} • {p.base_url}
                            </span>
                            {p.supports_vision && <Badge tone="cyan">Vision</Badge>}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = (ai.config.fallback_providers || []).filter(
                                (item) => item.id !== p.id
                              );
                              nexusAiStore
                                .updateConfig({ fallback_providers: next })
                                .catch(() => {});
                            }}
                            className="text-[var(--text-muted)] hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {configTab === 'tools' && (
                <div className="space-y-3" data-testid="ai-tools-inspector-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Execute deterministic local OmniBrain engines directly (unit-preserving physics, dual-method math, code audit, cryptographic hashes, encodings) or inspect Ollama model parameters.
                    </p>
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      testId="ai-inspect-model-btn"
                      loading={inspectingModel}
                      icon={<Eye className="w-3.5 h-3.5" />}
                      onClick={handleInspectActiveModel}
                    >
                      Inspect Active Model
                    </GlassButton>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start">
                    <div className="md:col-span-4 space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Deterministic Tool
                      </label>
                      <select
                        data-testid="ai-tool-select"
                        value={selectedToolName}
                        onChange={(e) => setSelectedToolName(e.target.value)}
                        className="liquid-input w-full rounded-xl px-2.5 py-2 text-xs font-mono"
                      >
                        {(omniTools.length > 0
                          ? omniTools
                          : [
                              {
                                name: 'dimensional_physics_engine',
                                title: 'Unit-Preserving Dimensional & Orbital Physics Engine',
                                description: '',
                                offline_capable: true,
                              },
                            ]
                        ).map((tool) => (
                          <option key={tool.name} value={tool.name}>
                            {tool.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="md:col-span-6 space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Tool Input / Query
                      </label>
                      <input
                        type="text"
                        data-testid="ai-tool-input"
                        value={toolInputDraft}
                        onChange={(e) => setToolInputDraft(e.target.value)}
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div className="md:col-span-2 flex items-end pt-5">
                      <GlassButton
                        size="sm"
                        variant="primary"
                        testId="ai-tool-run-btn"
                        loading={runningToolExec}
                        icon={<Play className="w-3.5 h-3.5" />}
                        onClick={handleRunOmniTool}
                        className="w-full"
                      >
                        Execute
                      </GlassButton>
                    </div>
                  </div>

                  {toolExecResult && (
                    <div
                      data-testid="ai-tool-exec-result"
                      className="rounded-xl p-3 solid-surface-subtle space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {toolExecResult.title}
                        </span>
                        <StatusBadge
                          label={`${toolExecResult.duration_ms} ms • ${
                            toolExecResult.ok ? 'Exact Verified' : 'Check Input'
                          }`}
                          tone={toolExecResult.ok ? 'success' : 'warning'}
                        />
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {toolExecResult.summary}
                      </div>
                      <pre className="text-[11px] font-mono text-[var(--text-muted)] overflow-x-auto max-h-36 p-2 rounded-lg bg-[var(--surface-code)]">
                        {JSON.stringify(toolExecResult.structured, null, 2)}
                      </pre>
                    </div>
                  )}

                  {modelInspectDetails && (
                    <div className="rounded-xl p-3 solid-surface-subtle space-y-1 text-xs">
                      <div className="font-semibold text-[var(--text-primary)]">
                        Active Model Inspection Metadata
                      </div>
                      <pre className="text-[11px] font-mono text-[var(--text-muted)] overflow-x-auto max-h-32 p-2 rounded-lg bg-[var(--surface-code)]">
                        {JSON.stringify(modelInspectDetails, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Scrollable Messages & Diagnostics Viewport */}
          <div
            ref={viewportRef}
            onScroll={handleViewportScroll}
            data-testid="ai-messages-viewport"
            className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
          >
            {/* Actionable Offline / Missing Qwen 3.5 Diagnostic Card */}
            {ai.status && ai.status.state !== 'ready' && (
              <TelemetryCard
                padding="p-4"
                testId="ai-diagnostic-banner"
                className="border border-[var(--status-warning-border)]"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-xl tone-warning-badge shrink-0">
                      {ai.status.connected ? (
                        <AlertTriangle className="w-5 h-5" />
                      ) : (
                        <WifiOff className="w-5 h-5" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">
                        {ai.status.message}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {ai.status.hint} Deterministic OmniBrain tools (precision math, binary/hex/Base64, JSON & unit conversion) remain available offline.
                      </p>
                      <div className="pt-1.5 flex flex-wrap items-center gap-2">
                        <GlassButton
                          size="sm"
                          variant="primary"
                          loading={ai.loadingStatus}
                          icon={<RefreshCw className="w-3.5 h-3.5" />}
                          onClick={() => nexusAiStore.refreshStatus()}
                        >
                          Retry Connection
                        </GlassButton>
                        {ai.status.state === 'no_qwen35_models' && (
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            icon={<HardDriveDownload className="w-3.5 h-3.5" />}
                            onClick={() => setPullModalOpen(true)}
                          >
                            Pull Qwen 3.5 Model…
                          </GlassButton>
                        )}
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfigOpen(true)}
                        >
                          Configure Endpoint
                        </GlassButton>
                      </div>
                    </div>
                  </div>
                </div>
              </TelemetryCard>
            )}

            {/* Transient Runtime / Validation Error Banner */}
            {ai.lastError && (
              <div
                data-testid="ai-error-banner"
                className="rounded-xl px-4 py-3 tone-danger-badge flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span className="break-words">{ai.lastError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => nexusAiStore.clearLastError()}
                  className="p-1 hover:opacity-80 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Empty Conversation Starter Stage */}
            {messages.length === 0 ? (
              <div className="py-6 max-w-2xl mx-auto space-y-5">
                <div className="text-center space-y-2">
                  <div className="mx-auto h-12 w-12 rounded-2xl accent-pill flex items-center justify-center">
                    <Sparkles className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-bold tracking-tight">
                    {selectedModel
                      ? isAutoRouting
                        ? `OmniBrain Ready • ${ai.status?.models.length || 1} Qwen 3.5 Model${
                            (ai.status?.models.length || 1) === 1 ? '' : 's'
                          }`
                        : `Pinned to ${selectedModel.name}`
                      : 'NEXUS OmniBrain Workspace'}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] max-w-lg mx-auto leading-relaxed">
                    Automatic task classification routes math, binary/hex, JSON, code verification, lossless vision, and deep reasoning across{' '}
                    <code className="font-mono text-[var(--text-secondary)]">
                      {ai.config.endpoint_url}
                    </code>{' '}
                    with zero manual mode switching.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {STARTER_PROMPTS.map((sp) => (
                    <TelemetryCard
                      key={sp.title}
                      interactive
                      padding="p-3.5"
                      onClick={() => nexusAiStore.setComposerText(sp.prompt)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {sp.title}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--nexus-accent-ink)]">
                          {sp.mode}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] mt-1 line-clamp-2">
                        {sp.prompt}
                      </p>
                    </TelemetryCard>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg: AiChatMessage) => {
                const isUser = msg.role === 'user';
                const isEditing = editingMsgId === msg.id;

                if (isUser) {
                  return (
                    <div
                      key={msg.id}
                      data-testid="ai-msg-user"
                      className="flex justify-end"
                    >
                      <div className="max-w-[84%] rounded-2xl px-4 py-3.5 liquid-active-pill text-[var(--text-primary)] space-y-2">
                        <div className="flex items-center justify-between gap-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--nexus-accent-ink)]">
                          <span>You</span>
                        </div>
                        {/* User Attachments */}
                        {msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {msg.attachments.map((att) =>
                              att.kind === 'image' ? (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setLightboxAtt(att)}
                                  className="relative rounded-xl overflow-hidden border border-[var(--solid-card-border)] hover:opacity-90 transition"
                                >
                                  {att.preview_data_url ? (
                                    <img
                                      src={att.preview_data_url}
                                      alt={att.filename}
                                      className="h-24 w-auto max-w-[180px] object-cover"
                                    />
                                  ) : (
                                    <div className="px-3 py-2 text-xs flex items-center gap-1.5">
                                      <ImageIcon className="w-3.5 h-3.5" />
                                      <span>{att.filename}</span>
                                    </div>
                                  )}
                                </button>
                              ) : (
                                <div
                                  key={att.id}
                                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl solid-surface-subtle text-xs"
                                >
                                  <FileText className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] shrink-0" />
                                  <span className="truncate max-w-[200px] font-medium">
                                    {att.filename}
                                  </span>
                                  {att.char_count !== undefined && (
                                    <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                                      {att.char_count.toLocaleString()} chars
                                    </span>
                                  )}
                                </div>
                              )
                            )}
                          </div>
                        )}

                        {isEditing ? (
                          <div className="space-y-2 min-w-[280px]">
                            <textarea
                              data-testid="ai-msg-edit-input"
                              rows={3}
                              value={editMsgDraft}
                              onChange={(e) => setEditMsgDraft(e.target.value)}
                              className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                            />
                            <div className="flex justify-end gap-1.5">
                              <GlassButton
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditingMsgId(null)}
                              >
                                Cancel
                              </GlassButton>
                              <GlassButton
                                size="sm"
                                variant="primary"
                                testId="ai-msg-edit-submit"
                                onClick={() => {
                                  const nextText = editMsgDraft.trim();
                                  if (!nextText) return;
                                  setEditingMsgId(null);
                                  nexusAiStore
                                    .editAndResubmitMessage(msg.id, nextText)
                                    .catch((e) => notify(String(e), 'error'));
                                }}
                              >
                                Save & Regenerate
                              </GlassButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            {msg.content && (
                              <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                                {msg.content}
                              </p>
                            )}
                            <div className="flex items-center justify-end gap-2 pt-0.5 text-[11px] text-[var(--text-muted)]">
                              <span>
                                {new Date(msg.created_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              <button
                                type="button"
                                title="Copy message"
                                onClick={() => {
                                  navigator.clipboard.writeText(msg.content).catch(() => {});
                                  flashCopiedMsg(msg.id);
                                }}
                                className="hover:text-[var(--text-primary)]"
                              >
                                {copiedMsgId === msg.id ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                              {!ai.generating && (
                                <>
                                  <button
                                    type="button"
                                    data-testid="ai-msg-edit-btn"
                                    title="Edit & resubmit"
                                    onClick={() => {
                                      setEditingMsgId(msg.id);
                                      setEditMsgDraft(msg.content);
                                    }}
                                    className="hover:text-[var(--text-primary)]"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    data-testid="ai-msg-delete-btn"
                                    title="Delete message"
                                    onClick={() =>
                                      nexusAiStore.deleteMessage(
                                        msg.conversation_id,
                                        msg.id
                                      )
                                    }
                                    className="hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                }

                // Assistant Message Card
                const isGeneratingThis = msg.status === 'generating';
                const honestModelLabel =
                  msg.metadata?.model_used ||
                  (isGeneratingThis ? ai.liveExecution?.modelUsed : '') ||
                  msg.model ||
                  'Qwen 3.5';

                return (
                  <div
                    key={msg.id}
                    data-testid="ai-msg-assistant"
                    className="flex justify-start"
                  >
                    <TelemetryCard
                      padding="p-4 sm:p-5"
                      className="w-full max-w-[96%] space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--solid-card-border)] text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="h-6 w-6 rounded-lg accent-pill inline-flex items-center justify-center shrink-0">
                            <Bot className="w-3.5 h-3.5" />
                          </span>
                          <span
                            data-testid="ai-msg-model-label"
                            className="font-semibold truncate"
                          >
                            {honestModelLabel}
                          </span>
                          {isGeneratingThis && (
                            <StatusBadge label="Streaming" tone="accent" pulse />
                          )}
                          {msg.status === 'cancelled' && (
                            <StatusBadge label="Stopped" tone="neutral" />
                          )}
                          {msg.status === 'interrupted' && (
                            <StatusBadge label="Interrupted" tone="warning" />
                          )}
                          {msg.status === 'error' && (
                            <StatusBadge label="Error" tone="danger" />
                          )}
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                          {new Date(msg.created_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      {/* OmniBrain Mode, Tool Execution & Verification Bar */}
                      <OmniExecutionBar
                        metadata={msg.metadata}
                        liveExecution={isGeneratingThis ? ai.liveExecution : null}
                        fallbackModel={honestModelLabel}
                      />

                      {/* Separate Collapsible Reasoning Panel (collapsed by default — zero raw CoT leakage) */}
                      <ThinkingAccordion
                        thinking={msg.thinking}
                        isStreamingAnswerEmpty={isGeneratingThis && !msg.content.trim()}
                      />

                      {/* Streaming Initial Indicator if neither thinking nor content arrived yet */}
                      {isGeneratingThis && !msg.thinking && !msg.content && (
                        <div className="flex items-center gap-2 py-2 text-xs text-[var(--text-muted)]">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--nexus-accent-ink)]" />
                          <span>
                            {ai.liveExecution?.tools.length
                              ? `Executed ${ai.liveExecution.tools.length} tool check(s) — generating response…`
                              : 'Routing & streaming response…'}
                          </span>
                        </div>
                      )}

                      {/* Rich Safe Markdown + Syntax-Highlighted Code Blocks */}
                      {msg.content && (
                        <div data-testid="ai-msg-content">
                          <AiMarkdown
                            content={msg.content}
                            onSaveSnippet={async (code, lang) => {
                              await nexusAiStore.saveCodeBlockToFile(code, lang);
                            }}
                            onNotify={notify}
                          />
                        </div>
                      )}

                      {msg.error_msg && (
                        <div className="rounded-xl px-3 py-2 tone-danger-badge text-xs">
                          {msg.error_msg}
                        </div>
                      )}

                      {/* Footer Stats & Message Controls */}
                      <div className="pt-2 border-t border-[var(--solid-card-border)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                        <div className="flex items-center gap-2 tabular-nums">
                          {msg.stats?.tokens_per_sec ? (
                            <span>{msg.stats.tokens_per_sec} tok/s</span>
                          ) : null}
                          {msg.stats?.eval_count ? (
                            <span>• {msg.stats.eval_count} tokens</span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="ai-msg-copy-btn"
                            onClick={() => {
                              navigator.clipboard.writeText(msg.content).catch(() => {});
                              flashCopiedMsg(msg.id);
                              notify('Copied assistant response.', 'info');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-hover hover:text-[var(--text-primary)]"
                          >
                            {copiedMsgId === msg.id ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Copy</span>
                          </button>

                          {!ai.generating && (
                            <>
                              <button
                                type="button"
                                data-testid="ai-msg-regenerate-btn"
                                onClick={() =>
                                  nexusAiStore
                                    .regenerateMessage(msg.id)
                                    .catch((e) => notify(String(e), 'error'))
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-hover hover:text-[var(--text-primary)]"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Regenerate</span>
                              </button>

                              {msg.content.trim().length > 0 && (
                                <button
                                  type="button"
                                  data-testid="ai-msg-continue-btn"
                                  onClick={() =>
                                    nexusAiStore
                                      .continueMessage(msg.id)
                                      .catch((e) => notify(String(e), 'error'))
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-hover hover:text-[var(--text-primary)]"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>Continue</span>
                                </button>
                              )}

                              <button
                                type="button"
                                data-testid="ai-msg-delete-btn"
                                onClick={() =>
                                  nexusAiStore.deleteMessage(
                                    msg.conversation_id,
                                    msg.id
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-hover hover:text-rose-400"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </TelemetryCard>
                  </div>
                );
              })
            )}
          </div>

          {/* True Apple Liquid Glass Floating Composer Dock */}
          <div className="px-3 pb-3 pt-1.5 border-t border-[var(--border-subtle)]">
            <div
              data-testid="ai-floating-composer"
              data-material-role="floating"
              className="liquid-glass-composer p-3 space-y-2.5"
            >
              {/* Real Backend-Driven Live OMNIBRAIN Activity & Stage Strip */}
              {(ai.generating || ai.uploadingAttachment) && (
                <div
                  data-testid="ai-live-pipeline-bar"
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl solid-surface-subtle text-[11px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 text-[var(--nexus-accent-ink)] animate-spin shrink-0" />
                    {ai.uploadingAttachment ? (
                      <span className="font-medium text-[var(--text-primary)]">
                        Staging & indexing attachment locally…
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {ai.liveExecution?.executionMode
                            ? `Strategy: ${ai.liveExecution.executionMode}`
                            : 'Routing task strategy…'}
                        </span>
                        {ai.liveExecution?.tools && ai.liveExecution.tools.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-400 font-mono text-[10px]">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            {ai.liveExecution.tools.length} tool
                            {ai.liveExecution.tools.length === 1 ? '' : 's'} verified
                          </span>
                        )}
                        {ai.liveExecution?.modelUsed && (
                          <span className="text-[var(--text-muted)] font-mono truncate max-w-[220px]">
                            • {ai.liveExecution.modelUsed}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">
                    Post-stream verification active
                  </span>
                </div>
              )}

              {/* Rich Attachment Preview Cards */}
              {ai.pendingAttachments.length > 0 && (
                <div
                  data-testid="ai-pending-attachments"
                  className="flex flex-wrap items-center gap-2"
                >
                  {ai.pendingAttachments.map((att) => (
                    <div
                      key={att.id}
                      data-testid="ai-pending-attachment-item"
                      className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl solid-surface-subtle text-xs"
                    >
                      {att.kind === 'image' && att.preview_data_url ? (
                        <img
                          src={att.preview_data_url}
                          alt={att.filename}
                          className="h-9 w-9 rounded-lg object-cover border border-[var(--solid-card-border)]"
                        />
                      ) : (
                        <div className="h-9 w-9 rounded-lg accent-pill flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-medium truncate max-w-[180px] text-[var(--text-primary)]">
                          {att.filename}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] tabular-nums flex items-center gap-1.5">
                          {att.kind === 'image' ? (
                            <>
                              <span>{att.width || '?'}×{att.height || '?'} px</span>
                              <span>•</span>
                              <span>{formatBytes(att.size_bytes)}</span>
                              <span className="text-emerald-400">• Lossless</span>
                            </>
                          ) : (
                            <>
                              <span>{formatBytes(att.size_bytes)}</span>
                              <span>•</span>
                              <span>
                                {(att.char_count || 0).toLocaleString()} chars
                                {att.truncated ? ' (clipped)' : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="ai-remove-attachment-btn"
                        onClick={() => nexusAiStore.removePendingAttachment(att.id)}
                        className="p-1 rounded-lg glass-hover text-[var(--text-muted)] hover:text-rose-400"
                        title="Remove attachment"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Hidden Native File Inputs */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
                multiple
                data-testid="ai-image-input"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleAttachFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                data-testid="ai-file-input"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    handleAttachFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              <div className="flex items-end gap-2">
                <button
                  type="button"
                  data-testid="ai-attach-image-btn"
                  disabled={!supportsVision || ai.uploadingAttachment}
                  onClick={() => imageInputRef.current?.click()}
                  title={
                    supportsVision
                      ? 'Attach image for lossless Vision & QR inspection'
                      : 'Pinned model does not report Vision capability — switch to Auto OmniBrain or a vision Qwen 3.5 model'
                  }
                  className="h-10 w-10 inline-flex items-center justify-center rounded-xl liquid-glass-subtle glass-hover text-[var(--text-secondary)] hover:text-[var(--nexus-accent-ink)] disabled:opacity-35 disabled:pointer-events-none transition shrink-0"
                >
                  <ImageIcon className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  data-testid="ai-attach-file-btn"
                  disabled={ai.uploadingAttachment}
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach text, source code, JSON, CSV, PDF, or DOCX file"
                  className="h-10 w-10 inline-flex items-center justify-center rounded-xl liquid-glass-subtle glass-hover text-[var(--text-secondary)] hover:text-[var(--nexus-accent-ink)] disabled:opacity-35 transition shrink-0"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                <textarea
                  ref={composerRef}
                  data-testid="ai-composer-input"
                  rows={1}
                  value={ai.composerText}
                  onChange={(e) => nexusAiStore.setComposerText(e.target.value)}
                  onPaste={handleComposerPaste}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={
                    selectedModel
                      ? isAutoRouting
                        ? 'Ask anything, attach an image/PDF, or run exact dimensional math & code…'
                        : `Message ${selectedModel.name}… (Enter to send)`
                      : 'Run offline dimensional math/encoding/code tools, or start Ollama for Qwen 3.5…'
                  }
                  className="liquid-input flex-1 rounded-xl px-3.5 py-2 text-sm resize-none leading-5 min-h-[40px] max-h-36"
                />

                {ai.generating ? (
                  <GlassButton
                    variant="danger"
                    size="md"
                    testId="ai-stop-btn"
                    icon={<Square className="w-3.5 h-3.5 fill-current" />}
                    onClick={() => nexusAiStore.stopGeneration()}
                    className="shrink-0 h-10"
                  >
                    Stop
                  </GlassButton>
                ) : (
                  <GlassButton
                    variant="primary"
                    size="md"
                    testId="ai-send-btn"
                    disabled={!canSendCurrentDraft}
                    icon={<Send className="w-4 h-4" />}
                    onClick={(e) => {
                      fireButtonFx(e, 'send');
                      handleSend();
                    }}
                    className="shrink-0 h-10"
                  >
                    Send
                  </GlassButton>
                )}
              </div>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* Delete Conversation Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteConvTarget)}
        title="Delete Conversation"
        message={`Permanently delete "${deleteConvTarget?.title || ''}" and all of its messages from local storage?`}
        confirmLabel="Delete Conversation"
        danger
        onCancel={() => setDeleteConvTarget(null)}
        onConfirm={() => {
          if (!deleteConvTarget) return;
          const id = deleteConvTarget.id;
          setDeleteConvTarget(null);
          nexusAiStore
            .deleteConversation(id)
            .then(() => notify('Conversation deleted.', 'info'))
            .catch((e) => notify(String(e), 'error'));
        }}
      />

      {/* Image Attachment Lightbox */}
      <GlassModal
        open={Boolean(lightboxAtt)}
        title={lightboxAtt?.filename || 'Image Attachment'}
        onClose={() => setLightboxAtt(null)}
        maxWidth="max-w-3xl"
      >
        {lightboxAtt?.preview_data_url && (
          <div className="flex justify-center">
            <img
              src={lightboxAtt.preview_data_url}
              alt={lightboxAtt.filename}
              className="max-h-[70vh] rounded-xl object-contain"
            />
          </div>
        )}
      </GlassModal>

      {/* Optional User-Initiated Qwen 3.5 Model Pull Modal */}
      <GlassModal
        open={pullModalOpen}
        title="Pull Qwen 3.5 Model via Ollama"
        subtitle="Explicit user-initiated download only — NEXUS never downloads models automatically"
        onClose={() => {
          setPullModalOpen(false);
          setPullConfirmTarget(null);
        }}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Curated Qwen 3.5 Variants
            </div>
            <div className="space-y-1.5">
              {SUGGESTED_QWEN35_MODELS.map((preset) => {
                const alreadyInstalled = Boolean(
                  ai.status?.models.some(
                    (m) => m.name.toLowerCase() === preset.id.toLowerCase()
                  )
                );
                return (
                  <div
                    key={preset.id}
                    onClick={() => {
                      if (!alreadyInstalled) setPullModelInput(preset.id);
                    }}
                    className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 transition ${
                      alreadyInstalled
                        ? 'border-emerald-500/30 bg-emerald-500/5 opacity-80'
                        : pullModelInput.trim() === preset.id
                          ? 'liquid-active-pill cursor-pointer'
                          : 'border-[var(--solid-card-border)] glass-hover cursor-pointer'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold truncate">
                        {preset.label}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {preset.desc}
                      </div>
                    </div>
                    {alreadyInstalled ? (
                      <StatusBadge label="Installed" tone="success" />
                    ) : (
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPullModelInput(preset.id);
                          setPullConfirmTarget(preset.id);
                        }}
                      >
                        Select
                      </GlassButton>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-secondary)]">
              Qwen 3.5 Model Tag
            </label>
            <input
              type="text"
              data-testid="ai-pull-model-input"
              value={pullModelInput}
              onChange={(e) => {
                setPullModelInput(e.target.value);
                setPullConfirmTarget(null);
              }}
              placeholder="e.g. huihui_ai/qwen3.5-abliterated:9b or qwen3.5:9b"
              className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs font-mono"
            />
          </div>

          {pullConfirmTarget ? (
            <div className="rounded-xl p-3.5 tone-warning-badge space-y-3">
              <div className="text-xs leading-relaxed">
                Confirm downloading <strong>{pullConfirmTarget}</strong> from Ollama into
                your local Ollama model store? Large model weights may use several gigabytes
                of disk space.
              </div>
              <div className="flex justify-end gap-2">
                <GlassButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setPullConfirmTarget(null)}
                >
                  Back
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="primary"
                  testId="ai-pull-confirm-btn"
                  onClick={() => {
                    const target = pullConfirmTarget;
                    setPullConfirmTarget(null);
                    setPullModalOpen(false);
                    nexusAiStore
                      .startExplicitModelPull(target, (pulled) => {
                        notify(`Successfully pulled ${pulled}.`, 'success');
                      })
                      .catch((e) => notify(String(e), 'error'));
                  }}
                >
                  Confirm & Start Pull
                </GlassButton>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2 pt-1">
              <GlassButton variant="ghost" onClick={() => setPullModalOpen(false)}>
                Close
              </GlassButton>
              <GlassButton
                variant="primary"
                testId="ai-pull-request-btn"
                disabled={!pullModelInput.trim() || Boolean(ai.pullState?.active)}
                onClick={() => setPullConfirmTarget(pullModelInput.trim())}
              >
                Review Download…
              </GlassButton>
            </div>
          )}
        </div>
      </GlassModal>
    </div>
  );
};
