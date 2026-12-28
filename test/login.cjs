/* ═══════════════════════════════════════════════════════════════════════════
   Entrar a los sitios. Llaves de acceso: los pedidos callados no llegan a
   Windows, los que pide la persona sí. El botón de Google en su iframe, la
   ventana que abre, y qué contraseña se ofrece guardar. Prism de verdad contra un servidor local, fuera de pantalla y
   con un perfil descartable.
   Nunca abre la ventana de Seguridad de Windows: cada página tiene puesto el
   autenticador virtual de Chromium ANTES de pedir nada, y si no se pudo poner
   se corta ahí.
   ═══════════════════════════════════════════════════════════════════════════ */

const path = require('path');
const fs = require('fs');
const http = require('http');

const { tempDir } = require('./temporal.cjs');

const TMP = tempDir('prism-webauthn-');
process.env.PRISM_SHOTS = '1';
process.env.PRISM_PROFILE = path.join(TMP, 'perfil');
process.env.PRISM_DATA = path.join(TMP, 'datos');
process.env.PRISM_LINK_PORT = '18799';
fs.mkdirSync(process.env.PRISM_DATA, { recursive: true });
fs.writeFileSync(path.join(process.env.PRISM_DATA, 'settings.json'), JSON.stringify({
  schema: 1, remoteSuggest: false, adblock: false, startup: 'newtab',
}));

const { app, BrowserWindow } = require('electron');
const { ctx } = require(path.join(__dirname, '..', 'main.cjs'));

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
setTimeout(() => bail('timeout de 80s'), 80000);
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch { /* todavía no */ }
    await sleep(50);
  }
  return false;
}

const FORM = (extra) => `<title>entrar</title><form method="post" action="/entrar">${extra}<input id="p" type="password" name="c"><button id="b">x</button></form>`;
const PAGES = {
  '/tienda': '<title>tienda</title><body style="margin:0"><iframe style="border:0;width:600px;height:400px" src="//127.0.0.1:PUERTO/boton"></iframe>',
  '/boton': `<body style="margin:0"><button style="width:600px;height:400px" onclick="window.n=(window.n||0)+1;window.open('/vuelve','g','width=400,height=400')">G</button><script>onmessage=(e)=>{document.title=e.data}</script>`,
  '/vuelve': '<title>vuelve</title><script>opener.postMessage("entro", "*")</script>',
  '/sola': `<title>sola</title><script>setTimeout(()=>{window.w=window.open('/popup','g','width=400,height=400')},300)</script>`,
  '/falso': `<title>falso</title><button style="position:fixed;inset:0;width:100%;height:100%" onclick="const w=open('','f','width=400,height=400');w.document.write('<title>accounts.google.com · Acceder</title><p>x');w.document.close();w.onbeforeunload=()=>'no'">x</button>`,
  '/clasico': FORM('<input id="u" name="usuario" autocomplete="username">'),
  '/segunda': FORM('<input type="hidden" name="identifier" value="b@prueba.com">'),
  '/anonima': FORM(''),
  '/cambiar': FORM('<input type="password" name="vieja" value="buena">'),
  '/login': '<title>login</title><button style="position:fixed;inset:0;width:100%;height:100%" onclick="window.open(\'/popup\',\'g\',\'width=500,height=600\')">x</button>',
  '/popup': '<title>popup</title><iframe src="/marco"></iframe>',
  '/marcos': '<title>marcos</title><iframe src="/marco"></iframe>',
  '/marco': '<title>marco</title>',
};
let good = '';     // la contraseña que el sitio acepta
const server = http.createServer((req, res) => {
  if (req.url === '/entrar') {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const yes = new URLSearchParams(body).get('c') === good;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(yes ? '<title>adentro</title>hola' : PAGES['/clasico'].replace('entrar</title>', 'mal</title>'));
    });
    return;
  }
  res.writeHead(PAGES[req.url] ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end((PAGES[req.url] || '').replace('PUERTO', server.address().port));
});

/** El autenticador de mentira de Chromium: contesta solo, sin ventana y sin Windows. */
async function virtual(wc) {
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('WebAuthn.enable');
  const { authenticatorId } = await wc.debugger.sendCommand('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  if (!authenticatorId) bail('sin autenticador virtual no se pide nada');
}

/* Todo en una pasada, adentro de la página. Lo que queda esperando se mira a
   los 700 ms: el común contesta en menos de 50. */
const PROBE = `(async () => {
  const how = (p) => Promise.race([p.then((c) => c.type, (e) => e.name), new Promise((r) => setTimeout(() => r('espera'), 700))]);
  const challenge = new Uint8Array(16);
  const make = (x = {}) => navigator.credentials.create({ publicKey: { rp: { name: 'x' }, user: { id: new Uint8Array([7]), name: 'a', displayName: 'a' }, challenge, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] }, ...x });
  const r = {};
  let id = null;
  r.crear = await how(make().then((c) => { id = c.rawId; return c; }));
  const ask = (x = {}) => navigator.credentials.get({ publicKey: { challenge, allowCredentials: [{ type: 'public-key', id: id || new Uint8Array([1]) }] }, ...x });
  r.pedir = await how(ask());
  const stop = new AbortController();
  const quiet = navigator.credentials.get({ publicKey: { challenge }, mediation: 'conditional', signal: stop.signal });
  r.callado = await how(quiet);
  r.pedirConUnoCallado = await how(ask());
  stop.abort();
  r.cortado = await how(quiet);
  r.yaCortado = await how(navigator.credentials.get({ publicKey: { challenge }, mediation: 'conditional', signal: AbortSignal.abort() }));
  r.inmediato = await how(navigator.credentials.get({ publicKey: { challenge }, uiMode: 'immediate' }));
  r.crearDePaso = await how(make({ mediation: 'conditional' }));
  r.vacio = await how(navigator.credentials.get().then(() => ({ type: 'null' })));
  r.nativa = /native code/.test(Function.prototype.toString.call(navigator.credentials.get)) && navigator.credentials.get.name === 'get';
  r.capaz = await PublicKeyCredential.isConditionalMediationAvailable();
  return r;
})()`;

function check(where, r) {
  console.log(`\n${where}`);
  ok('crear y pedir una llave a la vista sigue andando', r.crear === 'public-key' && r.pedir === 'public-key', JSON.stringify(r));
  ok('el pedido callado espera, sin llegar a Windows', r.callado === 'espera', r.callado);
  ok('con uno callado esperando, el de la vista anda igual', r.pedirConUnoCallado === 'public-key', r.pedirConUnoCallado);
  ok('y se corta cuando la página lo corta', r.cortado === 'AbortError' && r.yaCortado === 'AbortError', `${r.cortado} ${r.yaCortado}`);
  ok('«solo si ya hay una» y crear de paso: que no', r.inmediato === 'NotAllowedError' && r.crearDePaso === 'NotAllowedError', `${r.inmediato} ${r.crearDePaso}`);
  ok('la página ve lo mismo que en Chrome', r.nativa && r.capaz === true, `${r.nativa} ${r.capaz}`);
}

/** En un iframe alcanza con ver que el arreglo está: que el callado no conteste. */
const QUIET = `Promise.race([navigator.credentials.get({ publicKey: { challenge: new Uint8Array(16) }, mediation: 'conditional' }).then((c) => c.type, (e) => e.name), new Promise((r) => setTimeout(() => r('espera'), 700))])`;

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, r));
  // localhost y no 127.0.0.1: una llave es de un dominio, y una IP no lo es.
  const BASE = `http://localhost:${server.address().port}`;
  ok('la ventana aparece', !!(await until(() => ctx.win && ctx.tabs?.active)));
  await until(() => ctx.win.webContents.executeJavaScript(`!document.getElementById('boot-splash') && !!window.__prism`));
  const abrir = async (p) => {
    const id = ctx.tabs.create({ url: BASE + p });
    const t = ctx.tabs.list.find((x) => x.id === id);
    await until(() => t.shown && !t.loading && t.committed);
    await sleep(200);
    return t.view.webContents;
  };

  const tab = await abrir('/login');
  await virtual(tab);
  check('En una pestaña', await tab.executeJavaScript(PROBE, true));

  const before = new Set(BrowserWindow.getAllWindows());
  tab.sendInputEvent({ type: 'mouseDown', x: 60, y: 60, button: 'left', clickCount: 1 });
  tab.sendInputEvent({ type: 'mouseUp', x: 60, y: 60, button: 'left', clickCount: 1 });
  const pop = await until(() => BrowserWindow.getAllWindows().find((w) => !before.has(w) && w.webContents.getTitle() === 'popup' && !w.webContents.isLoading()));
  ok('el popup de login se abre', !!pop);
  if (pop) {
    await virtual(pop.webContents);
    check('En la ventana de «Continuar con Google»', await pop.webContents.executeJavaScript(PROBE, true));
    const f = pop.webContents.mainFrame.frames[0];
    ok('y en sus iframes', (await f.executeJavaScript(QUIET)) === 'espera');
  }

  const con = await abrir('/marcos');
  await virtual(con);
  ok('en el iframe de una pestaña', (await con.mainFrame.frames[0].executeJavaScript(QUIET)) === 'espera');

  console.log('\nEl botón de Google, en su iframe');
  const clicPor = async (wc, x = 100, y = 100) => {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    // sendInputEvent no entra en un iframe de otro proceso; el del protocolo de DevTools, sí.
    for (const type of ['mousePressed', 'mouseReleased']) await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const ventana = (antes, titulo) => until(() => BrowserWindow.getAllWindows().find((w) => !antes.has(w) && w.getTitle().includes(titulo)), 4000);
  const tienda = await abrir('/tienda');
  const marco = tienda.mainFrame.frames[0];
  ok('(el iframe es de otro sitio, en otro proceso)', marco.processId !== tienda.mainFrame.processId);
  let antes = new Set(BrowserWindow.getAllWindows());
  // Recién cargado, un iframe de otro proceso todavía no recibe clicks: se insiste hasta que uno llega.
  await until(async () => { await clicPor(tienda); await sleep(150); return marco.executeJavaScript('window.n > 0'); });
  const vuelve = await ventana(antes, 'vuelve');
  ok('abre su ventana, no la bloquea', !!vuelve);
  ok('y la ventana le contesta al botón', !!(await until(() => marco.executeJavaScript('document.title').then((t) => t === 'entro'))));
  vuelve?.destroy();
  await sleep(200);
  antes = new Set(BrowserWindow.getAllWindows());
  // El Enter abre en la misma tecla: el aviso del iframe tiene que llegar antes que la ventana.
  for (const type of ['keyDown', 'keyUp']) await tienda.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  ok('con Enter también', !!(await ventana(antes, 'vuelve')));
  ok('no se ve el selector de cuentas que Electron no puede mostrar', (await tienda.executeJavaScript(`'IdentityCredential' in window`)) === false);
  antes = new Set(BrowserWindow.getAllWindows());
  const sola = await abrir('/sola');
  await sleep(700);
  ok('la que se abre sola sigue bloqueada', (await sola.executeJavaScript('window.w')) === null && BrowserWindow.getAllWindows().every((w) => antes.has(w)));

  const falso = await abrir('/falso');
  antes = new Set(BrowserWindow.getAllWindows());
  await clicPor(falso);
  const trucha = await ventana(antes, 'Acceder');
  ok('una ventana vacía dice de quién es, no lo que se inventa', !!trucha && trucha.getTitle().startsWith('localhost'), trucha?.getTitle());
  if (trucha) {
    await clicPor(trucha.webContents, 20, 20);
    trucha.close();
    ok('y se cierra aunque la página no quiera', !!(await until(() => trucha.isDestroyed(), 3000)));
  }

  console.log('\nQué contraseña se ofrece guardar');
  const V = ctx.passwords.vault;
  const cromo = (c) => ctx.win.webContents.executeJavaScript(c);
  const cartel = () => cromo(`(() => { const o = document.querySelector('.pr-offer'); return o && { titulo: document.querySelector('.pr-pop__title').textContent, usuario: document.getElementById('po-login')?.value ?? null }; })()`);
  const cuenta = await V.save({ title: 'Prueba', email: 'a@prueba.com', password: 'buena', urls: [BASE] });
  const entrar = async (p, { u, c }) => {
    const wc = await abrir(p);
    await wc.executeJavaScript(`${u ? `document.getElementById('u').value = ${JSON.stringify(u)};` : ''} document.getElementById('p').value = ${JSON.stringify(c)}; true`);
    const r = await wc.executeJavaScript(`(() => { const r = document.getElementById('b').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await clicPor(wc, ...r);
    const o = await until(cartel, 3000);
    if (o) { await cromo(`document.querySelector('[data-o=dismiss]').click()`); await until(async () => !(await cartel())); }
    return o;
  };
  good = 'nueva';
  let o = await entrar('/clasico', { u: 'a@prueba.com', c: 'equivocada' });
  ok('una equivocada no se ofrece', !o, JSON.stringify(o));
  o = await entrar('/clasico', { u: 'a@prueba.com', c: 'nueva' });
  ok('la que entró sí, para actualizar', !!o && o.titulo.includes('Actualizar'), JSON.stringify(o));
  o = await entrar('/segunda', { c: 'nueva' });
  ok('otra cuenta, elegida sin tipearla, se guarda aparte y con su nombre', !!o && o.titulo.includes('Guardar') && o.usuario === 'b@prueba.com', JSON.stringify(o));
  o = await entrar('/anonima', { c: 'nueva' });
  ok('sin saber de quién es, pregunta en vez de pisar la que hay', !!o && o.titulo.includes('Guardar') && o.usuario === '', JSON.stringify(o));
  o = await entrar('/cambiar', { c: 'nueva' });
  ok('en la página de cambiarla, actualiza', !!o && o.titulo.includes('Actualizar'), JSON.stringify(o));
  ok('y sin decir que sí no se tocó nada', V.get(cuenta.id).password === 'buena');

  // Salir con la tarjeta a medio cargar la corta: no es una falla.
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', () => {});
  console.log(`\n${pass} ok, ${fail} fallas`);
  server.close();
  app.exit(fail ? 1 : 0);
});
