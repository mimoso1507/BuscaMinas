'use strict';
/* Motor del buscaminas + vista del tablero con entrada táctil (toque = descubrir, mantener = bandera). */

class Board {
  /**
   * @param {number} rows
   * @param {number} cols
   * @param {number} mineCount
   * @param {number[]|null} mines índices de minas fijos (multijugador) o null para generar en el primer toque
   */
  constructor(rows, cols, mineCount, mines) {
    this.rows = rows; this.cols = cols;
    this.total = rows * cols;
    this.mine = new Uint8Array(this.total);
    this.adj = new Uint8Array(this.total);
    this.open = new Uint8Array(this.total);
    this.flag = new Uint8Array(this.total);
    this.revealed = 0;
    this.flags = 0;
    this.state = 'ready'; // ready, playing, won, lost
    this.boomAt = -1;
    if (mines) { this.mineCount = mines.length; this._place(mines); }
    else { this.mineCount = mineCount; this.generated = false; }
  }
  get safeTotal() { return this.total - this.mineCount; }
  neighbors(i) {
    const r = (i / this.cols) | 0, c = i % this.cols, out = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && cc >= 0 && rr < this.rows && cc < this.cols) out.push(rr * this.cols + cc);
    }
    return out;
  }
  _place(mines) {
    for (const m of mines) this.mine[m] = 1;
    for (let i = 0; i < this.total; i++) {
      let n = 0; for (const j of this.neighbors(i)) n += this.mine[j];
      this.adj[i] = n;
    }
    this.generated = true;
  }
  _generate(safe) {
    const excl = new Set([safe]);
    if (this.total - this.mineCount >= 9) for (const j of this.neighbors(safe)) excl.add(j);
    const cand = [];
    for (let i = 0; i < this.total; i++) if (!excl.has(i)) cand.push(i);
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    this._place(cand.slice(0, this.mineCount));
  }
  /** Descubre una celda. Devuelve lista de índices cambiados. */
  reveal(i) {
    if (this.state === 'won' || this.state === 'lost') return [];
    if (this.open[i] || this.flag[i]) return [];
    if (!this.generated) this._generate(i);
    if (this.state === 'ready') this.state = 'playing';
    if (this.mine[i]) { this.open[i] = 1; this.boomAt = i; this.state = 'lost'; return [i]; }
    const changed = [], stack = [i];
    while (stack.length) {
      const k = stack.pop();
      if (this.open[k] || this.flag[k] || this.mine[k]) continue;
      this.open[k] = 1; this.revealed++; changed.push(k);
      if (this.adj[k] === 0) for (const j of this.neighbors(k)) if (!this.open[j]) stack.push(j);
    }
    if (this.revealed === this.safeTotal) this.state = 'won';
    return changed;
  }
  /** Toque sobre un número: si las banderas alrededor coinciden, descubre los vecinos. */
  chord(i) {
    if (!this.open[i] || this.adj[i] === 0 || this.state !== 'playing') return [];
    const nb = this.neighbors(i);
    let f = 0; for (const j of nb) f += this.flag[j];
    if (f !== this.adj[i]) return [];
    let changed = [];
    for (const j of nb) {
      if (!this.open[j] && !this.flag[j]) {
        changed = changed.concat(this.reveal(j));
        if (this.state === 'lost') break;
      }
    }
    return changed;
  }
  toggleFlag(i) {
    if (this.open[i] || this.state === 'won' || this.state === 'lost') return false;
    this.flag[i] ^= 1; this.flags += this.flag[i] ? 1 : -1;
    return true;
  }
  serialize() {
    const o = [], f = [];
    for (let i = 0; i < this.total; i++) { if (this.open[i] && !this.mine[i]) o.push(i); if (this.flag[i]) f.push(i); }
    return { o, f };
  }
  restore(s) {
    for (const i of s.f || []) if (!this.flag[i]) { this.flag[i] = 1; this.flags++; }
    for (const i of s.o || []) if (!this.open[i] && !this.mine[i]) { this.open[i] = 1; this.revealed++; }
    if (this.revealed > 0 && this.state === 'ready') this.state = 'playing';
    if (this.revealed === this.safeTotal) this.state = 'won';
  }
}

class BoardView {
  /**
   * @param {HTMLElement} el contenedor del tablero
   * @param {HTMLElement} wrap contenedor con scroll
   * @param {object} handlers { onReveal(i), onFlag(i) }
   */
  constructor(el, wrap, handlers) {
    this.el = el; this.wrap = wrap; this.h = handlers;
    this.board = null; this.cells = [];
    this.enabled = true; this.flagMode = false;
    this.zoom = 1;
    this._bindInput();
  }
  setBoard(board) {
    this.board = board;
    const el = this.el;
    el.innerHTML = '';
    el.style.gridTemplateColumns = `repeat(${board.cols}, var(--cs))`;
    const frag = document.createDocumentFragment();
    this.cells = new Array(board.total);
    for (let i = 0; i < board.total; i++) {
      const d = document.createElement('div');
      d.className = 'cell'; d.dataset.i = i;
      this.cells[i] = d; frag.appendChild(d);
    }
    el.appendChild(frag);
    this.fit();
  }
  fit() {
    if (!this.board) return;
    const w = this.wrap.clientWidth - 16, h = this.wrap.clientHeight - 16;
    const gap = 2;
    const byW = Math.floor((w - gap * (this.board.cols - 1)) / this.board.cols);
    const byH = Math.floor((h - gap * (this.board.rows - 1)) / this.board.rows);
    let base = Math.min(byW, byH > 22 ? byH : byW, 44);
    base = Math.max(base, 22);
    const cs = Math.round(Math.max(14, Math.min(80, base * this.zoom)));
    document.documentElement.style.setProperty('--cs', cs + 'px');
  }
  zoomBy(f) { this.zoom = Math.max(0.5, Math.min(3, this.zoom * f)); this.fit(); }
  update(indices) {
    const b = this.board;
    const list = indices || [...Array(b.total).keys()];
    for (const i of list) this._paint(i);
  }
  _paint(i) {
    const b = this.board, d = this.cells[i];
    if (!d) return;
    let cls = 'cell';
    let txt = '';
    if (b.open[i]) {
      if (b.mine[i]) cls += ' mine' + (i === b.boomAt ? ' boom' : '');
      else { cls += ' open'; if (b.adj[i]) { txt = b.adj[i]; cls += ' n' + b.adj[i]; } }
    } else if (b.flag[i]) {
      cls += ' flag';
      if (b.state === 'lost' && !b.mine[i]) cls += ' wrong';
    } else if ((b.state === 'lost' || b.showMines) && b.mine[i]) {
      cls += ' mine';
    }
    if (d.className !== cls) d.className = cls;
    if (d.textContent !== String(txt)) d.textContent = txt;
  }
  /** Al ganar se marcan todas las minas con bandera. */
  flagAllMines() {
    const b = this.board;
    for (let i = 0; i < b.total; i++) if (b.mine[i] && !b.flag[i]) { b.flag[i] = 1; b.flags++; }
    this.update();
  }
  _bindInput() {
    const LONG = 380, MOVE = 12;
    let t = null, start = null, idx = -1, fired = false, pid = null;
    const cellFrom = (e) => {
      const c = e.target.closest && e.target.closest('.cell');
      return c ? +c.dataset.i : -1;
    };
    const clear = () => {
      if (t) { clearTimeout(t); t = null; }
      if (idx >= 0 && this.cells[idx]) this.cells[idx].classList.remove('press');
    };
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.el.addEventListener('pointerdown', (e) => {
      if (!this.enabled || !this.board) return;
      const i = cellFrom(e);
      if (i < 0) return;
      if (e.pointerType === 'mouse' && e.button === 2) { this._secondary(i); return; }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      clear();
      idx = i; fired = false; pid = e.pointerId;
      start = { x: e.clientX, y: e.clientY };
      this.cells[i].classList.add('press');
      t = setTimeout(() => {
        t = null; fired = true;
        if (this.cells[idx]) this.cells[idx].classList.remove('press');
        this._secondary(idx);
      }, LONG);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid || !start) return;
      if (Math.abs(e.clientX - start.x) > MOVE || Math.abs(e.clientY - start.y) > MOVE) { clear(); idx = -1; start = null; }
    });
    const end = (e, cancel) => {
      if (e.pointerId !== pid) return;
      const i = idx;
      clear();
      if (!cancel && !fired && i >= 0 && start && this.enabled) this._primary(i);
      idx = -1; start = null; pid = null;
    };
    this.el.addEventListener('pointerup', (e) => end(e, false));
    this.el.addEventListener('pointercancel', (e) => end(e, true));
    this.el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') end(e, true); });
  }
  _primary(i) {
    if (this.flagMode && !this.board.open[i]) this.h.onFlag(i); else this.h.onReveal(i);
  }
  _secondary(i) {
    if (this.flagMode) this.h.onReveal(i); else this.h.onFlag(i);
  }
}

function fmtTime(ms, tenths = true) {
  if (ms == null || ms < 0) return '—';
  const total = Math.floor(ms / 100);
  const d = total % 10, s = Math.floor(total / 10) % 60, m = Math.floor(total / 600);
  return `${m}:${String(s).padStart(2, '0')}` + (tenths ? `.${d}` : '');
}
function fmtTimeMs(ms) {
  if (ms == null || ms < 0) return '—';
  const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000);
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
