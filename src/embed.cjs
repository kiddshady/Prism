'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — páginas adentro de otra app
   Una app de esta compu (un juego, por ejemplo) muestra páginas de Prism como
   parte de su propia escena. Prism las carga y las pinta sin ventana, con la misma sesión, el mismo bloqueador y los mismos
   atajos de siempre; la app dibuja la imagen, las pestañas y la barra, y manda
   de vuelta el mouse y el teclado.

   ── Quién puede ─────────────────────────────────────────────────────────────
   Estas páginas tienen las sesiones iniciadas de la persona: no puede
   manejarlas cualquier programa. Cada app se empareja una sola vez, con una
   pregunta que hace Prism en SU ventana, y desde ahí las dos partes tienen una
   llave. Al conectar, cada una prueba que la tiene sin mandarla. La llave se
   guarda cifrada con la cuenta de Windows, y en Ajustes se ven las apps
   emparejadas y se las puede olvidar (se cortan en el acto).
   La app no lee las páginas: recibe la imagen, el título y la dirección.

   ── Cómo viaja ──────────────────────────────────────────────────────────────
   Un canal con nombre de Windows, un JSON por renglón. La imagen no pasa por
   ahí: es una textura de la placa, y viaja la manija. Prism la suelta cuando
   la app avisa que la copió; hay dos en vuelo como mucho.

   ── Lo que Chromium no hace sin ventana ─────────────────────────────────────
   · Una página que nace de otra (window.open) queda de 0×0 y no pinta nunca.
     Por eso un link a otra pestaña se carga de cero, y lo que necesita el lazo
     con quien la abrió (el login en una ventanita) va en una ventana normal.
   · La lista de un <select> sale como una imagen suelta que no dice dónde va:
     la dibuja la app, con las opciones que le cuenta embed-preload.cjs.
   · Lo que se manda con sendInputEvent no les llega a los recuadros de otro
     sitio: lo reparte embed-input.cjs.
   · invalidate() solo no repinta una página quieta: hay que parar y arrancar.
   · stopPainting() corta las imágenes, no el trabajo: una página que no se ve
     seguía a 60 por segundo. Se la baja a 10, y no a 1: al volver, el reloj
     termina primero la espera que tenía, y la imagen quedaba quieta un segundo.
   · La vista nueva que nace de cargar otra dirección hereda el ritmo de la
     anterior: se acomoda cuando ya es la que se ve (did-navigate).
   ═══════════════════════════════════════════════════════════════════════════ */

const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { BrowserWindow, ipcMain, safeStorage, nativeImage, clipboard, screen, app } = require('electron');
const { readIcon } = require('./favicon.cjs');
const windows = require('./windows.cjs');
const omni = require('./omni.cjs');
const { PAGE_PREFS } = require('./tabs.cjs');
const { createRouter, keyParams } = require('./embed-input.cjs');

const PROTOCOL = 1;
const PIPE = 'prism-embed';
const HELLO_MS = 5000;
const MAX_LINE = 256 * 1024;
const IN_FLIGHT = 2;
const MAX_TABS = 40;
const MAX_URL = 4000;
const GESTURE_MS = 5000;
const DENY_MS = 60_000;
const ASK_AGAIN_MS = 5000;      // la pregunta se retiró sola, o se la acaba de olvidar
const BOOT_MS = 20_000;
const ARM_MS = 600;             // como los permisos de Prism (renderer/js/prompts.js)
const MAX_BEHIND = 32e6;        // lo que la app puede deber de leer antes de cortarla
const WORLD = 977;              // un mundo aparte del de la página, para lo que ella no puede tocar
const REST_FPS = 10;             // las que no se ven
const MAX_ICON = 2e6;
const MIN_SIDE = 64;
const MAX_SIDE = 8192;
const HEX32 = /^[0-9a-f]{32}$/;

const proof = (key, who, a, b) => crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(`${who}|${a}|${b}`).digest('hex');
const same = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
/** Un ícono escrito adentro de su dirección puede pesar megas, y acá viaja entero con cada aviso. */
const shortIcon = (u) => (u && u.length < 4000 ? u : '');
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const side = (v) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(num(v, MIN_SIDE))));

/** Lo que puede entrar por sendInputEvent, campo por campo. */
const INPUTS = new Set(['mouseDown', 'mouseUp', 'mouseMove', 'mouseLeave', 'mouseEnter', 'mouseWheel', 'rawKeyDown', 'keyDown', 'keyUp', 'char']);
const MODS = new Set(['shift', 'control', 'alt', 'leftButtonDown', 'middleButtonDown', 'rightButtonDown', 'isAutoRepeat']);
function cleanInput(e) {
  if (!e || !INPUTS.has(e.type)) return null;
  const out = { type: e.type, modifiers: (Array.isArray(e.modifiers) ? e.modifiers : []).filter((m) => MODS.has(m)) };
  if (/^(raw)?key|^char/i.test(e.type)) {
    out.keyCode = String(e.keyCode ?? '').slice(0, 24);
    return out.keyCode ? out : null;
  }
  Object.assign(out, { x: Math.round(num(e.x)), y: Math.round(num(e.y)) });
  if (e.type === 'mouseWheel') Object.assign(out, { deltaX: num(e.deltaX), deltaY: num(e.deltaY), canScroll: true });
  else Object.assign(out, { button: ['left', 'middle', 'right'].includes(e.button) ? e.button : 'left', clickCount: Math.max(0, Math.min(3, num(e.clickCount))) });
  return out;
}

function createEmbed(ctx, { doc, pipe = PIPE }) {
  let data = { apps: [], tabs: {} };
  let server = null;
  let asking = false;
  const guests = new Map();     // id de la app → su invitada
  /* Hasta cuándo no se vuelve a preguntar. Para todas: el nombre y el id los
     pone la app, y con otro id volvía a preguntar en el acto. */
  let quietUntil = 0;

  const save = () => doc.write(data).catch((err) => console.error('[embed]', err.message));
  const seal = (key) => safeStorage.encryptString(key).toString('base64');
  const unseal = (blob) => { try { return safeStorage.decryptString(Buffer.from(blob, 'base64')); } catch { return null; } };

  async function load() {
    const d = await doc.read().catch(() => null);
    data = { apps: Array.isArray(d?.apps) ? d.apps : [], tabs: d?.tabs && typeof d.tabs === 'object' ? d.tabs : {} };
    listen();
  }

  function listen() {
    server = net.createServer(greet);
    server.on('error', (err) => console.error('[embed] no se pudo escuchar:', err.message));
    server.listen(`\\\\.\\pipe\\${pipe}`);
  }

  /* ── Presentarse ─────────────────────────────────────────────────────────── */

  function greet(sock) {
    let buf = '';
    let step = 'hello';
    let who = null;
    let key = null;
    let guest = null;
    let gone = null;
    const left = new Promise((r) => { gone = r; });
    const mine = crypto.randomBytes(16).toString('hex');
    sock.setEncoding('utf8');
    const say = (o) => {
      if (sock.destroyed) return;
      if (sock.writableLength > MAX_BEHIND) { sock.destroy(); return; }
      sock.write(`${JSON.stringify(o)}\n`);
    };
    // Lo último que se dijo llega antes del corte.
    const bye = () => { if (!sock.destroyed) sock.destroySoon(); };
    let timer = setTimeout(bye, HELLO_MS);

    const enter = () => {
      clearTimeout(timer);
      step = 'in';
      guests.get(who.id)?.close();
      const saved = data.apps.find((a) => a.id === who.id);
      if (saved) saved.last = Date.now();
      guest = createGuest(ctx, { who, say, bye, tabs: data.tabs[who.id], keep: (t) => { data.tabs[who.id] = t; save(); } });
      guests.set(who.id, guest);
      guest.start();
    };

    async function pair() {
      step = 'wait';
      clearTimeout(timer);
      if (asking || quietUntil > Date.now() || !safeStorage.isEncryptionAvailable()) { say({ t: 'no' }); return bye(); }
      asking = true;
      say({ t: 'espera' });
      /* La app puede haber abierto Prism ella: el canal existe antes que la
         ventana, y la pregunta se perdía. */
      let clock = null;
      const slow = new Promise((r) => { clock = setTimeout(() => r('slow'), BOOT_MS); });
      const how = await Promise.race([ctx.prompts.ready(), slow, left]);
      clearTimeout(clock);
      if (how === 'slow' || sock.destroyed) { asking = false; say({ t: 'no' }); return bye(); }
      /* Comparar el nombre no alcanza: hay letras de otros alfabetos que se ven
         iguales. Se dice cuáles ya entran, y la persona sabe si es la misma. */
      const had = data.apps.map((a) => a.name);
      const twin = !had.length ? '' : had.length === 1
        ? ` Ya tenés emparejada ${had[0]}, que entra sin preguntarte: si es la misma y no la reinstalaste, decí que no.`
        : ` Ya tenés emparejadas ${had.join(', ')}, que entran sin preguntarte: si es una de esas y no la reinstalaste, decí que no.`;
      const away = !ctx.win?.isVisible();      // estaba en la bandeja: vino solo a preguntar
      ctx.showMain();
      const yes = await ctx.prompts.confirm({
        title: `¿Mostrar tus páginas en ${who.name}?`,
        sub: `${who.name}, una app de esta compu, quiere mostrar páginas de Prism adentro suyo. Va a poder verlas y manejarlas con tus sesiones iniciadas, y ver tus favoritos y tu historial. Decí que sí solo si la abriste vos. Se puede olvidar en Ajustes.${twin}`,
        confirmLabel: 'Permitir',
        cancelLabel: 'No permitir',
        arm: ARM_MS,
        wcId: mine,
      }).catch(() => false).finally(() => { asking = false; });
      // Contestada, le deja el lugar a la app que la persona estaba usando.
      if (ctx.win && !ctx.win.isDestroyed()) { if (away) ctx.win.hide(); else ctx.win.blur(); }
      if (sock.destroyed) { quietUntil = Date.now() + ASK_AGAIN_MS; return null; }
      if (!yes) { quietUntil = Date.now() + DENY_MS; say({ t: 'no' }); return bye(); }
      key = crypto.randomBytes(32).toString('hex');
      data.apps = [...data.apps.filter((a) => a.id !== who.id), { id: who.id, name: who.name, key: seal(key), at: Date.now(), last: Date.now() }];
      await save();
      say({ t: 'llave', k: key });
      return enter();
    }

    function hello(o) {
      const hex = (v) => typeof v === 'string' && HEX32.test(v);
      if (o.t !== 'hola' || o.v !== PROTOCOL || !hex(o.id) || !hex(o.n)) return bye();
      who = { id: o.id, name: text(String(o.app ?? '').replace(/\p{Cf}/gu, '').replace(/\p{Z}+/gu, ' '), 40) || 'Una app', n: o.n };
      const known = !o.nueva && data.apps.find((a) => a.id === who.id);
      key = known ? unseal(known.key) : null;
      if (!key) return pair();
      step = 'proof';
      return say({ t: 'reto', n: mine, p: proof(key, 'prism', who.n, mine) });
    }

    function line(s) {
      let o;
      try { o = JSON.parse(s); } catch { return bye(); }
      if (!o || typeof o !== 'object') return bye();
      if (step === 'in') return guest.take(o);
      if (step === 'hello') return hello(o);
      if (step === 'proof' && o.t === 'prueba' && same(o.p, proof(key, 'app', who.n, mine))) {
        // La pudieron olvidar, o emparejar de nuevo, mientras se presentaba.
        const a = data.apps.find((x) => x.id === who.id);
        if (a && unseal(a.key) === key) return enter();
      }
      return bye();
    }

    sock.on('data', (d) => {
      buf += d;
      let i;
      while (!sock.destroyed && (i = buf.indexOf('\n')) >= 0) { const s = buf.slice(0, i); buf = buf.slice(i + 1); if (s) line(s); }
      if (buf.length > MAX_LINE) bye();
    });
    sock.on('error', () => {});
    sock.on('close', () => {
      clearTimeout(timer);
      gone();
      if (step === 'wait') ctx.prompts.cancelAll(mine);      // se fue sin esperar la respuesta
      if (guest) { guest.gone(); if (guests.get(who.id) === guest) guests.delete(who.id); }
    });
  }

  return {
    load,
    /** Las apps emparejadas, para Ajustes. Sin la llave. */
    list: () => data.apps.map(({ id, name, at, last }) => ({ id, name, at, last, on: guests.has(id) })),
    forget(id) {
      data.apps = data.apps.filter((a) => a.id !== id);
      quietUntil = Math.max(quietUntil, Date.now() + ASK_AGAIN_MS);
      guests.get(id)?.close();          // al irse guarda sus pestañas: primero esto
      delete data.tabs[id];
      return save();
    },
    stop() {
      for (const g of guests.values()) g.close();
      try { server?.close(); } catch { /* no escuchaba */ }
    },
    /** Para las pruebas. */
    get guests() { return [...guests.values()]; },
  };
}

/* ── Una app conectada: sus pestañas y lo que se dicen ───────────────────────
   Es un "contexto de ventana" sin ventana: hereda de la normal los favoritos,
   los ajustes, el bloqueador y las contraseñas, y tiene sus pestañas. */
function createGuest(ctx, { who, say, bye, tabs: saved, keep }) {
  const g = Object.create(ctx);
  const tabs = [];
  const closedTabs = [];
  const flying = new Map();      // nº de cuadro → { texture, tab }
  const asks = new Map();        // nº de pregunta → { resolve, wcId, o, at }; la primera es la que se ve
  let seq = 0;
  let activeId = null;
  let size = { w: 1280, h: 720 };
  let place = null;              // dónde está la página en la pantalla, para la ventanita de un login
  let visible = false;
  let alive = true;
  let missed = false;            // hubo un cuadro que no se pudo mandar
  let lateTimer = null;
  let toldFull = false;
  const mine = new WeakSet();     // las páginas de acá, también las que ya se cerraron
  let emitTimer = null;
  let keepTimer = null;

  const get = (id) => tabs.find((t) => t.id === Number(id)) || null;
  const active = () => get(activeId);
  const note = (msg, tone = 'info') => say({ t: 'aviso', texto: msg, tono: tone });

  /* ── Estado ──────────────────────────────────────────────────────────────── */

  function publicTab(t) {
    const nav = t.win?.webContents.navigationHistory;
    const d = omni.splitForDisplay(t.url);
    return {
      // La dirección la puede inflar la página: entera (hasta 2 MB) tapaba el canal.
      i: t.id, tit: text(t.title, 300) || omni.bareHost(t.url) || 'Nueva pestaña', url: t.url.slice(0, MAX_URL),
      ico: shortIcon(t.favicon), esq: d.scheme, host: d.host, resto: d.rest.slice(0, 600), seg: t.cert ? 'aviso' : d.secure,
      carga: t.loading, err: t.error, suena: t.audible, mudo: t.muted, zoom: Math.round(t.zoom * 100),
      atras: !!nav?.canGoBack(), adel: !!nav?.canGoForward(), fav: !!t.url && ctx.library.isBookmarked(t.url), bloq: t.blocked,
    };
  }
  function emit() {
    if (emitTimer || !alive) return;
    emitTimer = setTimeout(() => {
      emitTimer = null;
      if (alive) say({ t: 'estado', act: activeId, reabre: closedTabs.length > 0, pest: tabs.map(publicTab) });
      clearTimeout(keepTimer);
      keepTimer = setTimeout(remember, 800);
    }, 16);
  }
  let last = '';
  function remember() {
    clearTimeout(keepTimer);
    // El lugar de la activa es entre las que se guardan: una vacía antes corría la cuenta.
    const kept = tabs.filter((t) => t.url && t.url.length < 32_000);
    const d = { active: Math.max(0, kept.findIndex((t) => t.id === activeId)), list: kept.map((t) => ({ url: t.url, title: t.title, ico: shortIcon(t.favicon) })) };
    const s = JSON.stringify(d);
    if (s !== last) { last = s; keep(d); }
  }

  /* Una dirección inflada por una página no se ofrece. Cortada, iría a otro lado. */
  const fits = (b) => /^https?:/i.test(b.url || '') && b.url.length <= MAX_URL;
  /** Lo que ofrece una pestaña nueva: favoritos y los sitios de siempre. */
  function home() {
    const row = (b) => { if (b.favicon) pageOf.set(b.favicon, b.url); return { tit: text(b.title, 80) || omni.bareHost(b.url), url: b.url, ico: shortIcon(b.favicon) }; };
    const favs = ctx.library.listBookmarks().filter(fits).slice(0, 24).map(row);
    say({ t: 'inicio', favs, sitios: ctx.settings.historySuggest === false ? [] : ctx.library.topSites(24).filter(fits).slice(0, 8).map(row) });
  }

  /* Los íconos, como PNG chicos: la app no los baja de internet, los pide acá. */
  const icons = new Set();
  const pageOf = new Map();      // ícono → la página que lo usa
  async function loadIcon(url) {
    if (!/^(https?|data):/i.test(url)) return null;
    const r = await (/^data:/i.test(url) ? fetch(url) : ctx.web.fetch(url, { signal: AbortSignal.timeout(8000) }));
    const size = Number(r.headers.get('content-length')) || 0;
    if (!r.ok || size > MAX_ICON || !r.body) return null;
    /* De a pedazos: comprimido, un ícono de 1 MB se abría en 1 GB antes de poder
       medirlo. Salir del bucle corta la bajada. */
    const parts = [];
    let n = 0;
    for await (const c of r.body) {
      n += c.length;
      if (n > MAX_ICON) return null;
      parts.push(c);
    }
    const d = readIcon(Buffer.concat(parts));
    if (!d) return null;
    const img = d.png ? nativeImage.createFromBuffer(d.png) : nativeImage.createFromBitmap(d.bgra, { width: d.w, height: d.h });
    return img.isEmpty() ? null : img.resize({ width: 32, height: 32, quality: 'best' }).toPNG().toString('base64');
  }
  /** `others`: los demás que declara la página, por si el elegido es un dibujo que acá no se abre (SVG). */
  async function icon(url, others = []) {
    if (!shortIcon(url) || icons.has(url) || icons.size > 400) return;
    icons.add(url);
    const page = pageOf.get(url);
    const last = /^https?:/i.test(page || '') ? [new URL('/favicon.ico', page).href] : [];
    for (const u of new Set([url, ...others.slice(0, 4), ...last])) {
      const png = await loadIcon(u).catch(() => null);
      if (!alive) return;
      if (png) { say({ t: 'icono', ico: url, png }); return; }
    }
  }

  /* ── Los cuadros ─────────────────────────────────────────────────────────── */

  function release(id) {
    const f = flying.get(id);
    if (!f) return;
    flying.delete(id);
    try { f.texture.release(); } catch { /* la página ya no está */ }
  }
  const showing = (t) => alive && visible && t.id === activeId && !t.error;
  /** Que la página pinte de nuevo aunque esté quieta. */
  function repaint(t = active()) {
    if (!t?.win || !showing(t)) return;
    const wc = t.win.webContents;
    wc.stopPainting();
    wc.startPainting();
    wc.invalidate();
  }
  function syncPainting() {
    for (const t of tabs) {
      if (!t.win) continue;
      const wc = t.win.webContents;
      if (showing(t)) { wc.setFrameRate(60); repaint(t); } else { wc.stopPainting(); wc.setFrameRate(REST_FPS); }
    }
  }
  function onPaint(t, e) {
    const tex = e.texture;
    if (!tex) return;
    const info = tex.textureInfo;
    if (info.widgetType !== 'frame' || !showing(t)) { tex.release(); return; }
    if (flying.size >= IN_FLIGHT) { missed = true; tex.release(); return; }
    const id = ++seq;
    flying.set(id, { texture: tex, tab: t.id });
    clearTimeout(lateTimer);
    missed = false;
    say({ t: 'cuadro', id, i: t.id, pid: process.pid, m: info.handle.ntHandle.readBigUInt64LE(0).toString(), w: info.codedSize.width, h: info.codedSize.height });
  }

  /* ── Pestañas ────────────────────────────────────────────────────────────── */

  /** `page`: la abrió una página, no la persona. */
  function create({ url = '', title = '', ico = null, on = true, after = null, referrer, postBody, sleep = false, page = false } = {}) {
    if (tabs.length >= MAX_TABS) { note('Hay demasiadas pestañas abiertas.', 'error'); return null; }
    const t = {
      id: ++seq, url, title, icons: [], favicon: ico || null, loading: false, error: null, audible: false, muted: false,
      zoom: 1, blocked: 0, cert: false, internal: null, win: null, gesture: 0,
      committed: '', navUrl: '', before: null, stopped: false, full: false, page, from: page ? after : on ? activeId : null,
      get view() { return this.win ? { webContents: this.win.webContents } : null; },
    };
    const at = after ? tabs.findIndex((x) => x.id === after) + 1 : 0;
    tabs.splice(at || tabs.length, 0, t);
    if (ico) { pageOf.set(ico, url); icon(ico); }
    if (url && !sleep) go(t, url, { referrer, postBody });
    if (on) activate(t.id); else emit();
    return t;
  }

  function ensure(t) {
    if (t.win) return t.win.webContents;
    const win = new BrowserWindow({
      show: false, frame: false, width: size.w, height: size.h, useContentSize: true, skipTaskbar: true, backgroundColor: '#ffffff',
      webPreferences: {
        session: ctx.web, ...PAGE_PREFS,
        preload: path.join(__dirname, 'embed-preload.cjs'),
        offscreen: { useSharedTexture: true, deviceScaleFactor: 1 },
      },
    });
    t.win = win;
    const wc = win.webContents;
    mine.add(wc);
    t.wcId = wc.id;
    t.input = createRouter(wc);
    wc.setFrameRate(showing(t) ? 60 : REST_FPS);
    wc.on('paint', (e) => onPaint(t, e));
    if (!showing(t)) wc.stopPainting();
    wire(t, wc);
    // La página que se cierra sola (window.close) se lleva su pestaña.
    win.on('closed', () => { t.win = null; for (const [id, f] of flying) if (f.tab === t.id) release(id); if (alive && get(t.id)) close(t.id, { page: false }); });
    return wc;
  }

  function go(t, url, { referrer, postBody } = {}) {
    if (!/^(https?|file|about|view-source|data|blob):/i.test(url)) { note('Esa página se abre en Prism, no aquí.', 'error'); return; }
    if (t.error) t.before = { error: t.error, url: t.url };
    t.url = url; t.error = null; t.loading = true; t.stopped = false;
    ensure(t).loadURL(url, {
      ...(referrer?.url ? { httpReferrer: referrer } : {}),
      ...(postBody ? { postData: postBody.data, extraHeaders: `content-type: ${postBody.contentType}${postBody.boundary ? `; boundary=${postBody.boundary}` : ''}` } : {}),
    }).catch(() => { /* did-fail-load lo cuenta */ });
    syncPainting();
    emit();
  }

  /* Una carga que terminó sin página nueva (una descarga, un 204, o la
     cortaron): la barra vuelve a la dirección de lo que se ve. Quedaba la del
     banco sobre la página de antes. Como settleAddress en tabs.cjs. */
  function settle(t, wc) {
    if (!alive || get(t.id) !== t || t.win?.webContents !== wc || wc.isDestroyed()) return;
    if (wc.isLoadingMainFrame() || t.error || !t.url || t.url === t.committed) return;
    if (t.before) { t.error = t.before.error; t.url = t.before.url; t.before = null; syncPainting(); }
    else if (t.committed) t.url = t.committed;
    // Nunca mostró nada. Si la cortó la persona, su dirección queda para reintentar.
    else if (t.stopped) { t.error = { code: -3, desc: 'ERR_ABORTED' }; syncPainting(); }
    else if (t.page) { close(t.id, { keep: false }); return; }
    else { t.url = ''; t.title = ''; t.favicon = null; syncPainting(); home(); }
    emit();
  }

  /* ── Pantalla completa ───────────────────────────────────────────────────── */

  /** La app esconde las pestañas y la barra según la que se ve, no según quién avisó último. */
  function tellFull() {
    const si = !!active()?.full;
    if (si !== toldFull) { toldFull = si; say({ t: 'completa', si }); }
  }
  /* Se sale desde un mundo aparte: la página puede pisar exitFullscreen o
     quedarse con el Escape, y dejaba a la persona sin barra de direcciones. */
  function leaveFull(t) {
    if (!t?.full) return;
    t.full = false;
    t.win?.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: 'document.fullscreenElement && document.exitFullscreen(); 0' }]).catch(() => { /* ya no está */ });
    tellFull();
  }

  function activate(id) {
    const t = get(id);
    if (!t) return;
    if (activeId !== t.id) leaveFull(active());      // como en Chrome, y como en Prism
    activeId = t.id;
    tellFull();
    if (t.url && !t.win) go(t, t.url);
    if (t.win) { t.win.focusOnWebView(); }
    syncPainting();
    if (!t.url) home();
    emit();
  }

  /** `page` falso: la ventana de la página ya se fue sola. `keep` falso: no hay nada que reabrir. */
  function close(id, { page = true, keep: again = true } = {}) {
    const i = tabs.findIndex((t) => t.id === Number(id));
    if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    if (t.url && again) { closedTabs.push({ url: t.url, at: i }); if (closedTabs.length > 20) closedTabs.shift(); }
    if (activeId === t.id) {
      activeId = null;
      const next = get(t.from) || tabs[Math.min(i, tabs.length - 1)];      // como en Chrome: a la que la abrió, o a la de la derecha
      if (next) activate(next.id); else create({});
    }
    if (page && t.win && !t.win.isDestroyed()) t.win.destroy();
    emit();
  }

  /* ── Lo que cuenta la página ─────────────────────────────────────────────── */

  function wire(t, wc) {
    wc.on('did-start-loading', () => { t.loading = true; emit(); });
    // Un tick después: las propiedades de la navegación se acomodan al final.
    wc.on('did-stop-loading', () => { t.loading = false; emit(); setTimeout(() => settle(t, wc), 0); });
    // `navUrl` es la que se está abriendo: la mira el pedido de usuario y contraseña (main.cjs).
    wc.on('did-start-navigation', (e) => {
      if (!e.isMainFrame || e.isSameDocument) return;
      t.gesture = 0; t.navUrl = e.url; cancel(wc.id);
      /* La página pisó lo que pidió la persona con una carga suya: se sigue
         viendo ella, y la barra no puede decir la dirección del banco. */
      if (e.initiator && t.committed && t.url !== t.committed) { t.url = t.committed; emit(); }
    });
    wc.on('did-redirect-navigation', (e) => { if (e.isMainFrame) t.navUrl = e.url; });
    wc.on('did-navigate', (_e, url) => {
      if (/^chrome-error:/i.test(url)) return;
      t.url = url; t.committed = url; t.before = null; t.error = null; t.blocked = 0; t.icons = []; t.zoom = wc.getZoomFactor();
      t.cert = !!ctx.certs?.acceptedFor?.(url);
      t.title = wc.getTitle();
      ctx.library.visit(url, t.title === url ? '' : t.title);
      syncPainting();
      // Otro sitio es otro proceso, y nace sin el foco.
      if (t.id === activeId && visible) t.win?.focusOnWebView();
      emit();
    });
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main && url !== t.committed) { t.url = url; t.committed = url; ctx.library.visit(url, t.title); emit(); } });
    wc.on('page-title-updated', (_e, title) => { t.title = title; ctx.library.setTitle(t.url, title); emit(); });
    wc.on('page-favicon-updated', (_e, list) => {
      t.icons = (list || []).filter((u) => /^(https?|data):/i.test(u));
      if (!t.icons.length) return;
      t.favicon = ctx.library.pickIcon(t.url, t.icons);
      ctx.library.settleIcon(t.url, t.icons, t.favicon);
      if (t.favicon) pageOf.set(t.favicon, t.url);
      icon(t.favicon, t.icons);
      emit();
    });
    wc.on('did-fail-load', (_e, code, desc, url, main) => {
      if (!main || code === -3) return;
      t.error = { code, desc }; t.before = null; t.url = url || t.url; t.loading = false; t.title = omni.bareHost(t.url) || t.url;
      leaveFull(t);
      syncPainting();
      emit();
    });
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { t.error = { code: 0, desc: 'crashed' }; t.loading = false; t.full = false; tellFull(); syncPainting(); emit(); } });
    wc.on('audio-state-changed', (e) => { t.audible = !!e.audible; emit(); });
    wc.on('cursor-changed', (_e, type) => { if (t.id === activeId) say({ t: 'cursor', c: type }); });
    wc.on('update-target-url', (_e, url) => { if (t.id === activeId) say({ t: 'enlace', url: text(url, 400) }); });
    wc.on('found-in-page', (_e, r) => { if (t.id === activeId) say({ t: 'hallado', n: r.activeMatchOrdinal, de: r.matches, fin: r.finalUpdate }); });
    wc.on('enter-html-full-screen', () => { t.full = true; if (t.id === activeId) tellFull(); else leaveFull(t); });
    wc.on('leave-html-full-screen', () => { t.full = false; tellFull(); });
    wc.on('zoom-changed', (_e, dir) => zoom(t, dir));
    // Irse de una página con `beforeunload` no pregunta: se va, como en Prism.
    wc.on('will-prevent-unload', (e) => e.preventDefault());
    wc.on('context-menu', (_e, p) => {
      if (t.id !== activeId) return;
      t.menu = p;
      say({
        t: 'menu', i: t.id, x: t.at?.x ?? p.x, y: t.at?.y ?? p.y, enlace: text(p.linkURL, 2000), imagen: p.mediaType === 'image' && /^(https?|data):/i.test(p.srcURL || ''),
        texto: text(p.selectionText, 80), edita: !!p.isEditable, copiar: !!p.editFlags?.canCopy, cortar: !!p.editFlags?.canCut, pegar: !!p.editFlags?.canPaste,
      });
    });

    wc.setWindowOpenHandler((d) => {
      const asked = Date.now() - t.gesture < GESTURE_MS;
      t.gesture = 0;          // un clic abre una sola cosa
      if (!asked) { note(`${omni.bareHost(t.url) || 'La página'} quiso abrir otra ventana y se bloqueó.`); return { action: 'deny' }; }
      const blank = !d.url || d.url === 'about:blank';
      // Lo mismo que Chromium le deja abrir a una web: data: y file:, no.
      if (!blank && !/^(https?|blob):/i.test(d.url)) { note('Esa página se abre en Prism, no aquí.', 'error'); return { action: 'deny' }; }
      if (d.disposition !== 'new-window' && !blank) {
        create({ url: d.url, on: d.disposition !== 'background-tab', after: t.id, referrer: d.referrer, postBody: d.postBody, page: true });
        return { action: 'deny' };
      }
      const w = 520; const h = 680;
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          backgroundColor: '#0c0c0e', autoHideMenuBar: true, width: w, height: h, show: false, alwaysOnTop: true,
          ...(place ? { x: Math.round(place.x + (place.w - w) / 2), y: Math.round(place.y + Math.max(0, (place.h - h) / 2)) } : {}),
          webPreferences: { session: ctx.web, sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true, offscreen: false },
        },
      };
    });
    wc.on('did-create-window', (child, d) => {
      const c = child.webContents;
      const show = () => { if (!child.isDestroyed() && !child.isVisible() && !process.env.PRISM_SHOTS) child.show(); };
      const opener = omni.bareHost(wc.getURL());
      c.on('will-prevent-unload', (e) => e.preventDefault());
      const titled = () => {
        if (child.isDestroyed()) return;
        // Vacía, lo que muestra lo escribió la que la abrió (tabs.cjs).
        const host = omni.bareHost(c.getURL()) || opener;
        child.setTitle(host ? `${host} · ${c.getTitle()}` : c.getTitle());
      };
      t.children = [...(t.children || []).filter((x) => !x.isDestroyed()), child];
      child.on('page-title-updated', (e) => { e.preventDefault(); titled(); });
      c.on('did-navigate', titled);
      // Con la misma regla que la página: un clic adentro, una pestaña.
      let touched = 0;
      c.on('input-event', (_e, ev) => { if (ev.type === 'mouseUp' || ev.type === 'rawKeyDown' || ev.type === 'keyDown') touched = Date.now(); });
      c.ipc.on('page:gesture', () => { touched = Date.now(); });
      c.setWindowOpenHandler((x) => {
        const asked = Date.now() - touched < GESTURE_MS;
        touched = 0;
        if (asked && /^https?:/i.test(x.url)) create({ url: x.url, after: t.id, page: true });
        return { action: 'deny' };
      });
      if (d.disposition === 'new-window') { show(); return; }
      /* La abrió vacía y le pone la dirección después: apenas la tiene, es una
         pestaña. Si en cambio le escribe adentro, se queda en su ventana. */
      const timer = setTimeout(show, 1500);
      const moved = (e) => {
        if (!e.isMainFrame || !/^https?:/i.test(e.url)) return;
        clearTimeout(timer);
        create({ url: e.url, after: t.id, page: true });
        setImmediate(() => { if (!child.isDestroyed()) child.destroy(); });
      };
      c.on('did-start-navigation', moved);
      child.once('closed', () => clearTimeout(timer));
    });
  }

  function zoom(t, dir) {
    if (!t?.win) return;
    const wc = t.win.webContents;
    const z = dir === 'reset' ? 1 : wc.getZoomFactor() * (dir === 'in' ? 1.1 : 1 / 1.1);
    wc.setZoomFactor(Math.abs(z - 1) < 0.04 ? 1 : Math.max(0.3, Math.min(4, z)));
    t.zoom = wc.getZoomFactor();
    emit();
  }

  /* ── Órdenes: los atajos de Prism y los botones de la app ────────────────── */

  function command(name) {
    const t = active();
    const wc = t?.win?.webContents;
    const i = tabs.indexOf(t);
    const turn = (d) => tabs.length > 1 && activate(tabs[(i + d + tabs.length) % tabs.length].id);
    if (name === 'tab:new') { create({}); return say({ t: 'orden', c: 'omni:focus' }); }
    if (name === 'tab:close') return t && close(t.id);
    if (name === 'tab:reopen') { const c = closedTabs.pop(); return c && create({ url: c.url, after: tabs[c.at - 1]?.id }); }
    if (name === 'tab:next') return turn(1);
    if (name === 'tab:prev') return turn(-1);
    if (name === 'tab:last') return tabs.length && activate(tabs[tabs.length - 1].id);
    if (name.startsWith('tab:goto:')) { const x = tabs[Number(name.slice(9)) - 1]; return x && activate(x.id); }
    if (name === 'nav:back') return wc?.navigationHistory.canGoBack() && wc.navigationHistory.goBack();
    if (name === 'nav:forward') return wc?.navigationHistory.canGoForward() && wc.navigationHistory.goForward();
    if (name === 'page:reload' || name === 'page:hard-reload') {
      if (!t?.url) return null;
      if (t.error || !wc) return go(t, t.url);
      return name === 'page:reload' ? wc.reload() : wc.reloadIgnoringCache();
    }
    if (name === 'page:stop') { if (t && wc) { t.stopped = true; wc.stop(); } return null; }
    // La app guardó el navegador con un video a pantalla completa.
    if (name === 'page:exit-full') { leaveFull(t); return null; }
    if (name === 'page:mute') { if (wc) { t.muted = !t.muted; wc.setAudioMuted(t.muted); emit(); } return null; }
    if (name.startsWith('zoom:')) return zoom(t, name.slice(5));
    if (name === 'bookmark:toggle') {
      if (!/^(https?|file):/i.test(t?.url || '')) return null;
      ctx.library.toggleBookmark({ url: t.url, title: t.title, favicon: t.favicon });
      windows.broadcast('library:changed');
      windows.all().forEach((w) => w.tabs?.emit());
      return null;
    }
    if (name === 'omni:focus' || name.startsWith('find:')) return say({ t: 'orden', c: name });
    if (name === 'repeat') return null;
    if (/^(page|open|win|term|app|bookmarks):/.test(name)) return name === 'app:quit' ? null : note('Eso se hace en la ventana de Prism.');
    return null;
  }

  /** Lo que se eligió en el menú del clic derecho, sobre lo que había ahí. */
  function menuAct(o) {
    const t = get(o.i);
    const wc = t?.win?.webContents;
    const p = t?.menu;
    if (!wc || !p) return;
    const link = /^https?:/i.test(p.linkURL || '') ? p.linkURL : '';
    if (o.c === 'abrir' && link) create({ url: link, on: false, after: t.id });
    else if (o.c === 'copiar-enlace' && p.linkURL) clipboard.writeText(p.linkURL);
    else if (o.c === 'copiar-imagen') wc.copyImageAt(p.x, p.y);
    else if (o.c === 'guardar-imagen' && p.srcURL) wc.downloadURL(p.srcURL);
    else if (o.c === 'buscar' && p.selectionText) create({ url: omni.engine(ctx.settings.searchEngine).search.replace('%s', encodeURIComponent(p.selectionText.slice(0, 1000))), after: t.id });
    else if (o.c === 'copiar') wc.copy();
    else if (o.c === 'cortar') wc.cut();
    else if (o.c === 'pegar') wc.paste();
    else if (o.c === 'todo') wc.selectAll();
  }

  /* ── Preguntas ───────────────────────────────────────────────────────────── */

  /* De a una, como en Prism. Salían todas juntas, la app mostraba la última, y
     una página podía cambiar «mostrarte notificaciones» por «usar tu cámara»
     justo cuando la persona iba a tocar Permitir. */
  function ask(o, wcId) {
    return new Promise((resolve) => {
      asks.set(++seq, { resolve, wcId, o, at: 0 });
      nextAsk();
    });
  }
  function nextAsk() {
    const [id, a] = asks.entries().next().value || [];
    if (!a || a.at) return;
    a.at = Date.now();
    say({ t: 'pregunta', id, ...a.o });
  }
  /** Sin respuesta, no. */
  function cancel(wcId = null) {
    for (const [id, a] of asks) {
      if (wcId != null && a.wcId !== wcId) continue;
      asks.delete(id);
      a.resolve({ allow: false, remember: false });
      if (a.at) say({ t: 'pregunta-fuera', id });
    }
    nextAsk();
  }

  /* ── Lo que manda la app ─────────────────────────────────────────────────── */

  const orders = {
    /* Si el último cuadro no entró, la app se quedaba con el anterior. Se pide
       de nuevo cuando la página se calma: antes, le cortaba el ritmo a un video. */
    listo(o) {
      release(o.id);
      if (!missed) return;
      clearTimeout(lateTimer);
      lateTimer = setTimeout(() => { if (missed && alive) { missed = false; repaint(); } }, 50);
    },
    entra(o) {
      const t = active();
      const e = cleanInput(o.e);
      if (!t?.win || !e || t.error) return;
      if (e.type === 'mouseUp' || e.type === 'rawKeyDown' || e.type === 'keyDown') t.gesture = Date.now();
      /* Los atajos se miran acá y no en before-input-event: con el foco en un
         recuadro de otro sitio, la tecla no pasa por ahí. */
      if (e.type === 'rawKeyDown' || e.type === 'keyDown') {
        if (t.full && /^esc(ape)?$/i.test(e.keyCode)) { leaveFull(t); return; }
        const k = keyParams(e);
        const has = (m) => e.modifiers.includes(m);
        const cmd = ctx.shortcuts.match({ type: 'keyDown', key: k.key, code: k.code, control: has('control'), shift: has('shift'), alt: has('alt'), isAutoRepeat: has('isAutoRepeat') });
        if (cmd) { command(cmd); return; }
      }
      if ('x' in e) t.at = { x: e.x, y: e.y };
      if (e.type === 'mouseDown') t.win.focusOnWebView();
      t.input.send(e);
    },
    medida(o) {
      const w = side(o.w); const h = side(o.h);
      if (w === size.w && h === size.h) return repaint();
      size = { w, h };
      for (const t of tabs) t.win?.setContentSize(w, h);
      return repaint();
    },
    // La app cuenta en píxeles de verdad; Electron, en los de la escala de Windows.
    lugar(o) {
      const r = screen.screenToDipRect(null, { x: Math.round(num(o.x)), y: Math.round(num(o.y)), width: side(o.w), height: side(o.h) });
      place = { x: r.x, y: r.y, w: r.width, h: r.height };
    },
    ver(o) {
      const was = visible;
      visible = !!o.si;
      if (visible !== was) { syncPainting(); if (visible) active()?.win?.focusOnWebView(); }
    },
    foco(o) { const w = active()?.win; if (w) { if (o.si) w.focusOnWebView(); else w.blurWebView(); } },
    pintar() { repaint(); },
    abre(o) { create({ url: target(o.url) || '', on: o.on !== false }); },
    cierra(o) { close(o.i); },
    calla(o) { const t = get(o.i); if (t?.win) { t.muted = !t.muted; t.win.webContents.setAudioMuted(t.muted); emit(); } },
    // Al ir a otra por su cuenta, la que abrió con Ctrl+T ya no vuelve a ningún lado.
    activa(o) { for (const t of tabs) if (!t.page) t.from = null; activate(o.i); },
    mueve(o) { const i = tabs.findIndex((t) => t.id === Number(o.i)); if (i >= 0) { const [t] = tabs.splice(i, 1); tabs.splice(Math.max(0, Math.min(tabs.length, num(o.a))), 0, t); emit(); } },
    ir(o) { const url = target(o.texto); const t = active() || create({}); if (url && t) go(t, url); },
    orden(o) { command(String(o.c || '')); },
    accion(o) { menuAct(o); },
    elige(o) { const s = selects.get(Number(o.n)); selects.delete(Number(o.n)); if (s) try { s.frame.send('embed:chosen', s.n, Math.round(num(o.k, -1))); } catch { /* el marco ya no está */ } },
    busca(o) {
      const wc = active()?.win?.webContents;
      const q = String(o.q || '').slice(0, 300);
      if (!wc) return;
      if (!q) wc.stopFindInPage('clearSelection');
      // En Electron `findNext: true` es "empezar una búsqueda nueva".
      else wc.findInPage(q, { forward: o.atras !== true, findNext: o.nueva !== false });
    },
    responde(o) {
      const id = Number(o.id);
      const a = asks.get(id);
      if (!a?.at) return;
      /* Un sí así de rápido es un clic que iba para otro lado: el sitio elige
         el instante en que pregunta. Se la vuelve a mostrar. */
      if (o.si === true && Date.now() - a.at < ARM_MS) { a.at = 0; nextAsk(); return; }
      asks.delete(id);
      a.resolve({ allow: o.si === true, remember: o.recuerda === true });
      nextAsk();
    },
    sugiere(o) {
      const q = text(o.q, 200);
      const list = q ? ctx.library.suggest(q, 24, { history: ctx.settings.historySuggest !== false }) : null;
      const rows = (list?.items || []).filter(fits).slice(0, 6);
      say({ t: 'sugerencias', q: o.q, lista: rows.map((r) => ({ tit: text(r.title, 90), url: r.url, ico: shortIcon(r.favicon) })) });
    },
    inicio() { home(); },
    icono(o) { icon(String(o.ico || '')); },
  };
  function target(raw) {
    const r = omni.classify(String(raw || '').slice(0, 8000), ctx.settings.searchEngine, ctx.settings.commands);
    return r?.url || '';
  }

  /* ── Las listas de la página (embed-preload.cjs) ─────────────────────────── */

  const selects = new Map();
  function onSelect(e, n, d) {
    const t = tabs.find((x) => x.win?.webContents === e.sender);
    if (!t || t.id !== activeId || !d || !Array.isArray(d.ops)) return;
    const id = ++seq;
    selects.clear();
    selects.set(id, { frame: e.senderFrame, n });
    /* La posición viene respecto del clic: adentro de un iframe, la página no
       sabe dónde está parada. Con el teclado, respecto de su marco. */
    const from = d.mouse && t.at ? t.at : { x: 0, y: 0 };
    const z = t.zoom || 1;
    say({
      t: 'lista', n: id, i: t.id, x: Math.round(from.x + num(d.x) * z), y: Math.round(from.y + num(d.y) * z), w: Math.round(num(d.w) * z), h: Math.round(num(d.h) * z),
      ops: d.ops.slice(0, 500).map((x) => ({ k: num(x.k), tit: text(x.t, 160), grupo: text(x.g, 80), no: !!x.no, si: !!x.si })),
    });
  }
  ipcMain.on('embed:select', onSelect);

  /* ── Descargas ───────────────────────────────────────────────────────────── */

  function onDownload(_e, item, wc) {
    if (!mine.has(wc)) return;      // no por la pestaña: puede haberse cerrado un instante antes
    note(`Descargando ${text(item.getFilename(), 80)}`);
    item.once('done', (_x, state) => { if (alive) note(state === 'completed' ? `Se descargó ${text(item.getFilename(), 80)}` : `No se pudo descargar ${text(item.getFilename(), 80)}`, state === 'completed' ? 'ok' : 'error'); });
  }
  ctx.web.on('will-download', onDownload);

  /* ── Irse ────────────────────────────────────────────────────────────────── */

  let offList = null;
  function gone() {
    if (!alive) return;
    remember();
    alive = false;
    clearTimeout(emitTimer); clearTimeout(keepTimer); clearTimeout(lateTimer);
    ipcMain.off('embed:select', onSelect);
    ctx.web.off('will-download', onDownload);
    for (const a of asks.values()) a.resolve({ allow: false, remember: false });
    asks.clear();
    for (const id of [...flying.keys()]) release(id);
    for (const t of tabs) {
      for (const c of t.children || []) if (!c.isDestroyed()) c.destroy();
      if (t.win && !t.win.isDestroyed()) t.win.destroy();
    }
    offList?.();
  }

  return Object.assign(g, {
    guest: true,
    win: null,
    downloads: null,
    send() {},
    focusChrome() {},
    command,
    card: { show: (d) => note(text(d.title, 120), d.kind === 'error' ? 'error' : 'info'), hide() {}, place() {} },
    fill: null,
    prompts: {
      permission: ({ origin, what, once = false, wcId }) => ask({ origen: origin, que: what, una: once }, wcId),
      login: ({ url }) => { note(`${omni.bareHost(url)} pide usuario y contraseña: ábrela en Prism.`, 'error'); return Promise.resolve(null); },
      pickSource: () => { note('Compartir la pantalla se hace desde la ventana de Prism.'); return Promise.resolve(null); },
      confirm: () => Promise.resolve(false),
      cancelAll: cancel,
    },
    tabs: {
      get list() { return tabs; },
      get active() { return active(); },
      byWebContents: (id) => tabs.find((t) => t.win?.webContents.id === id) || null,
      countBlocked(id) { const t = tabs.find((x) => x.win?.webContents.id === id); if (t) { t.blocked += 1; emit(); } },
      reload: () => tabs.forEach((t) => t.win?.webContents.reload()),
      activate, emit, iconFailed() {}, markMedia() {}, openFiles() {}, focusPage() {}, writeSession() {}, writeSessionSync() {},
      create: (o = {}) => create({ url: o.url, on: o.active !== false }),
    },
    take(o) { if (alive && Object.hasOwn(orders, o.t)) orders[o.t](o); },
    start() {
      offList = windows.add(g);
      say({ t: 'dentro', v: PROTOCOL, prism: app.getVersion() });
      const list = (Array.isArray(saved?.list) ? saved.list : []).filter((x) => typeof x?.url === 'string').slice(0, MAX_TABS);
      list.forEach((x) => create({ url: x.url, title: text(x.title, 300), ico: typeof x.ico === 'string' ? x.ico : null, on: false, sleep: true }));
      // Las de la otra vez vuelven, y cada una carga recién cuando se la mira.
      if (tabs.length) activate(tabs[Math.max(0, Math.min(tabs.length - 1, num(saved.active)))].id);
      else create({});
    },
    gone,
    close() { gone(); bye(); },
    who,
  });
}

module.exports = { createEmbed, cleanInput, proof, PROTOCOL };
