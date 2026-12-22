/* ═══════════════════════════════════════════════════════════════════════════
   La omnibox: qué es dirección y qué es búsqueda.
   Cada caso es algo que una persona tipea de verdad. Equivocarse para un lado
   lleva a una página de error; para el otro, a Google cuando querías tu dev
   server. Los dos duelen.
   ═══════════════════════════════════════════════════════════════════════════ */

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const omni = require('../src/omni.cjs');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };

const url = (input) => omni.classify(input);
const isUrl = (input, expected) => {
  const r = url(input);
  ok(`"${input}" → ${expected}`, r?.type === 'url' && r.url === expected, JSON.stringify(r));
};
const isSearch = (input) => {
  const r = url(input);
  ok(`"${input}" → búsqueda`, r?.type === 'search', JSON.stringify(r));
};

console.log('\n1. Direcciones');
isUrl('google.com', 'https://google.com');
isUrl('  github.com/kiddshady  ', 'https://github.com/kiddshady');
isUrl('es.wikipedia.org/wiki/Paracetamol', 'https://es.wikipedia.org/wiki/Paracetamol');
isUrl('https://ejemplo.com/a?b=c', 'https://ejemplo.com/a?b=c');
isUrl('http://neverssl.com', 'http://neverssl.com');
isUrl('localhost:3000', 'http://localhost:3000');
isUrl('localhost', 'http://localhost');
isUrl('192.168.0.10:4747/estado', 'http://192.168.0.10:4747/estado');
isUrl('app.localhost:5173', 'http://app.localhost:5173');
isUrl('umaza.edu.ar', 'https://umaza.edu.ar');
isUrl('about:blank', 'about:blank');
isUrl('view-source:https://ejemplo.com', 'view-source:https://ejemplo.com');
isUrl('C:\\tools\\Nexus\\README.md', 'file:///C:/tools/Nexus/README.md');
isUrl('prism://historial', 'prism://historial');
isUrl('notas.md/x', 'https://notas.md/x');
// Con espacios en la ruta: la barra muestra la dirección legible, y un Enter
// (para recargar) la volvía a mandar. Antes terminaba en Google.
isUrl('https://campus.umaza.edu.ar/pluginfile.php/123/Guía TP 3.pdf', 'https://campus.umaza.edu.ar/pluginfile.php/123/Gu%C3%ADa%20TP%203.pdf');
isUrl('file:///C:/Users/fran/Mis documentos/Apuntes.pdf', 'file:///C:/Users/fran/Mis%20documentos/Apuntes.pdf');
isUrl('https://ejemplo.com/?q=hola mundo', 'https://ejemplo.com/?q=hola%20mundo');
isUrl('C:\\Users\\fran\\Mis documentos\\Apuntes.pdf', 'file:///C:/Users/fran/Mis%20documentos/Apuntes.pdf');
isUrl('C:\\Apuntes\\Farmaco #3.pdf', 'file:///C:/Apuntes/Farmaco%20%233.pdf');

// Los equipos de la red por su nombre, IPv6, dominios con eñe y espacios sin https://.
isUrl('uck1:8080', 'http://uck1:8080');
isUrl('uck1:8731/estado', 'http://uck1:8731/estado');
isUrl('router/', 'http://router/');
isUrl('[::1]:3000', 'http://[::1]:3000/');
isUrl('ñandú.com.ar', 'https://ñandú.com.ar');
isUrl('sied.umaza.edu.ar/Guia TP 3.pdf', 'https://sied.umaza.edu.ar/Guia%20TP%203.pdf');

console.log('\n2. Búsquedas');
isSearch('km/h');
isSearch('y/o');
isSearch('mateo:10');
isSearch('uck1:99999');
isSearch('mg/ml a g/l');
isSearch('github.com cosas');
isSearch('qué.pasó');
isSearch('paracetamol dosis pediatrica');
isSearch('hola');
isSearch('notas.txt');
isSearch('999.1.1.1');
isSearch('javascript:alert(1)');
isSearch('prism://noexiste');
isSearch('https://');
isSearch('qué es un AINE');
isSearch('https://github.com cosas');
isSearch('http:// algo');

console.log('\n3. Buscadores');
const g = omni.classify('a b', 'google');
ok('Google codifica la consulta', g.url === 'https://www.google.com/search?q=a%20b', g.url);
const d = omni.classify('ñandú', 'duckduckgo');
ok('DuckDuckGo con eñe', d.url === 'https://duckduckgo.com/?q=%C3%B1and%C3%BA', d.url);
ok('un buscador desconocido cae a Google', omni.classify('x y', 'nada').url.startsWith('https://www.google.com/'));
ok('vacío → null', omni.classify('   ') === null);

console.log('\n4. Páginas propias');
ok('internalPage reconoce las propias', omni.internalPage('prism://ajustes') === 'ajustes');
ok('y rechaza las ajenas', omni.internalPage('prism://../etc') === null && omni.internalPage('https://x.com') === null);

console.log('\n5. Mostrar una URL');
const s = omni.splitForDisplay('https://www.ejemplo.com/ruta/%C3%B1?q=1');
ok('https no muestra esquema', s.scheme === '' && s.secure === 'https', JSON.stringify(s));
ok('el host va aparte', s.host === 'www.ejemplo.com');
ok('el resto se decodifica', s.rest === '/ruta/ñ?q=1', s.rest);
ok('http sí muestra el esquema (no es seguro)', omni.splitForDisplay('http://a.com/').scheme === 'http://');
ok('la raíz no deja una barra suelta', omni.splitForDisplay('https://a.com/').rest === '');
ok('bareHost saca el www', omni.bareHost('https://www.youtube.com/watch') === 'youtube.com');
ok('originOf', omni.originOf('https://meet.google.com/abc') === 'https://meet.google.com');

console.log('\n6. Sugerencias remotas');
ok('formato OpenSearch', JSON.stringify(omni.parseRemoteSuggest(['q', ['a', ' b ', 3, '']])) === '["a","b"]');
ok('basura → vacío', omni.parseRemoteSuggest({ x: 1 }).length === 0 && omni.parseRemoteSuggest(null).length === 0);

console.log('\n7. Comandos');
const cmds = [{ word: 'moodle', url: 'https://sied.umaza.edu.ar/' }, { word: 'gh', url: 'https://github.com/' }, { word: 'mail', url: 'https://mail.google.com/' }];
const c1 = omni.classify('moodle', 'google', cmds);
ok('la palabra sola lleva a su dirección', c1?.type === 'url' && c1.url === 'https://sied.umaza.edu.ar/' && c1.command === 'moodle', JSON.stringify(c1));
ok('sin importar mayúsculas ni espacios', omni.classify('  Moodle ', 'google', cmds)?.command === 'moodle');
ok('con algo más es una búsqueda (no se combinan)', omni.classify('moodle farmaco', 'google', cmds)?.type === 'search');
ok('un sitio con punto sigue siendo un sitio', omni.classify('gh.io', 'google', cmds)?.url === 'https://gh.io');
ok('sin comandos, la palabra se busca', omni.classify('moodle')?.type === 'search');
ok('una palabra que no es comando se busca', omni.classify('moodl', 'google', cmds)?.type === 'search');
ok('commandsStarting sugiere por el principio', JSON.stringify(omni.commandsStarting('m', cmds).map((c) => c.word)) === '["moodle","mail"]');
ok('y no repite el exacto', omni.commandsStarting('gh', cmds).length === 0);
ok('ni sugiere con espacios', omni.commandsStarting('m x', cmds).length === 0);
const cc = omni.cleanCommand({ word: ' Moodle ', url: 'sied.umaza.edu.ar' });
ok('cleanCommand normaliza palabra y dirección', cc.word === 'moodle' && cc.url === 'https://sied.umaza.edu.ar', JSON.stringify(cc));
ok('acepta páginas propias', omni.cleanCommand({ word: 'h', url: 'prism://historial' }).url === 'prism://historial');
const bad = (w, u) => { try { omni.cleanCommand({ word: w, url: u }); return false; } catch { return true; } };
ok('rechaza palabra con espacio', bad('mi campus', 'umaza.edu.ar'));
ok('rechaza palabra con punto', bad('a.b', 'umaza.edu.ar'));
ok('rechaza dirección que es una búsqueda', bad('x', 'hola que tal'));
ok('rechaza javascript:', bad('x', 'javascript:alert(1)'));
ok('rechaza vacíos', bad('', 'umaza.edu.ar') && bad('x', ''));

console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
process.exit(fail ? 1 : 0);
