'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — preload de las páginas: entrar con Google (y con los demás)
   Tres cosas que en Chrome hace la capa que Electron no trae.

   1. LAS LLAVES DE ACCESO QUE NADIE PIDIÓ
   Un sitio puede pedir una llave de acceso de dos maneras. A la vista, porque
   la persona tocó «entrar con una llave». O callado: "si hay una, sugerila en
   el campo del usuario; si no, no molestes" (`mediation: 'conditional'`). El
   login de Google hace lo segundo apenas carga, sin que nadie toque nada.

   En Chrome el pedido callado lo atiende la capa de Chrome, que Electron no
   trae: acá Chromium dice que sabe hacerlo y lo pasa a Windows como si fuera
   el otro. Por eso cada «Continuar con Google» abría la ventana de Seguridad
   de Windows pidiendo la llave.

   Acá los callados se contestan como Chrome cuando no tiene ninguna llave
   para sugerir, que es lo que la página ya sabe manejar:
   · Sugerir en el campo (conditional): queda esperando hasta que la página lo
     corta con su AbortSignal. No se muestra nada.
   · Solo si ya hay una a mano (uiMode: 'immediate'): NotAllowedError.
   · Crear una de paso, después de entrar con contraseña (create con
     conditional): NotAllowedError.
   Los que la persona pide a la vista siguen yendo a Windows, igual que las
   llaves físicas: no se tocan. Tampoco lo que la página lee de las
   capacidades del navegador, que es lo mismo que lee en Chrome.

   2. EL SELECTOR DE CUENTAS DEL NAVEGADOR (FedCM)
   El botón de Google le pregunta al navegador si tiene uno
   (`IdentityCredential`). Chromium dice que sí, le pide las cuentas a Google,
   y como Electron no tiene con qué mostrarlas lo descarta siempre: el botón
   fallaba en silencio. Sin verlo, el sitio usa la ventana de toda la vida.

   3. EL CLICK EN UN IFRAME
   El botón oficial de Google vive en un iframe de Google, y a Prism no le
   llegan los clicks de los iframes de otro sitio: el bloqueador de ventanas
   emergentes (tabs.cjs) creía que se abría sola y la frenaba. Acá el iframe
   avisa que la persona lo tocó. `isTrusted` lo pone Chromium: la página no
   puede inventar uno, y este canal no lo ve.
   ═══════════════════════════════════════════════════════════════════════════ */

const { contextBridge, ipcRenderer } = require('electron');

if (window.top !== window) {
  const touched = (e) => { if (e.isTrusted && e.key !== 'Escape') ipcRenderer.send('page:gesture'); };
  for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, touched, { capture: true, passive: true });
}

contextBridge.executeInMainWorld({
  func: () => {
    // En el login de Google mismo no se saca: ahí no hace falta, y mira qué navegador es.
    if (location.hostname !== 'accounts.google.com') delete window.IdentityCredential;

    // En una página sin cifrar no existe.
    if (!window.CredentialsContainer || !window.PublicKeyCredential) return;
    const proto = CredentialsContainer.prototype;
    const no = () => Promise.reject(new DOMException('The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.', 'NotAllowedError'));

    /** Espera sin mostrar nada, hasta que la página se arrepiente. */
    const wait = (signal) => new Promise((_ok, fail) => {
      if (!signal) return;
      if (signal.aborted) fail(signal.reason);
      else signal.addEventListener('abort', () => fail(signal.reason), { once: true });
    });

    const quiet = {
      get: (o) => (o.mediation === 'conditional' ? wait(o.signal) : o.uiMode === 'immediate' ? no() : null),
      create: (o) => (o.mediation === 'conditional' ? no() : null),
    };
    for (const name of ['get', 'create']) {
      // Un Proxy: para la página sigue siendo la función nativa (nombre, largo, toString).
      proto[name] = new Proxy(proto[name], {
        apply(native, self, args) {
          const o = args[0];
          return (o?.publicKey && quiet[name](o)) || Reflect.apply(native, self, args);
        },
      });
    }
  },
});
