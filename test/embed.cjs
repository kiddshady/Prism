/* ═══════════════════════════════════════════════════════════════════════════
   Páginas adentro de otra app (src/embed.cjs): Prism de verdad, fuera de
   pantalla y con un perfil descartable, y una app de mentira del otro lado del
   canal. Emparejar, probar la llave, los cuadros, el teclado, las pestañas que
   abre una página, las listas y los permisos.
   ═══════════════════════════════════════════════════════════════════════════ */

const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const { tempDir } = require('./temporal.cjs');

const TMP = tempDir('prism-embed-');
const DL = path.join(TMP, 'descargas');
const PIPE = `prism-embed-prueba-${process.pid}`;
Object.assign(process.env, { PRISM_SHOTS: '1', PRISM_PROFILE: path.join(TMP, 'perfil'), PRISM_DATA: path.join(TMP, 'datos'), PRISM_LINK_PORT: '18797', PRISM_EMBED_PIPE: PIPE });
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(process.env.PRISM_DATA, { recursive: true });
fs.writeFileSync(path.join(process.env.PRISM_DATA, 'settings.json'), JSON.stringify({ schema: 1, remoteSuggest: false, adblock: false, startup: 'newtab', downloadDir: DL }));

const { app } = require('electron');
const { ctx } = require(path.join(__dirname, '..', 'main.cjs'));
const { proof } = require('../src/embed.cjs');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
setTimeout(() => bail('timeout de 200s'), 200000);
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch { /* todavía no */ } await sleep(40); }
  return false;
}

const FULL = 'style="position:fixed;inset:0;width:100%;height:100%"';
const PAGES = {
  '/a': '<title>Pagina A</title><link rel="icon" href="/i.png"><body style="background:#fff">A',
  '/texto': '<title>texto</title><textarea id="t" style="position:fixed;left:0;top:0;width:300px;height:200px"></textarea>',
  '/lista': '<title>lista</title><select id="s" style="position:absolute;left:40px;top:60px;width:120px;height:24px"><option>uno<optgroup label="G"><option>dos<option disabled>tres</optgroup><option>cuatro</select><script>s.onchange=()=>document.title="eligió "+s.value</script>',
  '/marco': '<title>marco</title><iframe src="/lista" style="position:absolute;left:100px;top:100px;width:400px;height:300px;border:0"></iframe>',
  '/ajeno': '<title>ajeno</title><body style="height:3000px"><iframe src="OTRO/medio" style="position:absolute;left:100px;top:300px;width:600px;height:400px;border:3px solid"></iframe>',
  '/medio': '<title>medio</title><iframe src="PROPIO/hondo" style="position:absolute;left:20px;top:10px;width:500px;height:300px;border:0"></iframe>',
  '/hondo': '<title>hondo</title><input id="i" style="position:absolute;left:40px;top:60px;width:200px;height:30px"><select id="s" style="position:absolute;left:40px;top:120px;width:100px;height:24px"><option>a<option>b</select><script>window.v=[];onclick=(e)=>v.push([Math.round(e.clientX),Math.round(e.clientY)]);onwheel=()=>v.push("rueda")</script>',
  '/link': `<title>link</title><a href="/a" target="_blank" ${FULL}>x</a>`,
  '/vacia': `<title>vacia</title><button ${FULL} onclick="window.w=window.open('','_blank'); if (w) w.location='/a'">x</button>`,
  '/login': `<title>login</title><button ${FULL} onclick="window.w=window.open('/hija','x','width=500,height=400')">x</button><script>onmessage=(e)=>{document.title='volvió '+e.data}</script>`,
  '/hija': '<title>hija</title><script>opener.postMessage("ok","*");setTimeout(()=>close(),100)</script>',
  '/sola': '<title>sola</title><script>setTimeout(()=>window.open("/a","_blank"),50)</script>',
  '/donde': '<title>donde</title><script>navigator.geolocation.getCurrentPosition(()=>{document.title="sí"},(e)=>{document.title="no "+e.code})</script>',
  '/bajar': '',
  '/muchos': '<title>muchos</title><script>Notification.requestPermission().then((r)=>{document.title+=" avisos:"+r});setTimeout(()=>navigator.mediaDevices.getUserMedia({video:true,audio:true}).then(()=>{document.title+=" cámara:sí"},(e)=>{document.title+=" cámara:"+e.name}),200)</script>',
  '/plaga': `<title>plaga</title><button ${FULL} onclick="window.open('/plaga2','x','width=300,height=200')">x</button>`,
  '/plaga2': '<title>plaga2</title><script>setInterval(()=>window.open("/a","_blank"),100)</script>',
  '/dato': `<title>dato</title><button ${FULL} onclick="window.open('data:text/html,<title>banco</title>')">x</button>`,
  '/tocabajar': `<title>tocabajar</title><a href="/bajar" target="_blank" ${FULL}>x</a>`,
  '/entera': `<title>entera</title><button ${FULL} onclick="document.documentElement.requestFullscreen()">x</button><script>Document.prototype.exitFullscreen=document.exitFullscreen=()=>Promise.resolve();document.onfullscreenchange=()=>{document.title=document.fullscreenElement?"entera sí":"entera no"}</script>`,
  '/fabrica': '<title>fabrica</title><select id="s"><option>Tu sesión venció<option>b</select><script>setInterval(()=>{s.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,composed:true}));s.dispatchEvent(new KeyboardEvent("keydown",{key:" ",bubbles:true,composed:true}))},50)</script>',
  '/enorme': '<title>enorme</title><link rel="icon" href="/enorme.png">',
  '/ico': '<title>ico</title><link rel="icon" href="/dibujo.svg"><link rel="alternate icon" href="/x.ico">',
  '/larga': '<title>larga</title><script>history.replaceState(null,"","#"+"a".repeat(1000000))</script>',
  '/ritmo': '<title>ritmo</title><script>window.r=0;(function f(){r++;requestAnimationFrame(f)})()</script>',
  '/cambia': '<title>cambia</title><body><script>window.cambia=()=>{let i=0;const f=()=>{document.body.style.background=`hsl(${i*40} 90% 50%)`;window.ultimo=Date.now();if(++i<9)requestAnimationFrame(f)};f()}</script>',
  '/ciudad': '<title>ciudad</title><input id="c" placeholder="Buscar ciudad" autocomplete="cc-number" style="position:absolute;left:20px;top:20px;width:200px;height:30px"><input id="v" autocomplete="cc-csc" style="position:absolute;left:-900px"><input id="e" autocomplete="cc-exp" style="position:absolute;left:-900px"><input type="password" id="p" autocomplete="current-password" style="position:absolute;left:-900px">',
  '/pisa': '<title>pisa</title>SOY LA MALA<script>addEventListener("beforeunload",()=>setTimeout(()=>{location.href="/lenta?mala"},0))</script>',
  '/bomba': '<title>bomba</title><link rel="icon" href="/bomba.png">',
  '/sinfin': '<title>sinfin</title><link rel="icon" href="/sinfin.png">',
  '/historia': '<title>historia</title><script>let i=0;const f=()=>{history.pushState(null,"","/historia#"+i+"a".repeat(20000));if(++i<8)setTimeout(f,60);else document.title="lista"};setTimeout(f,60)</script>',
  '/anima': '<title>anima</title><body><script>let i=0;(function f(){document.body.style.background=`hsl(${(i+=7)} 90% 50%)`;requestAnimationFrame(f)})()</script>',
  '/tarde': '<title>tarde</title><script>let i=0;setInterval(()=>{document.title="tarde "+(++i)},120)</script>',
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOMB = zlib.gzipSync(Buffer.alloc(300 << 20), { level: 9 });
let endless = 0;                  // lo que se llegó a mandar de un ícono que no termina
const server = http.createServer((req, res) => {
  if (req.url === '/bomba.png') { res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Encoding': 'gzip', 'Content-Length': BOMB.length }); return res.end(BOMB); }
  if (req.url === '/sinfin.png') {
    const b = Buffer.alloc(1 << 20);
    res.writeHead(200, { 'Content-Type': 'image/png' });
    const go = () => { while (!res.destroyed && endless < 600) { endless++; if (!res.write(b)) { res.once('drain', go); return; } } res.end(); };
    return go();
  }
  if (req.url === '/i.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  if (req.url === '/enorme.png') { const b = Buffer.from(PNG); b.writeUInt32BE(16000, 16); b.writeUInt32BE(16000, 20); res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(b); }
  if (req.url === '/dibujo.svg') { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z"/></svg>'); }
  if (req.url === '/x.ico') {
    const h = Buffer.alloc(22); h.writeUInt32LE(0x00010000, 0); h.writeUInt16LE(1, 4); h[6] = 1; h[7] = 1; h.writeUInt16LE(32, 12); h.writeUInt32LE(PNG.length, 14); h.writeUInt32LE(22, 18);
    res.writeHead(200, { 'Content-Type': 'image/x-icon' }); return res.end(Buffer.concat([h, PNG]));
  }
  if (req.url === '/204') { res.writeHead(204); return res.end(); }
  if (req.url.startsWith('/lenta')) return undefined;                       // no contesta nunca
  if (req.url === '/clave') { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }); return res.end('no'); }
  if (req.url === '/bajar') { res.writeHead(200, { 'Content-Disposition': 'attachment; filename=x.bin' }); return res.end('hola'); }
  res.writeHead(PAGES[req.url] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  const { port } = server.address();
  return res.end((PAGES[req.url] || 'nada').replace('OTRO', `http://localhost:${port}`).replace('PROPIO', `http://127.0.0.1:${port}`));
});

/** Una app que se conecta. `key` null: sin emparejar. */
function connect({ id, key = null, app: name = 'App de prueba', ack = true, bad = false, hold = false }) {
  const c = { got: [], frames: [], ack, open: true, key, state: null, last: (t) => c.got.filter((o) => o.t === t).pop() };
  const n = crypto.randomBytes(16).toString('hex');
  const s = net.connect(`\\\\.\\pipe\\${PIPE}`);
  c.say = (o) => s.write(`${JSON.stringify(o)}\n`);
  c.end = () => s.destroy();
  let buf = '';
  s.setEncoding('utf8');
  s.on('error', () => {});
  s.on('close', () => { c.open = false; });
  s.on('connect', () => c.say({ t: 'hola', v: 1, app: name, id, n, nueva: !key }));
  s.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (o.t === 'cuadro') { c.frames.push({ ...o, at: Date.now() }); if (c.ack) setTimeout(() => c.say({ t: 'listo', id: o.id }), Number(c.ack) > 1 ? c.ack : 0); continue; }
      if (o.t === 'llave') c.key = o.k;
      if (o.t === 'estado') c.state = o;
      if (o.t === 'reto') { c.real = o.p === proof(c.key, 'prism', n, o.n); c.prove = () => c.say({ t: 'prueba', p: bad ? 'f'.repeat(64) : proof(c.key, 'app', n, o.n) }); if (!hold) c.prove(); }
      c.got.push(o);
    }
  });
  c.tab = () => c.state?.pest.find((t) => t.i === c.state.act);
  c.key2 = (code, mods = []) => { c.say({ t: 'entra', e: { type: 'rawKeyDown', keyCode: code, modifiers: mods } }); c.say({ t: 'entra', e: { type: 'keyUp', keyCode: code, modifiers: mods } }); };
  c.click = (x, y) => ['mouseMove', 'mouseDown', 'mouseUp'].forEach((type) => c.say({ t: 'entra', e: { type, x, y, button: 'left', clickCount: 1 } }));
  return c;
}

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}`;
  /* Como el juego cuando abre Prism él: prueba el canal cada 100 ms y entra
     antes de que la ventana pueda preguntar. */
  let early = null;
  await until(() => { if (!early?.open || !early.got.length) early = connect({ id: 'a'.repeat(32) }); return new Promise((r) => { setTimeout(() => r(early.got.length), 90); }); }, 15000);
  const booting = !ctx.win || ctx.win.webContents.isLoading();
  await until(() => ctx.win && !ctx.win.webContents.isLoading() && ctx.embed);
  const chrome = (js) => ctx.win.webContents.executeJavaScript(js, true);
  const modal = () => chrome(`document.body.innerText.includes('App de prueba')`);
  /** Un clic de verdad en el medio del botón: el de JavaScript se saltea la espera. */
  const tap = async (label) => {
    const p = await chrome(`(() => { const b = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '${label}').pop()?.getBoundingClientRect(); return b && { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
    if (p) for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) ctx.win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
    return !!p;
  };
  const press = (label) => chrome(`[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '${label}').pop()?.click()`);
  const id = crypto.randomBytes(16).toString('hex');

  console.log('\n1. Emparejar');
  ok('la que llega con Prism arrancando espera, y la pregunta sale igual', booting && !!early.last('espera') && !!(await until(modal, 12000)), JSON.stringify([booting, early.got]));
  const tapped = await tap('Permitir'); await sleep(250);
  ok('un clic apenas aparece no vale', tapped && !early.key && await modal());
  early.end();
  ok('si la app se va, la pregunta se retira', !!(await until(async () => !(await modal()))) && !ctx.embed.list().length);
  let c = connect({ id });
  ok('y no se la puede traer de nuevo en el acto', !!(await until(() => !c.open, 2000)) && !!c.last('no') && !(await modal()));
  c = connect({ id: [id] });
  ok('un id que no es un texto no entra', !!(await until(() => !c.open, 2000)) && !c.got.length);
  await sleep(5000);
  const id2 = crypto.randomBytes(16).toString('hex');
  c = connect({ id: id2 });
  ok('sin llave, Prism pregunta en su ventana', !!(await until(modal)));
  ok('y dice todo lo que va a poder', await chrome(`document.body.innerText.includes('manejarlas') && document.body.innerText.includes('historial') && !document.body.innerText.includes('Ya tenés emparejada')`));
  ok('mientras tanto no da nada', !!c.last('espera') && !c.last('dentro') && !c.key);
  await sleep(800);
  await tap('Permitir');
  ok('si sí, da la llave y entra', !!(await until(() => c.last('dentro'))) && /^[0-9a-f]{64}$/.test(c.key || ''));
  const { key } = c;
  await until(async () => !(await modal()));
  let x = connect({ id, app: 'App\u200b de\u00a0prueb\u0430' });      // se ve igual: un invisible, un espacio duro y una а cirílica
  ok('otra que se ve igual: dice cuál ya entra', !!(await until(() => chrome(`document.body.innerText.includes('Ya tenés emparejada App de prueba, que entra sin preguntarte')`))));
  ok('y su nombre sale sin nada escondido', await chrome(`document.body.innerText.includes('App de prueb\u0430') && !/[\u200b\u00a0]/.test(document.querySelector('.op-modal')?.innerText || '')`));
  await sleep(800);
  await press('No permitir');
  ok('si no, se corta', !!(await until(() => !x.open)) && !!x.last('no') && !x.key);
  await until(async () => !(await modal()));
  x = connect({ id: crypto.randomBytes(16).toString('hex'), app: 'Otro nombre' });
  ok('y no vuelve a preguntar enseguida, ni con otro id', !!(await until(() => !x.open, 2000)) && !x.last('espera') && !(await modal()));
  const disk = fs.readdirSync(process.env.PRISM_DATA).map((f) => fs.readFileSync(path.join(process.env.PRISM_DATA, f)).toString('latin1')).join('\n');
  ok('la llave no queda a la vista en el disco', disk.includes(id2) && !disk.includes(key));
  c.end();
  await until(() => !ctx.embed.guests.length);
  c = connect({ id: id2, key: 'a'.repeat(64) });
  ok('con otra llave no entra', !!(await until(() => !c.open)) && !c.last('dentro') && c.real === false);
  c = connect({ id: id2, key, bad: true });
  ok('con una prueba falsa tampoco', !!(await until(() => !c.open)) && !c.last('dentro'));
  c = connect({ id: id2, key });
  ok('con la suya entra sin preguntar, y Prism también prueba la suya', !!(await until(() => c.last('dentro'))) && c.real === true);

  console.log('\n2. La página');
  c.say({ t: 'medida', w: 900, h: 600 });
  c.say({ t: 'ver', si: true });
  c.say({ t: 'ir', texto: `${BASE}/a` });
  ok('carga y cuenta el título', !!(await until(() => c.tab()?.tit === 'Pagina A')), JSON.stringify(c.tab()));
  ok('manda un cuadro de la medida pedida', !!(await until(() => c.frames.some((f) => f.w === 900 && f.h === 600))));
  ok('y el ícono', !!(await until(() => c.last('icono')?.png)));
  await sleep(400);
  let n = c.frames.length;
  c.say({ t: 'medida', w: 1200, h: 700 });
  ok('quieta y agrandada, vuelve a pintar entera', !!(await until(() => c.frames.slice(n).some((f) => f.w === 1200 && f.h === 700), 2500)));
  await sleep(300); n = c.frames.length;
  c.say({ t: 'pintar' });
  ok('quieta, repinta si se lo piden', !!(await until(() => c.frames.length > n, 1500)));
  c.say({ t: 'ver', si: false }); await sleep(200); n = c.frames.length;
  c.say({ t: 'pintar' }); await sleep(400);
  ok('sin verse no pinta', c.frames.length === n);
  c.say({ t: 'ver', si: true });
  ok('al volver a verse, sí', !!(await until(() => c.frames.length > n, 1500)));
  const wc = () => ctx.embed.guests[0].tabs.active.view.webContents;
  const js = (s) => wc().executeJavaScript(s);

  console.log('\n3. Teclado y mouse');
  c.say({ t: 'ir', texto: `${BASE}/texto` });
  await until(() => c.tab()?.tit === 'texto' && !c.tab().carga); await sleep(300);
  c.click(50, 50);
  await until(() => js('document.activeElement.id === "t"'));
  for (const k of 'Hola ñandú @') c.say({ t: 'entra', e: { type: 'char', keyCode: k } });
  ok('se escribe con ñ, acentos y arroba', !!(await until(() => js('t.value === "Hola ñandú @"'))), await js('t.value'));
  ok('la página se siente enfocada', await js('document.hasFocus()'));
  c.key2('A', ['control']); await sleep(80); c.key2('Backspace');
  ok('Ctrl+A y borrar andan', !!(await until(() => js('t.value === ""'))), await js('t.value'));
  c.key2('T', ['control']);
  ok('Ctrl+T abre una pestaña y pide la barra', !!(await until(() => c.state.pest.length === 2 && c.last('orden')?.c === 'omni:focus')));
  c.key2('W', ['control']);
  c.say({ t: 'orden', c: 'tab:close' });
  ok('se cierra y vuelve a la otra', !!(await until(() => c.state.pest.length === 1 && c.tab()?.tit === 'texto')));
  c.say({ t: 'abre', url: `${BASE}/a`, on: false }); await until(() => c.state.pest.length === 2);
  c.say({ t: 'orden', c: 'tab:new' }); await until(() => c.state.pest.length === 3); c.say({ t: 'orden', c: 'tab:close' });
  ok('y con más pestañas, a la que se estaba mirando', !!(await until(() => c.state.pest.length === 2 && c.tab()?.tit === 'texto')), c.tab()?.tit);
  c.say({ t: 'activa', i: c.state.pest[1].i }); await until(() => c.tab().tit === 'Pagina A'); c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1);
  const before = c.got.length;
  c.say({ t: 'entra', e: { type: 'cualquiera', x: 1, y: 1 } }); c.say({ t: 'constructor' }); c.say({ t: 'ir', texto: 'prism://ajustes' });
  await sleep(200);
  ok('lo que no conoce lo deja pasar, y las páginas de Prism no se abren', c.open && c.got.slice(before).some((o) => o.t === 'aviso') && c.tab().tit === 'texto');

  console.log('\n4. Lo que abre una página');
  const open = async (p) => { c.say({ t: 'ir', texto: `${BASE}${p}` }); await until(() => c.tab()?.url.endsWith(p) && !c.tab().carga); await sleep(250); };
  await open('/link'); c.click(100, 100);
  ok('un link a otra pestaña abre una', !!(await until(() => c.state.pest.length === 2 && c.tab()?.tit === 'Pagina A')), JSON.stringify(c.state.pest));
  ok('y pinta', !!(await until(() => c.frames.at(-1).i === c.state.act)));
  c.say({ t: 'cierra', i: c.state.act }); await until(() => c.state.pest.length === 1);
  await open('/vacia'); c.click(100, 100);
  ok('una que nace vacía y después navega, también', !!(await until(() => c.state.pest.length === 2 && c.tab()?.tit === 'Pagina A')));
  c.say({ t: 'cierra', i: c.state.act }); await until(() => c.state.pest.length === 1);
  await open('/login'); c.click(100, 100);
  ok('el login en una ventanita habla con quien la abrió', !!(await until(() => c.tab()?.tit === 'volvió ok')), c.tab()?.tit);
  await open('/sola'); await sleep(500);
  ok('sin un clic no abre nada, y avisa', c.state.pest.length === 1 && /se bloqueó/.test(c.last('aviso')?.texto || ''), c.state.pest.length);

  console.log('\n5. Listas, permisos y descargas');
  await open('/lista'); c.click(60, 72);
  let l = await until(() => c.last('lista'));
  ok('una lista se cuenta con su lugar y sus opciones', l && Math.abs(l.x - 40) < 2 && Math.abs(l.y - 60) < 2 && l.ops.length === 4 && l.ops[1].grupo === 'G' && l.ops[2].no && l.ops[0].si, JSON.stringify(l));
  c.say({ t: 'elige', n: l.n, k: 3 });
  ok('y lo elegido llega', !!(await until(() => c.tab()?.tit === 'eligió cuatro')));
  await open('/marco'); await sleep(700); c.click(160, 172);
  l = await until(() => c.last('lista')?.n !== l.n && c.last('lista'));
  ok('adentro de un iframe, en el lugar que se ve', l && Math.abs(l.x - 140) < 2 && Math.abs(l.y - 160) < 2, JSON.stringify(l && [l.x, l.y]));
  await open('/ajeno'); c.click(5, 5); await sleep(700);
  const hondo = () => wc().mainFrame.framesInSubtree.find((f) => f.url.endsWith('/hondo'));
  const adentro = (s) => hondo().executeJavaScript(s);
  ok('los recuadros de otro sitio siguen aislados', wc().mainFrame.framesInSubtree.length === 3 && wc().mainFrame.frames[0].processId !== wc().mainFrame.processId);
  c.say({ t: 'entra', e: { type: 'mouseWheel', x: 5, y: 5, deltaX: 0, deltaY: -120 } });
  await until(async () => (await js('scrollY')) > 90); await sleep(300);
  // En la página corrida: el borde es de 3, y adentro hay otro más.
  const sy = await js('scrollY');
  c.click(103 + 20 + 60, 303 + 10 + 75 - sy);
  ok('un clic llega al recuadro de adentro del recuadro', !!(await until(() => adentro('v[0]?.[0] === 60 && v[0]?.[1] === 75 && document.activeElement.id === "i"'))), await adentro('JSON.stringify(v)'));
  for (const k of 'añ@') { c.say({ t: 'entra', e: { type: 'rawKeyDown', keyCode: k } }); c.say({ t: 'entra', e: { type: 'char', keyCode: k } }); c.say({ t: 'entra', e: { type: 'keyUp', keyCode: k } }); }
  ok('y lo que se escribe también', !!(await until(() => adentro('i.value === "añ@"'))), await adentro('i.value'));
  c.key2('Backspace'); c.key2('A', ['control']); c.say({ t: 'entra', e: { type: 'char', keyCode: 'z' } });
  ok('con borrar y Ctrl+A', !!(await until(() => adentro('i.value === "z"'))), await adentro('i.value'));
  c.click(103 + 20 + 60, 303 + 10 + 132 - sy);
  l = await until(() => c.last('lista')?.ops.length === 2 && c.last('lista'));
  ok('su lista también', l && Math.abs(l.x - 163) < 2 && Math.abs(l.y - (433 - sy)) < 2, JSON.stringify(l && [l.x, l.y, sy]));
  c.say({ t: 'elige', n: l.n, k: 1 });
  ok('y elige', !!(await until(() => adentro('s.value === "b"'))));
  await adentro('v.length=0;0');
  c.say({ t: 'orden', c: 'zoom:in' }); await sleep(500);
  const z = c.tab().zoom / 100; const sz = await js('scrollY');
  c.click(Math.round((103 + 20 + 60) * z), Math.round((303 + 10 + 75 - sz) * z));
  ok('con zoom cae en el mismo lugar', !!(await until(() => adentro('Math.abs(v[0]?.[0] - 60) < 2 && Math.abs(v[0]?.[1] - 75) < 2'))), JSON.stringify([z, sz, await adentro('v')]));
  c.key2('W', ['control', 'shift']); c.say({ t: 'orden', c: 'zoom:reset' });
  c.key2('T', ['control']);
  ok('los atajos andan con el foco en el recuadro', !!(await until(() => c.state.pest.length === 2)));
  c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1);
  const vault = ctx.passwords.vault;
  await vault.save({ kind: 'card', title: 'Prueba', holder: 'NADIE', number: '4242 4242 4242 4242', expiry: '08/29', cvv: '123' });
  await vault.save({ title: 'Prueba', username: 'nadie', password: 'secreta', urls: [BASE] });
  await open('/ciudad'); c.click(60, 35);
  ok('(el campo tomó el foco)', !!(await until(() => js('document.activeElement.id === "c"'))));
  await sleep(500); c.key2('Down'); await sleep(150); c.key2('Return'); await sleep(500);
  await js('p.focus()'); await sleep(300); c.key2('Down'); await sleep(150); c.key2('Return'); await sleep(400);
  ok('sin una lista a la vista, ni tarjetas ni contraseñas', (await js('[c,v,e,p].map((x) => x.value).join("")')) === '', await js('[c,v,e,p].map((x) => x.value).join("|")'));

  const lists = c.got.filter((o) => o.t === 'lista').length;
  await open('/fabrica'); await sleep(500);
  ok('un clic fabricado por la página no abre una lista', c.got.filter((o) => o.t === 'lista').length === lists);
  await open('/donde');
  let q = await until(() => c.last('pregunta'));
  ok('un permiso se pregunta en la app', q && q.origen === BASE && !!q.que, JSON.stringify(q));
  c.say({ t: 'responde', id: q.id, si: false });
  ok('y sin permiso, no', !!(await until(() => c.tab()?.tit === 'no 1')), c.tab()?.tit);
  const had = c.got.filter((o) => o.t === 'pregunta').length;
  await open('/muchos'); await sleep(700);
  const qs = () => c.got.filter((o) => o.t === 'pregunta').slice(had);
  ok('dos permisos se preguntan de a uno', qs().length === 1, JSON.stringify(qs()));
  c.say({ t: 'responde', id: qs()[0].id, si: true });
  ok('el sí pensado vale, y recién ahí sale el otro', !!(await until(() => qs().length === 2)) && !!(await until(() => /avisos:granted/.test(c.tab().tit))), c.tab().tit);
  c.say({ t: 'responde', id: qs()[1].id, si: true });
  ok('un sí apurado sobre el segundo no lo concede: pregunta de nuevo', !!(await until(() => qs().length === 3 && qs()[2].id === qs()[1].id)) && !/cámara/.test(c.tab().tit), c.tab().tit);
  c.say({ t: 'responde', id: 999999, si: true });
  c.say({ t: 'responde', id: qs()[2].id, si: false });
  ok('y el no, no', !!(await until(() => /cámara:NotAllowedError/.test(c.tab().tit))), c.tab().tit);
  c.say({ t: 'ir', texto: `${BASE}/clave` });
  ok('una clave que pide el servidor avisa que es en Prism', !!(await until(() => c.got.some((o) => o.t === 'aviso' && /usuario y contraseña/.test(o.texto)))));
  c.say({ t: 'ir', texto: `${BASE}/bajar` });
  ok('una descarga avisa', !!(await until(() => c.got.some((o) => o.t === 'aviso' && o.texto === 'Se descargó x.bin'))));

  console.log('\n5b. Lo que una página no puede');
  await open('/plaga'); c.click(100, 100); await sleep(1800);
  ok('una ventanita no abre pestañas sola', c.state.pest.length === 1, c.state.pest.length);
  await open('/dato'); c.click(100, 100); await sleep(500);
  ok('ni una página abre un data:', c.state.pest.length === 1, JSON.stringify(c.state.pest.map((t) => t.url)));
  await open('/a');
  c.say({ t: 'ir', texto: `${BASE}/204` });
  ok('si no llega una página nueva, la barra vuelve a la que se ve', !!(await until(() => c.tab().url === `${BASE}/a` && !c.tab().carga)), c.tab().url);
  c.say({ t: 'ir', texto: `${BASE}/lenta` }); await until(() => c.tab().url.endsWith('/lenta') && c.tab().carga); await sleep(200);
  c.say({ t: 'orden', c: 'page:stop' });
  ok('y si la cortan, también', !!(await until(() => c.tab().url === `${BASE}/a` && !c.tab().carga)), c.tab().url);
  c.say({ t: 'abre', url: `${BASE}/lenta` }); await until(() => c.state.pest.length === 2 && c.tab().carga); await sleep(200);
  c.say({ t: 'orden', c: 'page:stop' });
  ok('una pestaña cortada antes de mostrar nada lo dice', !!(await until(() => c.tab().err?.code === -3 && c.tab().url.endsWith('/lenta'))), JSON.stringify(c.tab()));
  c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1);
  await open('/tocabajar'); c.say({ t: 'abre', url: `${BASE}/a`, on: false }); await until(() => c.state.pest.length === 2 && c.state.pest[1].tit === 'Pagina A');
  let told = 0; let lost = 0;
  for (let i = 0; i < 4; i++) {
    const from = c.got.length; c.click(100, 100); await sleep(900);
    const said = c.got.slice(from).filter((o) => o.t === 'aviso').map((o) => o.texto);
    if (said.includes('Descargando x.bin') && said.includes('Se descargó x.bin')) told++;
    if (c.state.pest.length !== 2 || c.tab().tit !== 'tocabajar') lost++;
  }
  ok('una descarga en otra pestaña no deja la pestaña, y vuelve a la que la abrió', lost === 0, JSON.stringify(c.state.pest.map((t) => t.url)));
  ok('y avisa siempre', told === 4, told);
  c.say({ t: 'activa', i: c.state.pest[1].i }); await until(() => c.tab().tit === 'Pagina A'); c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1);
  await open('/pisa'); c.say({ t: 'ir', texto: `http://localhost:${server.address().port}/lenta` }); await sleep(900);
  ok('si la página pisa lo que se pidió, la barra dice cuál se ve', c.tab().url === `${BASE}/pisa` && c.tab().carga, JSON.stringify([c.tab().url, c.tab().carga]));
  c.say({ t: 'orden', c: 'page:stop' }); await sleep(200);
  c.say({ t: 'ir', texto: 'http://127.0.0.1:1/' }); await until(() => c.tab().err);
  await open('/ritmo'); await sleep(300);
  { const n = c.frames.length; const a = await js('r'); await sleep(1000); c.say({ t: 'pintar' }); await sleep(200); const r = (await js('r')) - a; ok('después de un error, la que sigue corre y se dibuja', r > 40 && c.frames.length > n && c.frames.at(-1).i === c.state.act, JSON.stringify([r, c.frames.length - n])); }
  const full = () => c.last('completa')?.si === true;
  await open('/entera'); c.click(100, 100);
  ok('pantalla completa', !!(await until(full)));
  c.key2('Escape');
  ok('Escape la saca aunque la página no quiera', !!(await until(() => !full())) && !!(await until(() => c.tab().tit === 'entera no')), c.tab().tit);
  c.click(100, 100); await until(full);
  c.say({ t: 'orden', c: 'tab:new' });
  ok('en otra pestaña, la barra vuelve', !!(await until(() => c.state.pest.length === 2 && !full())));
  c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1); await sleep(200);
  c.click(100, 100); await until(full);
  c.say({ t: 'abre', url: `${BASE}/a`, on: false }); await until(() => c.state.pest.length === 2);
  c.say({ t: 'orden', c: 'tab:close' });
  ok('y al cerrar la que estaba entera', !!(await until(() => c.state.pest.length === 1 && !full())));
  const icons = () => c.got.filter((o) => o.t === 'icono');
  const pngs = icons().length;
  await open('/enorme'); await sleep(600);
  ok('un ícono enorme no se abre', icons().length === pngs, icons().length - pngs);
  await open('/ico');
  { const top = async (p) => { const m0 = process.memoryUsage().rss; let m = m0; const h = setInterval(() => { m = Math.max(m, process.memoryUsage().rss); }, 15); await open(p); await sleep(1500); clearInterval(h); return Math.round((m - m0) / 1048576); };
    const a = await top('/bomba'); const b = await top('/sinfin'); ok('uno comprimido o que no termina se corta antes de llenar la memoria', a < 120 && b < 120 && endless < 100, JSON.stringify([a, b, endless])); await open('/ico'); }
  ok('si el elegido es un dibujo, sirve el .ico', !!(await until(() => icons().some((o) => o.ico.endsWith('/dibujo.svg') && o.png))));
  await open('/larga'); await sleep(300);
  ok('una dirección de un mega no tapa el canal', c.tab().url.length === 4000, c.tab().url.length);
  await open('/historia'); await until(() => c.tab().tit === 'lista');
  c.say({ t: 'sugiere', q: '127' }); await until(() => c.last('sugerencias'));
  { const s = c.last('sugerencias'); ok('ni las sugerencias, y las demás siguen saliendo', s.lista.length === 6 && s.lista.every((r) => r.url.length < 200), JSON.stringify(s.lista.map((r) => r.url.length))); }

  console.log('\n5c. Lo que gasta');
  await open('/ritmo');
  const beat = async () => { const a = await js('r'); await sleep(1000); return (await js('r')) - a; };
  const on = await beat();
  c.say({ t: 'ver', si: false }); await sleep(600);
  const off = await beat();
  c.say({ t: 'ver', si: true }); await sleep(400);
  const back = await beat();
  ok('a la vista corre, guardado descansa, y al volver corre', on > 40 && off <= 13 && back > 40, JSON.stringify([on, off, back]));
  await open('/anima'); c.say({ t: 'abre', url: `${BASE}/a` }); await until(() => c.state.pest.length === 2 && c.tab().tit === 'Pagina A');
  let slow = 0;
  for (let i = 0; i < 5; i++) {
    c.say({ t: 'activa', i: c.state.pest[1].i }); await sleep(450 + i * 130);
    const at = Date.now(); const n = c.frames.length; const who = c.state.pest[0].i; c.say({ t: 'activa', i: who });
    await until(() => c.frames.slice(n).some((f) => f.i === who), 2000); slow = Math.max(slow, Date.now() - at);
  }
  ok('al volver a una que se mueve, se ve enseguida', slow < 260, slow);
  c.say({ t: 'activa', i: c.state.pest[1].i }); await until(() => c.tab().tit === 'Pagina A'); c.say({ t: 'orden', c: 'tab:close' }); await until(() => c.state.pest.length === 1);
  await open('/cambia'); c.ack = 45; let late = 0;
  for (let i = 0; i < 6; i++) { await js('cambia()'); await sleep(700); if (c.frames.at(-1).at < (await js('ultimo'))) late++; }
  c.ack = true;
  ok('aunque la app copie lento, el último cuadro llega', late === 0, late);

  console.log('\n5d. El Prism de siempre, con una app conectada');
  ctx.tabs.create({ url: `${BASE}/a` });
  const own = () => ctx.tabs.active.view.webContents;
  await until(() => own().getURL().endsWith('/a') && !own().isLoading()); await sleep(200);
  const share = own().executeJavaScript('navigator.mediaDevices.getDisplayMedia({video:true}).then(()=>"sí",(e)=>e.name)', true);
  ok('compartir la pantalla se pregunta en su ventana', !!(await until(() => chrome(`document.body.innerText.includes('ver tu pantalla') || !!document.querySelector('.op-modal')`))));
  await sleep(800); ctx.prompts.cancelAll();
  ok('y sin respuesta, no', (await share) === 'NotAllowedError', await share);

  console.log('\n6. Irse y volver');
  await open('/a');
  ok('en Ajustes se ve conectada', ctx.embed.list()[0]?.on === true && !('key' in ctx.embed.list()[0]));
  c.end();
  ok('al irse no queda nada abierto', !!(await until(() => !ctx.embed.guests.length)));
  c = connect({ id: id2, key, ack: false });
  await until(() => c.last('dentro'));
  c.say({ t: 'ver', si: true });
  ok('al volver, las pestañas vuelven', !!(await until(() => c.tab()?.tit === 'Pagina A')), JSON.stringify(c.state));
  c.say({ t: 'ver', si: true });
  await sleep(300);
  for (let i = 0; i < 5; i++) { c.say({ t: 'pintar' }); await sleep(60); }
  ok('sin que los devuelvan, hay dos cuadros en vuelo como mucho', c.frames.length > 0 && c.frames.length <= 2, c.frames.length);
  c.say({ t: 'ir', texto: `${BASE}/tarde` });
  await until(() => /tarde \d/.test(c.tab()?.tit)); await sleep(1500);
  const half = connect({ id: id2, key, hold: true });
  await until(() => half.prove);
  await ctx.embed.forget(id2);
  ok('olvidarla la corta', !!(await until(() => !c.open)));
  half.prove();
  ok('y no entra por otra puerta que había dejado abierta', !!(await until(() => !half.open, 2000)) && !half.last('dentro') && !ctx.embed.guests.length);
  await sleep(300);
  const left = JSON.parse(fs.readFileSync(path.join(process.env.PRISM_DATA, 'apps.json'), 'utf8'));
  ok('ni quedan sus pestañas en el disco', !JSON.stringify(left).includes('/tarde') && !JSON.stringify(left).includes(id2), JSON.stringify(left));
  c = connect({ id: id2, key });
  ok('y su llave ya no sirve', !(await until(() => c.last('dentro'), 1200)));
  c.end();

  console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
  app.exit(fail ? 1 : 0);
});
