// The engines a visitor can choose from, and the downloads they need.
// Sizes are the real sizes of the files. Levels come from the engines' own
// authors: see the ratings guide in index.html and licenses/credits.txt.
const at = path => new URL(`../engine/${path}`, import.meta.url).href;

export const MODELS = {
  lite: {
    name: 'Stockfish 19 small', kind: 'stockfish', included: true,
    script: at('stockfish-19-lite-single.js'),
    files: { wasm: { parts: [at('stockfish-19-lite-single.wasm')], bytes: 1845971 } },
    review: 'Far stronger than any person. Fast, and right for most games.',
    play: 'Plays like a computer: solid, then a sudden slip.',
    levels: { from: 1320, to: 3190, step: 10, start: 1500, full: true, scale: 'computer rating' },
  },
  full: {
    name: 'Stockfish 19 full', kind: 'stockfish', heavy: true,
    script: at('full/stockfish-19-single.js'),
    files: { wasm: { parts: [0, 1, 2, 3].map(n => at(`full/stockfish-19-single.wasm.${n}.bin`)), bytes: 99169054, type: 'application/wasm' } },
    review: 'The strongest here, clearly above the small one. Slower, and needs a computer with memory to spare.',
    play: 'The same style as the small one, and stronger at full strength.',
    levels: { from: 1320, to: 3190, step: 10, start: 1500, full: true, scale: 'computer rating' },
  },
  maia: {
    name: 'Maia-2', kind: 'maia', reviews: false,
    files: {
      model: { parts: [at('maia/maia2-rapid.onnx')], bytes: 27371745 },
      runtime: { parts: [at('maia/ort-wasm-simd-threaded.wasm')], bytes: 14239897 },
    },
    play: 'Plays like a person of the level you pick, with human mistakes. Learned from Lichess games.',
    levels: { from: 1000, to: 2000, step: 100, start: 1500, scale: 'Lichess rating' },
  },
};

export const sizeOf = id => Object.values(MODELS[id].files).reduce((sum, file) => sum + file.bytes, 0);
export const sizeText = id => { const mb = sizeOf(id) / 1e6; return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`; };
export function levelText(id, level) {
  const { from, to, full, scale } = MODELS[id].levels;
  if (full && level > to) return 'Full strength';
  if (!full && level <= from) return `${from} or less`;
  if (!full && level >= to) return `${to} or more`;
  return `about ${level}`;
}
export const levelRange = id => {
  const { from, to, full, scale } = MODELS[id].levels;
  return full ? `${from} to ${to}, or full strength (${scale})` : `${from} to ${to} (${scale})`;
};

/* ---------- Keeping downloads ---------- */

// Large files are kept in IndexedDB. Other sites at this address empty the
// shared cache storage, so that would not last.
const VERSION = 1;
let opening;
function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('chess-reviewer', VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore('models');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
async function table(mode, work) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const change = db.transaction('models', mode);
    const request = work(change.objectStore('models'));
    change.oncomplete = () => resolve(request?.result);
    change.onerror = change.onabort = () => reject(change.error);
  });
}
const keyOf = (id, name) => `${id}/${name}/${MODELS[id].files[name].bytes}`;

export async function isHere(id) {
  if (MODELS[id].included) return true;
  try {
    const keys = await table('readonly', store => store.getAllKeys());
    return Object.keys(MODELS[id].files).every(name => keys.includes(keyOf(id, name)));
  } catch { return ready.has(id); }
}
export async function forget(id) {
  ready.get(id)?.release();
  ready.delete(id);
  try { await table('readwrite', store => { for (const name of Object.keys(MODELS[id].files)) store.delete(keyOf(id, name)); }); } catch { /* nothing kept */ }
}

/* ---------- Downloading ---------- */

const ready = new Map(); // id -> { files: { name: Blob }, url(name) }
const running = new Map(); // id -> the download under way

// Gives a model's files, downloading them the first time. `tell(share)` hears
// how far it is, from 0 to 1.
export function fetchModel(id, tell) {
  if (ready.has(id)) return Promise.resolve(ready.get(id));
  if (!running.has(id)) {
    const listeners = new Set();
    const abort = new AbortController();
    const promise = load(id, share => listeners.forEach(f => f(share)), abort.signal).finally(() => { if (running.get(id)?.abort === abort) running.delete(id); });
    running.set(id, { promise, listeners, abort });
  }
  const job = running.get(id);
  if (tell) job.listeners.add(tell);
  return job.promise;
}
export function cancelFetch(id) {
  running.get(id)?.abort.abort();
  running.delete(id);
}
export const isFetching = id => running.has(id);

async function load(id, tell, signal) {
  const total = sizeOf(id), files = {};
  let done = 0;
  for (const [name, file] of Object.entries(MODELS[id].files)) {
    let blob = null;
    try { blob = await table('readonly', store => store.get(keyOf(id, name))); } catch { /* private mode */ }
    if (blob?.size !== file.bytes) {
      const pieces = [];
      for (const part of file.parts) {
        const response = await fetch(part, { signal });
        if (!response.ok) throw new Error(`The download stopped (${response.status}).`);
        const reader = response.body.getReader();
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          pieces.push(value);
          done += value.length;
          tell(Math.min(1, done / total));
        }
      }
      blob = new Blob(pieces, { type: file.type ?? 'application/octet-stream' });
      if (blob.size !== file.bytes) throw new Error('The download came through incomplete.');
      try { await table('readwrite', store => store.put(blob, keyOf(id, name))); } catch { /* used for this visit only */ }
    } else { done += file.bytes; tell(done / total); }
    files[name] = blob;
  }
  const urls = {};
  const entry = {
    files,
    url(name) { return (urls[name] ??= URL.createObjectURL(files[name])); },
    release() { Object.values(urls).forEach(URL.revokeObjectURL); },
  };
  ready.set(id, entry);
  return entry;
}

// What engine.js needs to start a Stockfish model.
export async function stockfish(id, tell) {
  const { script, included, heavy } = MODELS[id];
  if (included) return { script, heavy };
  const entry = await fetchModel(id, tell);
  return { script: `${script}#${encodeURIComponent(entry.url('wasm'))}`, heavy };
}
