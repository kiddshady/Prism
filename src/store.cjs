'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   OPAL — almacenamiento
   JSON atómico sobre el disco. Nada de base de datos: los datos son archivos
   legibles que se pueden abrir con un editor, versionar en git y arreglar a
   mano cuando algo sale mal.

   Viven en el directorio del proyecto (`data/`), no en AppData: así se ven, no
   dependen de dónde quedó instalada la app, y no te los virtualiza nadie.
   `OPAL_DATA` lo puede mover.

   ── Por qué este archivo es más largo de lo que parece que debería ──────────
   Escribir JSON "bien" tiene tres trampas que solo aparecen con uso real, y
   las tres cuestan datos perdidos. Este módulo existe para que no te pasen:

     1. Escritura no atómica → un corte a mitad deja el archivo truncado.
        Se escribe un `.tmp`, se fuerza el flush a disco, y recién ahí se
        renombra encima. El rename es atómico a nivel de sistema de archivos.

     2. `.tmp` de nombre fijo → dos guardados solapados usan el MISMO temporal;
        el primero en renombrar se lo lleva y el segundo muere con ENOENT.
        Esa escritura se pierde en silencio. Se resuelve con nombre único
        + una cola por archivo.

     3. Windows: el rename falla con EPERM/EBUSY si el destino está tomado en
        ese instante (antivirus, otro proceso leyendo, otra instancia). Son
        bloqueos de milisegundos: se reintenta con backoff. La lectura
        también: un archivo tomado al arrancar no es un archivo vacío.

     4. Apagar Windows no espera a nadie: después de avisar que la sesión
        termina, puede matar el proceso en cualquier momento, y una escritura
        asíncrona a mitad no llega. Para ese instante está writeJSONSync, que
        vuelve con el archivo ya en el disco.
   ═══════════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

/* Empaquetada, la app vive adentro de un .asar: SOLO LECTURA. Escribir "al
   lado del código" ahí no tira error visible — falla en silencio y la app
   parece amnésica. Por eso el default depende de cómo corre:
     · dev (npm run dev)  → data/ del proyecto: visible, versionable, tuya.
     · empaquetada        → userData de la app, que sí es escribible.
   El try/catch existe porque este módulo también corre en node pelado (los
   tests): ahí require('electron') no da el módulo real y no hay app. */
function defaultRoot() {
  try {
    const { app } = require('electron');
    if (app && app.isPackaged) return path.join(app.getPath('userData'), 'data');
  } catch { /* node pelado: no hay electron */ }
  return path.join(__dirname, '..', 'data');
}

const ROOT = process.env.PRISM_DATA || defaultRoot();
const SETTINGS_FILE = path.join(ROOT, 'settings.json');

/* ── Ajustes de tu app ───────────────────────────────────────────────────────
   Editá esto: es el único lugar donde se declara qué guarda tu app. Lo que
   agregues acá aparece solo en instalaciones viejas gracias a withDefaults. */
const SCHEMA = 1;

const DEFAULT_SETTINGS = {
  schema: SCHEMA,
  /** google · duckduckgo · bing · brave (ver omni.cjs → ENGINES) */
  searchEngine: 'google',
  /** Al abrir: 'restore' vuelve a las pestañas de la última vez; 'newtab' arranca limpio. */
  startup: 'restore',
  /** Pedirle sugerencias al buscador mientras se tipea (manda lo tipeado a la red). */
  remoteSuggest: true,
  /** Sugerir sitios del historial al tipear. Apagado, solo los favoritos. */
  historySuggest: true,
  /** La barra de favoritos debajo de la de direcciones (Ctrl+Mayús+B). */
  bookmarksBar: true,
  /** Mostrar "Los que más visitás" en la pestaña nueva. Apagado, solo los favoritos. */
  ntpTopSites: true,
  /** Bloqueador de anuncios y rastreadores. */
  adblock: true,
  /** Hosts donde el bloqueador está apagado. */
  adblockAllow: [],
  /** Oscurecer a la fuerza las páginas que no tienen modo oscuro. Pide reiniciar. */
  forceDark: false,
  /** Minutos sin mirarla para que una pestaña se duerma. 0 = nunca. */
  sleepTabs: 30,
  /** null = la carpeta de Descargas del sistema. */
  downloadDir: null,
  /** Preguntar dónde guardar cada descarga. */
  askDownload: false,
  /** Adónde imprimir la próxima vez: el nombre de una impresora, 'pdf', o
      null para la predeterminada de Windows. */
  printDest: null,
  /** Ofrecer guardar y completar contraseñas en las páginas. */
  passwords: true,
  /** Sitios donde nunca se ofrece guardar (dominio registrable). */
  passNever: [],
  /** Decisiones de permisos: origen → { permiso: 'allow' | 'deny' }. */
  permissions: {},
  /** Certificados inválidos en los que se confió, solo de la red local
      (ver certs.cjs): [{ host, fp: huella SHA-256, at }]. */
  certAllow: [],
  /** El tamaño de la letra de la terminal (Ctrl++ y Ctrl+- con ella enfocada). */
  termFontSize: 13,
  /** Comandos de la barra: una palabra sola + Enter lleva a su dirección
      (ver omni.cjs → commandFor). Se editan en Ajustes → Búsqueda. */
  commands: [
    { word: 'moodle', url: 'https://sied.umaza.edu.ar/' },
    { word: 'mail', url: 'https://mail.google.com/' },
    { word: 'yt', url: 'https://www.youtube.com/' },
    { word: 'gh', url: 'https://github.com/' },
  ],
};

/** Migraciones: cada función lleva el archivo de la versión N a la N+1.
    Se ejecutan en cadena, así que un archivo de v0 llega a la actual solo. */
const MIGRATIONS = {
  // 0: (data) => ({ ...data, campoNuevo: valorDerivado(data), schema: 1 }),
};

/* ── Primitivas ──────────────────────────────────────────────────────────── */

async function ensureDirs(...extra) {
  await fsp.mkdir(ROOT, { recursive: true });
  for (const d of extra) await fsp.mkdir(path.join(ROOT, d), { recursive: true });
}

/** Los archivos que se apartaron por ilegibles en esta corrida: { file, dead }. */
const asides = [];

async function readJSON(file, fallback = null) {
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      // Un JSON corrupto no puede hacer desaparecer los datos en silencio: se
      // aparta con marca de tiempo (queda para recuperar a mano), se anota
      // para avisar, y se sigue.
      if (err instanceof SyntaxError) {
        const dead = `${file}.corrupto-${Date.now()}`;
        if (await fsp.rename(file, dead).then(() => true, () => false)) asides.push({ file, dead });
        console.error(`[store] ${path.basename(file)} ilegible → ${path.basename(dead)}`);
        return fallback;
      }
      // Tomado por un instante (trampa 3): se reintenta. Si no se suelta, el
      // error sube: quien lee no puede confundirlo con "no hay nada".
      if (TRANSIENT.has(err.code) && i < 4) { await sleep(30 * 2 ** i); continue; }
      throw err;
    }
  }
}

/* Cola de escritura por archivo. Dos guardados del mismo destino no pueden
   correr a la vez (trampa 2 del encabezado). Serializar además hace
   determinista quién queda último, que es lo que uno asume sin pensarlo. */
const writeQueues = new Map();
let tmpCounter = 0;
/* Cuántas escrituras sincrónicas tuvo cada archivo. Una asíncrona que
   arrancó antes de una sincrónica traía datos más viejos: si ve que el
   número cambió mientras escribía, tira su temporal en vez de renombrarlo. */
const syncGen = new Map();

function writeJSON(file, data) {
  const prev = writeQueues.get(file) || Promise.resolve();
  const gen = syncGen.get(file);
  const next = prev.catch(() => {}).then(() => writeJSONNow(file, data, gen));
  writeQueues.set(file, next);
  // Limpiar la cola cuando se vacía, para no acumular una entrada por archivo.
  next.catch(() => {}).finally(() => {
    if (writeQueues.get(file) === next) writeQueues.delete(file);
  });
  return next;
}

async function writeJSONNow(file, data, gen) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // Temporal único: aunque algo se cuele en paralelo, nadie pisa el .tmp ajeno.
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  const text = JSON.stringify(data, null, 2);

  // El flush explícito es lo que hace la promesa atómica de verdad: sin él, el
  // rename puede llegar al disco antes que el contenido.
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(text, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  // Se encoló antes de una sincrónica: lo que traía es más viejo que el disco.
  if (syncGen.get(file) !== gen) { await fsp.unlink(tmp).catch(() => {}); return; }
  await renameWithRetry(tmp, file);
}

/** Lo mismo, sin soltar el hilo hasta que el archivo está en el disco (trampa 4). */
function writeJSONSync(file, data) {
  syncGen.set(file, (syncGen.get(file) || 0) + 1);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      if (i >= 4 || !TRANSIENT.has(err.code)) {
        try { fs.unlinkSync(tmp); } catch { /* ya no estaba */ }
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30 * 2 ** i);
    }
  }
}

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function renameWithRetry(tmp, file, intentos = 5) {
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (i >= intentos - 1 || !TRANSIENT.has(err.code)) {
        await fsp.unlink(tmp).catch(() => {});   // no dejar basura si no hay vuelta
        throw err;
      }
      await sleep(30 * 2 ** i);   // 30, 60, 120, 240 ms
    }
  }
}

/* Borrar va en la misma fila que guardar: un guardado que venía de antes no
   puede revivir lo borrado. Que no exista ya es estar borrado; tomado por otro
   proceso (trampa 3) se reintenta; y si no se suelta, el error SUBE. Tragarlo
   hacía que la app dijera «borrado» y el ítem volviera al reiniciar. */
function removeFile(file) {
  const prev = writeQueues.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    for (let i = 0; ; i++) {
      try { await fsp.unlink(file); return; } catch (err) {
        if (err.code === 'ENOENT') return;
        if (i >= 4 || !TRANSIENT.has(err.code)) throw err;
        await sleep(30 * 2 ** i);
      }
    }
  });
  writeQueues.set(file, next);
  next.catch(() => {}).finally(() => {
    if (writeQueues.get(file) === next) writeQueues.delete(file);
  });
  return next;
}

/* ── Identificadores ─────────────────────────────────────────────────────────
   Un id viaja desde el renderer y termina siendo un nombre de archivo. Sin
   esta validación, un id con "../" escribe donde quiera. No la saques. */
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function assertId(id) {
  if (!SAFE_ID.test(String(id))) throw new Error(`id inválido: ${id}`);
  return String(id);
}

/* ── Ajustes ─────────────────────────────────────────────────────────────── */

function migrate(data) {
  let out = data;
  let v = out.schema ?? 0;
  while (v < SCHEMA) {
    const step = MIGRATIONS[v];
    if (!step) break;
    out = step(out);
    v = out.schema ?? v + 1;
  }
  return out;
}

/** Completa claves nuevas sin pisar lo que el usuario ya configuró. */
function withDefaults(cfg) {
  return { ...DEFAULT_SETTINGS, ...cfg, schema: SCHEMA };
}

async function loadSettings() {
  await ensureDirs();
  const raw = await readJSON(SETTINGS_FILE, null);
  if (!raw) {
    await writeJSON(SETTINGS_FILE, DEFAULT_SETTINGS);
    return structuredClone(DEFAULT_SETTINGS);
  }
  return withDefaults(migrate(raw));
}

/** Guarda un parche: solo las claves que mandás, el resto queda como estaba. */
async function saveSettings(patch) {
  const merged = withDefaults({ ...(await loadSettings()), ...patch });
  await writeJSON(SETTINGS_FILE, merged);
  return merged;
}

/* ── Documento suelto ────────────────────────────────────────────────────────
   Para lo que es uno solo: un borrador, un caché, el último estado de la UI. */
/** Los que no se pudieron leer porque otro programa los tiene tomados. */
const held = new Set();

function doc(name, fallback = null) {
  const file = path.join(ROOT, `${assertId(name)}.json`);
  /* Lo que no se pudo leer no se pisa. Quien lee suele seguir con "no había
     nada", y su primer guardado borraba lo que sí había: un antivirus con
     session.json tomado al arrancar se llevaba todas las pestañas. Leerlo
     bien más tarde lo suelta. */
  const free = () => { if (held.has(file)) throw new Error(`${path.basename(file)} estaba tomado por otro programa y no se leyó: no se pisa`); };
  return {
    file,
    async read() {
      try {
        const data = await readJSON(file, fallback);
        held.delete(file);
        return data;
      } catch (err) { held.add(file); throw err; }
    },
    async write(data) { free(); return writeJSON(file, data); },
    writeSync(data) { free(); writeJSONSync(file, data); },
    remove: () => removeFile(file),
    /** Adónde se apartó si en esta corrida se lo encontró ilegible, o null. */
    get aside() { return asides.findLast((a) => a.file === file)?.dead || null; },
  };
}

/* ── Colección ───────────────────────────────────────────────────────────────
   Una carpeta con un archivo por ítem. Es el patrón que sirve para el 90% de
   lo que guarda una app de escritorio: notas, proyectos, perfiles, presets.
   Un archivo por ítem (y no un array gigante) significa que guardar uno no
   reescribe los otros, y que borrar a mano es borrar un archivo. */
function collection(name) {
  const dir = path.join(ROOT, assertId(name));
  const fileOf = (id) => path.join(dir, `${assertId(id)}.json`);

  return {
    dir,

    async list() {
      await fsp.mkdir(dir, { recursive: true });
      const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json'));
      const out = [];
      for (const f of files) {
        const item = await readJSON(path.join(dir, f), null);
        if (item?.id) out.push(item);
      }
      return out;
    },

    get: (id) => readJSON(fileOf(id), null),

    async save(item) {
      if (!item?.id) throw new Error('El ítem no tiene id.');
      await writeJSON(fileOf(item.id), item);
      return item;
    },

    remove: (id) => removeFile(fileOf(id)),

    /** Id incremental legible (n-0001), derivado de lo que ya hay en disco. */
    async nextId(prefix = 'n') {
      const items = await this.list();
      const max = items.reduce((m, it) => {
        const n = Number(String(it.id).replace(new RegExp(`^${prefix}-`), ''));
        return Number.isFinite(n) ? Math.max(m, n) : m;
      }, 0);
      return `${prefix}-${String(max + 1).padStart(4, '0')}`;
    },
  };
}

module.exports = {
  ROOT, SETTINGS_FILE, SCHEMA, DEFAULT_SETTINGS,
  ensureDirs, readJSON, writeJSON, writeJSONSync, assertId,
  /** Lo que se apartó por ilegible en esta corrida, para avisarlo. */
  asides: () => asides.slice(),
  /** Lo que sigue sin leerse porque está tomado. */
  held: () => [...held],
  loadSettings, saveSettings,
  doc, collection,
};
