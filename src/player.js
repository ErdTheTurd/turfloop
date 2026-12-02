import { CONFIG, DIRS, opposite, prefersReducedMotion } from "./config.js";

let nextEntityId = 1;

/**
 * Controllable entity — human, bot, or future remote.
 * Networking-ready: plain data + controller tag.
 */
export class Player {
  /**
   * @param {import('./config.js').PlayerSkin} skin
   * @param {{x:number,y:number}} spawn
   * @param {{x:number,y:number}} dir
   * @param {{controller?: "human"|"bot"|"remote", team?: "red"|"blue"|null, displayName?: string}} [opts]
   */
  constructor(skin, spawn, dir = DIRS.RIGHT, opts = {}) {
    this.entityId = nextEntityId++;
    this.skin = skin;
    this.id = skin.id;
    this.baseName = opts.displayName || skin.name;
    this.controller = opts.controller || (skin.isHuman ? "human" : "bot");
    this.isHuman = this.controller === "human";
    this.isBot = this.controller === "bot";
    this.persona = skin.persona || "claimer";
    this.team = opts.team || null;
    this.name = formatDisplayName(this.baseName, this.isBot);
    /** @type {string|null} multiplayer peer id */
    this.netPeerId = opts.netPeerId || null;

    this.x = spawn.x;
    this.y = spawn.y;
    this.dir = dir;
    this.nextDir = dir;
    this.alive = true;
    this.outside = false;

    /** Render glide — float cells; sim stays integer x/y */
    this.drawX = spawn.x;
    this.drawY = spawn.y;
    this.fromX = spawn.x;
    this.fromY = spawn.y;
    this.toX = spawn.x;
    this.toY = spawn.y;
    this.moveFrac = 1;
    this._cellMs = CONFIG.tickMs;
    /** @type {Array<{x:number,y:number,ms:number}>} */
    this._visQueue = [];
    /** False until first pose is applied (avoids glide-from-origin on join). */
    this._visReady = true;

    /** Collision trail for enemies (may be wide while boosting) */
    /** @type {Array<{x:number,y:number}>} */
    this.trail = [];
    /** @type {Set<number>} */
    this.trailSet = new Set();
    /** Claim + self-collision polyline (always 1-wide centerline) */
    /** @type {Array<{x:number,y:number}>} */
    this.trailCore = [];
    /** @type {Set<number>} */
    this.trailCoreSet = new Set();

    this.kills = 0;
    this.bestPct = 0;
    this.cellsOwned = 0;
    this.justClaimed = 0;
    this.respawnAt = 0;
    this.aliveTicks = 0;
    this.graceTicks = 0;

    /** Flat-head motion juice (renderer-driven). */
    this.squash = 0;
    this.gulp = 0;
    this.blinkT = 0;
    this._animDirName = dir?.name || "RIGHT";
    /** @type {"none"|"band"|"cap"} */
    this.hat = "none";

    this.boosting = false;
    this.boostMeter = 1;
    this.moveAcc = 0;

    /** @type {import('./powerups.js').PowerUpType[]} */
    this.inventory = [];

    this.shieldTicks = 0;
    this.invisTicks = 0;
    this.speedTicks = 0;
    this.magnetReady = false;
    this.slowTicks = 0;
    this.frozenTicks = 0;
    /** @type {Map<number, number>} trailKey -> hit count while frozen */
    this.trailHits = new Map();

    this.wantBoost = false;

    /** Helicopter / mobility */
    this.flying = false;
    this.heliFuel = 0;
    this.heliCooldown = 0;
    this.landVulnTicks = 0;
    /** Scout-forced reveal (others can see you despite invis) */
    this.revealedTicks = 0;
  }

  /** Territory paint id — team share or personal. */
  get territoryId() {
    if (this.team === "red") return 1;
    if (this.team === "blue") return 2;
    return this.id;
  }

  get invisible() {
    return this.invisTicks > 0;
  }

  get shielded() {
    return this.shieldTicks > 0;
  }

  get frozen() {
    return this.frozenTicks > 0;
  }

  get slowed() {
    return this.slowTicks > 0 || this.frozen;
  }

  reset(spawn, dir = DIRS.RIGHT) {
    this.x = spawn.x;
    this.y = spawn.y;
    this.dir = dir;
    this.nextDir = dir;
    this.alive = true;
    this.outside = false;
    this.clearTrail();
    this.snapVisual(spawn.x, spawn.y);
    this.justClaimed = 0;
    this.respawnAt = 0;
    this.aliveTicks = 0;
    this.graceTicks = CONFIG.spawnGraceTicks;
    this.boosting = false;
    this.moveAcc = 0;
    this.shieldTicks = 0;
    this.invisTicks = 0;
    this.speedTicks = 0;
    this.magnetReady = false;
    this.slowTicks = 0;
    this.frozenTicks = 0;
    this.trailHits.clear();
    this.wantBoost = false;
    this.flying = false;
    this.heliFuel = 0;
    this.landVulnTicks = 0;
    this.revealedTicks = 0;
    // keep inventory + boost meter across bot respawns lightly
    this.boostMeter = Math.max(this.boostMeter, 0.35);
  }

  /** Instant visual = logical (respawn, teleport, reduced motion). */
  snapVisual(x = this.x, y = this.y) {
    this.fromX = x;
    this.fromY = y;
    this.toX = x;
    this.toY = y;
    this.drawX = x;
    this.drawY = y;
    this.moveFrac = 1;
    this._visQueue.length = 0;
  }

  /**
   * Queue a constant-rate axis-aligned glide to the next cell (sim already set x/y).
   * @param {number} fromX
   * @param {number} fromY
   * @param {number} toX
   * @param {number} toY
   * @param {number} [cellMs]
   */
  queueCellGlide(fromX, fromY, toX, toY, cellMs = CONFIG.tickMs) {
    if (prefersReducedMotion()) {
      this.snapVisual(toX, toY);
      return;
    }
    const ms = Math.max(40, cellMs);
    // First queued hop after being idle: anchor from the prior cell
    if (this.moveFrac >= 1 && !this._visQueue.length) {
      this.fromX = fromX;
      this.fromY = fromY;
      this.drawX = fromX;
      this.drawY = fromY;
      this.toX = toX;
      this.toY = toY;
      this._cellMs = ms;
      this.moveFrac = 0;
      return;
    }
    this._visQueue.push({ x: toX, y: toY, ms });
    // Keep remotes from stacking a long backlog (jitter recovery)
    if (this._visQueue.length > 4) {
      const last = this._visQueue[this._visQueue.length - 1];
      this._visQueue.length = 0;
      this._visQueue.push(last);
    }
  }

  /**
   * Snapshot / net target: glide at constant cells/sec; snap on teleports.
   * @param {number} nx
   * @param {number} ny
   * @param {{x:number,y:number}|null} [dir]
   */
  setNetVisualTarget(nx, ny, dir = null) {
    const tx = nx | 0;
    const ty = ny | 0;
    if (prefersReducedMotion()) {
      this.x = tx;
      this.y = ty;
      this.snapVisual(tx, ty);
      return;
    }
    const dx = tx - this.x;
    const dy = ty - this.y;
    const dist = Math.abs(dx) + Math.abs(dy);
    if (dist === 0) {
      // Same cell — keep gliding if mid-segment
      this.x = tx;
      this.y = ty;
      return;
    }
    // Respawn / warp / huge catch-up
    if (dist > 4) {
      this.x = tx;
      this.y = ty;
      this.snapVisual(tx, ty);
      return;
    }
    const cellMs = CONFIG.tickMs / Math.max(0.35, this.speedMul() || CONFIG.baseSpeed);
    // Walk Manhattan steps so remotes don't cut corners
    let cx = this.x;
    let cy = this.y;
    this.x = tx;
    this.y = ty;
    const stepX = dx === 0 ? 0 : dx > 0 ? 1 : -1;
    const stepY = dy === 0 ? 0 : dy > 0 ? 1 : -1;
    // Prefer moving along reported facing first when axis-aligned-ish
    const preferX = dir && Math.abs(dir.x) > Math.abs(dir.y);
    const run = (horizontalFirst) => {
      if (horizontalFirst) {
        while (cx !== tx) {
          const nx0 = cx;
          const ny0 = cy;
          cx += stepX;
          this.queueCellGlide(nx0, ny0, cx, cy, cellMs);
        }
        while (cy !== ty) {
          const nx0 = cx;
          const ny0 = cy;
          cy += stepY;
          this.queueCellGlide(nx0, ny0, cx, cy, cellMs);
        }
      } else {
        while (cy !== ty) {
          const nx0 = cx;
          const ny0 = cy;
          cy += stepY;
          this.queueCellGlide(nx0, ny0, cx, cy, cellMs);
        }
        while (cx !== tx) {
          const nx0 = cx;
          const ny0 = cy;
          cx += stepX;
          this.queueCellGlide(nx0, ny0, cx, cy, cellMs);
        }
      }
    };
    run(preferX || (dx !== 0 && dy === 0));
  }

  /** Advance render glide every animation frame. Linear only — no easing. */
  advanceVisual(dtMs) {
    if (prefersReducedMotion()) {
      this.snapVisual(this.x, this.y);
      return;
    }
    let left = Math.max(0, dtMs);
    let guard = 0;
    while (left > 0 && guard++ < 12) {
      if (this.moveFrac >= 1) {
        if (!this._visQueue.length) {
          this.drawX = this.x;
          this.drawY = this.y;
          this.fromX = this.x;
          this.fromY = this.y;
          this.toX = this.x;
          this.toY = this.y;
          break;
        }
        const next = this._visQueue.shift();
        this.fromX = this.drawX;
        this.fromY = this.drawY;
        this.toX = next.x;
        this.toY = next.y;
        this._cellMs = Math.max(40, next.ms);
        this.moveFrac = 0;
      }
      const need = (1 - this.moveFrac) * this._cellMs;
      if (left >= need) {
        left -= need;
        this.moveFrac = 1;
        this.drawX = this.toX;
        this.drawY = this.toY;
      } else {
        this.moveFrac += left / this._cellMs;
        left = 0;
        this.drawX = this.fromX + (this.toX - this.fromX) * this.moveFrac;
        this.drawY = this.fromY + (this.toY - this.fromY) * this.moveFrac;
      }
    }
  }

  setDirection(dir) {
    if (!dir) return;
    if (this.frozen) return;
    if (opposite(this.dir, dir)) return;
    this.nextDir = dir;
  }

  trailKey(x, y) {
    return y * CONFIG.cols + x;
  }

  /** Full trail incl. boost width — enemies can cut this. */
  hasTrailAt(x, y) {
    return this.trailSet.has(this.trailKey(x, y));
  }

  /** Centerline only — used for self-collision so wide boost sides don't suicide you. */
  hasCoreTrailAt(x, y) {
    return this.trailCoreSet.has(this.trailKey(x, y));
  }

  pushTrailCell(x, y) {
    const k = this.trailKey(x, y);
    if (this.trailSet.has(k)) return false;
    this.trailSet.add(k);
    this.trail.push({ x, y });
    return true;
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {{x:number,y:number}} dir
   * @param {boolean} wide
   * @param {(x:number,y:number)=>boolean} inBounds
   */
  pushTrailStep(x, y, dir, wide, inBounds) {
    const ck = this.trailKey(x, y);
    this.trailCore.push({ x, y });
    this.trailCoreSet.add(ck);
    this.pushTrailCell(x, y);
    if (wide) {
      const px = -dir.y;
      const py = dir.x;
      if (inBounds(x + px, y + py)) this.pushTrailCell(x + px, y + py);
      if (inBounds(x - px, y - py)) this.pushTrailCell(x - px, y - py);
    }
  }

  clearTrail() {
    this.trail.length = 0;
    this.trailSet.clear();
    this.trailCore.length = 0;
    this.trailCoreSet.clear();
    this.trailHits.clear();
    this.outside = false;
  }

  /** @param {import('./powerups.js').PowerUpType} type */
  addPowerUp(type) {
    if (this.inventory.length >= CONFIG.inventoryMax) return false;
    this.inventory.push(type);
    return true;
  }

  tickStatuses() {
    if (this.shieldTicks > 0) this.shieldTicks--;
    if (this.invisTicks > 0) this.invisTicks--;
    if (this.speedTicks > 0) this.speedTicks--;
    if (this.slowTicks > 0) this.slowTicks--;
    if (this.frozenTicks > 0) this.frozenTicks--;
    if (this.landVulnTicks > 0) this.landVulnTicks--;
    if (this.revealedTicks > 0) this.revealedTicks--;
    if (this.heliCooldown > 0) this.heliCooldown--;
  }

  /** Effective invis for others — scout reveal overrides. */
  get effectivelyInvisible() {
    return this.invisTicks > 0 && this.revealedTicks <= 0;
  }

  speedMul() {
    if (this.frozen) return 0;
    let m = CONFIG.baseSpeed;
    if (this.flying) return CONFIG.heliSpeedMul;
    if (this.boosting && this.boostMeter > 0) m = CONFIG.boostSpeed;
    if (this.speedTicks > 0) m *= CONFIG.speedBuffMul;
    if (this.slowTicks > 0) m *= 0.45;
    return m;
  }

  toSnapshot() {
    return {
      entityId: this.entityId,
      id: this.id,
      name: this.name,
      controller: this.controller,
      team: this.team,
      x: this.x,
      y: this.y,
      dir: this.dir.name,
      alive: this.alive,
      outside: this.outside,
      trailLen: this.trail.length,
      cellsOwned: this.cellsOwned,
      kills: this.kills,
      inventory: this.inventory.slice(),
      invisible: this.invisible,
      boostMeter: this.boostMeter,
    };
  }
}

export function formatDisplayName(base, isBot) {
  const n = String(base || "Player").slice(0, 12);
  return isBot ? `${n} [BOT]` : n;
}

export function resetEntityIds() {
  nextEntityId = 1;
}
