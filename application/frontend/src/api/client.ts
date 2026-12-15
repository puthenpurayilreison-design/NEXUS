import { invoke } from '@tauri-apps/api/core';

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

export async function nexusRpc<T = unknown>(
  cmd: string,
  args: Record<string, unknown> = {}
): Promise<T> {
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

  const body = JSON.stringify({ cmd, args });
  const endpoints = ['./api/rpc', '/api/rpc'];
  const retryDelaysMs = [0, 350, 900];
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
      : 'NEXUS local engine connection was interrupted. Ensure NEXUS is running and click Retry.';
  throw new NexusRpcError('CONNECTION_OFFLINE', fallbackMsg);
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
 * Fast raw-binary upload to local workspace Staging/ directory via POST ./api/upload
 * (avoids 33% Base64 memory inflation on large MP4/MOV/WebM videos, PDFs & photo batches),
 * with automatic fallback to converter_stage_base64_file on Tauri IPC.
 */
export async function stageWorkspaceFile(file: File): Promise<StagedWorkspaceFile> {
  if (!isTauriDesktop()) {
    try {
      const resp = await fetch(`./api/upload?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const payload = await resp.json().catch(() => null);
      if (resp.ok && payload?.ok && payload?.data?.staged_path) {
        return payload.data as StagedWorkspaceFile;
      }
    } catch {
      // Fall through to RPC base64 staging
    }
  }
  const dUrl = await fileToDataUrl(file);
  return nexusRpc<StagedWorkspaceFile>('converter_stage_base64_file', {
    filename: file.name,
    data_b64: dUrl,
  });
}

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  if (abs < 1) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(abs) / Math.log(k)), sizes.length - 1);
  return `${sign}${(abs / Math.pow(k, i)).toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatSpeed(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return '0 B/s';
  return `${formatBytes(bps, 1)}/s`;
}

export function formatEta(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return '—';
  if (secs <= 0) return 'Done';
  if (secs < 60) return `${Math.floor(secs)}s`;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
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
