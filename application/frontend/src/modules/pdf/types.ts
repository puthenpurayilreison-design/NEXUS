import type { QuickLookItem } from '../../components/QuickLook';
import type { Notify } from '../files/JobList';

/** What every tab of PDF Studio gets. */
export interface TabProps {
  /** False while another tab is in front: nothing has to move then. */
  active: boolean;
  /** Files handed over from another page or dropped while this tab is open. */
  incoming: { files: File[]; at: number } | null;
  /** The kinds of the files that hang over the page right now. */
  over: string[] | null;
  look: (i: QuickLookItem) => void;
  /** Something new was made: the list at the bottom wants to know. */
  onMade: () => void;
  notify: Notify;
}
