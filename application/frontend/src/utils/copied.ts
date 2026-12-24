/** The button that copied something says so itself, in every tool: its icon turns into a check for a moment. */
let last: { el: Element; at: number } | null = null;
const note = (e: Event): void => {
  const el = (e.target as Element | null)?.closest?.('button, [role="button"]');
  if (el) last = { el, at: performance.now() };
};
export function watchCopies(): () => void {
  document.addEventListener('click', note, true);
  return () => document.removeEventListener('click', note, true);
}
const heard = new Set<() => void>();
/** Something was copied by NEXUS itself. */
export function onCopied(f: () => void): () => void {
  heard.add(f);
  return () => void heard.delete(f);
}
export function saidCopied(): void {
  heard.forEach((f) => f());
  if (!last || performance.now() - last.at > 4000) return;
  const { el } = last;
  last = null;
  el.removeAttribute('data-copied');
  requestAnimationFrame(() => el.setAttribute('data-copied', ''));
  window.setTimeout(() => el.removeAttribute('data-copied'), 1500);
}
