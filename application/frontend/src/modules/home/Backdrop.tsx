/** The background of a page of Home: behind everything, also behind the sidebar. It does not move, and is gone with Home. */
import React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { getFileUrl } from '../../api/client';
import { isMotionDisabled } from '../../utils/motion';
import type { Look } from './board';
import { useHomeStore } from './store';

export const Backdrop: React.FC<{ look: Look }> = ({ look }) => {
  const dir = useHomeStore((s) => s.dir), host = document.querySelector('.nx-back'), photo = look.back === 'photo' ? look.photo : null;
  if (!host) return null;
  const key = photo ? `${photo.name}${look.blur}` : look.back;
  return createPortal(
    <AnimatePresence initial={false}>
      {(photo || (look.back && look.back !== 'photo')) && (
        <motion.div key={key} className="hb" data-back={photo ? 'photo' : look.back} aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: isMotionDisabled() ? 0 : 0.42 }}>
          {/* The soft one is a few pixels, enlarged: blurred, and nothing has to be blurred. */}
          {photo && <img src={getFileUrl(`${dir}/${look.blur ? photo.soft : photo.name}`, true)} alt="" draggable={false} data-blur={look.blur || undefined} />}
          {photo && <i style={{ opacity: look.veil / 100 }} />}
        </motion.div>
      )}
    </AnimatePresence>,
    host
  );
};
