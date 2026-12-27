'use strict';

/* Las listas desplegables de una página que se muestra adentro de otra app
   (src/embed.cjs). Sin ventana, Chromium pinta la lista de un <select> como una
   imagen suelta que no dice dónde va: acá se frena antes de que se abra, se
   cuentan las opciones, y la app la dibuja. Corre también en los iframes, en
   el mundo aislado: la página no la ve. */

const { ipcRenderer } = require('electron');

let seq = 0;
let open = null;   // { n, el }

const MAX_OPTIONS = 500;
const isList = (el) => el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.disabled;

function show(el, at) {
  const r = el.getBoundingClientRect();
  const ops = [...el.options].slice(0, MAX_OPTIONS).map((o, k) => ({
    k, t: (o.label || o.text).slice(0, 200), g: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label.slice(0, 100) : '',
    no: o.disabled || !!o.parentElement?.disabled, si: o.selected, h: o.hidden,
  })).filter((o) => !o.h);
  open = { n: ++seq, el };
  ipcRenderer.send('embed:select', open.n, { mouse: !!at, x: r.left - (at?.x || 0), y: r.top - (at?.y || 0), w: r.width, h: r.height, ops });
}

/* Solo lo que hizo la persona: una publicidad fabricaba clics sobre un <select>
   suyo y tapaba la página con sus renglones. */
addEventListener('mousedown', (e) => {
  if (!e.isTrusted) return;
  const el = e.composedPath().find((x) => x instanceof HTMLSelectElement);
  if (e.button !== 0 || !el || !isList(el)) return;
  e.preventDefault();
  el.focus();
  show(el, { x: e.clientX, y: e.clientY });
}, true);

addEventListener('keydown', (e) => {
  if (!e.isTrusted) return;
  const el = e.composedPath()[0];
  if (!isList(el) || !(e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) return;
  e.preventDefault();
  show(el, null);
}, true);

ipcRenderer.on('embed:chosen', (_e, n, k) => {
  if (!open || open.n !== n) return;
  const { el } = open;
  open = null;
  if (!(k >= 0) || k >= el.options.length || el.options[k].disabled || el.selectedIndex === k) return;
  el.selectedIndex = k;
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
});
