/**
 * How each tool comes in: one movement of the whole page, its own, that says what the tool does. A page is one layer for the
 * graphics card, so all of them cost the same. `o`: the point it moves around. Never far, never long: they are seen all day.
 */
import type { ModuleId } from '../types/nexus';
import { NX_SNAP, NX_SPRING } from './motion';

export interface Arrival { id: string; o?: string; from: string; via?: string; ms: number; ease?: string }
const P = 'perspective(1600px)';
export const ARRIVALS: Partial<Record<ModuleId, Arrival>> = {
  // Home opens like a window that comes nearer; Settings turns into place like a wheel.
  home: { id: 't-page-home', from: 'scale(0.94)', ms: 520 },
  settings: { id: 't-page-settings', o: '0 40%', from: 'rotate(-1.6deg) translate3d(-18px, 14px, 0)', ms: 560 },
  // A thought rises; a chip is pushed into its socket; the days turn like a leaf of a calendar.
  ai: { id: 't-page-ai', o: '50% 100%', from: 'translate3d(0, 44px, 0) scale(0.97)', ms: 600 },
  analyzer: { id: 't-page-analyzer', from: `${P} translate3d(0, -14px, 90px)`, ms: 480, ease: NX_SNAP },
  count: { id: 't-page-count', o: '50% 0', from: `${P} rotateX(-16deg)`, ms: 620 },
  // A screen opens wide; a channel is switched on; a picture is held to the light.
  media: { id: 't-page-media', from: 'scale(0.86, 0.96)', ms: 540 },
  live: { id: 't-page-live', from: 'scale(1.03, 0.72)', via: 'scale(0.995, 1.012)', ms: 460 },
  imgworkshop: { id: 't-page-image', from: 'rotate(1.4deg) scale(1.05)', ms: 560 },
  // Files turn, are pressed, are leafed through, fall in, fly over.
  converter: { id: 't-page-converter', from: `${P} rotateY(-15deg)`, ms: 600 },
  compressor: { id: 't-page-compressor', from: 'scale(1.05, 0.88)', via: 'scale(0.99, 1.02)', ms: 520 },
  'images-pdf': { id: 't-page-pdf', o: '0 50%', from: `${P} rotateY(20deg) translate3d(24px, 0, 0)`, ms: 620 },
  downloads: { id: 't-page-downloads', o: '50% 0', from: 'translate3d(0, -52px, 0)', via: 'translate3d(0, 7px, 0) scale(1, 0.994)', ms: 520 },
  transfers: { id: 't-page-transfers', from: 'translate3d(76px, -20px, 0) rotate(0.9deg)', ms: 580 },
  // Steel slides shut; a safe comes forward; a broom goes over the floor.
  security: { id: 't-page-security', from: 'translate3d(-60px, 0, 0)', ms: 440, ease: NX_SNAP },
  vault: { id: 't-page-vault', from: `${P} translate3d(0, 0, -240px)`, ms: 600 },
  cleaner: { id: 't-page-cleaner', o: '100% 50%', from: 'translate3d(54px, 0, 0) skewX(-2.4deg)', ms: 540 },
  // A flap is lifted; a telephone is taken up; a code is brought into focus.
  tempmail: { id: 't-page-mail', o: '50% 100%', from: `${P} rotateX(18deg) translate3d(0, 20px, 0)`, ms: 580 },
  tempnumber: { id: 't-page-number', o: '100% 100%', from: 'rotate(2.2deg) translate3d(20px, 26px, 0)', ms: 560 },
  qr: { id: 't-page-qr', o: '0 0', from: 'scale(0.9)', ms: 500, ease: NX_SNAP },
};
export const easeOf = (a: Arrival): string => a.ease ?? NX_SPRING;
