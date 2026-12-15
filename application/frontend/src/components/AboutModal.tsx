import React from 'react';
import { motion, MotionStyle } from 'framer-motion';
import {
  Badge,
  GlassButton,
  GlassModal,
  isMotionDisabled,
  NexusLogoMark,
} from './GlassUI';

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
  appVersion?: string;
}

type ContributorId = 'arena' | 'reison' | 'chatgpt' | 'gemini' | 'grok';
type FxTier = 'primary' | 'secondary' | 'standard';

interface ContributorSpec {
  id: ContributorId;
  name: string;
  logoPath: string;
  wideCrest?: boolean;
}

const CONTRIBUTORS: Record<ContributorId, ContributorSpec> = {
  arena: {
    id: 'arena',
    name: 'Arena AI',
    logoPath: '/credits/arena-ai.png',
  },
  reison: {
    id: 'reison',
    name: 'Reison',
    logoPath: '/credits/reison.png',
    wideCrest: true,
  },
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    logoPath: '/credits/chatgpt.png',
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    logoPath: '/credits/gemini.png',
  },
  grok: {
    id: 'grok',
    name: 'Grok AI',
    logoPath: '/credits/grok-ai.png',
  },
};

interface CreditRowSpec {
  number: string;
  role: string;
  contributors: ContributorId[];
  fxTier: FxTier;
  testId: string;
}

const CREDIT_ROWS: readonly CreditRowSpec[] = [
  {
    number: '01',
    role: 'Main Generation',
    contributors: ['arena'],
    fxTier: 'primary',
    testId: 'credit-row-1',
  },
  {
    number: '02',
    role: 'Visual, Technical, Creative and Prompt Supervisor and Coordinator',
    contributors: ['reison'],
    fxTier: 'secondary',
    testId: 'credit-row-2',
  },
  {
    number: '03',
    role: 'Prompting',
    contributors: ['chatgpt', 'reison', 'gemini'],
    fxTier: 'secondary',
    testId: 'credit-row-3',
  },
  {
    number: '04',
    role: 'Visual Assets',
    contributors: ['arena'],
    fxTier: 'standard',
    testId: 'credit-row-4',
  },
  {
    number: '05',
    role: 'Visual Assets Helper',
    contributors: ['chatgpt', 'grok', 'gemini'],
    fxTier: 'standard',
    testId: 'credit-row-5',
  },
];

const ContributorChip: React.FC<{ id: ContributorId; fxTier: FxTier }> = ({
  id,
  fxTier,
}) => {
  const spec = CONTRIBUTORS[id];

  const chipStyle: React.CSSProperties =
    fxTier === 'primary'
      ? {
          border: '1px solid transparent',
          background:
            'linear-gradient(var(--solid-card-bg), var(--solid-card-bg)) padding-box, linear-gradient(90deg, rgba(56, 189, 248, 0.85), rgba(234, 179, 8, 0.88), rgba(129, 140, 248, 0.85)) border-box',
          boxShadow:
            '0 0 20px -5px rgba(56, 189, 248, 0.48), 0 0 14px -6px rgba(234, 179, 8, 0.36)',
          color: 'var(--text-primary)',
        }
      : fxTier === 'secondary'
        ? {
            border: '1px solid transparent',
            background:
              'linear-gradient(var(--solid-card-bg), var(--solid-card-bg)) padding-box, linear-gradient(90deg, rgba(56, 189, 248, 0.34), rgba(212, 168, 83, 0.36), rgba(129, 140, 248, 0.30)) border-box',
            color: 'var(--text-primary)',
          }
        : {
            backgroundColor: 'var(--solid-card-bg)',
            borderColor: 'var(--solid-card-border)',
            color: 'var(--text-primary)',
          };

  return (
    <span
      className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-xl border text-xs font-bold transition-transform duration-150 hover:-translate-y-0.5 select-none"
      style={chipStyle}
    >
      {/* Inner logo box — Arena AI logo & all brand marks remain 100% unmodified */}
      <span
        className={`${
          spec.wideCrest ? 'w-7 h-6' : 'w-6 h-6'
        } rounded-lg inline-flex items-center justify-center shrink-0 overflow-hidden bg-[#070E20] border border-[var(--glass-border)]`}
      >
        <img
          src={spec.logoPath}
          alt={`${spec.name} logo`}
          width={spec.wideCrest ? 24 : 16}
          height={spec.wideCrest ? 24 : 16}
          draggable={false}
          className={`${
            spec.wideCrest ? 'w-6 h-6' : 'w-4 h-4'
          } object-contain pointer-events-none select-none`}
        />
      </span>
      <span>{spec.name}</span>
    </span>
  );
};

export const AboutModal: React.FC<AboutModalProps> = ({
  open,
  onClose,
  appVersion = 'v1.0.0',
}) => {
  const reduced = isMotionDisabled();

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Credits"
      maxWidth="max-w-2xl"
    >
      <div data-testid="nexus-about-modal" className="space-y-4">
        {/* Precision Architectural Credits Stage — Pure Credits Only */}
        <div
          data-testid="about-credits-section"
          className="relative rounded-[20px] p-5 overflow-hidden space-y-4"
          style={{
            backgroundColor: 'var(--media-stage-surface)',
          }}
        >
          {/* Subtle 36x36 Architectural Grid + Dual-Tone Sapphire/Gold Rim */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div
              className="absolute inset-0 rounded-[20px]"
              style={{
                padding: '1px',
                background:
                  'linear-gradient(135deg, rgba(56, 189, 248, 0.46), rgba(218, 168, 92, 0.38), rgba(99, 102, 241, 0.44))',
                WebkitMask:
                  'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                WebkitMaskComposite: 'xor',
                maskComposite: 'exclude',
              }}
            />
            <div
              className="absolute inset-0"
              style={{
                backgroundImage:
                  'linear-gradient(to right, var(--media-stage-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--media-stage-grid) 1px, transparent 1px)',
                backgroundSize: '36px 36px',
                WebkitMaskImage:
                  'radial-gradient(ellipse 88% 90% at 50% 50%, #000 38%, transparent 100%)',
                maskImage:
                  'radial-gradient(ellipse 88% 90% at 50% 50%, #000 38%, transparent 100%)',
              }}
            />
            <div
              className="absolute -top-12 left-1/3 w-72 h-36 rounded-full blur-2xl opacity-70"
              style={{
                background:
                  'radial-gradient(circle, rgba(56, 189, 248, 0.22) 0%, rgba(218, 168, 92, 0.14) 55%, transparent 75%)',
              }}
            />
          </div>

          {/* Minimal NEXUS Identity Crest (Static, Clean, 0.00px Centered — No Rotating Ring) */}
          <div className="relative z-10 flex items-center justify-between gap-3 pb-3 border-b border-[var(--solid-card-border)]">
            <div className="flex items-center gap-3">
              <div
                data-testid="credits-nexus-logo-frame"
                className="relative w-[44px] h-[44px] inline-flex items-center justify-center shrink-0 rounded-xl bg-[var(--solid-card-bg)] border border-[var(--glass-border)]"
              >
                <NexusLogoMark size={34} interactive={false} />
              </div>
              <div className="flex items-center gap-2.5">
                <span className="text-base font-black tracking-[0.22em] text-[var(--text-primary)]">
                  NEXUS
                </span>
                <Badge tone="cyan">{appVersion}</Badge>
              </div>
            </div>
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Official Credits
            </span>
          </div>

          {/* Exact 5 Organized Credit Rows (Tier 1: #01 Arena AI, Tier 2: #02 & #03 Subtle FX, Tier 3: #04 & #05 Clean) */}
          <div className="relative z-10 space-y-2.5">
            {CREDIT_ROWS.map((row, idx) => {
              const isPrimary = row.fxTier === 'primary';
              const isSecondary = row.fxTier === 'secondary';

              const rowStyle: MotionStyle = isPrimary
                ? {
                    border: '1.5px solid transparent',
                    background:
                      'linear-gradient(var(--solid-card-bg), var(--solid-card-bg)) padding-box, linear-gradient(90deg, rgba(56, 189, 248, 0.92) 0%, rgba(234, 179, 8, 0.95) 50%, rgba(129, 140, 248, 0.92) 100%) border-box',
                    boxShadow:
                      '0 12px 34px -14px rgba(56, 189, 248, 0.45), 0 0 26px -12px rgba(234, 179, 8, 0.36)',
                  }
                : isSecondary
                  ? {
                      border: '1px solid transparent',
                      background:
                        'linear-gradient(var(--solid-card-bg), var(--solid-card-bg)) padding-box, linear-gradient(90deg, rgba(56, 189, 248, 0.36) 0%, rgba(212, 168, 83, 0.38) 50%, rgba(129, 140, 248, 0.34) 100%) border-box',
                      boxShadow: '0 8px 22px -16px rgba(56, 189, 248, 0.22)',
                    }
                  : {
                      backgroundColor: 'var(--solid-card-bg)',
                      border: '1px solid var(--solid-card-border)',
                    };

              return (
                <motion.div
                  key={row.number}
                  data-testid={row.testId}
                  initial={reduced ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    delay: reduced ? 0 : 0.04 * idx,
                    duration: reduced ? 0 : 0.24,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="relative rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 overflow-hidden"
                  style={rowStyle}
                >
                  {/* Tier 1 Primary FX (#01 Main Generation — Arena AI): Ambient Edge Wash + Vivid Specular Sweep */}
                  {isPrimary && (
                    <>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(65% 120% at 0% 50%, rgba(56, 189, 248, 0.11) 0%, transparent 65%), radial-gradient(65% 120% at 100% 50%, rgba(234, 179, 8, 0.12) 0%, transparent 65%)',
                        }}
                      />
                      {!reduced && (
                        <motion.div
                          aria-hidden="true"
                          initial={{ x: '-115%' }}
                          animate={{ x: '215%' }}
                          transition={{
                            duration: 3.1,
                            repeat: Infinity,
                            repeatDelay: 2.8,
                            ease: 'easeInOut',
                          }}
                          className="pointer-events-none absolute inset-y-0 w-2/5 -skew-x-12"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent 0%, rgba(56, 189, 248, 0.08) 35%, rgba(250, 204, 21, 0.10) 65%, transparent 100%)',
                          }}
                        />
                      )}
                    </>
                  )}

                  {/* Tier 2 Secondary FX (#02 & #03): Softer, Calmer Understated Ambient Sheen */}
                  {isSecondary && (
                    <>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(55% 100% at 100% 50%, rgba(56, 189, 248, 0.045) 0%, transparent 70%)',
                        }}
                      />
                      {!reduced && (
                        <motion.div
                          aria-hidden="true"
                          initial={{ x: '-120%' }}
                          animate={{ x: '220%' }}
                          transition={{
                            duration: 4.6,
                            delay: idx * 0.7,
                            repeat: Infinity,
                            repeatDelay: 5.2,
                            ease: 'easeInOut',
                          }}
                          className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12"
                          style={{
                            background:
                              'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.034) 50%, transparent 100%)',
                          }}
                        />
                      )}
                    </>
                  )}

                  <div className="relative z-10 flex items-center gap-3 min-w-0">
                    <span
                      className="w-7 h-7 rounded-lg font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0 border"
                      style={
                        isPrimary
                          ? {
                              color: 'var(--nexus-accent-ink)',
                              borderColor: 'rgba(56, 189, 248, 0.55)',
                              backgroundColor: 'var(--solid-subsurface-bg)',
                              boxShadow: '0 0 12px -3px rgba(56, 189, 248, 0.45)',
                            }
                          : isSecondary
                            ? {
                                color: 'var(--text-primary)',
                                borderColor: 'var(--glass-border)',
                                backgroundColor: 'var(--solid-subsurface-bg)',
                              }
                            : {
                                color: 'var(--text-muted)',
                                borderColor: 'var(--solid-card-border)',
                                backgroundColor: 'var(--solid-subsurface-bg)',
                              }
                      }
                    >
                      {row.number}
                    </span>
                    <span
                      className={`text-[13px] leading-snug ${
                        isPrimary
                          ? 'font-extrabold text-[var(--text-primary)]'
                          : isSecondary
                            ? 'font-semibold text-[var(--text-primary)]'
                            : 'font-medium text-[var(--text-secondary)]'
                      }`}
                    >
                      {row.role}
                    </span>
                  </div>

                  <div className="relative z-10 flex flex-wrap items-center sm:justify-end gap-1.5 shrink-0">
                    {row.contributors.map((cid) => (
                      <ContributorChip key={cid} id={cid} fxTier={row.fxTier} />
                    ))}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-end">
          <GlassButton
            variant="primary"
            size="sm"
            testId="nexus-about-close-btn"
            onClick={onClose}
          >
            Close
          </GlassButton>
        </div>
      </div>
    </GlassModal>
  );
};
