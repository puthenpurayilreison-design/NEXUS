/**
 * What was chosen for Living Art, kept in this window's storage. How large it is belongs to its widget on Home
 * (modules/home). The motion switch of NEXUS counts on top of the one here (laEngine.ts).
 */
import { useSyncExternalStore } from 'react';
import type { LaSceneChoice, LaSceneId, LaSettings } from './laTypes';
import { LA_SCENE_IDS } from './laTypes';

const KEY = 'nexus.livingart.v1';
const CHANGE_EVENT = 'nexus-livingart-change';

export const DEFAULT_LA_SETTINGS: LaSettings = {
  enabled: true,
  scene: 'auto',
  intensity: 'balanced',
  quality: 'auto',
  autoEvolve: true,
  reducedMotion: false,
};

let current: LaSettings = load();

function load(): LaSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_LA_SETTINGS };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_LA_SETTINGS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // scene: 'auto' or a concrete scene id (legacy values migrate to auto)
    const scene: LaSceneChoice =
      parsed.scene === 'auto'
        ? 'auto'
        : typeof parsed.scene === 'string' && LA_SCENE_IDS.includes(parsed.scene as LaSceneId)
          ? (parsed.scene as LaSceneId)
          : DEFAULT_LA_SETTINGS.scene;
    return {
      enabled: parsed.enabled !== false,
      scene,
      intensity:
        parsed.intensity === 'low' || parsed.intensity === 'high'
          ? parsed.intensity
          : 'balanced',
      quality:
        parsed.quality === 'high' || parsed.quality === 'medium' || parsed.quality === 'low'
          ? parsed.quality
          : 'auto',
      autoEvolve: parsed.autoEvolve !== false,
      reducedMotion: parsed.reducedMotion === true,
    };
  } catch {
    return { ...DEFAULT_LA_SETTINGS };
  }
}

function persistSnapshot(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable — settings stay session-only, feature still works */
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function getLaSettings(): LaSettings {
  return current;
}

export function setLaSettings(patch: Partial<LaSettings>): void {
  current = { ...current, ...patch };
  persistSnapshot();
}

function subscribe(cb: () => void): () => void {
  const onChange = () => cb();
  // 'storage' fires only in OTHER tabs — the in-memory snapshot is stale there,
  // so re-read localStorage before notifying (cross-tab sync correctness).
  const onStorage = () => {
    current = load();
    cb();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** React binding — re-renders only on explicit user action, never per frame. */
export function useLaSettings(): [LaSettings, (patch: Partial<LaSettings>) => void] {
  const snapshot = useSyncExternalStore(subscribe, getLaSettings, getLaSettings);
  return [snapshot, setLaSettings];
}
