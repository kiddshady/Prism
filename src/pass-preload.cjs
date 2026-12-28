'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — preload de las páginas: contraseñas
   Corre en el documento principal de cada página, en el mundo aislado del
   preload: la página no ve este código ni `ipcRenderer`, aunque comparten el
   DOM. Hace dos cosas:

   · Completar contraseñas. Al enfocar un campo
     de login, si Prism tiene contraseñas para ESTE sitio, pide la lista
     debajo del campo. Elegir una completa usuario y contraseña. La contraseña
     recién viaja cuando se elige (y el proceso principal vuelve a chequear el
     sitio: acá no se decide nada).
     La lista no está en la página: la dibuja Prism en una vista propia,
     encima (src/fill.cjs), donde la página no la ve, no la estila ni la tapa.

   · Ofrecer guardar contraseñas. Un envío (submit, Enter, un clic en un
     botón) anota lo que había en los campos; se ofrece guardar recién cuando
     la página se va o el campo de contraseña desaparece. Así un clic en
     "mostrar contraseña" no pregunta nada, y un login fallido (que deja el
     campo ahí) tampoco.

   Las tarjetas no se completan nunca, a propósito: se escriben a mano o se
   copian desde la bóveda. Acá solo se reconocen sus campos, para que el código
   de seguridad no pase por una contraseña ni el número por un usuario.
   ═══════════════════════════════════════════════════════════════════════════ */

const { ipcRenderer } = require('electron');

const IS_TOP = window.top === window;

/* ── Los campos ────────────────────────────────────────────────────────── */

const TEXTY = new Set(['text', 'email', 'tel']);
const USERISH = /user|e-?mail|login|correo|usuario|identifier|account|cuenta|dni|cuit|documento/i;
/** Una búsqueda que nombra lo que busca («Buscar correo») no es un usuario. */
const SEARCHY = /search|buscar|b[uú]squeda|query|consulta|filtr/i;
const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

const isInput = (el) => el instanceof HTMLInputElement;
function visible(el) {
  if (!el?.isConnected || el.disabled) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
}

function setValue(el, v) {
  if (!el || v == null) return;
  // El setter del prototipo, no `el.value =`: si la página es React, su
  // rastreador de valor tiene que ver la diferencia y disparar onChange.
  inputSetter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ── Los campos de tarjeta ─────────────────────────────────────────────── */

/* Si el autocomplete estándar (cc-number, cc-csc…) no lo dice: el nombre, el
   id, la etiqueta y el placeholder, en castellano y en inglés. */
const CC_RX = [
  /card.?num|cardnumber|cc.?num|num(ero)?.?(de.?la.?)?tarj|tarjeta.?num|card.?no\b|cardno|credit.?card|debit.?card/i,
  /cvv|cvc|\bcsc\b|cvn|security.?code|c[oó]d(igo)?.?(de.?)?seg|card.?code|securitycode|verification.?(code|number)/i,
  /(exp|venc|valid).{0,12}(month|mes|\bmm\b)|(month|mes).{0,12}(exp|venc)|cc.?month|card.?month/i,
  /(exp|venc|valid).{0,12}(year|a[nñ]i?o|\byy\b|\baa\b)|(year|a[nñ]i?o).{0,12}(exp|venc)|cc.?year|card.?year/i,
  /expir|exp.?date|\bexp\b|venc|valid.?(thru|until|hasta)|caducidad|\bmm\s*\/\s*(aa|yy)/i,
  /card.?holder|holder.?name|titular|name.?on.?card|nombre.{0,20}tarjeta|cc.?name/i,
];
/** Lo que se parece pero no es: el DNI del titular, su correo, su dirección. */
const NOT_CC = /doc|dni|cuit|cuil|identif|e-?mail|correo|phone|tel[eé]fono|celular|zip|postal|address|direcci|calle|ciudad|city/i;

function describe(el) {
  const label = el.labels?.[0]?.textContent || el.closest?.('label')?.textContent || '';
  return `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('data-testid') || ''} ${label}`.slice(0, 400);
}

/** Si un campo es de una tarjeta: el número, el código, el vencimiento, el titular. */
function isCardField(el) {
  if ((el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).some((t) => /^cc-/.test(t))) return true;
  const text = describe(el);
  if (NOT_CC.test(text)) return false;
  return CC_RX.some((rx) => rx.test(text)) || /^\s*(\d{4}[\s-]?){3}\d{1,4}\s*$/.test(el.getAttribute('placeholder') || '');
}

/* ═══ El documento principal ═══════════════════════════════════════════════ */

if (IS_TOP) {
  /* ── Los campos de login ─────────────────────────────────────────────── */

  // Un código de seguridad en un campo de contraseña no es una contraseña.
  /* El ojo de «mostrar» vuelve texto al campo, y sigue siendo la contraseña:
     se recuerda cuáles lo fueron. Sin esto, mostrarla parecía que el campo se
     había ido (y se ofrecía guardar sin haber entrado), entrar con ella a la
     vista no ofrecía nada, y podía pasar por el usuario de un primer paso. */
  const wasPw = new WeakSet();
  const markPw = () => { for (const el of document.querySelectorAll('input[type=password]')) wasPw.add(el); };
  const isShownPw = (el) => el.type === 'text' && wasPw.has(el);
  const isPw = (el) => isInput(el) && (el.type === 'password' || isShownPw(el)) && visible(el) && !isCardField(el);
  // En la captura: antes de que el ojo de la página cambie nada.
  for (const type of ['focusin', 'pointerdown', 'click']) document.addEventListener(type, markPw, true);
  /** Un buscador (el de Gmail dice «Buscar correo»): ni usuario ni candidato a serlo. */
  function isSearch(el) {
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('username') || ac === 'email') return false;
    if (el.name === 'q' || el.getAttribute('role') === 'searchbox' || el.closest('[role=search], search')) return true;
    if (el.getAttribute('enterkeyhint') === 'search' || el.getAttribute('inputmode') === 'search') return true;
    return SEARCHY.test(`${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''}`);
  }
  const isTexty = (el) => isInput(el) && TEXTY.has(el.type) && !isShownPw(el) && !el.readOnly && visible(el) && !isSearch(el);
  function isUserish(el) {
    if (!isTexty(el)) return false;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('username') || ac === 'email' || el.type === 'email') return true;
    return USERISH.test(`${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''}`);
  }
  const pwFields = () => [...document.querySelectorAll('input')].filter(isPw);
  const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  /** El campo de usuario de una contraseña: el último de texto antes de ella, en su formulario. */
  function userFieldFor(pw) {
    const scope = pw.form || document;
    const cands = [...scope.querySelectorAll('input')].filter((el) => isTexty(el) && before(el, pw));
    return cands.filter(isUserish).pop() || cands.pop() || null;
  }

  /* La cuenta que se eligió antes, sin tipearla: Google la repite escondida al
     lado de la contraseña. Sin ella la oferta no sabía de quién era, y la de
     una segunda cuenta salía a pisar la de la primera. */
  function hiddenUser(pw) {
    const scope = pw.form || document;
    const el = [...scope.querySelectorAll('input')].find((x) => {
      if (x === pw || !x.value.trim() || !(TEXTY.has(x.type) || x.type === 'hidden') || isShownPw(x)) return false;
      const ac = (x.getAttribute('autocomplete') || '').toLowerCase();
      // «login» y «email» escondidos también son banderas del formulario (login=1): solo si traen un correo.
      return ac.includes('username') || x.type === 'email' || /^(identifier|username)$/i.test(x.name)
        || (/^(email|login|user)$/i.test(x.name) && x.value.includes('@'));
    });
    return el?.value.trim() || '';
  }

  /** Usuario y contraseña alrededor de un campo de login (cualquiera puede faltar). */
  function around(el) {
    if (isPw(el)) return { user: userFieldFor(el), pw: el };
    const pw = pwFields().find((p) => before(el, p) && (!el.form || p.form === el.form)) || null;
    return { user: el, pw };
  }

  /** Si un campo es de login: una contraseña, su usuario, o el correo solo del primer paso. */
  function isLoginField(el) {
    if (isPw(el)) return true;
    if (!isTexty(el) || isCardField(el)) return false;
    const pws = pwFields();
    if (pws.length) return pws.some((p) => userFieldFor(p) === el);
    return isUserish(el);
  }

  /* ── La lista ────────────────────────────────────────────────────────── */

  /* La dibuja Prism en una vista propia, encima de la página (src/fill.cjs):
     acá ya no se pinta nada. Vivía en el DOM de la página, en un shadow root
     cerrado: la página no leía las filas, pero podía volver invisible la
     lista o taparla y hacerte elegir con un click que creías dar en otra
     cosa. Acá queda lo que solo la página sabe: dónde está el campo
     y qué teclas se aprietan. */

  /** El campo del que cuelga la lista, o null si está cerrada. */
  let anchor = null; let items = []; let active = -1; let openSeq = 0; let rafId = 0;
  /** El número con que se pidió la lista que está a la vista: lo que vuelve de Prism tiene que traerlo. */
  let shownSeq = 0;

  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

  function place() {
    if (!anchor) return;
    if (!visible(anchor)) { close(); return; }
    ipcRenderer.send('fill:move', { seq: shownSeq, rect: rectOf(anchor) });
  }
  const schedule = () => { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(place); };

  /** `echo`: avisarle a la lista (no hace falta si el cambio vino de ella, del mouse). */
  function setActive(i, { echo = true } = {}) {
    active = i;
    if (echo) ipcRenderer.send('fill:active', { seq: shownSeq, i });
  }

  async function open(el) {
    const seq = ++openSeq;
    const found = await ipcRenderer.invoke('pass:page-query').catch(() => []);
    if (seq !== openSeq || document.activeElement !== el || !found.length) return;
    anchor = el;
    items = found;
    active = -1;
    shownSeq = openSeq;
    ipcRenderer.send('fill:show', { seq: shownSeq, rect: rectOf(el), items: found });
  }

  function close() {
    openSeq++;
    if (anchor) ipcRenderer.send('fill:hide', { seq: shownSeq });
    anchor = null;
  }

  const isOpen = () => !!anchor;

  async function choose(i) {
    const it = items[i];
    const el = anchor;
    if (!it || !el) return;
    close();
    const cred = await ipcRenderer.invoke('pass:page-fill', it.id).catch(() => null);
    if (!cred) return;
    const { user, pw } = around(el);
    if (user && cred.login) setValue(user, cred.login);
    if (pw && cred.password) setValue(pw, cred.password);
    el.focus();
  }

  /** Flechas, Enter, Escape y Tab sobre la lista abierta. true si la tecla fue de la lista. */
  function onKey(key) {
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const n = items.length;
      setActive(key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n);
      return true;
    }
    if (key === 'Enter' && active >= 0) { choose(active); return true; }
    if (key === 'Escape' || key === 'Tab' || key === 'Enter') close();
    return false;
  }

  /* Lo que vuelve de la lista de Prism. */
  // La cerró Prism (otra pestaña, un menú del cromo, un click afuera): sin avisar de vuelta.
  ipcRenderer.on('fill:gone', (_e, seq) => {
    if (!anchor || seq !== shownSeq) return;
    anchor = null;
    openSeq++;
  });
  // El mouse sobre una fila: un Enter después elige esa.
  ipcRenderer.on('fill:hover', (_e, d) => { if (anchor && d?.seq === shownSeq) setActive(Number(d.i), { echo: false }); });
  // Un click en una fila.
  ipcRenderer.on('fill:choose', (_e, d) => { if (anchor && d?.seq === shownSeq) choose(Number(d.i)); });

  /* ── Cuándo aparece ──────────────────────────────────────────────────── */

  document.addEventListener('focusin', (e) => {
    // El mismo campo que vuelve a tener el foco (la página lo recuperó de la lista): la lista sigue.
    if (anchor && e.target === anchor) return;
    if (isLoginField(e.target)) open(e.target);
    else if (anchor) close();
  }, true);
  /* El campo perdió el foco. Si fue un click en la página que no enfoca nada
     (el fondo, un texto), se cierra acá: para Prism la pestaña sigue con el
     teclado y no se enteraría. Si la página entera lo perdió, puede ser un
     click en la lista de Prism, que es otra vista y se lleva el foco: Prism
     espera un momento antes de cerrarla (src/fill.cjs). Pasar a otro campo
     lo resuelve el focusin de arriba. */
  function lostFocus() {
    const seq = shownSeq;
    // En la tarea siguiente: recién ahí se sabe adónde fue el foco.
    setTimeout(() => {
      if (!anchor || seq !== shownSeq) return;
      const at = document.activeElement;
      if (!document.hasFocus()) ipcRenderer.send('fill:blur', { seq });
      else if (!at || at === document.body || at === document.documentElement) close();
    }, 0);
  }
  document.addEventListener('focusout', (e) => {
    if (anchor && e.target === anchor) lostFocus();
  }, true);
  // Un clic en el campo que ya tenía el foco (y cuya lista se cerró) la vuelve a abrir.
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.target !== document.activeElement || isOpen()) return;
    if (isLoginField(e.target)) open(e.target);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!isOpen() || e.target !== anchor) return;
    // Las teclas que mueven y eligen son de la persona: las que inventa la página no cuentan.
    if (!e.isTrusted) return;
    if (e.key === 'Enter' && active < 0) { close(); return; }
    if (onKey(e.key) && e.key !== 'Escape' && e.key !== 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  addEventListener('scroll', () => { if (anchor) schedule(); }, true);
  addEventListener('resize', () => { if (anchor) schedule(); });

  /* ── Ofrecer guardar ─────────────────────────────────────────────────── */

  let pending = null;       // { login, password, pw }
  let watch = 0;
  let lastSent = '';

  function send() {
    clearInterval(watch);
    const p = pending;
    pending = null;
    if (!p) return;
    const key = `${p.login}\n${p.password}`;
    if (key === lastSent) return;
    lastSent = key;
    ipcRenderer.send('pass:page-capture', { login: p.login, password: p.password, change: p.change });
  }

  /* Algunos sitios, para mostrarla, cambian el campo por otro: mientras la
     contraseña siga escrita a la vista, la página no se fue a ningún lado. */
  const stillThere = (p) => isPw(p.pw) || [...document.querySelectorAll('input')].some((el) => el.value === p.password && visible(el));

  /** Anota lo que hay en los campos en el momento del envío. */
  function note(target) {
    const pws = pwFields().filter((p) => p.value);
    if (!pws.length) {
      // El primer paso de un login en dos pasos: solo el usuario.
      const scope = target?.form || target?.closest?.('form') || document;
      const u = [...scope.querySelectorAll('input')].find((el) => isUserish(el) && el.value.trim());
      if (u) ipcRenderer.send('pass:page-step', u.value.trim());
      return;
    }
    // En un cambio de contraseña (actual, nueva, repetir) la que vale es la última.
    const pw = pws[pws.length - 1];
    const change = pws.length > 1 || (pw.getAttribute('autocomplete') || '').toLowerCase().includes('new-password');
    pending = { login: userFieldFor(pws[0])?.value.trim() || hiddenUser(pws[0]), password: pw.value, pw, change };
    clearInterval(watch);
    const t0 = Date.now();
    // Una SPA no navega: se nota que entró porque el campo desaparece.
    watch = setInterval(() => {
      if (!pending) { clearInterval(watch); return; }
      if (!stillThere(pending)) send();
      else if (Date.now() - t0 > 10000) { clearInterval(watch); pending = null; }
    }, 400);
  }

  document.addEventListener('submit', (e) => {
    if (e.isTrusted || navigator.userActivation?.isActive) note(e.target);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.key === 'Enter' && isInput(e.target)) note(e.target);
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const b = e.target.closest?.('button, input[type=submit], input[type=image], [role=button]');
    if (!b) return;
    note(b);
    /* Si el clic la mostró, era el ojo y no un envío: irse de la página
       después («olvidé mi contraseña») tampoco tiene que ofrecer guardarla. */
    const p = pending;
    if (p?.pw.type === 'password') setTimeout(() => { if (pending === p && p.pw.type === 'text') { clearInterval(watch); pending = null; } }, 0);
  }, true);
  addEventListener('pagehide', () => { if (pending) send(); close(); });

  /* Una página nueva que vuelve a pedir la contraseña: el login de antes no
     entró, y lo que se mandó no se ofrece guardar (passwords.cjs). */
  const asks = () => { if (pwFields().length) ipcRenderer.send('pass:page-login'); };
  addEventListener('DOMContentLoaded', () => { asks(); setTimeout(asks, 250); });
}
