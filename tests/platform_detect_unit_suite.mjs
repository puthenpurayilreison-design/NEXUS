import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = '/home/user/NEXUS';
const FRONTEND_DIR = path.join(ROOT, 'application/frontend');
const requireFromFrontend = createRequire(path.join(FRONTEND_DIR, 'package.json'));
const esbuild = requireFromFrontend('esbuild');

// Transpile platformDetect.ts in memory and import as an ES module
const tsSourcePath = path.join(FRONTEND_DIR, 'src/utils/platformDetect.ts');
const tsCode = fs.readFileSync(tsSourcePath, 'utf8');
const transpiled = esbuild.transformSync(tsCode, {
  loader: 'ts',
  format: 'esm',
  target: 'es2022',
});

const moduleDataUrl =
  'data:text/javascript;base64,' + Buffer.from(transpiled.code, 'utf8').toString('base64');
const {
  detectMediaPlatform,
  hasUrlSlashAfterHost,
  SUPPLIED_PLATFORM_LOGOS,
} = await import(moduleDataUrl);

let passed = 0;
function check(label, actual, expected) {
  assert.equal(actual, expected, `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  passed += 1;
}

// 1. All 11 mandatory bare/canonical URL patterns from specification
const mandatoryCases = [
  ['youtube.com/', 'youtube'],
  ['www.youtube.com/', 'youtube'],
  ['youtu.be/', 'youtube'],
  ['tiktok.com/', 'tiktok'],
  ['www.tiktok.com/', 'tiktok'],
  ['instagram.com/', 'instagram'],
  ['www.instagram.com/', 'instagram'],
  ['facebook.com/', 'facebook'],
  ['www.facebook.com/', 'facebook'],
  ['x.com/', 'x'],
  ['twitter.com/', 'x'],
];

for (const [input, expected] of mandatoryCases) {
  check(`mandatory bare URL "${input}"`, detectMediaPlatform(input), expected);
  check(`mandatory https URL "https://${input}watch?v=123"`, detectMediaPlatform(`https://${input}watch?v=123`), expected);
}

// 2. Legitimate subdomains & shortlinks
const subdomainCases = [
  ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
  ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
  ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'youtube'],
  ['https://youtu.be/dQw4w9WgXcQ?si=abc123', 'youtube'],
  ['https://vm.tiktok.com/ZM8abc123/', 'tiktok'],
  ['https://vt.tiktok.com/ZS8abc123/', 'tiktok'],
  ['https://m.tiktok.com/v/123456.html', 'tiktok'],
  ['https://www.tiktokv.com/share/video/123456/', 'tiktok'],
  ['https://m.instagram.com/reel/C12345/', 'instagram'],
  ['https://instagr.am/p/C12345/', 'instagram'],
  ['https://ddinstagram.com/reel/C12345/', 'instagram'],
  ['https://m.facebook.com/watch/?v=987654', 'facebook'],
  ['https://web.facebook.com/reel/987654', 'facebook'],
  ['https://fb.watch/abcDEF123/', 'facebook'],
  ['https://fb.com/watch/?v=111', 'facebook'],
  ['https://fb.gg/v/987654/', 'facebook'],
  ['https://mobile.x.com/user/status/1234567890', 'x'],
  ['https://mobile.twitter.com/user/status/1234567890', 'x'],
  ['https://t.co/AbCdEf1234', 'x'],
  ['https://fxtwitter.com/user/status/1234567890', 'x'],
  ['https://vxtwitter.com/user/status/1234567890', 'x'],
  ['https://fixupx.com/user/status/1234567890', 'x'],
  ['https://twittpr.com/user/status/1234567890', 'x'],
];

for (const [input, expected] of subdomainCases) {
  check(`subdomain URL "${input}"`, detectMediaPlatform(input), expected);
}

// 3. Case normalization & surrounding whitespace (without mutating caller string)
const originalUntrimmed = '  HTTPS://WWW.YOUTUBE.COM/Watch?v=AbCdEfG  ';
check('uppercase + whitespace YouTube', detectMediaPlatform(originalUntrimmed), 'youtube');
check('uppercase TikTok', detectMediaPlatform('HTTP://WWW.TIKTOK.COM/@creator/video/1'), 'tiktok');
check('mixed-case Instagram', detectMediaPlatform('Https://Www.Instagram.Com/reel/xyz/'), 'instagram');
check('uppercase Facebook', detectMediaPlatform('HTTPS://WWW.FACEBOOK.COM/share/v/123/'), 'facebook');
check('uppercase Twitter->X', detectMediaPlatform('HTTPS://TWITTER.COM/nasa/status/1'), 'x');

// 4. Deceptive lookalike hostnames MUST be rejected (null)
const deceptiveHostCases = [
  'youtube.com.example.org',
  'https://youtube.com.example.org/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com.evil.co/watch?v=1',
  'https://notyoutube.com/watch?v=1',
  'https://myyoutu.be/abc',
  'https://tiktok.com.phish.net/@user/video/1',
  'https://faketiktok.com/@user/video/1',
  'https://instagram.com-verify.org/p/1',
  'https://notinstagram.com/reel/1',
  'https://facebook.com.attacker.io/watch',
  'https://myfacebook.com/watch',
  'https://x.com.example.org/status/1',
  'https://fakex.com/status/1',
  'https://notwitter.com/status/1',
  'https://twitter.com.evil.org/status/1',
];

for (const bad of deceptiveHostCases) {
  check(`reject lookalike hostname "${bad}"`, detectMediaPlatform(bad), null);
}

// 5. Platform domain occurring ONLY in path, query string, fragment, or userinfo MUST be rejected
const pathQuerySpoofCases = [
  'https://example.org/youtube.com/watch?v=1',
  'https://example.org/www.tiktok.com/@u/video/1',
  'https://example.org/redirect?target=https://www.youtube.com/watch?v=1',
  'https://example.org/share?u=https://instagram.com/p/abc',
  'https://example.org/#https://facebook.com/watch?v=1',
  'https://example.org/page#x.com/status/1',
  'https://youtube.com@example.org/watch?v=1',
  'https://user:pass@youtube.com/watch?v=1',
  'youtube.com@example.org',
];

for (const spoof of pathQuerySpoofCases) {
  check(`reject path/query/userinfo spoof "${spoof}"`, detectMediaPlatform(spoof), null);
}

// 6. Bare domains WITHOUT `/` after hostname MUST stay neutral (`null`) across all 5 platforms
const bareDomainsWithoutSlash = [
  // YouTube
  'youtube.com',
  'www.youtube.com',
  'https://youtube.com',
  'https://www.youtube.com',
  'youtu.be',
  'https://youtu.be',
  'youtube-nocookie.com',
  'youtube.com?v=dQw4w9WgXcQ',
  'youtube.com#top',
  'youtube.com:443',
  // TikTok
  'tiktok.com',
  'www.tiktok.com',
  'https://tiktok.com',
  'https://www.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'tiktokv.com',
  'tiktok.com?lang=en',
  // Instagram
  'instagram.com',
  'www.instagram.com',
  'https://instagram.com',
  'https://www.instagram.com',
  'instagr.am',
  'ddinstagram.com',
  'instagram.com?hl=en',
  // Facebook
  'facebook.com',
  'www.facebook.com',
  'https://facebook.com',
  'https://www.facebook.com',
  'fb.watch',
  'fb.com',
  'fb.gg',
  'facebook.com?v=123',
  // X / Twitter
  'x.com',
  'www.x.com',
  'https://x.com',
  'twitter.com',
  'www.twitter.com',
  'https://twitter.com',
  't.co',
  'fxtwitter.com',
  'vxtwitter.com',
  'fixupx.com',
  'twittpr.com',
  'x.com?s=20',
];

for (const bareNoSlash of bareDomainsWithoutSlash) {
  check(`bare domain without "/" stays neutral "${bareNoSlash}"`, detectMediaPlatform(bareNoSlash), null);
  check(`hasUrlSlashAfterHost false for "${bareNoSlash}"`, hasUrlSlashAfterHost(bareNoSlash), false);
}

for (const [withSlash] of mandatoryCases) {
  check(`hasUrlSlashAfterHost true for "${withSlash}"`, hasUrlSlashAfterHost(withSlash), true);
}
check('hasUrlSlashAfterHost true for non-platform URL with slash', hasUrlSlashAfterHost('https://vimeo.com/12345'), true);

// 7. Empty, incomplete progressive typing, non-HTTP schemes, and unknown domains MUST return null
const neutralCases = [
  '',
  '   ',
  'h',
  'ht',
  'http:',
  'https:',
  'https:/',
  'https://',
  'www',
  'www.youtu',
  'www.youtube',
  'www.youtube.',
  'www.youtube.co',
  'youtu.b',
  'tiktok',
  'instagram.c',
  'facebook',
  'x.c',
  'https://example.com/media/sample.mp4',
  'https://vimeo.com/12345678',
  'not a url youtube.com/',
  'javascript:youtube.com/watch',
  'mailto:admin@youtube.com',
  'ftp://youtube.com/video.mp4',
  'data:text/plain,https://youtube.com/',
];

for (const neutral of neutralCases) {
  check(`neutral/incomplete "${neutral}"`, detectMediaPlatform(neutral), null);
}

// 7. Clean 512x512 32-bit RGBA PNG header & spec verification for all 5 official platform logos
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
for (const key of ['youtube', 'tiktok', 'instagram', 'facebook', 'x']) {
  const spec = SUPPLIED_PLATFORM_LOGOS[key];
  assert.ok(spec, `Missing logo spec for ${key}`);
  check(`uniformScale === 1.0 (${key})`, spec.uniformScale, 1.0);
  check(`clippedTile === false (${key})`, spec.clippedTile, false);

  const publicAssetPath = path.join(FRONTEND_DIR, 'public', spec.assetPath.replace(/^\.\//, ''));
  assert.ok(fs.existsSync(publicAssetPath), `Missing public asset ${publicAssetPath}`);
  const raw = fs.readFileSync(publicAssetPath);
  check(`PNG signature valid (${key})`, raw.subarray(0, 8).equals(PNG_SIG), true);
  check(`IHDR chunk tag (${key})`, raw.subarray(12, 16).toString('ascii'), 'IHDR');
  check(`512px width (${key})`, raw.readUInt32BE(16), 512);
  check(`512px height (${key})`, raw.readUInt32BE(20), 512);
  check(`8-bit channel depth (${key})`, raw.readUInt8(24), 8);
  check(`RGBA colorType=6 (${key})`, raw.readUInt8(25), 6);
}

console.log(`ALL ${passed} PLATFORM DETECTION & ASSET INTEGRITY UNIT ASSERTIONS PASSED!`);
