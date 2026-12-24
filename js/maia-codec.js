// Maia-2 sees a position as eighteen 8 by 8 planes and answers with one number
// for each of 1880 possible moves, always as if White were to move. This file
// turns positions into planes and those numbers back into moves.
// The layout follows maia2 0.11 (MIT, CSSLab, University of Toronto).
const PIECES = 'pnbrqk';
const name = square => 'abcdefgh'[square % 8] + (Math.floor(square / 8) + 1);

const INDEX = new Map();
for (let from = 0; from < 64; from++) {
  const f = from % 8, r = from >> 3, lines = [], jumps = [];
  for (let to = 63; to >= 0; to--) {
    const df = Math.abs((to % 8) - f), dr = Math.abs((to >> 3) - r);
    if (to !== from && (!df || !dr || df === dr)) lines.push(to);
    if (df * dr === 2) jumps.push(to);
  }
  for (const to of [...lines, ...jumps]) INDEX.set(name(from) + name(to), INDEX.size);
}
for (let f = 0; f < 8; f++) {
  for (const to of [f, f - 1, f + 1]) {
    if (to < 0 || to > 7) continue;
    for (const piece of 'qrbn') INDEX.set(name(48 + f) + name(56 + to) + piece, INDEX.size);
  }
}

const mirror = uci => uci.replace(/[1-8]/g, d => 9 - d);

export function encode(fen) {
  const [placement, turn, castling, passant] = fen.split(' ');
  const black = turn === 'b', planes = new Float32Array(18 * 64);
  const spot = (r, f) => (black ? 7 - r : r) * 8 + f;
  placement.split('/').forEach((row, i) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) { f += +c; continue; }
      const mine = (c === c.toUpperCase()) !== black;
      planes[(PIECES.indexOf(c.toLowerCase()) + (mine ? 0 : 6)) * 64 + spot(7 - i, f++)] = 1;
    }
  });
  planes.fill(1, 12 * 64, 13 * 64);
  // A castling right counts only while king and rook still stand at home.
  const home = [placement.split('/')[7], placement.split('/')[0]].map(row => row.replace(/\d/g, d => ' '.repeat(d)));
  const holds = flag => {
    const [row, king, rook] = flag < 'a' ? [home[0], 'K', 'R'] : [home[1], 'k', 'r'];
    return castling.includes(flag) && row[4] === king && row[/k/i.test(flag) ? 7 : 0] === rook;
  };
  [...(black ? 'kqKQ' : 'KQkq')].forEach((flag, i) => { if (holds(flag)) planes.fill(1, (13 + i) * 64, (14 + i) * 64); });
  if (passant !== '-') planes[17 * 64 + spot(+passant[1] - 1, passant.charCodeAt(0) - 97)] = 1;
  return planes;
}

export const levelClass = rating => Math.max(0, Math.min(10, Math.floor((rating - 1100) / 100) + 1));

// How likely each legal move is, most likely first.
export function decode(numbers, legal, fen) {
  const black = fen.split(' ')[1] === 'b';
  const raw = legal.map(uci => numbers[INDEX.get(black ? mirror(uci) : uci)]);
  const top = Math.max(...raw), odds = raw.map(x => Math.exp(x - top)), sum = odds.reduce((a, b) => a + b, 0);
  return legal.map((uci, i) => ({ uci, chance: odds[i] / sum })).sort((a, b) => b.chance - a.chance);
}
