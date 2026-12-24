import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PlayedGame } from '../js/play.js';
import { choose } from '../js/bot.js';
import { encode, decode, levelClass } from '../js/maia-codec.js';
import { MODELS, sizeText, levelText, levelRange } from '../js/models.js';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const e4e5 = [{ from: 'e2', to: 'e4' }, { from: 'e7', to: 'e5' }];

test('moves that led here stay, and only yours can be taken back', () => {
  const g = new PlayedGame({ start: START, moves: e4e5, you: 'w' });
  assert.equal(g.canTakeBack, false);
  g.play('g1f3'); g.play('b8c6');
  assert.deepEqual(g.path, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  g.takeBack();
  assert.deepEqual([g.played, g.yourTurn, g.fen.split(' ')[1]], [0, true, 'w']);
  // Taken back while the bot is still thinking: one move, not two.
  g.play('g1f3'); g.takeBack();
  assert.equal(g.played, 0);
});
test('a bot that moved first keeps its first move', () => {
  const g = new PlayedGame({ start: START, moves: [], you: 'b' });
  g.play('e2e4');
  assert.equal(g.canTakeBack, false);
  g.play('c7c5'); g.play('g1f3'); g.takeBack();
  assert.deepEqual(g.path, ['e2e4']);
});
test('typed moves are read, and wrong ones refused', () => {
  const g = new PlayedGame({ start: START, moves: [], you: 'w' });
  assert.equal(g.type('Ke2'), null);
  assert.equal(g.type('  '), null);
  assert.equal(g.type(' g1f3 ').san, 'Nf3');
});
test('mate, giving up and draws end the game', () => {
  const mate = new PlayedGame({ start: '7k/P7/6K1/8/8/8/8/8 w - - 0 1', moves: [], you: 'w' });
  assert.ok(mate.targets('a7').every(t => t.promotes));
  mate.play('a7a8q');
  assert.deepEqual([mate.over.result, mate.over.you, mate.yourTurn], ['1-0', true, false]);
  const up = new PlayedGame({ start: START, moves: [], you: 'b' });
  up.resigned = true;
  assert.equal(up.over.result, '1-0');
  const same = new PlayedGame({ start: START, moves: [], you: 'w' });
  for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) same.play(m);
  assert.match(same.over.text, /three times/);
});
test('the bot picks likely moves, never very unlikely ones', () => {
  const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 9';
  const odds = [{ uci: 'f1b5', chance: .6 }, { uci: 'f1c4', chance: .37 }, { uci: 'e1e2', chance: .03 }];
  const picks = [0, .3, .6, .9, .999].map(x => choose(odds, fen, null, () => x));
  assert.deepEqual([...new Set(picks)], ['f1b5', 'f1c4']);
});
test('in the opening the bot keeps to known moves', () => {
  const book = JSON.parse(readFileSync(new URL('../data/openings.json', import.meta.url)));
  const odds = [{ uci: 'h2h4', chance: .9 }, { uci: 'e2e4', chance: .05 }];
  odds.push({ uci: 'e2e3', chance: .001 });
  const picks = new Set(Array.from({ length: 50 }, (_, i) => choose(odds, START, book, () => i / 50)));
  assert.ok(picks.has('e2e4'));
});
test('positions are mirrored for Black, and the odds add up to one', () => {
  const black = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
  const white = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.deepEqual([...encode(black)], [...encode(white)]);
  const odds = decode(new Float32Array(1880), ['g8f6', 'b8c6'], black);
  assert.equal(odds.length, 2);
  assert.ok(Math.abs(odds[0].chance + odds[1].chance - 1) < 1e-6);
  assert.deepEqual([900, 1100, 1500, 2000, 2600].map(levelClass), [0, 1, 5, 10, 10]);
});
test('the sizes on show are the sizes of the files', () => {
  for (const m of Object.values(MODELS)) for (const f of Object.values(m.files)) assert.equal(f.parts.reduce((s, p) => s + statSync(fileURLToPath(p)).size, 0), f.bytes);
  assert.deepEqual(['lite', 'full', 'maia'].map(sizeText), ['1.8 MB', '99 MB', '42 MB']);
  assert.equal(levelText('lite', 3200), 'Full strength');
  assert.equal(levelText('maia', 1000), '1000 or less');
  assert.match(levelRange('maia'), /1000 to 2000/);
});
