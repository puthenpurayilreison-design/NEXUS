/** NEXUS closes and opens again by itself. Its own window goes and comes back; a page in a browser waits here for it. */
import { nexusRpc } from '../api/client';

const wait = (ms: number) => new Promise<void>((ok) => window.setTimeout(ok, ms));
const there = () => fetch('./api/health', { cache: 'no-store' }).then((r) => r.ok, () => false);

export async function startAgain(why: string): Promise<void> {
  await nexusRpc('window_restart');
  const veil = document.createElement('div');
  veil.className = 'nx-again';
  veil.setAttribute('role', 'status');
  veil.dataset.testid = 'nexus-again';
  veil.append(Object.assign(document.createElement('strong'), { textContent: 'NEXUS starts again' }), Object.assign(document.createElement('span'), { textContent: why }));
  document.body.append(veil);
  // Until the old one has gone, then until the new one answers.
  for (let i = 0; i < 40 && (await there()); i += 1) await wait(150);
  for (let i = 0; i < 240; i += 1) {
    if (await there()) return window.location.reload();
    await wait(500);
  }
  veil.lastElementChild!.textContent = 'It takes longer than it should. Open NEXUS yourself: nothing is lost.';
}
