/** The shape of the world for the map without a connection: borders of Natural Earth (public domain) at 1:50 million, taken
 *  from world-atlas (ISC), written short. Each line between two countries is there once. The larger towns are those of
 *  GeoNames (CC BY 4.0), from the largest to the smallest. */
export interface Land { name: string; shape: Path2D; box: [number, number, number, number] }
/** The world is a square of this side, as on every map of the web (Mercator). */
export const SIDE = 1024;
export const xOf = (lon: number): number => ((lon + 180) / 360) * SIDE;
export const yOf = (lat: number): number => {
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * SIDE;
};
export const lonOf = (x: number): number => (x / SIDE) * 360 - 180;
export const latOf = (y: number): number => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / SIDE))) * 180) / Math.PI;

interface Raw { s: [[number, number], [number, number]]; a: string; c: [string, number[][] | number[][][]][] }
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function read(raw: Raw): Land[] {
  const value = new Uint8Array(128);
  for (let i = 0; i < 64; i += 1) value[LETTERS.charCodeAt(i)] = i;
  const [[sx, sy], [tx, ty]] = raw.s;
  const lines = raw.a.split(' ').map((s) => {
    const out: number[] = [];
    let x = 0, y = 0, n = 0, by = 0, odd = false;
    for (let i = 0; i < s.length; i += 1) {
      const v = value[s.charCodeAt(i)];
      n |= (v & 31) << by;
      by += 5;
      if (v & 32) continue;
      const d = n & 1 ? -((n + 1) >> 1) : n >> 1;
      if (odd) {
        y += d;
        out.push(xOf(x * sx + tx), yOf(y * sy + ty));
      } else x += d;
      odd = !odd;
      n = 0;
      by = 0;
    }
    return out;
  });
  return raw.c.map(([name, shapes]) => {
    const shape = new Path2D(), box: Land['box'] = [SIDE, SIDE, 0, 0];
    // A country is one shape or many; a shape is its edge and then its holes; an edge is lines, some of them backwards.
    const all = (typeof (shapes[0] as number[])?.[0] === 'number' ? [shapes] : shapes) as number[][][];
    for (const rings of all) {
      for (const ring of rings) {
        let first = true;
        for (const k of ring) {
          const l = lines[k < 0 ? ~k : k];
          for (let i = 0; i < l.length; i += 2) {
            const at = k < 0 ? l.length - 2 - i : i;
            if (i === 0 && !first) continue;
            const px = l[at], py = l[at + 1];
            if (first) shape.moveTo(px, py);
            else shape.lineTo(px, py);
            first = false;
            box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], py); box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], py);
          }
        }
        shape.closePath();
      }
    }
    return { name, shape, box };
  });
}

/** Name, place on the square, and from which closeness it is shown. */
export interface City { name: string; x: number; y: number; from: number }
const FROM = [1.4, 2.5, 3.3, 4.2, 5, 5.8];
export interface World { lands: Land[]; cities: City[] }
let world: Promise<World> | null = null;
export const loadWorld = (): Promise<World> =>
  (world ??= Promise.all([import('../../assets/world.json'), import('../../assets/cities.json')]).then(([w, c]) => ({
    lands: read((w.default ?? w) as unknown as Raw),
    cities: ((c.default ?? c) as unknown as [string, number, number, number][]).map(([name, lat, lon, step]) => ({ name, x: xOf(lon / 100), y: yOf(lat / 100), from: FROM[step] })),
  })));
