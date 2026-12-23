import { LANG } from '../utils/lang';
/**
 * The engine of the island: what is shown, for how long, and what waits.
 *
 * It knows nothing about the screen. There are two sorts of messages: a LIVE one
 * stays for as long as something goes on and is changed by sending it again with
 * the same id; an ALERT comes forward for a moment. Any text can be a kind: what is
 * not known takes the look of the nearest one ("download.video" -> "download").
 *
 * A thousand messages at once cost one redraw: they are sorted in a heap, the same
 * kind is put together, and when too many wait they become one line.
 */
export type Tone = 'info' | 'good' | 'warn' | 'bad';
/** 0 can wait for ever, 1 ordinary, 2 important, 3 comes before everything. */
export type Priority = 0 | 1 | 2 | 3;

export interface Action {
  label: string;
  danger?: boolean;
  run: () => void;
}

export interface Message {
  id: string;
  kind: string;
  title: string;
  text?: string;
  /** Short, on the right: "43%", "2.1 MB/s". */
  value?: string;
  tone: Tone;
  priority: Priority;
  /** 0 to 100; null when nothing can be measured; left out when there is nothing to measure. */
  progress?: number | null;
  /** Time it ends at, for a countdown, and how long it lasts in all. */
  until?: number;
  span?: number;
  image?: string | null;
  actions?: Action[];
  /** What a click on it does. */
  open?: () => void;
  live: boolean;
  /** How long an alert stays, in milliseconds. */
  ttl: number;
  /** How many messages this one stands for. */
  count: number;
}

export type Input = Partial<Omit<Message, 'count' | 'live'>> & { kind: string; title: string };

export interface View {
  main: Message | null;
  mode: 'off' | 'small' | 'alert';
  /** The second thing going on: a bubble of its own. */
  side: Message | null;
  lives: readonly Message[];
  waiting: number;
}

export interface Clock {
  now: () => number;
  later: (fn: () => void, ms: number) => unknown;
  stop: (handle: unknown) => void;
}

export interface KindRules {
  priority?: Priority;
  ttl?: number;
  tone?: Tone;
}

const real: Clock = { now: () => performance.now(), later: (fn, ms) => setTimeout(fn, ms), stop: (h) => clearTimeout(h as number) };

const MAX_WAITING = 2000;
const MANY = 12;
const SAME = 3;
const SHORTEST = 900;

interface Entry {
  m: Message;
  seq: number;
  gone: boolean;
}

/** Highest priority first; the older one first among equals. */
const before = (a: Entry, b: Entry) => a.m.priority > b.m.priority || (a.m.priority === b.m.priority && a.seq < b.seq);

class Heap {
  private a: Entry[] = [];
  push(e: Entry) {
    const a = this.a;
    let i = a.push(e) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!before(a[i], a[up])) break;
      [a[i], a[up]] = [a[up], a[i]];
      i = up;
    }
  }
  private pop1(): Entry | null {
    const a = this.a;
    if (!a.length) return null;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        let next = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && before(a[c], a[next])) next = c;
        if (next === i) break;
        [a[i], a[next]] = [a[next], a[i]];
        i = next;
      }
    }
    return top;
  }
  pop(): Entry | null {
    this.top();
    return this.pop1();
  }
  top(): Entry | null {
    while (this.a.length && this.a[0].gone) this.pop1();
    return this.a[0] ?? null;
  }
  /** Everything that still waits, unsorted. */
  rest(): Entry[] {
    return this.a.filter((e) => !e.gone);
  }
  clear() {
    this.a = [];
  }
}

export class Island {
  private live = new Map<string, Message>();
  private heap = new Heap();
  private byId = new Map<string, Entry>();
  private current: { m: Message; ends: number; since: number } | null = null;
  private lost = 0;
  private seq = 0;
  private timer: unknown = null;
  private held = false;
  private left = 0;
  private dirty = false;
  private readers = new Set<() => void>();
  private view: View = { main: null, mode: 'off', side: null, lives: [], waiting: 0 };

  constructor(private rules: (kind: string) => KindRules = () => ({}), private clock: Clock = real) {}

  /** An alert. With the id of one that waits or is shown, that one changes instead. */
  alert(x: Input): string {
    const m = this.make(x, false);
    const same = this.byId.get(m.id);
    if (this.current?.m.id === m.id) {
      this.current = { ...this.current, m, ends: Math.max(this.current.ends, this.clock.now() + 1600) };
      if (!this.held) this.arm();
    } else if (same) {
      if (same.m.priority === m.priority) same.m = m;
      else {
        this.drop(same);
        this.wait(m);
      }
    } else this.wait(m);
    this.next();
    this.publish();
    return m.id;
  }

  /** Something that goes on. Send it again with the same id to change it. */
  update(x: Input & { id: string }): void {
    this.live.set(x.id, this.make(x, true));
    this.publish();
  }

  /** It is over. With a message, that is said for a moment. */
  end(id: string, last?: Input): void {
    const had = this.live.delete(id);
    if (last) this.alert({ ...last, id: last.id ?? `${id}:end` });
    else if (had) this.publish();
  }

  has(id: string): boolean {
    return this.live.has(id);
  }

  /** Puts away the alert that is shown, or one that waits. */
  dismiss(id?: string): void {
    const e = id ? this.byId.get(id) : undefined;
    if (e) {
      e.gone = true;
      this.byId.delete(e.m.id);
    } else if (this.current && (!id || this.current.m.id === id)) this.finish();
    this.publish();
  }

  clear(): void {
    this.live.clear();
    this.heap.clear();
    this.byId.clear();
    this.lost = 0;
    if (this.timer !== null) this.clock.stop(this.timer);
    this.timer = null;
    this.current = null;
    this.publish();
  }

  /** The hand is on it: time stands still. */
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (!this.current) return;
    if (on) {
      this.left = Math.max(1200, this.current.ends - this.clock.now());
      if (this.timer !== null) this.clock.stop(this.timer);
      this.timer = null;
    } else {
      this.current.ends = this.clock.now() + this.left;
      this.arm();
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.readers.add(fn);
    return () => this.readers.delete(fn);
  };
  snapshot = (): View => this.view;

  private make(x: Input, live: boolean): Message {
    const r = this.rules(x.kind);
    const progress = x.progress === undefined || x.progress === null ? x.progress : Math.min(100, Math.max(0, Number.isFinite(x.progress) ? x.progress : 0));
    return { ...x, id: x.id ?? `m${(this.seq += 1)}`, tone: x.tone ?? r.tone ?? 'info', priority: x.priority ?? r.priority ?? 1, ttl: Math.max(SHORTEST, x.ttl ?? r.ttl ?? 3600), progress, live, count: 1 };
  }

  private wait(m: Message): void {
    if (this.byId.size >= MAX_WAITING && m.priority < 2) {
      this.lost += 1;
      return;
    }
    const e: Entry = { m, seq: (this.seq += 1), gone: false };
    this.byId.set(m.id, e);
    this.heap.push(e);
  }

  private take(): Message | null {
    const e = this.heap.pop();
    if (!e) {
      const n = this.lost;
      this.lost = 0;
      return n ? this.digest([], n) : null;
    }
    this.byId.delete(e.m.id);
    if (e.m.priority >= 2) return e.m;
    // Far too many wait: one line for all that is not important.
    if (this.byId.size + this.lost > MANY) {
      const others = this.heap.rest().filter((o) => o.m.priority < 2);
      for (const o of others) this.drop(o);
      const n = this.lost;
      this.lost = 0;
      return this.digest([e.m, ...others.sort((a, b) => a.seq - b.seq).map((o) => o.m)], n);
    }
    // Several of the same kind: the first one speaks for them.
    const alike = this.heap.rest().filter((o) => o.m.kind === e.m.kind && o.m.priority === e.m.priority && !o.m.open);
    if (alike.length + 1 < SAME) return e.m;
    for (const o of alike) this.drop(o);
    const count = 1 + alike.length;
    return { ...e.m, count, text: `and ${count - 1} more like this` };
  }

  private drop(o: Entry): void {
    o.gone = true;
    this.byId.delete(o.m.id);
  }

  private digest(all: Message[], unseen: number): Message {
    const count = all.length + unseen;
    const names = [...new Set(all.map((m) => m.title))].slice(0, 3);
    return { ...this.make({ kind: 'digest', title: `${count.toLocaleString(LANG)} new messages`, text: names.join(', ') }, false), count };
  }

  private next(): void {
    const c = this.current;
    if (c) {
      // Something urgent does not wait for the end of something ordinary.
      if (c.m.priority < 3 && this.heap.top()?.m.priority === 3) {
        const unread = this.clock.now() - c.since < 700;
        if (unread) this.wait(c.m);
        this.show();
      } else if (!this.held) this.arm();
      return;
    }
    this.show();
  }

  private show(): void {
    if (this.timer !== null) this.clock.stop(this.timer);
    this.timer = null;
    const m = this.take();
    const now = this.clock.now();
    this.current = m && { m, since: now, ends: now + m.ttl };
    if (this.held) this.left = m?.ttl ?? 0;
    else this.arm();
  }

  private arm(): void {
    const c = this.current;
    if (this.timer !== null) this.clock.stop(this.timer);
    this.timer = null;
    if (!c) return;
    // Others are waiting: each gets less time, but enough to be read.
    const full = this.byId.size ? Math.min(c.ends, c.since + Math.max(SHORTEST, c.m.ttl * (this.byId.size > 4 ? 0.35 : 0.6))) : c.ends;
    this.timer = this.clock.later(() => {
      this.timer = null;
      this.finish();
      this.publish();
    }, Math.max(0, full - this.clock.now()));
  }

  private finish(): void {
    this.current = null;
    this.show();
  }

  private publish(): void {
    if (this.dirty) return;
    this.dirty = true;
    queueMicrotask(() => {
      this.dirty = false;
      const lives = [...this.live.values()].sort((a, b) => b.priority - a.priority);
      const main = this.current?.m ?? lives[0] ?? null;
      this.view = { main, mode: this.current ? 'alert' : main ? 'small' : 'off', side: this.current ? null : lives[1] ?? null, lives, waiting: this.byId.size + this.lost };
      for (const r of this.readers) r();
    });
  }
}
