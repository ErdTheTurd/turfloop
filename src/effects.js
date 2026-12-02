import { prefersReducedMotion } from "./config.js";

/**
 * Lightweight particle / float text pools — no allocations in steady state.
 */
export class Effects {
  constructor() {
    this.reduced = prefersReducedMotion();
    this.bursts = Array.from({ length: 48 }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      max: 0,
      color: "#fff",
      size: 2,
    }));
    this.fills = Array.from({ length: 12 }, () => ({
      active: false,
      cells: /** @type {Array<{x:number,y:number}>} */ ([]),
      color: "#fff",
      t: 0,
      duration: 0.35,
    }));
    this.pops = Array.from({ length: 16 }, () => ({
      active: false,
      x: 0,
      y: 0,
      text: "",
      color: "#fff",
      t: 0,
      duration: 0.8,
    }));
    this.lasers = Array.from({ length: 10 }, () => ({
      active: false,
      x0: 0,
      y0: 0,
      x1: 0,
      y1: 0,
      color: "#ff8a5c",
      t: 0,
      duration: 0.28,
    }));
    this._burstI = 0;
    this._fillI = 0;
    this._popI = 0;
    this._laserI = 0;
  }

  refreshMotionPref() {
    this.reduced = prefersReducedMotion();
  }

  clear() {
    for (let i = 0; i < this.bursts.length; i++) this.bursts[i].active = false;
    for (let i = 0; i < this.fills.length; i++) {
      this.fills[i].active = false;
      this.fills[i].cells = [];
    }
    for (let i = 0; i < this.pops.length; i++) this.pops[i].active = false;
    for (let i = 0; i < this.lasers.length; i++) this.lasers[i].active = false;
  }

  /**
   * @param {number} x world cell
   * @param {number} y
   * @param {string} color
   */
  knockout(x, y, color) {
    this._burst(x, y, color, 8, 40, 140, 0.35);
  }

  pickupBurst(x, y, color) {
    this._burst(x, y, color, 6, 20, 90, 0.3);
  }

  powerActivate(x, y, color) {
    this._burst(x, y, color, 8, 30, 110, 0.35);
  }

  teleportBurst(x, y, color) {
    this._burst(x, y, color, 10, 50, 160, 0.4);
  }

  laserShot(x0, y0, x1, y1, color = "#ff8a5c") {
    const L = this.lasers[this._laserI++ % this.lasers.length];
    L.active = true;
    L.x0 = x0 + 0.5;
    L.y0 = y0 + 0.5;
    L.x1 = x1 + 0.5;
    L.y1 = y1 + 0.5;
    L.color = color;
    L.t = 0;
    L.duration = this.reduced ? 0.12 : 0.32;
    if (!this.reduced) this._burst(x1, y1, color, 5, 30, 90, 0.25);
  }

  _burst(x, y, color, count, sMin, sMax, life) {
    if (this.reduced) return;
    // Cap live bursts so mid-game stays near 60fps
    let live = 0;
    for (let i = 0; i < this.bursts.length; i++) if (this.bursts[i].active) live++;
    if (live > 36) count = Math.min(count, 3);
    for (let n = 0; n < count; n++) {
      const p = this.bursts[this._burstI++ % this.bursts.length];
      const a = Math.random() * Math.PI * 2;
      const s = sMin + Math.random() * (sMax - sMin);
      p.active = true;
      p.x = x + 0.5;
      p.y = y + 0.5;
      p.vx = Math.cos(a) * s;
      p.vy = Math.sin(a) * s;
      p.life = 0;
      p.max = life + Math.random() * 0.25;
      p.color = color;
      p.size = 2 + Math.random() * 3.5;
    }
  }

  /**
   * @param {Array<{x:number,y:number}>} cells
   * @param {string} color
   */
  fillSweep(cells, color) {
    if (this.reduced || !cells.length) return;
    const f = this.fills[this._fillI++ % this.fills.length];
    f.active = true;
    // Cap cells painted per sweep for GPU/CPU budget
    f.cells = cells.length > 180 ? cells.slice(0, 180) : cells;
    f.color = color;
    f.t = 0;
    f.duration = Math.min(0.7, 0.28 + f.cells.length * 0.0012);
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {string} text
   * @param {string} color
   */
  scorePop(x, y, text, color) {
    if (this.reduced) return;
    const p = this.pops[this._popI++ % this.pops.length];
    p.active = true;
    p.x = x + 0.5;
    p.y = y;
    p.text = text;
    p.color = color;
    p.t = 0;
    p.duration = 0.85;
  }

  /** @param {number} dt seconds */
  update(dt) {
    if (this.reduced) return;
    for (let i = 0; i < this.bursts.length; i++) {
      const p = this.bursts[i];
      if (!p.active) continue;
      p.life += dt;
      p.x += (p.vx * dt) / 60;
      p.y += (p.vy * dt) / 60;
      p.vy += 80 * dt;
      if (p.life >= p.max) p.active = false;
    }
    for (let i = 0; i < this.fills.length; i++) {
      const f = this.fills[i];
      if (!f.active) continue;
      f.t += dt;
      if (f.t >= f.duration) {
        f.active = false;
        f.cells = [];
      }
    }
    for (let i = 0; i < this.pops.length; i++) {
      const p = this.pops[i];
      if (!p.active) continue;
      p.t += dt;
      if (p.t >= p.duration) p.active = false;
    }
    for (let i = 0; i < this.lasers.length; i++) {
      const L = this.lasers[i];
      if (!L.active) continue;
      L.t += dt;
      if (L.t >= L.duration) L.active = false;
    }
  }
}
