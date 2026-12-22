/** NX COUNT, School: the dates of the year to choose from, and how many days of lessons are left. */
import type { Plan } from './model';

/** Calendar of the region Emilia-Romagna for 2026/27. A school may add days of its own. */
export const YEAR = 'Emilia-Romagna 2026/27';
const FREE: [string, string][] = [
  ['2026-11-01', '2026-11-02'], ['2026-12-08', '2026-12-08'], ['2026-12-24', '2027-01-06'], ['2027-03-25', '2027-03-30'],
  ['2027-04-25', '2027-04-25'], ['2027-05-01', '2027-05-01'], ['2027-06-02', '2027-06-02'], ['2027-06-06', '2027-09-01'],
];
export const DATES: { label: string; plan: Partial<Plan> }[] = [
  { label: 'Christmas holidays', plan: { title: 'Christmas holidays', date: '2026-12-24', time: null, repeat: 'none' } },
  { label: 'Back to school', plan: { title: 'Back to school', date: '2027-01-07', time: null, repeat: 'none' } },
  { label: 'Easter holidays', plan: { title: 'Easter holidays', date: '2027-03-25', time: null, repeat: 'none' } },
  { label: 'Last day of school', plan: { title: 'Last day of school', date: '2027-06-05', time: null, repeat: 'none' } },
  { label: 'Summer holidays', plan: { title: 'Summer holidays', date: '2027-06-06', time: null, repeat: 'none' } },
];
const iso = (d: Date) => d.toLocaleDateString('sv-SE');
export const coming = (now = new Date()) => DATES.filter((d) => d.plan.date! > iso(now));

/** Days with lessons from today to the day before, the free ones of the region left out. Only for this school year. */
export function lessonsLeft(target: string, week: number, now = new Date()): number | null {
  if (!week || target > '2027-06-06' || iso(now) < '2026-09-15' || target <= iso(now)) return null;
  let n = 0;
  // Noon, so that summer time never skips or repeats a day.
  for (const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12); iso(d) < target; d.setDate(d.getDate() + 1)) {
    const day = iso(d), w = d.getDay();
    // After the lessons today does not count any more.
    if (day === iso(now) && now.getHours() >= 14) continue;
    if (w === 0 || (w === 6 && week === 5) || FREE.some(([a, b]) => day >= a && day <= b)) continue;
    n += 1;
  }
  return n;
}
