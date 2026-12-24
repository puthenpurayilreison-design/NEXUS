// A pretend Ollama for Study: it makes questions out of the notes it is given (and invents one, as models do), checks answers and explains.
import http from 'http';
const MODEL = { name: 'qwen3.5:9b', model: 'qwen3.5:9b', digest: 'sha256:1', size: 6_600_000_000, modified_at: '2026-12-07T12:00:00Z', details: { family: 'qwen35', parameter_size: '9B', quantization_level: 'Q4_K_M' } };
export async function start(port = 0) {
  const s = { calls: 0, slow: 0, down: false };
  const server = http.createServer(async (q, r) => {
    let body = ''; for await (const c of q) body += c;
    const json = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
    if (s.down) { r.statusCode = 500; return r.end('{}'); }
    if (q.url === '/api/version') return json({ version: '0.35.1' });
    if (q.url === '/api/ps') return json({ models: [] });
    if (q.url === '/api/tags') return json({ models: [MODEL] });
    if (q.url === '/api/show') return json({ capabilities: ['completion', 'thinking'], model_info: { 'qwen35.context_length': 131072 } });
    if (q.url !== '/api/chat') { r.statusCode = 404; return r.end(); }
    const ask = JSON.parse(body), system = ask.messages[0].content, user = ask.messages.at(-1).content;
    s.calls += 1;
    if (ask.stream !== false) { // the chat
      r.setHeader('content-type', 'application/x-ndjson');
      r.write(JSON.stringify({ message: { role: 'assistant', content: '## Il pallet\n\nÈ una **piattaforma** su cui si appoggia la merce.\n\n| Tipo | Misura |\n|---|---|\n| EUR | 800 × 1200 mm |\n' }, done: false }) + '\n');
      return r.end(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: 20, eval_duration: 1e9 }) + '\n');
    }
    if (s.slow) await new Promise((d) => setTimeout(d, s.slow));
    const say = (o) => json({ message: { role: 'assistant', content: JSON.stringify(o) }, done: true });
    if (system.includes('kind and fair teacher')) {
      const right = /RIGHT ANSWER: (.*)/.exec(user)[1].toLowerCase(), mine = user.split('"""')[1].trim().toLowerCase(), hit = right.split(/\W+/).filter((w) => w.length > 4 && mine.includes(w)).length;
      return say(hit >= 2 ? { verdict: 'right', say: 'Hai colto il punto.' } : hit ? { verdict: 'partly', say: 'Ci sei quasi: manca una parte.' } : { verdict: 'wrong', say: 'Non è questo.' });
    }
    if (system.includes('did not understand')) return say({ simple: 'Pensa a uno scaffale con le ruote: lo riempi una volta e lo sposti tutto insieme.' });
    if (system.includes('about one subject')) return say({ cards: Array.from({ length: 8 }, (_, i) => ({ question: `Domanda numero ${s.calls * 10 + i} sul tema scelto?`, answer: `Risposta numero ${s.calls * 10 + i}`, simple: 'Detto in modo facile.', quote: '' })) });
    const notes = user.split('"""')[1] ?? '';
    const cards = notes.split(/(?<=[.!?])\s+|\n+/).filter((l) => / è /.test(l)).slice(0, 8).map((l) => ({ question: `Che cos'è ${l.split(' è ')[0].trim().toLowerCase()}?`, answer: l.split(' è ')[1].trim(), simple: `In parole semplici: ${l.split(' è ')[1].trim().toLowerCase()}`, quote: l.trim() }));
    say({ cards: [...cards, { question: 'Chi ha inventato il container?', answer: 'Malcom McLean, nel 1956, negli Stati Uniti', simple: '', quote: 'Il container fu inventato da Malcom McLean.' }] });
  });
  await new Promise((d) => server.listen(port, '127.0.0.1', d));
  return Object.assign(s, { url: `http://127.0.0.1:${server.address().port}`, stop: () => { server.closeAllConnections(); server.close(); } });
}
if (process.argv[1]?.endsWith('mock_teacher.mjs')) console.log((await start(Number(process.env.PORT ?? 11500))).url);
