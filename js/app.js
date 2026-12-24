import { Chess } from './chess.js';
import { readGames, playGame, problemWith, ReadError } from './games.js';
import { analyse } from './engine.js';
import { RATINGS, ORDER, LIMITS, chances, rateMove, gameAccuracy } from './rate.js';
import { boardFacts, explain, playLine, numbered, scoreText, standing } from './explain.js';
import { positionKey } from './hash.js';
import { Board, describePosition } from './board.js';
import { SAMPLES } from './samples.js';

const $ = id => document.getElementById(id);
const DEPTHS = {
  quick: { name: 'Quick', depth: 12, twice: 16, seconds: 5 },
  standard: { name: 'Standard', depth: 16, twice: 18, seconds: 10 },
  deep: { name: 'Deep', depth: 20, twice: 22, seconds: 45 },
};
// Other sites can share this address (every project page of one GitHub account
// does), so everything kept in the browser carries this site's own prefix.
const KEEP = 'chess-reviewer:';
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(KEEP + key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(KEEP + key, JSON.stringify(value)); } catch { /* private mode or full */ } },
  drop(key) { try { localStorage.removeItem(KEEP + key); } catch { /* nothing kept */ } },
};

const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sideOf = i => (R.game.moves[i].color === 'w' ? 'White' : 'Black');

let R = null; // the review on screen
let run = null; // the analysis under way
const board = new Board($('board'));
const openings = fetch(new URL('../data/openings.json', import.meta.url)).then(r => (r.ok ? r.json() : null)).catch(() => null);

/* ---------- Which screen ---------- */

function screen(name) {
  for (const id of ['start', 'picker', 'review']) $(id).hidden = id !== name;
  $('new-game').hidden = name === 'start';
  document.body.className = `at-${name}`;
  window.scrollTo(0, 0);
  if (name !== 'review') document.title = 'Chess Reviewer';
}

function goHome() {
  stopRun();
  offerLast();
  screen('start');
}

/* ---------- Taking a game in ---------- */

function showProblem(error) {
  const known = error instanceof ReadError;
  if (!known) console.error(error);
  $('problem').innerHTML = `<b>${esc(known ? error.message : 'Something went wrong while reading that')}</b>${esc(known ? error.detail : 'Try exporting the game as PGN again.')}`;
  $('problem').hidden = false;
}

function takeText(text) {
  $('problem').hidden = true;
  try {
    const games = readGames(text);
    if (games.length === 1) return begin(games[0]);
    pick(games);
  } catch (error) {
    if ($('start').hidden) screen('start');
    showProblem(error);
  }
}

async function takeFile(file) {
  if (!file) return;
  $('problem').hidden = true;
  if (file.size > 80e6) return showProblem(new ReadError('That file is very large', 'Split it into files under 80 MB and try again.'));
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } // older programs write Latin letters their own way
    catch { text = new TextDecoder('windows-1252').decode(bytes); }
  }
  if (/\.(cbh|cbv|cbf|si4|sg4|si5|zip|rar|7z|pdf)$/i.test(file.name)) {
    return showProblem(new ReadError(`I can’t read ${file.name.split('.').pop().toUpperCase()} files`, 'Export or unpack the game to PGN first, then choose that file.'));
  }
  takeText(text);
}

/* ---------- Choosing from many games ---------- */

// chess.com names the opening only inside a link: ".../openings/Caro-Kann-Defense-2.Ne2-d5".
function openingFromLink(link = '') {
  const slug = link.split('/openings/')[1] ?? '';
  return slug.replace(/[-.]*\d+\..*$/, '').replace(/-/g, ' ').replace(/\b(Caro|Nimzo|Semi|Pseudo|Neo|Anti) /g, '$1-').slice(0, 80);
}

let shelf = [], shown = 0, found = [];
function pick(games) {
  shelf = games.map(game => {
    const h = game.headers;
    const opening = h.Opening || openingFromLink(h.ECOUrl);
    const known = v => (v && !/^[?\-. ]*$/.test(v) ? v : '');
    const row = {
      game, problem: problemWith(game), white: known(h.White) || 'White', black: known(h.Black) || 'Black',
      result: (h.Result ?? game.result ?? '*').replace('1/2-1/2', '½–½').replace('-', '–').replace('*', 'unfinished'),
      date: known(h.Date ?? h.UTCDate).replace(/\.\?\?/g, '').replace(/\./g, '-'),
      about: [opening || known(h.ECO), known(h.Event), plural(Math.ceil(game.tokens.length / 2), 'move')].filter(Boolean).join(', '),
    };
    row.find = `${row.white} ${row.black} ${row.result} ${h.Result ?? ''} ${row.date} ${row.about}`.toLowerCase();
    return row;
  });
  $('filter').value = '';
  screen('picker');
  filterGames();
  $('picker-title').focus({ preventScroll: true });
}

function filterGames() {
  const words = $('filter').value.toLowerCase().split(/\s+/).filter(Boolean);
  found = shelf.filter(row => words.every(word => row.find.includes(word)));
  shown = 0;
  $('games').replaceChildren();
  $('picker-count').textContent = found.length === shelf.length ? `${plural(shelf.length, 'game')} in this file` : `${found.length} of ${plural(shelf.length, 'game')}`;
  moreGames();
}

function moreGames() {
  const rows = found.slice(shown, shown + 100);
  $('games').insertAdjacentHTML('beforeend', rows.map((row, i) => `<li><button type="button" data-row="${shown + i}"${row.problem ? ' disabled' : ''}>
    <b>${esc(row.white)} – ${esc(row.black)}</b><span>${esc(row.result)}</span><span>${esc(row.date)}</span><small>${esc(row.problem ?? row.about)}</small></button></li>`).join(''));
  shown += rows.length;
  $('more-games').hidden = shown >= found.length;
}

/* ---------- Starting a review ---------- */

function begin(raw, kept) {
  const game = playGame(raw); // throws a ReadError that says what is wrong
  stopRun();
  const count = game.moves.length;
  R = {
    raw, game, depth: kept?.depth ?? document.querySelector('[name=depth]:checked').value,
    evals: kept?.evals ?? Array(count + 1).fill(null), ratings: Array(count).fill(null), words: Array(count).fill(null),
    ply: 0, line: null, accuracy: null, stopped: false, checked: Boolean(kept?.evals), reread: new Set(),
  };
  R.positions = [game.start, ...game.moves.map(m => m.after)];
  finishedPositions();
  if (board.flipped) board.flip();
  drawBilling();
  drawScore();
  $('scrub').max = count;
  screen('review');
  drawTally();
  drawTurns();
  go(0, false);
  $('review-title').focus({ preventScroll: true });
  openings.then(book => {
    if (R?.game !== game) return;
    nameOpening(book);
    drawBilling();
    if (R.checked) rateAll();
    startRun();
  });
}

// The last position may need no engine: the rules already settle it.
function finishedPositions() {
  const chess = new Chess(R.positions.at(-1));
  let over;
  if (chess.isCheckmate()) over = chess.turn() === 'w' ? 0 : 100;
  else if (chess.isStalemate() || chess.isInsufficientMaterial()) over = 50;
  if (over !== undefined) R.evals[R.positions.length - 1] = { lines: [{ over }] };
}

function nameOpening(book) {
  R.book = [];
  let known = Boolean(book) && positionKey(R.game.start) === positionKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w');
  let name = null;
  R.game.moves.forEach((move, i) => {
    const at = known ? book.positions[positionKey(move.after)] : undefined;
    known = at !== undefined;
    if (known && at >= 0) name = book.names[at];
    R.book[i] = { known, name: known && name ? name[1] : '' };
  });
  if (name) R.opening = name;
}

/* ---------- Running the engine ---------- */

// Two passes. The first reads every position. The second goes back, deeper, to
// the moves that seem to give something away, because a shallow look can miss
// the point of a move and call it a mistake.
function startRun() {
  const { game } = R, review = R, mode = DEPTHS[R.depth];
  const missing = R.positions.map((_, i) => i).filter(i => !R.evals[i]);
  const first = missing.length > 0;
  const wanted = first ? missing : R.checked ? [] : doubtful();
  if (!wanted.length) { R.checked = true; finished(); return; }
  const jobs = wanted.map(i => ({ i, start: game.start, path: game.moves.slice(0, i).map(m => m.uci), turn: R.positions[i].split(' ')[1] }));

  R.stopped = false;
  $('progress').hidden = false;
  $('stop').textContent = 'Stop';
  let read = 0;
  const say = () => (first
    ? progress(`${R.evals.filter(Boolean).length} of ${R.evals.length} positions read`, R.evals.filter(Boolean).length / R.evals.length)
    : progress(`Checking the doubtful moves again, ${read} of ${jobs.length}`, read / jobs.length));
  if (first && missing.length > R.evals.length - 2) progress('Loading the engine…', 0); else say();

  run = analyse(jobs, { depth: first ? mode.depth : mode.twice, seconds: mode.seconds }, (job, result) => {
    if (R !== review) return;
    R.evals[job.i] = result;
    if (!first) R.reread.add(job.i);
    rate(job.i - 1);
    rate(job.i);
    read++;
    say();
    drawGraph();
    drawTally();
    if (Math.abs(job.i - R.ply) <= 1 && !R.line) drawNote(false);
    if (job.i === R.ply) drawBar();
  });
  const mine = run;
  run.done.then(all => {
    if (!all || R !== review || run !== mine) return;
    run = null;
    if (!first) R.checked = true;
    startRun();
  }).catch(error => { if (R === review && run === mine) failed(error); });
}

function doubtful() {
  const again = new Set();
  R.game.moves.forEach((move, i) => {
    const drop = (chances(R.evals[i].lines[0]) - chances(R.evals[i + 1].lines[0])) * (move.color === 'w' ? 1 : -1);
    if (drop >= LIMITS.inaccuracy) again.add(i).add(i + 1);
  });
  return [...again].filter(i => R.evals[i].lines[0].over === undefined && !R.reread.has(i)).sort((a, b) => a - b);
}

function stopRun() {
  if (!run) return;
  run.stop();
  run = null;
}

function progress(text, share) {
  $('progress-text').textContent = text;
  if (share !== undefined) $('progress-bar').value = share;
}

function pause() {
  stopRun();
  R.stopped = true;
  const read = R.evals.filter(Boolean).length;
  progress(read < R.evals.length ? `Stopped after ${read} of ${R.evals.length} positions.` : 'Stopped before the second look was finished.');
  $('stop').textContent = 'Carry on';
  drawNote(false);
}

function failed(error) {
  console.error(error);
  run = null;
  R.stopped = true;
  $('progress').hidden = false;
  progress(typeof WebAssembly === 'object'
    ? 'The engine stopped working. This can happen when the device is short of memory.'
    : 'This browser is too old to run the engine. Try a current version of Chrome, Edge, Firefox or Safari.');
  $('stop').textContent = 'Try again';
}

function finished() {
  $('progress').hidden = true;
  R.accuracy = gameAccuracy(R.game.moves, R.evals, R.ratings);
  drawGraph();
  drawTally();
  drawTurns();
  drawAgain();
  if (!R.line) drawNote(false);
  drawBar();
  store.set('last', { raw: R.raw, depth: R.depth, evals: R.evals });
  $('announcer').textContent = `Analysis finished. ${R.ply === 0 ? overviewWords() : ''}`;
}

function rate(i) {
  const { game, evals } = R;
  if (i < 0 || i >= game.moves.length || !evals[i] || !evals[i + 1] || !evals[i].lines[0] || !evals[i + 1].lines[0]) return;
  const move = game.moves[i];
  const facts = boardFacts(move, game.moves[i - 1]);
  facts.inBook = R.book?.[i]?.known;
  R.ratings[i] = rateMove(move, evals[i], evals[i + 1], facts);
  R.words[i] = explain(move, evals[i], evals[i + 1], R.ratings[i], R.book?.[i]?.name, R.positions[Math.max(0, i - 3)]);
  markScore(i);
}
function rateAll() { R.game.moves.forEach((_, i) => rate(i)); }

/* ---------- Small pieces of type ---------- */

function mark(key) {
  const { mark: text, tone, name } = RATINGS[key];
  if (key === 'best') return `<b class="good tick" role="img" aria-label="${name}"></b>`;
  if (key === 'forced') return `<b class="box" role="img" aria-label="${name}"></b>`;
  return text ? `<b class="${tone}">${text}</b>` : '';
}
const STROKE = '<svg class="underline" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M2 7C28 2 62 3 98 5C70 5 40 7 22 11"/></svg>';

const clockText = s => {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  const tail = s < 20 && sec % 1 ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
  return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + tail;
};
const spentText = s => (s < 10 ? `${s.toFixed(1)} s` : s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const dateText = d => {
  const [y, m, day] = d.split(/[.\-/]/);
  return /^\d{4}$/.test(y) ? [+day || '', MONTHS[+m - 1], y].filter(Boolean).join(' ') : d;
};

/* ---------- Drawing ---------- */

function drawBilling() {
  const g = R.game;
  const result = { '1-0': '1–0', '0-1': '0–1', '1/2-1/2': '½–½' }[g.result] ?? '';
  $('review-title').innerHTML = `${esc(g.white)} <i>–</i> ${esc(g.black)}${result ? ` <i>${result}</i>` : ''}`;
  document.title = `${g.white} – ${g.black}, Chess Reviewer`;
  const opening = R.opening ? R.opening[1] : g.opening;
  const place = /^https?:/.test(g.site) || /^chess\.com$/i.test(g.site) ? (/chess\.com/i.test(g.site) ? 'Chess.com' : /lichess/.test(g.site) ? 'Lichess' : '') : g.site;
  const facts = [g.event, place !== g.event ? place : '', g.date && dateText(g.date), g.termination && !/^(normal|unterminated)$/i.test(g.termination) ? g.termination : ''].filter(Boolean).map(esc);
  $('billing-line').innerHTML = [opening ? `<em>${esc(opening)}</em>` : '', facts.join(', ')].filter(Boolean).join(' &nbsp; ');
  $('billing-notes').textContent = g.notes.join(' ');
  $('billing-notes').hidden = !g.notes.length;
}

function drawScore() {
  const rows = [];
  R.game.moves.forEach((move, i) => {
    const number = +move.before.split(' ')[5];
    if (move.color === 'w' || !rows.length) rows.push({ number, cells: move.color === 'w' ? [] : ['<span aria-hidden="true">&nbsp;…</span>'] });
    rows.at(-1).cells.push(`<button type="button" data-ply="${i + 1}">${esc(move.san)}</button>`);
  });
  $('score').innerHTML = rows.map(row => `<li><span>${row.number}.</span>${row.cells.join('')}</li>`).join('');
}

const scoreButton = ply => $('score').querySelector(`[data-ply="${ply}"]`);
function markScore(i) {
  const button = scoreButton(i + 1);
  if (button) button.innerHTML = esc(R.game.moves[i].san) + mark(R.ratings[i].key);
}

function drawPlayers() {
  const g = R.game;
  const clock = color => {
    for (let i = R.ply - 1; i >= 0; i--) if (g.moves[i].color === color && g.moves[i].clock !== undefined) return g.moves[i];
    return null;
  };
  const row = color => {
    const move = clock(color), base = g.timeControl && !g.timeControl.daily ? g.timeControl.base : undefined;
    const time = move ? move.clock : g.moves.some(m => m.clock !== undefined) ? base : undefined;
    const just = move && move === g.moves[R.ply - 1] && move.spent !== undefined ? `<span class="spent">took ${spentText(move.spent)}</span> ` : '';
    return `<b>${esc(color === 'w' ? g.white : g.black)}</b><span class="rating">${esc(color === 'w' ? g.whiteElo : g.blackElo)}</span>${time !== undefined ? `<time>${just}${clockText(time)}</time>` : ''}`;
  };
  $('player-top').innerHTML = row(board.flipped ? 'w' : 'b');
  $('player-bottom').innerHTML = row(board.flipped ? 'b' : 'w');
}

function drawBar() {
  const score = R.evals[R.ply]?.lines[0];
  const share = score ? chances(score) : 50;
  const fill = $('bar').firstElementChild;
  fill.style.height = `${share}%`;
  fill.style.setProperty('--share', `${share}%`);
  $('bar').classList.toggle('flipped', board.flipped);
}

function drawBoard(glide) {
  if (R.line) {
    const step = R.line.steps[R.line.at];
    board.show(step.after, glide);
    board.mark({ from: step.from, to: step.to, tone: 'plain' });
    describeBoard(step.after);
    return;
  }
  const fen = R.positions[R.ply];
  board.show(fen, glide);
  const move = R.game.moves[R.ply - 1], rating = R.ratings[R.ply - 1], words = R.words[R.ply - 1];
  if (!move) board.mark(null);
  else {
    const info = rating && RATINGS[rating.key];
    const bad = info?.tone === 'bad';
    board.mark({
      from: move.from, to: move.to, tone: info?.tone ?? 'plain',
      mark: info && ['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(rating.key) ? info.mark : '',
      arrow: bad && words?.best ? [words.best.from, words.best.to] : null,
    });
  }
  describeBoard(fen);
}
const describeBoard = fen => $('board').setAttribute('aria-label', `Chess board. ${describePosition(fen)} ${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move.`);

function drawNote(fresh = true) {
  const note = $('note');
  note.className = R.ply ? 'note' : 'note opening-page';
  note.classList.toggle('still', !fresh);
  note.innerHTML = R.ply ? moveNote() : overview();
}

function moveNote() {
  const i = R.ply - 1, move = R.game.moves[i], rating = R.ratings[i], words = R.words[i];
  const number = numbered(move.before, '');
  const key = rating?.key, info = key && RATINGS[key];
  const stroke = info?.tone === 'bad' || key === 'brilliant' || key === 'great' ? STROKE : '';
  const text = key === 'best' || key === 'forced' ? mark(key) : info?.mark ? `<b class="${info.tone}">${info.mark}${stroke}</b>` : '';
  const width = move.san.length + (info?.mark ? info.mark.length * 0.8 + 0.5 : 0);
  let html = `<h2 class="huge" style="--n:${Math.max(5, width).toFixed(1)}"><span class="no">${number} ${sideOf(i)}</span>${esc(move.san)}${text}</h2>`;
  if (!rating) {
    html += `<p class="reason">${run ? 'Still reading this position…' : 'This move has not been analysed.'}</p>`;
    return html + fileNote(move);
  }
  const before = R.evals[i].lines[0], after = R.evals[i + 1].lines[0];
  html += `<p class="verdict"><b class="${info.tone}" style="font-weight:500">${info.name}</b><span title="Score before and after, in pawns, from White’s side">${scoreText(before)} → ${scoreText(after)}</span></p>`;
  html += `<p class="reason">${esc(words.text)}</p>`;
  html += '<div class="lines">';
  if (words.best && words.bestLine.length) html += lineHtml('best', `Better was ${words.best.san}`, scoreText(before), words.bestLine);
  if (words.replyLine.length) html += lineHtml('reply', words.best || !rating.isTop ? `After ${move.san}` : 'How it goes on', scoreText(after), words.replyLine);
  return `${html}</div>${fileNote(move)}`;
}

const fileNote = move => (move.note ? `<p class="file-note">In the file: ${esc(move.note)}</p>` : '');

function lineHtml(id, title, score, steps) {
  const active = R.line?.id === id;
  return `<div><h3>${esc(title)}<span>${score}</span></h3><p>${steps.slice(0, 8).map((step, k) =>
    `<button type="button" data-line="${id}" data-at="${k}"${active && R.line.at === k ? ' aria-current="true"' : ''}>${esc(k === 0 || step.move.color === 'w' ? step.label : step.san)}</button>`).join(' ')}${active ? ' <button type="button" class="to-game" data-back>Back to the game</button>' : ''}</p></div>`;
}

const errorsBy = color => R.ratings.filter((r, i) => r && R.game.moves[i].color === color && RATINGS[r.key].tone === 'bad').length;
function overviewWords() {
  const { w, b } = R.accuracy ?? {};
  return w == null || b == null ? '' : `White ${w.toFixed(0)} percent accurate with ${plural(errorsBy('w'), 'error')}, Black ${b.toFixed(0)} percent with ${plural(errorsBy('b'), 'error')}.`;
}

function overview() {
  const g = R.game;
  if (!R.accuracy) {
    return `<p class="reason">${R.stopped ? 'The analysis is not finished. Moves that were read already have their marks.' : 'The engine is reading your game. You can start stepping through it now, and the marks appear as they are ready.'}</p>`;
  }
  const { w, b } = R.accuracy;
  const figure = (value, name) => (value === null ? '' : `<p><b>${value.toFixed(0)}</b>${esc(name)}</p>`);
  const worst = biggest(1)[0];
  const line = worst === undefined ? 'Neither side made a mistake worth marking.'
    : `${numbered(g.moves[worst].before, g.moves[worst].san)}${RATINGS[R.ratings[worst].key].mark} was the biggest slip. ${R.words[worst].text}`;
  const first = R.ratings.findIndex(r => r && RATINGS[r.key].tone === 'bad');
  return `<div class="figures">${figure(w, g.white)}${figure(b, g.black)}</div>
    <p class="verdict">Accuracy out of 100</p><p class="reason">${esc(line)}</p>
    <p style="margin-top:20px"><button type="button" class="primary" data-go="${first < 0 ? 1 : first + 1}">${first < 0 ? 'Step through the game' : 'Go to the first mistake'}</button></p>
    <p class="fine keys"><kbd>←</kbd> <kbd>→</kbd> step through, <kbd>N</kbd> next mistake, <kbd>F</kbd> turn the board</p>`;
}

function drawGraph() {
  const svg = $('graph-svg'), width = $('graph').clientWidth, height = $('graph').clientHeight;
  if (!R || !width) return;
  const n = R.evals.length - 1, x = i => (n ? (i / n) * width : 0), y = p => height - (p / 100) * height;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const runs = [];
  R.evals.forEach((e, i) => { if (!e?.lines[0]) return; if (i && R.evals[i - 1]?.lines[0] && runs.length) runs.at(-1).push(i); else runs.push([i]); });
  const point = i => `${x(i).toFixed(1)} ${y(chances(R.evals[i].lines[0])).toFixed(1)}`;
  const areas = runs.map(r => `<path class="area" d="M${x(r[0]).toFixed(1)} ${height}L${r.map(point).join('L')}L${x(r.at(-1)).toFixed(1)} ${height}Z"/>`).join('');
  const dots = R.ratings.map((r, i) => {
    if (!r || !['brilliant', 'great', 'mistake', 'blunder'].includes(r.key)) return '';
    const [cx, cy] = point(i + 1).split(' ');
    return `<circle class="dot ${RATINGS[r.key].tone}" cx="${Math.max(5, Math.min(width - 6, cx))}" cy="${Math.max(6, Math.min(height - 7, cy))}" r="4.5"/>`;
  }).join('');
  svg.innerHTML = `${areas}<line class="mid" x1="0" x2="${width}" y1="${height / 2}" y2="${height / 2}"/>
    <text class="lb" x="10" y="20">Black better</text><text class="lw" x="10" y="${height - 10}">White better</text>
    <line class="here" x1="${x(R.ply)}" x2="${x(R.ply)}" y1="0" y2="${height}"/>${dots}`;
}

function drawTally() {
  const g = R.game;
  const count = (key, color) => R.ratings.filter((r, i) => r?.key === key && g.moves[i].color === color).length;
  const cell = (key, color) => {
    const n = count(key, color);
    return `<td>${n ? `<button type="button" data-find="${key}" data-color="${color}" aria-label="${color === 'w' ? 'White' : 'Black'}, ${RATINGS[key].name}: ${n}. Go to the next one">${n}</button>` : '<span>0</span>'}</td>`;
  };
  const acc = value => `<td class="acc">${value == null ? '–' : value.toFixed(1)}</td>`;
  $('tally').innerHTML = `<table><thead><tr><th scope="col">${esc(g.white)}</th><th scope="col"><span class="visually-hidden">Rating</span></th><th scope="col">${esc(g.black)}</th></tr></thead><tbody>
    <tr>${acc(R.accuracy?.w)}<th scope="row">Accuracy</th>${acc(R.accuracy?.b)}</tr>
    ${ORDER.map(key => `<tr>${cell(key, 'w')}<th scope="row">${mark(key).replace(/ role="img" aria-label="[^"]*"/, ' aria-hidden="true"')} ${RATINGS[key].name}</th>${cell(key, 'b')}</tr>`).join('')}</tbody></table>`;
}

// The moves that gave away the most, worst first.
function biggest(limit) {
  return R.ratings.map((r, i) => ({ r, i })).filter(({ r }) => r && RATINGS[r.key].tone === 'bad' && r.loss >= 8)
    .sort((a, b) => b.r.loss - a.r.loss).slice(0, limit).map(({ i }) => i);
}

function drawTurns() {
  const list = R.accuracy ? biggest(4).sort((a, b) => a - b) : [];
  $('turns-section').hidden = !list.length;
  $('turns').innerHTML = list.map(i => {
    const move = R.game.moves[i], { mark: m } = RATINGS[R.ratings[i].key];
    return `<li><button type="button" data-go="${i + 1}"><b><small>${numbered(move.before, '')}</small>${esc(move.san)}<i class="bad">${m}</i></b><span>${esc(R.words[i].text)}</span></button></li>`;
  }).join('');
}

function drawAgain() {
  $('depth-name').textContent = DEPTHS[R.depth].name;
  $('again-buttons').innerHTML = Object.entries(DEPTHS).filter(([key]) => key !== R.depth)
    .map(([key, d]) => `<button type="button" class="link" data-again="${key}">Look again in ${d.name}</button>`).join('');
}

/* ---------- Moving about ---------- */

function go(ply, glide = true) {
  R.line = null;
  R.ply = Math.max(0, Math.min(R.game.moves.length, ply));
  refresh(glide);
}

function refresh(glide = true) {
  drawBoard(glide);
  drawPlayers();
  drawBar();
  drawNote();
  drawGraph();
  $('score').querySelector('[aria-current]')?.removeAttribute('aria-current');
  const button = scoreButton(R.ply), pane = $('score').parentElement;
  if (button) {
    button.setAttribute('aria-current', 'true');
    const b = button.getBoundingClientRect(), p = pane.getBoundingClientRect();
    if (b.top < p.top || b.bottom > p.bottom) pane.scrollTop += b.top - p.top - p.height / 2;
    if (b.left < p.left + 20 || b.right > p.right - 20) pane.scrollLeft += b.left - p.left - p.width / 2;
  } else { pane.scrollTop = 0; pane.scrollLeft = 0; }
  $('first').disabled = $('back').disabled = R.ply === 0 && !R.line;
  $('last').disabled = $('forward').disabled = R.ply === R.game.moves.length && !R.line;
  const move = R.game.moves[R.ply - 1], rating = R.ratings[R.ply - 1];
  $('scrub').value = R.ply;
  $('scrub').setAttribute('aria-valuetext', move ? `${numbered(move.before, move.san)}, ${standing(R.evals[R.ply]?.lines[0]) || 'not read yet'}` : 'Start of the game');
  if (R.line) $('announcer').textContent = `Engine line: ${R.line.steps[R.line.at].label}`;
  else if (move) $('announcer').textContent = `${sideOf(R.ply - 1)}, ${numbered(move.before, move.san)}. ${rating ? `${RATINGS[rating.key].name}. ${R.words[R.ply - 1].text}` : ''}`;
}

function step(by) {
  if (!R.line) return go(R.ply + by);
  const at = R.line.at + by;
  if (at < 0) return go(R.ply);
  if (at >= Math.min(8, R.line.steps.length)) return;
  R.line.at = at;
  refresh();
}

function openLine(id, at) {
  const words = R.words[R.ply - 1];
  R.line = { id, at, steps: id === 'best' ? words.bestLine : words.replyLine };
  refresh();
  $('note').querySelector(`[data-line="${id}"][data-at="${at}"]`)?.focus({ preventScroll: true });
}

function nextMatch(test) {
  const n = R.game.moves.length;
  for (let k = 0; k < n; k++) {
    const i = (R.ply + k) % n; // R.ply is the index of the move after the one on the board
    if (R.ratings[i] && test(R.ratings[i], R.game.moves[i])) return go(i + 1);
  }
  $('announcer').textContent = 'There is no such move in what has been read so far.';
}
const nextError = () => nextMatch(r => RATINGS[r.key].tone === 'bad');

/* ---------- Coming back to the last review ---------- */

function offerLast() {
  const last = store.get('last');
  const h = last?.raw?.headers;
  $('resume-slot').innerHTML = h ? `Or go back to <button type="button" class="link" id="resume">${esc(h.White && h.White !== '?' ? h.White : 'White')} – ${esc(h.Black && h.Black !== '?' ? h.Black : 'Black')}</button>, your last review.` : '';
}

/* ---------- Events ---------- */

$('import').addEventListener('submit', event => { event.preventDefault(); takeText($('pgn').value); });
$('file').addEventListener('change', event => { takeFile(event.target.files[0]); event.target.value = ''; });
$('pgn').addEventListener('input', () => { $('problem').hidden = true; });
document.querySelectorAll('[name=depth]').forEach(input => input.addEventListener('change', () => store.set('depth', input.value)));
$('start').addEventListener('click', event => {
  const sample = event.target.closest('[data-sample]');
  if (sample) takeText(SAMPLES[sample.dataset.sample]);
  if (event.target.id === 'resume') {
    const last = store.get('last');
    try { begin(last.raw, last); } catch (error) { store.drop('last'); offerLast(); showProblem(error); }
  }
});

let drags = 0;
addEventListener('dragenter', event => { if (event.dataTransfer?.types.includes('Files')) { drags++; document.body.classList.add('dropping'); } });
addEventListener('dragleave', () => { if (drags && !--drags) document.body.classList.remove('dropping'); });
addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
addEventListener('drop', event => {
  drags = 0;
  document.body.classList.remove('dropping');
  const file = event.dataTransfer?.files[0];
  if (file) { event.preventDefault(); takeFile(file); }
});

$('filter').addEventListener('input', filterGames);
$('more-games').addEventListener('click', moreGames);
$('games').addEventListener('click', event => {
  const row = event.target.closest('[data-row]');
  if (!row) return;
  try { begin(found[+row.dataset.row].game); } catch (error) { screen('start'); showProblem(error); }
});

$('home').addEventListener('click', goHome);
$('new-game').addEventListener('click', () => { goHome(); $('pgn').value = ''; $('pgn').focus(); });
$('first').addEventListener('click', () => go(0));
$('last').addEventListener('click', () => go(R.game.moves.length));
$('back').addEventListener('click', () => step(-1));
$('forward').addEventListener('click', () => step(1));
$('next-error').addEventListener('click', nextError);
$('flip').addEventListener('click', () => { board.flip(); drawPlayers(); drawBar(); });
$('stop').addEventListener('click', () => { if (run) pause(); else startRun(); });
$('scrub').addEventListener('input', event => go(+event.target.value, false));
$('score').addEventListener('click', event => { const b = event.target.closest('[data-ply]'); if (b) go(+b.dataset.ply); });
$('note').addEventListener('click', event => {
  const line = event.target.closest('[data-line]'), jump = event.target.closest('[data-go]');
  if (line) openLine(line.dataset.line, +line.dataset.at);
  else if (event.target.closest('[data-back]')) go(R.ply);
  else if (jump) go(+jump.dataset.go);
});
$('tally').addEventListener('click', event => {
  const b = event.target.closest('[data-find]');
  if (!b) return;
  nextMatch((r, move) => r.key === b.dataset.find && move.color === b.dataset.color);
  toBoard();
});
$('turns').addEventListener('click', event => { const b = event.target.closest('[data-go]'); if (b) { go(+b.dataset.go); toBoard(); } });
const toBoard = () => $('review-title').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
$('again-buttons').addEventListener('click', event => {
  const b = event.target.closest('[data-again]');
  if (!b) return;
  const { ply } = R;
  begin(R.raw, { depth: b.dataset.again });
  go(ply, false);
});

addEventListener('keydown', event => {
  if ($('review').hidden || $('method').open || event.ctrlKey || event.metaKey || event.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) && event.target.id !== 'scrub') return;
  const act = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => go(0), End: () => go(R.game.moves.length),
    n: nextError, N: nextError, F: () => $('flip').click(), f: () => $('flip').click(), Escape: () => R.line && go(R.ply),
  }[event.key];
  if (act) { event.preventDefault(); act(); }
});

$('open-method').addEventListener('click', () => $('method').showModal());
$('method').addEventListener('click', event => { if (event.target === $('method')) $('method').close(); });
$('forget').addEventListener('click', event => { store.drop('last'); event.target.textContent = 'deleted'; offerLast(); });
new ResizeObserver(() => { if (R && !$('review').hidden) drawGraph(); }).observe($('graph'));

const depth = store.get('depth');
if (depth in DEPTHS) document.querySelector(`[name=depth][value=${depth}]`).checked = true;
document.body.classList.add('at-start');
offerLast();
