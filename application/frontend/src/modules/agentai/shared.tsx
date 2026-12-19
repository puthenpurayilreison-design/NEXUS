/** Agent AI: pieces shared by the Chat and Agent tabs. */
import { nexusAiStore } from '../../api/aiService';
import { AiMarkdown } from '../../components/AiMarkdown';
import { island } from '../../island';

export const say = (e: unknown) => (e instanceof Error ? e.message : 'Could not finish this action.');
export const notify = (msg: string, tone?: 'success' | 'error' | 'info') =>
  island.alert({ kind: tone === 'error' ? 'error' : 'agents', title: msg });
export const shortModel = (m: string) => m.split('/').pop() || m;

/** Answers with code blocks that can be saved, like in NEXUS AI. */
export const Md = ({ content }: { content: string }) => (
  <AiMarkdown
    content={content}
    onNotify={notify}
    onSaveSnippet={async (code, language) => {
      await nexusAiStore.saveCodeBlockToFile(code, language);
    }}
  />
);

/** A list kept in this window's storage, newest first; an old browser or a full storage keeps it for this visit only. */
export function loadList<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}
export function saveList<T>(key: string, list: T[]): T[] {
  let keep = list;
  // Too big for the storage: drop the oldest until it fits.
  while (keep.length) {
    try {
      localStorage.setItem(key, JSON.stringify(keep));
      return list;
    } catch {
      keep = keep.slice(0, -1);
    }
  }
  return list;
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const when = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** A chat model of your services, as the engine lists it. */
export interface ChatModel {
  id: string;
  model: string;
  provider: string;
  provider_name: string;
}
