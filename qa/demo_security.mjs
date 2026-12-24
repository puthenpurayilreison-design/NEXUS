// The answers of NEXUS Security for the demo, asked once of the real engine with the files of files.mjs, whose data belong to
// nobody. Again after a change of the engine:  NEXUS_WEB_TEST=127.0.0.1:4197 … nexus-host, then  BASE=… node demo_security.mjs
import fs from 'fs';
import { BASE, launch, rpc, soon } from './lib.mjs';
import { make } from './files.mjs';
import { start } from './mock_map.mjs';
const mock = await start(), b = await launch(), p = await b.newPage();
await p.goto('about:blank');
const files = await make(p), out = { ones: {}, pictures: {} };
await rpc('inspect_remove', { ids: [] }); await rpc('inspect_forget', { ids: [] });
for (const n of ['mare.jpg', 'tesina.docx', 'luna.png', 'appunti.txt']) {
  const r = await (await fetch(`${BASE}/api/upload?filename=${encodeURIComponent(n)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: files[n] })).json();
  await rpc('inspect_add', { files: [{ staged_path: r.data.staged_path, name: n, modified: Date.UTC(2026, 11, 20, 9, 30) }] });
}
const calm = () => soon(async () => (await rpc('inspect_state')).busy === 0, 60000);
await calm();
const ids = Object.fromEntries((await rpc('inspect_state')).items.map((i) => [i.name, i.id]));
await rpc('inspect_take', { ids: Object.values(ids) }); await rpc('inspect_check', { ids: Object.values(ids) }); await rpc('inspect_clean', { ids: [ids['mare.jpg']], remove: ['location', 'device', 'author', 'time', 'identifier', 'thumbnail', 'software', 'camera', 'comment', 'document', 'hidden'], neutral: false });
await rpc('inspect_visit', { urls: 'http://127.0.0.1:4197/old' });
await calm();
out.words = await rpc('inspect_words', { text: 'Certainly! Here is a revised version of your text. As an AI language model, I cannot visit the beach myself, but I can describe it. Let me know if you would like me to change it.' });
let text = JSON.stringify({ ...out, state: await rpc('inspect_state'), ones: Object.fromEntries(await Promise.all(Object.values(ids).map(async (i) => [i, await rpc('inspect_one', { id: i })]))), page: await rpc('inspect_page', { id: (await rpc('inspect_state')).visits[0].id }) });
const o = JSON.parse(text);
for (const n of ['mare.jpg', 'luna.png']) o.pictures[ids[n]] = (await rpc('inspect_picture', { id: ids[n], size: 480 })).url;
// Names instead of numbers, and no folder of this computer.
text = JSON.stringify(o);
Object.entries(ids).forEach(([n, i], k) => { text = text.replaceAll(i, `demo${k + 1}`); });
text = text.replaceAll('http://127.0.0.1:4197', 'https://forno-rossi.example').replace(/"path":"[^"]*?([^"/\\]+)"/g, (_, f) => `"path":"C:\\\\NEXUS Security\\\\Clean\\\\${f}"`);
fs.writeFileSync(new URL('./demo_security.json', import.meta.url), text);
console.log(`${(text.length / 1024).toFixed(0)} KB`, ids); await b.close(); mock.stop();
