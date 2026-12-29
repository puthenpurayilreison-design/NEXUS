/**
 * The words of the credits, over the flight through space (tool3d/cosmos.ts). Everything here moves with CSS animations
 * of opacity and transform only: the graphics card draws them, so they stay smooth while the planets are being drawn.
 * A part that leaves stays for a moment (`data-leaving`), hands over to the next one, and says when it is gone; one called
 * back while it is still leaving (`data-returning`) retraces its fade from exactly as far as it had got, in the same section.
 *
 * The words come in unlit. The light that crosses the window in each passage (creditsShape.ts) lights them letter by
 * letter, at the very moment it stands over each of them.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { NexusLogoMark } from './GlassUI';
import { Face } from './CreditsFace';
import { ACTS, type Act } from './creditsFilm';
import { lightAt, namesApart, passage } from './creditsShape';
import { OPEN_SOURCE, PEOPLE, ROLES, TEXT, type Who } from '../content/credits';

const at = (o: Record<string, string | number>) => o as React.CSSProperties;

/** When the light is at a place of the window, -1 to 1 to the right and up. */
type Light = (x: number, y: number) => string;
/** A title in letters. `--n`: which letter; `--c`: how far it is from the middle, -1 to 1; `--lit`: when the light reaches it. Read aloud as one text. */
const Letters: React.FC<{ text: string; lit: Light; size: number }> = ({ text, lit, size }) => {
  let n = -1;
  const last = text.length - 1, half = (text.length * size * 0.245) / (window.innerWidth / 2);
  return (
    <>
      {text.split(' ').map((w, i) => (
        <React.Fragment key={i}>
          {i > 0 && (n += 1, ' ')}
          <span className="cr-word">{[...w].map((ch, k) => { n += 1; const c = last ? (n / last) * 2 - 1 : 0; return <span key={k} className="cr-letter" data-ch={ch} style={at({ '--n': n, '--c': c.toFixed(3), '--lit': lit(c * half, -0.1) })}>{ch}</span>; })}</span>
        </React.Fragment>
      ))}
    </>
  );
};

/** What each part of the flight is, in space. */
const NOTE: Record<Act, string> = { name: 'The star everything turns around', pair: 'Three worlds, one orbit', assistants: 'Three moons that lit the way', cast: '' };

/** The fade of a part on its way out, one for each of them (credits.css). */
const FADES = /^cr-(past|aside|below|back)$/;

/** The colours of the line between two who worked together: those of their worlds. */
const RAY: Partial<Record<Who, string>> = { arena: '#7cc0ff', claude: '#ffb27a', muse: '#eaf1ff' };

export function CreditsShow({ act, came = act, quiet, version, leaving = false, back = false, dir = 1, out = 1, onGone }: { act: Act; /** the part it was reached from, fixed when it mounted */ came?: Act; quiet: boolean; version: string; /** on its way out */ leaving?: boolean; /** called back while it was still leaving */ back?: boolean; /** the way it arrived, for good */ dir?: number; /** the way it leaves */ out?: number; /** its fade is over */ onGone?: () => void }) {
  const final = act === 'cast', rows = quiet ? ROLES : final ? [] : [ROLES[ACTS.indexOf(act)]];
  // Decided once, when it comes in: another size of the window must not start its light again.
  const [look] = useState(() => {
    const w = window.innerWidth, h = window.innerHeight, wide = w / h, from = ACTS.indexOf(came), to = ACTS.indexOf(act);
    // At the opening nothing has crossed the window yet: the star lights the words, from the middle outwards.
    const lit: Light = (x, y) => (act === 'name' && came === 'name' ? `${Math.round(520 + Math.abs(x) * 900)}ms` : `${lightAt(x, y, wide, from, to)}ms`);
    // The words of the next part follow the last ones out; at the end they let the rings become a galaxy first.
    const wait = act === 'cast' ? passage(from, to) - 1.5 : came === act ? 0.4 : 0.6;
    return { lit, wait: `${wait.toFixed(2)}s`, title: Math.min(96, Math.max(30, Math.min(w * 0.052, h * 0.084))), end: Math.min(84, Math.max(42, w * 0.07)), step: (2 * (act === 'pair' ? namesApart(w, h) : 150)) / w };
  });
  // Turned around in the middle of its fade it goes on from where it stands. That is read from the fade itself: for the browser it is
  // the same animation, only in the other direction, and left alone it was at its end at once: the words were back in a single picture.
  const box = useRef<HTMLElement>(null), fade = useRef({ from: 0, way: 1 });
  useLayoutEffect(() => {
    const el = box.current, a = leaving || back ? el?.getAnimations().find((x) => FADES.test((x as CSSAnimation).animationName)) : null;
    if (!el || !a) return;
    const out = Math.max(0, Math.min(Number(a.effect?.getTiming().duration ?? 0), fade.current.from + fade.current.way * Number(a.currentTime ?? 0)));
    fade.current = { from: out, way: leaving ? 1 : -1 };
    el.style.setProperty('--gone', `${out}ms`);
    // The new delay first has to be in force (asking for the animations does that): otherwise the browser puts the old time back with it.
    el.getAnimations();
    a.currentTime = 0;
  }, [leaving, back]);
  return (
    <div className="cr-place" data-final={final || undefined}>
    <section
      className="cr-sequence"
      style={at({ '--dir': dir, '--out': out, '--wait': look.wait })}
      ref={box}
      onAnimationEnd={leaving ? (e) => { if (e.target === e.currentTarget && Number(getComputedStyle(e.currentTarget).opacity) < 0.02) onGone?.(); } : undefined}
      data-part={quiet ? undefined : act}
      data-final={final || undefined}
      data-quiet={quiet || undefined}
      data-leaving={leaving || undefined}
      data-returning={(!leaving && back) || undefined}
      aria-hidden={leaving || undefined}
      aria-live={leaving ? undefined : 'polite'}
      data-testid={leaving ? 'credits-leaving' : final ? 'about-credits-section' : act === 'pair' ? 'credits-pair' : undefined}
    >
      {rows.map((r) => (
        <div className="cr-role" key={r.role} data-testid={leaving ? undefined : `credit-row-${ROLES.indexOf(r) + 1}`}>
          <h2 aria-label={r.role}>{quiet ? r.role : <Letters text={r.role} lit={look.lit} size={look.title} />}</h2>
          <div className="cr-people" data-together={r.together || undefined} style={at({ '--many': r.who.length })}>
            {r.who.map((w, k) => (
              <React.Fragment key={w}>
                {r.together && k > 0 && <span aria-hidden="true" className="cr-join" style={at({ '--k': k, '--a': RAY[r.who[k - 1]] ?? '#fff', '--b': RAY[w] ?? '#fff' })}><i /><em>×</em></span>}
                <div className="cr-person" style={at({ '--k': k, '--way': k - (r.who.length - 1) / 2, '--lit': look.lit((k - (r.who.length - 1) / 2) * look.step, -0.4) })}>
                  <span className="cr-orbit">
                    {!quiet && <svg viewBox="0 0 120 120" aria-hidden="true"><circle className="cr-ring" cx="60" cy="60" r="56" pathLength="1" /><g className="cr-round"><circle className="cr-sat" cx="60" cy="4" r="3.4" /></g></svg>}
                    <Face who={w} />
                  </span>
                  <b>{PEOPLE[w].name}</b>
                </div>
              </React.Fragment>
            ))}
          </div>
          {!quiet && <p className="cr-note">{NOTE[act]}</p>}
        </div>
      ))}
      {final && <Finale quiet={quiet} version={version} lit={look.lit} size={look.end} />}
    </section>
    </div>
  );
}

/** The end, in front of the galaxy: icon, name, version, who did what, and the open source inside. */
function Finale({ quiet, version, lit, size }: { quiet: boolean; version: string; lit: Light; size: number }) {
  return (
    <div className="cr-finale">
      <div className="cr-icon"><NexusLogoMark size={quiet ? 64 : 104} interactive={false} /></div>
      <h2 aria-label={TEXT.title}>{quiet ? TEXT.title : <Letters text={TEXT.title} lit={lit} size={size} />}</h2>
      <p className="cr-ver" style={at({ '--i': 0 })}>{version ? `Version ${version}` : '\u00a0'}<span>{TEXT.madeBy}</span></p>
      <dl className="cr-list" style={at({ '--i': 1 })}>
        {ROLES.map((r) => <div key={r.role}><dt>{r.role}</dt><dd>{r.who.map((w) => PEOPLE[w].name).join(r.together ? ' × ' : ', ')}</dd></div>)}
      </dl>
      <section className="cr-oss" aria-label="Open source" style={at({ '--i': 2 })}>
        <h3>Built with open source</h3>
        <ul>{OPEN_SOURCE.map((o) => <li key={o.name}><b>{o.name}</b><span>{o.does}</span><small>{o.license}</small></li>)}</ul>
      </section>
      <small className="cr-copy" style={at({ '--i': 3 })}>{TEXT.copyright} Thank you to everyone who builds open source.</small>
    </div>
  );
}
