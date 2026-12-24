/** nexusRpc(): how the page asks the engine, over /api/rpc. Also links to files and small formatters of sizes and times. */
import { endOf } from '../utils/finish';
import { saidCopied } from '../utils/copied';
import { placeOf } from '../utils/places';
import { invoke } from '@tauri-apps/api/core';
import { onPhone } from '../utils/phone';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export class NexusRpcError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'NexusRpcError';
    this.code = code;
  }
}

/**
 * NEX-6 cross-platform backend resolution.
 * - 'tauri':  native Windows desktop app (full capability set).
 * - 'rpc':    browser served by a running NEXUS engine (Axum host) — full
 *             backend capabilities over HTTP.
 * - 'static': Netlify/CDN static edition — NO engine attached. Capabilities
 *             are honestly limited; nexusRpc fails fast with
 *             BACKEND_UNAVAILABLE instead of retrying into a void.
 */
export type NexusBackendMode = 'tauri' | 'rpc' | 'static';

let resolvedBackendMode: NexusBackendMode | null = null;
let backendModePromise: Promise<NexusBackendMode> | null = null;

export function getBackendMode(): Promise<NexusBackendMode> {
  if (isTauriDesktop()) {
    resolvedBackendMode = 'tauri';
    return Promise.resolve('tauri');
  }
  if (backendModePromise) return backendModePromise;
  backendModePromise = (async () => {
    try {
      const resp = await fetch('./api/health', { method: 'GET' });
      const ct = resp.headers.get('content-type') || '';
      const text = await resp.clone().text().catch(() => '');
      if (
        resp.ok &&
        ct.includes('json') &&
        text.trimStart().startsWith('{')
      ) {
        resolvedBackendMode = 'rpc';
        return 'rpc' as NexusBackendMode;
      }
    } catch {
      // no engine reachable
    }
    resolvedBackendMode = 'static';
    return 'static' as NexusBackendMode;
  })();
  return backendModePromise;
}

/** True when running as the CDN static edition (no NEXUS engine attached). */
export function isStaticEdition(): boolean {
  return resolvedBackendMode === 'static';
}

/**
 * Questions. Asking twice changes nothing, so a lost answer is asked again.
 * Everything else is sent once: the answer can get lost after the work was
 * done, and a repeated "start this download" starts a second one.
 */
const QUESTIONS = new Set(
  `activity app_info global_search logs_recent dashboard_overview settings_get notifications_list
   downloads_overview media_inspect media_engine_status media_activity media_history
   converter_formats converter_list file_preview_text compressor_list pdf_images_history pdf_inspect pdf_studio_history
   live_playlists_list live_channels live_channel_resolve live_groups live_facets live_epg_now live_playlist_health_report
   qr_history qr_evaluate_safety vault_status vault_list_items vault_generate_password
   analyzer_snapshot analyzer_startup_apps analyzer_list_benchmarks analyzer_diagnostics
   cleaner_scan_progress cleaner_latest_report cleaner_calculate_selection cleaner_execute_progress cleaner_history
   ai_status ai_get_config ai_inspect_model ai_tools_list ai_memory_list ai_telemetry_summary ai_list_conversations ai_get_conversation
   tempmail_get_state tempmail_get_message tempnumber_get_state tempnumber_countries tempnumber_numbers tempnumber_messages
   tempnumber_search_messages`.split(/\s+/)
);

/**
 * What makes, sends or removes something. While one is on its way the same one, asked again, is the
 * same one: a double click deleted a message three times and read a playlist twice. Switches are not
 * here: on, off and on again are three different things.
 */
const ONCE = /_(enqueue|create|import|send|delete|remove|refresh|retry|duplicate|export|restore|execute|zip_bundle|merge|initialize|download|write|lock|unlock|make|record_start)(_[a-z0-9_]+)?$/;
const underWay = new Map<string, Promise<unknown>>();

export function nexusRpc<T = unknown>(
  cmd: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const go = async (): Promise<T> => {
    const answer = await ask<T>(cmd, args);
    endOf(cmd, answer, args);
    return answer;
  };
  if (!ONCE.test(cmd) || QUESTIONS.has(cmd)) return go();
  const key = `${cmd} ${JSON.stringify(args)}`;
  const now = underWay.get(key) as Promise<T> | undefined;
  if (now) return now;
  const mine = go().finally(() => underWay.delete(key));
  underWay.set(key, mine);
  return mine;
}

async function ask<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (isTauriDesktop()) {
    try {
      return await invoke<T>('nexus_rpc', { cmd, args });
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'message' in err) {
        const e = err as { code?: string; message: string };
        throw new NexusRpcError(e.code || 'TAURI_ERROR', e.message);
      }
      throw new NexusRpcError('TAURI_ERROR', String(err));
    }
  }

  // NEX-6: static edition short-circuit — one honest failure instead of
  // three futile retries against a CDN that has no NEXUS engine.
  const mode = await getBackendMode();
  if (mode === 'static') {
    throw new NexusRpcError(
      'BACKEND_UNAVAILABLE',
      'This capability requires the NEXUS engine. Open NEXUS Desktop for the full experience, or connect this web edition to a running NEXUS backend.'
    );
  }

  const body = JSON.stringify({ cmd, args });
  const endpoints = ['./api/rpc', '/api/rpc'];
  const retryDelaysMs = QUESTIONS.has(cmd) ? [0, 350, 900] : [0];
  let lastNetworkErr: unknown = null;

  for (let attempt = 0; attempt < retryDelaysMs.length; attempt++) {
    if (retryDelaysMs[attempt] > 0) {
      await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
    }
    const endpoint = endpoints[Math.min(attempt, endpoints.length - 1)];
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });

      if (
        (resp.status === 502 || resp.status === 503 || resp.status === 504) &&
        attempt + 1 < retryDelaysMs.length
      ) {
        lastNetworkErr = new Error(`Service temporarily unavailable (${resp.status})`);
        continue;
      }

      const payload = await resp.json().catch(() => null);
      // A phone that was removed in Settings: the page that asks to pair it again.
      if (resp.status === 401 && payload?.error === 'PHONE_NOT_PAIRED') window.location.reload();
      if (!resp.ok || !payload?.ok) {
        const code = payload?.error?.code || 'RPC_ERROR';
        const message = payload?.error?.message || `Request failed (${resp.status})`;
        throw new NexusRpcError(code, message);
      }
      return payload.data as T;
    } catch (err: unknown) {
      if (err instanceof NexusRpcError) {
        throw err;
      }
      lastNetworkErr = err;
    }
  }

  const fallbackMsg =
    lastNetworkErr instanceof Error && !/failed to fetch/i.test(lastNetworkErr.message)
      ? lastNetworkErr.message
      : 'NEXUS did not answer. If it was closed, open it again.';
  throw new NexusRpcError('CONNECTION_OFFLINE', fallbackMsg);
}

/**
 * NEX-6 ③ — WebKit/Safari-safe clipboard write.
 * navigator.clipboard requires a SECURE CONTEXT and, on iOS WebKit, can reject
 * even inside click handlers; document.execCommand('copy') is the legacy
 * fallback that still works on most engines. Returns true on success.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const ok = await toClipboard(text);
  if (ok) saidCopied();
  return ok;
}
async function toClipboard(text: string): Promise<boolean> {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function getFileUrl(path: string, inline = false): string {
  return `./api/file?path=${encodeURIComponent(path)}${inline ? '&inline=1' : ''}`;
}

export function triggerBrowserDownload(path: string, filename?: string): void {
  if (isTauriDesktop()) {
    nexusRpc('open_in_file_explorer', { path }).catch(() => {});
    return;
  }
  const link = document.createElement('a');
  link.href = getFileUrl(path, false);
  if (filename) link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * r29: verified Save — HEAD-checks the file endpoint BEFORE anchoring the
 * browser download so a missing/invalid backend file can never be stored as a
 * text placeholder (the old "Video.txt" bug). Returns false when the file is
 * unavailable so callers can surface a proper error notification instead.
 */
export async function saveOutputFile(path: string, filename?: string): Promise<boolean> {
  if (isTauriDesktop()) {
    try {
      await nexusRpc('open_in_file_explorer', { path });
      return true;
    } catch {
      return false;
    }
  }
  try {
    const head = await fetch(getFileUrl(path, true), { method: 'HEAD' });
    if (!head.ok) return false;
    const link = document.createElement('a');
    link.href = getFileUrl(path, false);
    if (filename) link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

/**
 * r29: "View in Folder" — asks the local NEXUS host to reveal the file in the
 * OS file manager (Explorer /select on Windows, Finder -R on macOS, xdg-open
 * on Linux). Works wherever the NEXUS backend runs, i.e. every desktop app.
 */
export async function revealOutputFile(path: string): Promise<boolean> {
  // On a phone the folder is on the computer: the file is saved on the phone instead.
  if (onPhone) return saveOutputFile(path, path.split(/[\\/]/).pop());
  try {
    const res = await nexusRpc<{ opened: boolean }>('open_in_file_explorer', { path });
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

/** Opens a finished file with the program the person uses for it. */
export async function openOutputFile(path: string): Promise<void> {
  // On a phone it opens in the phone's own player, in a new tab of Safari.
  if (onPhone) {
    window.open(getFileUrl(path, true), '_blank', 'noopener');
    return;
  }
  await nexusRpc('open_file', { path });
}

/**
 * Opens an external http(s) URL in the user's OS default browser (e.g., Firefox on Windows 11).
 * Inside the native Win32 WebView2 host, `NewWindowRequested` intercepts `window.open` and calls `ShellExecuteW("open")`.
 */
export function openExternalUrl(url: string): void {
  const clean = url.trim();
  if (!/^https?:\/\//i.test(clean)) return;
  window.open(clean, '_blank', 'noopener,noreferrer');
}

/**
 * Triggers a local client-side text/HTML/JSON blob download without round-tripping disk paths
 */
export function triggerTextBlobDownload(
  content: string,
  filename: string,
  mimeType = 'text/html;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Failed to read file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export interface StagedWorkspaceFile {
  staged_path: string;
  size_bytes: number;
  filename: string;
}

/**
 * Hands a chosen file to the engine. The page never learns where a file is on
 * the disk, so a copy travels through the local connection; `onProgress` tells
 * how much of it has arrived.
 */
export async function stageWorkspaceFile(
  file: File,
  onProgress?: (share: number) => void,
  signal?: AbortSignal
): Promise<StagedWorkspaceFile> {
  const place = placeOf(file);
  if (place) {
    const r = await nexusRpc<StagedWorkspaceFile>('given_copy', { path: place });
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    onProgress?.(1);
    return r;
  }
  if (isTauriDesktop()) {
    return nexusRpc<StagedWorkspaceFile>('converter_stage_base64_file', {
      filename: file.name,
      data_b64: await fileToDataUrl(file),
    });
  }
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    const stop = () => x.abort();
    const end = (f: () => void) => {
      signal?.removeEventListener('abort', stop);
      f();
    };
    x.open('POST', `./api/upload?filename=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.responseType = 'json';
    if (onProgress) {
      x.upload.onprogress = (e) => e.lengthComputable && e.total > 0 && onProgress(e.loaded / e.total);
    }
    x.onload = () =>
      end(() => {
        const r = x.response as { ok?: boolean; data?: StagedWorkspaceFile; error?: { message?: string } } | null;
        if (x.status < 300 && r?.ok && r.data?.staged_path) resolve(r.data);
        else reject(new Error(r?.error?.message || `${file.name} could not be read (${x.status}).`));
      });
    // A folder dropped as if it were a file ends here, too.
    x.onerror = () => end(() => reject(new Error(`${file.name} could not be read.`)));
    x.onabort = () => end(() => reject(new DOMException('Stopped', 'AbortError')));
    if (signal?.aborted) {
      reject(new DOMException('Stopped', 'AbortError'));
      return;
    }
    signal?.addEventListener('abort', stop);
    x.send(file);
  });
}

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  if (abs < 1) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = Math.min(Math.floor(Math.log(abs) / Math.log(k)), sizes.length - 1);
  // "1010.9 MB" is a long way to say 1.0 GB.
  if (abs / Math.pow(k, i) >= 1000 && i < sizes.length - 1) i += 1;
  return `${sign}${(abs / Math.pow(k, i)).toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return '0 B/s';
  return `${formatBytes(bps, 1)}/s`;
}

export function formatEta(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return '—';
  if (secs <= 0) return 'Done';
  // Rounded the way people say it: nobody needs the seconds of half an hour.
  if (secs < 60) return `${Math.ceil(secs)} s`;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  if (m < 5) return s ? `${m} min ${s} s` : `${m} min`;
  if (m < 60) return `${Math.round(secs / 60)} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

/** Length of a recording: 0:42, 12:05, 1:02:33. */
export function formatClock(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs) || secs < 0) return '';
  const t = Math.round(secs);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const s = Math.floor(seconds);
  const days = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}
