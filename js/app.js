import { Chess } from './chess.js';
import { readGames, playGame, problemWith, ReadError } from './games.js';
import { analyse } from './engine.js';
import { RATINGS, ORDER, LIMITS, chances, rateMove, gameAccuracy } from './rate.js';
import { boardFacts, explain, playLine, numbered, scoreText, standing } from './explain.js';
import { positionKey } from './hash.js';
import { Board, describePosition } from './board.js';
import { SAMPLES } from './samples.js';
import { MODELS, sizeOf, sizeText, levelText, levelRange, isHere, isFetching, forget, stockfish, cancelFetch } from './models.js';
import { PlayedGame } from './play.js';
import { createBot } from './bot.js';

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

const choice = {
  review: MODELS[store.get('review-model')] ? store.get('review-model') : 'lite',
  bot: MODELS[store.get('bot')] ? store.get('bot') : 'maia',
  levels: { ...store.get('levels') },
};
const levelOf = id => choice.levels[id] ?? MODELS[id].levels.start;

let R = null; // the review on screen
let P = null; // the game being played on from it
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
  endPlay();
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
  endPlay();
  const count = game.moves.length;
  R = {
    raw, game, model: kept?.model ?? choice.review, depth: kept?.depth ?? document.querySelector('[name=depth]:checked').value,
    evals: kept?.evals ?? Array(count + 1).fill(null), ratings: Array(count).fill(null), words: Array(count).fill(null),
    ply: 0, line: null, accuracy: null, stopped: false, checked: Boolean(kept?.evals), reread: new Set(),
  };
  R.positions = [game.start, ...game.moves.map(m => m.after)];
  R.parent = kept?.parent;
  finishedPositions();
  if (board.flipped !== Boolean(kept?.flipped)) board.flip();
  drawBilling();
  drawScore();
  $('scrub').max = count;
  $('progress').hidden = true;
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
  if (!R.source) return getEngine(review);
  const jobs = wanted.map(i => ({ i, start: game.start, path: game.moves.slice(0, i).map(m => m.uci), turn: R.positions[i].split(' ')[1] }));

  R.stopped = false;
  $('progress').hidden = false;
  $('stop').textContent = 'Stop';
  let read = 0;
  const say = () => (first
    ? progress(`${R.evals.filter(Boolean).length} of ${R.evals.length} positions read`, R.evals.filter(Boolean).length / R.evals.length)
    : progress(`Checking the doubtful moves again, ${read} of ${jobs.length}`, read / jobs.length));
  if (first && missing.length > R.evals.length - 2) progress('Loading the engine…', 0); else say();

  run = analyse(jobs, { source: R.source, depth: first ? mode.depth : mode.twice, seconds: mode.seconds }, (job, result) => {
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

// A model that is not part of the page is downloaded before the first use.
function getEngine(review) {
  const { model } = review, total = sizeOf(model) / 1e6;
  const mine = run = { stop() { cancelFetch(model); } };
  R.stopped = false;
  $('progress').hidden = false;
  $('stop').textContent = 'Stop';
  progress(MODELS[model].included ? 'Loading the engine…' : `Getting ${MODELS[model].name}…`, 0);
  stockfish(model, share => {
    if (run === mine) progress(`Downloading ${MODELS[model].name}: ${Math.round(share * total)} of ${Math.round(total)} MB`, share);
  }).then(source => {
    if (run !== mine) return;
    run = null;
    review.source = source;
    startRun();
  }).catch(error => {
    if (run !== mine) return;
    failed(error);
    progress(`${MODELS[model].name} could not be downloaded. Check the connection, or choose the small model in the settings.`);
  });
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
  store.set('last', { raw: R.raw, depth: R.depth, model: R.model, evals: R.evals });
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
  $('billing-notes').innerHTML = esc(g.notes.join(' ')) + (R.parent ? ' <button type="button" class="link" data-parent>Back to the game it came from</button>' : '');
  $('billing-notes').hidden = !g.notes.length && !R.parent;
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
    return html + playButton() + fileNote(move);
  }
  const before = R.evals[i].lines[0], after = R.evals[i + 1].lines[0];
  html += `<p class="verdict"><b class="${info.tone}" style="font-weight:500">${info.name}</b><span title="Score before and after, in pawns, from White’s side">${scoreText(before)} → ${scoreText(after)}</span></p>`;
  html += `<p class="reason">${esc(words.text)}</p>`;
  html += '<div class="lines">';
  if (words.best && words.bestLine.length) html += lineHtml('best', `Better was ${words.best.san}`, scoreText(before), words.bestLine);
  if (words.replyLine.length) html += lineHtml('reply', words.best || !rating.isTop ? `After ${move.san}` : 'How it goes on', scoreText(after), words.replyLine);
  return `${html}</div>${playButton()}${fileNote(move)}`;
}

// The position on the board: one of the game, or one of an engine line.
const positionNow = () => R.line?.steps[R.line.at].after ?? R.positions[R.ply];
const playButton = () => (new Chess(positionNow()).isGameOver() ? '' : `<p class="play-on"><button type="button" class="button" data-play>${R.ply || R.line ? 'Play on from here' : 'Play from the start'}</button></p>`);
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
    return `<p class="reason">${R.stopped ? 'The analysis is not finished. Moves that were read already have their marks.' : 'The engine is reading your game. You can start stepping through it now, and the marks appear as they are ready.'}</p>${playButton()}`;
  }
  const { w, b } = R.accuracy;
  const figure = (value, name) => (value === null ? '' : `<p><b>${value.toFixed(0)}</b>${esc(name)}</p>`);
  const worst = biggest(1)[0];
  const line = worst === undefined ? 'Neither side made a mistake worth marking.'
    : `${numbered(g.moves[worst].before, g.moves[worst].san)}${RATINGS[R.ratings[worst].key].mark} was the biggest slip. ${R.words[worst].text}`;
  const first = R.ratings.findIndex(r => r && RATINGS[r.key].tone === 'bad');
  return `<div class="figures">${figure(w, g.white)}${figure(b, g.black)}</div>
    <p class="verdict">Accuracy out of 100</p><p class="reason">${esc(line)}</p>
    <p style="margin-top:20px"><button type="button" class="primary" data-go="${first < 0 ? 1 : first + 1}">${first < 0 ? 'Step through the game' : 'Go to the first mistake'}</button> <button type="button" class="button" data-play>Play from the start</button></p>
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
  $('model-name').textContent = MODELS[R.model].name;
  $('again-buttons').innerHTML = Object.entries(DEPTHS).filter(([key]) => key !== R.depth || R.model !== choice.review)
    .map(([key, d]) => `<button type="button" class="link" data-again="${key}">Look again in ${d.name}${R.model !== choice.review ? ` with ${MODELS[choice.review].name}` : ''}</button>`).join('');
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
  const button = scoreButton(R.ply);
  button?.setAttribute('aria-current', 'true');
  followScore(button);
  $('first').disabled = $('back').disabled = R.ply === 0 && !R.line;
  $('last').disabled = $('forward').disabled = R.ply === R.game.moves.length && !R.line;
  const move = R.game.moves[R.ply - 1], rating = R.ratings[R.ply - 1];
  $('scrub').value = R.ply;
  $('scrub').setAttribute('aria-valuetext', move ? `${numbered(move.before, move.san)}, ${standing(R.evals[R.ply]?.lines[0]) || 'not read yet'}` : 'Start of the game');
  if (R.line) $('announcer').textContent = `Engine line: ${R.line.steps[R.line.at].label}`;
  else if (move) $('announcer').textContent = `${sideOf(R.ply - 1)}, ${numbered(move.before, move.san)}. ${rating ? `${RATINGS[rating.key].name}. ${R.words[R.ply - 1].text}` : ''}`;
}

function toEnd(way) {
  if (P) return look(way < 0 ? 0 : P.game.moves.length);
  go(way < 0 ? 0 : R.game.moves.length);
}

// Keeps the current move in sight in the list, without scrolling the page.
function followScore(button) {
  const pane = $('score').parentElement;
  if (!button) { pane.scrollTop = 0; pane.scrollLeft = 0; return; }
  const b = button.getBoundingClientRect(), p = pane.getBoundingClientRect();
  if (b.top < p.top || b.bottom > p.bottom) pane.scrollTop += b.top - p.top - p.height / 2;
  if (b.left < p.left + 20 || b.right > p.right - 20) pane.scrollLeft += b.left - p.left - p.width / 2;
}

function step(by) {
  if (P) return look(P.view + by);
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

/* ---------- Settings: models and levels ---------- */

const USES = {
  review: { ids: ['lite', 'full'], text: 'review', level: { lite: 'Above any person', full: 'Strongest' } },
  bot: { ids: ['maia', 'lite', 'full'], text: 'play' },
};

async function drawModels(box, use) {
  const { ids, text, level } = USES[use];
  const here = await Promise.all(ids.map(isHere));
  box.innerHTML = ids.map((id, i) => {
    const m = MODELS[id];
    const state = m.included ? 'Part of the page' : here[i] ? `Downloaded <button type="button" class="link" data-forget="${id}">Remove</button>` : isFetching(id) ? 'Downloading' : 'Downloads when first used';
    return `<div class="model"><label><input type="radio" name="${box.id}-model" value="${id}"${choice[use] === id ? ' checked' : ''}>
      <b>${esc(m.name)}</b><span class="size">${sizeText(id)}</span><span class="level">${level ? level[id] : esc(levelRange(id))}</span><span class="about">${esc(m[text])}</span></label><small>${state}</small></div>`;
  }).join('');
}

function drawBotChoice(box) {
  box.innerHTML = `<fieldset class="models"><legend>${box.id === 'play-bot' ? 'Against' : 'Model you play against'}</legend><div id="${box.id}-models"></div></fieldset><div class="strength" id="${box.id}-strength"></div>`;
  drawModels($(`${box.id}-models`), 'bot');
  drawStrength(box);
}
function drawStrength(box) {
  const id = choice.bot, { from, to, step: by, full, scale } = MODELS[id].levels;
  const place = $(`${box.id}-strength`);
  place.innerHTML = `<label for="${box.id}-level">Level: <output>${levelText(id, levelOf(id))}</output> <span class="fine">${levelOf(id) > to ? '' : scale}</span></label>
    <input type="range" id="${box.id}-level" min="${from}" max="${full ? to + by : to}" step="${by}" value="${levelOf(id)}">`;
  place.querySelector('input').addEventListener('input', event => {
    choice.levels[id] = +event.target.value;
    place.querySelector('output').textContent = levelText(id, levelOf(id));
    place.querySelector('label span').textContent = levelOf(id) > to ? '' : scale;
    store.set('levels', choice.levels);
  });
}

for (const box of [$('settings'), $('play')]) {
  box.addEventListener('change', event => {
    const use = { 'review-models-model': 'review', 'settings-bot-models-model': 'bot', 'play-bot-models-model': 'bot' }[event.target.name];
    if (!use) return;
    choice[use] = event.target.value;
    store.set(use === 'review' ? 'review-model' : 'bot', choice[use]);
    if (use === 'bot') drawStrength(box.id === 'play' ? $('play-bot') : $('settings-bot'));
    else noteReview();
  });
  box.addEventListener('click', async event => {
    const b = event.target.closest('[data-forget]');
    if (!b) return;
    for (let r = R; r; r = r.parent) if (r.model === b.dataset.forget) r.source = null;
    await forget(b.dataset.forget);
    if (box.id === 'settings') { drawModels($('review-models'), 'review'); drawModels($('settings-bot-models'), 'bot'); } else drawModels($('play-bot-models'), 'bot');
  });
}
function noteReview() {
  const other = R && !$('review').hidden && R.model !== choice.review;
  $('review-note').hidden = !other;
  $('review-note').innerHTML = other ? `This game was read with ${esc(MODELS[R.model].name)}. <button type="button" class="link" id="use-now">Read it again with ${esc(MODELS[choice.review].name)}</button>` : '';
  if (R?.accuracy) drawAgain();
}
$('review-note').addEventListener('click', event => {
  if (event.target.id !== 'use-now') return;
  const { ply } = R;
  $('settings').close();
  begin(R.raw, { depth: R.depth, parent: R.parent, flipped: board.flipped });
  go(ply, false);
});
$('open-settings').addEventListener('click', () => {
  drawModels($('review-models'), 'review');
  drawBotChoice($('settings-bot'));
  noteReview();
  $('settings').showModal();
});

/* ---------- Playing on ---------- */

const botName = () => `${MODELS[P.bot].name}, ${levelText(P.bot, P.level).toLowerCase()}`;

function askToPlay() {
  const steps = R.line ? R.line.steps.slice(0, R.line.at + 1) : [];
  const moves = [...R.game.moves.slice(0, R.ply), ...steps.map(s => ({ san: s.san, from: s.from, to: s.to, promotion: s.move.promotion }))];
  const turn = positionNow().split(' ')[1];
  const last = steps.at(-1)?.label ?? (R.ply ? numbered(R.game.moves[R.ply - 1].before, R.game.moves[R.ply - 1].san) : '');
  $('play').from = { moves, last };
  $('play-from').textContent = `${last ? `After ${last}` : 'From the start'}, ${turn === 'w' ? 'White' : 'Black'} is to move.`;
  document.querySelector(`[name=side][value=${turn}]`).checked = true;
  drawBotChoice($('play-bot'));
  $('play').showModal();
}

$('play-start').addEventListener('click', () => {
  const { moves, last } = $('play').from, you = document.querySelector('[name=side]:checked').value;
  $('play').close();
  if (run) pause();
  R.line = null;
  endPlay();
  P = { game: new PlayedGame({ start: R.game.start, moves, you }), bot: choice.bot, level: levelOf(choice.bot), last, view: moves.length, message: '', sideBefore: board.flipped };
  document.body.classList.add('playing');
  if (board.flipped !== (you === 'b')) board.flip();
  $('next-error').hidden = true;
  $('take-back').hidden = false;
  $('review-title').textContent = `You – ${MODELS[P.bot].name}`;
  $('billing-line').textContent = `Level ${levelText(P.bot, P.level).toLowerCase()}. ${last ? `Played on from ${last}` : 'From the start'} in ${R.game.white} – ${R.game.black}`;
  $('billing-notes').hidden = true;
  drawTable();
  $('review-title').scrollIntoView({ block: 'nearest' });
  wakeBot();
});

async function wakeBot() {
  const mine = P;
  if (mine.loading) return;
  try {
    if (!mine.engine) {
      mine.loading = true;
      mine.failed = false;
      mine.message = `Getting ${MODELS[mine.bot].name} ready…`;
      drawTable();
      const total = sizeOf(mine.bot) / 1e6, included = MODELS[mine.bot].included;
      const engine = await createBot(mine.bot, mine.level, {
        book: await openings,
        tell: share => { if (P === mine && !included) { mine.message = share < 1 ? `Downloading ${MODELS[mine.bot].name}: ${Math.round(share * total)} of ${Math.round(total)} MB` : `Starting ${MODELS[mine.bot].name}…`; tellPlay(); } },
      });
      if (P !== mine) return engine.stop();
      mine.engine = engine;
      mine.loading = false;
      mine.message = '';
      drawTable();
    }
    await botMove();
  } catch (error) {
    if (P !== mine) return;
    console.error(error);
    mine.loading = false;
    mine.engine?.stop();
    mine.engine = null;
    mine.failed = true;
    mine.message = `${MODELS[mine.bot].name} could not start. Check the connection and try again, or go back and pick the small Stockfish.`;
    drawTable();
  }
}

async function botMove() {
  const mine = P, { game } = mine;
  if (!mine.engine || game.over || game.turn === game.you || mine.thinking) return;
  mine.thinking = true;
  const asked = game.moves.length;
  drawTable();
  let uci;
  try { [uci] = await Promise.all([mine.engine.move(game.start, game.path, game.fen), new Promise(r => setTimeout(r, 550))]); } finally { mine.thinking = false; }
  if (P !== mine) return;
  // A move taken back meanwhile makes the answer stale.
  if (game.moves.length !== asked || game.over || game.turn === game.you) return game.turn !== game.you ? botMove() : undefined;
  const following = mine.view === game.moves.length;
  const move = game.play(uci);
  if (following) mine.view = game.moves.length;
  $('announcer').textContent = `${MODELS[mine.bot].name} plays ${numbered(move.before, move.san)}. ${game.over?.text ?? 'Your move.'}`;
  drawTable();
}

function yourMove(from, to, promotion) {
  const { game } = P;
  if (!promotion && game.targets(from).some(o => o.to === to && o.promotes)) return askPromotion(from, to);
  const move = game.play(from + to + (promotion ?? ''));
  afterYou(move);
}
function afterYou(move) {
  P.view = P.game.moves.length;
  P.typed = '';
  drawTable();
  $('announcer').textContent = `You play ${numbered(move.before, move.san)}. ${P.game.over?.text ?? ''}`;
  wakeBot();
}

function askPromotion(from, to) {
  const box = $('promotion'), you = P.game.you;
  box.innerHTML = ['q', 'r', 'b', 'n'].map(t => {
    const type = you === 'w' ? t.toUpperCase() : t;
    return `<button type="button" data-piece="${t}" aria-label="${{ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[t]}"><svg viewBox="0 0 100 100" aria-hidden="true"><use href="#piece-${type}"/></svg></button>`;
  }).join('');
  box.hidden = false;
  box.firstElementChild.focus();
  box.onclick = event => { const b = event.target.closest('[data-piece]'); if (b) { box.hidden = true; yourMove(from, to, b.dataset.piece); } };
  box.onkeydown = event => { if (event.key === 'Escape') { event.stopPropagation(); box.hidden = true; drawTable(); } };
}

function takeBack() {
  if (!P?.game.canTakeBack && !P?.game.resigned) return;
  P.game.takeBack();
  P.view = P.game.moves.length;
  $('promotion').hidden = true;
  drawTable();
  $('announcer').textContent = 'Taken back. Your move.';
}

function look(view) {
  P.view = Math.max(0, Math.min(P.game.moves.length, view));
  drawTable();
}

// Everything on the page while a game is being played.
function drawTable() {
  const { game, view } = P, move = game.moves[view - 1], live = view === game.moves.length;
  board.show(move?.after ?? game.start);
  board.mark(move ? { from: move.from, to: move.to, tone: 'plain' } : null);
  board.allow(live && game.yourTurn ? { targets: s => game.targets(s), move: (from, to) => yourMove(from, to) } : null);
  describeBoard(move?.after ?? game.start);
  const name = color => (color === game.you ? '<b>You</b>' : `<b>${esc(MODELS[P.bot].name)}</b><span class="rating">${esc(levelText(P.bot, P.level).toLowerCase())}</span>`);
  $('player-top').innerHTML = name(board.flipped ? 'w' : 'b');
  $('player-bottom').innerHTML = name(board.flipped ? 'b' : 'w');
  const rows = [];
  game.moves.forEach((m, i) => {
    if (m.color === 'w' || !rows.length) rows.push({ number: +m.before.split(' ')[5], cells: m.color === 'w' ? [] : ['<span aria-hidden="true">&nbsp;…</span>'] });
    rows.at(-1).cells.push(`<button type="button" data-ply="${i + 1}"${i < game.kept ? ' class="before"' : ''}${i + 1 === view ? ' aria-current="true"' : ''}>${esc(m.san)}</button>`);
  });
  $('score').innerHTML = rows.map(row => `<li><span>${row.number}.</span>${row.cells.join('')}</li>`).join('');
  followScore(scoreButton(view));
  $('first').disabled = $('back').disabled = view === 0;
  $('last').disabled = $('forward').disabled = live;
  $('take-back').disabled = !game.canTakeBack && !game.resigned;
  drawPlayNote();
}

function drawPlayNote() {
  const { game, view } = P, move = game.moves[view - 1], live = view === game.moves.length, over = game.over;
  const typing = document.activeElement?.id === 'type-move';
  $('note').className = 'note play-note still';
  $('note').innerHTML = `${move ? `<h2 class="huge" style="--n:${Math.max(5, move.san.length)}"><span class="no">${numbered(move.before, '')} ${move.color === game.you ? 'You' : view <= game.kept ? (move.color === 'w' ? 'White' : 'Black') : esc(MODELS[P.bot].name)}</span>${esc(move.san)}</h2>` : ''}
    <p class="verdict" id="play-state"></p><p class="fine" id="play-help" hidden></p>
    ${over || !live ? '' : `<form id="type" autocomplete="off"><label for="type-move">Move a piece, or type a move</label><div><input type="text" id="type-move" placeholder="Nf3" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(P.typed ?? '')}"><button type="submit" class="button">Play</button></div><p class="problem-line" id="type-problem" role="alert"></p></form>`}
    <div class="play-actions">
      ${P.failed ? '<button type="button" class="primary" data-act="retry">Try again</button>' : ''}
      ${live ? '' : '<button type="button" class="primary" data-act="live">Back to the current move</button>'}
      ${game.played ? `<button type="button" class="${over ? 'primary' : 'button'}" data-act="review">Review this game</button>` : ''}
      ${over || !game.played ? '' : '<button type="button" class="link" data-act="resign">Give up</button>'}
      <button type="button" class="link" data-act="leave">Back to the review</button>
    </div>`;
  tellPlay();
  if (typing) $('type-move')?.focus();
}

function tellPlay() {
  const { game, view } = P, state = $('play-state');
  if (!state) return;
  state.textContent = P.message && (P.failed || game.turn !== game.you || !game.played) ? P.message
    : view !== game.moves.length ? 'An earlier move' : game.over ? game.over.text
      : game.turn === game.you ? 'Your move' : `${MODELS[P.bot].name} is thinking…`;
}

$('note').addEventListener('submit', event => {
  if (event.target.id !== 'type') return;
  event.preventDefault();
  const text = $('type-move').value, { game } = P;
  P.typed = text;
  const say = words => { $('type-problem').textContent = words; };
  if (!text.trim()) return say('Type a move such as Nf3, exd5 or O-O.');
  if (!game.yourTurn) return say(`Wait for ${MODELS[P.bot].name} to move first.`);
  const move = game.type(text);
  if (!move) return say(`“${text.trim()}” is not a legal move here, or it could mean two moves.`);
  afterYou(move);
});

function playClick(event) {
  const act = event.target.closest('[data-act]')?.dataset.act;
  if (act === 'live') look(P.game.moves.length);
  if (act === 'retry') wakeBot();
  if (act === 'resign') { P.game.resigned = true; drawTable(); }
  if (act === 'leave') { endPlay(); restore(); }
  if (act === 'review') reviewPlayed();
}

function endPlay() {
  if (!P) return;
  if (!P.engine) cancelFetch(P.bot);
  P.engine?.stop();
  const { sideBefore } = P;
  P = null;
  board.allow(null);
  $('promotion').hidden = true;
  $('next-error').hidden = false;
  $('take-back').hidden = true;
  document.body.classList.remove('playing');
  if (board.flipped !== sideBefore) board.flip();
}

// Puts the review back on the page after a game.
function restore() {
  drawBilling();
  drawScore();
  R.ratings.forEach((r, i) => r && markScore(i));
  go(R.ply, false);
  if (R.stopped) $('progress').hidden = false;
}

function reviewPlayed() {
  const { game, bot } = P, name = botName(), over = game.over;
  const headers = {
    White: game.you === 'w' ? 'You' : name, Black: game.you === 'b' ? 'You' : name,
    Event: `${P.last ? `Played on from ${P.last}` : 'Played'} against ${MODELS[bot].name}`,
    Result: over?.result ?? '*',
  };
  if (game.start !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') headers.FEN = game.start;
  const parent = R, first = game.kept, flipped = game.you === 'b';
  begin({ headers, tokens: game.moves.map(m => ({ san: m.san })), result: headers.Result, warnings: [] }, { parent, flipped, depth: R.depth });
  go(first + 1, false);
}

$('billing-notes').addEventListener('click', event => {
  if (!event.target.closest('[data-parent]')) return;
  stopRun();
  const { ply } = R.parent;
  R = R.parent;
  R.ply = ply;
  $('scrub').max = R.game.moves.length;
  $('progress').hidden = R.accuracy !== null;
  if (board.flipped) board.flip();
  restore();
  drawTally();
  drawTurns();
  drawAgain();
  if (R.accuracy === null) pause();
});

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
$('first').addEventListener('click', () => toEnd(-1));
$('last').addEventListener('click', () => toEnd(1));
$('back').addEventListener('click', () => step(-1));
$('forward').addEventListener('click', () => step(1));
$('take-back').addEventListener('click', takeBack);
$('next-error').addEventListener('click', nextError);
$('flip').addEventListener('click', () => { board.flip(); if (P) return drawTable(); drawPlayers(); drawBar(); });
$('stop').addEventListener('click', () => { if (run) pause(); else startRun(); });
$('scrub').addEventListener('input', event => go(+event.target.value, false));
$('score').addEventListener('click', event => { const b = event.target.closest('[data-ply]'); if (!b) return; if (P) look(+b.dataset.ply); else go(+b.dataset.ply); });
$('note').addEventListener('click', event => {
  if (P) return playClick(event);
  if (event.target.closest('[data-play]')) return askToPlay();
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
  begin(R.raw, { depth: b.dataset.again, parent: R.parent, flipped: board.flipped });
  go(ply, false);
});

addEventListener('keydown', event => {
  if ($('review').hidden || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) && event.target.id !== 'scrub') return;
  const act = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => toEnd(-1), End: () => toEnd(1),
    ...(P ? {} : { n: nextError, N: nextError }), F: () => $('flip').click(), f: () => $('flip').click(), Escape: () => (P ? board.pick(null) : R.line && go(R.ply)),
  }[event.key];
  if (act) { event.preventDefault(); act(); }
});

for (const id of ['open-method', 'foot-method']) $(id).addEventListener('click', () => $('method').showModal());
$('settings-method').addEventListener('click', () => { $('settings').close(); $('method').showModal(); $('levels').scrollIntoView(); });
document.querySelectorAll('dialog').forEach(box => box.addEventListener('click', event => { if (event.target === box) box.close(); }));
$('forget').addEventListener('click', event => { store.drop('last'); event.target.textContent = 'deleted'; offerLast(); });
new ResizeObserver(() => { if (R && !P && !$('review').hidden) drawGraph(); }).observe($('graph'));

const depth = store.get('depth');
if (depth in DEPTHS) document.querySelector(`[name=depth][value=${depth}]`).checked = true;
document.body.classList.add('at-start');
offerLast();
