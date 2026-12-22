/** What a 3D world shows on a computer without 3D: its sky and ground in two colours, and slow specks of light. */
import type { LaFrameState, LaScene, LaSceneId } from '../laTypes';
import { mulberry32 } from '../laUtils';

export class FlatWorldScene implements LaScene {
  private specks: { x: number; y: number; v: number; s: number; p: number }[] = [];
  private push = 0;
  constructor(readonly id: LaSceneId, private readonly colors: [string, string]) {
    const r = mulberry32(id.length * 977 + id.charCodeAt(0));
    this.specks = Array.from({ length: 46 }, () => ({ x: r(), y: r(), v: 0.2 + r(), s: 0.5 + r() * 1.6, p: r() * 6.28 }));
  }
  init(): void {}
  resize(): void {}
  frame(s: LaFrameState): void {
    const { g, w, h } = s;
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, this.colors[0]);
    sky.addColorStop(1, this.colors[1]);
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    this.push *= Math.exp(-1.5 * s.dt);
    g.fillStyle = '#ffffff';
    for (const k of this.specks) {
      k.x = (k.x + s.dt * 0.012 * k.v * (1 + this.push * 14)) % 1;
      const y = (k.y + Math.sin(s.time * 0.3 * k.v + k.p) * 0.02) * h;
      g.globalAlpha = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(s.time * k.v + k.p));
      g.beginPath();
      g.arc(k.x * w, y, k.s, 0, 6.2832);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  click(): void {
    this.push = 1;
  }
  dispose(): void {}
  particleCount(): number {
    return this.specks.length;
  }
}
