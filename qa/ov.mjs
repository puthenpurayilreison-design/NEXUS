import { rpc } from './lib.mjs';
const o = await rpc('dashboard_overview');
const trim = (v, d = 0) => Array.isArray(v) ? (v.length ? [trim(v[0], d + 1), `…×${v.length}`] : []) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, d + 1)])) : v;
console.log(JSON.stringify(trim(o), null, 1));
const t = Date.now(); for (let i = 0; i < 5; i++) await rpc('dashboard_overview'); console.log('avg ms', (Date.now() - t) / 5);
