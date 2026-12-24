/** Every key that does something, on one sheet: the ones that work everywhere, then those of the tools that have their own. */
import React from 'react';
import type { ModuleId } from '../types/nexus';
import { NAV_ITEMS } from '../navItems';
import { GlassModal } from './GlassUI';

type Line = [keys: string, what: string];
const ALL: Line[] = [
  ['Ctrl K', 'Search, calculate, open anything'],
  ['Ctrl 1 – 9', 'The first nine tools of the sidebar'],
  ['Ctrl ,', 'Settings'],
  ['Alt ←  Alt →', 'Back and forward, also with the side buttons of the mouse'],
  ['?', 'This sheet'],
  ['Esc', 'Close what is on top'],
];
const TOOLS: [ModuleId, Line[]][] = [
  ['count', [['N', 'New countdown'], ['/', 'Search'], ['V', 'Cards or list']]],
  ['vault', [['C  U  K', 'Copy the password, the user name, the 2FA code'], ['O', 'Open the website'], ['E  N', 'Edit, new entry'], ['/', 'Search']]],
  ['images-pdf', [['Ctrl Z  Ctrl Y', 'Undo, redo while you write on a page'], ['Arrows', 'Move, faster with Shift'], ['Del', 'Remove']]],
  ['imgworkshop', [['B', 'Photo: the original, while pressed'], ['←  →', 'Photo: the one before, the next'], ['X  [  ]', 'Brush: the other one, smaller, larger'], ['T', 'Poster: new text'], ['Ctrl Z  Ctrl Y', 'Undo, redo'], ['Ctrl D', 'Duplicate'], ['Arrows', 'Move, faster with Shift'], ['Del', 'Remove']]],
  ['security', [['B  P  X', 'Blur, pixelate, black out'], ['A  T  V', 'Arrow, note, move'], ['Ctrl Z  Ctrl Y', 'Undo, redo'], ['Ctrl C  Ctrl S', 'Copy the picture, save it'], ['Del', 'Remove a mark']]],
  ['live', [['Space', 'Play or pause'], ['F', 'Full screen'], ['M', 'Sound on or off']]],
];

const Keys: React.FC<{ lines: Line[] }> = ({ lines }) => (
  <dl className="nx-keys">
    {lines.map(([k, what]) => (
      <div key={k}>
        <dt>{k.split(/ {2,}/).map((one) => <span key={one}>{one.split(' ').map((x, i) => (x === '–' ? ' – ' : <kbd key={i}>{x}</kbd>))}</span>)}</dt>
        <dd>{what}</dd>
      </div>
    ))}
  </dl>
);

export const Shortcuts: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => (
  <GlassModal open={open} title="Keyboard shortcuts" onClose={onClose} maxWidth="max-w-3xl" testId="shortcuts">
    <h3 className="nx-keys-head">Everywhere</h3>
    <Keys lines={ALL} />
    <div className="nx-keys-tools">
      {TOOLS.map(([id, lines]) => (
        <section key={id}>
          <h3 className="nx-keys-head">{NAV_ITEMS.find((n) => n.id === id)!.label}</h3>
          <Keys lines={lines} />
        </section>
      ))}
    </div>
  </GlassModal>
);
