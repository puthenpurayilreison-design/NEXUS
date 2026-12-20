/// <reference lib="webworker" />
/** Runs the background-removal model away from the window, so NEXUS stays smooth while it works. */
import { removeBackground } from '@imgly/background-removal';

self.onmessage = async (e: MessageEvent<{ id: number; image: Blob; publicPath: string }>) => {
  const { id, image, publicPath } = e.data;
  try {
    const blob = await removeBackground(image, {
      publicPath,
      model: 'medium',
      output: { format: 'image/png', quality: 1 },
      progress: (key: string, current: number, total: number) => self.postMessage({ id, progress: [key, current, total] }),
    });
    self.postMessage({ id, blob });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
