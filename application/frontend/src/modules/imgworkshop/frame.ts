/** Poster Studio: a place for a photo. Empty it says so, filled it cuts the photo to its shape, and the photo can be moved inside it. */
import { FabricImage, FabricObject, Rect, classRegistry } from 'fabric';
import { ITALIAN } from '../../utils/lang';

// What every layer keeps when the poster is saved, undone or done again.
FabricObject.customProperties = ['layerName', 'lockMovementX', 'lockMovementY', 'lockScalingX', 'lockScalingY', 'lockRotation', 'selectable', 'evented', 'frame'];
/** How large the place is on the poster, how round, and which part of the photo it shows (0 to 1, and how near). */
export interface Look { w: number; h: number; r: number; x: number; y: number; near: number }
export type Framed = FabricImage & { frame?: Look; layerName?: string };

export class Slot extends Rect {
  static type = 'Slot';
  /** While the poster is exported an empty place is only its colour. */
  static quiet = false;
  _render(ctx: CanvasRenderingContext2D) {
    super._render(ctx);
    if (Slot.quiet) return;
    const s = Math.min(this.width, this.height) * 0.3, u = s / 24;
    ctx.save();
    ctx.translate(0, -s * 0.18);
    ctx.lineWidth = u * 1.7; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.roundRect(-10 * u, -8 * u, 20 * u, 16 * u, 3 * u); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-10 * u, 5 * u); ctx.lineTo(-4 * u, -1 * u); ctx.lineTo(1 * u, 4 * u); ctx.lineTo(4.5 * u, 1 * u); ctx.lineTo(10 * u, 6 * u); ctx.stroke();
    ctx.beginPath(); ctx.arc(4 * u, -3.4 * u, 1.7 * u, 0, Math.PI * 2); ctx.fill();
    ctx.font = `600 ${Math.max(1, s * 0.27)}px "Outfit Variable", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(ITALIAN ? 'La tua foto' : 'Your photo', 0, 12 * u);
    ctx.restore();
  }
}
classRegistry.setClass(Slot);

const real = (i: FabricImage): [number, number] => { const e = i.getElement() as HTMLImageElement; return [e.naturalWidth || e.width, e.naturalHeight || e.height]; };
/** The photo fills its place whole: what hangs over is left out, not squeezed. */
export function frameIn(img: Framed, f: Look): void {
  const [iw, ih] = real(img), k = Math.max(f.w / iw, f.h / ih) * f.near, w = f.w / k, h = f.h / k;
  img.set({ width: w, height: h, cropX: (iw - w) * f.x, cropY: (ih - h) * f.y, scaleX: k, scaleY: k });
  img.clipPath = f.r > 0 ? new Rect({ left: 0, top: 0, width: w, height: h, rx: Math.min(f.r / k, w / 2), ry: Math.min(f.r / k, h / 2) }) : undefined;
  img.frame = f;
  img.dirty = true;
  img.setCoords();
}
/** Its place as it is now: it may have been made larger by hand. */
export const placeOf = (o: Slot | Framed): Look => {
  const f = o instanceof Slot ? { r: o.rx ?? 0, x: 0.5, y: 0.35, near: 1, w: o.width, h: o.height } : (o as Framed).frame!, w = o.width * o.scaleX, h = o.height * o.scaleY;
  return { ...f, w, h, r: f.r * (w / f.w) };
};
