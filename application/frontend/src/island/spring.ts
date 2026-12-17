/**
 * Springs as iOS describes them: `response` is how long one swing takes, `damping`
 * 1 stops without going past, less goes past and comes back. A spring that is sent
 * somewhere else on its way keeps its speed, so nothing ever jumps.
 *
 * Worked out in fixed steps of 1/240 s whatever the screen does: the same movement
 * at 60, 90, 120 or 144 pictures a second.
 */
export class Spring {
  v: number;
  to: number;
  speed = 0;
  private k = 0;
  private c = 0;

  constructor(at: number, response = 0.4, damping = 0.8) {
    this.v = at;
    this.to = at;
    this.tune(response, damping);
  }
  tune(response: number, damping: number): this {
    const w = (2 * Math.PI) / response;
    this.k = w * w;
    this.c = 2 * damping * w;
    return this;
  }
  aim(to: number): this {
    this.to = to;
    return this;
  }
  jump(to: number): void {
    this.v = to;
    this.to = to;
    this.speed = 0;
  }
  step(dt: number): void {
    this.speed += ((this.to - this.v) * this.k - this.speed * this.c) * dt;
    this.v += this.speed * dt;
  }
  get still(): boolean {
    return Math.abs(this.to - this.v) < 0.02 && Math.abs(this.speed) < 0.3;
  }
}

const STEP = 1 / 240;

/** Runs the springs and draws once for each picture of the screen. Sleeps when all are still. */
export class Motor {
  private raf = 0;
  private last = 0;
  private rest = 0;
  constructor(private springs: () => Spring[], private draw: () => void) {}

  wake = (): void => {
    if (this.raf) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
  };
  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  private tick = (now: number): void => {
    // After a pause of the window the movement goes on, it does not leap.
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    this.rest += dt;
    const all = this.springs();
    while (this.rest >= STEP) {
      this.rest -= STEP;
      for (const s of all) s.step(STEP);
    }
    const still = all.every((s) => s.still);
    if (still) for (const s of all) s.jump(s.to);
    this.draw();
    this.raf = still ? 0 : requestAnimationFrame(this.tick);
  };
}
