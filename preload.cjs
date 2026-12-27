'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — preload de la ventana
   La única puerta entre la interfaz y el sistema. Lo que no esté acá, la
   interfaz no lo puede hacer. Las PÁGINAS no tienen este preload: viven en
   otra sesión, sandboxeadas, y no ven `window.prism`.

   Regla heredada de Opal: exponé funciones, nunca objetos de Electron.
   ═══════════════════════════════════════════════════════════════════════════ */

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** Desenvuelve {ok,data|error} y convierte el error en una excepción real. */
const call = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res?.ok) throw new Error(res?.error || `Falló ${channel}`);
  return res.data;
};
const send = (channel, ...args) => ipcRenderer.send(channel, ...args);

/** Suscripción que devuelve su propia baja. */
const listen = (channel) => (cb) => {
  const handler = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

contextBridge.exposeInMainWorld('prism', {
  info: () => call('app:info'),
  relaunch: () => call('app:relaunch'),
  openData: () => call('app:open-data'),
  /** Salir de verdad. Cerrar la ventana solo la manda a la bandeja. */
  quit: () => send('app:quit'),

  update: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: listen('update:state'),
  },

  win: {
    minimize: () => send('win:minimize'),
    toggleMaximize: () => send('win:toggle-maximize'),
    close: () => send('win:close'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    setBackground: (hex) => send('win:set-bg', hex),
    /** Abre la ventana de incógnito (o la trae, si ya está abierta). */
    incognito: () => send('win:incognito'),
    onMaximized: listen('win:maximized'),
  },

  tabs: {
    state: () => call('tabs:state'),
    onState: listen('tabs:state'),
    create: (url = '', opts = {}) => send('tabs:new', url, opts),
    close: (id) => send('tabs:close', id),
    activate: (id) => send('tabs:activate', id),
    move: (id, to, side) => send('tabs:move', id, to, side),
    duplicate: (id) => send('tabs:duplicate', id),
    mute: (id) => send('tabs:mute', id),
    pin: (id, pinned) => send('tabs:pin', id, !!pinned),
    /** Vista dividida: `other` null arma el par con una pestaña nueva. */
    split: (id, other = null) => send('tabs:split', id, other),
    unsplit: (id) => send('tabs:unsplit', id),
    swapSplit: (id) => send('tabs:swap-split', id),
    splitRatio: (id, ratio) => send('tabs:split-ratio', id, ratio),
    reopen: () => send('tabs:reopen'),
    closeOthers: (id) => send('tabs:close-others', id),
    closeRight: (id) => send('tabs:close-right', id),
    navigate: (id, input) => call('tabs:navigate', id, input),
  },

  files: {
    /** Archivos soltados sobre la ventana (los File de un drop): se abren en
        pestañas. La ruta sale acá; la interfaz no la ve. `into`: la pestaña
        de la página propia donde cayeron, si cayeron sobre una. */
    open: (files, into = null) => send('files:open', Array.from(files || [])
      .map((f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } })
      .filter(Boolean), into),
  },

  nav: {
    back: () => send('nav:back'),
    forward: () => send('nav:forward'),
    reload: (hard = false) => send('nav:reload', hard),
    stop: () => send('nav:stop'),
  },

  page: {
    setInsets: (i) => send('page:insets', i),
    snapshot: () => call('page:snapshot'),
    hold: (on) => call('page:hold', on),
    focus: () => send('page:focus'),
    zoom: (dir) => send('page:zoom', dir),
    devtools: () => send('page:devtools'),
    print: () => send('page:print'),
    printers: () => call('print:printers'),
    printPreview: (id, opts) => call('print:preview', id, opts),
    printRun: (id, opts) => call('print:run', id, opts),
    printSave: (id, opts) => call('print:save', id, opts),
    printSystem: (id, opts) => send('print:system', id, opts),
    /** Captura: 'visible' o 'full' (la página entera). Se guarda y se copia. */
    capture: (kind = 'visible') => send('page:capture', kind),
    /** La ventanita: saca el video de la pestaña activa, o lo trae de vuelta. */
    pip: () => send('page:pip'),
    /** Trae de vuelta el video de la pestaña `id` que está en la ventanita. */
    pipBack: (id) => send('pip:back', id),
    find: (text, opts) => send('page:find', text, opts),
    findStop: () => send('page:find-stop'),
    context: (action, payload) => send('page:context', action, payload),
    exitFullscreen: () => send('page:exit-fullscreen'),
    onHover: listen('page:hover'),
    onFind: listen('page:find'),
    onContext: listen('page:context'),
    onFullscreen: listen('page:fullscreen'),
    /** La foto de la página que se va a la ventanita (o vuelve): freeze.js. */
    onPhoto: listen('page:photo'),
    photoReady: (nonce) => send('page:photo-ready', nonce),
  },

  omni: {
    suggest: (q) => call('omni:suggest', q),
    remote: (q) => call('omni:remote', q),
  },

  clip: {
    read: () => call('clip:read'),
  },

  history: {
    list: (opts) => call('history:list', opts),
    remove: (ids) => call('history:remove', ids),
    clear: (since) => call('history:clear', since),
    days: () => call('history:days'),
    top: (n) => call('history:top', n),
  },

  bookmarks: {
    list: () => call('bookmarks:list'),
    toggle: (info) => call('bookmarks:toggle', info),
    add: (info) => call('bookmarks:add', info),
    update: (id, patch) => call('bookmarks:update', id, patch),
    remove: (id) => call('bookmarks:remove', id),
    move: (id, to) => call('bookmarks:move', id, to),
    /** De dónde se puede importar: [{ id, browser, profile, count }]. */
    sources: () => call('bookmarks:sources'),
    import: (sourceId) => call('bookmarks:import', sourceId),
    importFile: () => call('bookmarks:import-file'),
    /** Los guarda todos en un HTML que elige la persona: { count, file } o null. */
    exportFile: () => call('bookmarks:export-file'),
  },
  onLibraryChanged: listen('library:changed'),
  /** Este ícono no carga: se usa otro de los que declara la página. Sin red
      fallan todos y no quiere decir nada. */
  iconFailed: (url) => { if (navigator.onLine) send('icon:failed', url); },

  /** Tus equipos: otros Prism emparejados (src/link.cjs). */
  link: {
    state: () => call('link:state'),
    enable: (on) => call('link:enable', !!on),
    rename: (name) => call('link:name', name),
    /** Muestra un PIN acá para que el otro equipo lo mande: { pin, until }. */
    openPairing: () => call('link:pair-open'),
    closePairing: () => call('link:pair-close'),
    /** Busca Prisms en la red: [{ id, name, address, port, paired }]. */
    discover: () => call('link:discover'),
    pair: (address, pin, port) => call('link:pair', address, pin, port),
    forget: (id) => call('link:forget', id),
    /** Manda una página a otro equipo: { queued } (true si no está y queda en fila). */
    send: (id, info) => call('link:send', id, info),
    open: (id) => call('link:open', id),
    dismiss: (id) => call('link:dismiss', id),
    clear: () => call('link:clear'),
    onState: listen('link:state'),
    onArrived: listen('link:arrived'),
  },

  downloads: {
    list: () => call('downloads:list'),
    onState: listen('downloads:state'),
    onStarted: listen('downloads:started'),
    open: (id) => call('downloads:open', id),
    show: (id) => call('downloads:show', id),
    cancel: (id) => call('downloads:cancel', id),
    pause: (id) => call('downloads:pause', id),
    resume: (id) => call('downloads:resume', id),
    retry: (id) => call('downloads:retry', id),
    remove: (id) => call('downloads:remove', id),
    clear: () => call('downloads:clear'),
    folder: () => call('downloads:folder'),
    dir: () => call('downloads:dir'),
  },

  settings: {
    get: () => call('settings:get'),
    save: (patch) => call('settings:save', patch),
    /** Saca un valor de una lista de ajustes (se calcula del lado del sistema, en fila). */
    remove: (key, value) => call('settings:remove', key, value),
    onChange: listen('settings:changed'),
  },

  /** Los comandos de la barra. `prev` es la palabra que se edita (null = uno nuevo). */
  commands: {
    save: (prev, cmd) => call('commands:save', prev, cmd),
    remove: (word) => call('commands:remove', word),
  },

  adblock: {
    toggleSite: (url) => call('adblock:toggle-site', url),
    stats: () => call('adblock:stats'),
  },

  permissions: {
    revoke: (origin, key) => call('permissions:revoke', origin, key),
  },

  certs: {
    allow: (tabId) => call('certs:allow', tabId),
    forget: (host) => call('certs:forget', host),
  },

  /** Ser el navegador de Windows: quién abre los links hoy, y la pantalla donde se elige. */
  defaultBrowser: {
    state: () => call('default:state'),
    make: () => call('default:make'),
  },

  /** Arrancar con Windows, escondido en la bandeja. */
  /** Apps de esta compu que muestran páginas de Prism (src/embed.cjs). */
  apps: {
    list: () => call('embed:list'),
    forget: (id) => call('embed:forget', id),
  },
  autostart: {
    state: () => call('autostart:state'),
    set: (on) => call('autostart:set', on),
  },

  data: {
    clear: (what) => call('data:clear', what),
    chooseFolder: (current) => call('dialog:folder', current),
  },

  /** Contraseñas: la ventana nunca recibe una contraseña salvo que la pida revelar. */
  pass: {
    list: () => call('pass:list'),
    reveal: (id, field) => call('pass:reveal', id, field),
    code: (id) => call('pass:code', id),
    qr: (source) => call('pass:qr', source),
    save: (item) => call('pass:save', item),
    remove: (id) => call('pass:remove', id),
    undoRemove: () => call('pass:undo-remove'),
    copy: (id, field) => call('pass:copy', id, field),
    import: () => call('pass:import'),
    forgetImport: () => call('pass:forget-import'),
    showAside: () => call('pass:show-aside'),
    restore: (passphrase) => call('pass:restore', passphrase),
    backup: {
      state: () => call('pass:backup-state'),
      folder: (current) => call('pass:backup-folder', current),
      setup: (dir, passphrase) => call('pass:backup-setup', dir, passphrase),
      move: (dir) => call('pass:backup-move', dir),
      now: () => call('pass:backup-now'),
      off: () => call('pass:backup-off'),
      open: () => call('pass:backup-open'),
      onChange: listen('pass:backup'),
    },
    answer: (id, action, patch) => call('pass:answer', id, action, patch),
    onOffer: listen('pass:offer'),
    onChanged: listen('pass:changed'),
  },

  /** La terminal: una PowerShell por mitad («a», y «b» si está dividida),
      que viven en el proceso principal. */
  term: {
    /** Abre la shell de la mitad o se engancha a la que corre: { pane, session, started, backlog }. */
    open: (pane, cols, rows, fresh = false) => call('term:open', { pane, cols, rows, fresh }),
    /** Cierra la shell de la mitad y abre otra. */
    restart: (pane, cols, rows) => call('term:restart', { pane, cols, rows }),
    /** Cierra la shell de la mitad, sin abrir otra (la división que se deshace). */
    close: (pane) => call('term:close', pane),
    /** Las mitades con su shell viva. */
    panes: () => call('term:panes'),
    write: (pane, data) => send('term:write', data, pane),
    /** Archivos soltados sobre una mitad: sus rutas caen en el prompt, entre
        comillas de PowerShell si hacen falta, y con un espacio al final para
        seguir tipeando. Como en files.open, la ruta no pasa por la interfaz. */
    drop: (pane, files) => {
      const text = Array.from(files || [])
        .map((f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } })
        .filter(Boolean)
        .map((p) => (/^[\w\-.:\\]+$/.test(p) ? p : `'${p.replace(/'/g, "''")}'`))
        .join(' ');
      if (text) send('term:write', `${text} `, pane);
      return !!text;
    },
    resize: (pane, cols, rows) => send('term:resize', cols, rows, pane),
    focused: (on) => send('term:focus', !!on),
    stats: () => call('term:stats'),
    branch: (dir) => call('term:branch', dir),
    onData: listen('term:data'),
    onExit: listen('term:exit'),
  },

  prompts: {
    onAsk: listen('prompt:ask'),
    onCancel: listen('prompt:cancel'),
    answer: (id, answer) => send('prompt:answer', id, answer),
    ready: () => send('prompt:ready'),
  },

  /** Comandos que resuelve la interfaz (enfocar la omnibox, abrir el buscador…). */
  onCommand: listen('cmd'),
  onStatus: listen('status:msg'),
});
