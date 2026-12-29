/**
 * The rhythm of the screen, and how much of it a drawing may take.
 *
 * A screen shows 60, 144 or 200 pictures a second. A drawing that goes on (Living Art, a 3D scene) is made at every one
 * of them, or at every second or third, always with the same step: an uneven mix is what the eye sees as a stutter.
 * Nobody has to choose: the drawing is timed, on the page and on the graphics card where the driver tells, and takes
 * about half of the time there is, so that the rest of NEXUS never waits for it. It is spaced out first, never under 60 a
 * second; only then does it lose sharpness.
 */

let refreshMs = 1000 / 60;
let last = 0;
const waits: number[] = [];
/** One of the shorter waits, not the very shortest: a single odd reading would count for a second. */
const shorter = (list: number[], share: number): number => [...list].sort((a, b) => a - b)[Math.floor(list.length * share)];

/** Every loop tells the time that requestAnimationFrame gave it. A screen that turns out faster is noticed at once. */
export function beat(now: number): void {
  const wait = now - last;
  if (wait <= 0) return; // another loop, in the same picture
  last = now;
  if (wait < 1.8 || wait > 50) return;
  waits.push(wait);
  if (waits.length > 40) waits.shift();
  if (waits.length < 12) return;
  const seen = shorter(waits, 0.15);
  if (seen < refreshMs * 0.94) know(seen);
}
/** What the screen really does. */
export function know(ms: number): void {
  refreshMs = ms;
  waits.length = 0;
}

/**
 * Counts for a moment how often the screen asks: at the start, and when the window has gone to another screen. A drawing
 * that is always late would pass for a slow screen, and nobody would make it lighter: under 60 a second is believed only
 * when nothing was drawn meanwhile (`alone`).
 */
let asking = 0, quiet = false, askedAt = -1e9;
export function learn(alone = false): void {
  if (asking || typeof document === 'undefined' || document.hidden) return;
  quiet = alone;
  askedAt = performance.now();
  const list: number[] = [];
  let from = 0, turns = 0;
  const step = (now: number): void => {
    const wait = from ? now - from : 0;
    from = now;
    if (wait > 1.8 && wait < 50) list.push(wait);
    if (list.length < 24 && (turns += 1) < 60) {
      asking = requestAnimationFrame(step);
      return;
    }
    asking = 0;
    quiet = false;
    if (list.length >= 12) know(alone ? shorter(list, 0.3) : Math.min(1000 / 60, shorter(list, 0.3)));
  };
  asking = requestAnimationFrame(step);
}
/** A drawing is late whatever it does: perhaps the screen itself has become slower. Not more than once a minute. */
const doubt = (): void => {
  if (typeof document !== 'undefined' && performance.now() - askedAt > 60_000) learn(true);
};
let place = '';
export function watchScreen(): () => void {
  const where = (): string => `${screen.width}x${screen.height} ${(screen as { availLeft?: number }).availLeft ?? 0} ${devicePixelRatio}`;
  const look = (): void => {
    const is = where();
    if (is === place) return;
    place = is;
    learn();
  };
  place = where();
  const start = window.setTimeout(() => learn(), 1500);
  // A window that is dragged to another screen says nothing by itself.
  const timer = window.setInterval(look, 2000);
  window.addEventListener('resize', look);
  return () => {
    window.clearTimeout(start);
    window.clearInterval(timer);
    window.removeEventListener('resize', look);
  };
}
export const hertz = (): number => 1000 / refreshMs;
/** Every how many pictures something has to be drawn for `fps` of them a second, or a few more. */
export const stepFor = (fps: number): number => Math.max(1, Math.floor(hertz() / fps + 0.06));

/**
 * For how many seconds a drawing has been under 16 pictures a second, after one more wait. One long wait is not that: the window
 * was minimised, or the computer slept, and the 3D was given up for good when one came back.
 */
export const slowness = (was: number, wait: number): number => (wait > 0.06 ? was + Math.min(wait, 0.3) : Math.max(0, was - wait * 2));

const SHARP = [1, 0.86, 0.74, 0.62, 0.5];
/** The share of the time between two pictures that a drawing may take, and the one it must be under to ask for more again. */
const MOST = 0.62, ROOM = 0.44;
const middle = (list: number[]): number => [...list].sort((a, b) => a - b)[list.length >> 1];

export class Pacer {
  /** drawn at every picture of the screen (1), at every second one (2)… */
  every = 1;
  /** 1 is every point of the screen */
  sharp = SHARP[0];
  /** the wait that is expected between two drawings, in ms */
  due = refreshMs;
  private level = 0;
  private skipped = 0;
  private at = 0;
  private gap = 0;
  private page: number[] = [];
  private card: number[] = [];
  private seen = 0;
  private late = 0;
  private good = 0;
  /** after a step back, how long all has to go well before the better way is tried again */
  private patience = 4;

  /** At every picture of the screen. True: it is the turn of this drawing. `enough`: so many a second will do. */
  turn(now: number, enough = Infinity): boolean {
    beat(now);
    if (quiet) return false;
    const step = Math.max(this.every, enough === Infinity ? 1 : stepFor(enough));
    this.due = step * refreshMs;
    if (this.at && (this.skipped += 1) < step && now - this.at < this.due - refreshMs / 2) return false;
    this.skipped = 0;
    this.gap = this.at ? now - this.at : this.due;
    this.at = now;
    return true;
  }

  /** It stood still for a while: the next wait says nothing. */
  rest(): void {
    this.at = 0;
    this.skipped = 0;
  }

  /** After a drawing: what it cost, in ms. True when the sharpness has changed. */
  drew(page: number, card: number | null): boolean {
    this.page.push(page);
    if (this.page.length > 15) this.page.shift();
    if (card !== null) {
      this.card.push(card);
      if (this.card.length > 9) this.card.shift();
    }
    // A long pause is the page doing something else, or the window coming back.
    if (this.gap < 500) {
      this.seen += 1;
      if (this.gap > this.due + refreshMs * 0.6) this.late += 1;
    }
    const known = this.card.length >= 5;
    if (this.seen < (known ? 20 : 45)) return false;
    const often = this.late / this.seen;
    this.seen = this.late = 0;
    return this.choose(often, known);
  }

  private choose(often: number, known: boolean): boolean {
    const far = stepFor(60), was = this.level;
    // The ways to draw, the best first: closer together, then farther apart, then softer.
    const ways: [every: number, level: number][] = [];
    for (let e = 1; e <= far; e += 1) ways.push([e, 0]);
    for (let l = 1; l < SHARP.length; l += 1) ways.push([far, l]);
    let now = ways.findIndex(([e, l]) => l === this.level && (e === this.every || (l > 0 && e >= far)));
    if (now < 0) now = Math.min(ways.length - 1, Math.max(0, this.every - 1)); // another screen
    const page = middle(this.page), card = known ? middle(this.card) : 0;
    const share = ([e, l]: [number, number]): number => Math.max(page, card * (SHARP[l] / SHARP[this.level]) ** 2) / (e * refreshMs);
    let next = now;
    if (known && share(ways[now]) > MOST) next = Math.max(now, this.first(ways, share, MOST));
    else if (often > 0.5) {
      next = now + 1;
      if (next >= ways.length) doubt();
    }
    this.good = next > now || often > 0.08 ? 0 : this.good + 1;
    if (next > now) this.patience = Math.min(64, this.patience * 2);
    else if (now > 0 && this.good >= this.patience) {
      // Better again only when it surely fits. Without the time of the card it can only be tried, one step.
      const up = known ? this.first(ways, share, ROOM) : share(ways[now - 1]) < ROOM ? now - 1 : now;
      if (up < now) {
        next = up;
        this.good = 0;
      }
    }
    [this.every, this.level] = ways[Math.min(ways.length - 1, next)];
    this.sharp = SHARP[this.level];
    if (next !== now) this.page = [];
    if (this.level !== was) this.card = [];
    return this.level !== was;
  }

  private first(ways: [number, number][], share: (w: [number, number]) => number, most: number): number {
    const i = ways.findIndex((w) => share(w) <= most);
    return i < 0 ? ways.length - 1 : i;
  }
}

/** How long the graphics card took for a drawing, in ms. Not every driver tells. */
export class CardClock {
  private readonly gl: WebGL2RenderingContext;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private asked: WebGLQuery[] = [];
  private free: WebGLQuery[] = [];
  private now: WebGLQuery | null = null;
  private n = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as typeof this.ext;
  }

  /** Around a drawing. All of the first ones are timed, then one in eight. */
  begin(): void {
    this.n += 1;
    if (!this.ext || this.asked.length > 2 || (this.n > 40 && this.n % 8)) return;
    this.now = this.free.pop() ?? this.gl.createQuery();
    if (this.now) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.now);
  }

  end(): void {
    if (!this.now || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.asked.push(this.now);
    this.now = null;
  }

  /** The time of a drawing of a moment ago, once. */
  read(): number | null {
    const q = this.asked[0];
    if (!q || !this.ext || !this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE)) return null;
    this.asked.shift();
    this.free.push(q);
    const wrong = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    const ms = (this.gl.getQueryParameter(q, this.gl.QUERY_RESULT) as number) / 1e6;
    return wrong || !(ms > 0) ? null : ms;
  }

  close(): void {
    for (const q of [...this.asked, ...this.free]) this.gl.deleteQuery(q);
    this.asked = [];
    this.free = [];
  }
}
