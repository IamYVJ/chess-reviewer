// Says in words why a move was good or bad. Every sentence is checked against
// the board and the engine's own line, and nothing is claimed without one.
import { Chess } from './chess.js';
import { chances, forSide } from './rate.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const other = color => (color === 'w' ? 'b' : 'w');
const sideName = color => (color === 'w' ? 'White' : 'Black');

const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

// “15…Qxd7” for the move played from this position.
export function numbered(fen, san) {
  const f = fen.split(' ');
  return `${f[5]}${f[1] === 'w' ? '.' : '…'}${san}`;
}

export function playLine(fen, pv, limit = 12) {
  const chess = new Chess(fen);
  const steps = [];
  for (const uci of pv.slice(0, limit)) {
    const before = chess.fen();
    let move;
    try { move = chess.move(parts(uci)); } catch { break; }
    steps.push({ san: move.san, uci, from: move.from, to: move.to, before, after: chess.fen(), move, label: numbered(before, move.san) });
  }
  return steps;
}

/* ---------- Counting material ---------- */

function count(fen) {
  const n = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const c of fen.split(' ')[0]) {
    const t = c.toLowerCase();
    if (t in n.w) n[c === t ? 'b' : 'w'][t]++;
  }
  return n;
}

// Follows a line for a few moves and compares material with the start, but only
// at quiet points: nothing about to be taken, promoted or taken back. A gain has
// to last through two such points before it is reported.
function balance(fen, steps, color) {
  const start = count(fen), settled = [];
  for (let i = 0; i < Math.min(steps.length, 9); i++) {
    const step = steps[i], next = steps[i + 1];
    if (!next || next.move.captured || next.move.promotion || step.san.includes('+')) continue;
    if (step.move.captured && exchange(new Chess(step.after), step.to) > 0) continue;
    settled.push(difference(start, count(step.after), color));
  }
  const last = settled.at(-1), previous = settled.at(-2);
  if (!last) return { points: 0, lost: {}, won: {} };
  return previous && Math.abs(previous.points) < Math.abs(last.points) ? previous : last;
}

function difference(a, b, color) {
  const lost = {}, won = {};
  let points = 0;
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    const mine = a[color][t] - b[color][t], theirs = a[other(color)][t] - b[other(color)][t];
    if (mine > theirs) lost[t] = mine - theirs;
    if (theirs > mine) won[t] = theirs - mine;
    points += (theirs - mine) * VALUE[t];
  }
  // A bishop for a knight is an even trade and not worth a mention.
  for (const [x, y] of [['b', 'n'], ['n', 'b']]) {
    while (lost[x] && won[y]) { if (!--lost[x]) delete lost[x]; if (!--won[y]) delete won[y]; }
  }
  return { points, lost, won };
}

// Material alone can mislead. Trust a claim only if the engine's own score
// moved by a similar amount, or the game is beyond counting pawns.
function believable(points, better, worse) {
  if (better?.cp === undefined || worse?.cp === undefined) return true;
  if (Math.abs(worse.cp) > 600) return true;
  return points <= Math.abs(better.cp - worse.cp) / 100 + 1.2;
}

function list(pieces) {
  const words = Object.entries(pieces).map(([t, n]) => (n === 1 ? `a ${NAME[t]}` : `${['', '', 'two', 'three', 'four'][n] ?? n} ${NAME[t]}s`))
    .map(w => (w === 'a queen' ? 'the queen' : w));
  return words.length > 1 ? words.slice(0, -1).join(', ') + ' and ' + words.at(-1) : words[0] ?? '';
}

// “a knight”, “the exchange”, “the queen for a rook”
function describe(lost, won) {
  const l = Object.keys(lost).join(''), w = Object.keys(won).join('');
  if (l === 'r' && lost.r === 1 && (w === 'n' || w === 'b') && won[w] === 1) return 'the exchange';
  return list(lost) + (w ? ` for ${list(won)}` : '');
}

/* ---------- Exchanges on one square ---------- */

// What the side to move can win on a square, both sides taking with their
// cheapest piece and stopping when it no longer pays. Only legal captures count.
export function exchange(chess, square) {
  const target = chess.get(square);
  if (!target) return 0;
  const takers = chess.moves({ verbose: true }).filter(m => m.to === square && m.captured && (!m.promotion || m.promotion === 'q'));
  if (!takers.length) return 0;
  takers.sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  const m = takers[0];
  chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  const gain = VALUE[target.type] - exchange(chess, square);
  chess.undo();
  return Math.max(0, gain);
}

// The same position with the other side to move, or null if that is illegal.
function withTurn(fen, color) {
  const f = fen.split(' ');
  if (f[1] === color) return fen;
  f[1] = color; f[3] = '-';
  try { new Chess(f.join(' ')); } catch { return null; }
  return new Chess(fen).isCheck() ? null : f.join(' ');
}

function loose(fen, color) { // most valuable thing of `color` the other side can win at once
  const turned = withTurn(fen, other(color));
  if (!turned) return { gain: 0 };
  const chess = new Chess(turned);
  let best = { gain: 0 };
  const seen = new Set();
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured || seen.has(m.to) || m.isEnPassant()) continue;
    seen.add(m.to);
    const gain = exchange(chess, m.to);
    if (gain > best.gain) best = { gain, square: m.to, type: m.captured };
  }
  return best;
}

/* ---------- Facts the rating needs ---------- */

export function boardFacts(move, previous, openings) {
  const chess = new Chess(move.before);
  const legal = chess.moves().length;
  const taken = move.captured ? VALUE[move.captured] : 0;
  const recaptures = previous?.captured && previous.to === move.to;
  chess.move(parts(move.uci));

  // A sacrifice: after the move the opponent can really win at least two
  // pawns' worth more than was taken, and that was not already so before.
  let sacrifice = false;
  if (!chess.isGameOver() && move.piece !== 'k') {
    const offered = loose(move.after, move.color);
    if (offered.type && offered.type !== 'p' && offered.gain - taken >= 2) {
      const before = chessLooseBefore(move);
      sacrifice = offered.square === move.to ? !before.movedPieceWasLost : offered.gain > before.gain + 1;
    }
  }
  // Taking back, or taking something that is simply free, needs no praise.
  const free = taken && exchange(new Chess(move.before), move.to) >= Math.max(1, taken - 1);
  return { legal, sacrifice, plain: Boolean(recaptures || free) };
}

function chessLooseBefore(move) {
  const before = loose(move.before, move.color);
  const turned = withTurn(move.before, other(move.color));
  const movedPieceWasLost = turned ? exchange(new Chess(turned), move.from) >= 2 : false;
  return { gain: before.gain, movedPieceWasLost };
}

/* ---------- Words for a position ---------- */

export function standing(score) {
  if (!score) return '';
  if (score.over !== undefined) return score.over === 50 ? 'drawn' : `${score.over === 100 ? 'White' : 'Black'} has won`;
  if (score.mate !== undefined) return `${score.mate > 0 ? 'White' : 'Black'} mates in ${Math.abs(score.mate)}`;
  const p = chances(score), lead = Math.abs(p - 50), who = p > 50 ? 'White' : 'Black';
  if (lead < 6) return 'about equal';
  if (lead < 16) return `${who} is slightly better`;
  if (lead < 32) return `${who} is clearly better`;
  return `${who} is winning`;
}

export function scoreText(score) {
  if (!score) return '';
  if (score.over !== undefined) return score.over === 50 ? '½' : score.over === 100 ? '1–0' : '0–1';
  if (score.mate !== undefined) return `${score.mate < 0 ? '−' : ''}M${Math.abs(score.mate)}`;
  const v = Math.abs(score.cp / 100).toFixed(1);
  return v === '0.0' ? '0.0' : (score.cp > 0 ? '+' : '−') + v;
}

/* ---------- The explanation ---------- */

// `earlier` is the position two full moves back, to tell a gain from a recapture.
export function explain(move, before, after, rating, opening, earlier) {
  const me = move.color, me_ = sideName(me), you_ = sideName(other(me));
  const top = before.lines[0], reply = after.lines[0];
  const bestLine = top ? playLine(move.before, top.pv) : [];
  const replyLine = reply?.pv ? playLine(move.after, reply.pv) : [];
  const best = bestLine[0];
  const say = [];
  const mine = s => s?.mate !== undefined && (s.mate > 0) === (me === 'w');
  const theirs = s => s?.mate !== undefined && !mine(s);

  if (reply?.over !== undefined) {
    say.push(reply.over === 50 ? drawReason(move) : 'Checkmate.');
    if (reply.over === 50 && rating.loss >= 5) say.push(`${me_} had better: ${standing(top)}.`);
    return { text: say.join(' '), best: rating.loss >= 5 ? best : null, bestLine, replyLine };
  }

  const bad = ['inaccuracy', 'mistake', 'blunder'].includes(rating.key);
  if (bad) {
    if (theirs(reply) && !theirs(top)) {
      say.push(`This allows mate in ${Math.abs(reply.mate)}, starting with ${replyLine[0]?.label}.`);
    } else if (rating.missedMate) {
      say.push(`This misses mate in ${rating.missedMate}, starting with ${best.label}.`);
      if (rating.now >= 82) say.push(`${me_} is still winning.`);
    }
    if (!say.length || (rating.missedMate && rating.now < 82)) {
      const cost = whatItCosts(move, replyLine, bestLine, me, rating, top, reply);
      if (cost) say.push(cost);
    }
    if (!say.length && best) say.push(`There was something better: ${best.label}.`);
    const from = standing(top), to = standing(reply);
    if (!theirs(reply) && !(rating.missedMate && rating.now >= 82)) {
      if (from !== to) say.push(shift(from, to));
      else if (to === 'about equal') say.push('The game stays about even.');
      else say.push(rating.now < 50 ? `${you_} was better already, and this helps.` : `${to.replace(' is ', ' is still ')}, but by less.`);
    }
    return { text: say.join(' '), best, bestLine, replyLine };
  }

  if (rating.key === 'forced') say.push('The only legal move.');
  else if (rating.key === 'book') say.push(opening ? `A known opening move: ${opening}.` : 'A known opening move.');
  else if (rating.key === 'brilliant') {
    const offer = loose(move.after, me);
    const what = offer.square === move.to ? `the ${NAME[move.promotion ?? move.piece]}` : `the ${NAME[offer.type]} on ${offer.square}`;
    say.push(`${me_} offers ${what}, and it works.`);
    const accept = acceptance(replyLine, offer.square);
    if (mine(reply)) say.push(`It forces mate in ${Math.abs(reply.mate)}.`);
    else if (accept) say.push(accept);
  } else if (rating.key === 'great') {
    const second = before.lines[1], alt = second && playLine(move.before, second.pv, 1)[0];
    say.push(`The one move that ${rating.was >= 82 ? 'keeps the win' : rating.was >= 58 ? 'keeps the advantage' : rating.was >= 44 ? 'holds the balance' : 'keeps the game alive'}.`);
    if (alt) say.push(theirs(second) ? `The next best, ${alt.label}, gets mated.` : `After the next best, ${alt.label}, ${standing(second).replace(/^about/, 'the game is about')}.`);
  } else if (rating.key === 'best') {
    say.push('The engine’s first choice.');
  } else if (rating.loss < 2) {
    say.push('As good as the engine’s first choice, or nearly.');
  } else {
    say.push('A sound move, a little short of the best.');
  }

  if (['best', 'great', 'good'].includes(rating.key)) {
    const merit = whatItDoes(move, replyLine, me, earlier);
    if (merit) say.push(merit);
    if (mine(reply) && !rating.missedMate) say.push(`It leads to mate in ${Math.abs(reply.mate)}.`);
    else if (rating.missedMate) say.push(`It misses mate in ${rating.missedMate} with ${best.label}, but ${me_} is still winning.`);
    else if (theirs(reply)) say.push(`${you_} still mates in ${Math.abs(reply.mate)}.`);
  }
  return { text: say.join(' '), best: rating.isTop || rating.key === 'book' ? null : best, bestLine, replyLine };
}

function shift(from, to) {
  if (to === 'about equal') return `Before it ${lower(from)}. Now the game is about equal.`;
  if (from === 'about equal') return `The game was about equal. Now ${to}.`;
  return `Before it ${lower(from)}. Now ${to}.`;
}
// “White is winning” told as the past: “White was winning”.
const lower = s => s.replace(' is ', ' was ').replace(/ mates in (\d+)/, ' had mate in $1');

function drawReason(move) {
  const c = new Chess(move.after);
  if (c.isStalemate()) return 'Stalemate: the side to move has no legal move, so the game is drawn.';
  if (c.isInsufficientMaterial()) return 'Neither side has enough left to give mate, so the game is drawn.';
  return 'The game is drawn.';
}

function whatItCosts(move, replyLine, bestLine, me, rating, top, reply) {
  const first = replyLine[0];
  if (!first) return null;
  const actual = balance(move.before, [{ san: move.san, to: move.to, move, after: move.after }, ...replyLine], me);
  const ideal = balance(move.before, bestLine, me);
  if (actual.points <= -1 && actual.points < ideal.points && believable(ideal.points - actual.points, top, reply)) {
    const what = describe(actual.lost, actual.won);
    if (what) {
      const aims = targets(first, other(me));
      const taken = first.move.captured;
      if (taken && first.to === move.to && !move.captured && taken in actual.lost) {
        return `The ${NAME[taken]} can simply be taken: ${first.label} wins ${what}.`;
      }
      if (taken && taken in actual.lost) return `This loses ${what}: ${first.label} takes the ${NAME[taken]} on ${first.to}.`;
      if (taken) return `This loses ${what} in the exchanges that begin with ${first.label}.`;
      if (aims) return `This loses ${what}. After ${first.label} the ${NAME[first.move.piece]} hits ${aims} at once.`;
      return `This loses ${what} by force after ${first.label}.`;
    }
  }
  const missed = ideal.points > actual.points && believable(ideal.points - actual.points, top, reply)
    ? whatWasMissed(bestLine, ideal, me) : null;
  const sting = rating.loss >= 15 ? ` The trouble now is ${first.label}.` : '';
  if (missed) return missed + sting;
  return sting && bestLine[0] ? `${bestLine[0].label} was much stronger.${sting}` : null;
}

function whatWasMissed(bestLine, gain, me) {
  const best = bestLine[0];
  const what = gain.points >= 1 ? describe(gain.won, gain.lost) : '';
  if (!best || !what) return null;
  const aims = best.move.captured ? '' : targets(best, me);
  if (aims) return `This misses ${best.label}, hitting ${aims} at once and winning ${what}.`;
  return `This misses ${best.label}, which wins ${what}.`;
}

// Two or more things a moved piece attacks that are worth attacking:
// the king, something bigger, or something it can win outright.
function targets(step, me) {
  const turned = withTurn(step.after, me);
  const inCheck = new Chess(step.after).isCheck();
  const found = [];
  if (inCheck) found.push('the king');
  const f = step.after.split(' ');
  f[1] = me; f[3] = '-';
  let chess;
  try { chess = new Chess(f.join(' '), { skipValidation: true }); } catch { return ''; }
  if (!turned && !inCheck) return '';
  for (const m of chess.moves({ square: step.to, verbose: true })) {
    if (!m.captured || m.captured === 'k') continue;
    const worth = VALUE[m.captured] > VALUE[step.move.piece] || exchange(chess, m.to) >= 2;
    if (worth && m.captured !== 'p') found.push(`the ${NAME[m.captured]}`);
  }
  const names = [...new Set(found)];
  if (found.length < 2) return '';
  if (names.length === 1) return `both ${names[0].slice(4)}s`;
  return names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
}

function whatItDoes(move, replyLine, me, earlier) {
  const chess = new Chess(move.before);
  const step = { after: move.after, to: move.to, san: move.san, move };
  if (move.promotion) return `The pawn becomes a ${NAME[move.promotion]}.`;
  if (move.captured) {
    const what = move.captured === 'q' ? 'the queen' : `a ${NAME[move.captured]}`;
    if (earlier && difference(count(earlier), count(move.after), me).points <= 0) return `It takes back ${what}.`;
    if (exchange(chess, move.to) >= VALUE[move.captured]) return `It takes ${what} for free.`;
  }
  const aims = targets(step, me);
  if (aims) {
    const gain = balance(move.before, [step, ...replyLine], me);
    if (gain.points >= 1) return `It hits ${aims} at once and wins ${describe(gain.won, gain.lost)}.`;
  }
  return null;
}

function acceptance(replyLine, square) {
  const first = replyLine[0];
  if (!first) return '';
  if (first.to === square && first.move.captured) {
    const follow = replyLine[1];
    return follow ? `After ${first.label} comes ${follow.label}.` : '';
  }
  return `The engine would not even take it, and answers ${first.label}.`;
}
