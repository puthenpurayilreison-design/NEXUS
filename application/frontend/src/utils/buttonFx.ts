/**
 * Button FX — per-button signature click animations (r27e).
 *
 * Liquid Glass choreography language: white-core orbs with double boxShadow,
 * shockwave rings, brand palette (blue #6f9bff / gold #ffd479), GPU-only
 * (transform + opacity), zero React state, zero re-render, self-cleaning.
 *
 * Honors the app-wide zero-motion flag (`data-user-motion-off` on <html>, the
 * same flag isMotionDisabled() reads) and `prefers-reduced-motion`.
 * The FX layer is pointer-events:none and removed ~1.5s after spawn, so it
 * can never intercept input or leak DOM.
 */

export type ButtonFxKind =
  | 'copy'
  | 'unlock'
  | 'inspect'
  | 'download'
  | 'extract'
  | 'image'
  | 'send';

interface ButtonFxSource {
  clientX: number;
  clientY: number;
  currentTarget: Element;
}

const THROTTLE_MS = 240;
const LAYER_LIFETIME_MS = 1500;

const lastFireAt = new WeakMap<Element, number>();

function motionAllowed(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.documentElement.getAttribute('data-user-motion-off') === 'true') return false;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return false;
  }
  return true;
}

function makeSpan(className: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  return el;
}

/** Scatter the given number of white-core orbs around the origin. */
function spawnOrbs(layer: HTMLDivElement, count: number, minDist: number, maxDist: number): void {
  for (let i = 0; i < count; i += 1) {
    const orb = makeSpan('bfx-orb');
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.7;
    const dist = minDist + Math.random() * (maxDist - minDist);
    const size = 5 + Math.random() * 6;
    orb.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    orb.style.setProperty('--dy', `${Math.sin(angle) * dist - 8}px`);
    orb.style.setProperty('--sz', `${size.toFixed(1)}px`);
    orb.style.setProperty('--rot', `${(Math.random() * 60 - 30).toFixed(0)}deg`);
    orb.style.setProperty('--d', `${520 + Math.random() * 300}ms`);
    orb.style.setProperty('--delay', `${Math.random() * 70}ms`);
    layer.appendChild(orb);
  }
}

function spawnRings(layer: HTMLDivElement): void {
  layer.appendChild(makeSpan('bfx-ring'));
  layer.appendChild(makeSpan('bfx-ring bfx-ring--late'));
}

/** Signature "Copy Address": twin address chips peel off + gold sheen sweeps the button. */
function fxCopy(layer: HTMLDivElement, host: HTMLElement): void {
  for (let i = 0; i < 3; i += 1) {
    const chip = makeSpan('bfx-chip');
    chip.style.setProperty('--dx', `${26 + i * 26 + Math.random() * 10}px`);
    chip.style.setProperty('--dy', `${-38 - i * 17 - Math.random() * 8}px`);
    chip.style.setProperty('--rot', `${-14 + i * 9}deg`);
    chip.style.setProperty('--d', `${560 + i * 90}ms`);
    chip.style.setProperty('--delay', `${i * 55}ms`);
    layer.appendChild(chip);
  }
  const rect = host.getBoundingClientRect();
  const sweep = makeSpan('bfx-sweep');
  sweep.style.left = `${rect.left}px`;
  sweep.style.top = `${rect.top}px`;
  sweep.style.width = `${rect.width}px`;
  sweep.style.height = `${rect.height}px`;
  sweep.style.setProperty('--bfx-rect-r', `${Math.min(18, rect.height / 2)}px`);
  layer.appendChild(sweep);
  spawnOrbs(layer, 10, 26, 74);
  spawnRings(layer);
}

/** Signature "Unlock Vault": gold lock pins fire upward + shackle arc snaps open + star pop. */
function fxUnlock(layer: HTMLDivElement): void {
  for (let i = 0; i < 7; i += 1) {
    const pin = makeSpan('bfx-pin');
    pin.style.setProperty('--dx', `${(i - 3) * 9}px`);
    pin.style.setProperty('--dy', `${-30 - (i % 3) * 12 - Math.random() * 6}px`);
    pin.style.setProperty('--d', `${440 + i * 26}ms`);
    pin.style.setProperty('--delay', `${i * 26}ms`);
    layer.appendChild(pin);
  }
  const arc = makeSpan('bfx-arc');
  arc.style.setProperty('--d', '620ms');
  layer.appendChild(arc);
  const star = makeSpan('bfx-star');
  star.textContent = '✦';
  star.style.setProperty('--d', '560ms');
  star.style.setProperty('--delay', '90ms');
  layer.appendChild(star);
  spawnOrbs(layer, 12, 30, 88);
  spawnRings(layer);
}

/** Signature "Inspect Media": radar lock — brackets snap in + scan beam sweeps the button. */
function fxInspect(layer: HTMLDivElement, host: HTMLElement): void {
  for (let i = 0; i < 4; i += 1) {
    const br = makeSpan('bfx-bracket');
    br.style.setProperty('--dx', `${i % 2 === 0 ? -34 : 34}px`);
    br.style.setProperty('--dy', `${i < 2 ? -26 : 26}px`);
    br.style.setProperty('--rot', `${i * 90 + 45}deg`);
    br.style.setProperty('--d', `${520 + i * 40}ms`);
    br.style.setProperty('--delay', `${i * 34}ms`);
    layer.appendChild(br);
  }
  const rect = host.getBoundingClientRect();
  const scan = makeSpan('bfx-scan');
  scan.style.left = `${rect.left}px`;
  scan.style.top = `${rect.top}px`;
  scan.style.width = `${rect.width}px`;
  scan.style.height = `${rect.height}px`;
  scan.style.setProperty('--bfx-rect-r', `${Math.min(18, rect.height / 2)}px`);
  scan.style.setProperty('--bfx-scan-w', `${rect.width + 40}px`);
  layer.appendChild(scan);
  spawnOrbs(layer, 10, 24, 70);
  spawnRings(layer);
}

/** Signature "Download": streaks drop with gravity below the click point. */
function fxDownload(layer: HTMLDivElement): void {
  for (let i = 0; i < 9; i += 1) {
    const drop = makeSpan('bfx-drop');
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.1;
    const dist = 34 + Math.random() * 44;
    drop.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    drop.style.setProperty('--dy', `${-Math.sin(angle) * dist + 26}px`);
    drop.style.setProperty('--d', `${460 + Math.random() * 240}ms`);
    drop.style.setProperty('--delay', `${Math.random() * 90}ms`);
    layer.appendChild(drop);
  }
  spawnOrbs(layer, 8, 20, 58);
  spawnRings(layer);
}

/** Signature "Extract Audio": music notes pop upward with a swing. */
function fxExtract(layer: HTMLDivElement): void {
  const glyphs = ['♪', '♫', '♪', '♩', '♫', '♪'];
  glyphs.forEach((g, i) => {
    const note = makeSpan('bfx-note');
    note.textContent = g;
    note.style.setProperty('--dx', `${(i - 2.5) * 20 + (Math.random() - 0.5) * 14}px`);
    note.style.setProperty('--dy', `${-36 - (i % 3) * 16 - Math.random() * 10}px`);
    note.style.setProperty('--rot', `${Math.random() * 44 - 22}deg`);
    note.style.setProperty('--d', `${540 + i * 60}ms`);
    note.style.setProperty('--delay', `${i * 46}ms`);
    layer.appendChild(note);
  });
  spawnOrbs(layer, 9, 24, 66);
  spawnRings(layer);
}

/** Signature "Download Cover Thumbnail": mini photo frames pop outward + sparkles. */
function fxImage(layer: HTMLDivElement): void {
  for (let i = 0; i < 4; i += 1) {
    const photo = makeSpan('bfx-photo');
    const angle = (Math.PI / 2) * i + Math.PI / 4;
    photo.style.setProperty('--dx', `${Math.cos(angle) * (44 + Math.random() * 18)}px`);
    photo.style.setProperty('--dy', `${Math.sin(angle) * (40 + Math.random() * 16) - 6}px`);
    photo.style.setProperty('--rot', `${Math.random() * 30 - 15}deg`);
    photo.style.setProperty('--d', `${560 + i * 60}ms`);
    photo.style.setProperty('--delay', `${i * 40}ms`);
    layer.appendChild(photo);
  }
  spawnOrbs(layer, 12, 22, 72);
  spawnRings(layer);
}

/** Signature "Send": paper plane launches up-right with speed lines trailing. */
function fxSend(layer: HTMLDivElement): void {
  const plane = makeSpan('bfx-plane');
  plane.style.setProperty('--d', '640ms');
  plane.innerHTML =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
  layer.appendChild(plane);
  for (let i = 0; i < 5; i += 1) {
    const trail = makeSpan('bfx-trail');
    trail.style.setProperty('--dx', `${-10 - i * 15}px`);
    trail.style.setProperty('--dy', `${8 + i * 11}px`);
    trail.style.setProperty('--rot', `${-38}deg`);
    trail.style.setProperty('--d', `${420 + i * 70}ms`);
    trail.style.setProperty('--delay', `${i * 50}ms`);
    layer.appendChild(trail);
  }
  spawnOrbs(layer, 9, 18, 60);
  spawnRings(layer);
}

const SIGNATURES: Record<ButtonFxKind, (layer: HTMLDivElement, host: HTMLElement) => void> = {
  copy: fxCopy,
  unlock: fxUnlock,
  inspect: fxInspect,
  download: fxDownload,
  extract: fxExtract,
  image: fxImage,
  send: fxSend,
};

/**
 * Fire the per-button signature FX. Call from any click handler:
 * `onClick={(e) => { fireButtonFx(e, 'copy'); doOriginalThing(); }}`.
 * The original handler keeps running untouched — FX is purely additive.
 */
export function fireButtonFx(event: ButtonFxSource, kind: ButtonFxKind): void {
  if (!motionAllowed()) return;
  const host = event.currentTarget;
  if (!(host instanceof HTMLElement)) return;

  const clock = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const last = lastFireAt.get(host) ?? 0;
  if (clock - last < THROTTLE_MS) return;
  lastFireAt.set(host, clock);

  const rect = host.getBoundingClientRect();
  let ox = rect.left + rect.width / 2;
  let oy = rect.top + rect.height / 2;
  if (event.clientX || event.clientY) {
    ox = Math.min(Math.max(event.clientX, rect.left + 4), rect.right - 4);
    oy = Math.min(Math.max(event.clientY, rect.top + 4), rect.bottom - 4);
  }

  const layer = document.createElement('div');
  layer.className = `bfx-layer bfx-layer--${kind}`;
  layer.setAttribute('aria-hidden', 'true');
  layer.style.setProperty('--bfx-x', `${ox}px`);
  layer.style.setProperty('--bfx-y', `${oy}px`);
  layer.style.setProperty('--bfx-rect-w', `${rect.width}px`);
  layer.style.setProperty('--bfx-rect-h', `${rect.height}px`);

  SIGNATURES[kind](layer, host);

  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), LAYER_LIFETIME_MS);
}
