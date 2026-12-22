'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   PRISM — omnibox
   Qué quiso decir el que tipeó. Es lógica pura (ni Electron ni disco) para
   poder probarla entera desde node: `npm test` la recorre caso por caso.

   La decisión central es URL o búsqueda, y equivocarse duele distinto de cada
   lado: tratar "hola.txt" como dirección lleva a una página de error, y tratar
   "localhost:3000" como búsqueda manda a Google a alguien que quería su dev
   server. Por eso las reglas van de lo inequívoco a lo dudoso, y ante la duda
   gana la búsqueda (que siempre llega a algún lado).
   ═══════════════════════════════════════════════════════════════════════════ */

const { domainToASCII, pathToFileURL } = require('url');

/** Los buscadores. `%s` es la consulta ya codificada. */
const ENGINES = {
  google: {
    label: 'Google',
    search: 'https://www.google.com/search?q=%s',
    suggest: 'https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&q=%s',
  },
  duckduckgo: {
    label: 'DuckDuckGo',
    search: 'https://duckduckgo.com/?q=%s',
    suggest: 'https://duckduckgo.com/ac/?type=list&q=%s',
  },
  bing: {
    label: 'Bing',
    search: 'https://www.bing.com/search?q=%s',
    suggest: 'https://api.bing.com/osjson.aspx?query=%s',
  },
  brave: {
    label: 'Brave',
    search: 'https://search.brave.com/search?q=%s',
    suggest: 'https://search.brave.com/api/suggest?q=%s',
  },
};

const engine = (id) => ENGINES[id] || ENGINES.google;

/* Las páginas propias del navegador. Viven en el DOM de la ventana, no en una
   vista de Chromium: por eso pueden ser vidrio de verdad sobre la niebla. */
const INTERNAL = {
  nueva: 'Nueva pestaña',
  historial: 'Historial',
  favoritos: 'Favoritos',
  descargas: 'Descargas',
  ajustes: 'Ajustes',
  terminal: 'Terminal',
  equipos: 'Tus equipos',
};

/** 'prism://historial' → 'historial'. Cualquier otra cosa → null. */
function internalPage(url) {
  const m = /^prism:\/\/([a-z]+)\/?$/i.exec(String(url || '').trim());
  if (!m) return null;
  const name = m[1].toLowerCase();
  return INTERNAL[name] ? name : null;
}

const internalUrl = (name) => `prism://${name}`;

/* Los esquemas que se abren tal cual. `javascript:` NO está: tipearlo en la
   barra no puede ejecutar código en la página abierta (es un vector clásico
   de ingeniería social: "pegá esto en la barra de direcciones"). */
const SCHEMES = new Set(['http', 'https', 'file', 'about', 'view-source', 'data', 'prism', 'blob']);

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOST_PORT_PATH = /^([^\s/?#:]+)(:\d{1,5})?([/?#].*)?$/;

function isIPv4(host) {
  const m = IPV4.exec(host);
  return !!m && m.slice(1).every((n) => Number(n) <= 255);
}

/* Un dominio "de verdad": etiquetas separadas por punto y un TLD de letras.
   "hola.txt" pasa esta forma — por eso además hay una lista corta de
   extensiones de archivo que casi nunca son TLD en lo que tipea una persona. */
const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;
const FILE_EXT = new Set(['txt', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg', 'gif', 'exe', 'js', 'json', 'md', 'py', 'zip', 'mp3', 'mp4', 'csv', 'html', 'htm', 'css']);

/* ── Comandos ────────────────────────────────────────────────────────────────
   Una palabra que, escrita SOLA en la barra, lleva a una dirección fija:
   "moodle" + Enter → el campus. No se combinan con una búsqueda ("yt gatitos"
   sigue yendo al buscador): son atajos para ir a lugares, nada más.
   La palabra no lleva puntos, dos puntos ni espacios, así que no se puede
   confundir con una dirección: "gh" es un comando, "gh.io" sigue siendo un sitio. */
const COMMAND_WORD = /^[a-z0-9ñ][a-z0-9ñ_-]{0,23}$/;

/** El comando de esa palabra exacta (sin importar mayúsculas), o null. */
function commandFor(text, commands = []) {
  const word = String(text ?? '').trim().toLowerCase();
  if (!COMMAND_WORD.test(word)) return null;
  return (Array.isArray(commands) ? commands : []).find((c) => c?.word === word) || null;
}

/** Los comandos que empiezan con lo tipeado (sin el exacto): para sugerirlos. */
function commandsStarting(text, commands = []) {
  const q = String(text ?? '').trim().toLowerCase();
  if (!q || !/^[a-z0-9ñ_-]+$/.test(q)) return [];
  return (Array.isArray(commands) ? commands : []).filter((c) => c?.word?.startsWith(q) && c.word !== q).slice(0, 4);
}

/**
 * Un comando como lo escribió la persona en Ajustes → { word, url } limpio.
 * La dirección pasa por classify (sin comandos): "sied.umaza.edu.ar" queda
 * https://sied.umaza.edu.ar, y lo que no es una dirección se rechaza con un
 * mensaje que se puede mostrar tal cual.
 */
function cleanCommand(input = {}) {
  const word = String(input.word ?? '').trim().toLowerCase();
  if (!word) throw new Error('Falta la palabra.');
  if (!COMMAND_WORD.test(word)) throw new Error('La palabra va sin espacios ni puntos: letras, números, - o _ (hasta 24).');
  const raw = String(input.url ?? '').trim();
  if (!raw) throw new Error('Falta la dirección.');
  const r = classify(raw);
  if (r?.type !== 'url' || !/^(https?|file|prism):/i.test(r.url)) throw new Error('Esa dirección no es válida.');
  return { word, url: r.url };
}

/**
 * Clasifica lo tipeado.
 * → { type: 'url', url, command? } | { type: 'search', url, query } | null (vacío)
 * `commands` son los de Ajustes: una palabra suya, sola, gana sobre todo lo demás.
 */
function classify(input, engineId = 'google', commands = []) {
  const text = String(input ?? '').trim();
  if (!text) return null;

  const cmd = commandFor(text, commands);
  if (cmd) return { type: 'url', url: cmd.url, command: cmd.word };

  const search = () => ({
    type: 'search',
    query: text,
    url: engine(engineId).search.replace('%s', encodeURIComponent(text)),
  });

  /* Una dirección con esquema y espacios en la ruta (el PDF de la cátedra en
     el campus, un archivo de la compu) sigue siendo una dirección: los
     espacios se codifican, como en Chrome. Pasa al apretar Enter en la barra
     o al pegar un link así; antes se buscaba en Google, con la dirección
     entera adentro. El host no puede tener espacios: "https://github.com
     cosas" sigue siendo una búsqueda. */
  if (/\s/.test(text) && /^(https?:\/\/[^\s/?#]+|file:\/\/[^\s/?#]*)[/?#]/i.test(text)) {
    try { return { type: 'url', url: new URL(text).href }; } catch { /* no era una dirección */ }
  }

  const winPath = /^[a-z]:[\\/]/i.test(text);
  /* Lo mismo sin el https:// adelante: "sied.umaza.edu.ar/Guía TP 3.pdf". Vale
     si lo de antes de la barra ya es una dirección por sí solo. */
  const head = !winPath && /\s/.test(text) && /^[^\s/?#]+(?=\/)/.exec(text)?.[0];
  if (head) {
    const base = classify(head, engineId);
    if (base.type === 'url' && /^https?:/i.test(base.url)) {
      try { return { type: 'url', url: new URL(base.url + text.slice(head.length)).href }; } catch { /* era una búsqueda */ }
    }
  }

  // Con espacios nunca es una dirección (salvo una ruta de Windows, abajo).
  if (/\s/.test(text) && !winPath) return search();

  /* Ruta de Windows: C:\algo → file:///C:/algo. Con pathToFileURL y no a
     mano: "Apuntes #3.pdf" armado a mano se cortaba en el # (el ancla). */
  if (winPath) return { type: 'url', url: pathToFileURL(text, { windows: true }).href };

  // Esquema explícito. `localhost:3000` también tiene forma de esquema — por
  // eso se exige que el esquema sea uno conocido.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text);
  if (scheme && SCHEMES.has(scheme[1].toLowerCase())) {
    const s = scheme[1].toLowerCase();
    if (s === 'prism') return internalPage(text) ? { type: 'url', url: internalUrl(internalPage(text)) } : search();
    if ((s === 'http' || s === 'https') && !/^https?:\/\/[^/]/i.test(text)) return search();
    return { type: 'url', url: text };
  }

  // IPv6 va entre corchetes: "[::1]:3000".
  if (/^\[[0-9a-f:.]+\](:\d{1,5})?([/?#].*)?$/i.test(text)) {
    try { return { type: 'url', url: new URL(`http://${text}`).href }; } catch { return search(); }
  }

  const m = HOST_PORT_PATH.exec(text);
  if (!m) return search();
  const [, host, port = '', rest = ''] = m;
  const lower = host.toLowerCase();

  // Lo local va por http: un dev server casi nunca tiene certificado.
  if (lower === 'localhost' || lower.endsWith('.localhost') || isIPv4(lower)) {
    return { type: 'url', url: `http://${lower}${port}${rest}` };
  }

  /* Un equipo de la red por su nombre: "uck1:8080" o "router/". Con la barra
     al final, como en Chrome; "km/h" y "y/o" siguen siendo búsquedas. Y el
     puerto desde 80: "mateo:10" no es una máquina. */
  if (/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(lower) && (Number(port.slice(1)) >= 80 ? Number(port.slice(1)) <= 65535 : !port && rest === '/')) {
    return { type: 'url', url: `http://${lower}${port}${rest}` };
  }

  // Con eñe o acentos (ñandú.com.ar) se mira su forma en ASCII, la del DNS.
  const tld = lower.split('.').pop();
  if (DOMAIN.test(lower) || (/^[a-z]{2,63}$/.test(tld) && DOMAIN.test(domainToASCII(lower)))) {
    // "notas.txt" solo, sin ruta ni puerto, es más probable un nombre de
    // archivo que un sitio. Con ruta ("algo.md/x") ya no hay duda.
    if (FILE_EXT.has(tld) && !port && !rest) return search();
    return { type: 'url', url: `https://${lower}${port}${rest}` };
  }

  return search();
}

/* ── Mostrar una URL ─────────────────────────────────────────────────────────
   La barra muestra la dirección partida: el host se lee, el resto se atenúa.
   Es lo que permite ver de un vistazo en qué sitio estás de verdad —
   "paypal.com.estafa.ru" se delata solo cuando el host resalta entero. */
function splitForDisplay(url) {
  const page = internalPage(url);
  if (page) return { scheme: 'prism://', host: page, rest: '', secure: 'internal' };
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      const rest = (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
      return {
        scheme: u.protocol === 'http:' ? 'http://' : '',
        host: u.host,
        rest: safeDecode(rest),
        secure: u.protocol === 'https:' ? 'https' : 'http',
      };
    }
    if (u.protocol === 'file:') return { scheme: '', host: '', rest: safeDecode(u.pathname.replace(/^\//, '')), secure: 'file' };
  } catch { /* no es una URL parseable: se muestra tal cual */ }
  return { scheme: '', host: '', rest: String(url || ''), secure: 'other' };
}

function safeDecode(s) {
  try { return decodeURI(s); } catch { return s; }
}

/** El host "de persona": sin www. Es lo que se compara al autocompletar. */
function bareHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** El origen para recordar permisos: esquema + host + puerto. */
function originOf(url) {
  try {
    const u = new URL(url);
    return u.origin === 'null' ? null : u.origin;
  } catch {
    return null;
  }
}

/* ── Sugerencias remotas ─────────────────────────────────────────────────────
   Los cuatro buscadores devuelven el formato OpenSearch: [consulta, [a, b…]].
   Se valida la forma porque la respuesta viene de la red: cualquier cosa que
   no sea una lista de strings se descarta entera. */
function parseRemoteSuggest(json) {
  if (!Array.isArray(json) || !Array.isArray(json[1])) return [];
  return json[1].filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()).slice(0, 6);
}

module.exports = {
  ENGINES, engine, INTERNAL, internalPage, internalUrl,
  classify, commandFor, commandsStarting, cleanCommand, splitForDisplay, bareHost, originOf, parseRemoteSuggest,
};
