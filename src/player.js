import { CONFIG, DIRS, opposite } from "./config.js";

let nextEntityId = 1;

/**
 * Controllable entity — human or bot. Networking-ready: state is plain data.
 */
export class Player {
  /**
   * @param {import('./config.js').PlayerSkin} skin
   * @param {{x:number,y:number}} spawn
   * @param {{x:number,y:number}} dir
   */
  constructor(skin, spawn, dir = DIRS.RIGHT) {
    this.entityId = nextEntityId++;
    this.skin = skin;
    this.id = skin.id;
    this.name = skin.name;
    this.isHuman = !!skin.isHuman;
    this.persona = skin.persona || "claimer";

    this.x = spawn.x;
    this.y = spawn.y;
    this.dir = dir;
    this.nextDir = dir;
    this.alive = true;
    this.outside = false;
    /** @type {Array<{x:number,y:number}>} */
    this.trail = [];
    /** @type {Set<number>} */
    this.trailSet = new Set();
    this.kills = 0;
    this.bestPct = 0;
    this.cellsOwned = 0;
    this.justClaimed = 0;
    this.respawnAt = 0;
    this.aliveTicks = 0;
    this.graceTicks = 0;
    this._pendingKillCredit = null;
  }

  reset(spawn, dir = DIRS.RIGHT) {
    this.x = spawn.x;
    this.y = spawn.y;
    this.dir = dir;
    this.nextDir = dir;
    this.alive = true;
    this.outside = false;
    this.trail.length = 0;
    this.trailSet.clear();
    this.justClaimed = 0;
    this.respawnAt = 0;
    this.aliveTicks = 0;
    this.graceTicks = CONFIG.spawnGraceTicks;
    this._pendingKillCredit = null;
  }

  setDirection(dir) {
    if (!dir) return;
    if (opposite(this.dir, dir)) return;
    this.nextDir = dir;
  }

  trailKey(x, y) {
    return y * CONFIG.cols + x;
  }

  hasTrailAt(x, y) {
    return this.trailSet.has(this.trailKey(x, y));
  }

  pushTrail(x, y) {
    const k = this.trailKey(x, y);
    if (this.trailSet.has(k)) return false;
    this.trailSet.add(k);
    this.trail.push({ x, y });
    return true;
  }

  clearTrail() {
    this.trail.length = 0;
    this.trailSet.clear();
    this.outside = false;
  }

  toSnapshot() {
    return {
      entityId: this.entityId,
      id: this.id,
      name: this.name,
      x: this.x,
      y: this.y,
      dir: this.dir.name,
      alive: this.alive,
      outside: this.outside,
      trailLen: this.trail.length,
      cellsOwned: this.cellsOwned,
      kills: this.kills,
    };
  }
}

export function resetEntityIds() {
  nextEntityId = 1;
}
