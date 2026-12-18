/** One credit at a time. Each movement has an end; no particle loop or idle canvas. */
import React from 'react';
import {motion} from 'framer-motion';
import {AiOrb} from './AiOrb';
import {Face} from './CreditsFace';
import {PEOPLE,ROLES,TEXT} from '../content/credits';
export const ACTS=['name','pair','assistants','cast'] as const;
export type Act=(typeof ACTS)[number];
export function CreditsShow({act,quiet,version}:{act:Act;quiet:boolean;version:string}){
  const final=act==='cast',rows=quiet?ROLES:final?[]:[ROLES[ACTS.indexOf(act)]];
  return <section className="cr-sequence" aria-live="polite" data-testid={final?'about-credits-section':act==='pair'?'credits-pair':undefined}>
    {rows.map(r=><div className="cr-role" key={r.role} data-testid={`credit-row-${ROLES.indexOf(r)+1}`}>
      <motion.h2 initial={quiet?false:{opacity:0,y:8}} animate={{opacity:1,y:0}} transition={{duration:quiet?0:.3}}>{r.role}</motion.h2>
      <div className="cr-people">{r.who.map((w,k)=><React.Fragment key={w}>
        {r.together&&k===1&&<span aria-hidden="true" className="cr-join"><motion.i initial={quiet?false:{scaleX:0}} animate={{scaleX:1}} transition={{duration:quiet?0:.2,delay:quiet?0:.48}}/><motion.em initial={quiet?false:{opacity:0}} animate={{opacity:1}} transition={{duration:quiet?0:.14,delay:quiet?0:.64}}>×</motion.em></span>}
        <motion.div className="cr-person" initial={quiet?false:{opacity:0,x:r.together?(k?32:-32):0,y:r.together?0:12}} animate={{opacity:1,x:0,y:0}} transition={quiet?{duration:0}:{type:'spring',stiffness:240,damping:27,delay:.3+k*.08}}><Face who={w}/><b>{PEOPLE[w].name}</b></motion.div>
      </React.Fragment>)}</div>
    </div>)}
    {final&&<div className="cr-finale"><AiOrb busy={false} size={quiet?50:96}/><h2>{TEXT.title}</h2><p>{version&&`Version ${version}`}</p><small>{TEXT.thanks}</small></div>}
  </section>;
}
