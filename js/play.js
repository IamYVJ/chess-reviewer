// A game played on from a position in a review. Rules and history only: the
// page draws it and a bot from bot.js answers.
import { Chess } from './chess.js';
import { resolve } from './games.js';

export class PlayedGame {
  // `moves` are the moves that led here; they stay, and cannot be taken back.
  constructor({ start, moves, you }) {
    this.start = start;
    this.you = you;
    this.kept = moves.length;
    this.moves = [];
    this.chess = new Chess(start);
    for (const move of moves) this.record(this.chess.move({ from: move.from, to: move.to, promotion: move.promotion }));
  }
  record(m) {
    this.moves.push({ san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured, promotion: m.promotion, before: m.before, after: m.after });
    return this.moves.at(-1);
  }
  get fen() { return this.moves.at(-1)?.after ?? this.start; }
  get turn() { return this.chess.turn(); }
  get yourTurn() { return this.turn === this.you && !this.over; }
  get path() { return this.moves.map(m => m.uci); }
  get played() { return this.moves.length - this.kept; }

  targets(square) {
    if (!this.yourTurn) return [];
    return this.chess.moves({ square, verbose: true }).map(m => ({ to: m.to, takes: Boolean(m.captured), promotes: Boolean(m.promotion) }));
  }
  play(uci) {
    return this.record(this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }));
  }
  // A typed move, in any notation the reader knows. Null if it is not legal.
  type(text) {
    let move = null;
    try { move = resolve(this.chess, text.trim()); } catch { /* could mean two moves */ }
    return move && this.record(move);
  }
  // Back to your last turn.
  takeBack() {
    if (this.resigned) { this.resigned = false; return; }
    do { this.chess.undo(); this.moves.pop(); } while (this.played > 0 && this.turn !== this.you);
  }
  get canTakeBack() { return this.moves.slice(this.kept).some(m => m.color === this.you); }

  // null while the game goes on, then { result, text }
  get over() {
    const c = this.chess;
    const won = color => ({ result: color === 'w' ? '1-0' : '0-1', you: color === this.you });
    if (this.resigned) return { ...won(this.you === 'w' ? 'b' : 'w'), text: 'You gave up.' };
    if (c.isCheckmate()) { const side = c.turn() === 'w' ? 'b' : 'w'; return { ...won(side), text: side === this.you ? 'Checkmate. You won.' : 'Checkmate. You lost.' }; }
    const draw = text => ({ result: '1/2-1/2', text });
    if (c.isStalemate()) return draw('Stalemate, so the game is drawn.');
    if (c.isInsufficientMaterial()) return draw('Neither side can give mate, so the game is drawn.');
    if (c.isThreefoldRepetition()) return draw('The same position came up three times, so the game is drawn.');
    if (c.isDrawByFiftyMoves()) return draw('Fifty moves without a capture or a pawn move, so the game is drawn.');
    return null;
  }
}
