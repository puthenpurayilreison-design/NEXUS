import { launch, BASE, setTheme } from './lib.mjs';
const [tm='nexus-dark', out='s/scenes.png', ...list] = process.argv.slice(2);
const [t,m]=tm.split('-'); await setTheme(t,m);
const ids = list.length ? list : ['jellyfish','sun','moon','planets','butterflies','nebula','aurora','stardust','lifeforms','koi','whale','starlings','forest','crystal'];
const b = await launch(); const shots=[];
for (const id of ids) { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); const errs=[]; p.on('console', x=>{ if(x.type()==='error'||/THREE|shader|WebGLProgram/i.test(x.text())) errs.push(x.text().slice(0,300)); });
  await p.addInitScript((sc) => { localStorage.setItem('nexus.livingart.v1', JSON.stringify({ scene: sc })); }, id);
  await p.goto(BASE + '/#home'); await p.waitForTimeout(6500);
  const el = p.locator('[data-testid="home-widget-art"]'); const f=`s/sc-${id}.png`; await el.screenshot({ path: f }); const d = await p.evaluate(()=>{const x=window.__NEXUS_LA_DEBUG;return x&&{s:x.scene,r:x.renderer,fps:x.fps,e:x.frameErrors,le:x.lastFrameError}}); console.log(id, JSON.stringify(d), errs.slice(0,2).join(' | ')); shots.push(f); await ctx.close(); }
await b.close();
const { execSync } = await import('child_process'); execSync(`montage ${shots.join(' ')} -tile ${Math.min(5,shots.length)}x -geometry +8+8 -background '#0a0f1e' ${out}`);
