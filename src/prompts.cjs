'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — preguntas a la persona
   Un permiso, un "¿qué pantalla compartís?" o un "¿salir igual?" nace en el
   proceso principal pero se contesta en la ventana. Cada pregunta viaja con un id y queda esperando
   su respuesta; si la ventana se recarga o la pestaña se cierra mientras
   tanto, la respuesta es NO — un pedido colgado nunca termina concediendo.
   ═══════════════════════════════════════════════════════════════════════════ */

const { ipcMain } = require('electron');

function createPrompts(ctx) {
  let seq = 0;
  const pending = new Map();   // id → { resolve, wcId }
  /* La interfaz tarda en poder preguntar: lo que se pide antes espera. Se
     mandaba igual, nadie lo oía y quedaba sin respuesta para siempre. */
  let ready = false;
  const waiting = [];
  const onReady = (e) => {
    if (!ctx.win || ctx.win.isDestroyed() || e.sender !== ctx.win.webContents) return;
    ready = true;
    waiting.splice(0).forEach((f) => f());
  };
  ipcMain.on('prompt:ready', onReady);

  function ask(kind, payload, fallback, wcId = null) {
    return new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, { resolve, wcId, fallback });
      const send = () => { if (pending.has(id)) ctx.send('prompt:ask', { id, kind, ...payload }); };
      if (ready) send(); else waiting.push(send);
    });
  }

  /* Solo contesta la ventana de esta pregunta (cada ventana tiene su fila).
     Si una página pudiera mandar esto, un renderer comprometido se concedería
     la cámara a sí mismo. */
  const onAnswer = (e, id, answer) => {
    if (!ctx.win || ctx.win.isDestroyed() || e.sender !== ctx.win.webContents) return;
    const p = pending.get(Number(id));
    if (!p) return;
    pending.delete(Number(id));
    p.resolve(answer ?? p.fallback);
  };
  ipcMain.on('prompt:answer', onAnswer);

  /** Todo lo que estaba esperando se contesta con su default (negar). */
  function cancelAll(wcId = null) {
    for (const [id, p] of pending) {
      if (wcId != null && p.wcId !== wcId) continue;
      pending.delete(id);
      p.resolve(p.fallback);
      ctx.send('prompt:cancel', id);
    }
  }

  return {
    /** `once`: vale para este pedido y nada más, no se ofrece recordarlo. */
    permission: ({ origin, what, keys, wcId, once = false }) =>
      ask('permission', { origin, what, keys, once }, { allow: false, remember: false }, wcId),
    /** Usuario y contraseña de un servidor (HTTP auth) → { user, password } o null. */
    login: ({ url, retry, wcId }) => ask('login', { origin: new URL(url).origin, retry }, null, wcId),
    pickSource: ({ origin, sources }) => ask('display', { origin, sources }, null),
    /** Una pregunta de Prism (no de un sitio): sí o no. Sin respuesta, no.
        La pidió la persona (Ctrl+Mayús+Q desde una página, la bandeja), así
        que el diálogo toma el teclado: sin eso, Escape y Enter seguían yendo
        a donde estaba el foco y el diálogo no los oía. Al contestar, el
        teclado vuelve a la página si lo tenía.
        `arm`: la pidió otro programa y no la persona; los botones tardan esos
        ms en tomar un clic. `wcId`: para retirarla con cancelAll. */
    async confirm({ title, sub, confirmLabel, cancelLabel, arm = 0, wcId = null }) {
      const page = ctx.tabs?.active?.view?.webContents;
      const hadPage = !!page && !page.isDestroyed() && page.isFocused();
      ctx.focusChrome?.();
      const yes = await ask('confirm', { title, sub, confirmLabel, cancelLabel, arm }, false, wcId);
      if (!yes && hadPage) ctx.tabs?.focusPage();
      return yes;
    },
    cancelAll,
    /** La ventana se cerró: lo que esperaba se niega y deja de escuchar. */
    dispose() { cancelAll(); ipcMain.off('prompt:ready', onReady); ipcMain.off('prompt:answer', onAnswer); },
    /** Cuando la interfaz ya puede preguntar. */
    ready: () => new Promise((resolve) => { if (ready) resolve(); else waiting.push(resolve); }),
    /** La interfaz se carga de nuevo: lo que esperaba se niega, y hasta que avise no se le pregunta. */
    loading() { ready = false; cancelAll(); },
  };
}

module.exports = { createPrompts };
