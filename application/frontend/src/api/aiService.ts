/** NEXUS AI on the page side: conversations, models, the answer that arrives word by word from /api/ai/chat/stream. */
import { useSyncExternalStore } from 'react';
import { isPicture, openable } from '../utils/upright';
import {
  AiAttachment,
  AiChatMessage,
  AiConversationDetail,
  AiConversationSummary,
  AiGenerationStats,
  AiMemoryItem,
  AiModelInfo,
  AiRuntimeConfig,
  AiTelemetrySummary,
  OllamaConnectionStatus,
  OmniToolTrace,
  OmniVerificationReport,
} from '../types/nexus';
import {
  isTauriDesktop,
  nexusRpc,
  NexusRpcError,
  stageWorkspaceFile,
  triggerBrowserDownload,
} from './client';

export interface AiPullProgress {
  active: boolean;
  streamId: string;
  model: string;
  status: string;
  completedBytes: number;
  totalBytes: number;
  percent: number | null;
  error: string | null;
}

export interface LiveOmniExecution {
  executionMode: string;
  providerUsed: string;
  modelUsed: string;
  escalatedFrom: string | null;
  tools: OmniToolTrace[];
  verification: OmniVerificationReport | null;
}

export function isDeterministicLocalQuery(rawText: string): boolean {
  const t = rawText.trim();
  if (!t) return false;
  if (/^(?:(?:calculate|what is|calcola|qual è)\s+(?:the\s+|la\s+)?)?(?:massa molare|molar mass)(?:\s+(?:di|of))?\s*[:=]?\s*[A-Z(][A-Za-z0-9()·]{0,179}[?.!]?$/i.test(t)) return true;
  if (/^(?:(?:calculate|calcola)\s+)?(?:CIDR|subnet|sottorete)(?:\s+(?:for|di))?\s*:?\s*[a-fA-F0-9:.]+\/\d{1,3}\??$/i.test(t)) return true;
  if (/^(?:unix permissions|permessi unix|chmod)\s*:?\s*(?:[0-7]{3,4}|[-rwxstST]{9})\??$/i.test(t)) return true;
  if (/^(?:what\s+is\s+|compute\s+|calculate\s+|solve\s+|eval(?:uate)?\s+)?[0-9\s+\-*/%^().,!]+(?:\s*=\s*\?)?$/i.test(t) && /[+\-*/%^!]/.test(t)) {
    return true;
  }
  if (/\b\d+\s*\^\s*\d+\s*(?:mod|%)\s*\d+\b/i.test(t) || /\bmod(?:ular)?\b/i.test(t)) {
    return true;
  }
  if (/(?:\b[01]{8}\b[\s,;:-]*){3,}/.test(t) || /\bbinary\b/i.test(t)) {
    return true;
  }
  if (/\bhex(?:adecimal)?\b/i.test(t) || /\bbase64\b/i.test(t)) {
    return true;
  }
  if (/\bjson\b/i.test(t) && /[{\[]/.test(t)) {
    return true;
  }
  if (/\bconvert\s+[-+]?\d+(?:\.\d+)?\s*[a-zA-Z°/]+\s+(?:to|in|into)\s+[a-zA-Z°/]+\b/i.test(t)) {
    return true;
  }
  if (/\d{4}-\d{2}-\d{2}/.test(t) && /\b(?:days?|hours?|between|until|since|delta|difference)\b/i.test(t)) {
    return true;
  }
  return false;
}

export interface AiWorkspaceState {
  initialized: boolean;
  loadingStatus: boolean;
  status: OllamaConnectionStatus | null;
  config: AiRuntimeConfig;
  conversations: AiConversationSummary[];
  activeConversationId: string | null;
  activeConversation: AiConversationDetail | null;
  composerText: string;
  pendingAttachments: AiAttachment[];
  uploadingAttachment: boolean;
  generating: boolean;
  activeStreamId: string | null;
  generatingConversationId: string | null;
  generatingMessageId: string | null;
  liveExecution: LiveOmniExecution | null;
  memories: AiMemoryItem[];
  telemetry: AiTelemetrySummary | null;
  modelLoading: boolean;
  pullState: AiPullProgress | null;
  lastError: string | null;
}

const DEFAULT_CONFIG: AiRuntimeConfig = {
  endpoint_url: 'http://localhost:11434',
  selected_model: '',
  temperature: 0.6,
  num_ctx: 16384,
  keep_alive: '10m',
  thinking_enabled: true,
  system_prompt: '',
  routing_mode: 'auto',
  detail_level: 'standard',
  memory_enabled: true,
  verification_enabled: true,
  fallback_providers: [],
};

type Listener = () => void;

class NexusAiStore {
  private state: AiWorkspaceState = {
    initialized: false,
    loadingStatus: false,
    status: null,
    config: DEFAULT_CONFIG,
    conversations: [],
    activeConversationId: null,
    activeConversation: null,
    composerText: '',
    pendingAttachments: [],
    uploadingAttachment: false,
    generating: false,
    activeStreamId: null,
    generatingConversationId: null,
    generatingMessageId: null,
    liveExecution: null,
    memories: [],
    telemetry: null,
    modelLoading: false,
    pullState: null,
    lastError: null,
  };

  private listeners = new Set<Listener>();
  private chatAbortController: AbortController | null = null;
  private pullAbortController: AbortController | null = null;
  private initPromise: Promise<void> | null = null;
  private rafScheduled = false;
  private rafId: number | null = null;

  getSnapshot = (): AiWorkspaceState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(immediate = true): void {
    if (immediate) {
      if (this.rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.rafScheduled = false;
      for (const l of this.listeners) l();
      return;
    }
    if (this.rafScheduled) return;
    this.rafScheduled = true;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.rafId = window.requestAnimationFrame(() => {
        this.rafId = null;
        this.rafScheduled = false;
        for (const l of this.listeners) l();
      });
    } else {
      this.rafScheduled = false;
      for (const l of this.listeners) l();
    }
  }

  private patch(partial: Partial<AiWorkspaceState>, immediate = true): void {
    this.state = { ...this.state, ...partial };
    this.emit(immediate);
  }

  async ensureInitialized(): Promise<void> {
    if (this.state.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      this.patch({ loadingStatus: true });
      try {
        const [cfg, convs, status, memories, telemetry] = await Promise.all([
          nexusRpc<AiRuntimeConfig>('ai_get_config').catch(() => DEFAULT_CONFIG),
          nexusRpc<AiConversationSummary[]>('ai_list_conversations').catch(() => []),
          nexusRpc<OllamaConnectionStatus>('ai_status').catch(() => null),
          nexusRpc<AiMemoryItem[]>('ai_memory_list').catch(() => []),
          nexusRpc<AiTelemetrySummary>('ai_telemetry_summary').catch(() => null),
        ]);

        const mergedCfg: AiRuntimeConfig = {
          ...DEFAULT_CONFIG,
          ...cfg,
          routing_mode: cfg.routing_mode === 'manual' ? 'manual' : 'auto',
          detail_level: cfg.detail_level || 'standard',
          selected_model: status?.selected_model || cfg.selected_model || '',
        };

        let activeDetail: AiConversationDetail | null = null;
        let activeId: string | null = null;
        if (convs.length > 0) {
          activeId = convs[0].id;
          activeDetail = await nexusRpc<AiConversationDetail>('ai_get_conversation', {
            id: activeId,
          }).catch(() => null);
        }

        this.patch({
          initialized: true,
          loadingStatus: false,
          config: mergedCfg,
          conversations: convs,
          activeConversationId: activeId,
          activeConversation: activeDetail,
          status,
          memories,
          telemetry,
        });
      } finally {
        this.initPromise = null;
        if (this.state.loadingStatus) {
          this.patch({ loadingStatus: false, initialized: true });
        }
      }
    })();

    return this.initPromise;
  }

  setComposerText(text: string): void {
    this.patch({ composerText: text });
  }

  clearLastError(): void {
    this.patch({ lastError: null });
  }

  getSelectedModelInfo(): AiModelInfo | null {
    const { status, config } = this.state;
    if (!status || status.models.length === 0) return null;
    if (config.routing_mode !== 'manual') {
      const target = config.selected_model || status.selected_model;
      return (
        status.models.find((m) => m.name === target) ||
        status.models.find((m) => m.capabilities.supports_vision) ||
        status.models[0] ||
        null
      );
    }
    const target = config.selected_model || status.selected_model;
    return status.models.find((m) => m.name === target) || status.models[0] || null;
  }

  supportsVisionActive(): boolean {
    const { status, config } = this.state;
    const secondaryVision = (config.fallback_providers || []).some(
      (p) => p.enabled && p.supports_vision
    );
    if (config.routing_mode === 'manual') {
      const m = this.getSelectedModelInfo();
      return Boolean(m?.capabilities.supports_vision);
    }
    const anyLocalVision = Boolean(
      status?.models.some((m) => m.capabilities.supports_vision)
    );
    return anyLocalVision || secondaryVision;
  }

  supportsThinkingActive(): boolean {
    const { status, config } = this.state;
    if (config.routing_mode === 'manual') {
      const m = this.getSelectedModelInfo();
      return Boolean(m?.capabilities.supports_thinking);
    }
    return Boolean(status?.models.some((m) => m.capabilities.supports_thinking));
  }

  async refreshMemories(): Promise<AiMemoryItem[]> {
    const memories = await nexusRpc<AiMemoryItem[]>('ai_memory_list').catch(() => []);
    this.patch({ memories });
    return memories;
  }

  async upsertMemory(params: {
    id?: string;
    scope?: string;
    category?: string;
    key: string;
    content: string;
    approved?: boolean;
    pinned?: boolean;
  }): Promise<AiMemoryItem> {
    const item = await nexusRpc<AiMemoryItem>('ai_memory_upsert', params);
    await this.refreshMemories();
    return item;
  }

  async deleteMemory(id: string): Promise<void> {
    await nexusRpc('ai_memory_delete', { id });
    await this.refreshMemories();
  }

  async clearMemories(): Promise<void> {
    await nexusRpc('ai_memory_clear', {});
    await this.refreshMemories();
  }

  async refreshTelemetry(): Promise<AiTelemetrySummary | null> {
    const telemetry = await nexusRpc<AiTelemetrySummary>('ai_telemetry_summary').catch(
      () => null
    );
    this.patch({ telemetry });
    return telemetry;
  }

  async refreshStatus(endpointOverride?: string): Promise<OllamaConnectionStatus | null> {
    this.patch({ loadingStatus: true, lastError: null });
    try {
      const st = await nexusRpc<OllamaConnectionStatus>('ai_status', {
        endpoint_url: endpointOverride,
      });
      const nextCfg = {
        ...this.state.config,
        selected_model: st.selected_model || this.state.config.selected_model,
      };
      this.patch({
        loadingStatus: false,
        status: st,
        config: nextCfg,
      });
      return st;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.patch({ loadingStatus: false, lastError: msg });
      return null;
    }
  }

  async updateConfig(nextPartial: Partial<AiRuntimeConfig>): Promise<AiRuntimeConfig> {
    const merged: AiRuntimeConfig = {
      ...this.state.config,
      ...nextPartial,
    };
    const saved = await nexusRpc<AiRuntimeConfig>(
      'ai_save_config',
      merged as unknown as Record<string, unknown>
    );
    const endpointChanged = saved.endpoint_url !== this.state.config.endpoint_url;
    this.patch({ config: saved, lastError: null });
    if (endpointChanged) {
      await this.refreshStatus(saved.endpoint_url);
    }
    return saved;
  }

  async selectModel(modelName: string): Promise<void> {
    if (!modelName || modelName === 'auto') {
      await this.updateConfig({ routing_mode: 'auto' });
      return;
    }
    await this.updateConfig({
      routing_mode: 'manual',
      selected_model: modelName,
    });
  }

  async loadSelectedModel(): Promise<void> {
    const model = this.state.config.selected_model || this.state.status?.selected_model || '';
    if (!model) {
      throw new Error('Select a locally installed Qwen 3.5 model first.');
    }
    this.patch({ modelLoading: true, lastError: null });
    try {
      await nexusRpc('ai_load_model', {
        model,
        keep_alive: this.state.config.keep_alive,
      });
      await this.refreshStatus();
    } finally {
      this.patch({ modelLoading: false });
    }
  }

  async unloadSelectedModel(): Promise<void> {
    const model = this.state.config.selected_model || this.state.status?.selected_model || '';
    if (!model) return;
    this.patch({ modelLoading: true, lastError: null });
    try {
      await nexusRpc('ai_unload_model', { model });
      await this.refreshStatus();
    } finally {
      this.patch({ modelLoading: false });
    }
  }

  async refreshConversations(): Promise<AiConversationSummary[]> {
    const convs = await nexusRpc<AiConversationSummary[]>('ai_list_conversations');
    this.patch({ conversations: convs });
    return convs;
  }

  async selectConversation(id: string | null): Promise<void> {
    if (!id) {
      this.patch({
        activeConversationId: null,
        activeConversation: null,
        lastError: null,
      });
      return;
    }
    // If switching back to the conversation currently generating in memory, keep live buffer
    if (
      this.state.generating &&
      this.state.generatingConversationId === id &&
      this.state.activeConversation?.id === id
    ) {
      this.patch({ activeConversationId: id });
      return;
    }
    const detail = await nexusRpc<AiConversationDetail>('ai_get_conversation', { id });
    this.patch({
      activeConversationId: id,
      activeConversation: detail,
      lastError: null,
    });
  }

  async startNewConversation(): Promise<void> {
    this.patch({
      activeConversationId: null,
      activeConversation: null,
      composerText: '',
      pendingAttachments: [],
      lastError: null,
    });
  }

  async renameConversation(id: string, title: string, pinned?: boolean): Promise<void> {
    await nexusRpc('ai_rename_conversation', { id, title, pinned });
    const convs = await this.refreshConversations();
    if (this.state.activeConversation?.id === id) {
      const updatedSummary = convs.find((c) => c.id === id);
      if (updatedSummary) {
        this.patch({
          activeConversation: {
            ...this.state.activeConversation,
            title: updatedSummary.title,
            pinned: updatedSummary.pinned,
          },
        });
      }
    }
  }

  async deleteConversation(id: string): Promise<void> {
    if (this.state.generating && this.state.generatingConversationId === id) {
      await this.stopGeneration();
    }
    await nexusRpc('ai_delete_conversation', { id });
    const convs = await this.refreshConversations();
    if (this.state.activeConversationId === id) {
      if (convs.length > 0) {
        await this.selectConversation(convs[0].id);
      } else {
        this.patch({ activeConversationId: null, activeConversation: null });
      }
    }
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    const detail = await nexusRpc<AiConversationDetail>('ai_delete_message', {
      conversation_id: conversationId,
      message_id: messageId,
    });
    if (this.state.activeConversationId === conversationId) {
      this.patch({ activeConversation: detail });
    }
    await this.refreshConversations();
  }

  async addFiles(files: FileList | File[]): Promise<{ added: AiAttachment[]; errors: string[] }> {
    const arr = Array.from(files);
    if (arr.length === 0) return { added: [], errors: [] };

    const selectedModel = this.getSelectedModelInfo();
    const supportsVision = this.supportsVisionActive();

    const added: AiAttachment[] = [];
    const errors: string[] = [];

    this.patch({ uploadingAttachment: true });
    try {
      for (const file of arr) {
        const isImage = isPicture(file);

        if (isImage && !supportsVision) {
          errors.push(
            this.state.config.routing_mode === 'manual' && selectedModel
              ? `Image "${file.name}" blocked: pinned model "${selectedModel.name}" does not support vision inputs (switch to Auto OmniBrain or a vision Qwen 3.5 model).`
              : `Image "${file.name}" blocked: install a vision-capable Qwen 3.5 model or enable a vision provider first.`
          );
          continue;
        }

        try {
          const shown = isImage ? await openable(file) : file; // no model knows the HEIC of an iPhone
          const staged = await stageWorkspaceFile(shown);
          const att = await nexusRpc<AiAttachment>('ai_prepare_attachment', {
            staged_path: staged.staged_path,
            filename: shown.name,
          });
          added.push(att);
        } catch (err: unknown) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (added.length > 0) {
        this.patch({
          pendingAttachments: [...this.state.pendingAttachments, ...added],
        });
      }
    } finally {
      this.patch({ uploadingAttachment: false });
    }

    return { added, errors };
  }

  removePendingAttachment(id: string): void {
    this.patch({
      pendingAttachments: this.state.pendingAttachments.filter((a) => a.id !== id),
    });
  }

  clearPendingAttachments(): void {
    this.patch({ pendingAttachments: [] });
  }

  async saveCodeBlockToFile(
    code: string,
    language?: string,
    filename?: string
  ): Promise<{ output_path: string; filename: string }> {
    const res = await nexusRpc<{ output_path: string; filename: string }>(
      'ai_save_code_snippet',
      {
        code,
        language: language || 'txt',
        filename: filename || null,
      }
    );
    triggerBrowserDownload(res.output_path, res.filename);
    return res;
  }

  // =========================================================================
  // REAL-TIME NDJSON STREAMING CHAT
  // =========================================================================

  async sendMessage(): Promise<void> {
    const content = this.state.composerText.trim();
    const attachments = [...this.state.pendingAttachments];
    if (!content && attachments.length === 0) return;
    if (this.state.generating) return;

    this.patch({
      composerText: '',
      pendingAttachments: [],
      lastError: null,
    });

    try {
      await this.runStreamAction({
        action: 'send',
        content,
        attachments,
        conversationId: this.state.activeConversationId,
      });
    } catch (err: unknown) {
      // Restore draft if pre-flight validation rejected the send
      this.patch({
        composerText: content,
        pendingAttachments: attachments,
        lastError: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  async regenerateMessage(targetMessageId?: string): Promise<void> {
    if (this.state.generating || !this.state.activeConversationId) return;
    await this.runStreamAction({
      action: 'regenerate',
      content: '',
      attachments: [],
      conversationId: this.state.activeConversationId,
      targetMessageId,
    });
  }

  async continueMessage(targetMessageId?: string): Promise<void> {
    if (this.state.generating || !this.state.activeConversationId) return;
    await this.runStreamAction({
      action: 'continue',
      content: '',
      attachments: [],
      conversationId: this.state.activeConversationId,
      targetMessageId,
    });
  }

  async editAndResubmitMessage(targetMessageId: string, newContent: string): Promise<void> {
    if (this.state.generating || !this.state.activeConversationId) return;
    await this.runStreamAction({
      action: 'edit',
      content: newContent,
      attachments: [],
      conversationId: this.state.activeConversationId,
      targetMessageId,
    });
  }

  async stopGeneration(): Promise<void> {
    const sid = this.state.activeStreamId;
    if (this.chatAbortController) {
      this.chatAbortController.abort();
      this.chatAbortController = null;
    }
    if (sid) {
      await nexusRpc('ai_cancel_stream', { stream_id: sid }).catch(() => {});
    }
    const genConvId = this.state.generatingConversationId;
    const genMsgId = this.state.generatingMessageId;
    if (
      genConvId &&
      genMsgId &&
      this.state.activeConversation &&
      this.state.activeConversation.id === genConvId
    ) {
      const updatedMsgs: AiChatMessage[] = this.state.activeConversation.messages.map((m) =>
        m.id === genMsgId && m.status === 'generating'
          ? { ...m, status: 'cancelled' }
          : m
      );
      this.patch({
        generating: false,
        activeStreamId: null,
        generatingConversationId: null,
        generatingMessageId: null,
        activeConversation: {
          ...this.state.activeConversation,
          messages: updatedMsgs,
        },
      });
    } else {
      this.patch({
        generating: false,
        activeStreamId: null,
        generatingConversationId: null,
        generatingMessageId: null,
      });
    }
  }

  private async runStreamAction(params: {
    action: 'send' | 'regenerate' | 'continue' | 'edit';
    content: string;
    attachments: AiAttachment[];
    conversationId: string | null;
    targetMessageId?: string;
  }): Promise<void> {
    const isAuto = this.state.config.routing_mode !== 'manual';
    const concreteModel =
      this.state.config.selected_model || this.state.status?.selected_model || '';
    const hasSecondaryProvider = (this.state.config.fallback_providers || []).some(
      (p) => p.enabled
    );
    const canDeterministicOffline =
      params.attachments.length === 0 && isDeterministicLocalQuery(params.content);

    if (!concreteModel && !hasSecondaryProvider && !canDeterministicOffline) {
      const msg =
        'No local Qwen 3.5 model is available. Ensure Ollama is running with a Qwen 3.5 model, or enter a deterministic local tool query.';
      this.patch({ lastError: msg });
      throw new NexusRpcError('NO_MODEL', msg);
    }

    const streamId = `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const payload = {
      stream_id: streamId,
      conversation_id: params.conversationId,
      action: params.action,
      content: params.content,
      attachments: params.attachments,
      target_message_id: params.targetMessageId || null,
      model: isAuto ? 'auto' : concreteModel,
      routing_mode: isAuto ? 'auto' : 'manual',
      detail_level: this.state.config.detail_level || 'standard',
      temperature: this.state.config.temperature,
      num_ctx: this.state.config.num_ctx,
      keep_alive: this.state.config.keep_alive,
      thinking_enabled: this.state.config.thinking_enabled,
      system_prompt: this.state.config.system_prompt || null,
    };

    // Fallback for native Tauri IPC if HTTP host stream endpoint is absent
    if (isTauriDesktop()) {
      this.patch({
        generating: true,
        activeStreamId: streamId,
        liveExecution: null,
        lastError: null,
      });
      try {
        const detail = await nexusRpc<AiConversationDetail>(
          'ai_chat_sync',
          payload as unknown as Record<string, unknown>
        );
        await this.refreshConversations();
        void this.refreshTelemetry();
        this.patch({
          generating: false,
          activeStreamId: null,
          liveExecution: null,
          activeConversationId: detail.id,
          activeConversation: detail,
        });
      } catch (err: unknown) {
        this.patch({
          generating: false,
          activeStreamId: null,
          liveExecution: null,
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    const abortController = new AbortController();
    this.chatAbortController = abortController;

    this.patch({
      generating: true,
      activeStreamId: streamId,
      generatingConversationId: params.conversationId,
      generatingMessageId: null,
      liveExecution: {
        executionMode: isAuto ? 'AUTO' : 'MANUAL',
        providerUsed: 'local_ollama',
        modelUsed: isAuto ? 'OmniBrain Routing…' : concreteModel,
        escalatedFrom: null,
        tools: [],
        verification: null,
      },
      lastError: null,
    });

    let boundConvId = params.conversationId;
    let boundAssistantId: string | null = null;

    try {
      const resp = await fetch('./api/ai/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abortController.signal,
      });

      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => null);
        const msg =
          errPayload?.error?.message ||
          `AI request failed (HTTP ${resp.status}).`;
        throw new NexusRpcError(errPayload?.error?.code || 'AI_ERROR', msg);
      }

      if (!resp.body) {
        throw new Error('Streaming response body unavailable.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let lineBuf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        lineBuf += decoder.decode(value, { stream: true });

        let nlIdx = lineBuf.indexOf('\n');
        while (nlIdx !== -1) {
          const rawLine = lineBuf.slice(0, nlIdx).trim();
          lineBuf = lineBuf.slice(nlIdx + 1);
          nlIdx = lineBuf.indexOf('\n');

          if (!rawLine) continue;
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(rawLine) as Record<string, unknown>;
          } catch {
            continue;
          }

          const evType = String(ev.type || '');

          if (evType === 'meta') {
            boundConvId = String(ev.conversation_id || '');
            boundAssistantId = String(ev.assistant_message_id || '');
            // Load the persisted conversation snapshot immediately so user + assistant rows appear cleanly
            const [detail, convs] = await Promise.all([
              nexusRpc<AiConversationDetail>('ai_get_conversation', {
                id: boundConvId,
              }),
              nexusRpc<AiConversationSummary[]>('ai_list_conversations'),
            ]);
            const viewingSame =
              !this.state.activeConversationId ||
              this.state.activeConversationId === params.conversationId ||
              this.state.activeConversationId === boundConvId;

            this.patch({
              conversations: convs,
              generatingConversationId: boundConvId,
              generatingMessageId: boundAssistantId,
              liveExecution: {
                executionMode: String(
                  ev.execution_mode || this.state.liveExecution?.executionMode || 'AUTO'
                ),
                providerUsed: String(
                  ev.provider_id || this.state.liveExecution?.providerUsed || 'local_ollama'
                ),
                modelUsed: String(
                  ev.model || this.state.liveExecution?.modelUsed || ''
                ),
                escalatedFrom: null,
                tools: this.state.liveExecution?.tools || [],
                verification: null,
              },
              ...(viewingSame
                ? {
                    activeConversationId: boundConvId,
                    activeConversation: detail,
                  }
                : {}),
            });
          } else if (evType === 'route') {
            const curExec = this.state.liveExecution || {
              executionMode: 'AUTO',
              providerUsed: 'local_ollama',
              modelUsed: '',
              escalatedFrom: null,
              tools: [],
              verification: null,
            };
            this.patch({
              liveExecution: {
                ...curExec,
                executionMode: String(ev.execution_mode || curExec.executionMode),
                providerUsed: String(ev.provider || curExec.providerUsed),
                modelUsed: String(ev.model || curExec.modelUsed),
                escalatedFrom: ev.escalated_from ? String(ev.escalated_from) : curExec.escalatedFrom,
              },
            });
          } else if (evType === 'tool') {
            const curExec = this.state.liveExecution || {
              executionMode: 'TOOL',
              providerUsed: 'local_ollama',
              modelUsed: '',
              escalatedFrom: null,
              tools: [],
              verification: null,
            };
            const nextTrace: OmniToolTrace = {
              tool: String(ev.tool || 'tool'),
              title: String(ev.title || ev.tool || 'Tool'),
              summary: String(ev.summary || ''),
              duration_ms: Number(ev.duration_ms || 0),
              verified: Boolean(ev.verified ?? true),
            };
            this.patch({
              liveExecution: {
                ...curExec,
                tools: [...curExec.tools, nextTrace],
              },
            });
          } else if (evType === 'verification') {
            const curExec = this.state.liveExecution;
            if (curExec) {
              this.patch({
                liveExecution: {
                  ...curExec,
                  verification: {
                    status: String(ev.status || 'model_only'),
                    checks_run: Number(ev.checks_run || 0),
                    checks_passed: Number(ev.checks_passed || 0),
                    confirmed_errors: [],
                    suggestions: [],
                    evidence: [],
                  },
                },
              });
            }
          } else if (evType === 'thinking' && boundAssistantId) {
            const delta = String(ev.delta || '');
            this.appendDeltaToActiveMessage(boundConvId, boundAssistantId, delta, 'thinking');
          } else if (evType === 'token' && boundAssistantId) {
            const delta = String(ev.delta || '');
            this.appendDeltaToActiveMessage(boundConvId, boundAssistantId, delta, 'content');
          } else if (evType === 'done') {
            const stats = (ev.stats || null) as AiGenerationStats | null;
            void this.refreshTelemetry();
            if (boundConvId) {
              const [detail, convs] = await Promise.all([
                nexusRpc<AiConversationDetail>('ai_get_conversation', {
                  id: boundConvId,
                }).catch(() => null),
                nexusRpc<AiConversationSummary[]>('ai_list_conversations').catch(
                  () => this.state.conversations
                ),
              ]);
              const isActive = this.state.activeConversationId === boundConvId;
              this.patch({
                generating: false,
                activeStreamId: null,
                generatingConversationId: null,
                generatingMessageId: null,
                liveExecution: null,
                conversations: convs,
                ...(isActive && detail
                  ? { activeConversation: detail }
                  : stats && isActive && this.state.activeConversation && boundAssistantId
                    ? {
                        activeConversation: {
                          ...this.state.activeConversation,
                          messages: this.state.activeConversation.messages.map((m) =>
                            m.id === boundAssistantId
                              ? { ...m, status: 'completed', stats }
                              : m
                          ),
                        },
                      }
                    : {}),
              });
            }
          } else if (evType === 'error') {
            const errMsg = String(ev.message || 'Generation error.');
            if (boundConvId) {
              const detail = await nexusRpc<AiConversationDetail>(
                'ai_get_conversation',
                { id: boundConvId }
              ).catch(() => null);
              const convs = await nexusRpc<AiConversationSummary[]>(
                'ai_list_conversations'
              ).catch(() => this.state.conversations);
              this.patch({
                generating: false,
                activeStreamId: null,
                generatingConversationId: null,
                generatingMessageId: null,
                lastError: errMsg,
                conversations: convs,
                ...(detail && this.state.activeConversationId === boundConvId
                  ? { activeConversation: detail }
                  : {}),
              });
            } else {
              this.patch({
                generating: false,
                activeStreamId: null,
                generatingConversationId: null,
                generatingMessageId: null,
                lastError: errMsg,
              });
            }
          }
        }
      }
    } catch (err: unknown) {
      const isAbort =
        err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        if (boundConvId) {
          const detail = await nexusRpc<AiConversationDetail>(
            'ai_get_conversation',
            { id: boundConvId }
          ).catch(() => null);
          if (detail && this.state.activeConversationId === boundConvId) {
            this.patch({ activeConversation: detail });
          }
        }
        return;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      this.patch({
        generating: false,
        activeStreamId: null,
        generatingConversationId: null,
        generatingMessageId: null,
        lastError: errMsg,
      });
      throw err;
    } finally {
      if (this.chatAbortController === abortController) {
        this.chatAbortController = null;
      }
      if (this.state.generating && this.state.activeStreamId === streamId) {
        this.patch({
          generating: false,
          activeStreamId: null,
          generatingConversationId: null,
          generatingMessageId: null,
        });
      }
    }
  }

  private appendDeltaToActiveMessage(
    convId: string | null,
    msgId: string,
    delta: string,
    field: 'content' | 'thinking'
  ): void {
    if (!delta || !convId) return;
    const cur = this.state.activeConversation;
    if (!cur || cur.id !== convId) return;

    const nextMessages = cur.messages.map((m) => {
      if (m.id !== msgId) return m;
      return field === 'thinking'
        ? { ...m, thinking: m.thinking + delta, status: 'generating' as const }
        : { ...m, content: m.content + delta, status: 'generating' as const };
    });

    this.patch(
      {
        activeConversation: {
          ...cur,
          messages: nextMessages,
        },
      },
      false // Coalesce rapid token updates on animation frame to prevent layout thrashing
    );
  }

  // =========================================================================
  // EXPLICIT USER-CONFIRMED MODEL PULL (`POST ./api/ai/pull/stream`)
  // =========================================================================

  async startExplicitModelPull(
    modelName: string,
    onCompleted?: (pulledModel: string) => void
  ): Promise<void> {
    if (this.state.pullState?.active) return;

    const streamId = `pull_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const abortController = new AbortController();
    this.pullAbortController = abortController;

    this.patch({
      pullState: {
        active: true,
        streamId,
        model: modelName.trim(),
        status: 'Connecting to Ollama registry…',
        completedBytes: 0,
        totalBytes: 0,
        percent: null,
        error: null,
      },
      lastError: null,
    });

    try {
      const resp = await fetch('./api/ai/pull/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream_id: streamId,
          model: modelName.trim(),
          confirmed: true,
        }),
        signal: abortController.signal,
      });

      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => null);
        const msg =
          errPayload?.error?.message || `Model pull failed (HTTP ${resp.status}).`;
        this.patch({
          pullState: {
            active: false,
            streamId,
            model: modelName.trim(),
            status: 'Failed',
            completedBytes: 0,
            totalBytes: 0,
            percent: null,
            error: msg,
          },
        });
        throw new Error(msg);
      }

      if (!resp.body) throw new Error('Pull stream unavailable.');
      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx = buf.indexOf('\n');
        while (idx !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          idx = buf.indexOf('\n');
          if (!line) continue;

          try {
            const ev = JSON.parse(line) as Record<string, unknown>;
            if (ev.type === 'progress') {
              this.patch(
                {
                  pullState: {
                    active: true,
                    streamId,
                    model: modelName.trim(),
                    status: String(ev.status || 'Downloading…'),
                    completedBytes: Number(ev.completed || 0),
                    totalBytes: Number(ev.total || 0),
                    percent:
                      typeof ev.percent === 'number' ? ev.percent : null,
                    error: null,
                  },
                },
                false
              );
            } else if (ev.type === 'error') {
              const errMsg = String(ev.message || 'Pull failed.');
              this.patch({
                pullState: {
                  active: false,
                  streamId,
                  model: modelName.trim(),
                  status: 'Failed',
                  completedBytes: 0,
                  totalBytes: 0,
                  percent: null,
                  error: errMsg,
                },
              });
              throw new Error(errMsg);
            } else if (ev.type === 'done') {
              const pulled = String(ev.model || modelName.trim());
              this.patch({ pullState: null });
              await this.refreshStatus();
              await this.selectModel(pulled);
              onCompleted?.(pulled);
              return;
            }
          } catch (innerErr) {
            if (innerErr instanceof Error && this.state.pullState?.error) {
              throw innerErr;
            }
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.patch({ pullState: null });
        return;
      }
      throw err;
    } finally {
      if (this.pullAbortController === abortController) {
        this.pullAbortController = null;
      }
    }
  }

  async cancelModelPull(): Promise<void> {
    const sid = this.state.pullState?.streamId;
    if (this.pullAbortController) {
      this.pullAbortController.abort();
      this.pullAbortController = null;
    }
    if (sid) {
      await nexusRpc('ai_cancel_stream', { stream_id: sid }).catch(() => {});
    }
    this.patch({ pullState: null });
  }
}

export const nexusAiStore = new NexusAiStore();

/** One thing of it. Who only wants to know whether it writes is not drawn again at every word. */
export function useNexusAiPart<T extends string | number | boolean | null>(pick: (s: AiWorkspaceState) => T): T {
  const read = (): T => pick(nexusAiStore.getSnapshot());
  return useSyncExternalStore(nexusAiStore.subscribe, read, read);
}
/** All but the text being written: a letter must not draw the whole conversation again. */
let without: AiWorkspaceState | null = null;
const withoutDraft = (): AiWorkspaceState => {
  const s = nexusAiStore.getSnapshot(), was = without;
  if (was && (was === s || (Object.keys(s) as (keyof AiWorkspaceState)[]).every((k) => k === 'composerText' || s[k] === was[k]))) return was;
  without = s;
  return s;
};
export function useNexusAiRest(): AiWorkspaceState {
  return useSyncExternalStore(nexusAiStore.subscribe, withoutDraft, withoutDraft);
}
