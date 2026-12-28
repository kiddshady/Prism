/* ═══════════════════════════════════════════════════════════════════════════
   Lo que habla con Electron, con un Electron de mentira: qué se ofrece guardar
   (src/passwords.cjs), dónde cae la ventanita (src/pip.cjs) y qué le llega a
   la impresora (src/print.cjs). Sin ventanas: no le saca el foco a nadie.
   ═══════════════════════════════════════════════════════════════════════════ */

import { createRequire } from 'module';
import { EventEmitter } from 'events';
const require = createRequire(import.meta.url);
const Module = require('module');

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── El Electron de mentira ──────────────────────────────────────────────── */

const handlers = new Map();
const ipcMain = Object.assign(new EventEmitter(), { handle: (ch, fn) => handlers.set(ch, fn) });
let area = { x: 0, y: 0, width: 1920, height: 1032 };
const wins = [];
class BaseWindow extends EventEmitter {
  constructor(o) { super(); this.b = { x: o.x, y: o.y, width: o.width, height: o.height }; this.contentView = { addChildView() {}, removeChildView() {} }; wins.push(this); }
  setAlwaysOnTop() {} setAspectRatio() {} showInactive() {} setOpacity() {} getOpacity() { return 1; }
  setMinimumSize(w, h) { this.min = [w, h]; }
  isDestroyed() { return !!this.dead; } destroy() { this.dead = true; }
  setBounds(b) { this.b = { ...this.b, ...b }; this.emit('resize'); } getBounds() { return { ...this.b }; }
  getPosition() { return [this.b.x, this.b.y]; }
  setPosition(x, y) { Object.assign(this.b, { x, y }); } getContentSize() { return [this.b.width, this.b.height]; }
}
class WebContentsView {
  constructor() {
    this.webContents = Object.assign(new EventEmitter(), {
      loadURL: async () => {}, setWindowOpenHandler() {}, send() {}, close() {}, isDestroyed: () => false,
      capturePage: async () => ({ isEmpty: () => true }), enableDeviceEmulation() {}, disableDeviceEmulation() {}, executeJavaScript: async () => {},
    });
  }
  setBackgroundColor() {} setBounds() {} setBorderRadius() {}
}
const electron = {
  ipcMain, BaseWindow, WebContentsView, app: { isPackaged: false, getPath: () => '.' }, dialog: {}, shell: {}, clipboard: {}, nativeImage: {}, desktopCapturer: {}, protocol: {}, net: {},
  screen: { getDisplayMatching: () => ({ workArea: area }), getPrimaryDisplay: () => ({ workArea: area }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: String },
};
let diskFails = 0;
const memDoc = () => ({ read: async () => null, write: async () => { if (diskFails > 0) { diskFails--; throw new Error('EBUSY'); } }, writeSync() {} });
const chromeEvent = { chrome: true };
const load = Module._load;
Module._load = function fake(id, parent, ...rest) {
  if (id === 'electron') return electron;
  if (id === './windows.cjs') return { broadcast() {}, ofSender: (e) => e.chrome || null, ofSession: () => ({ private: false }), tabOf: () => null };
  if (id === './store.cjs') return { doc: memDoc };
  return load.call(this, id, parent, ...rest);
};
const { createPasswords } = require('../src/passwords.cjs');
const { createPip } = require('../src/pip.cjs');
const { createPrint } = require('../src/print.cjs');

console.log('\n1. Qué se ofrece guardar');
{
  const offers = [];
  const p = createPasswords({
    settings: {}, library: { faviconFor: () => null }, send: (ch, d) => { if (ch === 'pass:offer') offers.push(d); },
    web: { registerPreloadScript: () => 'x', unregisterPreloadScript() {} },
  });
  const url = 'https://sitio.com/entrar';
  let tab = 0;
  const entra = async (login, password, { change = false, again = false } = {}) => {
    offers.length = 0;
    const e = { sender: { id: ++tab, session: {}, once() {}, isDestroyed: () => false, isLoadingMainFrame: () => false }, senderFrame: { url, parent: null } };
    ipcMain.emit('pass:page-capture', e, { login, password, change });
    if (again) { await sleep(5); ipcMain.emit('pass:page-login', e); }
    await sleep(950);
    return offers[0] || null;
  };
  await p.vault.load();
  ok('una nueva se ofrece guardar', (await entra('fran', 'uno'))?.kind === 'save');
  await p.vault.save({ title: 'Sitio', username: 'fran', password: 'uno', urls: ['https://sitio.com'] });
  ok('la misma, no', (await entra('fran', 'uno')) === null);
  ok('la misma en una página que no muestra el usuario, tampoco', (await entra('', 'uno')) === null);
  ok('otra sin usuario a la vista, al cambiarla: actualizar la única que hay', (await entra('', 'nueva', { change: true }))?.kind === 'update');
  ok('en un login puede ser otra cuenta: guardar aparte', (await entra('', 'nueva'))?.kind === 'save');
  ok('si la página la vuelve a pedir, no entró: no se ofrece', (await entra('fran', 'mala', { again: true })) === null);
  await p.vault.save({ title: 'Sitio', username: 'otra', password: 'dos', urls: ['https://sitio.com'] });
  ok('con dos cuentas y sin usuario a la vista, la de una de ellas no se guarda de nuevo', (await entra('', 'dos')) === null);

  const o = await entra('fran', 'tres');
  const answer = () => handlers.get('pass:answer')(chromeEvent, o.id, 'save');
  diskFails = 1;
  const r = await answer();
  ok('si el disco falla, lo dice', r.ok === false && /EBUSY/.test(r.error), JSON.stringify(r));
  const clave = () => p.vault.findFor(url).find((it) => it.username === 'fran').password;
  ok('y la que estaba sigue igual', clave() === 'uno');
  const r2 = await answer();
  ok('la oferta se puede reintentar', r2.ok && r2.data === true && clave() === 'tres' && p.vault.size === 2);
}

console.log('\n2. Dónde cae la ventanita');
{
  let saved = null;
  const pip = createPip({ store: { doc: () => ({ read: async () => saved, write: async (d) => { saved = d; } }) } });
  let frame = null;
  const abrir = async (w, h) => {
    frame = {
      url: 'x', processId: 1, routingId: 1, executeJavaScript: async () => {},
      send(ch, n) { if (ch === 'pip:enter' || ch === 'pip:leave') setImmediate(() => ipcMain.emit('pip:reply', {}, n, { ok: true, w, h, time: 0, duration: 9 })); },
    };
    await pip.open({ win: null, tabs: { emit() {}, showPhoto: async () => true, setAway() {}, hidePhoto() {}, rectFor: () => ({ x: 0, y: 0, width: 1200, height: 800 }) } }, { id: 1, view: new WebContentsView() }, { frame });
    return wins.at(-1);
  };
  const adentro = (b) => b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height;
  const forma = (b, a) => Math.abs(b.width / b.height - a) < 0.01;

  let win = await abrir(1280, 720);
  ok('de fábrica, 420 de ancho', win.b.width === 420 && adentro(win.b), JSON.stringify(win.b));
  win.setBounds({ x: 1196, y: 614, width: 700, height: 394 });   // la persona la agranda
  ipcMain.emit('pip:state', { senderFrame: frame }, { w: 720, h: 1280 });
  ok('pasa a un video vertical y entra entera', adentro(win.b) && forma(win.b, 9 / 16), JSON.stringify(win.b));
  ipcMain.emit('pip:state', { senderFrame: frame }, { w: 1280, h: 720 });
  ok('y con uno apaisado vuelve al ancho elegido', win.b.width === 700 && adentro(win.b), JSON.stringify(win.b));
  await sleep(450);
  ok('ese ancho es el que se guarda', saved?.width === 700, JSON.stringify(saved));
  await pip.close('return');

  win = await abrir(720, 1280);
  ok('abrir uno vertical con ese ancho guardado también entra', adentro(win.b) && forma(win.b, 9 / 16), JSON.stringify(win.b));
  win.emit('move');
  await sleep(450);
  ok('y moverlo no achica el ancho guardado', saved.width === 700, JSON.stringify(saved));
  await pip.close('return');

  area = { x: 0, y: 0, width: 1366, height: 720 }; saved = null;
  win = await abrir(720, 1280);
  ok('en una pantalla chica, de fábrica, entra entera', adentro(win.b) && forma(win.b, 9 / 16), JSON.stringify(win.b));
  await pip.close('return');
  win = await abrir(300, 1200);
  ok('y uno finísimo también, con el mínimo acorde', adentro(win.b) && win.min[0] <= win.b.width && win.min[1] <= win.b.height, JSON.stringify([win.b, win.min]));
  await pip.close('return');
}

console.log('\n3. Qué le llega a la impresora');
{
  const got = []; const cards = [];
  let answer = [true, ''];
  const wc = { isDestroyed: () => false, print: (o, cb) => { got.push(o); cb?.(...answer); } };
  const p = createPrint({ card: { show: (c) => cards.push(c) }, tabs: { list: [{ id: 1, title: 'Receta', view: { webContents: wc } }] } });
  const o = { landscape: true, paper: 'Legal', margins: 'none', scale: 70, background: true, color: false, copies: 2, duplex: true, ranges: [[2, 3]], device: 'HP' };
  await p.run(1, o);
  p.system(1, o);
  const { silent: a, ...directo } = got[0];
  const { silent: b, ...dialogo } = got[1];
  ok('el diálogo de Windows recibe lo mismo que imprimir directo', a === true && b === false && JSON.stringify(directo) === JSON.stringify(dialogo), JSON.stringify(got));
  ok('con el papel, la escala y las páginas', dialogo.pageSize === 'Legal' && dialogo.scaleFactor === 70 && dialogo.pageRanges[0].from === 1 && dialogo.duplexMode === 'longEdge');
  cards.length = 0; answer = [false, 'Print job canceled'];
  p.system(1, o); await sleep(0);
  ok('cancelar el diálogo no es un error', cards.length === 0, JSON.stringify(cards));
  answer = [false, 'Print job failed'];
  p.system(1, o); await sleep(0);
  ok('una falla sí se avisa', cards[0]?.kind === 'error');
}

console.log(`\n═══ ${pass} ok · ${fail} fallas ═══`);
process.exit(fail ? 1 : 0);
