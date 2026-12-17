/** The last two minutes of every core, kept while the app is open. Readings only. */
export interface CoreMoment {
  t: number;
  v: number[];
}
const KEEP_MS = 125_000;
let log: CoreMoment[] = [];

export function noteCores(t: number, v: number[]): void {
  const last = log[log.length - 1];
  if (!v.length || (last && t <= last.t)) return;
  if (last && last.v.length !== v.length) log = [];
  log = [...log.filter((m) => t - m.t < KEEP_MS), { t, v }];
}

export const coreLog = (): CoreMoment[] => log;
