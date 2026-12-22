/**
 * Groups of choices (`role="radiogroup"`) under the keyboard, as in every Mac and Windows app: Tab goes into the
 * group once, on the one that is chosen, and the arrows go from one to the next. One listener for the whole app: the
 * seventeen groups only have to say what they are.
 */
const radios = (group: Element): HTMLElement[] =>
  [...group.querySelectorAll<HTMLElement>('[role="radio"]')].filter((r) => r.closest('[role="radiogroup"]') === group && r.offsetParent !== null && !(r as HTMLButtonElement).disabled && r.getAttribute('aria-disabled') !== 'true');
const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function startChoices(): () => void {
  let byTab = false;
  const only = (all: HTMLElement[], one: HTMLElement) => all.forEach((r) => (r.tabIndex = r === one ? 0 : -1));
  const enter = (e: FocusEvent) => {
    const at = e.target as HTMLElement, group = at.closest?.('[role="radiogroup"]');
    if (!group || at.getAttribute('role') !== 'radio') return;
    const all = radios(group), chosen = all.find((r) => r.getAttribute('aria-checked') === 'true');
    if (byTab && chosen && chosen !== at && !group.contains(e.relatedTarget as Node | null)) {
      only(all, chosen);
      chosen.focus();
    } else only(all, at);
  };
  const key = (e: KeyboardEvent) => {
    byTab = e.key === 'Tab';
    const step = STEP[e.key], at = e.target as HTMLElement;
    if (!step || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || at.getAttribute?.('role') !== 'radio') return;
    const group = at.closest('[role="radiogroup"]');
    if (!group) return;
    const all = radios(group), next = all[(all.indexOf(at) + step + all.length) % all.length];
    if (!next || next === at) return;
    e.preventDefault();
    next.focus();
    next.click();
  };
  const down = () => (byTab = false);
  document.addEventListener('focusin', enter);
  document.addEventListener('keydown', key);
  document.addEventListener('pointerdown', down, true);
  return () => {
    document.removeEventListener('focusin', enter);
    document.removeEventListener('keydown', key);
    document.removeEventListener('pointerdown', down, true);
  };
}
