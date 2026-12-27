'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — el mouse y el teclado de una página sin ventana
   En una página que se pinta sin ventana (embed.cjs), sendInputEvent le habla
   solo al proceso de la página misma. Un recuadro de otro sitio (un captcha, un
   pago, un video incrustado) corre en su propio proceso, y ni el clic ni la
   tecla le llegaban. Apagar ese aislamiento lo arreglaría, pero es lo que
   impide que un sitio lea lo de otro: no se toca.

   Lo que se hace es repartir: con el protocolo de depuración (solo adentro de
   este proceso, sin puerto, y solo en estas páginas) cada recuadro de otro
   sitio es un destino con su propia entrada. Antes de cada evento del mouse se
   le pregunta a la página qué hay en ese punto; si es un recuadro ajeno, va a
   él, con la posición contada desde su esquina, y así hacia adentro. Se le
   pregunta a Chromium y no a la página, que podría mentir para que un clic
   caiga donde ella quiere.

   Sin recuadros ajenos, que es lo común, no hay nada de esto: va directo.
   ═══════════════════════════════════════════════════════════════════════════ */

const VK = {
  Backspace: [8, 'Backspace'], Tab: [9, 'Tab'], Return: [13, 'Enter'], Shift: [16, 'Shift'], Control: [17, 'Control'], Alt: [18, 'Alt'],
  Escape: [27, 'Escape'], Space: [32, ' '], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], End: [35, 'End'], Home: [36, 'Home'],
  Left: [37, 'ArrowLeft'], Up: [38, 'ArrowUp'], Right: [39, 'ArrowRight'], Down: [40, 'ArrowDown'], Insert: [45, 'Insert'], Delete: [46, 'Delete'],
};
for (let i = 1; i <= 12; i++) VK[`F${i}`] = [111 + i, `F${i}`];

/** Una tecla de Electron como la pide el protocolo. */
function keyParams(e) {
  const has = (m) => e.modifiers.includes(m);
  const modifiers = (has('alt') ? 1 : 0) | (has('control') ? 2 : 0) | (has('shift') ? 8 : 0);
  const autoRepeat = has('isAutoRepeat');
  if (e.type === 'char') {
    const s = e.keyCode === 'Return' || e.keyCode === '\r' ? '\r' : e.keyCode;
    return { type: 'char', text: s, unmodifiedText: s, modifiers, autoRepeat };
  }
  const type = e.type === 'keyUp' ? 'keyUp' : 'rawKeyDown';
  const named = VK[e.keyCode];
  if (named) return { type, modifiers, autoRepeat, windowsVirtualKeyCode: named[0], key: named[1], code: e.keyCode === 'Return' ? 'Enter' : named[1] === ' ' ? 'Space' : named[1] };
  const c = String(e.keyCode);
  const up = c.toUpperCase();
  const vk = /^[A-Z0-9]$/.test(up) ? up.charCodeAt(0) : 0;
  return { type, modifiers, autoRepeat, windowsVirtualKeyCode: vk, key: has('shift') ? up : c.toLowerCase(), code: /^[A-Z]$/.test(up) ? `Key${up}` : vk ? `Digit${up}` : '' };
}

const MOUSE = { mouseDown: 'mousePressed', mouseUp: 'mouseReleased', mouseMove: 'mouseMoved' };

function createRouter(wc) {
  const dbg = wc.debugger;
  const frames = new Map();       // sesión → { parent, frameId }
  const queue = [];
  let busy = false;
  let hold = null;                // con un botón apretado, el destino no cambia
  let over = null;                // el recuadro que tenía el mouse encima

  const call = (method, params, session) => Promise.race([
    dbg.sendCommand(method, params, session || undefined),
    new Promise((_r, no) => { setTimeout(() => no(new Error('tarde')), 600); }),
  ]);
  const watch = (session) => dbg.sendCommand('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }],
  }, session || undefined).catch(() => {});

  function drop(session) {
    frames.delete(session);
    for (const [s, f] of [...frames]) if (f.parent === session) drop(s);
    if (hold?.session === session) hold = null;
    if (over === session) over = null;
  }

  function start() {
    try { dbg.attach('1.3'); } catch (err) { console.error('[embed] sin recuadros de otros sitios:', err.message); return; }
    dbg.on('message', (_e, method, p, session) => {
      if (method === 'Target.attachedToTarget' && p.targetInfo.type === 'iframe') { frames.set(p.sessionId, { parent: session || '', frameId: p.targetInfo.targetId }); watch(p.sessionId); }
      if (method === 'Target.detachedFromTarget') drop(p.sessionId);
    });
    dbg.on('detach', () => { frames.clear(); hold = null; over = null; });
    watch('');
  }

  /** El recuadro ajeno que hay en ese punto, y dónde cae ahí adentro. */
  async function find(x, y) {
    const z = wc.getZoomFactor() || 1;
    let at = { session: '', dx: 0, dy: 0 };
    for (let deep = 0; deep < 8; deep++) {
      if (![...frames.values()].some((f) => f.parent === at.session)) return at;
      const s = at.session;
      try {
        // Este pide la posición en el documento, y getBoxModel la da en lo que se ve.
        const { cssVisualViewport: v } = await call('Page.getLayoutMetrics', {}, s);
        const { backendNodeId } = await call('DOM.getNodeForLocation', { x: Math.round((x - at.dx) / z + v.pageX), y: Math.round((y - at.dy) / z + v.pageY), ignorePointerEventsNone: true }, s);
        const { node } = await call('DOM.describeNode', { backendNodeId }, s);
        const hit = node.frameId && [...frames].find(([, f]) => f.parent === s && f.frameId === node.frameId);
        if (!hit) return at;
        const { model } = await call('DOM.getBoxModel', { backendNodeId }, s);
        at = { session: hit[0], dx: at.dx + model.content[0] * z, dy: at.dy + model.content[1] * z };
      } catch { return at; }
    }
    return at;
  }

  async function mouse(e) {
    const to = hold || await find(e.x, e.y);
    if (e.type === 'mouseDown') hold = to;
    if (e.type === 'mouseUp') hold = null;
    // El que quedó atrás se entera de que el mouse se fue: si no, su botón queda prendido.
    if (over && over !== to.session && frames.has(over)) dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: -10, y: -10 }, over).catch(() => {});
    over = to.session;
    if (!to.session || !frames.has(to.session)) { wc.sendInputEvent(e); return; }
    const mods = e.modifiers;
    const z = wc.getZoomFactor() || 1;      // el protocolo cuenta en píxeles de la página, no de la pantalla
    const p = {
      type: MOUSE[e.type] || 'mouseMoved', x: (e.x - to.dx) / z, y: (e.y - to.dy) / z,
      modifiers: (mods.includes('alt') ? 1 : 0) | (mods.includes('control') ? 2 : 0) | (mods.includes('shift') ? 8 : 0),
      buttons: (mods.includes('leftButtonDown') || (e.type === 'mouseDown' && e.button === 'left') ? 1 : 0),
    };
    if (e.type === 'mouseWheel') Object.assign(p, { type: 'mouseWheel', deltaX: -e.deltaX, deltaY: -e.deltaY });
    else if (e.type === 'mouseMove') p.button = mods.includes('leftButtonDown') ? 'left' : 'none';
    else Object.assign(p, { button: e.button, clickCount: e.clickCount });
    const sent = dbg.sendCommand('Input.dispatchMouseEvent', p, to.session).catch(() => {});
    // El orden importa entre apretar y soltar; no se espera más que un instante.
    if (e.type !== 'mouseWheel') await Promise.race([sent, new Promise((r) => { setTimeout(r, 80); })]);
  }

  async function drain() {
    if (busy) return;
    busy = true;
    while (queue.length && !wc.isDestroyed()) {
      const e = queue.shift();
      // De varios movimientos seguidos, alcanza el último.
      if (e.type === 'mouseMove' && queue[0]?.type === 'mouseMove') continue;
      try {
        if (!('x' in e)) dbg.sendCommand('Input.dispatchKeyEvent', keyParams(e)).catch(() => {});   // va al que tiene el foco, sea de quien sea
        else await mouse(e);
      } catch { /* la página se fue en el medio */ }
    }
    busy = false;
  }

  start();
  return {
    send(e) {
      if (!frames.size && !queue.length && !busy) { wc.sendInputEvent(e); return; }
      if (queue.length < 500) queue.push(e);
      drain();
    },
    get frames() { return frames.size; },
  };
}

module.exports = { createRouter, keyParams };
