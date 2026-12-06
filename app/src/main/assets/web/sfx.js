'use strict';
/* Efectos de sonido sintetizados con Web Audio (sin archivos de audio). */
const Sfx = {
  ctx: null, master: null,
  on: true,
  init(enabled) {
    this.on = enabled;
    const unlock = () => { this._ctx(); if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); };
    ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  },
  _ctx() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  },
  _tone(freq, dur, { type = 'sine', vol = 0.3, at = 0, to = null, attack = 0.005 } = {}) {
    const c = this.ctx, t = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },
  _noise(dur, { vol = 0.6, at = 0, from = 4000, to = 120, q = 0.7 } = {}) {
    const c = this.ctx, t = c.currentTime + at;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.6);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = q;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t);
  },
  play(name) {
    if (!this.on || !this._ctx()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    try {
      switch (name) {
        case 'click': this._tone(900, 0.05, { type: 'triangle', vol: 0.18 }); break;
        case 'cascade':
          for (let k = 0; k < 4; k++) this._tone(600 + k * 180, 0.07, { type: 'triangle', vol: 0.12, at: k * 0.03 });
          break;
        case 'flag': this._tone(520, 0.09, { type: 'square', vol: 0.08, to: 880 }); this._tone(1040, 0.05, { type: 'sine', vol: 0.1, at: 0.06 }); break;
        case 'unflag': this._tone(760, 0.09, { type: 'square', vol: 0.07, to: 420 }); break;
        case 'boom':
          this._noise(1.1, { vol: 0.9, from: 2500, to: 60 });
          this._tone(140, 0.7, { type: 'sine', vol: 0.6, to: 35 });
          this._noise(0.25, { vol: 0.5, from: 6000, to: 800, at: 0.02 });
          break;
        case 'win':
          [523, 659, 784, 1047].forEach((f, k) => this._tone(f, 0.22, { type: 'triangle', vol: 0.22, at: k * 0.11 }));
          this._tone(1319, 0.5, { type: 'sine', vol: 0.18, at: 0.46 });
          break;
        case 'lose':
          [440, 370, 311, 262].forEach((f, k) => this._tone(f, 0.25, { type: 'sawtooth', vol: 0.08, at: k * 0.16 }));
          break;
        case 'start':
          this._tone(660, 0.12, { type: 'square', vol: 0.08 }); this._tone(660, 0.12, { type: 'square', vol: 0.08, at: 0.2 });
          this._tone(990, 0.3, { type: 'square', vol: 0.1, at: 0.4 });
          break;
        case 'pause': this._tone(700, 0.12, { type: 'sine', vol: 0.2, to: 350 }); break;
        case 'resume': this._tone(350, 0.12, { type: 'sine', vol: 0.2, to: 700 }); break;
        case 'tick': this._tone(1200, 0.04, { type: 'square', vol: 0.06 }); break;
        case 'ding': this._tone(1568, 0.25, { type: 'sine', vol: 0.15 }); this._tone(2093, 0.35, { type: 'sine', vol: 0.12, at: 0.08 }); break;
        case 'join': this._tone(880, 0.08, { type: 'sine', vol: 0.12 }); this._tone(1175, 0.12, { type: 'sine', vol: 0.12, at: 0.08 }); break;
        case 'end': [784, 659, 523].forEach((f, k) => this._tone(f, 0.2, { type: 'triangle', vol: 0.18, at: k * 0.12 })); break;
      }
    } catch (e) {}
  },
};
