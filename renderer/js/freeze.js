/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — el congelado
   La vista de una página es nativa y tapa todo lo que el DOM dibuje en su
   rectángulo, sin importar el z-index. Un menú que cae sobre la página
   quedaría DEBAJO de ella.

   La salida: antes de abrir un overlay se le saca una foto a la página, se la
   pinta en el DOM exactamente donde estaba, y recién entonces se esconde la
   vista. Para el ojo no cambia nada — y el overlay flota sobre una imagen
   que SÍ está en el DOM, así que su vidrio la esmerila de verdad.

   Es un contador: dos overlays a la vez (un select adentro de un modal)
   congelan una sola vez y descongelan cuando se va el último. Todo pasa por
   una cadena de promesas para que un "descongelar" no se adelante a un
   "congelar" que todavía está sacando la foto.
   ═══════════════════════════════════════════════════════════════════════════ */

import { api } from './state.js';
import { raf2 } from './motion.js';

let count = 0;
let frozen = false;
let chain = Promise.resolve();

// Una foto por hoja: con vista dividida se congelan las dos mitades.
const imgs = () => [document.getElementById('freeze'), document.getElementById('freeze-2')].filter(Boolean);

/**
 * Congela la página y devuelve la función que la libera.
 *   const release = await hold();
 *   … overlay …
 *   release();
 */
export function hold() {
  count += 1;
  const ready = (chain = chain.then(async () => {
    if (!count || frozen) return;
    const shots = await api.page.snapshot().catch(() => []);
    const put = (shots || []).map(({ slot, url }) => ({ el: imgs()[slot], url })).filter((x) => x.el && x.url);
    if (put.length) {
      await Promise.all(put.map(async ({ el, url }) => {
        /* Clavada al tamaño de su hoja de ahora. Si la hoja cambia mientras
           tanto (dividir desde el menú de una pestaña la deja en la mitad),
           la foto se recorta en vez de estirarse: aplastada a la mitad, la
           página se veía deformada ~165 ms antes de volver acomodada. */
        el.style.width = `${el.parentElement.clientWidth}px`;
        el.style.height = `${el.parentElement.clientHeight}px`;
        el.src = url;
        try { await el.decode(); } catch { /* una foto rota no frena el overlay */ }
      }));
      put.forEach(({ el }) => el.classList.add('is-on'));
      /* La vista se corre recién cuando la foto YA está en pantalla. Sin esta
         espera, el proceso principal la retiraba antes de que el cromo pintara
         la foto, y quedaba un frame con la hoja vacía: el pestañeo al abrir
         un menú. Dos frames, con un tope por si la ventana no está pintando. */
      await Promise.race([new Promise((r) => raf2(r)), new Promise((r) => setTimeout(r, 80))]);
    }
    await api.page.hold(true).catch(() => {});
    frozen = true;
  }));

  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    count = Math.max(0, count - 1);
    if (!count) thaw();
    // Quien necesite saber cuándo volvió la página (bmbar.js) espera esto.
    return chain;
  };
  return ready.then(() => release);
}

/** Se cambió de pestaña con un modal abierto: la foto pasa a ser la de la nueva. */
export function refresh() {
  chain = chain.then(async () => {
    if (!count || !frozen) return;
    const shots = await api.page.snapshot().catch(() => []);
    await Promise.all(imgs().map(async (el, slot) => {
      const url = (shots || []).find((s) => s.slot === slot)?.url;
      if (!url) { el.classList.remove('is-on'); return; }       // una página propia está en el DOM, no hace falta
      el.style.width = `${el.parentElement.clientWidth}px`;
      el.style.height = `${el.parentElement.clientHeight}px`;
      el.src = url;
      try { await el.decode(); } catch { /* una foto rota no frena nada */ }
      el.classList.add('is-on');
    }));
  });
}

function thaw() {
  chain = chain.then(async () => {
    if (count || !frozen) return;
    await api.page.hold(false).catch(() => {});
    frozen = false;
    // La vista vuelve ENCIMA de la foto; recién un par de frames después se
    // saca la foto, así no queda un instante de hueco entre las dos.
    await new Promise((r) => raf2(r));
    await new Promise((r) => setTimeout(r, 30));
    if (!count) {
      for (const el of imgs()) {
        el.classList.remove('is-on');
        el.removeAttribute('src');
        el.style.removeProperty('width');
        el.style.removeProperty('height');
      }
    }
  });
}

/** Libera después de que la salida del overlay haya terminado de verse. */
export function releaseAfter(release, ms = 140) {
  setTimeout(release, ms);
}

export const isFrozen = () => frozen;

/** Al arrancar (o si la interfaz se recargó a mitad de un overlay). */
export function reset() {
  count = 0;
  frozen = false;
  api.page.hold(false).catch(() => {});
  imgs().forEach((el) => {
    el.classList.remove('is-on');
    el.style.removeProperty('width');
    el.style.removeProperty('height');
  });
}

/* ── La foto de la ventanita ───────────────────────────────────────────────
   Cuando el video se va a la ventanita (src/pip.cjs), la vista se muda y en
   su lugar queda una foto de la página que se desvanece sobre el aviso de
   abajo. Al volver, al revés: la foto aparece sobre el aviso, la vista vuelve
   encima, y la foto se saca. Es otra foto, no la del congelado: con un menú
   abierto a la vez, no se pisan. */
const photos = () => [...document.querySelectorAll('.pr-photo')];

api.page.onPhoto(async ({ nonce, slot, url, fade }) => {
  const els = slot === 'all' ? photos() : [photos()[slot]].filter(Boolean);
  if (!url) {
    for (const el of els) {
      el.classList.toggle('is-instant', !fade);
      el.classList.remove('is-on');
      setTimeout(() => { if (!el.classList.contains('is-on')) el.removeAttribute('src'); }, 400);
    }
    return;
  }
  const el = els[0];
  if (el) {
    el.src = url;
    try { await el.decode(); } catch { /* una foto rota no frena nada */ }
    el.classList.toggle('is-instant', !fade);
    void el.offsetWidth;
    el.classList.add('is-on');
    // Sin fundido, alcanza con que esté pintada; con fundido, que haya terminado de aparecer.
    await (fade
      ? new Promise((r) => setTimeout(r, 300))
      : Promise.race([new Promise((r) => raf2(r)), new Promise((r) => setTimeout(r, 80))]));
  }
  api.page.photoReady(nonce);
});

/** Para depurar desde la consola (o por CDP): cuántos overlays lo sostienen. */
export const debug = () => ({ count, frozen, img: imgs().some((el) => el.classList.contains('is-on')) });
