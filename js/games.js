// Reading games: PGN in the many shapes real sites export it, the JSON that
// chess.com's and Lichess's public data services return, and bare move lists.
// Everything here runs on text already in the page. Nothing is fetched.
import { Chess, validateFen } from './chess.js';

export class ReadError extends Error {
  constructor(title, detail = '') {
    super(title);
    this.name = 'ReadError';
    this.detail = detail;
  }
}

const RESULT = /^(1-0|0-1|1\/2-1\/2|½-½|1\/2|\*)$/;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/* ---------- Whole input to a list of games ---------- */

export function readGames(raw) {
  const text = clean(raw);
  if (!text.trim()) throw new ReadError('There is nothing here yet', 'Paste a game or choose a file.');
  refuseLookalikes(text.trim());

  const json = readJson(text.trim());
  const games = json ?? splitPgn(text);
  if (!games.length) {
    throw new ReadError('I could not find a game in that text',
      'A game looks like “1. e4 e5 2. Nf3 Nc6”, usually with lines such as [White "…"] above it.');
  }
  return games;
}

function clean(raw) {
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\uFEFF\u200B-\u200D\u2060\u2066-\u2069\uFE0E\uFE0F]/g, '')
    .replace(/[\u00A0\u2000-\u200A\u202F\u3000]/g, ' ')
    .replace(/^(\s*\[\s*\w+\s+)[“”„]([^\n]*)[“”](\s*\])/gm, '$1"$2"$3');
}

function refuseLookalikes(text) {
  if (/^(https?:\/\/|www\.|(?:[\w-]+\.)*(?:chess\.com|lichess\.org)\/)\S*$/i.test(text)) {
    const where = /chess\.com/i.test(text)
      ? 'On chess.com, open the game, choose Share, then PGN, and copy the text or download the file.'
      : /lichess\.org/i.test(text)
        ? 'On Lichess, open the game, scroll to “FEN & PGN” under the board, and copy the PGN.'
        : 'Open the game there and look for “Export”, “Share” or “PGN”.';
    throw new ReadError('That is a link to a game, not the game itself', where);
  }
  if (/^<(!doctype|html|\?xml)/i.test(text)) {
    throw new ReadError('That is a web page, not a game', 'Export the game as PGN and paste that instead.');
  }
  if (/^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+(\s+[wb]\b.*)?$/.test(text)) {
    throw new ReadError('That is a single position (FEN), not a game', 'A review needs the moves. Export the game as PGN.');
  }
  if (/^(PK\u0003\u0004|Rar!|7z\u00BC|SCID|Si4|%PDF)/i.test(text) || /\u0000/.test(text.slice(0, 2000))) {
    throw new ReadError('That file is not readable as text',
      'ChessBase, Scid and zip files need to be exported or unpacked to PGN first.');
  }
}

/* ---------- JSON from public data services ---------- */

function readJson(text) {
  if (!/^[[{]/.test(text) || /^\[\s*\w+\s+"/.test(text)) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const lines = text.split('\n').filter(line => line.trim());
    try {
      data = lines.map(line => JSON.parse(line)); // one game per line
    } catch {
      if (/^\{\s*"/.test(text) || /^\[\s*\{/.test(text)) {
        throw new ReadError('That JSON is cut off or damaged', 'Copy the whole file, or export the game as PGN.');
      }
      return null;
    }
  }
  const games = [];
  const visit = node => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    if (typeof node.pgn === 'string' && node.pgn.trim()) {
      for (const game of splitPgn(clean(node.pgn))) {
        if (node.rules && node.rules !== 'chess') game.headers.Variant ??= node.rules;
        games.push(game);
      }
    } else if (typeof node.moves === 'string' && (node.players || node.variant || node.speed)) {
      games.push(fromLichessJson(node));
    } else {
      Object.values(node).forEach(visit);
    }
  };
  visit(data);
  if (!games.length) throw new ReadError('That JSON has no games in it', 'I look for chess.com or Lichess game data with moves.');
  return games;
}

function fromLichessJson(node) {
  const side = color => {
    const p = node.players?.[color] ?? {};
    return { name: p.user?.name ?? p.name ?? (p.aiLevel ? `Stockfish level ${p.aiLevel}` : '?'), rating: p.rating };
  };
  const white = side('white'), black = side('black');
  const headers = {
    Event: node.rated === undefined ? '?' : `${node.rated ? 'Rated' : 'Casual'} ${node.speed ?? ''} game`.replace('  ', ' '),
    Site: node.id ? `https://lichess.org/${node.id}` : '?',
    White: white.name, Black: black.name,
    Result: node.winner === 'white' ? '1-0' : node.winner === 'black' ? '0-1'
      : /draw|stalemate/i.test(node.status ?? '') ? '1/2-1/2' : '*',
  };
  if (node.createdAt) headers.Date = new Date(node.createdAt).toISOString().slice(0, 10).replace(/-/g, '.');
  if (white.rating) headers.WhiteElo = String(white.rating);
  if (black.rating) headers.BlackElo = String(black.rating);
  if (node.variant && node.variant !== 'standard') headers.Variant = node.variant;
  if (node.initialFen) headers.FEN = node.initialFen;
  if (node.clock) headers.TimeControl = `${node.clock.initial}+${node.clock.increment}`;
  const tokens = node.moves.split(/\s+/).filter(Boolean).map((san, i) => ({
    san, clock: Array.isArray(node.clocks) && node.clocks[i] !== undefined ? node.clocks[i] / 100 : undefined,
  }));
  return { headers, tokens, result: headers.Result, warnings: [] };
}

/* ---------- PGN ---------- */

// One pass over the text. Keeps the main line only: comments give clock times
// and remarks, variations in brackets are skipped whole.
export function splitPgn(text) {
  const games = [];
  let game = null, depth = 0, finished = false;
  let i = 0;
  const open = () => { game = { headers: {}, tokens: [], result: null, warnings: [] }; games.push(game); depth = 0; finished = false; };
  const lineEnd = from => { const n = text.indexOf('\n', from); return n < 0 ? text.length : n; };

  while (i < text.length) {
    const ch = text[i];

    if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') { i++; continue; }

    if (ch === '%' && (i === 0 || text[i - 1] === '\n')) { i = lineEnd(i); continue; }

    if (ch === '[') {
      const line = text.slice(i, lineEnd(i));
      const tag = /^\[\s*([A-Za-z][\w-]*)\s+"((?:[^"\\]|\\.)*)"\s*\]/.exec(line)
        ?? /^\[\s*([A-Za-z][\w-]*)\s+"?(.*?)"?\s*\]\s*$/.exec(line);
      if (tag) {
        if (!game || game.tokens.length || game.result || depth) open();
        game.headers[tag[1]] = tag[2].replace(/\\(["\\])/g, '$1').trim();
        i += tag[0].length;
      } else {
        const end = text.indexOf(']', i);
        i = end < 0 ? text.length : end + 1;
      }
      continue;
    }

    if (ch === '{') {
      let end = text.indexOf('}', i);
      if (end < 0) {
        const next = text.slice(i).search(/\n\s*\n\s*\[/);
        end = next < 0 ? text.length : i + next;
        game?.warnings.push('A comment was never closed, so everything after it was read as a comment.');
      }
      if (game && !depth) readComment(game, text.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    if (ch === ';') {
      const end = lineEnd(i);
      if (game && !depth) readComment(game, text.slice(i + 1, end));
      i = end;
      continue;
    }

    if (ch === '(') {
      const promoted = !depth && /^\(\s*=?\s*([QRBNqrbn])\s*\)/.exec(text.slice(i, i + 8));
      const last = game?.tokens.at(-1);
      if (promoted && last && /[a-h][18]$/.test(last.san)) {
        last.san += '=' + promoted[1].toUpperCase();
        i += promoted[0].length;
      } else { depth++; i++; }
      continue;
    }
    if (ch === ')') { if (depth) depth--; i++; continue; }

    if (ch === '$') { i += /^\$\d*/.exec(text.slice(i, i + 6))[0].length; continue; }

    let end = i;
    while (end < text.length && !/[\s{}();$[\]]/.test(text[end])) end++;
    if (end === i) { i++; continue; }
    const word = text.slice(i, end);
    i = end;
    if (depth) continue;

    if (RESULT.test(word)) {
      if (!game) open();
      if (!game.result) { game.result = word.replace('½-½', '1/2-1/2').replace(/^1\/2$/, '1/2-1/2'); finished = true; }
      continue;
    }
    // Bare move lists have no headers, so “1.” after a result starts a new game.
    if (finished && /^1\.(?!\.)/.test(word) && !Object.keys(game.headers).length) open();
    for (const san of movesIn(word)) {
      if (!game) open();
      if (finished) continue;
      game.tokens.push({ san });
    }
  }
  return games.filter(g => g.tokens.length || (g.headers.White && g.headers.Black));
}

const FIGURINES = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♙': '', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♟': '' };

function movesIn(word) {
  let w = word.replace(/[♔-♟]/g, c => FIGURINES[c]).replace(/[–—−]/g, '-').replace(/…/g, '...');
  w = w.replace(/^\d+\.*/, m => (/\./.test(m) || m === word ? '' : m)); // “12.”, “12...”, “12”
  return w.split(/(?<=[a-h1-8QRBNO0#+!?])\.?(?=\d+\.)/).map(part => part.replace(/^\d+\.+/, '').replace(/^\.+/, ''))
    .filter(part => part && !/^(e\.?p\.?|ep|[+\-=/\\∞±∓⩲⩱⊕□!?N]+|ch|mate|dis|dbl)\.?$/i.test(part) || part === '--');
}

function readComment(game, body) {
  const last = game.tokens.at(-1);
  if (last) {
    const clk = /\[%clk\s+(-?)(\d+):(\d+)(?::(\d+(?:\.\d+)?))?\s*\]/.exec(body);
    if (clk) {
      last.clock = clk[4] === undefined ? +clk[2] * 60 + +clk[3] : +clk[2] * 3600 + +clk[3] * 60 + +clk[4];
      if (clk[1]) last.clock = 0;
    }
    const emt = /\[%emt\s+(\d+):(\d+)(?::(\d+(?:\.\d+)?))?\s*\]/.exec(body);
    if (emt) last.spent = emt[3] === undefined ? +emt[1] * 60 + +emt[2] : +emt[1] * 3600 + +emt[2] * 60 + +emt[3];
  }
  const words = body.replace(/\[%[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  if (words && last) last.note = last.note ? `${last.note} ${words}` : words;
}

/* ---------- One game to playable moves ---------- */

const VARIANT_OK = /^(standard|chess|normal|from ?position|classical|regular|std|)$/i;

// Why a game cannot be reviewed, or null. Cheap enough to run on a whole list.
export function problemWith(game) {
  const variant = (game.headers.Variant ?? '').trim();
  if (!VARIANT_OK.test(variant)) {
    if (/960|fischer|freestyle/i.test(variant)) {
      const fen = game.headers.FEN;
      if (!fen || fen.split(' ')[0] === START.split(' ')[0]) return null;
      return 'Chess960 games are not supported, because castling works differently.';
    }
    return `This is a ${variant} game. Only standard chess can be reviewed.`;
  }
  if (!game.tokens.length) return 'This game has no moves.';
  return null;
}

export function startFen(game) {
  const fen = game.headers.FEN;
  if (!fen) return START;
  const parts = fen.trim().split(/\s+/);
  const full = [parts[0], parts[1] ?? 'w', parts[2] ?? '-', parts[3] ?? '-', parts[4] ?? '0', parts[5] ?? '1'];
  if (+full[5] < 1) full[5] = '1';
  let check = validateFen(full.join(' '));
  if (!check.ok) { full[3] = '-'; check = validateFen(full.join(' ')); }
  if (!check.ok) {
    throw new ReadError('The starting position in this file is not valid', `FEN “${fen}”: ${check.error}.`);
  }
  return full.join(' ');
}

// Piece letters in other languages, tried only when English does not fit.
const LETTERS = {
  German: 'KDTLS', French: 'RDTFC', Spanish: 'RDTAC', Italian: 'RDTAC', Dutch: 'KDTLP', Portuguese: 'RDTBC',
  Polish: 'KHWGS', Swedish: 'KDTLS', Czech: 'KDVSJ', Hungarian: 'KVBFH', Romanian: 'RDTNC', Russian: 'КФЛСК',
};

export function playGame(game) {
  const problem = problemWith(game);
  if (problem) throw new ReadError('This game cannot be reviewed', problem);
  const fen = startFen(game);
  const english = tryMoves(game, fen, null);
  if (!english.failed) return finish(game, fen, english, null);

  let best = english, language = null;
  for (const [name, letters] of Object.entries(LETTERS)) {
    const attempt = tryMoves(game, fen, letters);
    if (!attempt.failed) return finish(game, fen, attempt, name);
    if (attempt.moves.length > best.moves.length) { best = attempt; language = name; }
  }
  const { failed } = best;
  if (!best.moves.length && !/\d/.test(failed.san)) {
    throw new ReadError('I could not find a game in that text',
      'A game looks like “1. e4 e5 2. Nf3 Nc6”, usually with lines such as [White "…"] above it.');
  }
  throw new ReadError(`I could not follow the game at ${failed.label}`,
    failed.why + ' Check that the text is complete and was not changed.' + (language ? ` (Read with ${language} piece letters.)` : ''));
}

function tryMoves(game, fen, letters) {
  const chess = new Chess(fen);
  const moves = [];
  for (const token of game.tokens) {
    if (token.san === '--' || /^(Z0|null|@@@@)$/i.test(token.san)) {
      game.warnings.push('The game contains a “pass” move, so the review stops there.');
      break;
    }
    const san = letters ? translate(token.san, letters) : token.san;
    const before = chess.fen();
    let move = null, why = '';
    try { move = resolve(chess, san); } catch (e) { why = e.message; }
    if (!move) {
      const [, turn, , , , number] = before.split(' ');
      const label = `${number}${turn === 'w' ? '.' : '…'} ${token.san}`;
      return { moves, failed: { san: token.san, label, why: why || `“${token.san}” is not a legal move in that position.` } };
    }
    moves.push({
      san: move.san, uci: move.lan, from: move.from, to: move.to, color: move.color, piece: move.piece,
      captured: move.captured, promotion: move.promotion, flags: move.flags,
      before, after: chess.fen(), clock: token.clock, spent: token.spent, note: token.note,
    });
    if (chess.isGameOver() && !chess.isDraw() && moves.length < game.tokens.length) {
      game.warnings.push('The file has more moves after checkmate. They were left out.');
      break;
    }
  }
  return { moves };
}

function translate(san, letters) {
  if (san.startsWith('Кр')) return 'K' + san.slice(2);
  const english = 'KQRBN';
  const swap = c => { const k = letters.indexOf(c); return k < 0 ? c : english[k]; };
  // Russian king and knight both begin with К; the king was handled above.
  if (letters === 'КФЛСК') return san.replace(/[КФЛС]/g, c => ({ К: 'N', Ф: 'Q', Л: 'R', С: 'B' })[c]).replace(/х/g, 'x');
  return san.replace(/^[A-Z]/, swap).replace(/(=?)([A-Z])([+#!?]*)$/, (m, eq, c, tail) => (/[a-h][18]/.test(san) ? '=' + swap(c) + tail : m));
}

// Finds the one legal move a written move can mean. Accepts short and long
// notation (Nf3, Ng1-f3), engine notation (g1f3, e7e8q) and old habits (0-0).
export function resolve(chess, written) {
  let s = written.replace(/[!?]+/g, '').replace(/e\.?p\.?$/i, '').replace(/(\+\+|\+|#|†|‡)+$/g, '').replace(/\.$/, '').trim();
  if (/^[0Oo]-?[0Oo](-?[0Oo])?$/.test(s)) {
    s = /^[0Oo]-?[0Oo]-?[0Oo]$/.test(s) ? 'O-O-O' : 'O-O';
    try { return chess.move(s); } catch { return null; }
  }
  try { return chess.move(s, { strict: true }); } catch { /* fall through to a closer look */ }

  const m = /^([KQRBNP])?([a-h])?([1-8])?[x:\-*]?([a-h])([1-8])(?:[=/(]?([QRBNqrbn])\)?)?$/.exec(s);
  if (!m) return null;
  const [, letter, file, rank, toFile, toRank, promo] = m;
  const to = toFile + toRank;
  const coordinates = !letter && file && rank;
  let options = chess.moves({ verbose: true }).filter(move => {
    if (move.to !== to && !(coordinates && castlesLike(move, file + rank, to))) return false;
    if (file && move.from[0] !== file) return false;
    if (rank && move.from[1] !== rank) return false;
    if (coordinates) return true;
    return move.piece === (letter ?? 'P').toLowerCase();
  });
  if (options.length && options.every(move => move.promotion)) {
    options = options.filter(move => move.promotion === (promo ?? 'q').toLowerCase());
  }
  if (options.length > 1) {
    throw new Error(`“${written}” could mean ${options.map(o => o.san).join(' or ')}.`);
  }
  return options.length ? chess.move({ from: options[0].from, to: options[0].to, promotion: options[0].promotion }) : null;
}

// Some programs write castling as the king taking its own rook (e1h1).
function castlesLike(move, from, to) {
  if (move.from !== from || move.piece !== 'k') return false;
  return (move.isKingsideCastle() && to === 'h' + from[1]) || (move.isQueensideCastle() && to === 'a' + from[1]);
}

function finish(game, fen, played, language) {
  const { moves } = played;
  if (!moves.length) throw new ReadError('This game has no moves', 'There is nothing to review.');
  const h = game.headers;
  const known = v => (v && !/^[?\-. ]*$/.test(v) ? v : '');
  const clock = readTimeControl(h.TimeControl);
  const last = { w: clock?.base, b: clock?.base };
  for (const move of moves) {
    if (move.clock !== undefined && clock && !clock.daily && last[move.color] !== undefined && move.spent === undefined) {
      const spent = last[move.color] + clock.increment - move.clock;
      if (spent >= -0.05 && spent < 36000) move.spent = Math.max(0, spent);
    }
    if (move.clock !== undefined) last[move.color] = move.clock;
    if (clock?.daily) { delete move.clock; delete move.spent; }
  }
  const notes = [...new Set(game.warnings)];
  if (language) notes.push(`Read with ${language} piece letters.`);
  return {
    start: fen, moves, notes,
    white: known(h.White) || 'White', black: known(h.Black) || 'Black',
    whiteElo: known(h.WhiteElo) === '0' ? '' : known(h.WhiteElo), blackElo: known(h.BlackElo) === '0' ? '' : known(h.BlackElo),
    result: RESULT.test(h.Result ?? '') ? h.Result : game.result ?? '*',
    event: known(h.Event), site: known(h.Site), date: known(h.Date) || known(h.UTCDate), round: known(h.Round),
    eco: known(h.ECO), opening: known(h.Opening), termination: known(h.Termination), timeControl: clock,
  };
}

function readTimeControl(text) {
  if (!text) return null;
  const daily = /^1\/(\d+)$/.exec(text);
  if (daily) return { daily: true, days: Math.round(+daily[1] / 86400) };
  const m = /^(?:\d+\/)?(\d+)(?:\+(\d+(?:\.\d+)?))?/.exec(text.split(':')[0]);
  return m ? { base: +m[1], increment: +(m[2] ?? 0) } : null;
}
