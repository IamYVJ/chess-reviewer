// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGames, playGame, problemWith } from '../js/games.js';
import { SAMPLES } from '../js/samples.js';

const sans = text => playGame(readGames(text)[0]).moves.map(m => m.san).join(' ');
const fails = (text, pattern) => assert.throws(() => playGame(readGames(text)[0]), e => { assert.match(`${e.message} ${e.detail}`, pattern); return e.name === 'ReadError'; });

test('chess.com download: clocks, “1...” after comments, short CurrentPosition', () => {
  const g = playGame(readGames(`            [Event "Live Chess"]
[Site "Chess.com"]
[White "a_b-C"]
[Black "D"]
[Result "0-1"]
[CurrentPosition "8/8/8/8/8/8/8/8 w - -"]
[TimeControl "180+2"]
[Termination "D won on time"]

1. e4 {[%clk 0:03:01.8]} 1... c6 {[%clk 0:03:00.1]} 2. Nc3 {[%clk 0:02:52.2]} 0-1`)[0]);
  assert.equal(g.moves.length, 3);
  assert.equal(g.moves[2].clock, 172.2);
  assert.ok(Math.abs(g.moves[2].spent - 11.6) < 0.01);
  assert.equal(g.white, 'a_b-C');
});
test('Lichess export: evaluations, glyphs, several comments in a row', () => {
  assert.equal(sans('[Variant "Standard"]\n\n1. d4 { [%eval 0.0] [%clk 0:03:00] } 1... Nf6 { [%eval 0.28] } 2. c4?! { (0.3 → 0.1) Inaccuracy. e4 was best. } { E00 } (2. e4 Nxe4) 2... e6 $6 1/2-1/2'), 'd4 Nf6 c4 e6');
});
test('nested variations, line comments, escape lines, brackets in comments', () => {
  assert.equal(sans('% a note to a program\n1. e4 ; best by test (1. d4)\n1... e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6 {[White "no"] 1-0}) 2. Nf3 {a } Nc6 *'), 'e4 e5 Nf3 Nc6');
});
test('bare moves, missing spaces, no numbers, figurines, zeros for castling', () => {
  assert.equal(sans('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6'), 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6');
  assert.equal(sans('e4 e5 Nf3 Nc6'), 'e4 e5 Nf3 Nc6');
  assert.equal(sans('1. e4 e5 2. ♘f3 ♞c6 3. ♗b5'), 'e4 e5 Nf3 Nc6 Bb5');
});
test('engine and long notation, castling written as king takes rook', () => {
  assert.equal(sans('e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1'), 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O');
  assert.equal(sans('e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1h1'), 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O');
  assert.equal(sans('1. e2-e4 e7-e5 2. Ng1-f3 Nb8-c6 3. Bf1-b5 a7-a6 4. Bb5xc6'), 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6');
});
test('German, French, Spanish and Russian piece letters', () => {
  assert.equal(sans('1. e4 e5 2. Sf3 Sc6 3. Lb5 a6 4. Lxc6 dxc6 5. O-O Dd6'), 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Qd6');
  assert.equal(sans('1. e4 e5 2. Cf3 Cc6 3. Fb5'), 'e4 e5 Nf3 Nc6 Bb5');
  assert.equal(sans('1. e4 e5 2. Cf3 Cc6 3. Ab5'), 'e4 e5 Nf3 Nc6 Bb5');
  assert.equal(sans('1. e4 e5 2. Кf3 Кc6 3. Сb5'), 'e4 e5 Nf3 Nc6 Bb5');
});
test('en passant, promotion in every spelling, disambiguation', () => {
  assert.equal(sans('1. e4 a6 2. e5 d5 3. exd6 e.p. cxd6'), 'e4 a6 e5 d5 exd6 cxd6');
  const at = '[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n';
  for (const way of ['a8=N', 'a8N', 'a8(N)', 'a8/N', 'a7a8n', 'a7-a8=N']) assert.equal(sans(`${at}1. ${way} *`), 'a8=N', way);
  assert.equal(sans(`${at}1. a8Q+ *`), 'a8=Q+');
  assert.equal(sans('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/8/R4RK1 w - - 0 1"]\n\n1. Rad1 *'), 'Rad1');
  fails('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/6K1/R4R2 w - - 0 1"]\n\n1. Rd1 *', /could mean Rad1 or Rfd1/);
});
test('a game that starts from a position with Black to move', () => {
  const g = playGame(readGames('[SetUp "1"]\n[FEN "8/P6k/8/8/8/8/7K/8 b - -"]\n\n1... Kg7 2. a8=Q *')[0]);
  assert.deepEqual(g.moves.map(m => m.color), ['b', 'w']);
  fails('[FEN "nonsense"]\n\n1. e4 *', /starting position/);
});
test('many games in one file, with and without headers', () => {
  assert.equal(readGames(`${SAMPLES.opera}\n\n${SAMPLES.immortal}`).length, 2);
  assert.equal(readGames('1. e4 e5 1-0\n\n1. d4 d5 0-1').length, 2);
  assert.equal(readGames('\uFEFF[White "a"]\r\n[Black "b"]\r\n\r\n1. e4 e5 *\r\n').length, 1);
});
test('JSON from chess.com and Lichess', () => {
  assert.equal(readGames(JSON.stringify({ games: [{ url: 'x', rules: 'chess', pgn: SAMPLES.opera }, { rules: 'chess960', pgn: SAMPLES.immortal }] })).length, 2);
  const line = JSON.stringify({ id: 'abc', variant: 'standard', speed: 'blitz', winner: 'white', players: { white: { user: { name: 'x' }, rating: 1500 }, black: { aiLevel: 3 } }, moves: 'e4 e5 Qh5', clocks: [18000, 18000, 17500], clock: { initial: 180, increment: 0 } });
  const g = playGame(readGames(`${line}\n${line}`)[1]);
  assert.equal(g.black, 'Stockfish level 3');
  assert.equal(g.moves[2].spent, 5);
});
test('quotes, curly quotes and odd names in headers', () => {
  assert.equal(readGames('[White "A \\"B\\" C"]\n[Black “D”]\n\n1. e4 *')[0].headers.White, 'A "B" C');
  assert.equal(readGames('[White “X”]\n[Black “D”]\n\n1. e4 *')[0].headers.Black, 'D');
});
test('what cannot be reviewed says why', () => {
  assert.match(problemWith(readGames('[White "a"]\n[Black "b"]\n[Result "1-0"]\n\n1-0')[0]), /no moves/);
  assert.match(problemWith(readGames('[Variant "Chess960"]\n[FEN "bqnrkrnb/pppppppp/8/8/8/8/PPPPPPPP/BQNRKRNB w KQkq - 0 1"]\n\n1. e4 *')[0]), /Chess960/);
  fails('1. e4 e5 2. Nf3 Nc6 3. Bb6', /3\. Bb6.*not a legal move/);
  fails('1. e4 e5 2. Ke3', /2\. Ke3/);
  assert.throws(() => readGames('https://lichess.org/abcdefgh'), /link/);
  assert.throws(() => readGames('<!DOCTYPE html><p>'), /web page/);
  assert.throws(() => readGames('chess.com/game/live/123'), /link/);
});
test('an unclosed comment does not swallow the next game', () => {
  const games = readGames('[White "a"]\n[Black "b"]\n\n1. e4 {oops e5 *\n\n[White "c"]\n[Black "d"]\n\n1. d4 *');
  assert.equal(games.length, 2);
  assert.match(playGame(games[0]).notes.join(), /never closed/);
});
