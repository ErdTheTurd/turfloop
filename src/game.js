import { CONFIG, DIRS, DIR_LIST, SKINS, opposite, botAggression } from "./config.js";
import { Grid } from "./grid.js";
import { Player, resetEntityIds } from "./player.js";
import { chooseBotDir } from "./bots.js";
import { Effects } from "./effects.js";

/**
 * Core simulation. Pure-ish: no DOM. Future WebRTC can feed remote intents
 * into the same stepPlayers path.
 */
export class Game {
  constructor() {
    this.grid = new Grid(CONFIG.cols, CONFIG.rows);
    /** @type {Player[]} */
    this.players = [];
    /** @type {Player|null} */
    this.human = null;
    this.effects = new Effects();
    this.tick = 0;
    this.accum = 0;
    this.running = false;
    this.over = false;
    this.overReason = "";
    this.totalCells = CONFIG.cols * CONFIG.rows;
    this.startedAt = 0;
    this.endedAt = 0;
    this.humanPeakPct = 0;
    this.freezeTicks = 0;
    this.humanEdgeForgiveLeft = 0;
    /** @type {"knockout"|"victory"|""} */
    this.overKind = "";
    /** @type {Array<{x:number,y:number}>} */
    this._claimCells = [];
  }

  /**
   * @param {string} nickname
   */
  start(nickname) {
    resetEntityIds();
    this.grid.clear();
    this.players.length = 0;
    this.tick = 0;
    this.accum = 0;
    this.running = true;
    this.over = false;
    this.overReason = "";
    this.startedAt = performance.now();
    this.endedAt = 0;
    this.humanPeakPct = 0;
    this.overKind = "";
    this.freezeTicks = CONFIG.roundFreezeTicks;
    this.humanEdgeForgiveLeft = CONFIG.humanEdgeForgive;
    this.effects.refreshMotionPref();

    const skins = SKINS.map((s) => ({ ...s }));
    skins[0].name = (nickname || "You").slice(0, 12);

    const used = [];
    // Human first, biased toward map center so the opening has room
    {
      const skin = skins[0];
      const radius = CONFIG.startTerritory + CONFIG.humanStartBonus;
      const spawn = this._spawnAway(used, radius, true);
      used.push(spawn);
      const dir = faceInward(spawn.x, spawn.y);
      const p = new Player(skin, spawn, dir);
      p.graceTicks = CONFIG.spawnGraceTicks + CONFIG.humanGraceBonus;
      this.grid.paintBlock(spawn.x, spawn.y, radius, p.id);
      p.cellsOwned = this.grid.countOwner(p.id);
      this.players.push(p);
      this.human = p;
    }
    for (let i = 1; i < 1 + CONFIG.botCount; i++) {
      const skin = skins[i];
      const spawn = this._spawnAway(used, CONFIG.startTerritory, false);
      used.push(spawn);
      const dir = faceInward(spawn.x, spawn.y);
      const p = new Player(skin, spawn, dir);
      p.graceTicks = CONFIG.spawnGraceTicks;
      this.grid.paintBlock(spawn.x, spawn.y, CONFIG.startTerritory, p.id);
      p.cellsOwned = this.grid.countOwner(p.id);
      this.players.push(p);
    }
  }

  /**
   * @param {Array<{x:number,y:number}>} used
   * @param {number} radius
   * @param {boolean} preferCenter
   */
  _spawnAway(used, radius, preferCenter = false) {
    const minSep = CONFIG.minSpawnSeparation;
    let best = null;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 100; attempt++) {
      const s = this.grid.findSpawn(radius);
      const sepOk = used.every((u) => Math.hypot(u.x - s.x, u.y - s.y) >= minSep);
      if (!sepOk) continue;
      let score = Math.random();
      if (preferCenter) {
        const cx = CONFIG.cols / 2;
        const cy = CONFIG.rows / 2;
        score += 40 - Math.hypot(s.x - cx, s.y - cy);
      } else if (this.human) {
        // Bots prefer distance from human
        score += Math.hypot(s.x - this.human.x, s.y - this.human.y);
      }
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best || this.grid.findSpawn(radius);
  }

  /** @param {typeof DIRS[keyof typeof DIRS]} dir */
  setHumanDir(dir) {
    if (!this.human || !this.human.alive || this.over) return;
    // During freeze, accept any facing (including reverse) and apply now so
    // the first moving tick is instant.
    if (this.freezeTicks > 0) {
      this.human.dir = dir;
      this.human.nextDir = dir;
      return;
    }
    this.human.setDirection(dir);
  }

  /**
   * @param {number} dtMs
   */
  update(dtMs) {
    if (!this.running) return;
    this.effects.update(dtMs / 1000);

    if (this.over) return;

    this.accum += dtMs;
    const step = CONFIG.tickMs;
    // Bound spiral of death on tab blur
    if (this.accum > step * 5) this.accum = step * 5;
    while (this.accum >= step) {
      this.accum -= step;
      this.step();
    }
  }

  step() {
    this.tick++;
    const now = performance.now();

    // Respawn bots
    for (const p of this.players) {
      if (!p.alive && p.respawnAt && now >= p.respawnAt) {
        this.respawn(p);
      }
    }

    // Opening freeze — human facing already applied in setHumanDir
    if (this.freezeTicks > 0) {
      this.freezeTicks--;
      return;
    }

    // Bot intents
    for (const p of this.players) {
      if (!p.alive || p.isHuman) continue;
      const d = chooseBotDir(p, this.grid, this.players, this.tick);
      p.setDirection(d);
    }

    // Apply turns
    for (const p of this.players) {
      if (!p.alive) continue;
      if (!opposite(p.dir, p.nextDir)) p.dir = p.nextDir;
      // Bots stay on pad during grace; human may leave immediately after Go!
      if (!p.isHuman && p.graceTicks > 0 && !p.outside) {
        stayOnLand(p, this.grid);
      }
    }

    // Resolve movement + collisions
    /** @type {Map<number, Player[]>} */
    const headClaims = new Map();

    for (const p of this.players) {
      if (!p.alive) continue;
      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;

      if (!this.grid.inBounds(nx, ny)) {
        if (p.graceTicks > 0 || (p.isHuman && this.humanEdgeForgiveLeft > 0)) {
          if (p.isHuman && p.graceTicks <= 0) this.humanEdgeForgiveLeft--;
          p.dir = faceInward(p.x, p.y);
          p.nextDir = p.dir;
          continue;
        }
        this.kill(p, null, "edge");
        continue;
      }

      // Bots still in grace and about to leave land — hold position
      if (!p.isHuman && p.graceTicks > 0 && !p.outside && this.grid.get(nx, ny) !== p.id) {
        continue;
      }

      // Own trail
      if (p.hasTrailAt(nx, ny)) {
        this.kill(p, null, "self-trail");
        continue;
      }

      // Enemy trails — cut (grace players cannot be cut / cannot cut)
      let cut = null;
      for (const o of this.players) {
        if (!o.alive || o === p) continue;
        if (o.graceTicks > 0 || p.graceTicks > 0) continue;
        if (o.hasTrailAt(nx, ny)) {
          cut = o;
          break;
        }
      }
      if (cut) {
        const agg = botAggression(this.tick);
        // Opening: bots don't cash accidental cuts on a fresh human
        if (!p.isHuman && cut.isHuman && agg < 0.45) {
          continue;
        }
        this.kill(cut, p, "cut");
      }

      const key = ny * CONFIG.cols + nx;
      let arr = headClaims.get(key);
      if (!arr) {
        arr = [];
        headClaims.set(key, arr);
      }
      arr.push(p);
    }

    // Head-on / same-cell: all die (unless either has grace)
    for (const [, group] of headClaims) {
      if (group.length > 1) {
        if (group.some((p) => p.graceTicks > 0)) {
          // Nobody moves into the contested cell this tick
          continue;
        }
        for (const p of group) {
          if (p.alive) this.kill(p, null, "head-on");
        }
      }
    }

    // Also: swapping cells head-on (A->B's cell, B->A's cell)
    for (let i = 0; i < this.players.length; i++) {
      const a = this.players[i];
      if (!a.alive) continue;
      const ax = a.x + a.dir.x;
      const ay = a.y + a.dir.y;
      for (let j = i + 1; j < this.players.length; j++) {
        const b = this.players[j];
        if (!b.alive) continue;
        if (a.graceTicks > 0 || b.graceTicks > 0) continue;
        const bx = b.x + b.dir.x;
        const by = b.y + b.dir.y;
        if (ax === b.x && ay === b.y && bx === a.x && by === a.y) {
          this.kill(a, null, "head-on");
          this.kill(b, null, "head-on");
        }
      }
    }

    // Commit moves for survivors
    for (const p of this.players) {
      if (!p.alive) continue;

      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;
      if (!this.grid.inBounds(nx, ny)) continue;

      // Destination still contested?
      const destKey = ny * CONFIG.cols + nx;
      const group = headClaims.get(destKey);
      if (group && group.length > 1) continue;

      const onOwn = this.grid.get(nx, ny) === p.id;

      if (!p.outside) {
        if (!onOwn) {
          // Leaving land — start trail from previous owned cell
          p.outside = true;
          p.pushTrail(p.x, p.y);
          p.pushTrail(nx, ny);
        }
      } else if (onOwn) {
        const trailCopy = p.trail.slice();
        const gained = this.grid.claimLoop(p.id, trailCopy, this._claimCells);
        p.clearTrail();
        p.justClaimed = gained;
        const fxCells =
          this._claimCells.length > 0
            ? this._claimCells.slice(0, Math.min(400, this._claimCells.length))
            : trailCopy;
        this.effects.fillSweep(fxCells, p.skin.fill);
        if (gained > 0) {
          this.effects.scorePop(nx, ny, `+${pct(gained, this.totalCells)}%`, p.skin.trail);
        }
        for (const o of this.players) o.cellsOwned = this.grid.countOwner(o.id);
      } else {
        p.pushTrail(nx, ny);
      }

      p.x = nx;
      p.y = ny;
      p.aliveTicks++;
      if (p.graceTicks > 0) p.graceTicks--;
    }

    // Update scores
    for (const p of this.players) {
      if (p.alive) p.cellsOwned = this.grid.countOwner(p.id);
      const pctOwned = (p.cellsOwned / this.totalCells) * 100;
      if (pctOwned > p.bestPct) p.bestPct = pctOwned;
    }
    if (this.human) {
      const hp = (this.human.cellsOwned / this.totalCells) * 100;
      if (hp > this.humanPeakPct) this.humanPeakPct = hp;
    }

    // Win: human dominates
    if (this.human && this.human.alive) {
      const share = this.human.cellsOwned / this.totalCells;
      if (share >= 0.55) {
        this.endRound("victory", "You own the grid.");
      }
    }
  }

  /**
   * @param {Player} victim
   * @param {Player|null} killer
   * @param {string} reason
   */
  kill(victim, killer, reason) {
    if (!victim.alive) return;
    victim.alive = false;
    this.effects.knockout(victim.x, victim.y, victim.skin.trail);
    victim.clearTrail();
    this.grid.clearOwner(victim.id);
    victim.cellsOwned = 0;

    if (killer && killer !== victim) {
      killer.kills += 1;
      this.effects.scorePop(victim.x, victim.y, "CUT", killer.skin.trail);
    }

    if (victim.isHuman) {
      this.endRound("knockout", reasonLabel(reason, killer));
      return;
    }

    victim.respawnAt = performance.now() + CONFIG.respawnDelayMs + Math.random() * 400;
  }

  /** @param {Player} p */
  respawn(p) {
    const others = this.players.filter((o) => o !== p && o.alive).map((o) => ({ x: o.x, y: o.y }));
    const radius = CONFIG.startTerritory + (p.isHuman ? CONFIG.humanStartBonus : 0);
    const spawn = this._spawnAway(others, radius, !!p.isHuman);
    const dir = faceInward(spawn.x, spawn.y);
    p.reset(spawn, dir);
    p.graceTicks = CONFIG.spawnGraceTicks + (p.isHuman ? CONFIG.humanGraceBonus : 0);
    this.grid.paintBlock(spawn.x, spawn.y, radius, p.id);
    p.cellsOwned = this.grid.countOwner(p.id);
  }

  /** Distance from human head to nearest arena edge (cells). */
  humanEdgeDistance() {
    if (!this.human || !this.human.alive) return 99;
    const { x, y } = this.human;
    return Math.min(x, y, CONFIG.cols - 1 - x, CONFIG.rows - 1 - y);
  }

  /**
   * @param {"knockout"|"victory"} kind
   * @param {string} detail
   */
  endRound(kind, detail) {
    if (this.over) return;
    this.over = true;
    this.running = false;
    this.endedAt = performance.now();
    this.overReason = detail;
    this.overKind = kind;
  }

  leaderboard() {
    return this.players
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.skin.fill,
        pct: (p.cellsOwned / this.totalCells) * 100,
        kills: p.kills,
        alive: p.alive,
        you: p.isHuman,
      }))
      .sort((a, b) => b.pct - a.pct);
  }

  elapsedMs() {
    const end = this.endedAt || performance.now();
    return Math.max(0, end - this.startedAt);
  }
}

function pct(n, total) {
  return ((n / total) * 100).toFixed(1);
}

function reasonLabel(reason, killer) {
  switch (reason) {
    case "cut":
      return killer ? `Cut by ${killer.name}` : "Trail cut";
    case "self-trail":
      return "Ran into your own trail";
    case "head-on":
      return "Head-on collision";
    case "edge":
      return "Hit the arena edge";
    default:
      return "Knocked out";
  }
}

function faceInward(x, y) {
  const cx = (CONFIG.cols / 2) | 0;
  const cy = (CONFIG.rows / 2) | 0;
  const dx = cx - x;
  const dy = cy - y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? DIRS.RIGHT : DIRS.LEFT;
  return dy >= 0 ? DIRS.DOWN : DIRS.UP;
}

/** Prefer a heading that remains on owned cells. */
function stayOnLand(p, grid) {
  const nx = p.x + p.dir.x;
  const ny = p.y + p.dir.y;
  if (grid.inBounds(nx, ny) && grid.get(nx, ny) === p.id) return;
  const opts = DIR_LIST.filter((d) => !opposite(p.dir, d));
  for (const d of opts) {
    const x = p.x + d.x;
    const y = p.y + d.y;
    if (grid.inBounds(x, y) && grid.get(x, y) === p.id) {
      p.dir = d;
      p.nextDir = d;
      return;
    }
  }
}
