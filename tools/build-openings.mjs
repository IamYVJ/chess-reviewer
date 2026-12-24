// Builds data/openings.json from the public-domain lists at
// https://github.com/lichess-org/chess-openings (a.tsv to e.tsv).
// Usage: node tools/build-openings.mjs <folder with the .tsv files>
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from '../js/chess.js';
import { positionKey } from '../js/hash.js';

const names = [];
const positions = {};
for (const letter of 'abcde') {
  const rows = readFileSync(`${process.argv[2]}/${letter}.tsv`, 'utf8').trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, moves] = row.split('\t');
    const chess = new Chess();
    for (const token of moves.split(/\s+/)) {
      if (/^\d+\./.test(token)) continue;
      chess.move(token);
      const key = positionKey(chess.fen());
      if (!(key in positions)) positions[key] = -1; // on the way to a named line
    }
    positions[positionKey(chess.fen())] = names.push([eco, name]) - 1;
  }
}
writeFileSync(new URL('../data/openings.json', import.meta.url), JSON.stringify({ names, positions }));
console.log(names.length, 'named lines,', Object.keys(positions).length, 'positions');
