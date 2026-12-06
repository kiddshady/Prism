'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — tus equipos: la parte secreta (sin red ni Electron)

   ── Emparejar con un PIN ──────────────────────────────────────────────────
   Un PIN de 6 dígitos se adivina en un instante si alguien puede probar por
   su cuenta. Por eso no viaja ni él ni nada que sirva para probarlo: los dos
   lados hacen un intercambio X25519 (CPace) cuyo punto de partida sale del
   PIN. Con el mismo PIN llegan al mismo secreto; con otro, a uno que no dice
   nada. Quien se meta en el medio tiene UN intento por conexión, y el que
   muestra el PIN los cuenta. Del secreto sale la llave de 32 bytes que
   guardan los dos: tampoco viaja nunca.

   ── Cada conexión ─────────────────────────────────────────────────────────
   Los dos prueban que tienen la llave sin mostrarla (un HMAC sobre números
   nuevos de los dos), y todo lo que sigue va cifrado con AES-256-GCM, con
   claves que solo valen para esa conexión.
   ═══════════════════════════════════════════════════════════════════════════ */

const crypto = require('crypto');

/** Junta partes sin que dos juegos distintos den los mismos bytes: cada una con su largo. */
function pack(...parts) {
  return Buffer.concat(parts.flatMap((p) => {
    const b = Buffer.isBuffer(p) ? p : Buffer.from(String(p), 'utf8');
    const n = Buffer.alloc(4);
    n.writeUInt32BE(b.length);
    return [n, b];
  }));
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('base64');
const derive = (ikm, salt, info, parts) => {
  const all = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, 32 * parts));
  return Array.from({ length: parts }, (_, i) => all.subarray(i * 32, i * 32 + 32));
};
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
/** Un campo binario que llegó en base64, del largo justo. Tira si no. */
function bytes(v, len) {
  const b = typeof v === 'string' && v.length <= 4096 ? Buffer.from(v, 'base64') : null;
  if (!b || b.length !== len) throw new Error('campo inválido');
  return b;
}

/* ── X25519 ──────────────────────────────────────────────────────────────── */

const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const newKey = () => crypto.generateKeyPairSync('x25519');
const rawPublic = (k) => k.export({ format: 'der', type: 'spki' }).subarray(-32);
function dh(privateKey, raw) {
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
  const out = crypto.diffieHellman({ privateKey, publicKey });
  // Un punto tramposo da siempre cero: no sería un secreto.
  if (out.every((x) => x === 0)) throw new Error('punto inválido');
  return out;
}

/* ── Del PIN a un punto de la curva (Elligator 2, RFC 9380 § 6.7.1) ──────── */

const P = 2n ** 255n - 19n;
const A = 486662n;
const mod = (n) => ((n % P) + P) % P;
function pow(base, exp) {
  let r = 1n;
  let b = mod(base);
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) r = mod(r * b);
    b = mod(b * b);
  }
  return r;
}
function elligator(r) {
  const d = mod(1n + 2n * r * r);
  const x = d ? mod(-A * pow(d, P - 2n)) : mod(-A);
  const gx = mod(x * x * x + A * x * x + x);
  return pow(gx, (P - 1n) / 2n) <= 1n ? x : mod(-x - A);
}
function startPoint(pin, sid) {
  const h = Buffer.from(crypto.createHash('sha512').update(pack('Prism equipos CPace 2', pin, sid)).digest().subarray(0, 32));
  h[31] &= 127;
  const u = elligator(mod(BigInt(`0x${h.reverse().toString('hex')}`)));
  return Buffer.from(u.toString(16).padStart(64, '0'), 'hex').reverse();
}

/* ── Cifrar los mensajes ─────────────────────────────────────────────────── */

/** Cada lado cuenta lo que manda y lo que recibe: un mensaje repetido, salteado
    o tocado no se abre (tira, y quien llama corta). */
function createBox(sendKey, openKey) {
  let sent = 0;
  let got = 0;
  const iv = (n) => { const b = Buffer.alloc(12); b.writeUIntBE(n, 6, 6); return b; };
  return {
    seal(msg) {
      const c = crypto.createCipheriv('aes-256-gcm', sendKey, iv(sent++));
      return Buffer.concat([c.update(JSON.stringify(msg), 'utf8'), c.final(), c.getAuthTag()]);
    },
    open(buf) {
      if (buf.length < 16) throw new Error('mensaje cortado');
      const d = crypto.createDecipheriv('aes-256-gcm', openKey, iv(got++), { authTagLength: 16 });
      d.setAuthTag(buf.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(buf.subarray(0, -16)), d.final()]).toString('utf8'));
    },
  };
}

/* ── Emparejar ───────────────────────────────────────────────────────────── */

function pairKeys(secret, th, starter) {
  const [key, macA, macB, boxA, boxB] = derive(secret, sha256(th), 'emparejar', 5);
  return {
    key: key.toString('hex'),
    mine: hmac(starter ? macA : macB, 'ok'),
    theirs: hmac(starter ? macB : macA, 'ok'),
    box: starter ? createBox(boxA, boxB) : createBox(boxB, boxA),
  };
}

/** El que escribió el PIN. `hello` se manda; `finish` recibe la respuesta. */
function pairStart(pin, id) {
  const sid = crypto.randomBytes(16);
  const { privateKey } = newKey();
  const ya = dh(privateKey, startPoint(pin, sid));
  return {
    hello: { sid: sid.toString('base64'), y: ya.toString('base64') },
    finish(peerId, y) {
      const yb = bytes(y, 32);
      return pairKeys(dh(privateKey, yb), pack(sid, id, peerId, ya, yb), true);
    },
  };
}

/** El que muestra el PIN: su mitad, y lo que el otro tiene que probar. */
function pairAnswer(pin, id, peerId, hello) {
  const sid = bytes(hello.sid, 16);
  const ya = bytes(hello.y, 32);
  const { privateKey } = newKey();
  const yb = dh(privateKey, startPoint(pin, sid));
  return { y: yb.toString('base64'), ...pairKeys(dh(privateKey, ya), pack(sid, peerId, id, ya, yb), false) };
}

/* ── Conectarse ──────────────────────────────────────────────────────────── */

function sessionKeys(key, secret, th, dialer) {
  const [macD, macL, boxD, boxL] = derive(secret, Buffer.from(key, 'hex'), sha256(pack('conexión', th)), 4);
  return {
    mine: hmac(dialer ? macD : macL, 'ok'),
    theirs: hmac(dialer ? macL : macD, 'ok'),
    box: dialer ? createBox(boxD, boxL) : createBox(boxL, boxD),
  };
}

/** El que marca. */
function dialStart(key, id, peerId) {
  const n = crypto.randomBytes(16);
  const { privateKey, publicKey } = newKey();
  const e = rawPublic(publicKey);
  return {
    hello: { n: n.toString('base64'), e: e.toString('base64') },
    finish(msg) {
      const n2 = bytes(msg.n, 16);
      const e2 = bytes(msg.e, 32);
      return sessionKeys(key, dh(privateKey, e2), pack(id, peerId, n, e, n2, e2), true);
    },
  };
}

/** El que atiende. */
function dialAnswer(key, id, peerId, hello) {
  const n = bytes(hello.n, 16);
  const e = bytes(hello.e, 32);
  const n2 = crypto.randomBytes(16);
  const { privateKey, publicKey } = newKey();
  const e2 = rawPublic(publicKey);
  return {
    n: n2.toString('base64'),
    e: e2.toString('base64'),
    ...sessionKeys(key, dh(privateKey, e), pack(peerId, id, n, e, n2, e2), false),
  };
}

module.exports = { pairStart, pairAnswer, dialStart, dialAnswer, same, elligator };
