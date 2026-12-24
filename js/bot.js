// The opponent. Every bot answers one question: which move now?
import { Chess } from './chess.js';
import { Engine } from './engine.js';
import { MODELS, fetchModel, stockfish } from './models.js';
import { positionKey } from './hash.js';

export async function createBot(id, level, { tell, book } = {}) {
  return MODELS[id].kind === 'maia' ? maia(id, level, tell, book) : stockfishBot(id, level, tell);
}

async function stockfishBot(id, level, tell) {
  const limited = level <= MODELS[id].levels.to;
  const engine = await new Engine(await stockfish(id, tell)).start([
    'MultiPV value 1', 'Hash value 32',
    `UCI_LimitStrength value ${limited}`, ...(limited ? [`UCI_Elo value ${level}`] : []),
  ]);
  return {
    async move(start, path) {
      const line = await engine.ask([`position fen ${start}${path.length ? ` moves ${path.join(' ')}` : ''}`, `go movetime ${limited ? 500 : 1500}`], /^bestmove/);
      return line.split(' ')[1];
    },
    stop() { engine.stop(); },
  };
}

async function maia(id, level, tell, book) {
  const { files } = await fetchModel(id, tell);
  const worker = new Worker(new URL('./maia-worker.js', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let count = 0;
  const ask = message => new Promise((resolve, reject) => {
    const n = ++count;
    waiting.set(n, { resolve, reject });
    worker.postMessage({ id: n, ...message });
  });
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id) ?? {};
    waiting.delete(data.id);
    if (data.error) reject?.(new Error(data.error)); else resolve?.(data.moves);
  };
  worker.onerror = event => { waiting.forEach(w => w.reject(new Error(event.message || 'Maia could not start.'))); waiting.clear(); };
  await ask({ start: true, model: files.model, runtime: files.runtime });
  return {
    async odds(fen) {
      const legal = new Chess(fen).moves({ verbose: true }).map(m => m.lan);
      return ask({ fen, legal, level });
    },
    async move(start, path, fen) {
      return choose(await this.odds(fen), fen, book);
    },
    stop() { worker.terminate(); waiting.clear(); },
  };
}

// People do not always play their likeliest move, so neither does Maia here:
// likely moves are picked more often, and very unlikely ones never.
// Maia never learned the first moves of a game, so there it keeps to moves
// that lead to a known opening.
export function choose(odds, fen, book, random = Math.random) {
  let pool = odds.filter(m => m.chance >= Math.min(0.05, odds[0].chance));
  if (book && +fen.split(' ')[5] <= 6) {
    const known = odds.filter(m => {
      const chess = new Chess(fen);
      chess.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
      return positionKey(chess.fen()) in book.positions && (book.positions[positionKey(chess.fen())] >= 0 || m.chance > 0.02);
    });
    if (known.length) pool = known.map(m => ({ ...m, chance: m.chance + 0.04 }));
  }
  const weights = pool.map(m => m.chance ** 1.4);
  let x = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) if ((x -= weights[i]) <= 0) return pool[i].uci;
  return pool[0].uci;
}
