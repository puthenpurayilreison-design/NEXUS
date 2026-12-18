/** NEXUS AI page: list of conversations, the chat, the box to write in, and the settings of the AI. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HumanizeDialog } from './HumanizeDialog';
import { handOff, useHandoff } from '../utils/handoff';
import { AiOrb } from '../components/AiOrb';
import { Showcase } from '../components/Showcase';
import { BinaryScene, CalcScene, CodeScene, WavesScene } from '../components/showcaseScenes';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp, Bot, Check, ChevronDown, CircleAlert, CircleCheck, Copy, Download, FileText, HardDriveDownload, ImagePlus, LoaderCircle, PanelLeft, PenLine, Pencil, Pin, Plus, PowerOff, RotateCcw, Search, SlidersHorizontal, Square, Trash2, Brain, X, Zap,
} from 'lucide-react';
import {
  AiAttachment,
  AiChatMessage,
  AppSettings,
  FullSystemSnapshot,
  OmniMessageMetadata,
  OmniSecondaryProvider,
  OmniToolOutput,
  OmniToolTrace,
} from '../types/nexus';
import { formatBytes, nexusRpc, openExternalUrl } from '../api/client';
import {
  isDeterministicLocalQuery,
  LiveOmniExecution,
  nexusAiStore,
  useNexusAiStore,
} from '../api/aiService';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { ProgressRing } from '../components/motionKit';
import { Group, Pick, Row, SwitchRow } from '../components/Rows';
import { NexusSlider } from '../components/NexusSlider';
import { AiMarkdown } from '../components/AiMarkdown';

interface Props {
  settings: AppSettings;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const MODELS = [
  { id: 'qwen3.5:4b', name: 'Fast', desc: 'About 3.1 GB. Short answers, older computers.' },
  { id: 'qwen3.5:9b', name: 'Balanced', desc: 'About 6.6 GB. The best start for most computers.' },
  { id: 'qwen3.5:27b', name: 'Thorough', desc: 'About 17 GB. Needs a strong graphics card.' },
  { id: 'huihui_ai/qwen3.5-abliterated:9b', name: 'Balanced, unfiltered', desc: 'About 6.2 GB. Changed by the community, refuses less.' },
];

const STARTERS = [
  { title: 'An exact calculation', scene: <CalcScene />, prompt: 'Compute (987654321 * 123456789) - 111111111 and 7^256 mod 13 with exact integer precision.' },
  { title: 'Explain something hard', scene: <WavesScene />, prompt: 'Explain how the two-slit experiment works, step by step, for somebody in high school.' },
  { title: 'Read code for mistakes', scene: <CodeScene />, prompt: 'Review this code for mistakes and explain each one:\n\n' },
  { title: 'From binary to text', scene: <BinaryScene />, prompt: 'Decode binary 01001110 01000101 01011000 01010101 01010011 to ASCII text and explain each byte.' },
];

/** The thoughts of the model stay closed until somebody asks for them. */
const Thoughts: React.FC<{ text: string; busy: boolean; ms?: number }> = ({ text, busy, ms = 0 }) => {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  const secs = Math.round(ms / 1000);
  const label = busy ? 'Thinking' : secs < 2 ? 'How it got there' : secs < 90 ? `Thought for ${secs} seconds` : `Thought for ${Math.round(secs / 60)} minutes`;
  return (
    <div className="ai-fold" data-testid="ai-thinking-panel" data-open={open}>
      <button type="button" data-testid="ai-thinking-toggle-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {busy && <AiOrb busy size={20} />}<span data-busy={busy || undefined}>{label}</span> <ChevronDown size={15} />
      </button>
      <div><div>{open && <p data-testid="ai-thinking-content">{text}</p>}</div></div>
    </div>
  );
};

/** Under which heading a conversation stands in the list. */
const dayOf = (iso: string, pinned: boolean): string => {
  if (pinned) return 'Kept on top';
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const days = (start.getTime() - new Date(iso).getTime()) / 86_400_000;
  return days <= 0 ? 'Today' : days <= 1 ? 'Yesterday' : days <= 7 ? 'Last 7 days' : days <= 30 ? 'Last 30 days' : 'Earlier';
};

const hello = () => { const h = new Date().getHours(); return h < 5 ? 'Still awake?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

/** Says what was really checked. An answer nothing checked gets no mark. */
const Proof: React.FC<{ metadata?: OmniMessageMetadata | null; live?: LiveOmniExecution | null }> = ({ metadata, live }) => {
  const [open, setOpen] = useState(false);
  const tools: OmniToolTrace[] = (metadata?.tools?.length ? metadata.tools : live?.tools) || [];
  const v = metadata?.verification || live?.verification || null;
  const status = v?.status || 'model_only';
  const provider = metadata?.provider_used || live?.providerUsed || '';
  const review = metadata?.review || null;
  const reviewLines = !review
    ? []
    : review.status === 'corrected'
      ? [`Senior review corrected the answer${review.issues?.length ? `: ${review.issues.join('; ')}` : ''}`]
      : review.status === 'passed'
        ? ['Senior review: no errors found']
        : ['Senior review: not reviewed (it ran out of time)'];
  const lines = [...tools.map((t) => `${t.title}: ${t.summary}`), ...(v?.evidence ?? []).filter((e) => !tools.some((t) => e.endsWith(t.summary))), ...(v?.confirmed_errors ?? []).map((e) => `Corrected: ${e}`), ...reviewLines];
  if ((status === 'model_only' || status === 'code_read') && lines.length === 0 && !provider.startsWith('openai_compatible:')) return null;
  const corrected = status === 'self_corrected' || review?.status === 'corrected';
  const good = status === 'verified' || corrected;
  const label = corrected ? 'Checked and corrected' : status === 'verified' ? 'Checked by calculation' : status === 'advisory' ? 'Read with care' : status === 'code_read' ? 'Code read for mistakes, not run' : tools.length ? 'Tools used' : `Answered by ${metadata?.provider_name || provider.replace(/^openai_compatible:/, '')}`;
  return (
    <div className="ai-fold" data-testid="ai-omnibrain-bar" data-open={open} data-tone={good ? 'good' : status === 'advisory' ? 'warn' : undefined}>
      <button type="button" data-testid="ai-verification-badge" aria-expanded={lines.length ? open : undefined} disabled={!lines.length} onClick={() => setOpen((o) => !o)}>
        {good ? <CircleCheck size={15} /> : status === 'advisory' ? <CircleAlert size={15} /> : null} <span>{label}</span> {lines.length > 0 && <ChevronDown size={15} />}
      </button>
      <div><div>{open && <ul data-testid="ai-verification-drawer">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}</div></div>
    </div>
  );
};

type Page = 'model' | 'memory' | 'providers' | 'tools';

export const AiAssistant: React.FC<Props> = ({ notify }) => {
  const ai = useNexusAiStore();

  const still = isMotionDisabled();
  const [listOpen, setListOpen] = useState(() => window.innerWidth > 1180);
  const [convSearch, setConvSearch] = useState('');
  const [humanize,setHumanize] = useState<string|null>(null);
  useHandoff('ai', h=>{if(h.intent==='humanize')setHumanize('');});
  const [configOpen, setConfigOpen] = useState(false);
  const [cardMemory, setCardMemory] = useState<{name:string; gib:number}|null>(null);
  useEffect(() => {
    if (!configOpen) return;
    let open = true;
    void nexusRpc<FullSystemSnapshot>('analyzer_snapshot').then(s => {
      if (!open) return;
      const g = s.gpu;
      setCardMemory(g?.vram_total_mb ? {name:g.model || 'Graphics card',gib:g.vram_total_mb/1024} : null);
    }).catch(() => { if (open) setCardMemory(null); });
    return () => { open = false; };
  }, [configOpen]);
  const [configTab, setConfigTab] = useState<Page>('model');
  const [toolInputDraft, setToolInputDraft] = useState('12 kWh / 350 W');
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
  const [pullModelInput, setPullModelInput] = useState('');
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
        notify('Nothing to work out here. Write numbers, units, JSON, hex or code.', 'info');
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
      notify('Start Ollama to see the details.', 'info');
    } finally {
      setInspectingModel(false);
    }
  };

  // Smooth auto-height composer resize (40px rest -> 144px max)
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = '44px';
    const next = Math.min(200, Math.max(44, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [ai.composerText]);

  const isAutoRouting = ai.config.routing_mode !== 'manual';
  // Models of your AI services (chosen in NEXUS Multibrain › APIs), as `api:<service>:<model>`.
  const [apiModels, setApiModels] = useState<{ id: string; model: string; provider_name: string }[]>([]);
  useEffect(() => {
    const load = () => { nexusRpc<{ id: string; model: string; provider_name: string }[]>('agents_chat_models').then(setApiModels).catch(() => setApiModels([])); };
    load();
    window.addEventListener('nexus-chat-models', load);
    return () => window.removeEventListener('nexus-chat-models', load);
  }, []);
  const apiChoice = !isAutoRouting ? apiModels.find((m) => m.id === ai.config.selected_model) ?? null : null;

  const selectedModel = useMemo(() => {
    if (!ai.status || ai.status.models.length === 0) return null;
    if (!isAutoRouting && ai.config.selected_model.startsWith('api:')) return null;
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
    () => Boolean((ai.config.fallback_providers || []).some((p) => p.enabled)) || apiChoice !== null,
    [ai.config.fallback_providers, apiChoice]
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
      composerRef.current?.focus();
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
    notify('Conversation saved as a text file.', 'success');
  };

  const handleAddProvider = async () => {
    if (!provNameDraft.trim() || !provUrlDraft.trim() || !provModelDraft.trim()) {
      notify('Name, address and model are needed.', 'error');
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
    notify(`${nextProv.name} added.`, 'success');
  };

  const ready = ai.status?.state === 'ready';
  const state = !ai.status ? (ai.loadingStatus ? 'Looking for Ollama' : 'Ollama does not answer') : ready ? 'Runs on this computer' : ai.status.state === 'no_qwen35_models' ? 'No model yet' : ai.status.state === 'ollama_not_installed' ? 'Ollama is not installed' : 'Ollama is not running';
  const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error');
  const set = (patch: Parameters<typeof nexusAiStore.updateConfig>[0]) => { nexusAiStore.updateConfig(patch).catch(fail); };
  const conv = ai.activeConversation;
  const providers = ai.config.fallback_providers || [];
  const noModel = (!ai.status || ai.status.models.length === 0) && !hasEnabledFallback && apiModels.length === 0;
  const copyMsg = (m: AiChatMessage) => { navigator.clipboard.writeText(m.content).then(() => flashCopiedMsg(m.id)).catch(() => notify('The text was not copied.', 'error')); };
  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const tool = (label: string, icon: React.ReactNode, run: () => void, testId?: string) => <button type="button" className="nx-icon-btn" aria-label={label} title={label} data-testid={testId} onClick={run}>{icon}</button>;
  const pull = ai.pullState;

  return (
    <div
      data-testid="ai-module"
      className="fw ai-page"
      onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragActive(false); }}
      onDrop={(e) => { e.preventDefault(); setDragActive(false); if (e.dataTransfer.files?.length) void handleAttachFiles(e.dataTransfer.files); }}
    >
      <section className="nx-card ai-work" data-list={listOpen} data-over={dragActive || undefined}>
        <aside className="ai-list" data-testid="ai-history-panel" {...(listOpen ? {} : { inert: '' })}>
          <div>
            <label className="nx-field"><Search size={16} /><input data-testid="ai-conv-search-input" value={convSearch} onChange={(e) => setConvSearch(e.target.value)} placeholder="Search" aria-label="Search the conversations" /></label>
            <ul data-testid="ai-conv-list">
              <AnimatePresence initial={false}>
                {filteredConversations.flatMap((c, i) => {
                  const day = dayOf(c.updated_at, c.pinned);
                  const before = filteredConversations[i - 1];
                  const head = !before || dayOf(before.updated_at, before.pinned) !== day;
                  return [head && <motion.li key={day} className="ai-day" layout={still ? false : 'position'} exit={{ opacity: 0, transition: { duration: 0 } }}>{day}</motion.li>, (
                  <motion.li key={c.id} layout={still ? false : 'position'} exit={still ? undefined : { opacity: 0, x: -24, transition: { duration: 0.14 } }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 42 }} data-testid="ai-conv-item" data-on={ai.activeConversationId === c.id || undefined}>
                    {renamingConvId === c.id ? (
                      <form onSubmit={(e) => { e.preventDefault(); if (renameDraft.trim()) nexusAiStore.renameConversation(c.id, renameDraft).then(() => setRenamingConvId(null)).catch(fail); }}>
                        <input className="rw-input" data-testid="ai-conv-rename-input" autoFocus aria-label="Name" value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)} onBlur={() => setRenamingConvId(null)} onKeyDown={(e) => { if (e.key === 'Escape') setRenamingConvId(null); }} />
                      </form>
                    ) : (
                      <>
                        <button type="button" onClick={() => { nexusAiStore.selectConversation(c.id); if (window.innerWidth < 900) setListOpen(false); }}>
                          <strong>{ai.generating && ai.generatingConversationId === c.id ? <LoaderCircle size={13} className="animate-spin" /> : c.pinned ? <Pin size={13} /> : null}{c.title}</strong>
                          <small>{c.preview ? c.preview.replace(/[#*`>|]+/g, ' ').trim() : 'Empty'}</small>
                        </button>
                        <ActionMenu
                          label={`More for ${c.title}`}
                          actions={[
                            { id: 'pin', label: c.pinned ? 'Do not keep on top' : 'Keep on top', icon: Pin, run: () => void nexusAiStore.renameConversation(c.id, c.title, !c.pinned) },
                            { id: 'name', label: 'Rename', icon: Pencil, run: () => { setRenamingConvId(c.id); setRenameDraft(c.title); } },
                            { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setDeleteConvTarget({ id: c.id, title: c.title }) },
                          ]}
                        />
                      </>
                    )}
                  </motion.li>
                  )];
                })}
              </AnimatePresence>
              {filteredConversations.length === 0 && <li className="vt-none">{convSearch.trim() ? 'Nothing matches.' : 'Your conversations appear here.'}</li>}
            </ul>
          </div>
        </aside>

        <div className="ai-main">
          <header>
            <button type="button" className="nx-icon-btn" aria-expanded={listOpen} aria-label="Conversations" title="Conversations" data-testid={listOpen ? 'ai-collapse-history-btn' : 'ai-expand-history-btn'} onClick={() => setListOpen((v) => !v)}><PanelLeft size={18} /></button>
            <div className="ai-title">
              <h2>{conv && messages.length ? conv.title : 'NEXUS AI'}</h2>
              <div>
                <span className="ai-state" data-testid="ai-connection-badge" data-on={ready || !!apiChoice} title={apiChoice ? `${apiChoice.model} on ${apiChoice.provider_name}` : state}><i /><b>{apiChoice ? `Online · ${apiChoice.provider_name}` : ready ? 'On this computer' : state}</b></span>
                {!noModel && (
                  <Pick
                    testId="ai-model-select"
                    className="ai-model"
                    aria-label="Model"
                    value={isAutoRouting ? 'auto' : apiChoice ? apiChoice.id : !ai.status?.models.length ? 'auto' : selectedModel?.name ?? ''}
                    onChange={(e) => { if (e.target.value) nexusAiStore.selectModel(e.target.value).catch(fail); }}
                  >
                    <option value="auto">Best for each question</option>
                    {(ai.status?.models ?? []).length > 0 && <optgroup label="On this computer">{(ai.status?.models ?? []).map((m) => <option key={m.name} value={m.name}>{MODELS.find((x) => x.id === m.name)?.name ?? m.name}</option>)}</optgroup>}
                    {apiModels.length > 0 && <optgroup label="Your AI services">{apiModels.map((m) => <option key={m.id} value={m.id}>{m.model.split('/').pop()} · {m.provider_name}</option>)}</optgroup>}
                  </Pick>
                )}
              </div>
            </div>
            <button type="button" className="nx-icon-btn" aria-label="New conversation" title="New conversation" data-testid="ai-new-chat-btn" onClick={() => { void nexusAiStore.startNewConversation(); composerRef.current?.focus(); }}><PenLine size={18} /></button>
            <ActionMenu
              label="More for NEXUS AI"
              testId="ai-more"
              actions={[
                { id: 'settings', label: 'Settings', icon: SlidersHorizontal, run: () => setConfigOpen(true) },
                { id: 'get', label: 'Get a model', icon: HardDriveDownload, run: () => setPullModalOpen(true) },
                { id: 'look', label: 'Look for Ollama again', icon: RotateCcw, run: () => void nexusAiStore.refreshStatus() },
                ...(selectedModel && !ai.generating ? [selectedModel.loaded
                  ? { id: 'free', label: 'Free the memory', icon: PowerOff, apart: true, run: () => void nexusAiStore.unloadSelectedModel().then(() => notify('The model left the memory.', 'success')).catch(fail) }
                  : { id: 'load', label: 'Prepare the model', icon: Zap, apart: true, run: () => void nexusAiStore.loadSelectedModel().then(() => notify('The model is ready.', 'success')).catch(fail) }] : []),
                ...(messages.length ? [{ id: 'save', label: 'Save this conversation', icon: Download, run: handleExportMarkdown }] : []),
              ]}
            />
          </header>

          {pull && (
            <div className="ai-pull" data-testid="ai-pull-progress-banner">
              <ProgressRing size={42} stroke={4} value={pull.totalBytes > 0 && pull.percent != null ? pull.percent : null} label={`Download of ${pull.model}`} />
              <div className="dl-text"><strong>{pull.model}</strong><small data-tone={pull.error ? 'bad' : undefined}>{pull.error ?? (pull.totalBytes > 0 ? `${formatBytes(pull.completedBytes)} of ${formatBytes(pull.totalBytes)}` : pull.status)}</small></div>
              {pull.active && <button type="button" className="rw-btn" data-testid="ai-pull-cancel-btn" onClick={() => nexusAiStore.cancelModelPull()}>Stop</button>}
            </div>
          )}

          <div ref={viewportRef} onScroll={handleViewportScroll} data-testid="ai-messages-viewport" className="ai-view">
            <div className="ai-flow">
              {messages.length === 0 ? (
                <div className="ai-hello">
                  <AiOrb busy={false} size={136} />
                  <h3>{ready || hasEnabledFallback ? hello() : 'An assistant that stays on this computer'}</h3>
                  {ai.status && !ready && !hasEnabledFallback ? (
                    <div className="ai-setup" data-testid="ai-diagnostic-banner">
                      <p>{ai.status.state === 'no_qwen35_models' ? 'Ollama works. It only needs a model, which is downloaded once.' : ai.status.state === 'ollama_not_installed' ? 'It needs Ollama, a free program. Install it, then come back here.' : 'Start Ollama, then try again.'} Exact calculations work already.</p>
                      <div>
                        {ai.status.state === 'no_qwen35_models' ? <GlassButton variant="primary" size="lg" onClick={() => setPullModalOpen(true)} testId="ai-open-pull-btn">Choose a model</GlassButton> : (
                          <>
                            {ai.status.state === 'ollama_not_installed' && <GlassButton variant="primary" size="lg" onClick={() => openExternalUrl('https://ollama.com/download')}>Get Ollama</GlassButton>}
                            <GlassButton size="lg" loading={ai.loadingStatus} onClick={() => void nexusAiStore.refreshStatus()} testId="ai-refresh-btn">Try again</GlassButton>
                          </>
                        )}
                      </div>
                    </div>
                  ) : <p>What do you want to know? Nothing you write leaves this computer{hasEnabledFallback ? ', unless the online service you added has to answer' : ''}.</p>}
                  <Showcase label="Something to begin with" testId="ai-starters" items={STARTERS.map((x) => ({ id: x.title, title: x.title, text: x.prompt, scene: x.scene, run: () => { nexusAiStore.setComposerText(x.prompt); composerRef.current?.focus(); } }))} />
                </div>
              ) : (
                messages.map((m: AiChatMessage) => {
                  const busy = m.status === 'generating';
                  if (m.role === 'user') {
                    return (
                      <motion.article key={m.id} data-testid="ai-msg-user" className="ai-mine" initial={still || Date.now() - new Date(m.created_at).getTime() > 4000 ? false : { opacity: 0, y: 26, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
                        {m.attachments.length > 0 && (
                          <div className="ai-with">
                            {m.attachments.map((a) => a.kind === 'image' && a.preview_data_url
                              ? <button key={a.id} type="button" aria-label={a.filename} onClick={() => setLightboxAtt(a)}><img src={a.preview_data_url} alt="" /></button>
                              : <span key={a.id}><FileText size={16} /> {a.filename}</span>)}
                          </div>
                        )}
                        {editingMsgId === m.id ? (
                          <div className="ai-edit">
                            <textarea data-testid="ai-msg-edit-input" autoFocus rows={3} value={editMsgDraft} onChange={(e) => setEditMsgDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setEditingMsgId(null); }} />
                            <div>
                              <GlassButton size="sm" variant="ghost" onClick={() => setEditingMsgId(null)}>Cancel</GlassButton>
                              <GlassButton size="sm" variant="primary" testId="ai-msg-edit-submit" disabled={!editMsgDraft.trim()} onClick={() => { setEditingMsgId(null); nexusAiStore.editAndResubmitMessage(m.id, editMsgDraft.trim()).catch(fail); }}>Ask again</GlassButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            {m.content && <p>{m.content}</p>}
                            <footer>
                              <time>{time(m.created_at)}</time>
                              {m.content.trim() && tool('Humanize', <PenLine size={15}/>, ()=>setHumanize(m.content), 'ai-msg-humanize')}
                          {tool('Copy', copiedMsgId === m.id ? <Check size={15} /> : <Copy size={15} />, () => copyMsg(m))}
                              {!ai.generating && tool('Change and ask again', <Pencil size={15} />, () => { setEditingMsgId(m.id); setEditMsgDraft(m.content); }, 'ai-msg-edit-btn')}
                              {!ai.generating && tool('Delete', <Trash2 size={15} />, () => void nexusAiStore.deleteMessage(m.conversation_id, m.id), 'ai-msg-delete-btn')}
                            </footer>
                          </>
                        )}
                      </motion.article>
                    );
                  }
                  return (
                    <article key={m.id} data-testid="ai-msg-assistant" className="ai-theirs" data-busy={busy || undefined}>
                      <Thoughts text={m.thinking} busy={busy && !m.content.trim()} ms={m.metadata?.ttft_ms} />
                      {busy && !m.content && !m.thinking && <span role="status" aria-label="Working on the answer"><AiOrb busy size={34} /></span>}
                      {m.content && (
                        <div data-testid="ai-msg-content">
                          <AiMarkdown content={m.content} verified={(m.metadata?.tools ?? []).filter((t) => t.verified).map((t) => t.summary)} onNotify={notify} onSaveSnippet={async (code, l) => { await nexusAiStore.saveCodeBlockToFile(code, l); }} />
                        </div>
                      )}
                      {m.error_msg && <p className="ai-bad"><CircleAlert size={16} /> {m.error_msg}</p>}
                      {(busy || m.content.trim()) && <Proof metadata={m.metadata} live={busy ? ai.liveExecution : null} />}
                      {!busy && (
                        <footer>
                          {m.content.trim() && tool('Humanize', <PenLine size={15}/>, ()=>setHumanize(m.content), 'ai-msg-humanize')}
                          {tool('Copy', copiedMsgId === m.id ? <Check size={15} /> : <Copy size={15} />, () => copyMsg(m), 'ai-msg-copy-btn')}
                          {!ai.generating && tool('Answer again', <RotateCcw size={15} />, () => void nexusAiStore.regenerateMessage(m.id).catch(fail), 'ai-msg-regenerate-btn')}
                          {!ai.generating && tool('Delete', <Trash2 size={15} />, () => void nexusAiStore.deleteMessage(m.conversation_id, m.id), 'ai-msg-delete-btn')}
                          {!ai.generating && (m.status === 'cancelled' || m.status === 'interrupted') && m.content.trim() && <button type="button" className="rw-btn" data-testid="ai-msg-continue-btn" onClick={() => void nexusAiStore.continueMessage(m.id).catch(fail)}>Go on from here</button>}
                          <small data-testid="ai-msg-model-label" title={m.stats?.tokens_per_sec ? `${m.stats.tokens_per_sec} tokens per second` : undefined}>{m.status === 'cancelled' ? 'Stopped. ' : m.status === 'interrupted' ? 'Not finished. ' : ''}{m.metadata?.model_used || m.model}</small>
                        </footer>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>

          <AnimatePresence>
            {ai.lastError && (
              <motion.div className="md-notice ai-error" data-testid="ai-error-banner" initial={still ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
                <CircleAlert className="w-4 h-4" /><span>{ai.lastError}</span>
                <button type="button" className="nx-icon-btn" aria-label="Close" onClick={() => nexusAiStore.clearLastError()}><X size={15} /></button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="ai-composer" data-testid="ai-floating-composer" data-busy={ai.generating || undefined}>
            <AnimatePresence initial={false}>
              {ai.pendingAttachments.length > 0 && (
                <motion.ul key="with" data-testid="ai-pending-attachments" initial={still ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: still ? 0 : 0.22, ease: [0.32, 0.72, 0, 1] }}>
                  {ai.pendingAttachments.map((a) => (
                    <li key={a.id} data-testid="ai-pending-attachment-item">
                      {a.kind === 'image' && a.preview_data_url ? <img src={a.preview_data_url} alt="" /> : <FileText size={18} />}
                      <span><strong>{a.filename}</strong><small>{formatBytes(a.size_bytes)}{a.truncated ? ', only the first part' : ''}</small></span>
                      <button type="button" className="nx-icon-btn" data-testid="ai-remove-attachment-btn" aria-label={`Remove ${a.filename}`} onClick={() => nexusAiStore.removePendingAttachment(a.id)}><X size={15} /></button>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
            <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/gif" multiple data-testid="ai-image-input" className="hidden" onChange={(e) => { if (e.target.files?.length) void handleAttachFiles(e.target.files); e.target.value = ''; }} />
            <input ref={fileInputRef} type="file" multiple data-testid="ai-file-input" className="hidden" onChange={(e) => { if (e.target.files?.length) void handleAttachFiles(e.target.files); e.target.value = ''; }} />
            <div>
              <ActionMenu
                label="Add something"
                testId="ai-attach-btn"
                className="ai-plus"
                off={ai.uploadingAttachment}
                icon={ai.uploadingAttachment ? <LoaderCircle size={18} className="animate-spin" /> : <Plus size={20} />}
                actions={[
                  { id: 'file', label: 'File', icon: FileText, run: () => fileInputRef.current?.click() },
                  ...(supportsVision ? [{ id: 'picture', label: 'Picture', icon: ImagePlus, run: () => imageInputRef.current?.click() }] : []),
                ]}
              />
              <textarea ref={composerRef} data-testid="ai-composer-input" rows={1} value={ai.composerText} aria-label="Your message" placeholder={selectedModel || hasEnabledFallback ? 'Ask something' : 'Write a calculation'} onChange={(e) => nexusAiStore.setComposerText(e.target.value)} onPaste={handleComposerPaste} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void handleSend(); } }} />
              <button type="button" className="nx-icon-btn" data-testid="ai-agents" aria-label="Ask NEXUS Multibrain" title="Ask NEXUS Multibrain: a team of AIs splits the work and checks it" onClick={()=>{handOff({module:'agents',text:ai.composerText.trim()});location.hash='agents';}}><Brain size={17}/></button>
            <button type="button" className="nx-icon-btn" data-testid="ai-humanize" aria-label="Humanize" title="Humanize" onClick={()=>setHumanize(ai.composerText)}><PenLine size={17}/></button>
              {ai.generating
                ? <button type="button" className="ai-send" data-testid="ai-stop-btn" aria-label="Stop" title="Stop" onClick={() => nexusAiStore.stopGeneration()}><Square size={14} fill="currentColor" /></button>
                : <button type="button" className="ai-send" data-testid="ai-send-btn" aria-label="Send" title="Send" disabled={!canSendCurrentDraft} onClick={() => void handleSend()}><ArrowUp size={20} /></button>}
            </div>
          </div>
        </div>
      </section>

      {humanize!==null && <HumanizeDialog initial={humanize} close={()=>setHumanize(null)} useText={s=>{nexusAiStore.setComposerText(s);setHumanize(null);composerRef.current?.focus();}} settings={()=>{setHumanize(null);setConfigOpen(true);}}/>}
      <GlassModal open={configOpen} title="Settings of NEXUS AI" onClose={() => setConfigOpen(false)} maxWidth="max-w-2xl" testId="ai-config-panel">
        <SegmentedGlassBar<Page> ariaLabel="Part" size="sm" value={configTab} onChange={setConfigTab} options={[{ id: 'model', label: 'Answers', testId: 'ai-config-tab-runtime' }, { id: 'memory', label: 'Memory', testId: 'ai-config-tab-memory' }, { id: 'providers', label: 'Online help', testId: 'ai-config-tab-providers' }, { id: 'tools', label: 'Exact tools', testId: 'ai-config-tab-tools' }]} />
        <div className="ai-settings">
          {configTab === 'model' && (
            <>
              <Group>
                <Row title="Length">
                  <SegmentedGlassBar<'concise' | 'standard' | 'detailed'> ariaLabel="Length" size="sm" value={ai.config.detail_level || 'standard'} onChange={(detail_level) => set({ detail_level })} options={[{ id: 'concise', label: 'Short', testId: 'ai-detail-concise' }, { id: 'standard', label: 'Normal', testId: 'ai-detail-standard' }, { id: 'detailed', label: 'Long', testId: 'ai-detail-detailed' }]} />
                </Row>
                <SwitchRow title="Check the answers" note="Numbers, units and code are worked out a second time where possible." on={ai.config.verification_enabled !== false} onChange={(verification_enabled) => set({ verification_enabled })} testId="ai-verification-toggle" />
                <SwitchRow title="Think longer" note={supportsThinking ? 'Slower, better for hard questions.' : 'This model cannot do it.'} off={!supportsThinking} on={ai.config.thinking_enabled} onChange={(thinking_enabled) => set({ thinking_enabled })} testId="ai-thinking-toggle" />
                <Row title={`Imagination, ${ai.config.temperature.toFixed(2)}`} note="Low for facts, high for ideas.">
                  <NexusSlider variant="energy" size="sm" min={0} max={2} step={0.05} value={ai.config.temperature} onChange={(temperature) => set({ temperature })} ariaLabel="Imagination" formatValue={(v) => v.toFixed(2)} testId="ai-temp-input" className="w-44" />
                </Row>
                <Row title="Always keep in mind" stack>
                  <div className="rw-path w-full"><input data-testid="ai-system-prompt-input" aria-label="Always keep in mind" value={sysPromptDraft} placeholder="For example: answer in Italian" onChange={(e) => setSysPromptDraft(e.target.value)} onBlur={() => { if (sysPromptDraft !== ai.config.system_prompt) set({ system_prompt: sysPromptDraft }); }} /></div>
                </Row>
              </Group>
              <Group title="Model memory" testId="ai-model-memory" note="Quantization, context length and other apps affect what fits. This advice does not download or select a model.">
                <Row title={cardMemory ? `${cardMemory.name} · ${cardMemory.gib.toFixed(1)} GiB VRAM` : 'Video memory not reported'} note={cardMemory && cardMemory.gib < 7.5 ? 'Try a quantized 4B model and a short context first. A larger model may use system RAM and respond more slowly.' : cardMemory && cardMemory.gib >= 18 ? 'Larger quantized models may fit, but leave space for the context cache. Check actual memory use before increasing context.' : 'On an 8 GB card such as an RTX 5050, a quantized 4B model leaves more room. A quantized 9B may fit with a short context; a 17 GB model cannot fit entirely in 8 GB.'}/>
                <Row title="Uncertainty matters" note="Abliterated models are tuned to refuse less often. They may also say “I don’t know” less often; a confident answer is not a verification."/>
              </Group>
              <Group title="Ollama">
                <Row title="Remembers of a conversation" note="More needs more memory.">
                  <Pick testId="ai-ctx-select" aria-label="Remembers of a conversation" value={ai.config.num_ctx} onChange={(e) => set({ num_ctx: Number(e.target.value) })}>{[2048, 4096, 8192, 16384, 32768, 65536, 131072].map((n) => <option key={n} value={n}>{n.toLocaleString()} tokens</option>)}</Pick>
                </Row>
                <Row title="Stays in memory">
                  <Pick testId="ai-keepalive-select" aria-label="Stays in memory" value={ai.config.keep_alive} onChange={(e) => set({ keep_alive: e.target.value })}>
                    <option value="0">Only while answering</option><option value="5m">5 minutes</option><option value="10m">10 minutes</option><option value="30m">30 minutes</option><option value="1h">1 hour</option><option value="-1">Always</option>
                  </Pick>
                </Row>
                <Row title="Address" stack>
                  <form className="rw-path w-full" onSubmit={(e) => { e.preventDefault(); nexusAiStore.updateConfig({ endpoint_url: endpointDraft }).then(() => nexusAiStore.refreshStatus()).catch(fail); }}>
                    <input data-testid="ai-endpoint-input" aria-label="Address of Ollama" spellCheck={false} value={endpointDraft} onChange={(e) => setEndpointDraft(e.target.value)} placeholder="http://localhost:11434" />
                    <button type="submit" className="rw-btn" data-testid="ai-save-endpoint-btn" disabled={endpointDraft === ai.config.endpoint_url}>Use</button>
                  </form>
                </Row>
                <Row title="Details of the model"><button type="button" className="rw-btn" data-testid="ai-inspect-model-btn" disabled={inspectingModel} onClick={() => void handleInspectActiveModel()}>Show</button></Row>
                {modelInspectDetails && <pre className="nx-look-text">{JSON.stringify(modelInspectDetails, null, 2)}</pre>}
              </Group>
            </>
          )}
          {configTab === 'memory' && (
            <Group note="Kept only on this computer.">
              <SwitchRow title="Use what is written here" note="NEXUS AI knows it in every conversation." on={ai.config.memory_enabled !== false} onChange={(memory_enabled) => set({ memory_enabled })} />
              <form className="ai-add" onSubmit={(e) => { e.preventDefault(); if (!memKeyDraft.trim() || !memContentDraft.trim()) return; nexusAiStore.upsertMemory({ key: memKeyDraft.trim(), content: memContentDraft.trim(), approved: true }).then(() => { setMemKeyDraft(''); setMemContentDraft(''); }).catch(fail); }}>
                <input className="rw-input" data-testid="ai-memory-key-input" aria-label="About" placeholder="About" value={memKeyDraft} onChange={(e) => setMemKeyDraft(e.target.value)} />
                <input className="rw-input" data-testid="ai-memory-content-input" aria-label="What to know" placeholder="What to know" value={memContentDraft} onChange={(e) => setMemContentDraft(e.target.value)} />
                <button type="submit" className="rw-btn" data-testid="ai-memory-add-btn" disabled={!memKeyDraft.trim() || !memContentDraft.trim()}>Add</button>
              </form>
              {ai.memories.map((x) => <Row key={x.id} title={x.key} note={x.content}>{tool(`Forget ${x.key}`, <Trash2 size={16} />, () => void nexusAiStore.deleteMemory(x.id))}</Row>)}
              {ai.memories.length > 1 && <Row title="Forget everything"><button type="button" className="rw-btn tm-red" data-testid="ai-memory-clear-btn" onClick={() => nexusAiStore.clearMemories().catch(fail)}>Forget</button></Row>}
            </Group>
          )}
          {configTab === 'providers' && (
            <Group note="Used only when the model on this computer cannot answer. What you ask then goes to that service.">
              {providers.map((x) => (
                <div key={x.id} className="ai-provider">
                  <SwitchRow title={x.name} note={`${x.default_model}, ${x.base_url}`} on={x.enabled} onChange={(enabled) => set({ fallback_providers: providers.map((y) => (y.id === x.id ? { ...y, enabled } : y)) })} />
                  {tool(`Remove ${x.name}`, <Trash2 size={16} />, () => set({ fallback_providers: providers.filter((y) => y.id !== x.id) }))}
                </div>
              ))}
              <form className="dl-form ai-new" onSubmit={(e) => { e.preventDefault(); handleAddProvider().catch(fail); }}>
                <div className="dl-form-two"><label><span>Name</span><input value={provNameDraft} onChange={(e) => setProvNameDraft(e.target.value)} /></label><label><span>Model</span><input spellCheck={false} value={provModelDraft} onChange={(e) => setProvModelDraft(e.target.value)} /></label></div>
                <label><span>Address (OpenAI-compatible)</span><input spellCheck={false} value={provUrlDraft} onChange={(e) => setProvUrlDraft(e.target.value)} placeholder="https://api.example.com/v1" /></label>
                <label><span>Key</span><input type="password" autoComplete="off" value={provKeyDraft} onChange={(e) => setProvKeyDraft(e.target.value)} /></label>
                <SwitchRow title="It can see pictures" on={provVisionDraft} onChange={setProvVisionDraft} />
                <button type="submit" className="rw-btn">Add service</button>
              </form>
            </Group>
          )}
          {configTab === 'tools' && (
            <Group note="Works without a model: arithmetic, units, physics, JSON, hex, hashes and simple code checks.">
              <form className="ai-add" data-testid="ai-tools-inspector-panel" onSubmit={(e) => { e.preventDefault(); void handleRunOmniTool(); }}>
                <input className="rw-input" data-testid="ai-tool-input" aria-label="To work out" spellCheck={false} value={toolInputDraft} onChange={(e) => setToolInputDraft(e.target.value)} />
                <button type="submit" className="rw-btn" data-testid="ai-tool-run-btn" disabled={runningToolExec || !toolInputDraft.trim()}>Work it out</button>
              </form>
              {toolExecResult && (
                <div className="ai-result" data-testid="ai-tool-exec-result">
                  <strong>{toolExecResult.summary}</strong>
                  <small data-tone={toolExecResult.ok ? undefined : 'warn'}>{toolExecResult.ok ? toolExecResult.title : `${toolExecResult.title}: check what you wrote`}</small>
                  <pre className="nx-look-text">{JSON.stringify(toolExecResult.structured, null, 2)}</pre>
                </div>
              )}
            </Group>
          )}
        </div>
      </GlassModal>

      <ConfirmDialog open={Boolean(deleteConvTarget)} title="Delete this conversation?" message={`"${deleteConvTarget?.title ?? ''}" and all its messages go away for good.`} confirmLabel="Delete" danger onCancel={() => setDeleteConvTarget(null)} onConfirm={() => { if (!deleteConvTarget) return; const id = deleteConvTarget.id; setDeleteConvTarget(null); nexusAiStore.deleteConversation(id).catch(fail); }} />

      <GlassModal open={Boolean(lightboxAtt)} title={lightboxAtt?.filename ?? 'Picture'} onClose={() => setLightboxAtt(null)} maxWidth="max-w-3xl">
        {lightboxAtt?.preview_data_url && <img src={lightboxAtt.preview_data_url} alt={lightboxAtt.filename} className="max-h-[70vh] mx-auto rounded-xl object-contain" />}
      </GlassModal>

      <GlassModal open={pullModalOpen} title={pullConfirmTarget ? 'Download this model?' : 'Choose a model'} subtitle="Ollama downloads it and keeps it on this computer." onClose={() => { setPullModalOpen(false); setPullConfirmTarget(null); }} maxWidth="max-w-lg">
        <div className="tm-sheet">
          {pullConfirmTarget ? (
            <>
              <p className="tm-host"><HardDriveDownload size={20} /> {pullConfirmTarget}</p>
              <p className="vt-found">{MODELS.find((m) => m.id === pullConfirmTarget)?.desc ?? 'Models take several gigabytes.'} You can stop the download at any time.</p>
              <footer>
                <GlassButton variant="ghost" onClick={() => setPullConfirmTarget(null)}>Back</GlassButton>
                <GlassButton variant="primary" testId="ai-pull-confirm-btn" onClick={() => { const x = pullConfirmTarget; setPullConfirmTarget(null); setPullModalOpen(false); nexusAiStore.startExplicitModelPull(x, (done) => notify(`${done} is ready.`, 'success')).catch(fail); }}>Download</GlassButton>
              </footer>
            </>
          ) : (
            <>
              {MODELS.map((m) => {
                const has = Boolean(ai.status?.models.some((x) => x.name.toLowerCase() === m.id));
                return <button key={m.id} type="button" className="tm-big" disabled={has || Boolean(pull?.active)} onClick={() => setPullConfirmTarget(m.id)}><Bot size={20} /><span><strong>{m.name}</strong><small>{m.desc}</small></span><b>{has ? <><Check size={16} /> Here</> : 'Choose'}</b></button>;
              })}
              <form className="rw-path" onSubmit={(e) => { e.preventDefault(); if (pullModelInput.trim()) setPullConfirmTarget(pullModelInput.trim()); }}>
                <input data-testid="ai-pull-model-input" aria-label="Another Qwen 3.5 model" spellCheck={false} placeholder="Another Qwen 3.5 model" value={pullModelInput} onChange={(e) => setPullModelInput(e.target.value)} />
                <button type="submit" className="rw-btn" data-testid="ai-pull-request-btn" disabled={!pullModelInput.trim() || Boolean(pull?.active)}>Choose</button>
              </form>
            </>
          )}
        </div>
      </GlassModal>
    </div>
  );
};
