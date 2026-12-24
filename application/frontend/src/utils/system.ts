/** Notifications of the system: only after the person allowed them, and only said to be shown when the system says so. */
export type SystemState = 'on' | 'ask' | 'blocked' | 'none';
/** What the system itself answers, not what we would like. */
export const systemState = (): SystemState => (!('Notification' in window) ? 'none' : Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask');

/** Asks once, when it is not decided yet. */
export const askSystem = async (): Promise<SystemState> => {
  if (systemState() === 'ask') await Notification.requestPermission().catch(() => undefined);
  return systemState();
};
export const SYSTEM_SAYS: Record<SystemState, string> = { on: 'The system allows it.', blocked: 'The system blocks notifications of NEXUS.', none: 'Not possible in this window.', ask: 'The system will ask you first.' };

/** Resolves to true only when the system says that it showed it. */
export const tellSystem = (title: string, body: string, tag = `nx-count:${title}`, click?: () => void): Promise<boolean> =>
  new Promise((done) => {
    if (systemState() !== 'on') return done(false);
    try {
      const n = new Notification(title, { body, tag });
      n.onshow = () => done(true);
      n.onerror = () => done(false);
      n.onclick = () => {
        window.focus();
        click?.();
        n.close();
      };
      window.setTimeout(() => done(false), 4000);
    } catch {
      done(false);
    }
    return undefined;
  });
