import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../js/chess.js';
import { chances, rateMove, moveAccuracy, gameAccuracy } from '../js/rate.js';
import { boardFacts, exchange, explain } from '../js/explain.js';

function played(fen, san) {
  const c = new Chess(fen), m = c.move(san);
  return { san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured, promotion: m.promotion, before: fen, after: c.fen() };
}
const lines = (...l) => ({ lines: l });
const plain = { legal: 20, inBook: false, sacrifice: false, plain: false };

test('the winning-chance curve matches its published form', () => {
  assert.equal(chances({ cp: 0 }), 50);
  assert.ok(Math.abs(chances({ cp: 100 }) - 59.1) < 0.1);
  assert.equal(chances({ mate: -3 }), 0);
  assert.ok(moveAccuracy(0) === 100 && moveAccuracy(100) === 0);
});
test('limits: good, inaccuracy, mistake, blunder, for both colours', () => {
  const move = played('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'h4');
  const key = (a, b) => rateMove(move, lines({ cp: a, pv: ['e2e4'] }), lines({ cp: b, pv: ['e7e5'] }), plain).key;
  assert.deepEqual([key(0, -40), key(0, -70), key(0, -150), key(0, -300)], ['good', 'inaccuracy', 'mistake', 'blunder']);
  const black = played('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 'h5');
  assert.equal(rateMove(black, lines({ cp: 0, pv: ['e7e5'] }), lines({ cp: 300, pv: ['d2d4'] }), plain).key, 'blunder');
});
test('a slip in a won game counts for little, and one legal move is forced', () => {
  const move = played('4k3/8/8/8/8/8/8/QQ2K3 w - - 0 1', 'Qaa2');
  assert.equal(rateMove(move, lines({ cp: 2000, pv: ['a1a8'] }), lines({ cp: 1100, pv: ['e8e7'] }), plain).key, 'good');
  assert.equal(rateMove(move, lines({ mate: 2, pv: ['a1a8'] }), lines({ cp: 1100, pv: ['e8e7'] }), plain).key, 'inaccuracy');
  assert.equal(rateMove(move, lines({ cp: 0, pv: ['a1a8'] }), lines({ cp: 0, pv: ['e8e7'] }), { ...plain, legal: 1 }).key, 'forced');
});
test('exchanges on a square', () => {
  assert.equal(exchange(new Chess('4k3/8/3p4/4n3/8/5N2/8/4K3 w - - 0 1'), 'e5'), 0); // defended by a pawn
  assert.equal(exchange(new Chess('4k3/8/8/4n3/8/5N2/8/4K3 w - - 0 1'), 'e5'), 3);
});
test('Morphy’s queen sacrifice is seen as one, a recapture is not', () => {
  const queen = played('4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16', 'Qb8+');
  assert.equal(boardFacts(queen).sacrifice, true);
  const mate = { mate: 1, pv: ['d7b8', 'd1d8'] };
  const rating = rateMove(queen, lines({ mate: 2, pv: ['b3b8'] }, { cp: 300, pv: ['b3e6'] }), lines(mate), boardFacts(queen));
  assert.equal(rating.key, 'brilliant');
  assert.match(explain(queen, lines({ mate: 2, pv: ['b3b8'] }, { cp: 300, pv: ['b3e6'] }), lines(mate), rating, '').text, /offers the queen.*mate in 1/);
  const back = played('4kb1r/p2r1ppp/4qn2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 15', 'Bxd7+');
  assert.equal(boardFacts(back, { captured: 'n', to: 'd7' }).plain, true);
});
test('words match the board: a hanging piece, a fork, an allowed mate', () => {
  const hang = played('4k3/8/8/3p4/8/2N5/8/4K3 w - - 0 1', 'Ne4');
  const words = explain(hang, lines({ cp: 200, pv: ['c3d5', 'e8d7'] }), lines({ cp: -150, pv: ['d5e4', 'e1d2', 'e8d7'] }), { key: 'blunder', loss: 30, now: 35, was: 65 }, '').text;
  assert.match(words, /knight can simply be taken: 1…dxe4 wins a knight/);
  const fool = played('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g4');
  assert.match(explain(fool, lines({ cp: -50, pv: ['e2e4'] }), lines({ mate: -1, pv: ['d8h4'] }), { key: 'blunder', loss: 45, now: 0, was: 45 }, '').text, /allows mate in 1, starting with 2…Qh4#/);
});
test('accuracy of a flawless game is 100 and falls with errors', () => {
  const moves = Array.from({ length: 20 }, (_, i) => ({ color: i % 2 ? 'b' : 'w' }));
  const evals = Array.from({ length: 21 }, () => lines({ cp: 10 }));
  const all = gameAccuracy(moves, evals, moves.map(() => ({ accuracy: 100 })));
  assert.ok(Math.abs(all.w - 100) < 1e-9);
  assert.ok(gameAccuracy(moves, evals, moves.map((m, i) => ({ accuracy: i === 4 ? 10 : 100 }))).w < 90);
});
