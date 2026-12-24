// Runs Stockfish in background workers so the page never freezes.
// GitHub Pages cannot switch on shared memory, so instead of one engine with
// many threads this keeps several one-thread engines and gives each a
// different position of the game.
export function engineCount(heavy) {
  const cores = navigator.hardwareConcurrency || 2;
  const small = matchMedia('(pointer: coarse)').matches || (navigator.deviceMemory && navigator.deviceMemory <= 4);
  if (heavy) return small || cores < 4 ? 1 : 2; // each copy takes a few hundred megabytes
  return Math.max(1, Math.min(cores - 1, small ? 2 : 6));
}

export class Engine {
  constructor(source) {
    this.worker = new Worker(source.wasm ? new URL('./engine-worker.js', import.meta.url) : source.script);
    if (source.wasm) this.worker.postMessage({ script: source.script, wasm: source.wasm });
    this.listen = null;
    this.failed = null;
    this.worker.onmessage = e => this.listen?.(String(e.data));
    this.worker.onerror = e => { e.preventDefault?.(); this.fail(new Error(e.message || 'The engine could not start.')); };
  }
  fail(error) { this.failed = error; this.reject?.(error); }
  // Sends commands and collects lines until one matches.
  ask(commands, until, onLine) {
    return new Promise((resolve, reject) => {
      if (this.failed) return reject(this.failed);
      this.reject = reject;
      this.listen = line => {
        onLine?.(line);
        if (until.test(line)) { this.listen = this.reject = null; resolve(line); }
      };
      for (const command of commands) this.worker.postMessage(command);
    });
  }
  async start(options = ['MultiPV value 2', 'Hash value 32']) {
    const slow = setTimeout(() => this.fail(new Error('The engine took too long to load.')), 60000);
    try {
      await this.ask(['uci'], /^uciok/);
      await this.set(options);
    } finally { clearTimeout(slow); }
    return this;
  }
  set(options) { return this.ask([...options.map(o => `setoption name ${o}`), 'isready'], /^readyok/); }
  async look({ start, path, turn }, { depth, seconds }) {
    const lines = [];
    const position = `position fen ${start}` + (path.length ? ` moves ${path.join(' ')}` : '');
    await this.ask([position, `go depth ${depth} movetime ${seconds * 1000}`], /^bestmove/, line => {
      const m = /^info .*?\bdepth (\d+) .*?\bmultipv (\d+) score (cp|mate) (-?\d+)( lowerbound| upperbound)? .*?\bpv (.+)$/.exec(line);
      if (!m || m[5]) return;
      const sign = turn === 'w' ? 1 : -1; // scores are kept from White's side throughout
      lines[+m[2] - 1] = { depth: +m[1], [m[3]]: sign * +m[4], pv: m[6].trim().split(' ') };
    });
    return { lines: lines.filter(Boolean) };
  }
  stop() { this.worker.terminate(); this.fail(new Error('stopped')); }
}

// Looks at every job and reports each result as it lands. Returns a handle
// with stop() and a promise that settles when the work is over.
export function analyse(jobs, settings, onResult) {
  const engines = [];
  let next = 0, stopped = false;
  const lane = async index => {
    let engine, retries = 1;
    while (!stopped && next < jobs.length) {
      const job = jobs[next++];
      for (;;) {
        try {
          if (!engine) { engine = new Engine(settings.source); engines[index] = engine; await engine.start(); }
          const result = await engine.look(job, settings);
          if (stopped) return;
          onResult(job, result);
          break;
        } catch (error) {
          engine?.worker.terminate();
          engine = null;
          if (stopped) return;
          if (retries-- <= 0) throw error;
        }
      }
    }
    engine?.worker.terminate();
  };
  const count = Math.min(engineCount(settings.source.heavy), jobs.length);
  const done = Promise.all(Array.from({ length: count }, (_, i) => lane(i))).then(() => !stopped);
  done.catch(() => engines.forEach(e => e?.worker.terminate()));
  return { done, stop() { stopped = true; engines.forEach(e => e?.stop()); } };
}
