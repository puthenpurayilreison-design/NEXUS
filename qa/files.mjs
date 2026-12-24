// Files made here, with data that belong to nobody, for the tests of NEXUS Security. What is written in each one is known, so
// what NEXUS reads can be compared with it. The writer is this one, not the one of NEXUS.
import zlib from 'zlib';

/* ---- EXIF: lists of numbered fields, as TIFF has them ---- */
const enc = new TextEncoder();
const list = (fields, at) => {
  // [number, kind, values]: 2 letters, 3 short, 4 long, 5 fraction, 7 anything.
  const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }, head = Buffer.alloc(2 + fields.length * 12 + 4), more = [];
  let next = at + head.length;
  head.writeUInt16LE(fields.length, 0);
  fields.sort((a, b) => a[0] - b[0]).forEach(([tag, kind, v], i) => {
    const b = kind === 2 ? Buffer.from([...enc.encode(v), 0]) : kind === 7 || kind === 1 ? Buffer.from(v) : Buffer.concat([v].flat(kind === 5 ? 1 : 9).map((x) => { const o = Buffer.alloc(size[kind]); if (kind === 3) o.writeUInt16LE(x); else if (kind === 4) o.writeUInt32LE(x); else { o.writeUInt32LE(x[0]); o.writeUInt32LE(x[1], 4); } return o; }));
    const o = 2 + i * 12;
    head.writeUInt16LE(tag, o); head.writeUInt16LE(kind, o + 2); head.writeUInt32LE(b.length / size[kind], o + 4);
    if (b.length <= 4) b.copy(head, o + 8);
    else { head.writeUInt32LE(next, o + 8); more.push(b); next += b.length; if (b.length % 2) { more.push(Buffer.alloc(1)); next += 1; } }
  });
  return Buffer.concat([head, ...more]);
};
const sixty = (v) => { const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60); return [[d, 1], [m, 1], [Math.round(((a - d) * 60 - m) * 60 * 1000), 1000]]; };
export function exif(x, small) {
  const main = [[0x010F, 2, x.maker], [0x0110, 2, x.model], [0x0131, 2, x.software], [0x0132, 2, x.changed], [0x013B, 2, x.artist], [0x8298, 2, x.copyright], [0x010E, 2, x.title], [0x0112, 3, [1]]].filter((f) => f[2] !== undefined);
  const inner = [[0x9003, 2, x.taken], [0x9004, 2, x.taken], [0x9011, 2, x.zone], [0x829A, 5, [x.speed ?? [1, 250]]], [0x829D, 5, [[18, 10]]], [0x8827, 3, [x.iso ?? 64]], [0x920A, 5, [[53, 10]]], [0xA431, 2, x.serial], [0xA434, 2, x.lens], [0xA433, 2, x.maker], [0x9209, 3, [0]]].filter((f) => f[2] !== undefined);
  const g = x.gps, gps = g && [[1, 2, g.lat < 0 ? 'S' : 'N'], [2, 5, sixty(g.lat)], [3, 2, g.lon < 0 ? 'W' : 'E'], [4, 5, sixty(g.lon)], [5, 1, [0]], [6, 5, [[Math.round(g.altitude * 10), 10]]], [7, 5, g.time.map((t) => [t, 1])], [0x1D, 2, g.date], [0x10, 2, 'T'], [0x11, 5, [[Math.round(g.direction * 100), 100]]], [0x1F, 5, [[Math.round(g.within * 10), 10]]]];
  main.push([0x8769, 4, [0]]); if (gps) main.push([0x8825, 4, [0]]);
  const put = (at) => { main.find((f) => f[0] === 0x8769)[2] = [at.inner]; if (gps) main.find((f) => f[0] === 0x8825)[2] = [at.gps]; };
  put({ inner: 0, gps: 0 });
  const at = { inner: 8 + list(main, 8).length }; at.gps = at.inner + list(inner, at.inner).length; at.small = at.gps + (gps ? list(gps, at.gps).length : 0); put(at);
  const first = list(main, 8), parts = [first, list(inner, at.inner), ...(gps ? [list(gps, at.gps)] : [])];
  if (small) {
    const one = (o) => [[0x0103, 3, [6]], [0x0201, 4, [o]], [0x0202, 4, [small.length]]], l = list(one(0), at.small).length;
    parts.push(list(one(at.small + l), at.small), small);
    first.writeUInt32LE(at.small, 2 + main.length * 12);
  }
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ...parts]);
}
/** A JPEG with these data in front of the picture. */
export const withExif = (jpeg, data, small) => { const t = Buffer.concat([Buffer.from('Exif\0\0'), exif(data, small)]), h = Buffer.from([0xFF, 0xE1, 0, 0]); h.writeUInt16BE(t.length + 2, 2); return Buffer.concat([jpeg.subarray(0, 2), h, t, jpeg.subarray(jpeg[2] === 0xFF && jpeg[3] === 0xE0 ? 4 + jpeg.readUInt16BE(4) : 2)]); };

/* ---- a PNG with words in it, as the programs that make pictures write them ---- */
export const withWords = (png, key, text) => { const d = Buffer.concat([Buffer.from('tEXt'), Buffer.from(`${key}\0${text}`, 'latin1')]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length - 4); c.writeUInt32BE(zlib.crc32(d)); return Buffer.concat([png.subarray(0, 33), n, d, c, png.subarray(33)]); };

/* ---- a ZIP, and in it a Word document ---- */
export function zip(files) {
  const out = [], end = []; let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const b = Buffer.from(body), n = Buffer.from(name), z = zlib.deflateRawSync(b), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x5CEE, 12); h.writeUInt32LE(zlib.crc32(b), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); h.copy(c, 6, 4, 30); c.writeUInt16LE(20, 4); c.writeUInt32LE(at, 42);
    out.push(h, n, z); end.push(c, n); at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(end), e = Buffer.alloc(22), n = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, dir, e]);
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const word = ({ author, last, company, title, created, changed, minutes, text, table = [], comment }) => zip({
  '[Content_Types].xml': `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
  '_rels/.rels': `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="r3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
  'word/_rels/document.xml.rels': `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>`,
  'word/comments.xml': `${X}<w:comments ${W}><w:comment w:id="0" w:author="${last}" w:date="${changed}" w:initials="MB"><w:p><w:r><w:t>${comment}</w:t></w:r></w:p></w:comment></w:comments>`,
  'word/document.xml': `${X}<w:document ${W}><w:body>${text.map((t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`).join('')}<w:tbl><w:tblPr/><w:tblGrid>${(table[0] ?? []).map(() => '<w:gridCol w:w="2400"/>').join('')}</w:tblGrid>${table.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r><w:t>${c}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:sectPr/></w:body></w:document>`,
  'docProps/core.xml': `${X}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><cp:lastModifiedBy>${last}</cp:lastModifiedBy><cp:revision>14</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${changed}</dcterms:modified></cp:coreProperties>`,
  'docProps/app.xml': `${X}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><AppVersion>16.0000</AppVersion><Company>${company}</Company><TotalTime>${minutes}</TotalTime></Properties>`,
});

/* ---- pictures drawn by the browser: a beach at evening, and a small one ---- */
export async function draw(page, w = 1200, h = 800, kind = 'jpeg', scene = 'beach') {
  const url = await page.evaluate(([w, h, kind, scene]) => {
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = w; c.height = h; const s = w / 1200;
    const fall = (y0, y1, ...k) => { const f = g.createLinearGradient(0, y0 * s, 0, y1 * s); k.forEach((x, i) => f.addColorStop(i / (k.length - 1), x)); return f; };
    if (scene === 'beach') {
      g.fillStyle = fall(0, 470, '#27408b', '#8a5aa0', '#f0876a', '#ffd08a'); g.fillRect(0, 0, w, h);
      g.fillStyle = '#fff3c4'; g.beginPath(); g.arc(820 * s, 400 * s, 54 * s, 0, 7); g.fill();
      g.fillStyle = fall(440, 640, '#f2a06d', '#3d6f8f', '#1f4663'); g.fillRect(0, 440 * s, w, h);
      for (let i = 0; i < 46; i++) { g.fillStyle = `rgba(255,232,180,${0.5 - i * 0.009})`; g.fillRect((820 - 14 - i * 2.4 + (i * 37 % 40)) * s, (446 + i * 4.4) * s, (30 + i * 3.1) * s, 2.2 * s); }
      g.fillStyle = fall(640, 800, '#c9966b', '#e0b88a'); g.beginPath(); g.moveTo(0, 690 * s); g.bezierCurveTo(300 * s, 630 * s, 700 * s, 700 * s, w, 640 * s); g.lineTo(w, h); g.lineTo(0, h); g.fill();
      for (const [x, z, k] of [[210, 1, '#d8434e'], [330, 0.8, '#2f7fb8'], [430, 0.66, '#e9b23c']]) { g.save(); g.translate(x * s, 700 * s); g.scale(z * s, z * s); g.strokeStyle = '#5b3d2a'; g.lineWidth = 6; g.beginPath(); g.moveTo(0, 0); g.lineTo(12, -128); g.stroke(); g.fillStyle = k; g.beginPath(); g.moveTo(-76, -110); g.quadraticCurveTo(12, -190, 98, -104); g.closePath(); g.fill(); g.restore(); }
    } else {
      g.fillStyle = fall(0, 800, '#0b1030', '#41266e', '#c2447e'); g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(255,255,255,${0.2 + (i * 13 % 70) / 100})`; g.fillRect((i * 397 % 1200) * s, (i * 211 % 520) * s, 2.4 * s, 2.4 * s); }
      g.fillStyle = '#120a2a'; g.beginPath(); g.moveTo(0, 800 * s); for (let x = 0; x <= 1200; x += 60) g.lineTo(x * s, (560 + 90 * Math.sin(x / 90) + (x * 7 % 50)) * s); g.lineTo(w, h); g.fill();
      g.fillStyle = '#ffd36e'; g.beginPath(); g.arc(600 * s, 330 * s, 90 * s, 0, 7); g.fill(); g.fillStyle = '#241046'; for (const x of [565, 635]) { g.beginPath(); g.arc(x * s, 320 * s, 14 * s, 0, 7); g.fill(); } g.lineWidth = 8 * s; g.strokeStyle = '#241046'; g.beginPath(); g.arc(600 * s, 345 * s, 40 * s, 0.4, 2.7); g.stroke();
    }
    return c.toDataURL(`image/${kind}`, 0.9);
  }, [w, h, kind, scene]);
  return Buffer.from(url.split(',')[1], 'base64');
}

/* ---- the set that the tests use ---- */
export const MARE = {
  maker: 'Lumen', model: 'Lumen One 5G', software: 'LumenOS 14.2', lens: 'Lumen One 24 mm f/1.8', serial: 'LM1-004218', artist: 'Ada Rossi', copyright: '(c) 2026 Ada Rossi', title: 'Sera al mare',
  taken: '2026:08:14 19:42:08', changed: '2026:08:15 09:10:00', zone: '+02:00',
  gps: { lat: 44.06639, lon: 12.57947, altitude: 4, direction: 78, within: 6, time: [17, 42, 5], date: '2026:08:14' },
};
export const TESI = {
  title: 'Il mare di Rimini', author: 'Ada Rossi', last: 'Marco Bianchi', company: 'Liceo Immaginario', created: '2026-09-02T14:05:00Z', changed: '2026-09-20T21:47:00Z', minutes: 312, comment: 'Qui manca la fonte',
  text: ['Il mare di Rimini', 'La spiaggia di Rimini è lunga quindici chilometri. Il primo stabilimento fu aperto il 30 luglio 1843.', 'Per domande: ada.rossi@example.org, +39 0541 123456. La stampa è costata € 1.240,50.', 'La relazione è pubblicata su https://example.org/mare'],
  table: [['Anno', 'Presenze'], ['1950', '1200000'], ['1980', '16500000']],
};
export const ASKED = 'a friendly moon with a face over dark hills, storybook, night\nNegative prompt: text\nSteps: 28, Sampler: DPM++ 2M Karras, CFG scale: 6.5, Seed: 421337, Size: 768x512, Model: invented_v1';
export async function make(page) {
  const beach = await draw(page), small = await draw(page, 160, 107), moon = await draw(page, 768, 512, 'png', 'moon');
  return { 'mare.jpg': withExif(beach, MARE, small), 'tesina.docx': word(TESI), 'luna.png': withWords(moon, 'parameters', ASKED), 'disegno.jpg': beach, 'appunti.txt': Buffer.from(`Appunti di storia.\u200B Il porto\u200B canale divide la citt\u00e0.\u200B\n`) };
}
