'use strict';
/* Interfaz del BuscaMinas: un jugador (app), anfitrión (app) y jugadores invitados (navegador). */

const IS_APP = !!window.BM;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ------------------------------------------------------------ almacenamiento
const Store = {
  raw(k) { try { return IS_APP ? BM.storeGet(k) : localStorage.getItem(k); } catch (e) { return null; } },
  get(k, def) { const v = this.raw(k); if (v == null) return def; try { return JSON.parse(v); } catch (e) { return def; } },
  set(k, v) { const s = v == null ? null : JSON.stringify(v); try { if (IS_APP) BM.storeSet(k, s); else if (s == null) localStorage.removeItem(k); else localStorage.setItem(k, s); } catch (e) {} },
};
function sessionId() {
  // En la app el id es fijo; en el navegador uno por pestaña (se mantiene al recargar).
  if (IS_APP) { let id = Store.get('bm_id'); if (!id) { id = 'h' + Math.random().toString(36).slice(2, 12); Store.set('bm_id', id); } return id; }
  let id = sessionStorage.getItem('bm_id');
  if (!id) { id = 'p' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36); sessionStorage.setItem('bm_id', id); }
  return id;
}
function vibrate(ms) { try { if (IS_APP) BM.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

// ------------------------------------------------------------ UI básica
let currentScreen = null;
function show(id) {
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  currentScreen = id;
  if (id === 'scr-game') setTimeout(() => view.fit(), 0);
  if (id !== 'scr-game') setMax(false);
}
let toastT = null;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hide');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hide'), ms);
}
function modal(html, buttons) {
  return new Promise((resolve) => {
    $('#modal-text').innerHTML = html;
    const box = $('#modal-btns'); box.innerHTML = '';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.textContent = b.label; if (b.cls) el.className = b.cls;
      el.onclick = () => { $('#modal').classList.add('hide'); resolve(b.value); };
      box.appendChild(el);
    }
    $('#modal').classList.remove('hide');
    const inp = $('#modal-text input'); if (inp) setTimeout(() => inp.focus(), 50);
  });
}
const confirmBox = (text, yes = 'Sí', no = 'Cancelar') =>
  modal(esc(text), [{ label: no, value: false, cls: 'alt' }, { label: yes, value: true, cls: 'danger' }]);
async function askName(initial) {
  const ok = await modal(`Tu nombre<input type="text" id="modal-name" maxlength="20" value="${esc(initial || '')}">`,
    [{ label: 'Cancelar', value: false, cls: 'alt' }, { label: 'Guardar', value: true }]);
  if (!ok) return null;
  return ($('#modal-name').value || '').trim().slice(0, 20);
}

// ------------------------------------------------------------ maximizar
let maxOn = false;
function setMax(on) {
  if (maxOn === on) return;
  maxOn = on;
  document.body.classList.toggle('max', on);
  $('#btn-unmax').classList.toggle('hide', !on);
  if (IS_APP) { try { BM.immersive(on); } catch (e) {} }
  else {
    const d = document, el = d.documentElement;
    try {
      if (on && !(d.fullscreenElement || d.webkitFullscreenElement)) {
        const p = (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el, { navigationUI: 'hide' });
        if (p && p.catch) p.catch(() => {});
      } else if (!on && (d.fullscreenElement || d.webkitFullscreenElement)) {
        (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      }
    } catch (e) {}
  }
  setTimeout(() => view.fit(), 250);
}
['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => {
  if (!(document.fullscreenElement || document.webkitFullscreenElement) && maxOn && !IS_APP) setMax(false);
}));
window.addEventListener('resize', () => view.fit());

// ------------------------------------------------------------ vista del tablero
let game = null; // { kind: 'single'|'multi', board, ... }
const view = new BoardView($('#board'), $('#board-wrap'), {
  onReveal: (i) => game && game.onReveal(i),
  onFlag: (i) => game && game.onFlag(i),
});
$('#btn-zoom-in').onclick = () => view.zoomBy(1.2);
$('#btn-zoom-out').onclick = () => view.zoomBy(1 / 1.2);
$('#btn-max').onclick = () => setMax(true);
$('#btn-unmax').onclick = () => setMax(false);
$('#btn-flagmode').onclick = () => {
  view.flagMode = !view.flagMode;
  $('#btn-flagmode').classList.toggle('on', view.flagMode);
  $('#btn-flagmode').textContent = view.flagMode ? '🚩' : '⛏';
  toast(view.flagMode ? 'Modo bandera: tocar pone bandera, mantener descubre' : 'Modo normal: tocar descubre, mantener pone bandera');
};
function setMsg(text, cls) { const m = $('#g-msg'); m.textContent = text || ''; m.className = 'g-msg' + (cls ? ' ' + cls : ''); }
function updateMineCounter() { if (game && game.board) $('#g-mines').textContent = game.board.mineCount - game.board.flags; }

// ============================================================ UN JUGADOR
const Single = {
  cfg: Store.get('bm_single_cfg', { rows: 9, cols: 9, mines: 10 }),
  setupForm() {
    $('#s-rows').value = this.cfg.rows; $('#s-cols').value = this.cfg.cols; $('#s-mines').value = this.cfg.mines;
    this.density();
  },
  density() {
    const r = +$('#s-rows').value || 0, c = +$('#s-cols').value || 0, m = +$('#s-mines').value || 0;
    $('#s-density').textContent = r && c ? `${r * c} casillas · ${Math.round((m / (r * c)) * 100)}% minas` : '';
  },
  readForm() {
    const rows = clamp(+$('#s-rows').value || 9, 5, 60), cols = clamp(+$('#s-cols').value || 9, 5, 60);
    const mines = clamp(+$('#s-mines').value || 10, 1, rows * cols - 9);
    this.cfg = { rows, cols, mines }; Store.set('bm_single_cfg', this.cfg);
    return this.cfg;
  },
  start() {
    const { rows, cols, mines } = this.readForm();
    const board = new Board(rows, cols, mines, null);
    game = {
      kind: 'single', board, t0: 0, tEnd: 0,
      elapsed() { if (!this.t0) return 0; return (this.tEnd || performance.now()) - this.t0; },
      onReveal(i) {
        const b = this.board; if (b.state === 'won' || b.state === 'lost') return;
        const ch = b.open[i] ? b.chord(i) : b.reveal(i);
        if (!ch.length) return;
        if (!this.t0) this.t0 = performance.now();
        view.update(ch);
        if (b.state === 'lost') this.finish(false);
        else if (b.state === 'won') this.finish(true);
        else Sfx.play(ch.length > 1 ? 'cascade' : 'click');
      },
      onFlag(i) {
        if (this.board.toggleFlag(i)) { vibrate(25); Sfx.play(this.board.flag[i] ? 'flag' : 'unflag'); view.update([i]); updateMineCounter(); }
      },
      finish(won) {
        this.tEnd = performance.now();
        const t = Math.round(this.tEnd - this.t0);
        const b = this.board;
        if (won) { view.flagAllMines(); Sfx.play('win'); } else { view.update(); vibrate(300); Sfx.play('boom'); }
        updateMineCounter();
        const list = Store.get('bm_single', []);
        const key = (x) => x.rows === b.rows && x.cols === b.cols && x.mines === b.mineCount && x.won;
        const prevBest = list.filter(key).reduce((a, x) => Math.min(a, x.time), Infinity);
        list.push({ date: Date.now(), rows: b.rows, cols: b.cols, mines: b.mineCount, time: t, won });
        while (list.length > 300) list.shift();
        Store.set('bm_single', list);
        if (won) setMsg(t < prevBest ? `🏆 ¡Nuevo récord! ${fmtTimeMs(t)}` : `🎉 ¡Ganaste! ${fmtTimeMs(t)} (récord ${fmtTimeMs(prevBest)})`, 'win');
        else setMsg('💥 ¡Boom! Perdiste', 'lose');
        $('#btn-single-again').classList.remove('hide');
      },
    };
    view.setBoard(board); view.enabled = true; view.update();
    updateMineCounter(); setMsg('Toca para descubrir · mantén para bandera');
    $('#btn-single-again').classList.add('hide');
    $('#btn-surrender').classList.add('hide');
    $('#g-players').classList.add('hide');
    $('#host-controls').classList.add('hide');
    $('#g-cd-wrap').classList.add('hide');
    $('#pause-overlay').classList.add('hide');
    $('#board-wrap').classList.remove('paused');
    show('scr-game');
  },
};
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
$('#btn-menu-single').onclick = () => { Single.setupForm(); show('scr-single'); };
['#s-rows', '#s-cols', '#s-mines'].forEach((s) => $(s).addEventListener('input', () => Single.density()));
$$('[data-preset]').forEach((b) => b.onclick = () => {
  const [r, c, m] = b.dataset.preset.split(',').map(Number);
  $('#s-rows').value = r; $('#s-cols').value = c; $('#s-mines').value = m; Single.density();
});
$('#btn-single-play').onclick = () => Single.start();
$('#btn-single-again').onclick = () => Single.start();

// ============================================================ MULTIJUGADOR
const STATUS = { idle: 'Listo', playing: 'Jugando', won: 'Ganó 🏁', lost: 'Explotó 💥', surrendered: 'Se rindió 🏳', timeout: 'Sin terminar ⌛', spectator: 'Espectador 👀' };
const MODE = { cuenta: 'Cuenta regresiva', libre: 'Libre', estresado: 'Estresado' };
const MODE_HELP = {
  cuenta: 'Cuando el primero gane, los demás tienen el tiempo indicado para terminar. Luego se define el orden.',
  libre: 'Sin límite de tiempo: la partida termina cuando todos hayan terminado (ganado, explotado o rendido).',
  estresado: '¡La partida termina en cuanto UN jugador gane!',
};
function parseMMSS(s) {
  s = String(s || '').trim().toLowerCase();
  if (s === 'libre') return 'libre';
  const m = s.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return null;
  if (m[2] == null) return (+m[1]) * 60; // un número solo = minutos
  return (+m[1]) * 60 + (+m[2]);
}
function fmtMMSS(sec) { return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; }
function configText(c) {
  if (!c) return '';
  let t = `Tablero ${c.rows}×${c.cols} · ${c.mines} minas · Modo ${MODE[c.mode] || c.mode}`;
  if (c.mode === 'cuenta') t += ` (${fmtMMSS(c.countdown)} tras el primero)`;
  return t;
}

const Net = {
  ws: null, url: '', token: '', myId: sessionId(), isHost: false, state: null, stateAt: 0,
  wanted: false, connected: false, pingT: null, retryT: null,
  connect(url, token) {
    this.url = url; this.token = token || ''; this.wanted = true; this._open();
  },
  _open() {
    clearTimeout(this.retryT);
    let ws;
    try { ws = new WebSocket(this.url); } catch (e) { this._retry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this._dot();
      this.send({ t: 'hello', id: this.myId, name: Store.get('bm_name', '') || '', token: this.token });
      clearInterval(this.pingT); this.pingT = setInterval(() => this.send({ t: 'ping' }), 10000);
    };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } Multi.onMessage(m); };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.connected = false; this._dot(); clearInterval(this.pingT);
      if (this.wanted) { this._retry(); Multi.onDisconnected(); }
    };
    ws.onerror = () => {};
  },
  _retry() { clearTimeout(this.retryT); if (this.wanted) this.retryT = setTimeout(() => this._open(), 1500); },
  _dot() { $('#conn-dot').classList.toggle('on', this.connected); },
  send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); },
  close() {
    this.wanted = false; clearTimeout(this.retryT); clearInterval(this.pingT);
    if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch (e) {} }
    this.connected = false; this.state = null; this.isHost = false;
  },
};

const Multi = {
  hostInfo: null, // {port, ips, mdns, token} en la app
  mg: null, // partida local {gameId, board, ...}
  lastProgressSent: 0, progressT: null,

  me() { return this.st()?.players?.find((p) => p.id === Net.myId); },
  st() { return Net.state; },
  elapsed() {
    const s = this.st(); if (!s) return 0;
    return s.elapsed + (s.phase === 'playing' ? performance.now() - Net.stateAt : 0);
  },
  countdownLeft() {
    const s = this.st(); if (!s || s.countdownLeft == null) return null;
    return Math.max(0, s.countdownLeft - (s.phase === 'playing' ? performance.now() - Net.stateAt : 0));
  },

  // ---------------- anfitrión (app)
  async hostStart() {
    const wanted = Store.get('bm_port', 8080);
    let info;
    try { info = JSON.parse(BM.startServer(wanted, false)); } catch (e) { info = { ok: false, error: String(e) }; }
    if (!info.ok) { toast('No se pudo iniciar el servidor: ' + (info.error || '')); return; }
    if (info.port !== wanted) toast(`El puerto ${wanted} está ocupado; se usa el ${info.port}`, 4000);
    this.hostInfo = info;
    try { BM.keepScreenOn(true); } catch (e) {}
    if (!Store.get('bm_name')) Store.set('bm_name', 'Anfitrión');
    this.renderHostInfo();
    Net.connect(`ws://127.0.0.1:${info.port}/ws`, info.token);
    show('scr-lobby');
    this.renderLobby();
  },
  renderHostInfo() {
    const i = this.hostInfo; if (!i) return;
    let ips = i.ips || [];
    try { ips = JSON.parse(BM.localIps()); } catch (e) {}
    const lines = ips.map((ip) => `<div>${esc(ip)}:${i.port}</div>`);
    if (i.mdns) lines.push(`<div class="small">o ${esc(i.mdns)}:${i.port}</div>`);
    if (!ips.length) lines.unshift('<div class="small">⚠ No hay Wi-Fi. Conéctate a una red o activa el punto de acceso.</div>');
    $('#host-addrs').innerHTML = lines.join('');
    if (document.activeElement !== $('#h-port')) $('#h-port').value = i.port;
    $('#host-mdns-note').textContent = i.mdns
      ? 'El nombre buscaminas.local funciona en iPhone, Mac y PC; en Android usa la IP.'
      : '';
  },
  async changePort() {
    const port = parseInt($('#h-port').value, 10);
    if (!(port >= 1024 && port <= 65535)) { toast('Puerto inválido: usa un número entre 1024 y 65535'); return; }
    if (this.hostInfo && port === this.hostInfo.port) { Store.set('bm_port', port); toast('Ese ya es el puerto actual'); return; }
    const s = this.st();
    if (s && s.phase !== 'lobby' && s.phase !== 'finished') { toast('Cambia el puerto cuando no haya una partida en curso'); return; }
    const others = ((s && s.players) || []).filter((p) => !p.host && p.connected).length;
    if (others && !await confirmBox(`Hay ${others} jugador(es) conectados. Tendrán que entrar con la nueva dirección. ¿Cambiar el puerto?`, 'Cambiar')) return;
    let info;
    try { info = JSON.parse(BM.startServer(port, true)); } catch (e) { info = { ok: false, error: String(e) }; }
    if (!info.ok) { toast(info.error || 'No se pudo usar ese puerto', 4000); $('#h-port').value = this.hostInfo.port; return; }
    Store.set('bm_port', port);
    this.hostInfo = info;
    Net.close();
    Net.connect(`ws://127.0.0.1:${info.port}/ws`, info.token);
    this.renderHostInfo();
    toast(`Sala abierta en el puerto ${info.port}`);
  },
  async hostClose() {
    if (!await confirmBox('¿Cerrar la sala? Todos los jugadores se desconectarán.', 'Cerrar sala')) return;
    Net.close();
    try { BM.stopServer(); BM.keepScreenOn(false); } catch (e) {}
    this.hostInfo = null; this.mg = null; game = null;
    show('scr-menu');
  },
  readConfig() {
    const rows = clamp(+$('#m-rows').value || 16, 5, 60), cols = clamp(+$('#m-cols').value || 16, 5, 60);
    const mines = clamp(+$('#m-mines').value || 40, 1, rows * cols - 9);
    let mode = $('#m-mode').value;
    let cd = parseMMSS($('#m-countdown').value);
    if (cd === 'libre') { mode = 'libre'; $('#m-mode').value = 'libre'; cd = null; }
    const cfg = { rows, cols, mines, mode, hostPlays: $('#m-hostplays').checked };
    if (typeof cd === 'number') cfg.countdown = clamp(cd, 0, 99 * 60 + 59);
    Store.set('bm_multi_cfg', Object.assign({}, cfg, { countdown: cfg.countdown ?? 60 }));
    return cfg;
  },
  fillConfigForm() {
    const c = Store.get('bm_multi_cfg', { rows: 16, cols: 16, mines: 40, mode: 'cuenta', countdown: 60, hostPlays: true });
    $('#m-rows').value = c.rows; $('#m-cols').value = c.cols; $('#m-mines').value = c.mines;
    $('#m-mode').value = c.mode; $('#m-countdown').value = fmtMMSS(c.countdown ?? 60); $('#m-hostplays').checked = c.hostPlays !== false;
    this.modeUi();
  },
  modeUi() {
    const m = $('#m-mode').value;
    $('#m-cd-wrap').classList.toggle('hide', m !== 'cuenta');
    $('#m-mode-help').textContent = MODE_HELP[m] || '';
  },
  sendConfig() { if (Net.isHost) Net.send(Object.assign({ t: 'config' }, this.readConfig())); },

  // ---------------- invitado (navegador)
  join() {
    const name = ($('#j-name').value || '').trim();
    if (!name) { toast('Escribe tu nombre'); $('#j-name').focus(); return; }
    Store.set('bm_name', name);
    sessionStorage.setItem('bm_joined', '1');
    $('#join-status').textContent = 'Conectando…';
    Net.connect(`ws://${location.host}/ws`, '');
    show('scr-lobby');
    this.renderLobby();
  },
  async leave() {
    if (Net.isHost) return this.hostClose();
    const s = this.st();
    const inGame = s && (s.phase === 'playing' || s.phase === 'paused') && this.me()?.status === 'playing';
    if (!await confirmBox(inGame ? '¿Salir de la sala? Se contará como rendirse.' : '¿Salir de la sala?', 'Salir')) return;
    if (inGame && this.mg) Net.send({ t: 'surrender', gameId: this.mg.gameId, revealed: this.mg.board.revealed });
    setTimeout(() => Net.close(), 150);
    sessionStorage.removeItem('bm_joined');
    this.mg = null; game = null;
    show('scr-join');
  },

  // ---------------- mensajes
  onDisconnected() {
    if (currentScreen === 'scr-game' && game && game.kind === 'multi') setMsg('⚠ Conexión perdida, reconectando…', 'lose');
  },
  onMessage(m) {
    switch (m.t) {
      case 'welcome':
        Net.isHost = !!m.host;
        $('#join-status').textContent = '';
        break;
      case 'state':
        this.stateSounds(Net.state, m);
        Net.state = m; Net.stateAt = performance.now();
        this.onState();
        break;
      case 'start':
        this.onStart(m);
        break;
      case 'results':
        this.onResults(m);
        break;
      case 'abandoned':
        toast('El anfitrión abandonó la partida', 3500);
        this.clearLocal(); show('scr-lobby');
        break;
      case 'kicked':
        Net.close(); sessionStorage.removeItem('bm_joined');
        toast('El anfitrión te sacó de la sala', 4000); show('scr-join');
        break;
      case 'error':
        toast(m.msg || 'Error');
        break;
    }
  },
  stateSounds(prev, s) {
    if (!prev) return;
    if (prev.phase === 'playing' && s.phase === 'paused') Sfx.play('pause');
    else if (prev.phase === 'paused' && s.phase === 'playing') Sfx.play('resume');
    if (s.phase === 'lobby' && prev.phase === 'lobby' && s.players.length > prev.players.length) Sfx.play('join');
    if (s.gameId === prev.gameId && (s.phase === 'playing' || s.phase === 'paused')) {
      for (const p of s.players) {
        const q = prev.players.find((x) => x.id === p.id);
        if (p.id !== Net.myId && q && q.status === 'playing' && p.status === 'won') { Sfx.play('ding'); toast(`🏁 ${p.name} terminó en ${fmtTimeMs(p.time)}`); }
      }
    }
  },
  clearLocal() { this.mg = null; if (game && game.kind === 'multi') game = null; Store.set('bm_cur', null); },
  onState() {
    const s = this.st();
    if (s.phase === 'lobby') {
      if (this.mg) this.clearLocal();
      if (currentScreen === 'scr-game' || currentScreen === 'scr-results') show('scr-lobby');
      this.renderLobby();
    } else if (s.phase === 'playing' || s.phase === 'paused') {
      const me = this.me();
      if (me && !me.participant && currentScreen === 'scr-lobby') this.showSpectator();
      if (currentScreen === 'scr-lobby' && this.mg && this.mg.gameId === s.gameId) this.showGame();
      this.renderGame();
    } else if (s.phase === 'finished') {
      this.renderGame();
    }
    if (currentScreen === 'scr-lobby') this.renderLobby();
  },
  onStart(m) {
    const board = new Board(m.rows, m.cols, m.mines.length, m.mines);
    const saved = Store.get('bm_cur', null);
    if (saved && saved.gameId === m.gameId) board.restore(saved.s);
    else { if (m.open >= 0) board.reveal(m.open); Sfx.play('start'); }
    this.mg = { gameId: m.gameId, board, mode: m.mode, localEnd: 0, sentEnd: false };
    if (board.state === 'won') this.mg.sentEnd = false;
    const self = this;
    game = {
      kind: 'multi', board,
      onReveal(i) { self.reveal(i); },
      onFlag(i) { self.flag(i); },
    };
    view.setBoard(board); view.update();
    updateMineCounter(); setMsg('');
    this.showGame();
    this.saveLocal();
    if (board.state === 'won' || board.state === 'lost') this.reportEnd();
    else this.sendProgress();
  },
  showGame() {
    $('#g-players').classList.remove('hide');
    $('#btn-single-again').classList.add('hide');
    show('scr-game');
    this.renderGame();
  },
  showSpectator() {
    game = null; this.mg = null;
    $('#board').innerHTML = '';
    $('#g-players').classList.remove('hide');
    $('#btn-single-again').classList.add('hide');
    show('scr-game');
    setMsg(Net.isHost ? 'Estás supervisando la partida.' : '👀 Partida en curso. Entrarás en la siguiente.');
  },
  canPlay() {
    const s = this.st(), me = this.me();
    return !!(s && this.mg && s.phase === 'playing' && s.gameId === this.mg.gameId && me && me.status === 'playing');
  },
  reveal(i) {
    if (!this.canPlay()) return;
    const b = this.mg.board;
    const ch = b.open[i] ? b.chord(i) : b.reveal(i);
    if (!ch.length) return;
    view.update(ch);
    this.saveLocal();
    if (b.state === 'won' || b.state === 'lost') this.reportEnd();
    else { this.sendProgress(); Sfx.play(ch.length > 1 ? 'cascade' : 'click'); }
  },
  flag(i) {
    if (!this.canPlay()) return;
    if (this.mg.board.toggleFlag(i)) { vibrate(25); Sfx.play(this.mg.board.flag[i] ? 'flag' : 'unflag'); view.update([i]); updateMineCounter(); this.saveLocal(); }
  },
  reportEnd() {
    const mg = this.mg, b = mg.board;
    if (!mg.localEnd) mg.localEnd = this.elapsed();
    if (b.state === 'won') { view.flagAllMines(); Sfx.play('win'); setMsg(`🎉 ¡Terminaste! ${fmtTimeMs(mg.localEnd)}`, 'win'); vibrate(80); Net.send({ t: 'win', gameId: mg.gameId }); }
    else { view.update(); Sfx.play('boom'); setMsg('💥 ¡Boom! Explotaste', 'lose'); vibrate(300); Net.send({ t: 'lose', gameId: mg.gameId, revealed: b.revealed }); }
    updateMineCounter();
    this.renderGame();
  },
  sendProgress() {
    const now = performance.now();
    const go = () => { this.lastProgressSent = performance.now(); this.progressT = null; if (this.mg) Net.send({ t: 'progress', gameId: this.mg.gameId, revealed: this.mg.board.revealed }); };
    if (now - this.lastProgressSent > 300) go();
    else if (!this.progressT) this.progressT = setTimeout(go, 300);
  },
  saveLocal() { if (this.mg) Store.set('bm_cur', { gameId: this.mg.gameId, s: this.mg.board.serialize() }); },
  async surrender() {
    if (!this.mg || !this.me() || this.me().status !== 'playing') return;
    if (!await confirmBox('¿Rendirte? Quedarás fuera de esta partida.', 'Rendirme')) return;
    Net.send({ t: 'surrender', gameId: this.mg.gameId, revealed: this.mg.board.revealed });
    this.mg.board.state = 'lost';
    this.mg.board.showMines = true;
    view.update();
    setMsg('🏳 Te rendiste', 'lose');
    Sfx.play('lose');
  },

  // ---------------- render
  renderLobby() {
    const s = this.st();
    $('#host-info').classList.toggle('hide', !Net.isHost);
    $('#host-config').classList.toggle('hide', !Net.isHost);
    $('#btn-close-room').classList.toggle('hide', !Net.isHost);
    $('#client-config').classList.toggle('hide', Net.isHost || !s);
    if (s) $('#client-config-text').textContent = configText(s.config);
    const notice = s && s.notice;
    $('#lobby-notice').classList.toggle('hide', !notice);
    $('#lobby-notice').textContent = notice || '';
    const players = (s && s.players) || [];
    $('#lobby-count').textContent = players.length;
    $('#lobby-players').innerHTML = players.map((p) => {
      const tags = [p.host ? '<span class="tag">Anfitrión</span>' : '', p.id === Net.myId ? '<span class="tag">Tú</span>' : ''].join('');
      const kick = Net.isHost && !p.host ? `<button class="small-btn alt" data-kick="${esc(p.id)}">✖</button>` : '';
      return `<li class="${p.connected ? '' : 'off'} ${p.id === Net.myId ? 'me' : ''}"><span class="name">${esc(p.name)}</span>${tags}${p.connected ? '' : '<span class="tag">desconectado</span>'}${kick}</li>`;
    }).join('') || '<li class="muted">Conectando…</li>';
  },
  renderGame() {
    const s = this.st(); if (!s) return;
    const me = this.me();
    const safe = s.safeTotal || 1;
    // fichas de jugadores
    const parts = s.players.filter((p) => p.participant);
    $('#g-players').innerHTML = parts.map((p) => {
      const pct = Math.round((p.revealed / safe) * 100);
      const info = p.status === 'playing' ? `${pct}%` : p.status === 'won' ? fmtTimeMs(p.time) : STATUS[p.status] || p.status;
      return `<div class="chip ${p.status} ${p.id === Net.myId ? 'me' : ''}"><div>${esc(p.name)}${p.connected ? '' : ' ⚠'}</div>
        <div class="muted">${p.status === 'won' ? '🏁 ' : ''}${esc(info)}</div><div class="bar2"><i style="width:${pct}%"></i></div></div>`;
    }).join('');
    // controles
    const isHost = Net.isHost, active = s.phase === 'playing' || s.phase === 'paused';
    $('#host-controls').classList.toggle('hide', !isHost || !active);
    $('#btn-pause').classList.toggle('hide', s.phase !== 'playing');
    $('#btn-resume').classList.toggle('hide', s.phase !== 'paused');
    $('#pause-overlay').classList.toggle('hide', s.phase !== 'paused');
    $('#board-wrap').classList.toggle('paused', s.phase === 'paused');
    $('#btn-surrender').classList.toggle('hide', !(active && me && me.participant && me.status === 'playing'));
    $('#g-cd-wrap').classList.toggle('hide', s.countdownLeft == null || !active);
    view.enabled = this.canPlay();
    if (me && this.mg && me.status === 'won' && me.time >= 0) setMsg(`🎉 ¡Terminaste! ${fmtTimeMs(me.time)}`, 'win');
  },
  onResults(r) {
    // Guardar en el historial (una vez por partida)
    const hist = Store.get('bm_multi', []);
    if (!hist.some((h) => h.gameId === r.gameId)) {
      hist.push({ gameId: r.gameId, date: r.date || Date.now(), config: r.config, ranking: r.ranking, myId: Net.myId, host: Net.isHost });
      while (hist.length > 150) hist.shift();
      Store.set('bm_multi', hist);
    }
    Store.set('bm_cur', null);
    $('#res-config').textContent = configText(r.config) + ' · ' + new Date(r.date || Date.now()).toLocaleString();
    $('#res-body').innerHTML = rankingRows(r.ranking, Net.myId);
    $('#btn-new-round').classList.toggle('hide', !Net.isHost);
    $('#res-wait').classList.toggle('hide', Net.isHost);
    this.mg = null; game = null;
    show('scr-results');
    const mine = r.ranking.find((x) => x.id === Net.myId);
    Sfx.play(mine && mine.pos === 1 ? 'win' : 'end');
    if (mine) toast(mine.pos === 1 ? '🥇 ¡Ganaste la partida!' : `Quedaste en el puesto ${mine.pos}`, 3500);
  },
};
function rankingRows(ranking, myId) {
  return ranking.map((x) => {
    const res = x.status === 'won' ? fmtTimeMs(x.time) : `${Math.round((x.progress || 0) * 100)}%`;
    return `<tr class="p${x.pos} ${x.id === myId ? 'me' : ''}"><td>${x.pos}</td><td>${esc(x.name)}</td><td>${esc(STATUS[x.status] || x.status)}</td><td>${res}</td></tr>`;
  }).join('');
}

$('#btn-menu-host').onclick = () => { Multi.fillConfigForm(); Multi.hostStart(); };
$('#btn-join').onclick = () => Multi.join();
$('#j-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') Multi.join(); });
$('#m-mode').addEventListener('change', () => { Multi.modeUi(); Multi.sendConfig(); });
['#m-rows', '#m-cols', '#m-mines', '#m-countdown', '#m-hostplays'].forEach((s) => $(s).addEventListener('change', () => { Multi.modeUi(); Multi.sendConfig(); }));
$$('[data-mpreset]').forEach((b) => b.onclick = () => {
  const [r, c, m] = b.dataset.mpreset.split(',').map(Number);
  $('#m-rows').value = r; $('#m-cols').value = c; $('#m-mines').value = m; Multi.sendConfig();
});
$('#btn-start').onclick = () => {
  const cdRaw = $('#m-countdown').value;
  if ($('#m-mode').value === 'cuenta' && parseMMSS(cdRaw) == null) { toast('Tiempo inválido. Usa mm:ss (ej. 01:30) o escribe "libre"'); return; }
  Net.send(Object.assign({ t: 'start' }, Multi.readConfig()));
};
$('#btn-pause').onclick = () => Net.send({ t: 'pause' });
$('#btn-resume').onclick = () => Net.send({ t: 'resume' });
$('#btn-abandon').onclick = async () => { if (await confirmBox('¿Abandonar la partida para todos? No se guardarán resultados.', 'Abandonar')) Net.send({ t: 'abandon' }); };
$('#btn-surrender').onclick = () => Multi.surrender();
$('#btn-new-round').onclick = () => Net.send({ t: 'lobby' });
$('#btn-close-room').onclick = () => Multi.hostClose();
$('#btn-port').onclick = () => Multi.changePort();
$('#h-port').addEventListener('keydown', (e) => { if (e.key === 'Enter') Multi.changePort(); });
$('#lobby-players').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-kick]'); if (!b) return;
  if (await confirmBox('¿Sacar a este jugador de la sala?', 'Sacar')) Net.send({ t: 'kick', id: b.dataset.kick });
});
$('#btn-rename').onclick = async () => {
  const n = await askName(Store.get('bm_name', ''));
  if (n) { Store.set('bm_name', n); Net.send({ t: 'name', name: n }); }
};

// ------------------------------------------------------------ navegación
function home() { show(IS_APP ? 'scr-menu' : 'scr-join'); }
$$('[data-back]').forEach((b) => b.onclick = () => home());
$$('[data-leave]').forEach((b) => b.onclick = () => {
  if (Net.isHost && currentScreen === 'scr-results') { show('scr-lobby'); Multi.renderLobby(); return; }
  Multi.leave();
});
$('#btn-game-back').onclick = async () => {
  if (!game || game.kind === 'single') {
    if (game && game.kind === 'single' && game.board.state === 'playing' && !await confirmBox('¿Salir de la partida?', 'Salir')) return;
    if (!game || game.kind === 'single') { game = null; show('scr-single'); return; }
  }
  if (Net.isHost) {
    const s = Multi.st();
    if (s && (s.phase === 'playing' || s.phase === 'paused')) {
      if (await confirmBox('¿Abandonar la partida para todos?', 'Abandonar')) Net.send({ t: 'abandon' });
      return;
    }
    show('scr-lobby');
    return;
  }
  Multi.leave();
};
window.onAndroidBack = () => {
  if (!$('#modal').classList.contains('hide')) { $('#modal').classList.add('hide'); return true; }
  if (maxOn) { setMax(false); return true; }
  if (currentScreen === 'scr-menu') return false;
  const scr = document.getElementById(currentScreen);
  const btn = scr && (scr.querySelector('[data-back],[data-leave],[data-themes-back]') || (currentScreen === 'scr-game' && $('#btn-game-back')));
  if (btn) btn.click(); else home();
  return true;
};

// ------------------------------------------------------------ sonido
function updateSoundBtn() { $('#btn-sound').textContent = Sfx.on ? '🔊' : '🔇'; }
$('#btn-sound').onclick = () => {
  Sfx.on = !Sfx.on; Store.set('bm_sound', Sfx.on); updateSoundBtn();
  toast(Sfx.on ? 'Sonido activado' : 'Sonido desactivado', 1200);
  if (Sfx.on) Sfx.play('flag');
};

// ------------------------------------------------------------ temas
const THEMES = [
  ['clasico', 'Clásico'], ['retro', 'Gris retro'], ['bosque', 'Bosque'], ['oceano', 'Océano'],
  ['atardecer', 'Atardecer'], ['neon', 'Neón'], ['dulce', 'Dulce'], ['madera', 'Madera'],
  ['desierto', 'Desierto'], ['hielo', 'Hielo'], ['lava', 'Lava'], ['espacio', 'Espacio'],
  ['menta', 'Menta'], ['cuaderno', 'Cuaderno'], ['terminal', 'Terminal'], ['uva', 'Uva'],
];
function applyTheme(id) {
  if (!THEMES.some((t) => t[0] === id)) id = 'clasico';
  document.body.dataset.theme = id;
  const bg = getComputedStyle(document.body).getPropertyValue('--panel').trim();
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta && bg) meta.setAttribute('content', bg);
}
let themesReturn = null;
function openThemes() {
  themesReturn = currentScreen;
  const cur = document.body.dataset.theme;
  $('#themes-grid').innerHTML = THEMES.map(([id, name]) =>
    `<div class="swatch ${id === cur ? 'sel' : ''}" data-theme="${id}" data-pick="${id}">
       <div class="sw-name">${esc(name)}</div>
       <div class="sw-cells">${['', 'open n1', 'open n2', 'flag', 'open', 'open n3', '', 'open n4'].map((c, k) =>
         `<div class="cell ${c}">${c.includes(' n') ? c.slice(-1) : ''}</div>`).join('')}</div>
       <div class="sw-btn"></div></div>`).join('');
  show('scr-themes');
}
$('#themes-grid').addEventListener('click', (e) => {
  const sw = e.target.closest('[data-pick]'); if (!sw) return;
  Store.set('bm_theme', sw.dataset.pick); applyTheme(sw.dataset.pick);
  $$('#themes-grid .swatch').forEach((x) => x.classList.toggle('sel', x === sw));
});
$('[data-themes-back]').onclick = () => show(themesReturn || (IS_APP ? 'scr-menu' : 'scr-join'));
$('#btn-menu-themes').onclick = openThemes;
$('#btn-join-themes').onclick = openThemes;

// ------------------------------------------------------------ instalar (navegador)
let installEvt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
window.addEventListener('appinstalled', () => { $('#btn-install').classList.add('hide'); toast('¡Instalado!'); });
async function doInstall() {
  if (installEvt) {
    installEvt.prompt();
    try { await installEvt.userChoice; } catch (e) {}
    installEvt = null;
    return;
  }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
  const android = /Android/i.test(ua);
  let steps;
  if (ios) steps = ['Abre esta página en <b>Safari</b>.', 'Toca el botón <b>Compartir</b> (cuadro con flecha ↑).', 'Elige <b>Agregar a inicio</b> y luego <b>Agregar</b>.'];
  else if (android) steps = ['Toca el menú <b>⋮</b> del navegador (arriba a la derecha).', 'Elige <b>Agregar a la pantalla principal</b> (o <b>Instalar app</b>).', 'Confirma con <b>Agregar</b>.'];
  else steps = ['En Chrome/Edge: menú <b>⋮</b> → <b>Guardar y compartir</b> → <b>Crear acceso directo</b> (marca "Abrir como ventana").', 'En Safari (Mac): menú <b>Archivo</b> → <b>Agregar al Dock</b>.'];
  await modal(`<b>Instalar BuscaMinas</b><ol class="steps">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>
    <div class="muted small">Se crea un acceso directo a <b>${esc(location.host)}</b>. Si el anfitrión cambia de red o de IP, habrá que entrar con la nueva dirección.</div>`,
    [{ label: 'Entendido', value: true }]);
}
$('#btn-install').onclick = doInstall;
if (!IS_APP && !isStandalone()) $('#btn-install').classList.remove('hide');
if (!IS_APP && 'serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});

// ------------------------------------------------------------ puntajes
let scoresTab = 'single';
function renderScores() {
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === scoresTab));
  const body = $('#scores-body');
  if (scoresTab === 'single') {
    const list = Store.get('bm_single', []);
    if (!list.length) { body.innerHTML = '<div class="card muted">Todavía no hay partidas de un jugador.</div>'; return; }
    const groups = {};
    for (const x of list) {
      const k = `${x.rows}×${x.cols} · ${x.mines} minas`;
      const g = groups[k] || (groups[k] = { played: 0, wins: 0, best: Infinity, last: 0 });
      g.played++; g.last = Math.max(g.last, x.date);
      if (x.won) { g.wins++; g.best = Math.min(g.best, x.time); }
    }
    const rows = Object.entries(groups).sort((a, b) => b[1].last - a[1].last).map(([k, g]) =>
      `<tr><td>${esc(k)}</td><td>${g.wins}/${g.played}</td><td>${g.best === Infinity ? '—' : fmtTimeMs(g.best)}</td></tr>`).join('');
    const recent = list.slice(-20).reverse().map((x) =>
      `<tr><td>${new Date(x.date).toLocaleString()}</td><td>${x.rows}×${x.cols}·${x.mines}</td><td>${x.won ? fmtTimeMs(x.time) : '💥'}</td></tr>`).join('');
    body.innerHTML = `<div class="card"><h3>Mejores tiempos</h3><table class="ranking"><thead><tr><th>Tablero</th><th>Ganadas</th><th>Récord</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="card"><h3>Últimas partidas</h3><table class="ranking"><thead><tr><th>Fecha</th><th>Tablero</th><th>Tiempo</th></tr></thead><tbody>${recent}</tbody></table></div>`;
  } else {
    const hist = Store.get('bm_multi', []);
    if (!hist.length) { body.innerHTML = '<div class="card muted">Todavía no hay partidas multijugador.</div>'; return; }
    const wins = hist.filter((h) => h.ranking.find((x) => x.id === h.myId)?.pos === 1).length;
    body.innerHTML = `<div class="card">Partidas: ${hist.length} · Ganadas: ${wins}</div>` + hist.slice().reverse().map((h) =>
      `<div class="card score-group"><div class="muted small">${new Date(h.date).toLocaleString()} · ${esc(configText(h.config))}</div>
       <table class="ranking"><tbody>${rankingRows(h.ranking, h.myId)}</tbody></table></div>`).join('');
  }
}
$$('.tabs button').forEach((b) => b.onclick = () => { scoresTab = b.dataset.tab; renderScores(); });
$('#btn-menu-scores').onclick = () => { renderScores(); show('scr-scores'); };
$('#btn-join-scores').onclick = () => { renderScores(); show('scr-scores'); };
$('#btn-clear-scores').onclick = async () => {
  if (!await confirmBox(scoresTab === 'single' ? '¿Borrar los puntajes de un jugador?' : '¿Borrar el historial multijugador?', 'Borrar')) return;
  Store.set(scoresTab === 'single' ? 'bm_single' : 'bm_multi', []);
  renderScores();
};

// ------------------------------------------------------------ reloj
let lastTickSec = -1;
setInterval(() => {
  if (currentScreen !== 'scr-game' || !game && !Multi.st()) return;
  let t = 0;
  if (game && game.kind === 'single') t = game.elapsed();
  else {
    const me = Multi.me();
    if (me && me.time >= 0 && me.status !== 'playing') t = me.time;
    else if (Multi.mg && Multi.mg.localEnd) t = Multi.mg.localEnd;
    else t = Multi.elapsed();
    const cd = Multi.countdownLeft();
    if (cd != null) {
      $('#g-cd').textContent = fmtTime(cd, false);
      const sec = Math.ceil(cd / 1000);
      if (sec <= 10 && sec > 0 && sec !== lastTickSec && Multi.st().phase === 'playing') Sfx.play('tick');
      lastTickSec = sec;
    }
  }
  $('#g-time').textContent = fmtTime(t);
}, 100);

// ------------------------------------------------------------ inicio
(function init() {
  applyTheme(Store.get('bm_theme', 'clasico'));
  Sfx.init(Store.get('bm_sound', true) !== false);
  updateSoundBtn();
  if (IS_APP) {
    try { $('#app-version').textContent = 'Versión ' + BM.version(); } catch (e) {}
    show('scr-menu');
  } else {
    $('#j-name').value = Store.get('bm_name', '') || '';
    show('scr-join');
    if (sessionStorage.getItem('bm_joined') && $('#j-name').value) Multi.join();
  }
})();
