// A pretend Ollama for the tests: it answers slowly, like a real model, and gets
// stuck in its thinking on an exam, like a 9B model did. PORT, default 11500.
import { createServer } from 'http';
const MODEL = { name: 'qwen3.5:9b', model: 'qwen3.5:9b', digest: 'sha256:1', size: 6_600_000_000, modified_at: '2026-12-07T12:00:00Z', details: { family: 'qwen35', parameter_size: '9B', quantization_level: 'Q4_K_M' } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const EXAM = '1. −1534952971\n2. 225 €\n3. Mente Carla\n4. Parola al contrario: orebberelotorra, 4 "r"\n5. Non esiste un premio Nobel per la matematica.';
const IDEAS = '### Quattro giorni a Lisbona\n\n**Giorno 1.** Alfama a piedi, poi il tram 28 verso sera.\n\n**Giorno 2.** Belém: la torre, il monastero, i pastéis ancora caldi.\n\n| Cosa | Quanto |\n|---|---|\n| Tram, un giorno | 6,80 € |\n| Museo | 12 € |\n\n```python\nspesa = 6.80 + 12\nprint(round(spesa, 2))\n```\n\nVuoi che lo adatti a un budget preciso?';
createServer(async (q, r) => {
  let body = ''; for await (const c of q) body += c;
  const json = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
  if (q.url === '/api/version') return json({ version: '0.35.1' });
  if (q.url === '/api/ps') return json({ models: [{ name: MODEL.name, size_vram: 6_400_000_000, expires_at: '2030-01-01T00:00:00Z' }] });
  if (q.url === '/api/tags') return json({ models: [MODEL] });
  if (q.url === '/api/show') return json({ capabilities: ['completion', 'vision', 'thinking'], model_info: { 'qwen35.context_length': 131072 } });
  if (q.url !== '/api/chat') { r.statusCode = 404; return r.end(); }
  const ask = JSON.parse(body); const text = ask.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
  r.setHeader('content-type', 'application/x-ndjson');
  let gone = false; r.on('close', () => { gone = true; });
  const send = (m, rest = {}) => r.write(JSON.stringify({ message: { role: 'assistant', content: '', ...m }, done: false, ...rest }) + '\n');
  const pace = Number(process.env.PACE ?? 14);
  const exam = /\n2\./.test(text);
  if (ask.think) {
    for (const w of (exam ? 'Prima la moltiplicazione, poi la potenza. '.repeat(3) : 'Vediamo cosa serve davvero: pochi giorni, posti vicini tra loro, e qualche prezzo. ').split(/(?<= )/)) { if (gone) return; send({ thinking: w }); await wait(pace); }
    if (exam) for (let i = 0; i < 4000 && !gone; i += 1) { send({ thinking: 'Wait, the 2019 Nobel Prize in Physics was James Peebles (2019). ' }); if (i % 20 === 0) await wait(pace); }
    if (gone) return;
  }
  for (const w of (exam ? EXAM : IDEAS).split(/(?<=[ \n])/)) { if (gone) return; send({ content: w }); await wait(pace); }
  send({}, { done: true, done_reason: 'stop', eval_count: 210, eval_duration: 5_000_000_000, prompt_eval_count: 60 });
  r.end();
}).listen(Number(process.env.PORT ?? 11500), '127.0.0.1');
