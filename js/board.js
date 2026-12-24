// Draws the board as one SVG. It only shows positions; it knows no rules.
import { PIECES } from './pieces.js';

const NS = 'http://www.w3.org/2000/svg';
const FILES = 'abcdefgh';
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function el(name, attributes = {}, parent) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

function readPlacement(fen) {
  const map = new Map();
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) f += +c;
      else map.set(FILES[f++] + (8 - r), c);
    }
  });
  return map;
}

export function describePosition(fen) {
  const groups = { w: {}, b: {} };
  for (const [square, c] of readPlacement(fen)) {
    const t = c.toLowerCase();
    ((groups[c === t ? 'b' : 'w'])[t] ??= []).push(square);
  }
  const side = g => 'kqrbnp'.split('').filter(t => g[t]).map(t => `${NAMES[t]}${g[t].length > 1 ? 's' : ''} ${g[t].join(' ')}`).join(', ');
  return `White: ${side(groups.w)}. Black: ${side(groups.b)}.`;
}

export class Board {
  constructor(svg) {
    this.svg = svg;
    this.flipped = false;
    this.pieces = new Map(); // square -> { node, type }
    svg.setAttribute('viewBox', '-30 0 830 830'); // room for the coordinates at the left and below

    const defs = el('defs', {}, svg);
    const hatch = el('pattern', { id: 'hatch', width: 9, height: 9, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    el('rect', { width: 9, height: 9, class: 'hatch-ground' }, hatch);
    el('line', { x1: 0, y1: 0, x2: 0, y2: 9, class: 'hatch-line' }, hatch);
    for (const [type, { ink, body }] of Object.entries(PIECES)) {
      const g = el('g', { id: `piece-${type}`, transform: 'translate(-3 89) scale(.106 -.106)' }, defs);
      el('path', { d: body, class: 'piece-body' }, g);
      el('path', { d: ink, class: 'piece-ink' }, g);
    }

    el('rect', { width: 800, height: 800, class: 'light' }, svg);
    this.squares = el('g', {}, svg);
    this.tints = el('g', {}, svg);
    this.labels = el('g', { class: 'coordinates' }, svg);
    this.pieceLayer = el('g', {}, svg);
    this.arrows = el('g', {}, svg);
    this.badge = el('g', { class: 'badge' }, svg);
    el('rect', { x: 1, y: 1, width: 798, height: 798, class: 'frame' }, svg);
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        if ((r + f) % 2) el('rect', { x: f * 100, y: r * 100, width: 100, height: 100, class: 'dark' }, this.squares);
      }
    }
    this.drawLabels();
  }

  at(square) {
    const f = FILES.indexOf(square[0]), r = 8 - +square[1];
    return this.flipped ? [700 - f * 100, 700 - r * 100] : [f * 100, r * 100];
  }

  drawLabels() {
    this.labels.replaceChildren();
    for (let i = 0; i < 8; i++) {
      const file = this.flipped ? FILES[7 - i] : FILES[i], rank = this.flipped ? i + 1 : 8 - i;
      el('text', { x: i * 100 + 50, y: 823, 'text-anchor': 'middle' }, this.labels).textContent = file;
      el('text', { x: -11, y: i * 100 + 57, 'text-anchor': 'end' }, this.labels).textContent = rank;
    }
  }

  flip() {
    this.flipped = !this.flipped;
    this.drawLabels();
    for (const [square, piece] of this.pieces) this.place(piece.node, square, false);
    this.mark(this.last);
  }

  place(node, square, glide) {
    const [x, y] = this.at(square);
    node.classList.toggle('glide', glide);
    node.style.transform = `translate(${x}px, ${y}px)`;
  }

  // Shows a position. Pieces that moved glide, the rest stay as they are.
  show(fen, glide = true) {
    const wanted = readPlacement(fen);
    const spare = [];
    for (const [square, piece] of this.pieces) {
      if (wanted.get(square) !== piece.type) { spare.push([square, piece]); this.pieces.delete(square); }
    }
    for (const [square, type] of wanted) {
      if (this.pieces.has(square)) continue;
      const i = spare.findIndex(([, piece]) => piece.type === type);
      let piece;
      if (i >= 0) {
        piece = spare.splice(i, 1)[0][1];
        this.place(piece.node, square, glide);
      } else {
        const node = el('g', {}, this.pieceLayer);
        el('use', { href: `#piece-${type}` }, node);
        piece = { node, type };
        this.place(node, square, false);
      }
      this.pieces.set(square, piece);
    }
    spare.forEach(([, piece]) => piece.node.remove());
  }

  // { from, to, tone, mark, arrow: [from, to] }
  mark(what) {
    this.last = what;
    this.tints.replaceChildren();
    this.arrows.replaceChildren();
    this.badge.replaceChildren();
    if (!what) return;
    for (const square of [what.from, what.to].filter(Boolean)) {
      const [x, y] = this.at(square);
      el('rect', { x, y, width: 100, height: 100, class: `tint ${what.tone ?? 'plain'}` }, this.tints);
    }
    if (what.arrow) {
      const [ax, ay] = this.at(what.arrow[0]).map(v => v + 50), [bx, by] = this.at(what.arrow[1]).map(v => v + 50);
      const length = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / length, uy = (by - ay) / length;
      const sx = ax + ux * 26, sy = ay + uy * 26, ex = bx - ux * 12, ey = by - uy * 12;
      const hx = ex - ux * 36, hy = ey - uy * 36;
      el('path', { d: `M${sx} ${sy}L${hx} ${hy}`, class: 'arrow' }, this.arrows);
      el('path', { d: `M${ex} ${ey}L${hx - uy * 21} ${hy + ux * 21}L${hx + uy * 21} ${hy - ux * 21}Z`, class: 'arrow-head' }, this.arrows);
    }
    if (what.mark && what.to) {
      const [x, y] = this.at(what.to);
      const cx = Math.min(x + 90, 774), cy = Math.max(y + 10, 26);
      el('circle', { cx, cy, r: 24, class: what.tone }, this.badge);
      el('text', { x: cx, y: cy + 11, 'text-anchor': 'middle' }, this.badge).textContent = what.mark;
    }
  }
}
