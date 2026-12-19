/** The stage: shows what the agent built inside /stage.html, an isolated frame with no
 *  access to NEXUS and no network. Reports errors that happen when it runs, and for a video
 *  plays it, seeks it, and draws every frame for the MP4 (see public/stage.html). */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';

export interface Scene {
  width: number;
  height: number;
  fps: number;
  duration: number;
}
export interface StageHandle {
  play(): void;
  pause(): void;
  seek(t: number): void;
  /** Draws every frame and gives them over in groups; `more` asks for the next group. */
  render(onFrames: (start: number, total: number, frames: string[]) => Promise<void>): Promise<number>;
  cancel(): void;
}

interface Props {
  html: string;
  mode: 'page' | 'video';
  onError?: (text: string) => void;
  onLoaded?: () => void;
  onScene?: (s: Scene) => void;
  onTime?: (t: number) => void;
  testId?: string;
  title: string;
}

export const Stage = forwardRef<StageHandle, Props>(function Stage(
  { html, mode, onError, onLoaded, onScene, onTime, testId, title },
  ref,
) {
  const frame = useRef<HTMLIFrameElement>(null);
  // A new token for every page shown: an old frame cannot talk to the new one.
  const token = useMemo(() => `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, [html, mode]);
  const cb = useRef({ onError, onLoaded, onScene, onTime });
  cb.current = { onError, onLoaded, onScene, onTime };
  // While a group of frames travels to the engine, the next one is drawn: at most two
  // groups on the way, sent in order.
  const job = useRef<{
    onFrames: (start: number, total: number, frames: string[]) => Promise<void>;
    done: (n: number) => void;
    fail: (e: Error) => void;
    chain: Promise<void>;
    flying: number;
    waiting: boolean;
  } | null>(null);

  const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ ...m, token }, '*');

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const d = (e.data || {}) as Record<string, unknown>;
      if (d.token !== token) return;
      switch (d.kind) {
        case 'ready':
          post({ kind: 'load', html, mode });
          break;
        case 'loaded':
          cb.current.onLoaded?.();
          break;
        case 'error':
          cb.current.onError?.(String(d.text || 'Error'));
          if (job.current) {
            const j = job.current;
            job.current = null;
            post({ kind: 'cancel' });
            j.fail(new Error(`The video stopped: ${String(d.text || 'an error')}`));
          }
          break;
        case 'scene':
          cb.current.onScene?.(d as unknown as Scene);
          break;
        case 'time':
          cb.current.onTime?.(Number(d.t) || 0);
          break;
        case 'frames': {
          const j = job.current;
          if (!j) break;
          const start = Number(d.start);
          const total = Number(d.total);
          const frames = (d.frames as string[]) || [];
          j.flying++;
          j.chain = j.chain
            .then(() => (job.current === j ? j.onFrames(start, total, frames) : undefined))
            .then(() => {
              j.flying--;
              if (job.current === j && j.waiting) {
                j.waiting = false;
                post({ kind: 'more' });
              }
            });
          j.chain.catch((err: unknown) => {
            if (job.current !== j) return;
            job.current = null;
            post({ kind: 'cancel' });
            j.fail(err instanceof Error ? err : new Error(String(err)));
          });
          if (j.flying < 2) post({ kind: 'more' });
          else j.waiting = true;
          break;
        }
        case 'rendered': {
          const j = job.current;
          if (!j) break;
          // Done only when the last group has arrived too.
          j.chain.then(() => {
            if (job.current !== j) return;
            job.current = null;
            j.done(Number(d.total));
          }, () => {});
          break;
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, html, mode]);

  useImperativeHandle(
    ref,
    () => ({
      play: () => post({ kind: 'play' }),
      pause: () => post({ kind: 'pause' }),
      seek: (t: number) => post({ kind: 'seek', t }),
      render: (onFrames) =>
        new Promise<number>((done, fail) => {
          job.current = { onFrames, done, fail, chain: Promise.resolve(), flying: 0, waiting: false };
          post({ kind: 'render', quality: 0.92 });
        }),
      cancel: () => {
        const j = job.current;
        job.current = null;
        post({ kind: 'cancel' });
        j?.fail(new Error('Stopped.'));
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token],
  );

  return (
    <iframe
      key={token}
      ref={frame}
      className="aa-frame"
      data-testid={testId}
      title={title}
      sandbox="allow-scripts allow-forms"
      src={`/stage.html?token=${encodeURIComponent(token)}`}
    />
  );
});
