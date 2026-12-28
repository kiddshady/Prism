/* ═══════════════════════════════════════════════════════════════════════════
   Historial y favoritos: lo que la omnibox sugiere y lo que queda guardado.
   ═══════════════════════════════════════════════════════════════════════════ */

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { createLibrary, recordable } = require('../src/library.cjs');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };

/* Un disco en memoria: lo que se escribe se puede volver a leer. */
function memDoc() {
  let data = null;
  return { read: async () => structuredClone(data), write: async (d) => { data = structuredClone(d); }, get data() { return data; } };
}

let clock = Date.UTC(2026, 8, 24, 12);
const DAY = 86_400_000;
const hist = memDoc();
const books = memDoc();
const lib = createLibrary({ historyDoc: hist, bookmarksDoc: books, now: () => clock });
await lib.load();

console.log('\n1. Qué se registra');
ok('http y https sí', recordable('https://a.com') && recordable('http://a.com'));
ok('las páginas propias no', !recordable('prism://nueva'));
ok('about:blank no', !recordable('about:blank'));
ok('data: no', !recordable('data:text/html,hola'));
{
  const lib = createLibrary({});
  lib.visit(`https://infla.com/#${'a'.repeat(1_900_000)}`);
  lib.visit(`https://larga.com/#${'a'.repeat(9000)}`);
  ok('una dirección inflada no se guarda; una larga de verdad, sí', lib.visitCount === 1);
}

console.log('\n2. Visitas');
lib.visit('https://www.youtube.com/watch?v=1', 'Video uno');
clock += 5000;
lib.visit('https://www.youtube.com/watch?v=1', 'Video uno');
ok('un reload no duplica la visita', lib.listVisits().length === 1, String(lib.listVisits().length));
clock += 2 * 60_000;
lib.visit('https://www.youtube.com/watch?v=1');
ok('pasado un minuto, sí es otra visita', lib.listVisits().length === 2);
lib.visit('https://github.com/kiddshady/Prism', '');
lib.setTitle('https://github.com/kiddshady/Prism', 'kiddshady/Prism');
ok('el título llega después y se asienta', lib.listVisits()[0].title === 'kiddshady/Prism', lib.listVisits()[0].title);
const antes = lib.listVisits().length;
lib.visit('https://www.youtube.com/', 'YouTube');
lib.visit('https://github.com/otra', 'Otra');
clock += 3000;
lib.visit('https://www.youtube.com/', 'YouTube');
ok('visitas intercaladas de otra pestaña no duplican', lib.listVisits().length === antes + 2, String(lib.listVisits().length - antes));
ok('y la repetida sube al primer lugar', lib.listVisits()[0].url === 'https://www.youtube.com/');
lib.visit('prism://historial', 'Historial');
ok('las internas no entran', lib.listVisits().every((v) => !v.url.startsWith('prism:')));

console.log('\n3. Sugerencias');
clock -= 40 * DAY;
lib.visit('https://www.reddit.com/r/argentina', 'r/argentina');
clock += 40 * DAY;
for (let i = 0; i < 3; i++) { clock += 61_000; lib.visit('https://redline.local.test/', 'Redline'); }
lib.visit('https://es.wikipedia.org/wiki/Ibuprofeno', 'Ibuprofeno - Wikipedia');

let r = lib.suggest('you');
ok('el host que empieza así va primero', r.items[0]?.url.includes('youtube.com'), JSON.stringify(r.items[0]));
ok('autocompleta el host en línea', r.inline === 'youtube.com', String(r.inline));
r = lib.suggest('red');
ok('reciente y frecuente le gana a viejo', r.inline === 'redline.local.test', String(r.inline));
r = lib.suggest('ibupro');
ok('matchea por palabra del título', r.items.some((i) => i.url.includes('Ibuprofeno')));
ok('pero no autocompleta sobre el título', r.inline === null, String(r.inline));
ok('vacío no sugiere nada', lib.suggest('  ').items.length === 0);
ok('con espacios no autocompleta', lib.suggest('you tube').inline === null);

console.log('\n4. Favoritos');
const added = lib.toggleBookmark({ url: 'https://umaza.edu.ar/', title: 'UMaza' });
ok('toggle agrega', added === true && lib.isBookmarked('https://umaza.edu.ar/'));
r = lib.suggest('umaza');
ok('un favorito se sugiere aunque no esté en el historial', r.items[0]?.kind === 'bookmark', JSON.stringify(r.items));
lib.toggleBookmark({ url: 'https://www.youtube.com/', title: 'YouTube' });
const sinHist = { history: false };
r = lib.suggest('you', 6, sinHist);
ok('sin historial: el favorito sigue apareciendo', r.items.length === 1 && r.items[0].kind === 'bookmark', JSON.stringify(r.items));
ok('sin historial: no aparece el video visitado', !r.items.some((i) => i.url.includes('watch')));
ok('sin historial: completa con el host del favorito', r.inline === 'youtube.com', String(r.inline));
r = lib.suggest('red', 6, sinHist);
ok('sin historial: lo visitado no se sugiere', r.items.length === 0, JSON.stringify(r.items));
ok('sin historial: ni se autocompleta', r.inline === null, String(r.inline));
ok('con historial vuelve a aparecer', lib.suggest('red').inline === 'redline.local.test');
lib.toggleBookmark({ url: 'https://www.youtube.com/' });
ok('toggle de nuevo lo saca', lib.toggleBookmark({ url: 'https://umaza.edu.ar/' }) === false && !lib.isBookmarked('https://umaza.edu.ar/'));
const b1 = lib.addBookmark({ url: 'https://a.com/', title: 'A' });
const b2 = lib.addBookmark({ url: 'https://b.com/', title: 'B' });
ok('los nuevos van primero', lib.listBookmarks()[0].id === b2.id);
lib.moveBookmark(b2.id, 1);
ok('se pueden reordenar', lib.listBookmarks()[0].id === b1.id);
lib.updateBookmark(b1.id, { title: '  Ahora  ' });
ok('se pueden renombrar', lib.listBookmarks()[0].title === 'Ahora');

console.log('\n5. Sitios frecuentes');
const top = lib.topSites(3);
ok('agrupa por host', new Set(top.map((t) => new URL(t.url).hostname)).size === top.length);
ok('el más usado va primero', top[0].url.includes('redline') || top[0].url.includes('youtube'), JSON.stringify(top.map((t) => t.url)));

console.log('\n6. Borrar');
const ids = lib.listVisits({ query: 'wikipedia' }).map((v) => v.id);
ok('buscar filtra', ids.length === 1);
lib.removeVisits(ids);
ok('borrar una visita la saca de las sugerencias', !lib.suggest('ibupro').items.length);
const n = lib.clearHistory(clock - 10 * DAY);
ok('borrar un rango deja lo viejo', n > 0 && lib.listVisits().some((v) => v.url.includes('reddit')), String(n));

/* Borrar un día: tres días seguidos con visitas, se borra el del medio. */
const reloj = clock;
const t0 = new Date(clock + 3 * DAY).setHours(0, 0, 0, 0);
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
for (const [k, h] of [[0, 23], [1, 0], [1, 9], [1, 23.9], [2, 0.1]]) {
  clock = t0 + k * DAY + h * 3_600_000;
  lib.visit(`https://dia${k}.com/${h}`, `Día ${k}`);
}
const days = lib.visitDays();
ok('las visitas se cuentan por día local', days[dayKey(t0)] === 1 && days[dayKey(t0 + DAY)] === 3 && days[dayKey(t0 + 2 * DAY)] === 1, JSON.stringify(days));
const nDia = lib.clearHistory(t0 + DAY, t0 + 2 * DAY);
const quedan = lib.visitDays();
ok('borrar un día saca solo ese día', nDia === 3 && !quedan[dayKey(t0 + DAY)] && quedan[dayKey(t0)] === 1 && quedan[dayKey(t0 + 2 * DAY)] === 1, `${nDia} ${JSON.stringify(quedan)}`);
ok('y lo de antes sigue', lib.listVisits().some((v) => v.url.includes('reddit')));
lib.removeVisits(lib.listVisits({ query: 'dia' }).map((v) => v.id));
clock = reloj;

console.log('\n7. Disco');
await lib.flushAll();
ok('se escribió el historial', Array.isArray(hist.data?.visits) && hist.data.visits.length > 0);
ok('se escribieron los favoritos', books.data?.bookmarks?.length === 2);
const lib2 = createLibrary({ historyDoc: hist, bookmarksDoc: books, now: () => clock });
await lib2.load();
ok('vuelve a cargar igual', lib2.listVisits().length === lib.listVisits().length && lib2.listBookmarks().length === 2);
ok('y el índice se reconstruye', lib2.suggest('red').inline === 'reddit.com', String(lib2.suggest('red').inline));

console.log('\n8. Importar favoritos');
const before = lib2.listBookmarks().map((b) => b.url);
const imp = lib2.importBookmarks([
  { url: before[0], title: 'repetido' },
  { url: 'https://umaza.edu.ar/', title: 'UMaza', createdAt: Date.UTC(2020, 0, 1) },
  { url: 'https://umaza.edu.ar/', title: 'UMaza otra vez' },
  { url: 'javascript:alert(1)', title: 'bookmarklet' },
  { url: 'https://pubchem.ncbi.nlm.nih.gov/', title: '' },
]);
ok('suma lo nuevo y cuenta lo repetido', imp.added === 2 && imp.repeated === 2, JSON.stringify(imp));
const after = lib2.listBookmarks();
ok('lo que ya tenías queda arriba, en su orden', before.every((u, i) => after[i].url === u));
ok('lo importado va al final, en el orden de origen', after.at(-2).url === 'https://umaza.edu.ar/' && after.at(-1).url.startsWith('https://pubchem'));
ok('conserva la fecha de origen', after.at(-2).createdAt === Date.UTC(2020, 0, 1));
ok('los ids no chocan', new Set(after.map((b) => b.id)).size === after.length);
ok('importar lo mismo otra vez no suma nada', lib2.importBookmarks([{ url: 'https://umaza.edu.ar/' }]).added === 0);

console.log('\n9. Un título que no para no frena el guardado');
{
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let writes = 0;
  const d = memDoc();
  const counted = { read: d.read, write: async (x) => { writes++; await d.write(x); } };
  const l = createLibrary({ historyDoc: counted, bookmarksDoc: memDoc(), saveDelay: 60, maxWait: 250 });
  await l.load();
  l.visit('https://reloj.app/', '25:00');
  // Un pomodoro: el título cambia cada 20 ms, más rápido que la espera.
  let n = 0;
  const tick = setInterval(() => l.setTitle('https://reloj.app/', `24:${String(59 - (n++ % 60)).padStart(2, '0')}`), 20);
  await sleep(400);
  ok('la visita llega al disco igual, por el tope', writes >= 1 && d.data?.visits?.some((v) => v.url === 'https://reloj.app/'), `escrituras: ${writes}`);
  const w0 = writes;
  await sleep(500);
  ok('y el título solo no la vuelve a apurar', writes === w0, `escrituras de más: ${writes - w0}`);
  l.visit('https://otra.com/', 'Otra');
  await sleep(400);
  clearInterval(tick);
  ok('una visita nueva sí, aunque el título siga cambiando', d.data.visits.some((v) => v.url === 'https://otra.com/'));
  l.setTitle('https://reloj.app/', 'último');
  await l.flushAll();
  ok('al cerrar se escribe lo que quedaba (el último título)', d.data.visits.find((v) => v.url === 'https://reloj.app/').title === 'último');
}

console.log('\n10. Un archivo que no se pudo leer no se pisa');
{
  let written = null;
  const locked = {
    read: async () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); },
    write: async (x) => { written = x; },
    writeSync: (x) => { written = x; },
  };
  const l = createLibrary({ historyDoc: locked, bookmarksDoc: locked, saveDelay: 10, maxWait: 20 });
  await l.load();
  l.visit('https://a.com/', 'A');
  l.addBookmark({ url: 'https://a.com/', title: 'A' });
  await new Promise((r) => setTimeout(r, 80));
  await l.flushAll();
  l.visit('https://b.com/', 'B');
  l.flushAllSync();
  ok('ni el historial ni los favoritos se escriben encima', written === null, JSON.stringify(written)?.slice(0, 80));
  ok('pero en memoria andan', l.listVisits().length === 2 && l.listBookmarks().length === 1);
}

console.log('\n11. El apagado de Windows: sincrónico');
{
  const d = memDoc();
  let sync = 0;
  const l = createLibrary({ historyDoc: { read: d.read, write: d.write, writeSync: (x) => { sync++; d.write(x); } }, bookmarksDoc: memDoc() });
  await l.load();
  l.visit('https://apagado.com/', 'Apagado');
  l.flushAllSync();
  ok('lo pendiente se escribe en el acto', sync === 1 && d.data?.visits?.length === 1);
  l.flushAllSync();
  ok('y sin nada pendiente no escribe', sync === 1);
}

console.log('\n12. Íconos que no cargan');
{
  const l = createLibrary({ historyDoc: memDoc(), bookmarksDoc: memDoc(), now: () => clock });
  await l.load();
  let avisos = 0;
  l.onIcons = () => { avisos++; };
  const O = 'https://ollama.com';
  const icons = [`${O}/192.png`, `${O}/512.png`, `${O}/16.png`, `${O}/32.png`];
  const visitar = (url = `${O}/`) => { const i = l.pickIcon(url, icons); l.settleIcon(url, icons, i); return i; };
  const icono = (url) => l.listBookmarks().find((b) => b.url === url).favicon;
  ok('de entrada, el primero que declara la página', visitar() === icons[0]);
  l.addBookmark({ url: `${O}/settings`, title: 'Ollama', favicon: icons[0] });
  l.addBookmark({ url: 'https://docs.com/hoja', title: 'Hoja', favicon: 'https://docs.com/hoja.ico' });
  l.setFavicon('https://docs.com/', 'https://docs.com/doc.ico');
  ok('el que falla se anota una vez', l.iconFailed(icons[0]) && !l.iconFailed(icons[0]));
  visitar(); l.iconFailed(icons[1]);
  ok('se llega al primero que carga', visitar() === icons[2]);
  ok('el favorito guardado con el roto toma el que anda', icono(`${O}/settings`) === icons[2] && l.syncState().items.some((b) => b.favicon === icons[2]));
  ok('y se avisa para repintar la barra', avisos > 0, String(avisos));
  const antes = avisos;
  ok('el que ya andaba se mantiene', visitar() === icons[2] && avisos === antes);
  l.iconFailed('https://docs.com/hoja.ico');
  ok('uno roto muestra el del sitio', icono('https://docs.com/hoja') === 'https://docs.com/doc.ico');
  l.settleIcon('https://docs.com/', ['https://docs.com/doc.ico'], 'https://docs.com/doc.ico');
  ok('pero otra página del sitio no le cambia el suyo', l.syncState().items.some((b) => b.favicon === 'https://docs.com/hoja.ico'));
  icons.forEach((i) => l.iconFailed(i));
  ok('si fallan todos, queda el primero', l.pickIcon(`${O}/`, icons) === icons[0]);
}

{
  const l = createLibrary({ historyDoc: memDoc(), bookmarksDoc: memDoc() });
  await l.load();
  const larga = `https://larga.com/?x=${'a'.repeat(5000)}`;
  l.addBookmark({ url: larga, title: 'Larga' });
  l.addBookmark({ url: 'https://corta.com/', title: 'Corta' });
  ok('(llega un cambio del otro equipo)', l.mergeSync({ items: [{ url: 'https://otra.com/', title: 'Otra', createdAt: 5, at: 5 }], gone: {}, orderAt: 0 }));
  ok('un favorito que no viaja no se pierde al mezclar', ['https://corta.com/', 'https://otra.com/', larga].every((u) => l.isBookmarked(u)));
}

console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
process.exit(fail ? 1 : 0);
