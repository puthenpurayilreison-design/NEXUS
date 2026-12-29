// Verify the editorial sequence, keyboard controls and actual visible dimensions of the original logos.
import assert from 'node:assert/strict';import fs from 'node:fs';import {launch,BASE,setTheme,rpc} from './lib.mjs';
const [tm='glassmorphism-dark',wh='1280x800',prefix='credits']=process.argv.slice(2);const [theme,mode]=tm.split('-'),[width,height]=wh.split('x').map(Number);fs.mkdirSync('s43',{recursive:true});
const b=await launch();let n=0;const ok=(v,s)=>{assert.ok(v,s);n++};
try{
  await setTheme(theme,mode,{reduced_motion:false,motion_enabled:true});const ctx=await b.newContext({viewport:{width,height}}),p=await ctx.newPage(),t=id=>p.getByTestId(id);const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await p.goto(BASE+'/#settings');await t('settings-section-about').click();await t('settings-open-credits-btn').click();
  await t('credit-row-1').waitFor();ok(await t('credit-row-1').getByRole('heading').innerText()==='Idea and direction','first role');
  await p.keyboard.press('ArrowRight');await t('credits-pair').waitFor();ok(await t('credits-pair').locator('.cr-person b').allTextContents().then(x=>x.join('|')==='Arena AI|Claude|Muse'),'pair in order');
  await p.keyboard.press('ArrowLeft');await t('credit-row-1').waitFor();await t('credits-act-assistants').click();await t('credit-row-3').waitFor();
  await t('about-credits-section').waitFor({timeout:20000});ok(await t('about-credits-section').getByRole('heading',{name:'NEXUS'}).isVisible(),'plays to finale');
  await p.mouse.move(0,0);await p.waitForFunction(()=>document.querySelector('.cr')?.getAnimations({subtree:true}).every(a=>a.playState!=='running'));
  await p.getByRole('button',{name:'Play again'}).click();await t('credit-row-1').waitFor();await p.keyboard.press('Escape');await t('nexus-about-modal').waitFor({state:'detached'});ok(await t('settings-about-card').isVisible(),'Escape restores settings');
  await t('settings-section-look').click();await t('settings-reduced-motion').click({force:true});await t('settings-section-about').click();await t('settings-open-credits-btn').click();await t('about-credits-section').waitFor();
  const rows=p.locator('[data-testid^="credit-row-"]');if(process.env.DBG)console.log(await rows.count(),await p.locator('.cr').innerText(),await p.evaluate(()=>document.documentElement.dataset.userMotionOff));ok(await rows.count()===3,'exactly three roles');
  for(const [i,[role,names]] of [['Idea and direction','Reison'],['Design and code','Arena AI|Claude|Muse'],['Assistants','ChatGPT|Gemini|Grok AI']].entries()){
    const row=rows.nth(i);ok(await row.getByRole('heading').innerText()===role,'role '+role);ok((await row.locator('.cr-person b').allTextContents()).join('|')===names,'people '+role);ok(new Set(await row.locator('.cr-person').evaluateAll(e=>e.map(x=>Math.round(x.getBoundingClientRect().top)))).size===1,'on one line '+role);
  }
  const metrics=await p.locator('.cr-tile img').evaluateAll(async images=>Promise.all(images.map(async im=>{
    await im.decode();const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);const {data}=ctx.getImageData(0,0,c.width,c.height);let x0=c.width,y0=c.height,x1=0,y1=0;for(let i=3;i<data.length;i+=4){if(!data[i])continue;const idx=(i-3)/4,x=idx%c.width,y=Math.floor(idx/c.width);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
    const r=im.getBoundingClientRect(),w=r.width*(x1-x0+1)/c.width,h=r.height*(y1-y0+1)/c.height;return {ratio:(r.width/r.height)/(c.width/c.height),weight:w/h>1.18?Math.sqrt(w*h):h};})));
  for(const m of metrics){ok(Math.abs(m.ratio-1)<.01,'natural aspect ratio');ok(Math.abs(m.weight/metrics[1].weight-1)<=.06,'optical height/area within six percent');}
  ok(!await p.locator('.cr canvas').count(),'no idle rendering');await p.screenshot({path:`s43/${prefix}-roles.jpg`,quality:82});await t('nexus-about-close-btn').click();assert.deepEqual(errors,[]);console.log(`${n} ok, 0 failed`);
}finally{await b.close();await rpc('settings_reset');}
