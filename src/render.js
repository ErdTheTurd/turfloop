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
    /** Static checker + vignette + grid — rebuilt only on resize */
    /** @type {OffscreenCanvas|HTMLCanvasElement|null} */
    this.baseTerrain = null;
    /** @type {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D|null} */
    this.baseCtx = null;
    this.terrainDirty = true;
    this._ownerCache = null;
    /** Scratch list of dirty cell indices (reused) */
    this._dirtyIdx = [];
    /** @type {Map<number, string>} */
    this._lipById = new Map();
    this._lastViewerId = null;
    /** @type {Map<string, HTMLCanvasElement|OffscreenCanvas>} flat head bodies by color+hat */
    this._headBodies = new Map();
  }

  resize() {
    // Cap DPR — full 2x overdraw is a common mid-range laptop / phone killer
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.dpr = dpr;
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.canvas.width = Math.floor(this.viewW * dpr);
    this.canvas.height = Math.floor(this.viewH * dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.viewH}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Always cover the viewport with arena cells — no empty letterbox bands.
    const cover = Math.max(this.viewW / CONFIG.cols, this.viewH / CONFIG.rows);
    const comfort = Math.min(this.viewW, this.viewH) / 26;
    this.cell = Math.max(cover, Math.min(34, Math.max(11, comfort)));
    this.ensureTerrain();
    this.terrainDirty = true;
  }

  _makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  ensureTerrain() {
    const w = Math.ceil(CONFIG.cols * this.cell);
    const h = Math.ceil(CONFIG.rows * this.cell);
    if (this.terrain && this.terrain.width === w && this.terrain.height === h) return;
    this.terrain = this._makeCanvas(w, h);
    this.terrainCtx = this.terrain.getContext("2d", { alpha: false });
    this.baseTerrain = this._makeCanvas(w, h);
    this.baseCtx = this.baseTerrain.getContext("2d", { alpha: false });
    this._ownerCache = new Uint16Array(CONFIG.cols * CONFIG.rows);
    this._paintBaseLayer();
    this.terrainDirty = true;
  }

  /** Checkerboard + soft vignette + sparse grid — static until resize. */
  _paintBaseLayer() {
    const ctx = this.baseCtx;
    const cell = this.cell;
    if (!ctx) return;
    const aw = CONFIG.cols * cell;
    const ah = CONFIG.rows * cell;
    ctx.fillStyle = ARENA.empty;
    ctx.fillRect(0, 0, aw, ah);
    ctx.fillStyle = ARENA.emptyAlt;
    for (let y = 0; y < CONFIG.rows; y++) {
      for (let x = 0; x < CONFIG.cols; x++) {
        if (((x + y) & 1) === 0) continue;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    const grad = ctx.createRadialGradient(aw * 0.5, ah * 0.45, cell * 4, aw * 0.5, ah * 0.5, aw * 0.72);
    grad.addColorStop(0, "rgba(255,255,255,0.05)");
    grad.addColorStop(1, "rgba(30,40,52,0.08)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, aw, ah);
    ctx.strokeStyle = ARENA.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= CONFIG.cols; x += 2) {
      ctx.moveTo(x * cell + 0.5, 0);
      ctx.lineTo(x * cell + 0.5, ah);
    }
    for (let y = 0; y <= CONFIG.rows; y += 2) {
      ctx.moveTo(0, y * cell + 0.5);
      ctx.lineTo(aw, y * cell + 0.5);
    }
    ctx.stroke();
  }

  /**
   * @param {Map<number, string>} fillById
   * @param {import('./player.js').Player[]} [players]
   */
  setPalette(fillById, players = []) {
    this._lipById.clear();
    for (const [id, fill] of fillById) {
      // Team land shares territoryId 1/2 — never bind lip to personal skin.id
      // (human skin.id === 1 would paint green lips on red team tiles).
      const shared = players.some((p) => p.team && p.territoryId === id);
      if (shared) {
        this._lipById.set(id, darken(fill, 0.28));
      } else {
        const skin = players.find((p) => p.id === id)?.skin;
        this._lipById.set(id, skin?.lip || darken(fill, 0.22));
      }
    }
  }

  /**
   * Full terrain rebuild: stamp base layer, then paint all owned cells.
   * @param {import('./grid.js').Grid} grid
   * @param {Map<number, string>} colorById
   * @param {number|null} [viewerTerritoryId]
   */
  rebuildTerrain(grid, colorById, viewerTerritoryId = null) {
    this.ensureTerrain();
    const ctx = this.terrainCtx;
    const cell = this.cell;
    if (!ctx || !this.baseTerrain) return;
    this._viewerTerritoryId = viewerTerritoryId;
    this._lastViewerId = viewerTerritoryId;

    const aw = CONFIG.cols * cell;
    const ah = CONFIG.rows * cell;
    ctx.drawImage(this.baseTerrain, 0, 0);

    for (let y = 0; y < CONFIG.rows; y++) {
      for (let x = 0; x < CONFIG.cols; x++) {
        const id = grid.visibleOwner(x, y, viewerTerritoryId);
        if (!id) continue;
        const color = colorById.get(id);
        if (!color) continue;
        const idx = grid.idx(x, y);
        const cloaked =
          !!viewerTerritoryId &&
          grid.cloak[idx] === viewerTerritoryId &&
          grid.owner[idx] !== id;
        paintOwnedCell(ctx, x, y, cell, color, this._lipById.get(id) || darken(color, 0.22), cloaked);
      }
    }

    if (this._ownerCache) {
      for (let i = 0; i < grid.owner.length; i++) {
        this._ownerCache[i] = grid.owner[i] | (grid.cloak[i] << 8);
      }
    }
    this.terrainDirty = false;
  }

  /**
   * Patch only dirty cells onto the cached terrain (or full rebuild if too many).
   * @param {import('./grid.js').Grid} grid
   * @param {Map<number, string>} colorById
   */
  syncTerrain(grid, colorById, viewerTerritoryId = null) {
    if (!this.terrainCtx || !this._ownerCache || !this.baseTerrain || this.terrainDirty) {
      this.rebuildTerrain(grid, colorById, viewerTerritoryId);
      return;
    }
    if (this._lastViewerId !== viewerTerritoryId) {
      this.rebuildTerrain(grid, colorById, viewerTerritoryId);
      return;
    }

    const dirty = this._dirtyIdx;
    dirty.length = 0;
    const n = grid.owner.length;
    const cache = this._ownerCache;
    for (let i = 0; i < n; i++) {
      const v = grid.owner[i] | (grid.cloak[i] << 8);
      if (cache[i] !== v) dirty.push(i);
    }
    if (!dirty.length) return;

    // Large claim loops: one full stamp is cheaper than thousands of patches
    if (dirty.length > 220) {
      this.rebuildTerrain(grid, colorById, viewerTerritoryId);
      return;
    }

    const ctx = this.terrainCtx;
    const cell = this.cell;
    const cols = CONFIG.cols;
    for (let d = 0; d < dirty.length; d++) {
      const i = dirty[d];
      const x = i % cols;
      const y = (i / cols) | 0;
      // Restore base checker tile, then re-paint ownership if any
      ctx.drawImage(this.baseTerrain, x * cell, y * cell, cell, cell, x * cell, y * cell, cell, cell);
      cache[i] = grid.owner[i] | (grid.cloak[i] << 8);
      const id = grid.visibleOwner(x, y, viewerTerritoryId);
      if (!id) continue;
      const color = colorById.get(id);
      if (!color) continue;
      const cloaked =
        !!viewerTerritoryId &&
        grid.cloak[i] === viewerTerritoryId &&
        grid.owner[i] !== id;
      paintOwnedCell(ctx, x, y, cell, color, this._lipById.get(id) || darken(color, 0.22), cloaked);
    }
  }

  /**
   * @param {number} focusX
   * @param {number} focusY
   * @param {boolean} instant
   */
  follow(focusX, focusY, instant = false) {
    const cell = this.cell;
    const aw = CONFIG.cols * cell;
    const ah = CONFIG.rows * cell;
    this.targetCamX = focusX * cell + cell / 2 - this.viewW / 2;
    this.targetCamY = focusY * cell + cell / 2 - this.viewH / 2;
    const maxX = aw - this.viewW;
    const maxY = ah - this.viewH;
    this.targetCamX = clamp(this.targetCamX, Math.min(0, maxX), Math.max(0, maxX));
    this.targetCamY = clamp(this.targetCamY, Math.min(0, maxY), Math.max(0, maxY));
    const dx = this.targetCamX - this.camX;
    const dy = this.targetCamY - this.camY;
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
  draw({
    grid,
    players,
    fillById,
    effects,
    focus,
    edgeDist = 99,
    pickups = [],
    teleportAim = false,
    mode = "individual",
    structures = [],
    detectorRange = 0,
  }) {
    const ctx = this.ctx;
    const cell = this.cell;
    const aw = CONFIG.cols * cell;
    const ah = CONFIG.rows * cell;
    const now = performance.now();
    const viewerId = focus ? focus.territoryId : null;

    const bg = ctx.createLinearGradient(0, 0, this.viewW, this.viewH);
    bg.addColorStop(0, ARENA.outsideHi);
    bg.addColorStop(1, ARENA.outside);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    this.syncTerrain(grid, fillById, viewerId);

    ctx.save();
    ctx.translate(-this.camX, -this.camY);

    // Thick wall frame
    const wall = Math.max(12, cell * 0.9);
    ctx.fillStyle = ARENA.wall;
    ctx.fillRect(-wall, -wall, aw + wall * 2, wall);
    ctx.fillRect(-wall, ah, aw + wall * 2, wall);
    ctx.fillRect(-wall, 0, wall, ah);
    ctx.fillRect(aw, 0, wall, ah);
    ctx.fillStyle = ARENA.wallLip;
    ctx.fillRect(-wall, wall - 3, aw + wall * 2, 3);
    ctx.fillRect(-wall, ah, aw + wall * 2, 3);

    if (this.terrain) ctx.drawImage(this.terrain, 0, 0);

    // Team halves: soft tints + mid-field seam
    if (mode === "team") {
      const mx = ((CONFIG.cols / 2) | 0) * cell;
      ctx.fillStyle = "rgba(199, 82, 69, 0.09)";
      ctx.fillRect(0, 0, mx, ah);
      ctx.fillStyle = "rgba(63, 115, 173, 0.09)";
      ctx.fillRect(mx, 0, aw - mx, ah);
      ctx.strokeStyle = "rgba(40, 52, 64, 0.28)";
      ctx.lineWidth = Math.max(2, cell * 0.12);
      ctx.setLineDash([cell * 0.7, cell * 0.35]);
      ctx.beginPath();
      ctx.moveTo(mx + 0.5, 0);
      ctx.lineTo(mx + 0.5, ah);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = ARENA.borderInner;
    ctx.lineWidth = Math.max(3, cell * 0.18);
    ctx.strokeRect(2, 2, aw - 4, ah - 4);
    ctx.strokeStyle = ARENA.border;
    ctx.lineWidth = Math.max(5, cell * 0.28);
    ctx.strokeRect(-2, -2, aw + 4, ah + 4);

    // Near-edge warning bands on the arena itself
    if (focus && focus.alive && edgeDist <= CONFIG.edgeWarnCells && !effects.reduced) {
      const urgency = 1 - edgeDist / CONFIG.edgeWarnCells;
      const pulse = 0.18 + 0.28 * urgency * (0.55 + 0.45 * Math.sin(now * 0.014));
      ctx.fillStyle = `rgba(224, 169, 59, ${pulse.toFixed(3)})`;
      const band = cell * (1.05 + 0.35 * urgency);
      if (focus.x <= CONFIG.edgeWarnCells) ctx.fillRect(0, 0, band, ah);
      if (focus.x >= CONFIG.cols - 1 - CONFIG.edgeWarnCells) ctx.fillRect(aw - band, 0, band, ah);
      if (focus.y <= CONFIG.edgeWarnCells) ctx.fillRect(0, 0, aw, band);
      if (focus.y >= CONFIG.rows - 1 - CONFIG.edgeWarnCells) ctx.fillRect(0, ah - band, aw, band);
    }

    // Structures (turrets / sentries / walls / mines)
    this._drawStructures(ctx, cell, structures, focus, detectorRange, now, effects.reduced, fillById);

    // Pickups
    for (const pk of pickups) {
      const px = pk.x * cell + cell / 2;
      const py = pk.y * cell + cell / 2;
      const bob = effects.reduced ? 0 : Math.sin(now * 0.006 + pk.id) * cell * 0.08;
      ctx.beginPath();
      ctx.arc(px, py + bob, cell * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = pk.color || "#fff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.stroke();
      ctx.fillStyle = "rgba(20,26,34,0.85)";
      ctx.font = `700 ${Math.max(10, cell * 0.45)}px Outfit, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(pk.icon || "?", px, py + bob + 0.5);
    }

    // Fill sweep — colored wash then bright crest
    for (let i = 0; i < effects.fills.length; i++) {
      const f = effects.fills[i];
      if (!f.active) continue;
      const p = Math.min(1, f.t / f.duration);
      const count = Math.floor(f.cells.length * Math.min(1, p * 1.35 + 0.08));
      ctx.globalAlpha = 0.55 * (1 - p * 0.85);
      ctx.fillStyle = f.color || "#ffffff";
      for (let c = 0; c < count; c++) {
        const cellPos = f.cells[c];
        const inset = cell * 0.06;
        ctx.fillRect(cellPos.x * cell + inset, cellPos.y * cell + inset, cell - inset * 2, cell - inset * 2);
      }
      ctx.globalAlpha = 0.42 * (1 - p);
      ctx.fillStyle = "#ffffff";
      const crest = Math.max(0, count - Math.floor(f.cells.length * 0.2));
      for (let c = crest; c < count; c++) {
        const cellPos = f.cells[c];
        ctx.fillRect(cellPos.x * cell, cellPos.y * cell, cell, cell);
      }
      ctx.globalAlpha = 1;
    }

    // Trails — soft rounded beads with rim; tip glides with the head
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.alive || !p.trail.length) continue;
      if (p.effectivelyInvisible && p !== focus) continue;
      const gliding = !effects.reduced && p.moveFrac < 1;
      const tipOffX = gliding ? p.drawX - p.x : 0;
      const tipOffY = gliding ? p.drawY - p.y : 0;
      const sideA = { x: p.x - p.dir.y, y: p.y + p.dir.x };
      const sideB = { x: p.x + p.dir.y, y: p.y - p.dir.x };
      // Static trail alpha — per-bead sin() was a measurable GC/CPU cost
      const baseA = p.effectivelyInvisible ? 0.42 : 0.9;
      for (let t = 0; t < p.trail.length; t++) {
        const c = p.trail[t];
        ctx.globalAlpha = baseA;
        const isTip =
          gliding &&
          ((c.x === p.x && c.y === p.y) ||
            (c.x === sideA.x && c.y === sideA.y) ||
            (c.x === sideB.x && c.y === sideB.y));
        const gx = c.x + (isTip ? tipOffX : 0);
        const gy = c.y + (isTip ? tipOffY : 0);
        const pad = cell * 0.16;
        const bx = gx * cell + pad;
        const by = gy * cell + pad;
        const bw = cell - pad * 2;
        roundRect(ctx, bx, by, bw, bw, cell * 0.16);
        ctx.fillStyle = p.skin.trail;
        ctx.fill();
        // Flat lip, no glossy rim
        ctx.fillStyle = darken(p.skin.trail, 0.18);
        ctx.fillRect(bx, by + bw - Math.max(2, cell * 0.12), bw, Math.max(2, cell * 0.12));
      }
      ctx.globalAlpha = 1;
    }

    // Heads + name tags — flat block characters (drawX/drawY = constant-rate glide)
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (!p.alive) continue;
      if (p.effectivelyInvisible && p !== focus) continue;
      const dx = effects.reduced ? p.x : p.drawX;
      const dy = effects.reduced ? p.y : p.drawY;
      const x = dx * cell;
      const y = dy * cell;
      const cx = x + cell / 2;
      const cy = y + cell / 2;

      this._drawBlockHead(ctx, p, cx, cy, cell, now, effects.reduced, p === focus);

      const showTag =
        p === focus ||
        p.isHuman ||
        (focus && Math.hypot(dx - focus.drawX, dy - focus.drawY) < 14);
      if (showTag) {
        const nearTop = dy <= 2;
        drawNameTag(ctx, p.name, cx, nearTop ? y + cell + 2 : y - cell * 0.05, p === focus, nearTop);
      }
    }

    // Laser shots
    if (effects.lasers) {
      for (let i = 0; i < effects.lasers.length; i++) {
        const L = effects.lasers[i];
        if (!L.active) continue;
        const a = 1 - L.t / L.duration;
        ctx.globalAlpha = a;
        ctx.strokeStyle = L.color;
        ctx.lineWidth = 3.5 * a + 1;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(L.x0 * cell, L.y0 * cell);
        ctx.lineTo(L.x1 * cell, L.y1 * cell);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.7)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineCap = "butt";
    }

    // Particles
    for (let i = 0; i < effects.bursts.length; i++) {
      const p = effects.bursts[i];
      if (!p.active) continue;
      const a = 1 - p.life / p.max;
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      const s = p.size * a;
      ctx.beginPath();
      ctx.arc(p.x * cell, p.y * cell, s * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.font = `800 ${Math.max(13, cell * 0.72)}px Nunito, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < effects.pops.length; i++) {
      const p = effects.pops[i];
      if (!p.active) continue;
      const u = p.t / p.duration;
      ctx.globalAlpha = 1 - u;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x * cell, (p.y - u * 1.7) * cell);
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    if (focus && focus.alive && edgeDist <= CONFIG.edgeWarnCells) {
      const urgency = 1 - edgeDist / CONFIG.edgeWarnCells;
      const pulse = effects.reduced ? 1 : 0.7 + 0.3 * Math.sin(now * 0.014);
      const alpha = (0.28 + 0.42 * urgency) * pulse;
      drawEdgeVignette(ctx, this.viewW, this.viewH, focus, alpha);
    }

    if (teleportAim) {
      ctx.fillStyle = "rgba(12,16,22,0.35)";
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.fillStyle = "#f0c36a";
      ctx.font = "800 22px Nunito, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Click / tap a destination", this.viewW / 2, 48);
    }
  }

  /**
   * Draw minimap onto a 2d context (separate canvas).
   * @param {CanvasRenderingContext2D} mctx
   * @param {object} args
   */
  drawMinimap(mctx, { grid, players, fillById, focus, pickups = [] }) {
    const w = mctx.canvas.width;
    const h = mctx.canvas.height;
    const sx = w / CONFIG.cols;
    const sy = h / CONFIG.rows;
    const viewerId = focus ? focus.territoryId : null;
    mctx.fillStyle = "#1a222d";
    mctx.fillRect(0, 0, w, h);
    for (let y = 0; y < CONFIG.rows; y++) {
      for (let x = 0; x < CONFIG.cols; x++) {
        const id = grid.visibleOwner(x, y, viewerId);
        // Hide cloaked land of others (visibleOwner already does)
        if (!id) continue;
        // If cell is only in someone's cloak and not viewer, skip — visibleOwner handles
        const color = fillById.get(id);
        if (!color) continue;
        mctx.fillStyle = color;
        mctx.fillRect(x * sx, y * sy, sx + 0.5, sy + 0.5);
      }
    }
    for (const pk of pickups) {
      mctx.fillStyle = "#fff";
      mctx.fillRect(pk.x * sx, pk.y * sy, Math.max(2, sx), Math.max(2, sy));
    }
    for (const p of players) {
      if (!p.alive) continue;
      if (p.effectivelyInvisible && p !== focus) continue;
      mctx.fillStyle = p === focus ? "#fff" : p.skin.head;
      mctx.fillRect(p.x * sx - 1, p.y * sy - 1, Math.max(3, sx + 1), Math.max(3, sy + 1));
    }
  }

  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} cell
   * @param {import('./structures.js').Structure[]} structures
   * @param {import('./player.js').Player|null} focus
   * @param {number} detectorRange
   * @param {number} now
   * @param {boolean} reduced
   */
  _drawStructures(ctx, cell, structures, focus, detectorRange, now, reduced, fillById = new Map()) {
    const viewerId = focus ? focus.territoryId : null;
    for (const s of structures) {
      if (s.kind === "wall" && s.cells) {
        for (const c of s.cells) {
          if (!Number.isFinite(c.x)) continue;
          const wx = c.x * cell + cell * 0.12;
          const wy = c.y * cell + cell * 0.12;
          const ww = cell * 0.76;
          ctx.fillStyle = "rgba(12, 16, 22, 0.35)";
          ctx.fillRect(wx + 1.5, wy + 2, ww, ww);
          roundRect(ctx, wx, wy, ww, ww, cell * 0.1);
          ctx.fillStyle = "#2c3644";
          ctx.fill();
          ctx.strokeStyle = "#8fa0b4";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        continue;
      }

      if (s.kind === "mine") {
        const own = viewerId != null && s.ownerId === viewerId;
        let show = own;
        let alpha = own ? 0.95 : 0;
        if (!own && focus && detectorRange > 0) {
          const d = Math.hypot(s.x - focus.x, s.y - focus.y);
          if (d <= detectorRange) {
            show = true;
            alpha = 0.25 + 0.5 * (1 - d / detectorRange);
          }
        }
        if (!show) continue;
        const mx = s.x * cell + cell / 2;
        const my = s.y * cell + cell / 2;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(mx, my, cell * 0.3, 0, Math.PI * 2);
        ctx.fillStyle = own ? "#9ad7ff" : "#7a8a9a";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
        continue;
      }

      const cx = s.x * cell + cell / 2;
      const cy = s.y * cell + cell / 2;
      const owned = s.ownerId != null;
      const ownerColor =
        (owned && fillById.get(s.ownerId)) ||
        (s.team === "blue" ? "#3f73ad" : s.team === "red" ? "#c75245" : null) ||
        "#6a7584";

      if (s.kind === "turret") {
        const hostile =
          !owned || (viewerId != null && s.ownerId !== viewerId);
        const inRange =
          focus &&
          focus.alive &&
          !focus.flying &&
          hostile &&
          Math.hypot(focus.x - s.x, focus.y - s.y) <= CONFIG.turretRange;
        const accent = owned ? ownerColor : "#e0893a";
        // Threat fill when inside range
        if (inRange) {
          ctx.beginPath();
          ctx.arc(cx, cy, CONFIG.turretRange * cell, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255, 96, 54, 0.12)";
          ctx.fill();
        }
        // Range ring — stronger when you're threatened
        ctx.beginPath();
        ctx.arc(cx, cy, CONFIG.turretRange * cell, 0, Math.PI * 2);
        ctx.strokeStyle = inRange
          ? "rgba(255, 96, 54, 0.88)"
          : owned
            ? "rgba(232, 137, 124, 0.55)"
            : "rgba(224, 137, 58, 0.7)";
        ctx.lineWidth = inRange ? 4 : 2.75;
        if (!reduced) ctx.setLineDash(inRange ? [] : [7, 5]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Capture progress arc (while looping around)
        const cap = s.captureProgress || 0;
        if (cap > 0.05) {
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 1.05, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cap);
          ctx.strokeStyle = "rgba(110, 212, 154, 0.95)";
          ctx.lineWidth = 4.5;
          ctx.stroke();
        }

        // Aim line + wind-up pulse
        if (owned && (s.windup || 0) > 0) {
          const t = Math.min(1, (s.windup || 0) / CONFIG.turretWindupTicks);
          const ax = (s.aimX + 0.5) * cell;
          const ay = (s.aimY + 0.5) * cell;
          ctx.strokeStyle = `rgba(255, 120, 80, ${0.4 + 0.55 * t})`;
          ctx.lineWidth = 2.5 + t * 2.5;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ax, ay);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, CONFIG.turretRange * cell * (0.4 + 0.6 * t), 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255, 90, 50, ${0.3 + 0.5 * t})`;
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }

        // Turret body — distinct tower silhouette
        const bodyR = cell * 0.62;
        ctx.fillStyle = "rgba(10,14,20,0.4)";
        ctx.beginPath();
        ctx.arc(cx + 1.5, cy + 2.5, bodyR, 0, Math.PI * 2);
        ctx.fill();

        // Hexagonal base plate feel
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i - Math.PI / 6;
          const px = cx + Math.cos(a) * bodyR;
          const py = cy + Math.sin(a) * bodyR;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = owned ? ownerColor : "#3a2a1c";
        ctx.fill();
        ctx.strokeStyle = owned ? lighten(ownerColor, 0.35) : "#f0b35a";
        ctx.lineWidth = Math.max(2.5, cell * 0.14);
        ctx.stroke();

        // Barrel housing
        ctx.beginPath();
        ctx.arc(cx, cy, bodyR * 0.55, 0, Math.PI * 2);
        ctx.fillStyle = owned ? darken(ownerColor, 0.32) : "#1a1410";
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();

        // Barrel aimed at target or idle scan
        const ang =
          owned && (s.windup || 0) > 0
            ? Math.atan2((s.aimY + 0.5) * cell - cy, (s.aimX + 0.5) * cell - cx)
            : reduced
              ? 0
              : Math.sin(now * 0.001 + s.id) * 0.55;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = "#121820";
        ctx.fillRect(0, -cell * 0.14, cell * 0.62, cell * 0.28);
        ctx.fillStyle = owned ? "#ffe066" : "#ffb14a";
        ctx.fillRect(cell * 0.42, -cell * 0.08, cell * 0.28, cell * 0.16);
        ctx.restore();

        // Center gem / warning eye
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.14, 0, Math.PI * 2);
        ctx.fillStyle = owned ? "#fff3c4" : "#ffd089";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.06, 0, Math.PI * 2);
        ctx.fillStyle = owned ? darken(ownerColor, 0.15) : "#c45a18";
        ctx.fill();
      } else if (s.kind === "sentry") {
        ctx.fillStyle = "rgba(10,14,20,0.3)";
        ctx.beginPath();
        ctx.arc(cx + 1, cy + 2, cell * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.36, 0, Math.PI * 2);
        ctx.fillStyle = ownerColor;
        ctx.fill();
        ctx.strokeStyle = "#ff8fab";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        const z = s.zaps || 0;
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.font = `800 ${Math.max(9, cell * 0.32)}px Nunito, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(CONFIG.sentryMaxZaps - z), cx, cy + 0.5);
      }
    }
  }

  /**
   * Flat 2-tone rounded block head with directional eyes.
   * Body is cached per color+hat; eyes/squash/blink drawn live.
   */
  _drawBlockHead(ctx, p, cx, cy, cell, now, reduced, isFocus) {
    const bodyColor = p.skin.head || p.skin.fill;
    const shade = darken(bodyColor, 0.22);
    const hat = p.hat || "none";
    const size = cell * (p.flying ? 0.92 : 0.86);
    const squash = reduced ? 0 : p.squash || 0;
    const gulp = reduced ? 0 : p.gulp || 0;
    const gulpScale = 1 + Math.sin(Math.min(1, gulp) * Math.PI) * 0.14;
    const sx = (1 + squash * 0.18) * gulpScale;
    const sy = (1 - squash * 0.14) * (1 - gulp * 0.08) * gulpScale;

    // Soft ground contact (flat, no glow)
    ctx.fillStyle = "rgba(42,38,32,0.18)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + size * 0.42, size * 0.38, size * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.flying) {
      ctx.globalAlpha = 0.9;
      roundRect(ctx, cx - size * 0.55, cy + size * 0.18, size * 1.1, size * 0.28, 6);
      ctx.fillStyle = "#3a342c";
      ctx.fill();
      ctx.strokeStyle = "#d4a03c";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const body = this._headBodyCanvas(bodyColor, shade, hat);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, sy);
    const bw = size;
    ctx.drawImage(body, -bw / 2, -bw / 2, bw, bw);

    // Eyes look toward movement; blink occasionally
    const cycle = (now + (p.entityId || 1) * 417) % 3200;
    const blinking = !reduced && cycle > 3050;
    const lookX = (p.dir?.x || 0) * size * 0.08;
    const lookY = (p.dir?.y || 0) * size * 0.08;
    const eyeY = -size * 0.08;
    const eyeSep = size * 0.18;
    const eyeR = Math.max(2.2, size * 0.11);
    if (blinking) {
      ctx.strokeStyle = "rgba(42,38,32,0.75)";
      ctx.lineWidth = Math.max(1.5, size * 0.05);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-eyeSep - eyeR * 0.7, eyeY);
      ctx.lineTo(-eyeSep + eyeR * 0.7, eyeY);
      ctx.moveTo(eyeSep - eyeR * 0.7, eyeY);
      ctx.lineTo(eyeSep + eyeR * 0.7, eyeY);
      ctx.stroke();
    } else {
      for (const side of [-1, 1]) {
        const ex = side * eyeSep + lookX;
        const ey = eyeY + lookY;
        ctx.beginPath();
        ctx.ellipse(ex, ey, eyeR * 1.05, eyeR * 1.15, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#f7f3ea";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ex + lookX * 0.35, ey + lookY * 0.35, eyeR * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = "#2a2620";
        ctx.fill();
      }
    }

    if (isFocus) {
      ctx.strokeStyle = "rgba(42,38,32,0.35)";
      ctx.lineWidth = Math.max(1.5, size * 0.05);
      roundRect(ctx, -bw / 2, -bw / 2, bw, bw, bw * 0.22);
      ctx.stroke();
    }
    ctx.restore();

    if (p.graceTicks > 0 && !reduced) {
      const pulse = 1 + Math.sin(now * 0.01) * 0.03;
      const g = (size * 0.58) * pulse;
      ctx.strokeStyle = "rgba(42,38,32,0.22)";
      ctx.lineWidth = 2;
      roundRect(ctx, cx - g, cy - g, g * 2, g * 2, g * 0.28);
      ctx.stroke();
    }
  }

  /** Pre-render flat body (main + shade + optional hat) once per palette key. */
  _headBodyCanvas(fill, shade, hat) {
    const key = `${fill}|${shade}|${hat}`;
    let c = this._headBodies.get(key);
    if (c) return c;
    const S = 64;
    c = this._makeCanvas(S, S);
    const g = c.getContext("2d");
    const pad = 4;
    const r = 14;
    roundRect(g, pad, pad, S - pad * 2, S - pad * 2, r);
    g.fillStyle = fill;
    g.fill();
    // Darker bottom band (2-tone flat, no gradient)
    g.save();
    roundRect(g, pad, pad, S - pad * 2, S - pad * 2, r);
    g.clip();
    g.fillStyle = shade;
    g.fillRect(pad, S * 0.58, S - pad * 2, S);
    g.restore();
    // Crisp edge
    roundRect(g, pad, pad, S - pad * 2, S - pad * 2, r);
    g.strokeStyle = "rgba(42,38,32,0.28)";
    g.lineWidth = 3;
    g.stroke();

    if (hat === "band") {
      g.fillStyle = darken(fill, 0.12);
      g.fillRect(pad + 6, pad + 8, S - pad * 2 - 12, 8);
      g.fillStyle = lighten(fill, 0.18);
      g.fillRect(S * 0.42, pad + 2, 10, 8);
    } else if (hat === "cap") {
      g.fillStyle = lighten(fill, 0.12);
      roundRect(g, pad + 8, pad + 2, S - pad * 2 - 16, 14, 6);
      g.fill();
      g.fillStyle = shade;
      g.fillRect(pad + 8, pad + 12, S - pad * 2 - 16, 5);
    }

    this._headBodies.set(key, c);
    return c;
  }

  /** Convert screen pixel to grid cell under current camera. */
  screenToCell(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const gx = Math.floor((x + this.camX) / this.cell);
    const gy = Math.floor((y + this.camY) / this.cell);
    return { x: gx, y: gy };
  }
}

function paintOwnedCell(ctx, x, y, cell, fill, lip, cloaked = false) {
  const px = x * cell;
  const py = y * cell;
  // Lean tile paint — skip multi-pass shadow/highlight (was 6+ fillRects/cell)
  ctx.fillStyle = fill;
  ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
  const lipW = Math.max(2, cell * 0.14);
  ctx.fillStyle = lip;
  ctx.fillRect(px, py + cell - lipW, cell + 0.5, lipW);
  ctx.fillRect(px + cell - lipW, py, lipW, cell + 0.5);
  if (cloaked) {
    ctx.strokeStyle = "rgba(181, 155, 255, 0.85)";
    ctx.lineWidth = Math.max(1.5, cell * 0.1);
    ctx.setLineDash([Math.max(2, cell * 0.25), Math.max(2, cell * 0.2)]);
    ctx.strokeRect(px + 1, py + 1, cell - 2, cell - 2);
    ctx.setLineDash([]);
  }
}

function drawNameTag(ctx, name, cx, headTop, emphasis, preferBelow = false) {
  const label = String(name || "").slice(0, 12);
  ctx.font = `${emphasis ? 800 : 700} ${emphasis ? 12 : 11}px Nunito, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const tw = ctx.measureText(label).width;
  const padX = 8;
  const h = 18;
  const w = tw + padX * 2;
  const x = cx - w / 2;
  const y = preferBelow ? headTop + 4 : headTop - h - 4;
  roundRect(ctx, x, y, w, h, 6);
  ctx.fillStyle = emphasis ? "rgba(42, 38, 32, 0.9)" : "rgba(42, 38, 32, 0.72)";
  ctx.fill();
  ctx.strokeStyle = emphasis ? "rgba(47, 158, 98, 0.7)" : "rgba(247,243,234,0.18)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#f7f3ea";
  ctx.fillText(label, cx, y + h - 4);
}

function drawEdgeVignette(ctx, w, h, focus, alpha) {
  const thick = Math.max(72, Math.min(w, h) * 0.2);
  const sides = [];
  if (focus.x <= CONFIG.edgeWarnCells) sides.push({ x0: 0, y0: 0, x1: thick, y1: 0, rx: 0, ry: 0, rw: thick, rh: h });
  if (focus.x >= CONFIG.cols - 1 - CONFIG.edgeWarnCells)
    sides.push({ x0: w, y0: 0, x1: w - thick, y1: 0, rx: w - thick, ry: 0, rw: thick, rh: h });
  if (focus.y <= CONFIG.edgeWarnCells) sides.push({ x0: 0, y0: 0, x1: 0, y1: thick, rx: 0, ry: 0, rw: w, rh: thick });
  if (focus.y >= CONFIG.rows - 1 - CONFIG.edgeWarnCells)
    sides.push({ x0: 0, y0: h, x1: 0, y1: h - thick, rx: 0, ry: h - thick, rw: w, rh: thick });

  for (const s of sides) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(s.rx, s.ry, s.rw, s.rh);
    ctx.clip();
    const g = ctx.createLinearGradient(s.x0, s.y0, s.x1, s.y1);
    g.addColorStop(0, `rgba(196, 96, 28, ${alpha.toFixed(3)})`);
    g.addColorStop(0.5, `rgba(120, 52, 16, ${(alpha * 0.4).toFixed(3)})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(s.rx, s.ry, s.rw, s.rh);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function darken(hex, amount) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return hex;
  const ch = (i) => Math.max(0, Math.min(255, Math.round(parseInt(m[i], 16) * (1 - amount))));
  return `#${ch(1).toString(16).padStart(2, "0")}${ch(2).toString(16).padStart(2, "0")}${ch(3).toString(16).padStart(2, "0")}`;
}

function lighten(hex, amount) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return hex;
  const ch = (i) => {
    const v = parseInt(m[i], 16);
    return Math.max(0, Math.min(255, Math.round(v + (255 - v) * amount)));
  };
  return `#${ch(1).toString(16).padStart(2, "0")}${ch(2).toString(16).padStart(2, "0")}${ch(3).toString(16).padStart(2, "0")}`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
