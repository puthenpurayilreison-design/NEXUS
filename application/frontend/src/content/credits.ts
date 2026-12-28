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
  muse: { name: 'Muse', logo: './credits/muse.webp' },
  reison: { name: 'Reison', logo: './credits/reison.png' },
  chatgpt: { name: 'ChatGPT', logo: './credits/chatgpt.png' },
  gemini: { name: 'Gemini', logo: './credits/gemini.png' },
  grok: { name: 'Grok AI', logo: './credits/grok-ai.png' },
} as const;

export type Who = keyof typeof PEOPLE;

/** `together` puts a × between the names. */
export const ROLES: { role: string; who: Who[]; together?: boolean }[] = [
  { role: 'Idea and direction', who: ['reison'] },
  { role: 'Design and code', who: ['arena', 'claude', 'muse'], together: true },
  { role: 'Assistants', who: ['chatgpt', 'gemini', 'grok'] },
];

export const TEXT = {
  title: 'NEXUS',
  madeBy: 'Made by Reison',
  copyright: '© 2026 Reison. All rights reserved.',
  pair: 'Arena AI × Claude × Muse',
  pairNote: 'The three of them built NEXUS together, with Reison directing.',
  thanks: 'Built with open source: yt-dlp, FFmpeg, gallery-dl, Tesseract OCR, Humanizer by Siqi Chen, oxipng and mozjpeg. Thank you.',
};

/** Open source inside NEXUS: shown at the end of the credits, with what each one does. */
export const OPEN_SOURCE: { name: string; does: string; license: string }[] = [
  { name: 'yt-dlp', does: 'Video and audio from websites', license: 'Unlicense' },
  { name: 'FFmpeg', does: 'Converts films and music', license: 'LGPL / GPL' },
  { name: 'gallery-dl', does: 'Pictures from galleries', license: 'GPL-2.0' },
  { name: 'Tesseract OCR', does: 'Reads text in pictures', license: 'Apache-2.0' },
  { name: 'PDF.js', does: 'Shows and reads PDFs', license: 'Apache-2.0' },
  { name: 'Humanizer', does: 'Rules by Siqi Chen', license: 'MIT' },
  { name: 'oxipng', does: 'Smaller PNG pictures', license: 'MIT' },
  { name: 'mozjpeg', does: 'Smaller JPEG pictures', license: 'BSD' },
  { name: 'RustCrypto', does: 'Argon2id and XChaCha20 for Vault and Security', license: 'MIT / Apache-2.0' },
  { name: 'TMDB', does: 'Film data in NX COUNT. This product uses the TMDB API but is not endorsed or certified by TMDB.', license: 'API terms' },
  { name: 'GeoNames', does: 'The names of the towns in Security and on the map', license: 'CC BY 4.0' },
  { name: 'Natural Earth', does: 'The shapes of the countries', license: 'Public domain' },
  { name: 'OpenStreetMap', does: 'Streets and addresses, when you ask for them', license: 'ODbL' },
  { name: 'C2PA', does: 'Who may seal pictures and films', license: 'CC BY 4.0' },
  { name: 'Open-Meteo', does: 'The weather on Home', license: 'CC BY 4.0' },
  { name: 'FSRS', does: 'When a question of Study comes back', license: 'MIT' },
  { name: 'Have I Been Pwned', does: 'Known leaks, when you ask', license: 'CC BY 4.0' },
  { name: 'React', does: 'The window you are looking at', license: 'MIT' },
  { name: 'Tokio and axum', does: 'The engine underneath', license: 'MIT' },
  { name: 'Lucide', does: 'The icons', license: 'ISC' },
];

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
  "muse": {
    "width": 63,
    "x": 0,
    "y": 0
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
