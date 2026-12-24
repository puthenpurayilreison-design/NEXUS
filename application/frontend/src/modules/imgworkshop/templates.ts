/** Poster Studio: posters to start from. Places are shares of the poster (x and w of its width, y and h of its height, letters of its width). */
import { Circle, Rect, StaticCanvas, type FabricObject } from 'fabric';
import { ITALIAN } from '../../utils/lang';
import { ensureFont, fontByName } from './fonts';
import { Slot } from './frame';
import { FxText, linear, type Effect } from './fx';

type Two = [string, string];
type Paint = string | string[];
interface Text { t: 'text'; x: number; y: number; w: number; size: number; words: Two; font: string; weight?: number; fill?: Paint; align?: 'left' | 'center' | 'right'; space?: number; line?: number; italic?: boolean; angle?: number; fx?: [Effect, string, number?]; stroke?: [string, number]; name?: Two }
interface Box { t: 'box'; x: number; y: number; w: number; h: number; fill: Paint; r?: number; angle?: number; clear?: number; turn?: number; edge?: [string, number] }
interface Round { t: 'round'; x: number; y: number; d: number; fill: Paint; clear?: number; edge?: [string, number]; turn?: number }
interface Photo { t: 'photo'; x: number; y: number; w: number; h: number; fill: Paint; r?: number; angle?: number }
type Layer = Text | Box | Round | Photo;
export interface Template { id: string; name: string; size: 'post' | 'portrait' | 'story' | 'thumb' | 'a4'; back: string[]; turn?: number; layers: Layer[] }

const text = (x: number, y: number, w: number, size: number, words: Two, font: string, more: Partial<Text> = {}): Text => ({ t: 'text', x, y, w, size, words, font, ...more });
const box = (x: number, y: number, w: number, h: number, fill: Paint, more: Partial<Box> = {}): Box => ({ t: 'box', x, y, w, h, fill, ...more });
const round = (x: number, y: number, d: number, fill: Paint, more: Partial<Round> = {}): Round => ({ t: 'round', x, y, d, fill, ...more });
const photo = (x: number, y: number, w: number, h: number, fill: Paint, more: Partial<Photo> = {}): Photo => ({ t: 'photo', x, y, w, h, fill, ...more });

export const TEMPLATES: Template[] = [
  { id: 'blank', name: 'Empty', size: 'post', back: ['#ffffff'], layers: [] },
  {
    id: 'film', name: 'Film poster', size: 'a4', back: ['#07090d'],
    layers: [
      photo(0.5, 0.41, 1, 0.82, ['#3a4a5e', '#141a24']), box(0.5, 0.66, 1, 0.68, ['rgba(7,9,13,0)', 'rgba(7,9,13,0.92)', '#07090d'], { turn: 180 }), box(0.5, 0.09, 1, 0.18, ['rgba(7,9,13,0.75)', 'rgba(7,9,13,0)'], { turn: 180 }),
      text(0.5, 0.055, 0.86, 0.022, ['NAME SURNAME      NAME SURNAME      NAME SURNAME', 'NOME COGNOME      NOME COGNOME      NOME COGNOME'], 'Oswald', { weight: 300, space: 240, fill: '#e9eef5' }),
      text(0.5, 0.7, 0.94, 0.165, ['THE TITLE', 'IL TITOLO'], 'Cinzel', { weight: 700, space: 30, fill: ['#ffffff', '#b9c6d6'], line: 0.95, name: ['Title', 'Titolo'] }),
      text(0.5, 0.79, 0.8, 0.028, ['One line that makes people want to see it.', 'Una frase che fa venire voglia di vederlo.'], 'Lora', { italic: true, fill: '#c9d4e2' }),
      box(0.5, 0.835, 0.1, 0.0016, '#d8483a'),
      text(0.5, 0.885, 0.82, 0.0185, ['WRITTEN AND DIRECTED BY NAME SURNAME   MUSIC NAME SURNAME   PHOTOGRAPHY NAME SURNAME   EDITING NAME SURNAME', 'SCRITTO E DIRETTO DA NOME COGNOME   MUSICHE NOME COGNOME   FOTOGRAFIA NOME COGNOME   MONTAGGIO NOME COGNOME'], 'Oswald', { weight: 200, space: 60, line: 1.35, fill: '#93a1b3' }),
      text(0.5, 0.95, 0.8, 0.034, ['12 JUNE', '12 GIUGNO'], 'Oswald', { weight: 500, space: 420, fill: '#ffffff' }),
    ],
  },
  {
    id: 'thumb', name: 'Video thumbnail', size: 'thumb', back: ['#ff3d2e', '#ff8a00'], turn: 120,
    layers: [
      round(0.79, 0.5, 0.62, 'rgba(255,255,255,0.16)'), round(0.79, 0.5, 0.48, 'rgba(255,255,255,0.18)'),
      photo(0.775, 0.5, 0.37, 0.82, ['#7a1f16', '#3b0d0a'], { r: 0.02, angle: 3 }),
      text(0.31, 0.42, 0.54, 0.135, ['I TRIED IT\nFOR REAL', 'L’HO FATTO\nDAVVERO'], 'Anton', { align: 'left', line: 0.96, fill: '#ffffff', fx: ['extrude', '#5a0d06', 0.1], name: ['Title', 'Titolo'] }),
      box(0.177, 0.845, 0.275, 0.125, '#111111', { r: 0.012 }), text(0.177, 0.845, 0.27, 0.04, ['30 DAYS', '30 GIORNI'], 'Archivo Black', { fill: '#ffd60a' }),
    ],
  },
  {
    id: 'match', name: 'Match day', size: 'portrait', back: ['#0c1a2e', '#0a1120'], turn: 180,
    layers: [
      box(0.2, 0.42, 0.62, 1.3, ['#c8102e', '#8d0a20'], { angle: 14, turn: 180 }), box(0.86, 0.42, 0.62, 1.3, ['#1746a2', '#0d2b69'], { angle: 14, turn: 180 }), box(0.53, 0.42, 0.014, 1.3, '#ffffff', { angle: 14 }),
      box(0.5, 0.9, 1, 0.2, '#0a1120'), box(0.5, 0.095, 1, 0.19, '#0a1120'),
      text(0.5, 0.1, 0.94, 0.17, ['MATCH DAY', 'OGGI SI GIOCA'], 'Big Shoulders Display', { weight: 900, fill: '#ffffff', space: 10, name: ['Title', 'Titolo'] }),
      photo(0.25, 0.46, 0.36, 0.288, ['#e2e8f2', '#aab6c9'], { r: 0.18 }), photo(0.75, 0.46, 0.36, 0.288, ['#e2e8f2', '#aab6c9'], { r: 0.18 }),
      round(0.5, 0.46, 0.17, '#ffffff'), text(0.5, 0.46, 0.17, 0.08, ['VS', 'VS'], 'Big Shoulders Display', { weight: 900, fill: '#0a1120' }),
      text(0.25, 0.67, 0.46, 0.062, ['HOME', 'CASA'], 'Oswald', { weight: 700, fill: '#ffffff', space: 40 }), text(0.75, 0.67, 0.46, 0.062, ['AWAY', 'OSPITI'], 'Oswald', { weight: 700, fill: '#ffffff', space: 40 }),
      text(0.5, 0.875, 0.92, 0.075, ['SATURDAY, 20:45', 'SABATO, ORE 20:45'], 'Oswald', { weight: 600, fill: '#ffffff' }), text(0.5, 0.94, 0.9, 0.033, ['STADIUM NAME, CITY', 'NOME DELLO STADIO, CITTÀ'], 'Oswald', { weight: 300, space: 180, fill: '#a9b8d0' }),
    ],
  },
  {
    id: 'party', name: 'Party', size: 'story', back: ['#120428', '#3b0a57', '#0b0520'], turn: 160,
    layers: [
      round(0.5, 0.37, 0.86, ['#ff2d95', '#7b2ff7'], { turn: 180 }), box(0.5, 0.4, 0.9, 0.012, '#250741'), box(0.5, 0.432, 0.9, 0.016, '#250741'), box(0.5, 0.468, 0.9, 0.022, '#250741'), box(0.5, 0.51, 0.9, 0.03, '#250741'),
      text(0.5, 0.33, 0.98, 0.215, ['PARTY', 'FESTA'], 'Monoton', { fill: '#fff0fb', fx: ['neon', '#ff2d95'], name: ['Title', 'Titolo'] }),
      text(0.5, 0.1, 0.9, 0.05, ['YOU ARE INVITED', 'SEI INVITATO'], 'Audiowide', { space: 200, fill: '#ffd9f0' }),
      text(0.5, 0.655, 0.9, 0.105, ['FRIDAY 14', 'VENERDÌ 14'], 'Audiowide', { fill: '#ffffff' }), text(0.5, 0.72, 0.9, 0.055, ['from 21:30', 'dalle 21:30'], 'Audiowide', { fill: '#7fe9ff' }),
      box(0.5, 0.785, 0.16, 0.003, '#ff2d95'), text(0.5, 0.84, 0.84, 0.042, ['Name of the place\nStreet and city', 'Nome del locale\nVia e città'], 'Outfit', { weight: 400, line: 1.4, fill: '#e8d9ff' }),
    ],
  },
  {
    id: 'sale', name: 'For sale', size: 'portrait', back: ['#eef2ef'],
    layers: [
      photo(0.5, 0.36, 0.88, 0.6, ['#9fb8ad', '#5f7f73'], { r: 0.045 }),
      round(0.8, 0.645, 0.27, '#0b6b4f'), text(0.8, 0.645, 0.26, 0.082, ['€ 120', '120 €'], 'Rubik', { weight: 800, fill: '#ffffff', name: ['Price', 'Prezzo'] }),
      text(0.37, 0.75, 0.62, 0.085, ['What you sell', 'Cosa vendi'], 'Rubik', { weight: 800, align: 'left', fill: '#10231c', name: ['Title', 'Titolo'] }),
      text(0.5, 0.845, 0.88, 0.036, ['Like new, used twice. Box and cables included. Pick up by hand or shipping.', 'Come nuovo, usato due volte. Scatola e cavi inclusi. Ritiro a mano o spedizione.'], 'Rubik', { weight: 400, align: 'left', line: 1.35, fill: '#3c5249' }),
      text(0.5, 0.945, 0.88, 0.036, ['Write to me on 000 000 0000', 'Scrivimi al 000 000 0000'], 'Rubik', { weight: 700, align: 'left', fill: '#0b6b4f' }),
    ],
  },
  {
    id: 'lost', name: 'Lost', size: 'a4', back: ['#ffffff'],
    layers: [
      box(0.5, 0.085, 1, 0.17, '#e02418'), text(0.5, 0.088, 0.96, ITALIAN ? 0.138 : 0.2, ['LOST', 'SMARRITO'], 'Archivo Black', { fill: '#ffffff', name: ['Title', 'Titolo'] }),
      photo(0.5, 0.42, 0.86, 0.44, ['#c9ced6', '#8d96a5'], { r: 0.015 }),
      text(0.5, 0.683, 0.86, 0.07, ['Name', 'Nome'], 'Archivo Black', { fill: '#141414' }),
      text(0.5, 0.772, 0.84, 0.036, ['Last seen on Monday evening near the station. Grey, white paws, blue collar. Very shy: please call, do not chase.', 'Visto l’ultima volta lunedì sera vicino alla stazione. Grigio, zampe bianche, collare blu. Molto timido: chiama, non rincorrerlo.'], 'Rubik', { weight: 500, line: 1.3, fill: '#33373e' }),
      box(0.5, 0.92, 1, 0.16, '#141414'), text(0.5, 0.92, 0.94, 0.12, ['000 000 0000', '000 000 0000'], 'Archivo Black', { fill: '#ffffff', name: ['Phone', 'Telefono'] }),
    ],
  },
  {
    id: 'school', name: 'School poster', size: 'a4', back: ['#f7f8fc'],
    layers: [
      box(0.5, 0.115, 1, 0.23, ['#2f46c8', '#5b7cfa'], { turn: 90 }), round(0.93, 0.02, 0.42, 'rgba(255,255,255,0.12)'), round(0.8, 0.2, 0.2, 'rgba(255,255,255,0.1)'),
      text(0.45, 0.09, 0.78, 0.088, ['Title of your research', 'Titolo della ricerca'], 'Space Grotesk', { weight: 700, align: 'left', line: 1, fill: '#ffffff', name: ['Title', 'Titolo'] }), text(0.45, 0.185, 0.78, 0.028, ['Subject, class, school year', 'Materia, classe, anno scolastico'], 'Space Grotesk', { weight: 400, align: 'left', fill: '#dfe6ff' }),
      ...(['#2f46c8', '#0f9d76', '#e0701a'] as const).flatMap((c, i): Layer[] => { const y = 0.3 + i * 0.205; return [
        round(0.09, y, 0.055, c), text(0.09, y, 0.055, 0.03, [`${i + 1}`, `${i + 1}`], 'Space Grotesk', { weight: 700, fill: '#ffffff' }),
        text(0.335, y, 0.4, 0.034, [['The question', 'How it works', 'What we learned'][i], ['La domanda', 'Come funziona', 'Cosa abbiamo capito'][i]], 'Space Grotesk', { weight: 700, align: 'left', fill: '#171b2e' }),
        text(0.295, y + 0.08, 0.48, 0.0195, ['Write here in a few sentences what one should know. Short lines are read, long ones are not. Two or three facts are enough, with a number that stays in mind.', 'Scrivi qui in poche frasi quello che bisogna sapere. Le righe corte si leggono, quelle lunghe no. Bastano due o tre fatti, con un numero che resta in mente.'], 'Outfit', { weight: 400, align: 'left', line: 1.4, fill: '#454b63' }),
      ]; }),
      photo(0.765, 0.39, 0.37, 0.24, ['#b9c5f5', '#8194dc'], { r: 0.018 }), photo(0.765, 0.67, 0.37, 0.24, ['#a8dccb', '#5fae94'], { r: 0.018 }),
      text(0.765, 0.525, 0.37, 0.016, ['What one sees in this picture', 'Cosa si vede in questa foto'], 'Outfit', { weight: 400, italic: false, fill: '#6b7189' }), text(0.765, 0.805, 0.37, 0.016, ['And in this one', 'E in quest’altra'], 'Outfit', { weight: 400, fill: '#6b7189' }),
      box(0.5, 0.945, 1, 0.11, '#e9edfb'), text(0.5, 0.945, 0.88, 0.021, ['By Name Surname, Name Surname. Sources: name of the book, name of the site', 'Di Nome Cognome, Nome Cognome. Fonti: nome del libro, nome del sito'], 'Outfit', { weight: 500, align: 'left', line: 1.4, fill: '#454b63' }),
    ],
  },
  {
    id: 'concert', name: 'Concert', size: 'a4', back: ['#f2c230'],
    layers: [
      text(0.5, 0.205, 1.06, 0.56, ['LIVE', 'LIVE'], 'Anton', { fill: '#141210', line: 0.9, name: ['Title', 'Titolo'] }),
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i): Layer => box(0.068 + i * 0.0864, 0.53, 0.058, [0.1, 0.19, 0.27, 0.16, 0.24, 0.3, 0.2, 0.26, 0.13, 0.22, 0.09][i], ['#e4432d', '#141210', '#ffffff'][i % 3], { r: 0.029 })),
      text(0.5, 0.765, 0.94, 0.076, ['Name of the band', 'Nome del gruppo'], 'Archivo Black', { fill: '#141210', line: 1 }), text(0.5, 0.83, 0.9, 0.036, ['with First Guest and Second Guest', 'con Primo Ospite e Secondo Ospite'], 'Outfit', { weight: 600, fill: '#141210' }),
      box(0.5, 0.935, 1, 0.13, '#141210'), text(0.27, 0.935, 0.46, 0.06, ['12.07', '12.07'], 'Anton', { align: 'left', fill: '#f2c230' }), text(0.67, 0.935, 0.54, 0.026, ['21:00, Name of the place\nStreet, city. Free entry', 'Ore 21:00, Nome del posto\nVia, città. Ingresso libero'], 'Outfit', { weight: 500, align: 'right', line: 1.4, fill: '#ffffff' }),
    ],
  },
  {
    id: 'birthday', name: 'Birthday', size: 'post', back: ['#ff7eb0', '#ff9f5a'], turn: 160,
    layers: [
      ...([[0.1, 0.12, 0.09, '#ffe45c'], [0.9, 0.1, 0.13, '#5ce1e6'], [0.24, 0.06, 0.04, '#ffffff'], [0.76, 0.2, 0.045, '#ffe45c'], [0.07, 0.88, 0.14, '#5ce1e6'], [0.93, 0.85, 0.1, '#ffe45c'], [0.8, 0.95, 0.05, '#ffffff'], [0.2, 0.94, 0.05, '#ffffff'], [0.05, 0.5, 0.05, '#ffffff'], [0.95, 0.5, 0.06, '#ffffff']] as const).map(([x, y, d, c]): Layer => round(x, y, d, c)),
      photo(0.5, 0.36, 0.42, 0.42, ['#c43d74', '#8b1f51'], { r: 0.21 }),
      text(0.5, 0.68, 0.96, 0.12, ['Happy birthday', 'Buon compleanno'], 'Lobster', { fill: '#ffffff', fx: ['extrude', '#b32560', 0.07], name: ['Title', 'Titolo'] }), text(0.5, 0.83, 0.9, 0.085, ['NAME', 'NOME'], 'Rubik', { weight: 900, space: 160, fill: '#ffe45c', stroke: ['#b32560', 0.1] }),
    ],
  },
  {
    id: 'quote', name: 'Quote', size: 'post', back: ['#12343b'],
    layers: [
      text(0.25, 0.375, 0.3, 0.46, ['“', '“'], 'Abril Fatface', { fill: '#e8a87c', align: 'left' }),
      text(0.5, 0.54, 0.8, 0.078, ['The sentence you do not want to forget.', 'La frase che non vuoi dimenticare.'], 'Fraunces', { weight: 500, align: 'left', line: 1.18, fill: '#f3f7f6', name: ['Quote', 'Frase'] }),
      box(0.16, 0.81, 0.12, 0.004, '#e8a87c'), text(0.5, 0.865, 0.8, 0.032, ['Name of who said it', 'Nome di chi l’ha detta'], 'Outfit', { weight: 500, align: 'left', fill: '#a9c6c9' }),
    ],
  },
  {
    id: 'trip', name: 'Trip', size: 'portrait', back: ['#0e5a6b'],
    layers: [
      photo(0.5, 0.5, 1, 1, ['#58b4c4', '#0e5a6b']), box(0.5, 0.8, 1, 0.4, ['rgba(4,32,40,0)', 'rgba(4,32,40,0.85)'], { turn: 180 }),
      text(0.5, 0.765, 0.88, 0.135, ['Lisbon', 'Lisbona'], 'Syne', { weight: 800, align: 'left', fill: '#ffffff', space: -20, name: ['Place', 'Posto'] }), text(0.5, 0.845, 0.88, 0.042, ['Four days, three friends, one backpack', 'Quattro giorni, tre amici, uno zaino'], 'Outfit', { weight: 400, align: 'left', fill: '#e3f6f8' }),
      box(0.21, 0.925, 0.3, 0.058, '#ffcf5c', { r: 0.036 }), text(0.21, 0.925, 0.3, 0.034, ['14 to 18 May', '14-18 maggio'], 'Outfit', { weight: 700, fill: '#0a2c34' }),
    ],
  },
  {
    id: 'story', name: 'New video', size: 'story', back: ['#2b1055', '#7597de'], turn: 170,
    layers: [
      text(0.5, 0.13, 0.94, 0.13, ['NEW VIDEO', 'NUOVO VIDEO'], 'Unbounded', { weight: 800, line: 1.05, fill: '#ffffff', name: ['Title', 'Titolo'] }),
      box(0.5, 0.46, 0.86, 0.29, 'rgba(255,255,255,0.18)', { r: 0.06 }), photo(0.5, 0.46, 0.81, 0.262, ['#3a2470', '#191038'], { r: 0.045 }), round(0.5, 0.592, 0.17, '#ffffff'), text(0.512, 0.5925, 0.17, 0.075, ['▶', '▶'], 'Outfit', { fill: '#2b1055' }),
      text(0.5, 0.7, 0.86, 0.066, ['What the video is about', 'Di cosa parla il video'], 'Outfit', { weight: 700, line: 1.15, fill: '#ffffff' }),
      box(0.5, 0.855, 0.62, 0.062, '#ffffff', { r: 0.06 }), text(0.5, 0.855, 0.62, 0.044, ['Link in bio', 'Link in bio'], 'Outfit', { weight: 700, fill: '#2b1055' }),
    ],
  },
  {
    id: 'date', name: 'Save the date', size: 'post', back: ['#fbfbfd'],
    layers: [
      text(0.5, 0.13, 0.9, 0.034, ['SAVE THE DATE', 'SEGNATI LA DATA'], 'Outfit', { weight: 600, space: 420, fill: '#d0365b' }),
      text(0.5, 0.44, 0.98, 0.56, ['27', '27'], 'Bodoni Moda', { weight: 600, fill: '#17171c', space: -40, name: ['Day', 'Giorno'] }),
      box(0.17, 0.75, 0.2, 0.002, '#17171c'), box(0.83, 0.75, 0.2, 0.002, '#17171c'), text(0.5, 0.75, 0.46, 0.05, ['SEPTEMBER', 'SETTEMBRE'], 'Bodoni Moda', { weight: 500, space: 160, fill: '#17171c' }),
      text(0.5, 0.875, 0.86, 0.034, ['What it is, where, and from what time', 'Di cosa si tratta, dove e a che ora'], 'Outfit', { weight: 400, fill: '#5b5b66' }),
    ],
  },
  {
    id: 'menu', name: 'Menu', size: 'a4', back: ['#17352a'],
    layers: [
      box(0.5, 0.5, 0.92, 0.943, 'rgba(0,0,0,0)', { edge: ['#d9b86a', 0.0022], r: 0.012 }), text(0.5, 0.125, 0.86, 0.115, ['Menu', 'Menù'], 'Great Vibes', { fill: '#f3e3b8', name: ['Title', 'Titolo'] }), text(0.5, 0.19, 0.8, 0.02, ['NAME OF THE PLACE', 'NOME DEL LOCALE'], 'Cinzel', { weight: 500, space: 360, fill: '#d9b86a' }),
      ...(([['First courses', 'Primi'], ['Main courses', 'Secondi'], ['Desserts', 'Dolci']] as Two[]).flatMap((h, i): Layer[] => { const y = 0.285 + i * 0.215; return [
        text(0.5, y, 0.76, 0.042, h, 'Playfair Display', { weight: 700, fill: '#f3e3b8' }), box(0.5, y + 0.024, 0.08, 0.0012, '#d9b86a'),
        text(0.43, y + 0.092, 0.62, 0.024, ['Name of the dish\nName of the dish, with something\nName of the dish', 'Nome del piatto\nNome del piatto, con qualcosa\nNome del piatto'], 'Lora', { weight: 400, align: 'left', line: 1.75, fill: '#eef4ee' }), text(0.8, y + 0.092, 0.16, 0.024, ['9\n12\n11', '9\n12\n11'], 'Lora', { weight: 600, align: 'right', line: 1.75, fill: '#d9b86a' }),
      ]; })),
      text(0.5, 0.925, 0.76, 0.018, ['Ask us about allergens', 'Chiedici degli allergeni'], 'Lora', { italic: true, fill: '#a9c4b5' }),
    ],
  },
];

const paint = (f: Paint, turn = 145) => (Array.isArray(f) ? (f.length > 1 ? linear(f, turn) : f[0]) : f);
export type Named = FabricObject & { layerName?: string };
export const BG = 'Background';
export const fontsOf = (t: Template): Promise<unknown> => Promise.all(t.layers.filter((l): l is Text => l.t === 'text').map((l) => ensureFont(fontByName(l.font), l.weight ?? 400, l.italic)));
/** The layers of a template on a poster of this size, the background first. */
export function build(t: Template, W: number, H: number): FabricObject[] {
  const back = new Rect({ left: W / 2, top: H / 2, width: W, height: H, fill: paint(t.back, t.turn), selectable: false, evented: false, hoverCursor: 'default' }) as Named;
  back.layerName = BG;
  const say = ITALIAN ? 1 : 0;
  return [back, ...t.layers.map((l) => {
    const at = { left: l.x * W, top: l.y * H };
    if (l.t === 'text') {
      const f = fontByName(l.font), size = l.size * W;
      return new FxText(l.words[say], {
        ...at, width: l.w * W, fontSize: size, fontFamily: f.family, fontWeight: f.variable ? l.weight ?? 400 : 400, fontStyle: l.italic ? 'italic' : 'normal', fill: paint(l.fill ?? '#ffffff', 180), textAlign: l.align ?? 'center', charSpacing: l.space ?? 0, lineHeight: l.line ?? 1.1, angle: l.angle ?? 0,
        stroke: l.stroke?.[0] ?? null, strokeWidth: l.stroke ? l.stroke[1] * size : 0, paintFirst: 'stroke', layerName: l.name?.[say], fx: l.fx ? { effect: l.fx[0], color: l.fx[1], depth: l.fx[2] ?? 0.1 } : undefined,
      });
    }
    const edge = 'edge' in l && l.edge ? { stroke: l.edge[0], strokeWidth: l.edge[1] * W } : { strokeWidth: 0 };
    const o: Named = l.t === 'round' ? new Circle({ ...at, ...edge, radius: (l.d * W) / 2, fill: paint(l.fill, l.turn), opacity: l.clear ?? 1 })
      : l.t === 'photo' ? new Slot({ ...at, strokeWidth: 0, width: l.w * W, height: l.h * H, rx: (l.r ?? 0) * W, ry: (l.r ?? 0) * W, fill: paint(l.fill, 180), angle: l.angle ?? 0 })
        : new Rect({ ...at, ...edge, width: l.w * W, height: l.h * H, rx: (l.r ?? 0) * W, ry: (l.r ?? 0) * W, fill: paint(l.fill, l.turn), angle: l.angle ?? 0, opacity: l.clear ?? 1 });
    if (l.t === 'photo') o.layerName = ITALIAN ? 'La tua foto' : 'Your photo';
    return o;
  })];
}

const seen = new Map<string, HTMLCanvasElement>();
/** A small picture of it, drawn like the poster itself, once. */
export async function preview(t: Template, W: number, H: number, side: number): Promise<HTMLCanvasElement> {
  const have = seen.get(t.id);
  if (have) return have;
  await fontsOf(t);
  const el = document.createElement('canvas'), k = side / Math.max(W, H), c = new StaticCanvas(el, { width: Math.round(W * k), height: Math.round(H * k), enableRetinaScaling: false, renderOnAddRemove: false });
  c.setZoom(k);
  c.add(...build(t, W, H));
  c.renderAll();
  const out = document.createElement('canvas');
  out.width = el.width; out.height = el.height;
  out.getContext('2d')!.drawImage(el, 0, 0);
  void c.dispose();
  seen.set(t.id, out);
  return out;
}
