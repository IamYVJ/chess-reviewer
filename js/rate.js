// Turns engine scores into ratings. The method is explained to visitors in
// index.html under “How moves are rated”; keep the two in step.

export const RATINGS = {
  brilliant: { mark: '!!', name: 'Brilliant', tone: 'good' },
  great: { mark: '!', name: 'Great', tone: 'good' },
  best: { mark: '✓', name: 'Best', tone: 'good' },
  good: { mark: '', name: 'Good', tone: 'plain' },
  book: { mark: '§', name: 'Book', tone: 'plain' },
  forced: { mark: '□', name: 'Forced', tone: 'plain' },
  inaccuracy: { mark: '?!', name: 'Inaccuracy', tone: 'bad' },
  mistake: { mark: '?', name: 'Mistake', tone: 'bad' },
  blunder: { mark: '??', name: 'Blunder', tone: 'bad' },
};
export const ORDER = Object.keys(RATINGS);
export const LIMITS = { inaccuracy: 5, mistake: 10, blunder: 20, great: 15 };

// White's winning chances, 0 to 100. The curve was fitted by Lichess to real
// games between people: https://lichess.org/page/accuracy
export function chances(score) {
  if (!score) return 50;
  if (score.over !== undefined) return score.over;
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, score.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const forSide = (percent, color) => (color === 'w' ? percent : 100 - percent);

export function moveAccuracy(loss) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669 + 1));
}

// facts: { legal, inBook, sacrifice, plain } worked out from the board in explain.js
export function rateMove(move, before, after, facts) {
  const top = before.lines[0], second = before.lines[1];
  const was = forSide(chances(top), move.color);
  const now = forSide(chances(after.lines[0]), move.color);
  const isTop = top?.pv[0] === move.uci;
  const mated = after.lines[0]?.over !== undefined && now === 100;
  const loss = isTop || mated ? 0 : Math.max(0, was - now);
  const gap = second ? was - forSide(chances(second), move.color) : 0;
  const rating = { was, now, loss, isTop: isTop || mated, gap, accuracy: moveAccuracy(loss) };

  const mateFor = s => s?.mate !== undefined && (s.mate > 0) === (move.color === 'w');
  rating.missedMate = !rating.isTop && mateFor(top) && !mateFor(after.lines[0]) ? Math.abs(top.mate) : 0;

  if (facts.legal === 1) rating.key = 'forced';
  else if (loss >= LIMITS.blunder) rating.key = 'blunder';
  else if (loss >= LIMITS.mistake) rating.key = 'mistake';
  else if (facts.inBook) rating.key = 'book';
  else if (loss >= LIMITS.inaccuracy) rating.key = 'inaccuracy';
    // Letting a short mate go is worth a mark even when the win is still there.
  else if (rating.missedMate && rating.missedMate <= 3) rating.key = 'inaccuracy';
  else if (facts.sacrifice && !mated && loss < 2 && now >= 50 && (!second || was - gap < 95)) rating.key = 'brilliant';
  else if (rating.isTop && second && gap >= LIMITS.great && was >= 30 && !facts.plain && !mated) rating.key = 'great';
  else if (rating.isTop) rating.key = 'best';
  else rating.key = 'good';
  return rating;
}

// One number for the whole game: Lichess's published recipe. Moves in sharp
// phases weigh more, and one very bad move pulls the figure down.
export function gameAccuracy(moves, evals, ratings) {
  const line = evals.map(e => chances(e?.lines[0]));
  const size = Math.max(2, Math.min(8, Math.floor(moves.length / 10)));
  const windows = [];
  for (let i = 0; i < Math.min(size, line.length) - 2; i++) windows.push(line.slice(0, size));
  for (let i = 0; i + size <= line.length; i++) windows.push(line.slice(i, i + size));
  const weight = windows.map(w => {
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    return Math.max(0.5, Math.min(12, Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length)));
  });
  const side = color => {
    let sum = 0, total = 0, inverse = 0, n = 0;
    moves.forEach((move, i) => {
      if (move.color !== color || !ratings[i]) return;
      const w = weight[i] ?? 1, a = ratings[i].accuracy;
      sum += w * a; total += w; inverse += 1 / Math.max(a, 1); n++;
    });
    return n ? (sum / total + n / inverse) / 2 : null;
  };
  return { w: side('w'), b: side('b') };
}
