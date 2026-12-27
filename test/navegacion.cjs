/* ═══════════════════════════════════════════════════════════════════════════
   Navegar: la barra dice la verdad, las pestañas que abre una página, la
   contraseña de un router, los borradores al dormir. Prism de verdad contra un
   servidor local, fuera de pantalla y con un perfil descartable, como el humo.
   Aparte de smoke.cjs para poder correrlos a la vez.
   ═══════════════════════════════════════════════════════════════════════════ */

const path = require('path');
const fs = require('fs');
const http = require('http');

const { tempDir } = require('./temporal.cjs');

const TMP = tempDir('prism-navegacion-');
const DL = path.join(TMP, 'descargas');
process.env.PRISM_SHOTS = '1';
process.env.PRISM_PROFILE = path.join(TMP, 'perfil');
process.env.PRISM_DATA = path.join(TMP, 'datos');
process.env.PRISM_LINK_PORT = '18798';
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(process.env.PRISM_DATA, { recursive: true });
fs.writeFileSync(path.join(process.env.PRISM_DATA, 'settings.json'), JSON.stringify({
  schema: 1, remoteSuggest: false, adblock: false, startup: 'newtab', downloadDir: DL,
}));

const { app } = require('electron');
// Los temporizadores del barrido de pestañas dormidas (uno por ventana).
const sweeps = new Set();
const realInterval = global.setInterval;
global.setInterval = (fn, ms, ...a) => { const h = realInterval(fn, ms, ...a); if (ms === 60000) sweeps.add(h); return h; };
const { ctx } = require(path.join(__dirname, '..', 'main.cjs'));

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
setTimeout(() => bail('timeout de 90s'), 90000);
async function until(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch { /* todavía no */ }
    await sleep(50);
  }
  return false;
}

const BIG = 'style="position:fixed;inset:0;width:100%;height:100%"';
const PAGES = {
  '/a': '<title>Pagina A</title>A',
  '/pisa': '<title>pisa</title>SOY LA MALA<script>addEventListener("beforeunload",()=>setTimeout(()=>{location.href="/lenta?mala"},0))</script>',
  '/form': `<title>form</title><form method="post" action="/recibe" target="_blank"><input type="hidden" name="k" value="hola ñ"><button ${BIG}>x</button></form>`,
  '/formno': `<title>formno</title><form method="post" action="/recibe" target="_blank" rel="noopener"><input type="hidden" name="k" value="dos"><button ${BIG}>x</button></form>`,
  '/vacia': `<title>vacia</title><button ${BIG} onclick="window.w=window.open('','_blank'); if (w) w.location='/a'">x</button>`,
  '/escribe': `<title>escribe</title><button ${BIG} onclick="window.w=window.open('','_blank'); w.document.write('<title>Comprobante</title><p>total</p>'); w.document.close()">x</button>`,
  '/link': `<title>link</title><a href="/ref" target="_blank" ${BIG}>x</a>`,
  '/propia': `<title>propia</title><button ${BIG} onclick="window.open('/bajar','_blank')">x</button>`,
  '/borrador': '<title>borrador</title><textarea id="t"></textarea><div id="e" contenteditable style="min-height:40px"></div>',
  '/marco': '<title>marco</title><iframe id="f" src="/borrador"></iframe>',
};
const hits = [];
let port = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    hits.push({ method: req.method, url: req.url, body, referer: req.headers.referer || '', cookie: req.headers.cookie || '' });
    const html = (h, code = 200, extra = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...extra }); res.end(h); };
    if (req.url === '/bajar') { res.writeHead(200, { 'Content-Disposition': 'attachment; filename=x.bin', 'Content-Type': 'application/octet-stream' }); res.end('hola'); return; }
    if (req.url === '/204') { res.writeHead(204); res.end(); return; }
    if (req.url.startsWith('/lenta')) return;      // no contesta nunca
    if (req.url === '/recibe' || req.url === '/ref') { html(`<title>${req.method}</title>`); return; }
    if (req.url === '/trampa') { html(`<title>trampa</title><img src="http://localhost:${port}/priv">`); return; }
    if (req.url === '/priv') {
      const good = `Basic ${Buffer.from('admin:clave').toString('base64')}`;
      if (req.headers.authorization === good) html('<title>adentro</title>');
      else html('<title>401</title>', 401, { 'WWW-Authenticate': 'Basic realm="router"' });
      return;
    }
    html(PAGES[req.url] || '<title>otra</title>', PAGES[req.url] ? 200 : 404);
  });
});

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  const BASE = `http://127.0.0.1:${port}`;
  ok('la ventana aparece', !!(await until(() => ctx.win && ctx.tabs?.active, 8000)));
  const js = (c) => ctx.win.webContents.executeJavaScript(c);
  await until(() => js(`!document.getElementById('boot-splash') && !!window.__prism`), 8000);
  const T = ctx.tabs;
  const byId = (id) => T.list.find((t) => t.id === id);
  const abrir = async (p, tabs = T) => {
    const id = tabs.create({ url: BASE + p });
    const t = tabs.list.find((x) => x.id === id);
    await until(() => t.shown && !t.loading && t.committed);
    await sleep(200);
    return t;
  };
  const click = (wc, mods = []) => {
    wc.sendInputEvent({ type: 'mouseDown', x: 60, y: 60, button: 'left', clickCount: 1, modifiers: mods });
    wc.sendInputEvent({ type: 'mouseUp', x: 60, y: 60, button: 'left', clickCount: 1, modifiers: mods });
  };
  /** Hace click en la página y espera la pestaña que abre. */
  const queAbre = async (t, tabs = T, mods = []) => {
    const antes = new Set(tabs.list.map((x) => x.id));
    click(t.view.webContents, mods);
    const nueva = await until(() => tabs.list.find((x) => !antes.has(x.id)));
    if (nueva) { await until(() => nueva.shown && !nueva.loading); await sleep(250); }
    return nueva || null;
  };

  console.log('\n1. La barra dice la verdad');
  let t = await abrir('/a');
  T.navigate(t.id, `${BASE}/bajar`);
  ok('una descarga sobre una página: la dirección vuelve a la de la página', !!(await until(() => fs.existsSync(path.join(DL, 'x.bin')) && t.url === `${BASE}/a`)), t.url);
  ok('y la página sigue ahí', t.shown && t.title === 'Pagina A' && !t.error);
  await T.writeSession();
  ok('la sesión no guarda la descarga', !fs.readFileSync(path.join(process.env.PRISM_DATA, 'session.json'), 'utf8').includes('/bajar'));
  T.navigate(t.id, `${BASE}/204`);
  await until(() => hits.some((h) => h.url === '/204'));
  ok('una respuesta vacía (204), igual', !!(await until(() => t.url === `${BASE}/a` && !t.loading)), t.url);
  T.navigate(t.id, `${BASE}/link`);
  ok('una página de verdad queda con la suya', !!(await until(() => t.title === 'link')) && t.url === `${BASE}/link`);
  /* Una página mala pisa lo que se escribió con una carga suya que no termina:
     se la sigue viendo, y la barra decía la dirección del banco. */
  const mala = await abrir('/pisa');
  T.navigate(mala.id, `http://localhost:${port}/lenta?banco`);
  ok('(la barra muestra lo pedido)', mala.url.endsWith('/lenta?banco'));
  await until(() => hits.some((h) => h.url === '/lenta?mala')); await sleep(300);
  ok('si la página pisa lo que se pidió, la barra dice la que se ve', mala.url === `${BASE}/pisa` && mala.view.webContents.getURL() === `${BASE}/pisa`, mala.url);
  mala.view.webContents.stop();
  t = byId(T.create({}));
  T.navigate(t.id, `${BASE}/bajar`);
  ok('desde una pestaña nueva, vuelve la pestaña nueva', !!(await until(() => t.internal === 'nueva')), t.url);
  T.navigate(t.id, 'http://127.0.0.1:1/');
  await until(() => t.error);
  T.navigate(t.id, `${BASE}/bajar`);
  await sleep(900);
  ok('sobre una página de error, el error vuelve', !!t.error && t.url === 'http://127.0.0.1:1/', `${t.url} ${JSON.stringify(t.error)}`);

  console.log('\n2. Las pestañas que abre una página');
  t = await abrir('/form');
  let n = await queAbre(t);
  let post = hits.find((h) => h.url === '/recibe');
  ok('un formulario con target=_blank manda sus datos', post?.method === 'POST' && post.body === 'k=hola+%C3%B1', JSON.stringify(post));
  ok('una sola vez', hits.filter((h) => h.url === '/recibe').length === 1);
  ok('en una pestaña, al lado y a la vista', n?.title === 'POST' && T.active === n && T.list.indexOf(n) === T.list.indexOf(t) + 1, n?.title);
  hits.length = 0;
  t = await abrir('/formno');
  n = await queAbre(t);
  post = hits.find((h) => h.url === '/recibe');
  ok('también sin lazo con la que la abrió (noopener)', post?.method === 'POST' && post.body === 'k=dos' && n?.title === 'POST', JSON.stringify(post));
  t = await abrir('/vacia');
  n = await queAbre(t);
  ok('abrir vacía y poner la dirección después', !!(await until(() => n?.title === 'Pagina A' && n.url === `${BASE}/a`)), `${n?.url} ${n?.title}`);
  n.view.webContents.close();
  ok('la que se cierra sola se va de la tira', !!(await until(() => !byId(n.id))));
  t = await abrir('/escribe');
  n = await queAbre(t);
  ok('escribirle adentro sin navegar: se ve', !!(await until(() => n?.title === 'Comprobante')) && n.shown && ctx.win.contentView.children.includes(n.view), `${n?.title} ${n?.shown}`);
  const opener = t.id;
  T.close(opener);
  await sleep(300);
  ok('sigue abierta si se cierra la que la abrió', !!byId(n.id));
  t = await abrir('/link');
  n = await queAbre(t);
  ok('un link con _blank lleva de dónde viene', hits.find((h) => h.url === '/ref')?.referer.startsWith(BASE), JSON.stringify(hits.at(-1)));
  T.activate(t.id);
  await sleep(200);
  n = await queAbre(t, T, ['control']);
  ok('con Ctrl se abre atrás', !!n && T.active === t);
  t = await abrir('/propia');
  const cuantas = T.list.length;
  hits.length = 0;
  click(t.view.webContents);
  await until(() => hits.some((h) => h.url === '/bajar'));
  ok('una abierta solo para bajar un archivo se cierra', !!(await until(() => T.list.length === cuantas && T.active === t)), String(T.list.length - cuantas));

  console.log('\n3. Incógnito');
  await ctx.web.cookies.set({ url: BASE, name: 'normal', value: '1' });
  const g = ctx.openIncognito('');
  // Recién con el cromo armado la página tiene su lugar, y el click cae en ella.
  await until(() => g.win.webContents.executeJavaScript(`!document.getElementById('boot-splash') && !!window.__prism`), 8000);
  t = await abrir('/form', g.tabs);
  hits.length = 0;
  n = await queAbre(t, g.tabs);
  post = hits.find((h) => h.url === '/recibe');
  ok('lo que abre se queda en incógnito', post?.method === 'POST' && !post.cookie && n?.view.webContents.session === g.web, `${JSON.stringify(post)} ${JSON.stringify(t.view?.getBounds())} ${n?.url}`);
  g.win.close();
  await until(() => !g.win);
  for (let i = 0; i < 2; i++) { const o = ctx.openIncognito(''); await sleep(500); o.win.close(); await until(() => !o.win); }
  const vivos = [...sweeps].filter((h) => !h._destroyed).length;
  ok('cerrarlo no deja temporizadores', vivos === 1, String(vivos));

  console.log('\n4. Usuario y contraseña del servidor');
  const cwc = ctx.win.webContents;
  const escribir = async (s) => { for (const c of s) { cwc.sendInputEvent({ type: 'char', keyCode: c }); await sleep(15); } };
  const tecla = (k) => { cwc.sendInputEvent({ type: 'keyDown', keyCode: k }); if (k === 'Enter') cwc.sendInputEvent({ type: 'char', keyCode: '\r' }); cwc.sendInputEvent({ type: 'keyUp', keyCode: k }); };
  const listo = () => until(() => js(`document.activeElement?.id === 'l-user' && !document.querySelector('.is-arming')`));
  const texto = () => js(`document.querySelector('.pr-ask__text')?.textContent || ''`);
  t = byId(T.create({ url: `${BASE}/priv` }));
  ok('pregunta, con el foco en el usuario', !!(await listo()));
  ok('dice quién lo pide y que viaja sin cifrar', (await texto()).includes(`127.0.0.1:${port}`) && (await texto()).includes('sin cifrar'), await texto());
  await escribir('admin'); tecla('Tab'); await escribir('mal'); tecla('Enter');
  ok('con una equivocada, vuelve a preguntar y lo dice', !!(await until(async () => (await texto()).includes('no sirvieron'))));
  await listo();
  await escribir('admin'); tecla('Tab'); await escribir('clave'); tecla('Enter');
  ok('con la buena, entra', !!(await until(() => t.title === 'adentro')), t.title);
  await sleep(400);
  t = await abrir('/trampa');
  await sleep(600);
  ok('una imagen de otro sitio no puede preguntar', !(await js(`!!document.getElementById('l-user')`)));
  t = byId(T.create({ url: `http://localhost:${port}/priv` }));
  await listo();
  tecla('Escape');
  ok('cancelar muestra lo que contestó el servidor', !!(await until(() => t.title === '401')), t.title);
  await sleep(400);

  console.log('\n5. Dormir sin perder un borrador');
  t = await abrir('/borrador');
  let wc = t.view.webContents;
  const teclear = async (s) => { for (const c of s) { wc.sendInputEvent({ type: 'char', keyCode: c }); await sleep(15); } };
  wc.focus();
  await wc.executeJavaScript(`document.getElementById('e').focus()`);
  await teclear('un borrador');
  await until(() => wc.executeJavaScript(`document.getElementById('e').textContent === 'un borrador'`));
  const otra = await abrir('/a');
  ok('con algo escrito en un editor no se duerme', (await T.sleep(t.id)) === false && !!t.view);
  await wc.executeJavaScript(`document.getElementById('e').textContent = ''; true`);
  ok('vacío (ya se mandó), sí', (await T.sleep(t.id)) === true && !t.view);
  t = await abrir('/marco');
  wc = t.view.webContents;
  t.typed = true;
  await wc.mainFrame.frames[0].executeJavaScript(`document.getElementById('e').textContent = 'en un iframe'; true`);
  T.activate(otra.id);
  ok('un editor adentro de un iframe también cuenta', (await T.sleep(t.id)) === false);
  t.typed = false;
  ok('un texto editable que nadie tocó no la retiene', (await T.sleep(t.id)) === true);

  console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
  app.exit(fail ? 1 : 0);
});
