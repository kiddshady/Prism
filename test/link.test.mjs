/* ═══════════════════════════════════════════════════════════════════════════
   Tus equipos: dos Prism de verdad hablando por loopback (src/link.cjs), y
   la mezcla de favoritos (src/bmsync.cjs).
   ═══════════════════════════════════════════════════════════════════════════ */

import { createRequire } from 'module';
import { WebSocket, WebSocketServer } from 'ws';
const require = createRequire(import.meta.url);
const { createLibrary } = require('../src/library.cjs');
const { createLink } = require('../src/link.cjs');
const bmsync = require('../src/bmsync.cjs');
const secret = require('../src/linkcrypt.cjs');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(40); }
  return false;
}
const rejects = (p) => p.then(() => null, (err) => err.message);

function memDoc() {
  let data = null;
  return {
    read: async () => structuredClone(data),
    write: async (d) => { data = structuredClone(d); },
    writeSync: (d) => { data = structuredClone(d); },
    get data() { return data; },
  };
}

console.log('\n1. La mezcla de favoritos');
const T0 = Date.UTC(2026, 9, 10, 12);
const item = (url, at, extra = {}) => ({ url, title: url.slice(8), favicon: null, createdAt: at, at, ...extra });
const A = { items: [item('https://a.com', T0), item('https://b.com', T0 + 1)], gone: { 'https://x.com': T0 + 5 }, orderAt: T0 + 10 };
const B = { items: [item('https://c.com', T0 + 20), item('https://b.com', T0 + 30, { title: 'B nuevo' }), item('https://x.com', T0 + 2)], gone: {}, orderAt: T0 };
const ab = bmsync.merge(A, B, T0 + 100);
const ba = bmsync.merge(B, A, T0 + 100);
ok('A con B da lo mismo que B con A', bmsync.digest(ab, T0 + 100) === bmsync.digest(ba, T0 + 100));
ok('mezclar algo consigo mismo no lo cambia', bmsync.digest(bmsync.merge(ab, ab, T0 + 100), T0 + 100) === bmsync.digest(ab, T0 + 100));
ok('y mezclar lo mezclado con una de las partes, tampoco', bmsync.digest(bmsync.merge(B, ab, T0 + 100), T0 + 100) === bmsync.digest(ab, T0 + 100));
ok('el cambio más nuevo gana', ab.items.find((x) => x.url === 'https://b.com')?.title === 'B nuevo');
ok('pero conserva la fecha en que se guardó primero', ab.items.find((x) => x.url === 'https://b.com')?.createdAt === T0 + 1);
ok('una lápida le gana a un favorito más viejo', !ab.items.some((x) => x.url === 'https://x.com') && ab.gone['https://x.com'] === T0 + 5);
const later = bmsync.merge(ab, { items: [item('https://x.com', T0 + 50)], gone: {}, orderAt: 0 }, T0 + 100);
ok('y pierde contra uno guardado después', later.items.some((x) => x.url === 'https://x.com') && !later.gone['https://x.com']);
ok('el orden es del que reordenó último, y lo que no conocía va arriba', ab.items.map((x) => x.url).join() === 'https://c.com,https://a.com,https://b.com', ab.items.map((x) => x.url).join());
ok('lo que no es una página no entra', bmsync.clean({ items: [{ url: 'javascript:alert(1)' }, { url: 'prism://ajustes' }] }).items.length === 0);
ok('una lápida de hace más de medio año se olvida', !Object.keys(bmsync.clean({ gone: { 'https://v.com': T0 - bmsync.KEEP_GONE - 1 } }, T0).gone).length);

console.log('\n1b. El secreto');
{
  // Vectores de RFC 9380, J.4.2 (curve25519_XMD:SHA-512_ELL2_NU_): u[0] → Q.x
  const rfc = [
    ['608d892b641f0328523802a6603427c26e55e6f27e71a91a478148d45b5093cd', '51125222da5e763d97f3c10fcc92ea6860b9ccbbd2eb1285728f566721c1e65b'],
    ['46f5b22494bfeaa7f232cc8d054be68561af50230234d7d1d63d1d9abeca8da5', '7d56d1e08cb0ccb92baf069c18c49bb5a0dcd927eff8dcf75ca921ef7f3e6eeb'],
    ['235fe40c443766ce7e18111c33862d66c3b33267efa50d50f9e8e5d252a40aaa', '3fbe66b9c9883d79e8407150e7c2a1c8680bee496c62fabe4619a72b3cabe90f'],
    ['001e92a544463bda9bd04ddbe3d6eed248f82de32f522669efc5ddce95f46f5b', '227e0bb89de700385d19ec40e857db6e6a3e634b1c32962f370d26f84ff19683'],
    ['1a68a1af9f663592291af987203393f707305c7bac9c8d63d6a729bdc553dc19', '3bcd651ee54d5f7b6013898aab251ee8ecc0688166fce6e9548d38472f6bd196'],
  ];
  ok('el paso a la curva da los valores del RFC 9380', rfc.every(([u, x]) => secret.elligator(BigInt(`0x${u}`)) === BigInt(`0x${x}`)));
  const juntos = (pinA, pinB) => { const a = secret.pairStart(pinA, 'equipo-a'); const b = secret.pairAnswer(pinB, 'equipo-b', 'equipo-a', a.hello); return [a.finish('equipo-b', b.y), b]; };
  const [x, y] = juntos('123456', '123456');
  ok('con el mismo PIN, la misma llave', x.key === y.key && x.mine === y.theirs && y.mine === x.theirs && /^[0-9a-f]{64}$/.test(x.key));
  const [w, z] = juntos('123456', '123457');
  ok('con otro PIN, ni la llave ni la prueba', w.key !== z.key && w.mine !== z.theirs && z.mine !== w.theirs);
  const cero = (() => { try { secret.pairAnswer('123456', 'b', 'a', { sid: Buffer.alloc(16).toString('base64'), y: Buffer.alloc(32).toString('base64') }); return false; } catch { return true; } })();
  ok('un punto tramposo se rechaza', cero);
  const uno = x.box.seal({ t: 'uno' });
  const dos = x.box.seal({ t: 'dos' });
  ok('lo cifrado se abre del otro lado', y.box.open(uno).t === 'uno' && !uno.toString('latin1').includes('uno'));
  ok('un mensaje repetido no', (() => { try { y.box.open(uno); return false; } catch { return true; } })() && !!dos);
}

console.log('\n2. Emparejar');
const PA = 18731;
const PB = 18732;
function machine(port, otherPort, tabs) {
  const lib = createLibrary({ historyDoc: memDoc(), bookmarksDoc: memDoc(), saveDelay: 5 });
  const doc = memDoc();
  const got = [];
  let merged = 0;
  const link = createLink({
    doc, library: lib, port, tabs: () => tabs.list,
    seekAlso: [{ address: '127.0.0.1', port: otherPort }],
    onReceive: (it) => got.push(it),
    onBookmarks: () => { merged += 1; },
    log: () => {},
  });
  return { lib, doc, link, got, tabs, get merged() { return merged; } };
}
const ta = { list: [{ url: 'https://wikipedia.org', title: 'Wikipedia', favicon: 'data:image/png;base64,AAA', pinned: true }, { url: 'prism://ajustes', title: 'Ajustes' }] };
const tb = { list: [] };
const ucx = machine(PA, PB, ta);
const uck = machine(PB, PA, tb);
await ucx.lib.load();
await uck.lib.load();
// Cada uno ya tenía favoritos antes de conocerse.
ucx.lib.addBookmark({ url: 'https://pubmed.ncbi.nlm.nih.gov', title: 'PubMed' });
uck.lib.addBookmark({ url: 'https://sied.umaza.edu.ar', title: 'SIED' });
await ucx.link.load();
await uck.link.load();
ok('arranca apagado', !ucx.link.state().enabled && !ucx.link.running);
ok('apagado no muestra PIN', /Prendé/.test((() => { try { ucx.link.openPairing(); return ''; } catch (e) { return e.message; } })()));
ucx.link.setEnabled(true);
uck.link.setEnabled(true);
await sleep(200);
ok('prendido, escucha', ucx.link.running && uck.link.running);

const quiet = await uck.link.discover();
ok('sin PIN a la vista, un desconocido no le saca el nombre', !quiet.some((f) => f.id === ucx.link.state().me.id), JSON.stringify(quiet));

ok('sin PIN abierto, emparejar falla', /PIN/.test(await rejects(uck.link.pair('127.0.0.1', '123456', PA))));
const { pin } = ucx.link.openPairing();
const found = await uck.link.discover();
ok('mostrando el PIN, el otro lo encuentra con su nombre', found.some((f) => f.id === ucx.link.state().me.id && f.address === '127.0.0.1' && f.port === PA), JSON.stringify(found));
ok('el PIN son 6 números', /^\d{6}$/.test(pin));
const wrong = pin === '000000' ? '111111' : '000000';
ok('un PIN equivocado no empareja', /PIN/.test(await rejects(uck.link.pair('127.0.0.1', wrong, PA))));
ok('y la ventana sigue abierta para reintentar', !!ucx.link.state().pairing);
ok('una dirección de afuera ni se intenta', /red/.test(await rejects(uck.link.pair('8.8.8.8', pin, PA))));
const paired = await uck.link.pair('127.0.0.1', pin, PA);
ok('con el PIN bien, empareja', paired.id === ucx.link.state().me.id);
ok('y el PIN se cierra: sirve una sola vez', !ucx.link.state().pairing);
ok('los dos se conocen', ucx.link.state().peers.length === 1 && uck.link.state().peers.length === 1);
ok('y se conectan solos', await until(() => ucx.link.state().peers[0]?.online && uck.link.state().peers[0]?.online));
ok('queda UNA conexión por lado aunque marquen los dos', await until(() => ucx.link.state().peers.length === 1 && uck.link.state().peers[0].online));
ok('ya emparejados, se siguen encontrando sin PIN (por si cambia la IP)', !ucx.link.state().pairing && (await uck.link.discover()).some((f) => f.id === ucx.link.state().me.id && f.paired));

console.log('\n3. Las pestañas del otro');
ok('la UCK1 ve las pestañas web de la UCX', await until(() => uck.link.state().peers[0].tabs.length === 1));
const seen = uck.link.state().peers[0].tabs[0];
ok('con su título y si está fijada', seen.title === 'Wikipedia' && seen.pinned === true);
ok('sin las páginas propias de Prism ni los íconos pesados', seen.favicon === null);
ta.list.push({ url: 'https://youtube.com', title: 'YouTube' });
ucx.link.tabsChanged();
ok('abrir otra se ve del otro lado', await until(() => uck.link.state().peers[0].tabs.length === 2));

console.log('\n4. Mandar una pestaña');
const ucxId = ucx.link.state().me.id;
const uckId = uck.link.state().me.id;
const r = uck.link.send(ucxId, { url: 'https://chembl.ebi.ac.uk', title: 'ChEMBL' });
ok('conectado, no queda en fila', r.queued === false);
ok('llega del otro lado', await until(() => ucx.got.length === 1 && ucx.link.state().inbox.length === 1));
ok('dice de quién vino', ucx.link.state().inbox[0].fromName === uck.link.state().me.name);
ok('y el que la mandó se entera (sale de su fila)', await until(() => uck.link.state().peers[0].pending === 0));
ok('no se manda lo que no es una página web', /web/.test((() => { try { uck.link.send(ucxId, { url: 'file:///C:/secreto.txt' }); return ''; } catch (e) { return e.message; } })()));
const taken = ucx.link.take(ucx.link.state().inbox[0].id);
ok('abrirla la saca de la lista', taken?.url === 'https://chembl.ebi.ac.uk' && ucx.link.state().inbox.length === 0);

ucx.link.setEnabled(false);
ok('la UCX se apaga y la UCK1 se entera', await until(() => !uck.link.state().peers[0].online));
const q = uck.link.send(ucxId, { url: 'https://pharos.example.com', title: 'Pharos' });
ok('mandar a un equipo apagado la deja en fila', q.queued === true && uck.link.state().peers[0].pending === 1);
ucx.link.setEnabled(true);
ok('al volver, llega sola', await until(() => ucx.got.length === 2, 8000));
ok('una sola vez', (await sleep(500), ucx.got.length === 2 && ucx.link.state().inbox.length === 1));

console.log('\n5. Favoritos');
const urls = (m) => m.lib.listBookmarks().map((b) => b.url).sort().join();
ok('al conocerse, cada uno tiene los del otro', await until(() => urls(ucx) === urls(uck) && urls(ucx).includes('pubmed') && urls(ucx).includes('sied')), `${urls(ucx)} | ${urls(uck)}`);
ucx.lib.addBookmark({ url: 'https://pubchem.ncbi.nlm.nih.gov', title: 'PubChem' });
ok('guardar uno acá aparece allá', await until(() => uck.lib.isBookmarked('https://pubchem.ncbi.nlm.nih.gov')));
ok('y allá se redibuja', uck.merged > 0);
uck.lib.removeBookmark('https://sied.umaza.edu.ar');
ok('quitar uno allá lo quita acá', await until(() => !ucx.lib.isBookmarked('https://sied.umaza.edu.ar')));
const first = ucx.lib.listBookmarks().at(-1);
ucx.lib.moveBookmark(first.id, 0);
ok('reordenar acá reordena allá', await until(() => uck.lib.listBookmarks()[0]?.url === first.url));
const id = uck.lib.listBookmarks().find((b) => b.url === 'https://pubchem.ncbi.nlm.nih.gov').id;
uck.lib.updateBookmark(id, { title: 'PubChem (compuestos)' });
ok('renombrar allá renombra acá', await until(() => ucx.lib.listBookmarks().find((b) => b.url.includes('pubchem'))?.title === 'PubChem (compuestos)'));

console.log('\n6. Llaves y olvido');
const intruso = await new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PA}`);
  const hand = secret.dialStart('f'.repeat(64), uckId, ucxId);
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: 2, id: uckId, ...hand.hello })));
  ws.on('message', (raw) => ws.send(JSON.stringify({ t: 'proof', v: 2, mac: hand.finish(JSON.parse(raw)).mine })));
  ws.on('close', (code) => resolve(code));
  ws.on('error', () => {});
});
ok('una llave falsa se corta', intruso === 4003, String(intruso));
ok('y no tumba la conexión de verdad', uck.link.state().peers[0].online);
const web = await new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PA}`, { origin: 'https://mala.example' });
  ws.on('open', () => resolve('entró'));
  ws.on('error', () => resolve('cortada'));
});
ok('una página web no puede ni conectarse', web === 'cortada', web);
const mudo = await new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PA}`);
  ws.on('close', (code) => resolve(code));
  ws.on('error', () => {});
});
ok('quien no se presenta en 5 segundos se corta', mudo === 4001, String(mudo));
ucx.link.setName('UCX');
ok('renombrar este equipo se ve del otro lado al toque', await until(() => uck.link.state().peers[0].name === 'UCX'));

/* Alguien ocupa el lugar de la UCX mientras está apagada: dice ser ella y
   contesta el saludo. Hasta la 1.23.7 se llevaba la llave, las pestañas y los
   favoritos. */
const llave = ucx.doc.data.peers[0].key;
ok('los dos guardaron la misma llave', llave === uck.doc.data.peers[0].key);
ucx.link.setEnabled(false);
await until(() => !uck.link.state().peers[0].online);
await sleep(300);
const oido = [];
const falso = new WebSocketServer({ port: PA, host: '127.0.0.1' });
falso.on('connection', (ws) => ws.on('message', (raw) => {
  oido.push(raw.toString());
  const m = JSON.parse(raw);
  if (m.t !== 'hello') return;
  const { n, e, mine } = secret.dialAnswer('0'.repeat(64), ucxId, m.id, m);
  ws.send(JSON.stringify({ t: 'proof', v: 2, n, e, mac: mine }));
  ws.send(JSON.stringify({ t: 'ready', v: 2, id: ucxId, name: 'UCX' }));
}));
await until(() => oido.length > 0, 20000);
await sleep(500);
ok('a un impostor solo le llega el saludo', oido.length > 0 && oido.every((m) => JSON.parse(m).t === 'hello'), oido.join(' '));
ok('sin la llave ni el nombre del equipo', !oido.join().includes(llave) && !oido.join().includes(uck.link.state().me.name));
ok('y no queda como conectado', !uck.link.state().peers[0].online);
for (const c of falso.clients) c.terminate();
await new Promise((r) => falso.close(r));
ucx.link.setEnabled(true);
ok('cuando vuelve la de verdad, se conectan', await until(() => uck.link.state().peers[0].online && ucx.link.state().peers[0].online, 20000));

// Un equipo emparejado con la versión anterior: esa llave viajó, no se usa más.
{
  const doc = memDoc();
  await doc.write({ id: 'equipo-viejo', name: 'UCX', enabled: false, peers: [{ id: 'otro-equipo', name: 'UCK1', key: 'a'.repeat(64), addrs: ['192.168.0.9'] }], outbox: [{ id: 'x', to: 'otro-equipo', url: 'https://a.com' }] });
  const viejo = createLink({ doc, library: ucx.lib, port: 18733, log: () => {} });
  await viejo.load();
  ok('una llave del protocolo viejo se descarta, y se recuerda a quién volver a emparejar', viejo.state().peers.length === 0 && viejo.state().old.join() === 'UCK1');
}
ucx.link.forget(uckId);
ok('olvidar acá', ucx.link.state().peers.length === 0);
ok('hace que el otro también olvide', await until(() => uck.link.state().peers.length === 0));

console.log('\nOlvidar con el otro apagado, y apagar a tiempo');
{
  const emparejar = async () => {
    const r = await uck.link.pair('127.0.0.1', ucx.link.openPairing().pin, PA);
    await until(() => ucx.link.state().peers[0]?.online && uck.link.state().peers[0]?.online);
    return r;
  };
  await emparejar();
  const antes = ucx.link.state().peers[0].pairedAt;
  await sleep(700);
  uck.link.setEnabled(false);
  ok('al apagarse, «visto» es la hora en que se dejaron de ver', Date.now() - uck.link.state().peers[0].lastSeen < 300);
  await until(() => !ucx.link.state().peers[0].online);
  ucx.link.forget(uckId);
  ok('el que está apagado todavía no se enteró', uck.link.state().peers.length === 1 && ucx.doc !== null);
  uck.link.setEnabled(true);
  ok('cuando vuelve, se entera', await until(() => uck.link.state().peers.length === 0, 20000));
  await sleep(700);
  ok('y su llave no queda guardada', ucx.doc.data.gone.length === 0, JSON.stringify(ucx.doc.data.gone));

  await emparejar();
  ok('emparejar de nuevo se nota aunque ya se conocieran', ucx.link.state().peers[0].pairedAt > antes);
  const dos = ucx.link.state().peers[0].pairedAt;
  await emparejar();
  ok('también sin haberse olvidado', ucx.link.state().peers.length === 1 && ucx.link.state().peers[0].pairedAt > dos);

  // Olvidado sin despedida (la versión anterior, o datos borrados): no se borra solo, se dice.
  uck.link.setEnabled(false);
  ucx.link.forget(uckId);
  await until(() => ucx.doc.data.gone?.length === 1);
  const sinMemoria = structuredClone(ucx.doc.data);
  ucx.link.stop();
  await sleep(400);
  const doc = memDoc();
  await doc.write({ ...sinMemoria, gone: [], enabled: true });
  const otro = createLink({ doc, library: ucx.lib, port: PA, log: () => {} });
  await otro.load();
  uck.link.setEnabled(true);
  ok('si el otro ya no lo conoce, lo dice', await until(() => uck.link.state().peers[0]?.stranger, 20000));
  ok('pero no lo borra', uck.link.state().peers.length === 1);
  await uck.link.pair('127.0.0.1', otro.openPairing().pin, PA);
  ok('y emparejarlos lo arregla', await until(() => uck.link.state().peers[0].online && !uck.link.state().peers[0].stranger));

  // Apagar justo mientras se saludan: antes terminaba de conectarse igual.
  let colgadas = 0;
  for (let i = 0; i < 14; i++) {
    uck.link.setEnabled(false); otro.setEnabled(false);
    await sleep(60);
    uck.link.setEnabled(true); otro.setEnabled(true);
    await sleep(298 + i);
    otro.setEnabled(false);
    await sleep(120);
    if (otro.state().peers[0].online) colgadas++;
  }
  ok('apagado mientras se conecta, no queda conectado', colgadas === 0, String(colgadas));
  otro.stop();
}

ucx.link.stop();
uck.link.stop();
console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
process.exit(fail ? 1 : 0);
