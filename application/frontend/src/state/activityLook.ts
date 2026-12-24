import { ArrowDownToLine, Bot, Globe, Minimize2, RefreshCw, Sparkles, Tv } from 'lucide-react';
import type React from 'react';
import { formatEta, formatSpeed } from '../api/client';
import { phaseLabel, type ActivityItem } from './activity';

const ICON: Record<ActivityItem['module'], React.FC<{ className?: string }>> = { transfers: ArrowDownToLine, media: Globe, downloads: ArrowDownToLine, converter: RefreshCw, compressor: Minimize2, cleaner: Sparkles, live: Tv, ai: Bot };
export const activityIcon = (m: ActivityItem['module']) => ICON[m];

/** Second line of a row: what is happening, how fast, how long still. */
export function activityDetail(i: ActivityItem): string {
  if (i.status === 'waiting') return i.phase === 'line' ? 'Waiting for the internet' : 'Waiting for its turn';
  const parts = [phaseLabel(i.phase)];
  if (i.speed_bps) parts.push(formatSpeed(i.speed_bps));
  if (i.eta_secs) parts.push(`${formatEta(i.eta_secs)} left`);
  return parts.join(', ');
}
