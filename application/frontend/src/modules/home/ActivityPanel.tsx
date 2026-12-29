import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, ArrowUp, ChevronRight, X } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { formatSpeed, getFileUrl } from '../../api/client';
import { cancelActivity, useActivity } from '../../state/activity';
import { activityDetail, activityIcon } from '../../state/activityLook';
import { ProgressRing } from '../../components/motionKit';
import { isMotionDisabled } from '../../utils/motion';

const SHOWN = 4;

/** Everything that is running, from every page, with a way to stop it. */
export const ActivityPanel: React.FC<{
  rx: number;
  tx: number;
  completed: number;
  onNavigate: (m: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ rx, tx, completed, onNavigate, notify }) => {
  const { items } = useActivity();
  const still = isMotionDisabled();
  const rest = items.length - SHOWN;
  return (
    <section className="nx-card home-activity" data-testid="home-downloads-widget" aria-label="In progress">
      <header className="home-head">
        <h3>In progress{items.length > 0 && <span className="home-count">{items.length}</span>}</h3>
        <span className="home-traffic" title="Network traffic of this computer">
          <ArrowDown className="w-3.5 h-3.5" aria-label="Received" /> {formatSpeed(rx)}
          <span className="home-sent"><ArrowUp className="w-3.5 h-3.5" aria-label="Sent" /> {formatSpeed(tx)}</span>
        </span>
      </header>
      {items.length === 0 ? (
        <div className="home-empty">
          <p>
            Nothing is running. Downloads, conversions and compressions appear here while they work
            {completed > 0 ? `; ${completed} ${completed === 1 ? 'download has' : 'downloads have'} finished so far` : ''}.
          </p>
          <div className="home-links">
            <button type="button" className="home-more" onClick={() => onNavigate('media')}>
              Media Downloader <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button type="button" className="home-more" onClick={() => onNavigate('downloads')}>
              Download Manager <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="home-act-list">
          <AnimatePresence initial={false}>
            {items.slice(0, SHOWN).map((i) => {
              const Icon = activityIcon(i.module);
              return (
                <motion.div
                  key={i.id}
                  layout={!still}
                  className="nx-act-row"
                  initial={still ? false : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={still ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={{ duration: still ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
                >
                  <button type="button" className="nx-act-open" onClick={() => onNavigate(i.module)}>
                    <ProgressRing value={i.status === 'waiting' ? 0 : i.progress_pct} size={40} stroke={3}>
                      {i.cover_path ? (
                        <img className="home-act-cover" src={getFileUrl(i.cover_path, true)} alt="" />
                      ) : (
                        <Icon className="w-4 h-4" />
                      )}
                    </ProgressRing>
                    <span className="min-w-0 flex-1">
                      <span className="nx-act-title">{i.title}</span>
                      <span className="nx-act-sub">{activityDetail(i)}</span>
                    </span>
                    {i.progress_pct !== null && i.status !== 'waiting' && (
                      <span className="nx-act-pct">{Math.round(i.progress_pct)}%</span>
                    )}
                  </button>
                  {i.can_cancel && (
                    <button
                      type="button"
                      className="nx-icon-btn"
                      aria-label={`Stop ${i.title}`}
                      title="Stop"
                      onClick={() =>
                        cancelActivity(i).catch((e: unknown) =>
                          notify(e instanceof Error ? e.message : 'This could not be stopped.', 'error')
                        )
                      }
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
          {rest > 0 && <p className="home-rest">and {rest} more waiting or running</p>}
        </div>
      )}
    </section>
  );
};
