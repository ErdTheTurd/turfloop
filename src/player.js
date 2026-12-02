import { CONFIG, DIRS, opposite } from "./config.js";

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
