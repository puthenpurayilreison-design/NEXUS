import { rpc, BASE } from './lib.mjs';
import fs from 'fs';
const S='http://127.0.0.1:8899', T='http://127.0.0.1:8898';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const ok=(c,m,x)=>{ if(c){pass++;console.log('  ok  '+m)} else {fail++;console.log('  FAIL '+m+(x!==undefined?' -> '+JSON.stringify(x).slice(0,500):''))} };
const wait=async(id,ms=60000)=>{ const t=Date.now(); const seen=[]; for(;;){ const h=(await rpc('media_history')).find(e=>e.id===id); if(!h) return {gone:true,seen}; const k=h.status+':'+(h.phase||'')+(h.total_bytes?':'+Math.round(h.progress_pct):''); if(seen.at(-1)!==k) seen.push(k); if(!['queued','downloading'].includes(h.status)) return {...h,seen}; if(Date.now()-t>ms) return {...h,timeout:true,seen}; await sleep(8);} };
const dl=async(a)=>(await rpc('media_download',{extract_audio:false,...a}));
const st=await rpc('settings_get'); await rpc('settings_save',{...st,media_dir:'/home/claude/qa/mdata/Nexus-Videos',max_simultaneous_downloads:2,speed_limit_kbps:0});
console.log('engine',JSON.stringify(await rpc('media_engine_status'))); await sleep(1500); const es=await rpc('media_engine_status'); ok(es.ytdlp_version&&es.ffmpeg_version,'engine versions are read',es);

console.log('# DASH (picture and sound apart)');
let m=await rpc('media_inspect',{url:S+'/man.mpd'}); console.log('   ',m.platform,'|',m.title,'|',m.formats.map(f=>`${f.id}:${f.quality}:${f.label}:${f.vcodec||''}:${f.filesize_bytes||''}${f.size_is_estimate?'~':''}`).join(' ; '));
ok(m.formats.some(f=>f.id==='res-720')&&m.formats.some(f=>f.id==='res-360'),'real tiers 720 and 360 only',m.formats.map(f=>f.id)); ok(!m.formats.some(f=>f.id==='res-1080'),'no invented 1080p');
let [e]=await dl({source_url:S+'/man.mpd',format_id:'res-360'}); let r=await wait(e.id); console.log('   ',r.seen.join(' '),'|',r.stream_info,'|',r.output_path,r.size_bytes);
ok(r.status==='completed','DASH 360p completes',r.error_msg); ok(/640 × 360/.test(r.stream_info||''),'the saved picture is really 360p',r.stream_info); ok(r.seen.some(s=>s.includes('merging')),'the merge step is visible',r.seen); ok(r.quality==='360p','library quality is the real one',r.quality);
await sleep(1500); r=(await rpc('media_history')).find(x=>x.id===r.id); ok(r.cover_path&&fs.existsSync(r.cover_path),'a cover exists even without a thumbnail',r.cover_path); ok(r.duration_secs===12,'duration read from the file',r.duration_secs);
[e]=await dl({source_url:S+'/man.mpd'}); r=await wait(e.id); ok(r.quality==='720p'&&/1280 × 720/.test(r.stream_info),'best = 720p',[r.quality,r.stream_info]);

console.log('# page with one video (JSON-LD)');
m=await rpc('media_inspect',{url:S+'/page.html'}); console.log('   ',m.platform,'|',m.title,'|',m.author,'|',m.duration_secs,'|',m.formats.map(f=>f.id+':'+f.quality).join(' ; '));
ok(m.title==='Tramonto a Ravenna','the engine reads the page',m.title);
[e]=await dl({source_url:S+'/page.html'}); r=await wait(e.id); console.log('   ',r.seen.join(' '),r.output_path); ok(r.status==='completed'&&r.output_path.endsWith('/Tramonto a Ravenna.mp4'),'readable file name',r.output_path||r.error_msg);
console.log('# audio with tags and cover');
[e]=await dl({source_url:S+'/song.html',format_id:'audio-mp3',extract_audio:true,audio_format:'mp3'}); r=await wait(e.id); console.log('   ',r.seen.join(' '),r.output_path,r.error_msg||''); ok(r.status==='completed'&&r.output_path.endsWith('Canzone- però - live.mp3'),'mp3 saved',r.output_path||r.error_msg);
fs.writeFileSync('/home/claude/qa/last_mp3.txt',r.output_path||'');
[e]=await dl({source_url:S+'/song.html',format_id:'audio-m4a',extract_audio:true,audio_format:'m4a'}); r=await wait(e.id); ok(r.status==='completed'&&r.output_path.endsWith('.m4a'),'m4a saved',r.output_path||r.error_msg);
[e]=await dl({source_url:S+'/song.html',format_id:'audio-wav',extract_audio:true,audio_format:'wav'}); r=await wait(e.id); ok(r.status==='completed'&&r.output_path.endsWith('.wav'),'wav saved',r.output_path||r.error_msg);

console.log('# direct files');
m=await rpc('media_inspect',{url:S+'/Il%20mio%20video%20%C3%A8%20qui.mp4'}); ok(m.title==='Il mio video è qui.mp4','decoded title',m.title);
[e]=await dl({source_url:m.source_url}); r=await wait(e.id); console.log('   ',r.seen.join(' '),r.output_path); ok(r.status==='completed'&&r.output_path.endsWith('/Il mio video è qui.mp4'),'direct file keeps its name',r.output_path||r.error_msg);
[e]=await dl({source_url:m.source_url,format_id:'extract-mp3',extract_audio:true,audio_format:'mp3'}); r=await wait(e.id); console.log('   ',r.seen.join(' '),r.output_path); ok(r.status==='completed'&&r.output_path.endsWith('/Il mio video è qui.mp3')&&/MP3, 320 kbps/.test(r.stream_info),'sound extracted from a direct video',[r.output_path,r.stream_info,r.error_msg]);
const dir=fs.readdirSync('/home/claude/qa/mdata/Nexus-Videos'); console.log('    folder:',dir.join(' | ')); ok(!dir.some(f=>/qui_1\.mp4$/.test(f)),'the intermediate video is gone'); ok(!dir.includes('.staging'),'no staging folder left');
console.log('# og:video and player pages');
m=await rpc('media_inspect',{url:S+'/og.html'}); console.log('   ',m.platform,m.title,m.formats.map(f=>f.id+':'+f.quality).join(' ; ')); ok(m.formats.length>0,'og:video page offers the file');
m=await rpc('media_inspect',{url:S+'/player.html'}).catch(e=>({err:String(e)})); ok(!(m.formats||[]).some(f=>!f.is_image&&f.direct_url),'an embedded player is not offered as a file',m); console.log('   ',m.restriction_notice||m.err);
console.log('# list');
m=await rpc('media_inspect',{url:S+'/list.html'}); ok(m.collection_items.length===2,'list items'); let es2=await dl({source_url:S+'/list.html',selected_collection_indices:[0,1]}); ok(es2.length===2,'two rows'); for(const x of es2){const q=await wait(x.id); ok(q.status==='completed','  '+q.title+' '+q.output_path,q.error_msg)}

console.log('# cancel, retry, queue');
m=await rpc('media_inspect',{url:T+'/slow/300/clip720.mp4'}); [e]=await dl({source_url:T+'/slow/300/clip720.mp4'}); await sleep(2500); let a=await rpc('media_activity'); console.log('    live:',JSON.stringify(a.active.map(x=>[x.phase,Math.round(x.progress_pct),x.downloaded_bytes,x.total_bytes,x.speed_bps,x.eta_secs]))); ok(a.active.length===1&&a.active[0].progress_pct>2&&a.active[0].speed_bps>1e5,'measured speed and percentage',a.active);
let act=await rpc('activity'); ok(act.items.length===1&&act.items[0].module==='media','activity shows the job once',act.items);
await rpc('media_cancel',{id:e.id}); r=await wait(e.id,8000); ok(r.status==='cancelled','direct download cancelled',r); ok(!fs.readdirSync('/home/claude/qa/mdata/Nexus-Videos').some(f=>f.endsWith('.part')),'no partial left');
// engine job through the throttled server
const ids=[]; for(let i=0;i<4;i++){ const u=T+'/slow/150/man.mpd?n='+i; const [x]=await dl({source_url:u,format_id:'best-mp4'}); ids.push(x.id);} await sleep(3500); a=await rpc('media_activity'); console.log('    states:',a.active.map(x=>x.status+':'+x.phase+':'+Math.round(x.progress_pct)).join(' ')); ok(a.active.filter(x=>x.status==='downloading').length===2&&a.active.filter(x=>x.status==='queued').length===2,'only two run at once',a.active.map(x=>x.status));
const ps=()=>fs.readdirSync('/proc').filter(p=>/^\d+$/.test(p)).map(p=>{try{return fs.readFileSync(`/proc/${p}/cmdline`,'utf8').replace(/\0/g,' ')}catch{return ''}}).filter(c=>/yt-dlp/.test(c)&&/NEXUS_PROG/.test(c)&&!/^(\/bin\/)?(bash|sh|timeout|node) /.test(c)).length;
ok(ps()===2,'two engine processes',ps());
await rpc('media_cancel',{id:ids[0]}); r=await wait(ids[0],6000); ok(r.status==='cancelled','running engine job cancelled',r.status); await sleep(900); a=await rpc('media_activity'); ok(a.active.filter(x=>x.status==='downloading').length===2,'the next one starts',a.active.map(x=>x.status)); ok(ps()===2,'no orphan process',ps());
await rpc('media_cancel',{all:true}); await sleep(1200); ok(ps()===0,'cancel all stops every process',ps()); a=await rpc('media_activity'); ok(a.active.length===0,'nothing active');
const back=await rpc('media_retry',{id:e.id}); ok(back.status==='queued','retry answers at once',back.status); await sleep(1500); await rpc('media_cancel',{id:e.id}); await wait(e.id,6000);
[e]=await dl({source_url:S+'/clip360.mp4'}); r=await wait(e.id); fs.unlinkSync(r.output_path); let h=(await rpc('media_history')).find(x=>x.id===e.id); ok(h.file_missing===true,'a deleted file is noticed'); await rpc('media_retry',{id:e.id}); r=await wait(e.id); ok(r.status==='completed'&&fs.existsSync(r.output_path),'download again works',r);
const more=await rpc('media_retry',{id:e.id}); const r2=await wait(more.id); h=(await rpc('media_history')).find(x=>x.id===e.id); ok(more.id!==e.id&&r2.status==='completed'&&r2.output_path!==r.output_path&&fs.existsSync(r2.output_path)&&h?.output_path===r.output_path&&fs.existsSync(r.output_path),'a file that is there keeps its place in the list when it is downloaded again',[more.id===e.id,r2,h?.output_path]);

console.log('# batch');
let b=await rpc('media_batch_download',{urls:[S+'/clip360.mp4','nonsense',S+'/missing.mp4',S+'/page.html'],extract_audio:false}); ok(b.queued.length===3&&b.errors.length===1,'batch answers at once',[b.queued.length,b.errors]); for(const q of b.queued){const x=await wait(q.id); console.log('    ',x.status,'|',x.title,'|',x.quality,'|',x.error_msg||x.output_path)}
h=await rpc('media_history'); ok(h.find(x=>x.id===b.queued[1].id).status==='failed','a wrong link fails alone'); ok(h.find(x=>x.id===b.queued[2].id).title==='Tramonto a Ravenna','titles are filled in');
console.log('# remove and clear');
const vict=h.find(x=>x.status==='completed'&&x.cover_path); let rm=await rpc('media_remove',{id:vict.id,delete_file:true}); ok(rm.file_deleted&&!fs.existsSync(vict.output_path)&&!fs.existsSync(vict.cover_path),'row, file and cover removed',rm);
[e]=await dl({source_url:T+'/slow/200/clip720.mp4'}); await sleep(600); const n=await rpc('media_clear_history'); h=await rpc('media_history'); ok(h.length===1&&h[0].id===e.id,'clear keeps the running one',[n,h.length]); await rpc('media_cancel',{all:true}); await sleep(700);
const set=await rpc('activity',{watch:[e.id,'zzz']}); ok(set.settled.length===2&&set.settled[0].status==='cancelled'&&set.settled[1].status==='removed','settled states',set.settled);
console.log('# speed limit'); await rpc('settings_save',{...(await rpc('settings_get')),speed_limit_kbps:400}); [e]=await dl({source_url:S+'/man.mpd',format_id:'best-mp4'}); const t0=Date.now(); await sleep(3000); a=await rpc('media_activity'); console.log('    speed',a.active[0]&&Math.round((a.active[0].speed_bps||0)/1024)+' KB/s'); ok(a.active[0]&&(a.active[0].speed_bps||0)<700*1024,'the limit reaches the engine',a.active[0]?.speed_bps); await rpc('media_cancel',{all:true}); await rpc('settings_save',{...(await rpc('settings_get')),speed_limit_kbps:0});
console.log('# picture limits'); [e]=await dl({source_url:S+'/scope1080.mp4'}); r=await wait(e.id); console.log('   ',r.quality,r.stream_info); ok(r.quality==='1080p'&&/1920 × 804/.test(r.stream_info),'a 1920x804 film is 1080p',[r.quality,r.stream_info]);
console.log('# failure text'); [e]=await dl({source_url:S+'/man.mpd'}).catch(x=>[{id:'x'}]);
console.log('# a video plays without stumbling, whatever the site sent');
{ const { execFileSync }=await import('node:child_process'); const look=(f)=>{ const j=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,pix_fmt,width,height:format=duration:packet=pts_time,stream_index','-of','json',f],{maxBuffer:5e7})); const v=j.streams.find(x=>x.codec_type==='video'), i=j.streams.indexOf(v); const t=j.packets.filter(x=>x.stream_index===i).map(x=>+x.pts_time).sort((x,y)=>x-y), g=t.slice(1).map((x,k)=>x-t[k]), m=[...g].sort((x,y)=>x-y)[g.length>>1]; return { codec:v.codec_name, pix:v.pix_fmt, size:`${v.width}x${v.height}`, sound:j.streams.some(x=>x.codec_type==='audio'), long:+j.format.duration, fps:Math.round(1/m), off:g.filter(x=>Math.abs(x-m)>m*0.34).length }; };
  for (const [file,size,fps] of [['tall_hevc.mp4','1080x1920',60],['tall_uneven.mp4','576x1024',30]]) { [e]=await dl({source_url:S+'/'+file}); r=await wait(e.id,120000); ok(r.status==='completed',`${file} completes`,r.error_msg); ok(r.seen.some(s=>s.includes('smoothing')),`${file}: it says that it makes it smooth`,r.seen); const f=look(r.output_path); console.log('   ',JSON.stringify(f)); ok(f.codec==='h264'&&f.pix==='yuv420p'&&f.size===size&&f.fps===fps&&f.off===0&&f.sound&&Math.abs(f.long-6)<0.3,`${file}: H.264, every picture at its beat, with its sound`,f); ok(/H\.264/.test(r.stream_info||''),'the library tells the new format',r.stream_info); ok(r.size_bytes===fs.statSync(r.output_path).size,'and the new size',r.size_bytes); }
  const plain=fs.readFileSync('/home/claude/qa/site/clip720.mp4'); [e]=await dl({source_url:S+'/clip720.mp4'}); r=await wait(e.id); ok(Buffer.compare(plain,fs.readFileSync(r.output_path))===0,'a good one is not touched: the same bytes'); ok(!fs.readdirSync('/home/claude/qa/mdata/Nexus-Videos').some(n=>n.includes('nexus-smooth')),'nothing is left lying around'); }
console.log(`\n${pass} ok, ${fail} failed`);
