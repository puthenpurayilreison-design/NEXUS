/** The fonts of Poster Studio, all inside the app (fonts.css). Variable ones take any weight. */
import './fonts.css';

export interface PosterFont { name: string; family: string; kind: 'Sans' | 'Serif' | 'Condensed' | 'Display' | 'Script'; variable: boolean }

export const FONTS: PosterFont[] = [
  { name: 'Montserrat', family: 'Montserrat Variable', kind: 'Sans', variable: true },
  { name: 'Raleway', family: 'Raleway Variable', kind: 'Sans', variable: true },
  { name: 'Playfair Display', family: 'Playfair Display Variable', kind: 'Serif', variable: true },
  { name: 'Oswald', family: 'Oswald Variable', kind: 'Condensed', variable: true },
  { name: 'Lora', family: 'Lora Variable', kind: 'Serif', variable: true },
  { name: 'Cinzel', family: 'Cinzel Variable', kind: 'Serif', variable: true },
  { name: 'Bodoni Moda', family: 'Bodoni Moda Variable', kind: 'Serif', variable: true },
  { name: 'Dancing Script', family: 'Dancing Script Variable', kind: 'Script', variable: true },
  { name: 'Orbitron', family: 'Orbitron Variable', kind: 'Display', variable: true },
  { name: 'Rubik', family: 'Rubik Variable', kind: 'Sans', variable: true },
  { name: 'Space Grotesk', family: 'Space Grotesk Variable', kind: 'Sans', variable: true },
  { name: 'Syne', family: 'Syne Variable', kind: 'Display', variable: true },
  { name: 'Unbounded', family: 'Unbounded Variable', kind: 'Display', variable: true },
  { name: 'Fraunces', family: 'Fraunces Variable', kind: 'Serif', variable: true },
  { name: 'Outfit', family: 'Outfit Variable', kind: 'Sans', variable: true },
  { name: 'Caveat', family: 'Caveat Variable', kind: 'Script', variable: true },
  { name: 'Exo 2', family: 'Exo 2 Variable', kind: 'Sans', variable: true },
  { name: 'Quicksand', family: 'Quicksand Variable', kind: 'Sans', variable: true },
  { name: 'Big Shoulders Display', family: 'Big Shoulders Display Variable', kind: 'Condensed', variable: true },
  { name: 'Bebas Neue', family: 'Bebas Neue', kind: 'Condensed', variable: false },
  { name: 'Anton', family: 'Anton', kind: 'Condensed', variable: false },
  { name: 'Pacifico', family: 'Pacifico', kind: 'Script', variable: false },
  { name: 'Lobster', family: 'Lobster', kind: 'Script', variable: false },
  { name: 'Permanent Marker', family: 'Permanent Marker', kind: 'Script', variable: false },
  { name: 'Monoton', family: 'Monoton', kind: 'Display', variable: false },
  { name: 'Righteous', family: 'Righteous', kind: 'Display', variable: false },
  { name: 'Abril Fatface', family: 'Abril Fatface', kind: 'Serif', variable: false },
  { name: 'Archivo Black', family: 'Archivo Black', kind: 'Display', variable: false },
  { name: 'Audiowide', family: 'Audiowide', kind: 'Display', variable: false },
  { name: 'Bungee', family: 'Bungee', kind: 'Display', variable: false },
  { name: 'Alfa Slab One', family: 'Alfa Slab One', kind: 'Serif', variable: false },
  { name: 'Great Vibes', family: 'Great Vibes', kind: 'Script', variable: false },
  { name: 'Shrikhand', family: 'Shrikhand', kind: 'Script', variable: false },
  { name: 'Press Start 2P', family: 'Press Start 2P', kind: 'Display', variable: false },
  { name: 'DM Serif Display', family: 'DM Serif Display', kind: 'Serif', variable: false },
];

export const KINDS: PosterFont['kind'][] = ['Sans', 'Condensed', 'Serif', 'Display', 'Script'];

export const fontByName = (name: string): PosterFont => FONTS.find((f) => f.name.toLowerCase() === name.trim().toLowerCase() || f.family.toLowerCase() === name.trim().toLowerCase()) ?? FONTS[0];

/** Waits until the browser has the face, so the canvas draws with it and not a fallback. */
export async function ensureFont(f: PosterFont, weight = 400, italic = false): Promise<void> {
  try {
    await document.fonts.load(`${italic ? 'italic ' : ''}${f.variable ? weight : 400} 64px "${f.family}"`, 'AaBb');
  } catch {
    /* the canvas falls back and redraws when the face arrives */
  }
}
