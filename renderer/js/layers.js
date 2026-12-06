/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — overlays sobre la página
   Los mismos Menu y Modal de Opal, envueltos para que congelen la página
   antes de aparecer (ver freeze.js), más un popover propio: un panel de
   vidrio anclado a un botón (escudo, descargas).
   ═══════════════════════════════════════════════════════════════════════════ */

import { Icons } from './icons.js';
import { Menu, Modal, Tooltip } from './overlays.js';
import { exit, scrollFade, dissolve, glideSize } from './motion.js';
import * as Freeze from './freeze.js';
import { S, on } from './state.js';

const EDGE = 10;
const layer = () => document.getElementById('op-layer');

/* Cambiar de pestaña (con el teclado, o porque un link abrió otra) cierra el
   menú y el panel, que eran de la anterior: quedaban encima de su foto, con
   la pestaña nueva tapada. Un modal espera su respuesta: sigue, y la foto de
   abajo pasa a ser la de la pestaña nueva. */
let modals = 0;
let wasActive = null;
on('tabs', () => {
  if (S.activeId === wasActive) return;
  const first = wasActive === null;
  wasActive = S.activeId;
  if (first) return;
  if (modals) { Freeze.refresh(); return; }
  if (Menu.isOpen) Menu.close();
  closePopover();
});

/* ══ Menú ════════════════════════════════════════════════════════════════════ */

let menuAnchor = null;

/**
 * Menu.show de Opal, con la página congelada mientras está abierto.
 * `opts.from`: dónde nació el menú cuando no es el ancla (el campo de un
 * click derecho, que se ancla en un punto). Devuelve si se llegó a mostrar.
 */
export async function menu(anchor, items, { from, ...opts } = {}) {
  // Pedir el menú del mismo ancla es cerrarlo (el toggle de Opal).
  if (Menu.isOpen && menuAnchor === anchor) { Menu.close(); return false; }
  /* Un menú que nace ADENTRO de un panel (el click derecho en un campo de la
     bóveda) no lo cierra. Lo cerraba, con lo tipeado adentro, y su onClose
     contestaba por la persona: la oferta de guardar una contraseña se daba
     por rechazada. */
  if (!pop?.el.contains(from || anchor)) closePopover(true);
  Tooltip.hide(true);
  const release = await Freeze.hold();
  menuAnchor = anchor;
  const shown = Menu.show(anchor, items, {
    ...opts,
    onClose: () => {
      if (menuAnchor === anchor) menuAnchor = null;
      Freeze.releaseAfter(release);
      opts.onClose?.();
    },
  });
  if (!shown) release();
  return !!shown;
}

/** Un ancla invisible en un punto de la ventana (para el click derecho). */
export function pointAnchor(x, y) {
  let el = document.getElementById('pr-anchor');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pr-anchor';
    el.className = 'pr-anchor';
    document.body.appendChild(el);
  }
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y) - 6}px`;
  return el;
}

/* ══ Modal ═══════════════════════════════════════════════════════════════════ */

export async function modal(opts) {
  closePopover(true);
  Menu.close(true);
  modals += 1;
  const release = await Freeze.hold();
  try {
    return await Modal.show(opts);
  } finally {
    modals -= 1;
    Freeze.releaseAfter(release, 240);
  }
}

export async function confirm(opts) {
  closePopover(true);
  modals += 1;
  const release = await Freeze.hold();
  try {
    return await Modal.confirm(opts);
  } finally {
    modals -= 1;
    Freeze.releaseAfter(release, 240);
  }
}

/* ══ Popover ═════════════════════════════════════════════════════════════════
   build(el, ctl) llena el panel; ctl.refresh() lo vuelve a llenar con datos
   nuevos sin cerrarlo (las descargas avanzan mientras está abierto). */

let pop = null;
/* Cada pedido saca un número. Entre el pedido y el panel está la foto de la
   página (de 50 a 200 ms): un segundo click en ese rato (un doble click en el
   escudo, descargas justo después) armaba DOS paneles, el primero quedaba
   huérfano encima de todo y su congelado no se soltaba nunca. Ahora, el que
   termina de esperar y ya no es el último, se retira. */
let popSeq = 0;

export function closePopover(immediate = false) {
  if (!pop) return;
  const { el, anchor, release, onKey, onDown, onClose } = pop;
  pop = null;
  anchor?.classList.remove('is-open');
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('pointerdown', onDown, true);
  // Reemplazado por otro overlay también se va con su salida: no de golpe.
  exit(el, { fallback: 160 });
  Freeze.releaseAfter(release, immediate ? 0 : 140);
  onClose?.();
}

export const popoverOpen = (anchor) => !!pop && (!anchor || pop.anchor === anchor);

export async function popover(anchor, build, { width = 340, align = 'end', onClose } = {}) {
  if (pop && pop.anchor === anchor) { closePopover(); return null; }
  const ticket = ++popSeq;
  closePopover(true);
  Menu.close(true);
  Tooltip.hide(true);

  const release = await Freeze.hold();
  if (ticket !== popSeq) { release(); return null; }
  const el = document.createElement('div');
  el.className = 'pr-pop';
  el.style.width = `${width}px`;
  layer().appendChild(el);

  const ctl = {
    el,
    close: () => { if (pop?.el === el) closePopover(); },
    /* Con `fade`, el panel se rehace debajo de un calco de lo que mostraba,
       que se esfuma (dissolve), y el alto va de uno al otro: es para los que
       se arman enteros de nuevo (el escudo, el sitio). Los que se ponen al
       día solos (descargas, contraseñas) refrescan sin calco. */
    refresh: async ({ fade = false } = {}) => {
      if (!fade || !el.isConnected) return render();
      const snapshot = el.innerHTML;
      const from = { w: el.offsetWidth, h: el.offsetHeight };
      await render();
      const calco = document.createElement('div');
      calco.className = 'pr-pop__calco';
      calco.innerHTML = snapshot;
      el.appendChild(calco);
      dissolve(calco);
      glideSize(el, from, { width: false, ignore: [calco] });
    },
  };
  /* Un panel puede armarse asíncrono (el del escudo pide sus números antes
     de escribir): los íconos se montan cuando ya escribió. Montados antes,
     caían sobre el contenido VIEJO, que en un refresco mostraba un instante
     el ícono del estado anterior. */
  /* El scroll se devuelve solo si el panel se rehízo (el scroller es otro
     nodo). Los que se ponen al día en su lugar lo manejan solos: devolverlo
     ahí pisaba el de reconcile(), que al cambiar la lista entera vuelve arriba. */
  const render = () => {
    const scroller = el.querySelector('.op-scroll');
    const keepScroll = scroller?.scrollTop || 0;
    const settle = () => {
      Icons.mount(el);
      el.querySelectorAll('.op-scroll').forEach((s) => { scrollFade(s); if (s !== scroller) s.scrollTop = keepScroll; });
    };
    const built = build(el, ctl);
    if (built && typeof built.then === 'function') return built.then(settle, settle);
    settle();
    return Promise.resolve();
  };

  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    // Con un menú abierto encima (el click derecho en un campo), el Escape es suyo.
    if (document.querySelector('.op-menu:not([data-state="closing"])')) return;
    e.stopPropagation();
    closePopover();
  };
  // Click afuera cierra. En captura, y dejando pasar al ancla: su propio
  // handler es el que alterna (si no, cerrar y reabrir competirían).
  const onDown = (e) => {
    if (!pop) return;
    if (el.contains(e.target) || anchor.contains(e.target)) return;
    if (e.target.closest?.('.op-menu, .op-modal__anim, .op-scrim')) return;
    closePopover();
  };
  /* El panel se anota ANTES de armarlo. Si el armado fallaba, quedaba en la
     capa sin que nadie lo conociera (no lo cerraban Escape, el click afuera
     ni su botón) y la página, congelada debajo para siempre. Así, un error
     cierra el panel como cualquier otro cierre. */
  pop = { el, anchor, release, onKey, onDown, onClose, ctl };
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => { if (pop?.el === el) document.addEventListener('pointerdown', onDown, true); }, 0);
  try {
    render();
  } catch (err) {
    console.error('[popover]', err);
    // Todavía no se pintó (todo pasó en esta misma tarea): se va sin salida, que se vería en la esquina.
    el.remove();
    closePopover(true);
    return null;
  }

  // Posición: debajo del botón, alineado a su borde derecho (o izquierdo).
  const a = anchor.getBoundingClientRect();
  const m = el.getBoundingClientRect();
  let x = align === 'end' ? a.right - m.width : a.left;
  x = Math.min(Math.max(EDGE, x), window.innerWidth - m.width - EDGE);
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(a.bottom + 6)}px`;
  el.style.transformOrigin = align === 'end' ? 'top right' : 'top left';
  anchor.classList.add('is-open');
  return ctl;
}

/** El popover abierto, para refrescarlo desde afuera. */
export const currentPopover = () => pop?.ctl || null;
