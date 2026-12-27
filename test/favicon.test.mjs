/* El ícono de un sitio para otra app (src/favicon.cjs): nada enorme se abre, y
   los .ico de cualquier profundidad salen con sus colores y su transparencia. */
import { createRequire } from 'node:module';

const { readIcon } = createRequire(import.meta.url)('../src/favicon.cjs');
let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };

const jpg = (w, h, pre = []) => { const sof = Buffer.from([0xff, 0xc2, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]); return Buffer.concat([Buffer.from([0xff, 0xd8]), ...pre, sof, Buffer.alloc(80)]); };
const png = (w, h) => { const b = Buffer.alloc(60); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
/** Una imagen de .ico de 2×2: arriba rojo y verde, abajo azul y nada. */
function image(bits, { w = 2, h = 2, claim = w } = {}) {
  const row = ((w * bits + 31) >> 5) * 4;
  const pal = bits <= 8 ? [[0, 0, 255], [0, 255, 0], [255, 0, 0], [0, 0, 0]].slice(0, 1 << bits) : [];
  const b = Buffer.alloc(40 + pal.length * 4 + row * h + 4 * h);
  b.writeUInt32LE(40, 0); b.writeInt32LE(claim, 4); b.writeInt32LE(h * 2, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(bits, 14); b.writeUInt32LE(pal.length, 32);
  pal.forEach((c, i) => c.forEach((v, k) => { b[40 + i * 4 + k] = v; }));
  const from = 40 + pal.length * 4;
  const put = (x, y, k) => {
    const at = from + row * (h - 1 - y);
    if (bits >= 24) { const c = [[0, 0, 255], [0, 255, 0], [255, 0, 0], [0, 0, 0]][k]; c.forEach((v, i) => { b[at + x * (bits / 8) + i] = v; }); if (bits === 32) b[at + x * 4 + 3] = k === 3 ? 0 : 255; } else b[at + ((x * bits) >> 3)] |= k << (8 - bits - ((x * bits) & 7));
  };
  if (bits > 1) { put(0, 0, 0); put(1, 0, 1); put(0, 1, 2); put(1, 1, 3); } else { put(0, 0, 0); put(1, 0, 1); put(0, 1, 1); put(1, 1, 0); }
  b[from + row * h] = 0x40;      // la máscara: abajo a la derecha, transparente
  return b;
}
function ico(parts) {
  const head = Buffer.alloc(6 + parts.length * 16);
  head.writeUInt32LE(0x00010000, 0); head.writeUInt16LE(parts.length, 4);
  let at = head.length;
  parts.forEach(({ w, bits, data }, i) => { const o = 6 + i * 16; head[o] = w; head[o + 1] = w; head.writeUInt16LE(bits, o + 6); head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(at, o + 12); at += data.length; });
  return Buffer.concat([head, ...parts.map((p) => p.data)]);
}

ok('un PNG común pasa', !!readIcon(png(64, 64))?.png);
ok('uno de 16000 no se abre', readIcon(png(16000, 16000)) === null && readIcon(png(32, 16000)) === null);
const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 40]), Buffer.alloc(38, 7)]);
ok('un JPEG común pasa, también con otros datos antes', !!readIcon(jpg(64, 64))?.png && !!readIcon(jpg(64, 64, [exif]))?.png);
ok('uno enorme no, ni uno que no dice su medida', readIcon(jpg(3000, 3000)) === null && readIcon(jpg(64, 3000, [exif])) === null && readIcon(Buffer.concat([Buffer.from([0xff, 0xd8]), exif, Buffer.alloc(60)])) === null);
ok('ni uno armado para mentirla', readIcon(jpg(3000, 3000, [Buffer.from([0xff, 0, 0, 10, 0xff, 0xfe, 0, 19, 0, 0, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 32, 0, 32, 1, 1, 17, 0])])) === null);
const good = Buffer.from([0, 0, 255, 255, 0, 255, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0]);
for (const bits of [4, 8, 24, 32]) {
  const r = readIcon(ico([{ w: 2, bits, data: image(bits) }]));
  ok(`un .ico de ${bits} bits sale con sus colores`, r?.w === 2 && r.h === 2 && r.bgra.equals(good), r?.bgra?.toString('hex'));
}
ok('uno de 1 bit también', readIcon(ico([{ w: 2, bits: 1, data: image(1) }]))?.bgra.toString('hex') === '0000ffff00ff00ff00ff00ff00000000');
const many = readIcon(ico([{ w: 16, bits: 32, data: image(32) }, { w: 48, bits: 32, data: png(48, 48) }, { w: 128, bits: 32, data: png(128, 128) }]));
ok('de varios elige el que alcanza sin sobrar', many?.png?.readUInt32BE(16) === 48);
ok('si adentro hay un PNG enorme, usa otro', readIcon(ico([{ w: 32, bits: 32, data: png(20000, 20000) }, { w: 16, bits: 32, data: image(32) }]))?.w === 2);
ok('una medida mentida no lee de más', readIcon(ico([{ w: 2, bits: 32, data: image(32, { claim: 250 }) }])) === null);
let broke = 0;
const base = ico([{ w: 2, bits: 8, data: image(8) }, { w: 2, bits: 32, data: image(32) }]);
for (let i = 0; i < base.length; i++) for (const v of [0, 1, 0x7f, 0x80, 0xff]) { const b = Buffer.from(base); b[i] = v; try { const r = readIcon(b); if (r?.bgra && r.bgra.length !== r.w * r.h * 4) broke++; } catch { broke++; } }
for (let i = 0; i < base.length; i++) { try { readIcon(base.subarray(0, i)); } catch { broke++; } }
ok('roto o cortado en cualquier lugar, no explota', broke === 0, broke);
ok('lo que no conoce, tampoco', readIcon(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.padEnd(80))) === null && readIcon(null) === null && readIcon(Buffer.alloc(0)) === null);

console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
process.exit(fail ? 1 : 0);
