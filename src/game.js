import { CONFIG, DIRS, DIR_LIST, SKINS, opposite, botAggression } from "./config.js";
import { Grid } from "./grid.js";
import { Player, resetEntityIds } from "./player.js";
import { chooseBotDir } from "./bots.js";
import { Effects } from "./effects.js";
import { mulberry32 } from "./rng.js";

/**
 * Core simulation. Pure-ish: no DOM. Future WebRTC can feed remote intents
 * into the same stepPlayers path.
 *
 * Test hooks via start(nickname, { seed, botCount, freezeTicks }).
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
    this.seed = 0;
    /** @type {() => number} */
    this.rng = Math.random;
    /** Injectable clock for deterministic tests */
    this.nowMs = () => performance.now();
  }

  /**
   * @param {string} nickname
   * @param {{seed?: number, botCount?: number, freezeTicks?: number}} [opts]
   */
  start(nickname, opts = {}) {
    resetEntityIds();
    this.grid.clear();
    this.players.length = 0;
    this.tick = 0;
    this.accum = 0;
    this.running = true;
    this.over = false;
    this.overReason = "";
    this.startedAt = this.nowMs();
    this.endedAt = 0;
    this.humanPeakPct = 0;
    this.overKind = "";
    this.seed = opts.seed != null ? opts.seed | 0 : (Math.random() * 1e9) | 0;
    this.rng = mulberry32(this.seed);
    this.freezeTicks = opts.freezeTicks != null ? opts.freezeTicks : CONFIG.roundFreezeTicks;
    this.humanEdgeForgiveLeft = CONFIG.humanEdgeForgive;
    this.effects.clear();
    this.effects.refreshMotionPref();

    const botCount = opts.botCount != null ? opts.botCount : CONFIG.botCount;
    const skins = SKINS.map((s) => ({ ...s }));
    skins[0].name = (nickname || "You").slice(0, 12);

    const used = [];
    // Human first, biased toward map center so the opening has room
    {
      const skin = skins[0];
      const radius = CONFIG.startTerritory + CONFIG.humanStartBonus;
      const spawn = this._spawnAway(used, radius, true);
      if (!spawn) throw new Error("Turfloop: failed to place human spawn");
      used.push(spawn);
      const dir = faceInward(spawn.x, spawn.y);
      const p = new Player(skin, spawn, dir);
      p.graceTicks = CONFIG.spawnGraceTicks + CONFIG.humanGraceBonus;
      this.grid.paintBlock(spawn.x, spawn.y, radius, p.id);
      p.cellsOwned = this.grid.countOwner(p.id);
      this.players.push(p);
      this.human = p;
    }
    for (let i = 1; i < 1 + botCount; i++) {
      const skin = skins[i] || {
        id: i + 1,
        name: `Bot${i}`,
        fill: "#888",
        trail: "#aaa",
        head: "#666",
        persona: "claimer",
      };
      const spawn = this._spawnAway(used, CONFIG.startTerritory, false);
      if (!spawn) throw new Error(`Turfloop: failed to place bot spawn ${i}`);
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
   * Place a spawn far from `used`, never overwriting territory.
   * Relaxes separation gradually; lattice-scans as last resort.
   * @param {Array<{x:number,y:number}>} used
   * @param {number} radius
   * @param {boolean} preferCenter
   * @returns {{x:number,y:number}|null}
   */
  _spawnAway(used, radius, preferCenter = false) {
    const rand = this.rng;
    const strict = CONFIG.minSpawnSeparation;
    const pad = radius * 2 + 2;

    // Human: try true center first, then a tight spiral
    if (preferCenter) {
      const cx = (CONFIG.cols / 2) | 0;
      const cy = (CONFIG.rows / 2) | 0;
      if (this.grid.footprintEmpty(cx, cy, radius)) return { x: cx, y: cy };
      for (let ring = 1; ring <= 12; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
          for (let dx = -ring; dx <= ring; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
            const x = cx + dx;
            const y = cy + dy;
            if (!this.grid.footprintEmpty(x, y, radius)) continue;
            if (!used.every((u) => Math.hypot(u.x - x, u.y - y) >= strict)) continue;
            return { x, y };
          }
        }
      }
    }

    const attempts = [
      { minSep: strict, attempts: 200 },
      { minSep: Math.max(pad, (strict * 0.65) | 0), attempts: 200 },
      { minSep: pad, attempts: 240 },
    ];
    for (const phase of attempts) {
      const s = this.grid.findSpawn(radius, rand, {
        avoid: used,
        minSep: phase.minSep,
        preferCenter,
        attempts: phase.attempts,
      });
      if (s) return s;
    }
    return (
      this.grid.findSpawnExhaustive(radius, used, pad) ||
      this.grid.findSpawnExhaustive(radius, used, radius + 1)
    );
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
    const now = this.nowMs();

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
    /** @type {Set<Player>} */
    const movers = new Set();
    /** @type {Map<Player, Player>} cutter -> victim (applied only if cutter commits) */
    const pendingCuts = new Map();

    for (const p of this.players) {
      if (!p.alive) continue;
      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;

      if (!this.grid.inBounds(nx, ny)) {
        if (p.graceTicks > 0 || (p.isHuman && this.humanEdgeForgiveLeft > 0)) {
          if (p.isHuman && p.graceTicks <= 0) this.humanEdgeForgiveLeft--;
          // Never bounce straight back into your own trail
          const safe = faceSafe(p, this.grid);
          p.dir = safe;
          p.nextDir = safe;
          continue;
        }
        this.kill(p, null, "edge");
        continue;
      }

      // Bots still in grace and about to leave land — hold position
      if (!p.isHuman && p.graceTicks > 0 && !p.outside && this.grid.get(nx, ny) !== p.id) {
        continue;
      }

      // Own trail (outside cells only — departure land is never in trailSet)
      if (p.hasTrailAt(nx, ny)) {
        this.kill(p, null, "self-trail");
        continue;
      }

      // Queue cuts; apply only if this mover commits
      for (const o of this.players) {
        if (!o.alive || o === p) continue;
        if (o.graceTicks > 0 || p.graceTicks > 0) continue;
        if (!o.hasTrailAt(nx, ny)) continue;
        const agg = botAggression(this.tick);
        if (!p.isHuman && o.isHuman && agg < 0.45) break;
        pendingCuts.set(p, o);
        break;
      }

      const key = ny * CONFIG.cols + nx;
      let arr = headClaims.get(key);
      if (!arr) {
        arr = [];
        headClaims.set(key, arr);
      }
      arr.push(p);
      movers.add(p);
    }

    // Head-on / same-cell: only live claimants count
    for (const [, group] of headClaims) {
      const live = group.filter((p) => p.alive);
      if (live.length > 1) {
        if (live.some((p) => p.graceTicks > 0)) {
          for (const p of live) movers.delete(p);
          continue;
        }
        for (const p of live) {
          movers.delete(p);
          this.kill(p, null, "head-on");
        }
      }
    }

    // Swapping cells head-on
    for (let i = 0; i < this.players.length; i++) {
      const a = this.players[i];
      if (!a.alive || !movers.has(a)) continue;
      const ax = a.x + a.dir.x;
      const ay = a.y + a.dir.y;
      for (let j = i + 1; j < this.players.length; j++) {
        const b = this.players[j];
        if (!b.alive || !movers.has(b)) continue;
        if (a.graceTicks > 0 || b.graceTicks > 0) continue;
        const bx = b.x + b.dir.x;
        const by = b.y + b.dir.y;
        if (ax === b.x && ay === b.y && bx === a.x && by === a.y) {
          movers.delete(a);
          movers.delete(b);
          this.kill(a, null, "head-on");
          this.kill(b, null, "head-on");
        }
      }
    }

    // Cells occupied by heads that stay put this tick
    /** @type {Set<number>} */
    const occupiedStay = new Set();
    for (const p of this.players) {
      if (!p.alive) continue;
      if (!movers.has(p)) occupiedStay.add(p.y * CONFIG.cols + p.x);
    }

    // Commit only planned movers
    for (const p of this.players) {
      if (!p.alive || !movers.has(p)) continue;

      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;
      if (!this.grid.inBounds(nx, ny)) continue;

      const destKey = ny * CONFIG.cols + nx;
      const liveGroup = (headClaims.get(destKey) || []).filter((q) => q.alive && movers.has(q));
      if (liveGroup.length > 1) continue;
      if (occupiedStay.has(destKey)) continue;

      // Apply deferred cut now that the cutter enters the cell
      const victim = pendingCuts.get(p);
      if (victim && victim.alive) this.kill(victim, p, "cut");
      if (!p.alive) continue;

      const onOwn = this.grid.get(nx, ny) === p.id;

      if (!p.outside) {
        if (!onOwn) {
          // Leave land — trail starts on the first outside cell only
          p.outside = true;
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

    victim.respawnAt = this.nowMs() + CONFIG.respawnDelayMs + this.rng() * 400;
  }

  /** @param {Player} p */
  respawn(p) {
    const others = this.players.filter((o) => o !== p && o.alive).map((o) => ({ x: o.x, y: o.y }));
    const radius = CONFIG.startTerritory + (p.isHuman ? CONFIG.humanStartBonus : 0);
    const spawn = this._spawnAway(others, radius, !!p.isHuman);
    if (!spawn) {
      // No clear pad — retry next window
      p.respawnAt = performance.now() + 500;
      return;
    }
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
    const end = this.endedAt || this.nowMs();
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

/** Prefer inward, then any in-bounds step that is not own trail. */
function faceSafe(p, grid) {
  const preferred = faceInward(p.x, p.y);
  const ordered = [preferred, ...DIR_LIST.filter((d) => d !== preferred)];
  for (const d of ordered) {
    const x = p.x + d.x;
    const y = p.y + d.y;
    if (!grid.inBounds(x, y)) continue;
    if (p.hasTrailAt(x, y)) continue;
    return d;
  }
  return preferred;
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
