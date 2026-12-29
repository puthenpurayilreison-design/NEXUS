/** NEXUS AI page: list of conversations, the chat, the box to write in, and the settings of the AI. */
import { Busy } from '../components/sea';
import { PageTitle } from '../components/PageHead';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SPRING } from '../utils/motion';
import { HumanizeDialog } from './HumanizeDialog';
import { useHandoff } from '../utils/handoff';
import { MyAis, useMyAiModels } from './MyAis';
import { AiOrb } from '../components/AiOrb';
import { Showcase } from '../components/Showcase';
import { BinaryScene, CalcScene, CodeScene, WavesScene } from '../components/showcaseScenes';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp, Bot, Check, FileType, GraduationCap, MessageCircle, Volume2, VolumeX, ChevronDown, CircleAlert, CircleCheck, Copy, Download, FileText, HardDriveDownload, ImagePlus, PanelLeft, PenLine, Pencil, Pin, Plus, PowerOff, RotateCcw, Search, SlidersHorizontal, Square, Trash2, X, Zap, KeyRound,
} from 'lucide-react';
import {
  AiAttachment,
  AiChatMessage,
  AppSettings,
  FullSystemSnapshot,
  OmniMessageMetadata,
  OmniToolOutput,
  OmniToolTrace,
} from '../types/nexus';
import { copyTextToClipboard, formatBytes, nexusRpc, openExternalUrl, revealOutputFile } from '../api/client';
import {
  isDeterministicLocalQuery,
  LiveOmniExecution,
  nexusAiStore,
  useNexusAiPart,
  useNexusAiRest,
} from '../api/aiService';
import { ConfirmDialog, GlassButton, GlassModal, SegmentedGlassBar, isMotionDisabled } from '../components/GlassUI';
import { ActionMenu } from '../components/ActionMenu';
import { ProgressRing } from '../components/motionKit';
import { Group, Pick, Row, SwitchRow } from '../components/Rows';
import { NexusSlider } from '../components/NexusSlider';
import { AiMarkdown } from '../components/AiMarkdown';
import { LANG } from '../utils/lang';
import { PICTURES } from '../utils/upright';
import '../styles/study.css';
import { hush, speak, useSpeaking } from '../utils/speak';
import { ChatHits } from './study/ChatHits';
import type { Start } from './study/NewSet';

const Study = React.lazy(() => import('./study/Study').then((m) => ({ default: m.Study })));
/** Chat or Study, the one that was open last. */
let lastPart: 'chat' | 'study' = 'chat';
/** One empty list, always the same: a new one at every drawing sent the welcome page back to its top each time. */
const NONE: AiChatMessage[] = [];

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

type Page = 'model' | 'myai' | 'memory' | 'tools';

/** Where the message is written. It alone follows every letter. */
const Draft: React.FC<{ box: React.RefObject<HTMLTextAreaElement | null>; placeholder: string; onPaste: React.ClipboardEventHandler<HTMLTextAreaElement>; onKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement> }> = ({ box, placeholder, onPaste, onKeyDown }) => {
  const text = useNexusAiPart((s) => s.composerText);
  // As high as what is written, up to eight lines.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = '44px';
    if (!text) return; // nothing written: nothing to measure
    el.style.height = `${Math.min(200, Math.max(44, el.scrollHeight))}px`;
  }, [text, box]);
  return <textarea ref={box} data-testid="ai-composer-input" rows={1} value={text} aria-label="Your message" placeholder={placeholder} onChange={(e) => nexusAiStore.setComposerText(e.target.value)} onPaste={onPaste} onKeyDown={onKeyDown} />;
};
const SendButton: React.FC<{ can: (text: string) => boolean; onClick: () => void }> = ({ can, onClick }) => (
  <button type="button" className="ai-send" data-testid="ai-send-btn" aria-label="Send" title="Send" disabled={!useNexusAiPart((s) => can(s.composerText))} onClick={onClick}><ArrowUp size={20} /></button>
);

export const AiAssistant: React.FC<Props> = ({ notify }) => {
  const ai = useNexusAiRest();

  const still = isMotionDisabled();
  const [listOpen, setListOpen] = useState(() => window.innerWidth > 1180);
  const listRef = useRef<HTMLElement>(null);
  /** In a narrow window the list lies over the chat, also over the button that opened it. */
  const listOver = () => Boolean(listRef.current && getComputedStyle(listRef.current).position === 'absolute');
  useEffect(() => {
    if (!listOpen) return undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && listOver() && !document.querySelector('[role="menu"], [role="dialog"]')) setListOpen(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [listOpen]);
  const [convSearch, setConvSearch] = useState('');
  const [part, setPartNow] = useState(lastPart);
  const setPart = useCallback((p: 'chat' | 'study') => { lastPart = p; hush(); setPartNow(p); }, []);
  const [studyStart, setStudyStart] = useState<Start | null>(null);
  const spoken = useSpeaking();
  useEffect(() => hush, []);
  /** The message a search led to: shown, and lit for a moment. */
  const [found, setFound] = useState<string | null>(null);
  const [humanize,setHumanize] = useState<string|null>(null);
  /** A question written on Home: a chat of its own, sent as soon as a model can answer. */
  const asked = useRef<string | null>(null);
  useHandoff('ai', (h) => {
    if (h.intent === 'study') { setPart('study'); if (h.text || h.files?.length) setStudyStart({ text: h.text, files: h.files }); return; }
    setPart('chat');
    if (h.intent === 'humanize') return setHumanize(h.text ?? '');
    if (!h.text) return;
    asked.current = h.intent === 'ask' ? h.text : null;
    void nexusAiStore.startNewConversation().then(() => nexusAiStore.setComposerText(h.text!));
  });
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
      notify(err instanceof Error ? err.message : String(err), 'error');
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

  const isAutoRouting = ai.config.routing_mode !== 'manual';
  // NEXUS AI answers only with the model on this computer; your AI services are in Agent AI.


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

  // Your own AI services answer too when one of their models is chosen.
  const apiModels = useMyAiModels();
  const apiChoice = !isAutoRouting ? apiModels.find((m) => m.id === ai.config.selected_model) ?? null : null;
  const hasEnabledFallback = apiChoice !== null;

  const supportsVision = useMemo(() => {
    if (!isAutoRouting) {
      return Boolean(selectedModel?.capabilities.supports_vision);
    }
    return Boolean(ai.status?.models.some((m) => m.capabilities.supports_vision));
  }, [ai.status, isAutoRouting, selectedModel]);

  const supportsThinking = useMemo(() => {
    if (!isAutoRouting) {
      return Boolean(selectedModel?.capabilities.supports_thinking);
    }
    return Boolean(ai.status?.models.some((m) => m.capabilities.supports_thinking));
  }, [ai.status, isAutoRouting, selectedModel]);

  const answers = Boolean(selectedModel || hasEnabledFallback), withFiles = ai.pendingAttachments.length;
  const canSend = useCallback(
    (text: string): boolean => {
      if ((!text.trim() && !withFiles) || ai.uploadingAttachment) return false;
      return answers || (withFiles === 0 && isDeterministicLocalQuery(text));
    },
    [answers, withFiles, ai.uploadingAttachment]
  );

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

  const messages = ai.activeConversation?.messages ?? NONE;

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
  useEffect(() => {
    if (!found) return undefined;
    const it = viewportRef.current?.querySelector(`[data-message="${found}"]`);
    if (!it) return undefined;
    stickToBottomRef.current = false;
    it.scrollIntoView({ block: 'center' });
    const t = window.setTimeout(() => setFound(null), 2600);
    return () => window.clearTimeout(t);
  }, [found, messages]);

  const handleViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 96;
  };

  useEffect(() => {
    const text = asked.current;
    if (!text || ai.generating || !canSend(text)) return undefined;
    const t = window.setTimeout(() => {
      if (asked.current !== text || nexusAiStore.getSnapshot().composerText !== text) return;
      asked.current = null;
      void handleSend();
    }, 120);
    return () => window.clearTimeout(t);
  }, [canSend, ai.generating, ai.activeConversationId]);

  const handleSend = async () => {
    if (ai.generating || !canSend(nexusAiStore.getSnapshot().composerText)) return;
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

  const saveAs = (format: 'docx' | 'pdf') => {
    const c = ai.activeConversation;
    if (!c) return;
    void nexusRpc<{ path: string; note: string | null }>('ai_save', { id: c.id, format }).then((r) => { notify(r.note ?? 'Saved in Downloads › NEXUS Chats.', 'success'); void revealOutputFile(r.path); }).catch(fail);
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



  const ready = ai.status?.state === 'ready';
  const state = !ai.status ? (ai.loadingStatus ? 'Looking for Ollama' : 'Ollama does not answer') : ready ? 'Runs on this computer' : ai.status.state === 'no_qwen35_models' ? 'No model yet' : ai.status.state === 'ollama_not_installed' ? 'Ollama is not installed' : 'Ollama is not running';
  // The same function every time: the panels that load something when they open would load it again at every redraw.
  const fail = useCallback((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'), [notify]);
  const set = (patch: Parameters<typeof nexusAiStore.updateConfig>[0]) => { nexusAiStore.updateConfig(patch).catch(fail); };
  const conv = ai.activeConversation;
  const noModel = (!ai.status || ai.status.models.length === 0) && apiModels.length === 0;
  const copyMsg = (m: AiChatMessage) => void copyTextToClipboard(m.content).then((ok) => (ok ? flashCopiedMsg(m.id) : notify('The text was not copied.', 'error')));
  const time = (iso: string) => new Date(iso).toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' });
  const tool = (label: string, icon: React.ReactNode, run: () => void, testId?: string) => <button type="button" className="nx-icon-btn" aria-label={label} title={label} data-testid={testId} onClick={run}>{icon}</button>;
  const pull = ai.pullState;
  const aloud = (m: AiChatMessage) => tool(spoken === m.id ? 'Stop reading' : 'Read aloud', spoken === m.id ? <VolumeX size={15} /> : <Volume2 size={15} />, () => void speak(m.id, m.content).then((why) => { if (why) notify(why, 'info'); }), 'ai-msg-aloud');
  const parts = (
    <SegmentedGlassBar<'chat' | 'study'> ariaLabel="Part of NEXUS AI" size="sm" className="ai-parts" value={part} onChange={setPart} options={[{ id: 'chat', label: 'Chat', title: 'Chat', icon: <MessageCircle size={14} />, testId: 'ai-part-chat' }, { id: 'study', label: 'Study', title: 'Study', icon: <GraduationCap size={15} />, testId: 'ai-part-study' }]} />
  );
  if (part === 'study') {
    return (
      <div data-testid="ai-module" className="fw ai-page" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const files = Array.from(e.dataTransfer.files); if (files.length) setStudyStart({ files }); }}>
        <section className="nx-card ai-work ai-solo">
          <div className="ai-main">
            <React.Suspense fallback={<div className="sy-wait"><Busy size={20} /></div>}>
              <Study
                head={(title, right) => <header className="sy-top"><div>{title}</div>{parts}{right}</header>}
                model={apiChoice ? `${apiChoice.model.split('/').pop()} (${apiChoice.provider_name})` : selectedModel ? MODELS.find((x) => x.id === selectedModel.name)?.name ?? selectedModel.name : null}
                start={studyStart}
                onStarted={() => setStudyStart(null)}
                notify={notify}
                onChat={(text) => { setPart('chat'); void nexusAiStore.startNewConversation().then(() => { nexusAiStore.setComposerText(`${text}\n\n`); composerRef.current?.focus(); }); }}
              />
            </React.Suspense>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div
      data-testid="ai-module"
      className="fw ai-page"
      onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragActive(false); }}
      onDrop={(e) => { e.preventDefault(); setDragActive(false); if (e.dataTransfer.files?.length) void handleAttachFiles(e.dataTransfer.files); }}
    >
      <section className="nx-card ai-work" data-list={listOpen} data-over={dragActive || undefined}>
        {listOpen && <button type="button" className="ai-list-shade" aria-label="Close the conversations" data-testid="ai-list-shade" onClick={() => setListOpen(false)} />}
        <aside className="ai-list" ref={listRef} data-testid="ai-history-panel" inert={!listOpen}>
          <div>
            <label className="nx-field"><Search size={16} /><input data-testid="ai-conv-search-input" value={convSearch} onChange={(e) => setConvSearch(e.target.value)} placeholder="Search" aria-label="Search the conversations" /></label>
            <ul data-testid="ai-conv-list">
              <AnimatePresence initial={false}>
                {filteredConversations.flatMap((c, i) => {
                  const day = dayOf(c.updated_at, c.pinned);
                  const before = filteredConversations[i - 1];
                  const head = !before || dayOf(before.updated_at, before.pinned) !== day;
                  return [head && <motion.li key={day} className="ai-day" layout={still ? false : 'position'} exit={{ opacity: 0, transition: { duration: 0 } }}>{day}</motion.li>, (
                  <motion.li key={c.id} layout={still ? false : 'position'} exit={still ? undefined : { opacity: 0, x: -24, transition: { duration: 0.14 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }} data-testid="ai-conv-item" data-on={ai.activeConversationId === c.id || undefined}>
                    {renamingConvId === c.id ? (
                      <form onSubmit={(e) => { e.preventDefault(); if (renameDraft.trim()) nexusAiStore.renameConversation(c.id, renameDraft).then(() => setRenamingConvId(null)).catch(fail); }}>
                        <input className="rw-input" data-testid="ai-conv-rename-input" autoFocus aria-label="Name" value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)} onBlur={() => setRenamingConvId(null)} onKeyDown={(e) => { if (e.key === 'Escape') setRenamingConvId(null); }} />
                      </form>
                    ) : (
                      <>
                        <button type="button" onClick={() => { nexusAiStore.selectConversation(c.id).catch(fail); if (listOver()) setListOpen(false); }}>
                          <strong>{ai.generating && ai.generatingConversationId === c.id ? <Busy size={13} /> : c.pinned ? <Pin size={13} /> : null}{c.title}</strong>
                          <small>{c.preview ? c.preview.replace(/[#*`>|]+/g, ' ').trim() : 'Empty'}</small>
                        </button>
                        <ActionMenu
                          label={`More for ${c.title}`}
                          actions={[
                            { id: 'pin', label: c.pinned ? 'Do not keep on top' : 'Keep on top', icon: Pin, run: () => void nexusAiStore.renameConversation(c.id, c.title, !c.pinned).catch(fail) },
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
              {filteredConversations.length === 0 && !convSearch.trim() && <li className="vt-none">Your conversations appear here.</li>}
              <ChatHits q={convSearch} onOpen={(c, m) => { stickToBottomRef.current = false; nexusAiStore.selectConversation(c).then(() => setFound(m)).catch(fail); if (listOver()) setListOpen(false); }} />
            </ul>
          </div>
        </aside>

        <div className="ai-main">
          <header>
            <button type="button" className="nx-icon-btn" aria-expanded={listOpen} aria-label="Conversations" title="Conversations" data-testid={listOpen ? 'ai-collapse-history-btn' : 'ai-expand-history-btn'} onClick={() => setListOpen((v) => !v)}><PanelLeft size={18} /></button>
            <div className="ai-title">
              {conv && messages.length ? <h2>{conv.title}</h2> : <PageTitle id="ai" />}
              <div>
                <span className="ai-state" data-testid="ai-connection-badge" data-on={ready || !!apiChoice} title={apiChoice ? `${apiChoice.model} · ${apiChoice.provider_name}` : state}><i /><b>{apiChoice ? apiChoice.provider_name : ready ? 'On this computer' : state}</b></span>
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
                    {apiModels.length > 0 && <optgroup label="My AIs">{apiModels.map((m) => <option key={m.id} value={m.id}>{m.model.split('/').pop()} · {m.provider_name}</option>)}</optgroup>}
                  </Pick>
                )}
              </div>
            </div>
            {parts}
            <button type="button" className="nx-icon-btn" aria-label="New conversation" title="New conversation" data-testid="ai-new-chat-btn" onClick={() => { void nexusAiStore.startNewConversation(); composerRef.current?.focus(); }}><PenLine size={18} /></button>
            <ActionMenu
              label="More for NEXUS AI"
              testId="ai-more"
              actions={[
                { id: 'settings', label: 'Settings', icon: SlidersHorizontal, run: () => setConfigOpen(true) },
                { id: 'myai', label: 'My AIs', icon: KeyRound, run: () => { setConfigTab('myai'); setConfigOpen(true); } },
                { id: 'humanize', label: 'Humanize text', icon: PenLine, run: () => setHumanize(nexusAiStore.getSnapshot().composerText) },
                { id: 'get', label: 'Get a model', icon: HardDriveDownload, run: () => setPullModalOpen(true) },
                { id: 'look', label: 'Look for Ollama again', icon: RotateCcw, run: () => void nexusAiStore.refreshStatus() },
                ...(selectedModel && !ai.generating ? [selectedModel.loaded
                  ? { id: 'free', label: 'Free the memory', icon: PowerOff, apart: true, run: () => void nexusAiStore.unloadSelectedModel().then(() => notify('The model left the memory.', 'success')).catch(fail) }
                  : { id: 'load', label: 'Prepare the model', icon: Zap, apart: true, run: () => void nexusAiStore.loadSelectedModel().then(() => notify('The model is ready.', 'success')).catch(fail) }] : []),
                ...(messages.length ? [
                  { id: 'word', label: 'Save as Word', icon: FileType, apart: true, run: () => saveAs('docx') },
                  { id: 'pdf', label: 'Save as PDF', icon: FileText, run: () => saveAs('pdf') },
                  { id: 'save', label: 'Save as text', icon: Download, run: handleExportMarkdown },
                  { id: 'study', label: 'Make questions from it', icon: GraduationCap, run: () => { setStudyStart({ title: conv?.title, text: messages.filter((m) => m.role === 'assistant').map((m) => m.content.trim()).filter(Boolean).join('\n\n') }); setPart('study'); } },
                ] : []),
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
                      <motion.article key={m.id} data-testid="ai-msg-user" data-message={m.id} data-found={found === m.id || undefined} className="ai-mine" initial={still || Date.now() - new Date(m.created_at).getTime() > 4000 ? false : { opacity: 0, y: 26, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', ...SPRING.quick }}>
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
                              {!ai.generating && tool('Delete', <Trash2 size={15} />, () => void nexusAiStore.deleteMessage(m.conversation_id, m.id).catch(fail), 'ai-msg-delete-btn')}
                            </footer>
                          </>
                        )}
                      </motion.article>
                    );
                  }
                  return (
                    <article key={m.id} data-testid="ai-msg-assistant" data-message={m.id} data-found={found === m.id || undefined} className="ai-theirs" data-busy={busy || undefined}>
                      <Thoughts text={m.thinking} busy={busy && !m.content.trim()} ms={m.metadata?.ttft_ms} />
                      {busy && !m.content && !m.thinking && <span role="status" aria-label="Working on the answer"><AiOrb busy size={34} /></span>}
                      {m.content && (
                        <div data-testid="ai-msg-content">
                          <AiMarkdown content={m.content} corrected={m.metadata?.verification?.status === 'self_corrected'} verified={(m.metadata?.tools ?? []).filter((t) => t.verified).map((t) => t.summary)} onNotify={notify} onSaveSnippet={async (code, l) => { await nexusAiStore.saveCodeBlockToFile(code, l); }} />
                        </div>
                      )}
                      {m.error_msg && <p className="ai-bad"><CircleAlert size={16} /> {m.error_msg}</p>}
                      {(busy || m.content.trim()) && <Proof metadata={m.metadata} live={busy ? ai.liveExecution : null} />}
                      {!busy && (
                        <footer>
                          {m.content.trim() && tool('Humanize', <PenLine size={15}/>, ()=>setHumanize(m.content), 'ai-msg-humanize')}
                          {tool('Copy', copiedMsgId === m.id ? <Check size={15} /> : <Copy size={15} />, () => copyMsg(m), 'ai-msg-copy-btn')}
                          {m.content.trim() && aloud(m)}
                          {!ai.generating && tool('Answer again', <RotateCcw size={15} />, () => void nexusAiStore.regenerateMessage(m.id).catch(fail), 'ai-msg-regenerate-btn')}
                          {!ai.generating && tool('Delete', <Trash2 size={15} />, () => void nexusAiStore.deleteMessage(m.conversation_id, m.id).catch(fail), 'ai-msg-delete-btn')}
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
            <input ref={imageInputRef} type="file" accept={PICTURES} multiple data-testid="ai-image-input" className="hidden" onChange={(e) => { if (e.target.files?.length) void handleAttachFiles(e.target.files); e.target.value = ''; }} />
            <input ref={fileInputRef} type="file" multiple data-testid="ai-file-input" className="hidden" onChange={(e) => { if (e.target.files?.length) void handleAttachFiles(e.target.files); e.target.value = ''; }} />
            <div>
              <ActionMenu
                label="Add something"
                testId="ai-attach-btn"
                className="ai-plus"
                off={ai.uploadingAttachment}
                icon={ai.uploadingAttachment ? <Busy size={18} /> : <Plus size={20} />}
                actions={[
                  { id: 'file', label: 'File', icon: FileText, run: () => fileInputRef.current?.click() },
                  ...(supportsVision ? [{ id: 'picture', label: 'Picture', icon: ImagePlus, run: () => imageInputRef.current?.click() }] : []),
                ]}
              />
              <Draft box={composerRef} placeholder={answers ? 'Ask something' : 'Write a calculation'} onPaste={handleComposerPaste} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void handleSend(); } }} />
            <button type="button" className="nx-icon-btn" data-testid="ai-humanize" aria-label="Humanize" title="Humanize" onClick={()=>setHumanize(nexusAiStore.getSnapshot().composerText)}><PenLine size={17}/></button>
              {ai.generating
                ? <button type="button" className="ai-send" data-testid="ai-stop-btn" aria-label="Stop" title="Stop" onClick={() => nexusAiStore.stopGeneration()}><Square size={14} fill="currentColor" /></button>
                : <SendButton can={canSend} onClick={() => void handleSend()} />}
            </div>
          </div>
        </div>
      </section>

      {humanize!==null && <HumanizeDialog initial={humanize} close={()=>setHumanize(null)} useText={s=>{nexusAiStore.setComposerText(s);setHumanize(null);composerRef.current?.focus();}} settings={()=>{setHumanize(null);setConfigOpen(true);}}/>}
      <GlassModal open={configOpen} title="Settings of NEXUS AI" onClose={() => setConfigOpen(false)} maxWidth="max-w-3xl" testId="ai-config-panel">
        <div className="ai-prefs">
        <nav className="ai-prefs-nav" aria-label="Part">
          {([['model', 'Answers', 'ai-config-tab-runtime', SlidersHorizontal, '#0a84ff'], ['myai', 'My AIs', 'ai-config-tab-myai', KeyRound, '#ff9f0a'], ['memory', 'Memory', 'ai-config-tab-memory', Bot, '#30d158'], ['tools', 'Exact tools', 'ai-config-tab-tools', Zap, '#bf5af2']] as const).map(([id, label, testId, Icon, tint]) => (
            <button key={id} type="button" data-testid={testId} aria-current={configTab === id ? 'page' : undefined} onClick={() => setConfigTab(id)}>
              <span className="ai-prefs-ico" style={{ background: tint }}><Icon size={13} strokeWidth={2.4} /></span>{label}
            </button>
          ))}
        </nav>
        <div className="ai-settings" key={configTab}>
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
              <Group title="Which model fits" testId="ai-model-memory" note="It depends on the graphics card, on how much of a conversation the model remembers and on the other programs that are open. This is only advice: nothing is downloaded.">
                <Row title={cardMemory ? `${cardMemory.name}, ${cardMemory.gib.toFixed(1)} GB of its own memory` : 'The memory of the graphics card is not known'} note={cardMemory && cardMemory.gib < 7.5 ? 'Begin with a model of 4 billion parameters (“4B” in its name). A larger one can use the memory of the computer too, and answers more slowly.' : cardMemory && cardMemory.gib >= 18 ? 'Large models fit here. Leave some room: the longer a conversation, the more memory it takes.' : 'In a card of 8 GB a model of 4 billion parameters (“4B” in its name) has room to spare, one of 9 fits with short conversations, and one of 17 GB does not fit.'} />
                <Row title="Models that never say no" note="Some were changed to refuse less often (“abliterated”). They say “I don’t know” less often too: a sure answer is not always a right one." />
              </Group>
              <Group title="Ollama">
                <Row title="Remembers of a conversation" note="More needs more memory.">
                  <Pick testId="ai-ctx-select" aria-label="Remembers of a conversation" value={ai.config.num_ctx} onChange={(e) => set({ num_ctx: Number(e.target.value) })}>{[2048, 4096, 8192, 16384, 32768, 65536, 131072].map((n) => <option key={n} value={n}>{n.toLocaleString(LANG)} tokens</option>)}</Pick>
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
          {configTab === 'myai' && <MyAis fail={fail} />}
          {configTab === 'memory' && (
            <Group note="Kept only on this computer.">
              <SwitchRow title="Use what is written here" note="NEXUS AI knows it in every conversation." on={ai.config.memory_enabled !== false} onChange={(memory_enabled) => set({ memory_enabled })} />
              <form className="ai-add" onSubmit={(e) => { e.preventDefault(); if (!memKeyDraft.trim() || !memContentDraft.trim()) return; nexusAiStore.upsertMemory({ key: memKeyDraft.trim(), content: memContentDraft.trim(), approved: true }).then(() => { setMemKeyDraft(''); setMemContentDraft(''); }).catch(fail); }}>
                <input className="rw-input" data-testid="ai-memory-key-input" aria-label="About" placeholder="About" value={memKeyDraft} onChange={(e) => setMemKeyDraft(e.target.value)} />
                <input className="rw-input" data-testid="ai-memory-content-input" aria-label="What to know" placeholder="What to know" value={memContentDraft} onChange={(e) => setMemContentDraft(e.target.value)} />
                <button type="submit" className="rw-btn" data-testid="ai-memory-add-btn" disabled={!memKeyDraft.trim() || !memContentDraft.trim()}>Add</button>
              </form>
              {ai.memories.map((x) => <Row key={x.id} title={x.key} note={x.content}>{tool(`Forget ${x.key}`, <Trash2 size={16} />, () => void nexusAiStore.deleteMemory(x.id).catch(fail))}</Row>)}
              {ai.memories.length > 1 && <Row title="Forget everything"><button type="button" className="rw-btn tm-red" data-testid="ai-memory-clear-btn" onClick={() => nexusAiStore.clearMemories().catch(fail)}>Forget</button></Row>}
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
