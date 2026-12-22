/** The door of the vault: two leaves of frosted glass that slide apart once the password fits. */
import React from 'react';
import { motion } from 'framer-motion';
import { LockOpen } from 'lucide-react';

export const Doors: React.FC<{ onGone: () => void }> = ({ onGone }) => (
  <div className="vt-doors" aria-hidden="true" data-testid="vault-doors">
    {(['left', 'right'] as const).map((s) => (
      <motion.i
        key={s}
        data-side={s}
        initial={{ x: 0 }}
        animate={{ x: s === 'left' ? '-102%' : '102%' }}
        transition={{ type: 'spring', stiffness: 74, damping: 19, delay: 0.2 }}
        onAnimationComplete={s === 'left' ? onGone : undefined}
      />
    ))}
    <motion.b initial={{ opacity: 1, scale: 1 }} animate={{ opacity: 0, scale: 1.5 }} transition={{ duration: 0.34, delay: 0.16, ease: [0.4, 0, 1, 1] }}>
      <LockOpen className="nx-draw" strokeWidth={1.8} />
    </motion.b>
  </div>
);
