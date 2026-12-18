/**
 * CREDITS: everything you can read or see there is in this file.
 *
 * - Change a role or a sentence: edit the text below.
 * - Change a logo: replace the picture in  application/frontend/public/credits/
 * - Add a person: one line in PEOPLE (with a picture), then the name in ROLES.
 *
 * The movement is elsewhere: components/AboutModal.tsx and CreditsShow.tsx
 */
export const PEOPLE = {
  arena: { name: 'Arena AI', logo: './credits/arena-ai.png' },
  claude: { name: 'Claude', logo: './credits/claude.webp' },
  reison: { name: 'Reison', logo: './credits/reison.png' },
  chatgpt: { name: 'ChatGPT', logo: './credits/chatgpt.png' },
  gemini: { name: 'Gemini', logo: './credits/gemini.png' },
  grok: { name: 'Grok AI', logo: './credits/grok-ai.png' },
} as const;

export type Who = keyof typeof PEOPLE;

/** `together` puts a × between the names. */
export const ROLES: { role: string; who: Who[]; together?: boolean }[] = [
  { role: 'Idea and direction', who: ['reison'] },
  { role: 'Design and code', who: ['arena', 'claude'], together: true },
  { role: 'Assistants', who: ['chatgpt', 'gemini', 'grok'] },
];

export const TEXT = {
  title: 'NEXUS',
  madeBy: 'Made by Reison',
  pair: 'Arena × Claude',
  pairNote: 'They built NEXUS together, with Reison directing.',
  thanks: 'Built with open source: yt-dlp, FFmpeg, gallery-dl, Tesseract OCR, Humanizer by Siqi Chen, oxipng and mozjpeg. Thank you.',
};

// Generated optical placements (scripts/credits-logos.mjs).
export const LOGOS = {
  "arena": {
    "width": 101.21201,
    "x": 0,
    "y": 0
  },
  "claude": {
    "width": 93.23467,
    "x": -0.07143,
    "y": -0.07143
  },
  "reison": {
    "width": 88.53524,
    "x": 0,
    "y": 0
  },
  "chatgpt": {
    "width": 82.28571,
    "x": 0,
    "y": 0
  },
  "gemini": {
    "width": 79.05882,
    "x": 0,
    "y": 0
  },
  "grok": {
    "width": 83.13402,
    "x": 0,
    "y": 0
  }
} as const;
