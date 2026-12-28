// What NEXUS AI keeps on the page (api/aiService.ts), without a browser and without a model: answers that come late, a stop, a line that breaks,
// two settings changed at once.
//   node ai_store.mjs
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), front = process.env.NEXUS_FRONT ?? [here + '/../application/frontend', here + '/../../application/frontend'].find((d) => fs.existsSync(d + '/src/api/aiService.ts'));
const need = createRequire(front + '/package.json'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aistore-')), file = path.join(dir, 's.mjs');
await need('esbuild').build({ entryPoints: [front + '/src/api/aiService.ts'], bundle: true, format: 'esm', platform: 'neutral', mainFields: ['module', 'main'], outfile: file, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, logLevel: 'error', loader: { '.css': 'empty', '.webp': 'empty', '.svg': 'empty' } });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), page = new EventTarget();
Object.assign(globalThis, { window: Object.assign(page, { setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 4), cancelAnimationFrame: clearTimeout, location: { reload() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }) }), document: Object.assign(new EventTarget(), { documentElement: { dataset: {} }, createElement: () => ({ getContext: () => null, style: {} }) }), localStorage: { getItem: () => null, setItem() {} }, requestAnimationFrame: (f) => setTimeout(f, 4) });
let bad = 0, good = 0; const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', m, v ? '' : x); };

// A small engine: conversations on its "disk", answers as slow as asked for.
const disk = new Map(), slow = {}; let config = { routing_mode: 'manual', selected_model: 'qwen3.5:9b', temperature: 0.6, num_ctx: 8192, keep_alive: '10m', endpoint_url: 'http://localhost:11434', detail_level: 'standard' }, saves = 0, pipe = null;
const talk = (id, text) => disk.set(id, { id, title: id, pinned: false, messages: [{ id: `${id}-1`, role: 'user', content: 'ciao', thinking: '', status: 'completed' }, { id: `${id}-2`, role: 'assistant', content: text, thinking: '', status: 'completed' }] });
talk('A', 'A is here'); talk('B', 'B is here');
const list = () => [...disk.values()].map(({ messages: _m, ...c }) => ({ ...c, preview: '', model: '' }));
const answer = { ai_get_config: () => config, ai_list_conversations: list, ai_status: () => ({ connected: true, models: [{ name: 'qwen3.5:9b', capabilities: {} }], selected_model: 'qwen3.5:9b' }), ai_memory_list: () => [], ai_telemetry_summary: () => null, ai_get_conversation: (a) => structuredClone(disk.get(a.id)), ai_save_config: (a) => { saves += 1; config = { ...a }; return { ...config }; }, ai_cancel_stream: () => ({ ok: true }) };
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body);
  if (url.endsWith('/chat/stream')) {
    const id = b.conversation_id ?? 'new', c = disk.get(id) ?? { id, title: id, pinned: false, messages: [] }; disk.set(id, c); if (b.action === 'send') c.messages.push({ id: `${id}-q${c.messages.length}`, role: 'user', content: b.content, thinking: '', status: 'completed' });
    const m = b.action === 'continue' ? c.messages.find((x) => x.id === b.target_message_id) : { id: `${id}-a${c.messages.length}`, role: 'assistant', content: '', thinking: '', status: 'generating' }; m.status = 'generating'; if (!c.messages.includes(m)) c.messages.push(m);
    let send; const body = new ReadableStream({ start: (s) => { send = s; } }), enc = new TextEncoder(), say = (e) => send.enqueue(enc.encode(JSON.stringify(e) + '\n'));
    o.signal.addEventListener('abort', () => send.error(new DOMException('stopped', 'AbortError')));
    pipe = { m, meta: () => say({ type: 'meta', conversation_id: id, assistant_message_id: m.id }), word: (t, kept = true) => { if (kept) m.content += t; say({ type: 'token', delta: t }); }, done: () => { m.status = 'completed'; say({ type: 'done' }); send.close(); }, breaks: () => send.close() };
    return { ok: true, status: 200, body };
  }
  const data = answer[b.cmd]?.(b.args); await wait(slow[b.args.id] ?? slow[b.cmd] ?? 1); return { ok: true, status: 200, json: async () => ({ ok: true, data }) };
};
const { nexusAiStore: ai } = await import(pathToFileURL(file)); fs.rmSync(dir, { recursive: true });
const now = () => ai.getSnapshot(), last = () => now().activeConversation?.messages.at(-1);
await ai.ensureInitialized(); ok(now().activeConversationId === 'A', 'the first conversation is open');

// 1. two conversations pressed one after the other, the first one slower
slow.B = 60; const b = ai.selectConversation('B'); await wait(5); await ai.selectConversation('A'); await b; ok(now().activeConversation.id === 'A' && now().activeConversationId === 'A', 'the one pressed last stays open, also when the other one answers later', now().activeConversation.id);
slow.B = 60; const c = ai.selectConversation('B'); await wait(5); await ai.startNewConversation(); await c; ok(now().activeConversationId === null, 'a new conversation is not taken away by one that was still being read'); delete slow.B;

// 2. another conversation is read while the answer is being written: no word is missing after
await ai.selectConversation('A'); ai.setComposerText('racconta'); let run = ai.sendMessage(); await wait(5); pipe.meta(); await wait(12); pipe.word('uno '); await wait(12); ok(last().content === 'uno ' && last().status === 'generating', 'the first word is there', last().content);
await ai.selectConversation('B'); pipe.word('due '); pipe.word('tre ', false); await wait(12); ok(now().activeConversation.id === 'B', 'B stays open while A is written'); await ai.selectConversation('A'); ok(last().content === 'uno due tre ' && last().status === 'generating', 'back in A every word is there, also the one that is not on the disk yet', last().content);
pipe.word('quattro'); await wait(12); ok(last().content === 'uno due tre quattro', 'and it goes on', last().content); pipe.m.content = 'uno due tre quattro'; pipe.done(); await run; ok(last().status === 'completed' && !now().generating, 'done');

// 3. stopped by hand: it does not look as if it were still being written
ai.setComposerText('ancora'); run = ai.sendMessage(); await wait(5); pipe.meta(); await wait(12); pipe.word('meta '); pipe.word('frase', false); await wait(12); slow.A = 40; await ai.stopGeneration(); await run; await wait(60); delete slow.A;
ok(last().status === 'cancelled' && last().content === 'meta frase' && !now().generating, 'stopped: marked as stopped, with every word that was seen', JSON.stringify([last().status, last().content]));

// 4. "Go on from here" begins with what is there
run = ai.continueMessage(last().id); pipe.m.content = 'meta frase'; await wait(5); pipe.meta(); await wait(12); pipe.word(' intera'); await wait(12); ok(last().content === 'meta frase intera', 'gone on from: the old words and the new ones', last().content); pipe.done(); await run;

// 5. the words that are on the disk when it begins do not come twice
ai.setComposerText('di nuovo'); run = ai.sendMessage(); await wait(5); pipe.m.content = 'ciao '; pipe.meta(); await wait(12); pipe.word('ciao ', false); await wait(12); ok(last().content === 'ciao ', 'the first word is not written twice', last().content);

// 6. NEXUS is closed in the middle: what is there stays, and can be gone on from
pipe.breaks(); await run.catch(() => undefined); await wait(12); ok(last().status === 'interrupted' && !now().generating, 'a line that breaks leaves an unfinished answer, not one that is written for ever', last().status);

// 7. a new conversation opened before the first word: nobody is pulled back
await ai.selectConversation('A'); ai.setComposerText('via'); run = ai.sendMessage(); await wait(5); await ai.startNewConversation(); pipe.meta(); await wait(12); ok(now().activeConversationId === null, 'whoever has gone to a new conversation stays there'); pipe.done(); await run;

// 8. two settings changed quickly, one slower than the other, then one that cannot be saved
slow.ai_save_config = 30; const one = ai.updateConfig({ temperature: 1.1 }), two = ai.updateConfig({ num_ctx: 32768 }); ok(now().config.temperature === 1.1 && now().config.num_ctx === 32768, 'shown at once'); await Promise.all([one, two]); ok(config.temperature === 1.1 && config.num_ctx === 32768 && saves === 2, 'neither of the two is lost', JSON.stringify(config));
const good_ = answer.ai_save_config; answer.ai_save_config = () => { throw new Error('disk full'); }; await ai.updateConfig({ temperature: 0.2 }).catch(() => undefined); ok(now().config.temperature === 1.1, 'one that is not saved goes back to what it was', now().config.temperature); answer.ai_save_config = good_;

// 9. asking again and again (utils/poll.ts): one question at a time, nothing after the end, and once more for whoever asks while it asks
const two_ = path.join(os.tmpdir(), `poll-${process.pid}.mjs`); await need('esbuild').build({ entryPoints: [front + '/src/utils/poll.ts'], bundle: true, format: 'esm', outfile: two_, logLevel: 'error' }); const { poll, oneMore } = await import(pathToFileURL(two_)); fs.rmSync(two_);
let open = 0, most = 0, told = 0, n = 0; const end = poll(5, async () => { open += 1; most = Math.max(most, open); await wait(25); open -= 1; n += 1; if (n === 2) throw new Error('once'); return n; }, (x) => { told += 1; if (x === 4) end(); }); await wait(260); ok(most === 1 && told === 3 && n === 4, 'never two questions at a time, a lost answer is asked for again, and after the end nothing', JSON.stringify({ most, told, n }));
let late = 0; const stop = poll(5, async () => { await wait(30); return 1; }, () => { late += 1; }); await wait(15); stop(); await wait(60); ok(late === 0, 'an answer that was on its way when it ended is not told', late);
let reads = 0, value = 0, shown = 0; const again = oneMore(async () => { const v = value; reads += 1; await wait(20); shown = v; }); const first = again(); await wait(5); value = 7; await Promise.all([again(), again(), first]); ok(shown === 7 && reads === 2, 'asked for while it reads, it reads once more: what is shown is from after the press', JSON.stringify({ shown, reads })); await again(); ok(reads === 3, 'and later again as always');
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
