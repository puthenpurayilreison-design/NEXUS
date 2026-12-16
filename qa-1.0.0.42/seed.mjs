import { rpc } from './lib.mjs';
const s = await rpc('settings_get');
await rpc('settings_save', { ...s, download_dir: '/home/claude/qa/dl', media_dir: '/home/claude/qa/dl/Media', conversion_output_dir: '/home/claude/qa/conv', backup_dir: '/home/claude/qa/bak' });
console.log(JSON.stringify(await rpc('media_engine_status')));
