// Runs Maia-2 away from the page, so that thinking never freezes it.
import * as ort from '../engine/maia/ort.wasm.min.js';
import { encode, decode, levelClass } from './maia-codec.js';

let session;
self.onmessage = async ({ data }) => {
  try {
    if (data.start) {
      ort.env.wasm.numThreads = 1; // more needs headers that GitHub Pages can't send
      ort.env.wasm.wasmPaths = { mjs: new URL('../engine/maia/ort-wasm-simd-threaded.js', import.meta.url).href };
      ort.env.wasm.wasmBinary = await data.runtime.arrayBuffer();
      session = await ort.InferenceSession.create(new Uint8Array(await data.model.arrayBuffer()), { executionProviders: ['wasm'], logSeverityLevel: 3 });
      return self.postMessage({ id: data.id });
    }
    const level = () => new ort.Tensor('int64', BigInt64Array.of(BigInt(levelClass(data.level))), [1]);
    const answer = await session.run({ boards: new ort.Tensor('float32', encode(data.fen), [1, 18, 8, 8]), elos_self: level(), elos_oppo: level() });
    self.postMessage({ id: data.id, moves: decode(answer.logits_maia.data, data.legal, data.fen) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error?.message ?? error) });
  }
};
