/** Which countdowns are still to come. */
import type { Count } from '../count/model';

/** Not over yet, the nearest first. What is happening now stays until it is over. */
export const comingOf = (counts: Count[], now = Date.now()): Count[] => counts.filter((c) => c.until_ms > now).sort((a, b) => a.target_ms - b.target_ms);
