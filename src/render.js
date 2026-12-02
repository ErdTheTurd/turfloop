import { ARENA, CONFIG } from "./config.js";

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d", { alpha: false }));
    this.dpr = 1;
    this.viewW = 0;
    this.viewH = 0;
    this.cell = 14;
    this.camX = 0;
    this.camY = 0;
    this.targetCamX = 0;
    this.targetCamY = 0;
    /** @type {OffscreenCanvas|HTMLCanvasElement|null} */
    this.terrain = null;
    /** @type {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D|null} */
    this.terrainCtx = null;
    this.terrainDirty = true;
    this._ownerCache = null;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.canvas.width = Math.floor(this.viewW * dpr);
    this.canvas.height = Math.floor(this.viewH * dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.viewH}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Fit a comfortable neighborhood; keep cells crisp-ish
    const fit = Math.min(this.viewW, this.viewH) / 28;
    this.cell = Math.max(10, Math.min(22, fit));
    this.ensureTerrain();
    this.terrainDirty = true;
  }

  ensureTerrain() {
    const w = Math.ceil(CONFIG.cols * this.cell);
    const h = Math.ceil(CONFIG.rows * this.cell);
    if (
      this.terrain &&
      this.terrain.width === w &&
      this.terrain.height === h
    ) {
      return;
    }
    if (typeof OffscreenCanvas !== "undefined") {
      this.terrain = new OffscreenCanvas(w, h);
    } else {
      this.terrain = document.createElement("canvas");
      this.terrain.width = w;
      this.terrain.height = h;
    }
    this.terrainCtx = this.terrain.getContext("2d", { alpha: false });
    this._ownerCache = new Uint8Array(CONFIG.cols * CONFIG.rows);
    this.terrainDirty = true;
  }

  /**
   * @param {import('./grid.js').Grid} grid
   * @param {Map<number, string>} colorById
   */
  rebuildTerrain(grid, colorById) {
    this.ensureTerrain();
    const ctx = this.terrainCtx;
    const cell = this.cell;
    if (!ctx) return;

    ctx.fillStyle = ARENA.empty;
    ctx.fillRect(0, 0, CONFIG.cols * cell, CONFIG.rows * cell);

    // checker subtlety without per-cell style thrash
    ctx.fillStyle = ARENA.emptyAlt;
    for (let y = 0; y < CONFIG.rows; y++) {
      for (let x = 0; x < CONFIG.cols; x++) {
        if (((x + y) & 1) === 0) continue;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }

    // owned cells
    for (let y = 0; y < CONFIG.rows; y++) {
      for (let x = 0; x < CONFIG.cols; x++) {
        const id = grid.get(x, y);
        if (!id) continue;
        const color = colorById.get(id);
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }

    // soft grid
    ctx.strokeStyle = ARENA.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= CONFIG.cols; x++) {
      ctx.moveTo(x * cell + 0.5, 0);
      ctx.lineTo(x * cell + 0.5, CONFIG.rows * cell);
    }
    for (let y = 0; y <= CONFIG.rows; y++) {
      ctx.moveTo(0, y * cell + 0.5);
      ctx.lineTo(CONFIG.cols * cell, y * cell + 0.5);
    }
    ctx.stroke();

    if (this._ownerCache) this._ownerCache.set(grid.owner);
    this.terrainDirty = false;
  }

  /**
   * Incremental dirty update when few cells change — falls back to full rebuild.
   * @param {import('./grid.js').Grid} grid
   * @param {Map<number, string>} colorById
   */
  syncTerrain(grid, colorById) {
    if (!this.terrainCtx || !this._ownerCache || this.terrainDirty) {
      this.rebuildTerrain(grid, colorById);
      return;
    }
    const cell = this.cell;
    const ctx = this.terrainCtx;
    const cache = this._ownerCache;
    const owner = grid.owner;
    let dirty = 0;
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] === cache[i]) continue;
      dirty++;
      if (dirty > 180) {
        this.rebuildTerrain(grid, colorById);
        return;
      }
      const x = i % CONFIG.cols;
      const y = (i / CONFIG.cols) | 0;
      const id = owner[i];
      if (!id) {
        ctx.fillStyle = ((x + y) & 1) === 0 ? ARENA.empty : ARENA.emptyAlt;
      } else {
        ctx.fillStyle = colorById.get(id) || ARENA.empty;
      }
      // Fill without per-cell stroke — avoids seam artifacts
      ctx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5);
      cache[i] = id;
    }
  }

  /**
   * @param {number} focusX
   * @param {number} focusY
   * @param {boolean} instant
   */
  follow(focusX, focusY, instant = false) {
    const cell = this.cell;
    this.targetCamX = focusX * cell + cell / 2 - this.viewW / 2;
    this.targetCamY = focusY * cell + cell / 2 - this.viewH / 2;
    const maxX = CONFIG.cols * cell - this.viewW;
    const maxY = CONFIG.rows * cell - this.viewH;
    this.targetCamX = clamp(this.targetCamX, Math.min(0, maxX), Math.max(0, maxX));
    this.targetCamY = clamp(this.targetCamY, Math.min(0, maxY), Math.max(0, maxY));
    const dx = this.targetCamX - this.camX;
    const dy = this.targetCamY - this.camY;
    // Snap on huge deltas (resize / focus changes) so the view never "tears" away
    if (instant || Math.hypot(dx, dy) > Math.max(this.viewW, this.viewH) * 0.4) {
      this.camX = this.targetCamX;
      this.camY = this.targetCamY;
    } else {
      const t = CONFIG.cameraLerp;
      this.camX += dx * t;
      this.camY += dy * t;
    }
  }

  /**
   * @param {object} args
   * @param {import('./grid.js').Grid} args.grid
   * @param {import('./player.js').Player[]} args.players
   * @param {Map<number,string>} args.fillById
   * @param {import('./effects.js').Effects} args.effects
   * @param {import('./player.js').Player|null} args.focus
   * @param {number} [args.edgeDist]
   */
  draw({ grid, players, fillById, effects, focus, edgeDist = 99 }) {
    const ctx = this.ctx;
    const cell = this.cell;
    const aw = CONFIG.cols * cell;
    const ah = CONFIG.rows * cell;

    ctx.fillStyle = ARENA.outside;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    this.syncTerrain(grid, fillById);

    ctx.save();
    ctx.translate(-this.camX, -this.camY);

    // Outer wall frame — clearly marks the lethal boundary
    const wall = Math.max(10, cell * 0.85);
    ctx.fillStyle = "#151b24";
    ctx.fillRect(-wall, -wall, aw + wall * 2, wall);
    ctx.fillRect(-wall, ah, aw + wall * 2, wall);
    ctx.fillRect(-wall, 0, wall, ah);
    ctx.fillRect(aw, 0, wall, ah);

    if (this.terrain) {
      ctx.drawImage(this.terrain, 0, 0);
    }

    // Inner lip
    ctx.strokeStyle = ARENA.borderInner;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, aw - 4, ah - 4);
    ctx.strokeStyle = ARENA.border;
    ctx.lineWidth = 6;
    ctx.strokeRect(-2, -2, aw + 4, ah + 4);

    // Approach warning bands
    if (focus && focus.alive && edgeDist <= CONFIG.edgeWarnCells) {
      const pulse = 0.28 + 0.22 * Math.sin(performance.now() * 0.01);
      ctx.fillStyle = `rgba(224, 169, 59, ${pulse.toFixed(2)})`;
      const band = cell * 1.15;
      if (focus.x <= CONFIG.edgeWarnCells) ctx.fillRect(0, 0, band, ah);
      if (focus.x >= CONFIG.cols - 1 - CONFIG.edgeWarnCells) ctx.fillRect(aw - band, 0, band, ah);
      if (focus.y <= CONFIG.edgeWarnCells) ctx.fillRect(0, 0, aw, band);
      if (focus.y >= CONFIG.rows - 1 - CONFIG.edgeWarnCells) ctx.fillRect(0, ah - band, aw, band);
    }

    // Fill sweep overlays
    for (let i = 0; i < effects.fills.length; i++) {
      const f = effects.fills[i];
      if (!f.active) continue;
      const p = Math.min(1, f.t / f.duration);
      ctx.globalAlpha = 0.35 * (1 - p);
      ctx.fillStyle = "#ffffff";
      const count = Math.floor(f.cells.length * Math.min(1, p * 1.25));
      for (let c = 0; c < count; c++) {
        const cellPos = f.cells[c];
        ctx.fillRect(cellPos.x * cell, cellPos.y * cell, cell, cell);
      }
      ctx.globalAlpha = 1;
    }

    // Trails
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.alive || !p.trail.length) continue;
      ctx.fillStyle = p.skin.trail;
      for (let t = 0; t < p.trail.length; t++) {
        const c = p.trail[t];
        const pulse = effects.reduced
          ? 0.9
          : 0.75 + 0.25 * Math.sin((t + performance.now() * 0.01) * 0.35);
        ctx.globalAlpha = pulse;
        const pad = cell * 0.12;
        ctx.fillRect(c.x * cell + pad, c.y * cell + pad, cell - pad * 2, cell - pad * 2);
      }
      ctx.globalAlpha = 1;
    }

    // Heads
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.alive) continue;
      const x = p.x * cell;
      const y = p.y * cell;
      const inset = cell * 0.08;
      ctx.fillStyle = p.skin.head;
      ctx.fillRect(x + inset, y + inset, cell - inset * 2, cell - inset * 2);
      // direction notch
      ctx.fillStyle = "#f4f7fa";
      const n = cell * 0.18;
      const cx = x + cell / 2;
      const cy = y + cell / 2;
      ctx.fillRect(cx + p.dir.x * cell * 0.22 - n / 2, cy + p.dir.y * cell * 0.22 - n / 2, n, n);

      if (p.graceTicks > 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x - 2, y - 2, cell + 4, cell + 4);
      } else if (p === focus) {
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }

    // Particles
    for (let i = 0; i < effects.bursts.length; i++) {
      const p = effects.bursts[i];
      if (!p.active) continue;
      const a = 1 - p.life / p.max;
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      const s = p.size * a;
      ctx.fillRect(p.x * cell - s / 2, p.y * cell - s / 2, s, s);
    }
    ctx.globalAlpha = 1;

    // Score pops
    ctx.font = `700 ${Math.max(12, cell * 0.7)}px Outfit, sans-serif`;
    ctx.textAlign = "center";
    for (let i = 0; i < effects.pops.length; i++) {
      const p = effects.pops[i];
      if (!p.active) continue;
      const u = p.t / p.duration;
      ctx.globalAlpha = 1 - u;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x * cell, (p.y - u * 1.6) * cell);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
