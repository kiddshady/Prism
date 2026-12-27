'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — el ícono de un sitio, leído con cuidado
   Para mostrar una página adentro de otra app (embed.cjs) hay que achicar su
   ícono en el proceso principal, y el ícono lo elige la página: un PNG de
   16000×16000 pesa 31 KB, y abrirlo congelaba todo Prism y se llevaba 1 GB.
   Acá se mira la medida ANTES de abrir nada. nativeImage en Windows no conoce
   los .ico, que es lo que tienen la mayoría de los sitios: se leen a mano.
   ═══════════════════════════════════════════════════════════════════════════ */

const MAX_SIDE = 1024;
const WANT = 32;

const isPng = (b) => b.length > 24 && b.readUInt32BE(0) === 0x89504e47;
const fits = (b) => b.readUInt32BE(16) <= MAX_SIDE && b.readUInt32BE(20) <= MAX_SIDE;

/** Un JPEG dice su medida en el segmento SOF, que puede estar después de otros. */
function jpgFits(b) {
  for (let at = 2; at + 9 <= b.length;) {
    // FF 00 no abre un segmento: el que dibuja lo saltea de otra manera, y con eso se escondía la medida.
    if (b[at] !== 0xff || b[at + 1] === 0) return false;
    const kind = b[at + 1];
    if (kind === 0xff) { at++; continue; }
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return b.readUInt16BE(at + 5) <= MAX_SIDE && b.readUInt16BE(at + 7) <= MAX_SIDE;
    at += kind === 0x01 || (kind >= 0xd0 && kind <= 0xd8) ? 2 : 2 + b.readUInt16BE(at + 2);
  }
  return false;
}

/** Una imagen suelta de un .ico (un BMP sin su encabezado de archivo). */
function dib(d) {
  if (d.length < 40) return null;
  const head = d.readUInt32LE(0);
  const w = d.readInt32LE(4);
  const h = d.readInt32LE(8) / 2;            // la imagen y su máscara, una arriba de la otra
  const bits = d.readUInt16LE(14);
  if (head < 40 || head > 200 || d.readUInt32LE(16) !== 0 || ![1, 4, 8, 24, 32].includes(bits)) return null;
  if (!(w > 0 && w <= 256 && h > 0 && h <= 256 && Number.isInteger(h))) return null;
  const colors = bits <= 8 ? d.readUInt32LE(32) || 1 << bits : 0;
  if (colors > 256) return null;
  const row = ((w * bits + 31) >> 5) * 4;
  const maskRow = ((w + 31) >> 5) * 4;
  const from = head + colors * 4;
  const mask = from + row * h;
  if (mask > d.length) return null;
  const hasMask = mask + maskRow * h <= d.length;
  let alpha = false;
  if (bits === 32) for (let i = from + 3; i < mask && !alpha; i += 4) alpha = d[i] > 0;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const line = from + row * (h - 1 - y);
    const cut = mask + maskRow * (h - 1 - y);
    for (let x = 0; x < w; x++) {
      let p;
      if (bits >= 24) p = line + x * (bits / 8);
      else {
        const k = (d[line + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        if (k >= colors) continue;
        p = head + k * 4;
      }
      const a = alpha ? d[p + 3] : hasMask && (d[cut + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255;
      const o = (y * w + x) * 4;
      // Electron espera el color ya multiplicado por la transparencia.
      for (let c = 0; c < 3; c++) out[o + c] = Math.round((d[p + c] * a) / 255);
      out[o + 3] = a;
    }
  }
  return { w, h, bgra: out };
}

/** Lo que hay que abrir: `{ png }` (o un JPEG), `{ w, h, bgra }`, o null si no se sabe o es enorme. */
function readIcon(b) {
  if (!Buffer.isBuffer(b)) return null;
  if (isPng(b)) return fits(b) ? { png: b } : null;
  if (b.length > 24 && b.readUInt16BE(0) === 0xffd8) return jpgFits(b) ? { png: b } : null;      // lo abre la misma función
  if (b.length < 62 || b.readUInt32LE(0) !== 0x00010000) return null;
  const list = [];
  for (let i = 0, n = Math.min(b.readUInt16LE(4), 32); i < n && 22 + i * 16 <= b.length; i++) {
    const at = 6 + i * 16;
    const size = b.readUInt32LE(at + 8);
    const from = b.readUInt32LE(at + 12);
    if (size >= 40 && from + size <= b.length) list.push({ w: b[at] || 256, bits: b.readUInt16LE(at + 6), data: b.subarray(from, from + size) });
  }
  // La que más se acerca sin quedar chica; a igual medida, la de más colores.
  const far = (x) => (x.w >= WANT ? x.w - WANT : 1000 - x.w);
  list.sort((x, y) => far(x) - far(y) || y.bits - x.bits);
  for (const x of list) {
    const r = isPng(x.data) ? (fits(x.data) ? { png: x.data } : null) : dib(x.data);
    if (r) return r;
  }
  return null;
}

module.exports = { readIcon };
