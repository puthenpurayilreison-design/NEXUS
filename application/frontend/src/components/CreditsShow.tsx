/** One credit at a time. Each movement has an end; no particle loop or idle canvas. */
import React from 'react';
import {motion} from 'framer-motion';
import {NexusLogoMark} from './GlassUI';
import {Face} from './CreditsFace';
import {OPEN_SOURCE,PEOPLE,ROLES,TEXT} from '../content/credits';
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
    {final&&<Finale quiet={quiet} version={version}/>}
  </section>;
}

/** The end, like the About window of a Mac app: icon, name, version, who did what, and the
 *  open source inside, each part rising a moment after the one above. */
function Finale({quiet,version}:{quiet:boolean;version:string}){
  const rise=(i:number)=>quiet?{initial:false as const}:{initial:{opacity:0,y:14,filter:'blur(6px)'},animate:{opacity:1,y:0,filter:'blur(0px)'},transition:{type:'spring' as const,stiffness:170,damping:24,delay:.12+i*.09}};
  return <div className="cr-finale">
    <motion.div className="cr-icon" {...(quiet?{initial:false as const}:{initial:{opacity:0,scale:.6,rotate:-8},animate:{opacity:1,scale:1,rotate:0},transition:{type:'spring',stiffness:200,damping:16}})}><NexusLogoMark size={quiet?64:104}/></motion.div>
    <motion.h2 {...rise(1)}>{TEXT.title}</motion.h2>
    <motion.p className="cr-ver" {...rise(2)}>{version?`Version ${version}`:'\u00a0'}<span>{TEXT.madeBy}</span></motion.p>
    <motion.dl className="cr-list" {...rise(3)}>
      {ROLES.map(r=><div key={r.role}><dt>{r.role}</dt><dd>{r.who.map(w=>PEOPLE[w].name).join(r.together?' × ':', ')}</dd></div>)}
    </motion.dl>
    <motion.section className="cr-oss" aria-label="Open source" {...rise(4)}>
      <h3>Built with open source</h3>
      <ul>{OPEN_SOURCE.map((o,i)=><motion.li key={o.name} {...(quiet?{initial:false as const}:{initial:{opacity:0,y:8},animate:{opacity:1,y:0},transition:{duration:.35,delay:.55+i*.035}})}><b>{o.name}</b><span>{o.does}</span><small>{o.license}</small></motion.li>)}</ul>
    </motion.section>
    <motion.small className="cr-copy" {...rise(6)}>{TEXT.copyright} Thank you to everyone who builds open source.</motion.small>
  </div>;
}
