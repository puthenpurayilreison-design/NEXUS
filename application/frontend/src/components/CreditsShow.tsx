/**
 * The words of the credits, over the flight through space (tool3d/cosmos.ts). Everything here moves with CSS animations
 * of opacity and transform only: the graphics card draws them, so they stay smooth while the planets are being drawn.
 * A part that leaves stays for a moment (`data-leaving`) and hands over to the next one; one called back while it is
 * still leaving (`data-returning`) retraces its fade from exactly as far as it had got, in the same section. Each
 * section carries the signals of the flight that brought it in (`flightVars`, frozen at mount), so the letters sweep
 * in early — there is never a moment without words — and each name lights at the instant the light touches its world.
 */
import React, { useState } from 'react';
import { NexusLogoMark } from './GlassUI';
import { Face } from './CreditsFace';
import { ACTS, flightVars, stillFlight, type Act, type Flight } from './creditsFilm';
import { OPEN_SOURCE, PEOPLE, ROLES, TEXT } from '../content/credits';

const at = (o: Record<string, string | number>) => o as React.CSSProperties;

/** A title in letters. `--n`: which letter; `--c`: how far it is from the middle, -1 to 1. Read aloud as one text. */
const Letters: React.FC<{ text: string }> = ({ text }) => {
  let n = -1;
  const last = text.length - 1;
  return (
    <>
      {text.split(' ').map((w, i) => (
        <React.Fragment key={i}>
          {i > 0 && (n += 1, ' ')}
          <span className="cr-word">{[...w].map((ch, k) => { n += 1; return <span key={k} className="cr-letter" style={at({ '--n': n, '--c': last ? ((n / last) * 2 - 1).toFixed(3) : 0 })}>{ch}</span>; })}</span>
        </React.Fragment>
      ))}
    </>
  );
};

/** What each part of the flight is, in space. */
const NOTE: Record<Act, string> = { name: 'The star everything turns around', pair: 'Three worlds, one orbit', assistants: 'Three moons that lit the way', cast: '' };

export function CreditsShow({ act, quiet, version, leaving = false, skip = 0, back = null, dir = 1, out = 1, flight }: { act: Act; quiet: boolean; version: string; leaving?: boolean; /** ms into its fade this leaving begins */ skip?: number; /** ms into its fade this part had got when it was called back */ back?: number | null; /** the way this part arrived, fixed when it mounted */ dir?: number; /** the way it leaves, or was leaving when called back */ out?: number; /** the passage that brought this part in: its words start at that flight's signals */ flight?: Flight }) {
  const final = act === 'cast', rows = quiet ? ROLES : final ? [] : [ROLES[ACTS.indexOf(act)]];
  // Frozen at mount: this section keeps its key while it leaves and if it is called back mid-fade, and changing an
  // animation delay under a running entrance would make the words jump. The flight it arrived on is its timing for life.
  const [arrived] = useState(() => flight ?? stillFlight(act));
  return (
    <section
      className="cr-sequence"
      style={at({ '--dir': dir, '--out': out, ...flightVars(arrived), ...(leaving ? { '--skip': `${skip}ms` } : back !== null ? { '--back': `${back}ms` } : {}) })}
      data-part={quiet ? undefined : act}
      data-flight={quiet ? undefined : arrived.kind}
      data-way={quiet ? undefined : arrived.way}
      data-final={final || undefined}
      data-quiet={quiet || undefined}
      data-leaving={leaving || undefined}
      data-returning={(!leaving && back !== null) || undefined}
      aria-hidden={leaving || undefined}
      aria-live={leaving ? undefined : 'polite'}
      data-testid={leaving ? 'credits-leaving' : final ? 'about-credits-section' : act === 'pair' ? 'credits-pair' : undefined}
    >
      {rows.map((r) => (
        <div className="cr-role" key={r.role} data-testid={leaving ? undefined : `credit-row-${ROLES.indexOf(r) + 1}`}>
          <h2 aria-label={r.role}>{quiet ? r.role : <Letters text={r.role} />}</h2>
          <div className="cr-people">
            {r.who.map((w, k) => (
              <React.Fragment key={w}>
                {r.together && k > 0 && <span aria-hidden="true" className="cr-join" style={at({ '--ignite': `var(--ignite-${k + 1})` })}><i /><em>×</em></span>}
                <div className="cr-person" style={at({ '--k': k, '--way': k - (r.who.length - 1) / 2, '--ignite': `var(--ignite-${k + 1})` })}>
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
      {final && <Finale quiet={quiet} version={version} />}
    </section>
  );
}

/** The end, in front of the galaxy: icon, name, version, who did what, and the open source inside. */
function Finale({ quiet, version }: { quiet: boolean; version: string }) {
  return (
    <div className="cr-finale">
      <div className="cr-icon"><NexusLogoMark size={quiet ? 64 : 104} interactive={false} /></div>
      <h2 aria-label={TEXT.title}>{quiet ? TEXT.title : <Letters text={TEXT.title} />}</h2>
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
