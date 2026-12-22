/** The words of the credits, over the flight through space (tool3d/cosmos.ts). Each movement has an end. */
import React from 'react';
import {motion} from 'framer-motion';
import {NexusLogoMark} from './GlassUI';
import {Face} from './CreditsFace';
import {OPEN_SOURCE,PEOPLE,ROLES,TEXT} from '../content/credits';
export const ACTS=['name','pair','assistants','cast'] as const;
export type Act=(typeof ACTS)[number];

/** Words come out of the depth one after the other, and stand sharp. */
const Words:React.FC<{text:string;quiet:boolean;delay?:number}>=({text,quiet,delay=0})=><>{text.split(' ').map((w,i)=><React.Fragment key={i}>{i>0&&' '}<motion.span style={{display:'inline-block'}} {...(quiet?{initial:false as const}:{initial:{opacity:0,scale:2.1,y:26,filter:'blur(16px)'},animate:{opacity:1,scale:1,y:0,filter:'blur(0px)'},transition:{duration:.95,delay:delay+i*.11,ease:[.16,1,.3,1]}})}>{w}</motion.span></React.Fragment>)}</>;

/** What each part of the flight is, in space. */
const NOTE:Record<Act,string>={name:'The star everything turns around',pair:'Two worlds, one orbit',assistants:'Three moons that lit the way',cast:''};

export function CreditsShow({act,quiet,version}:{act:Act;quiet:boolean;version:string}){
  const final=act==='cast',rows=quiet?ROLES:final?[]:[ROLES[ACTS.indexOf(act)]];
  // The camera needs a moment to get there.
  const wait=act==='name'?.5:1.35;
  return <section className="cr-sequence" data-final={final||undefined} aria-live="polite" data-testid={final?'about-credits-section':act==='pair'?'credits-pair':undefined}>
    {rows.map(r=><div className="cr-role" key={r.role} data-testid={`credit-row-${ROLES.indexOf(r)+1}`}>
      {!quiet&&<motion.p className="cr-note" initial={{opacity:0,letterSpacing:'0.5em'}} animate={{opacity:1,letterSpacing:'0.02em'}} transition={{duration:1.3,delay:wait-.1,ease:[.16,1,.3,1]}}>{NOTE[act]}</motion.p>}
      <h2><Words text={r.role} quiet={quiet} delay={wait}/></h2>
      <div className="cr-people">{r.who.map((w,k)=><React.Fragment key={w}>
        {r.together&&k===1&&<span aria-hidden="true" className="cr-join"><motion.i initial={quiet?false:{scaleX:0}} animate={{scaleX:1}} transition={{duration:quiet?0:.7,delay:quiet?0:wait+.75,ease:[.16,1,.3,1]}}/><motion.em initial={quiet?false:{opacity:0,rotate:-180,scale:.2}} animate={{opacity:1,rotate:0,scale:1}} transition={{duration:quiet?0:.7,delay:quiet?0:wait+1.05,ease:[.16,1,.3,1]}}>×</motion.em></span>}
        <motion.div className="cr-person" initial={quiet?false:{opacity:0,x:r.together?(k?170:-170):0,y:r.together?0:70,scale:.35,filter:'blur(10px)'}} animate={{opacity:1,x:0,y:0,scale:1,filter:'blur(0px)'}} transition={quiet?{duration:0}:{type:'spring',stiffness:92,damping:15,delay:wait+.35+k*.16}}>
          <span className="cr-orbit">{!quiet&&<svg viewBox="0 0 120 120" aria-hidden="true"><motion.circle cx="60" cy="60" r="56" initial={{pathLength:0,rotate:-90,opacity:0}} animate={{pathLength:1,rotate:200,opacity:1}} transition={{duration:2.1,delay:wait+.55+k*.16,ease:[.16,1,.3,1]}}/><motion.g style={{transformOrigin:'60px 60px'}} initial={{rotate:-90,opacity:0}} animate={{rotate:560,opacity:1}} transition={{duration:4.4,delay:wait+.6+k*.16,ease:[.12,.8,.25,1]}}><circle className="cr-sat" cx="60" cy="4" r="3.4"/></motion.g></svg>}<Face who={w}/></span>
          <b>{PEOPLE[w].name}</b></motion.div>
      </React.Fragment>)}</div>
    </div>)}
    {final&&<Finale quiet={quiet} version={version}/>}
  </section>;
}

/** The end, in front of the galaxy: icon, name, version, who did what, and the open source inside. */
function Finale({quiet,version}:{quiet:boolean;version:string}){
  const rise=(i:number)=>quiet?{initial:false as const}:{initial:{opacity:0,y:34,scale:.96,filter:'blur(10px)'},animate:{opacity:1,y:0,scale:1,filter:'blur(0px)'},transition:{type:'spring' as const,stiffness:110,damping:20,delay:1.25+i*.13}};
  return <div className="cr-finale">
    <motion.div className="cr-icon" {...(quiet?{initial:false as const}:{initial:{opacity:0,scale:5,filter:'blur(24px)'},animate:{opacity:1,scale:1,filter:'blur(0px)'},transition:{duration:1.5,delay:.75,ease:[.16,1,.3,1]}})}><NexusLogoMark size={quiet?64:104}/></motion.div>
    <h2><Words text={TEXT.title} quiet={quiet} delay={1.25}/></h2>
    <motion.p className="cr-ver" {...rise(2)}>{version?`Version ${version}`:'\u00a0'}<span>{TEXT.madeBy}</span></motion.p>
    <motion.dl className="cr-list" {...rise(3)}>
      {ROLES.map(r=><div key={r.role}><dt>{r.role}</dt><dd>{r.who.map(w=>PEOPLE[w].name).join(r.together?' × ':', ')}</dd></div>)}
    </motion.dl>
    <motion.section className="cr-oss" aria-label="Open source" {...rise(4)}>
      <h3>Built with open source</h3>
      <ul>{OPEN_SOURCE.map((o,i)=><motion.li key={o.name} {...(quiet?{initial:false as const}:{initial:{opacity:0,y:22,scale:.9},animate:{opacity:1,y:0,scale:1},transition:{type:'spring',stiffness:160,damping:20,delay:1.9+i*.05}})}><b>{o.name}</b><span>{o.does}</span><small>{o.license}</small></motion.li>)}</ul>
    </motion.section>
    <motion.small className="cr-copy" {...rise(7)}>{TEXT.copyright} Thank you to everyone who builds open source.</motion.small>
  </div>;
}
