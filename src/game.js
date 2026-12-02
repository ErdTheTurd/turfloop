import { CONFIG, DIRS, DIR_LIST, SKINS, TEAM, opposite, botAggression } from "./config.js";
import { Grid } from "./grid.js";
import { Player, resetEntityIds } from "./player.js";
import { chooseBotDir } from "./bots.js";
import { Effects } from "./effects.js";
import { mulberry32 } from "./rng.js";
import {
  POWERUP_DEFS,
  findPickupCell,
  rollPowerUpType,
  invisDurationTicks,
} from "./powerups.js";

/**
 * Core simulation. Pure-ish / networking-ready.
 * Controllers: human | bot | remote (remote intents via setPlayerDir).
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
    this.rng = Math.random;
    this.nowMs = () => performance.now();
    /** @type {"individual"|"team"} */
    this.mode = "individual";
    /** @type {Array<{x:number,y:number,type:string,id:number}>} */
    this.pickups = [];
    this._pickupSeq = 1;
    /** @type {Player|null} */
    this.teleportPicker = null;
    this.coinsEarned = 0;
  }

  /**
   * @param {string} nickname
   * @param {{seed?: number, botCount?: number, freezeTicks?: number, mode?: "individual"|"team"}} [opts]
   */
  start(nickname, opts = {}) {
    resetEntityIds();
    this.grid.clear();
    this.players.length = 0;
    this.pickups.length = 0;
    this.teleportPicker = null;
    this.tick = 0;
    this.accum = 0;
    this.running = true;
    this.over = false;
    this.overReason = "";
    this.startedAt = this.nowMs();
    this.endedAt = 0;
    this.humanPeakPct = 0;
    this.overKind = "";
    this.coinsEarned = 0;
    this.seed = opts.seed != null ? opts.seed | 0 : (Math.random() * 1e9) | 0;
    this.rng = mulberry32(this.seed);
    this.freezeTicks = opts.freezeTicks != null ? opts.freezeTicks : CONFIG.roundFreezeTicks;
    this.humanEdgeForgiveLeft = CONFIG.humanEdgeForgive;
    this.mode = opts.mode === "team" ? "team" : "individual";
    this.effects.clear();
    this.effects.refreshMotionPref();

    const botCount = opts.botCount != null ? opts.botCount : CONFIG.botCount;
    const skins = SKINS.map((s) => ({ ...s }));
    const nick = (nickname || "You").slice(0, 12);
    skins[0].name = nick;

    const used = [];
    const humanTeam = this.mode === "team" ? "red" : null;

    {
      const radius = CONFIG.startTerritory + CONFIG.humanStartBonus;
      const spawn =
        this.mode === "team"
          ? this._spawnTeam("red", used, radius)
          : this._spawnAway(used, radius, true);
      if (!spawn) throw new Error("Turfloop: failed to place human spawn");
      used.push(spawn);
      const dir = faceInward(spawn.x, spawn.y);
      const p = new Player(skins[0], spawn, dir, {
        controller: "human",
        team: humanTeam,
        displayName: nick,
      });
      p.graceTicks = CONFIG.spawnGraceTicks + CONFIG.humanGraceBonus;
      this.grid.paintBlock(spawn.x, spawn.y, radius, p.territoryId);
      p.cellsOwned = this.grid.countOwner(p.territoryId);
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
      let team = null;
      if (this.mode === "team") team = i % 2 === 0 ? "red" : "blue";
      const spawn =
        this.mode === "team"
          ? this._spawnTeam(team, used, CONFIG.startTerritory)
          : this._spawnAway(used, CONFIG.startTerritory, false);
      if (!spawn) throw new Error(`Turfloop: failed to place bot spawn ${i}`);
      used.push(spawn);
      const dir = faceInward(spawn.x, spawn.y);
      const p = new Player(skin, spawn, dir, {
        controller: "bot",
        team,
        displayName: skin.name,
      });
      p.graceTicks = CONFIG.spawnGraceTicks;
      this.grid.paintBlock(spawn.x, spawn.y, CONFIG.startTerritory, p.territoryId);
      p.cellsOwned = this.grid.countOwner(p.territoryId);
      this.players.push(p);
    }
  }

  _spawnAway(used, radius, preferCenter = false) {
    const rand = this.rng;
    const strict = CONFIG.minSpawnSeparation;
    const pad = radius * 2 + 2;
    if (preferCenter) {
      const cx = (CONFIG.cols / 2) | 0;
      const cy = (CONFIG.rows / 2) | 0;
      if (this.grid.footprintEmpty(cx, cy, radius)) return { x: cx, y: cy };
    }
    for (const phase of [
      { minSep: strict, attempts: 200 },
      { minSep: Math.max(pad, (strict * 0.65) | 0), attempts: 200 },
      { minSep: pad, attempts: 240 },
    ]) {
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

  _spawnTeam(team, used, radius) {
    const rand = this.rng;
    const mid = (CONFIG.cols / 2) | 0;
    for (let attempt = 0; attempt < 120; attempt++) {
      const x =
        team === "red"
          ? 6 + ((rand() * (mid - radius - 10)) | 0)
          : mid + 6 + ((rand() * (CONFIG.cols - mid - radius - 10)) | 0);
      const y = 6 + ((rand() * (CONFIG.rows - 12)) | 0);
      if (!this.grid.footprintEmpty(x, y, radius)) continue;
      if (!used.every((u) => Math.hypot(u.x - x, u.y - y) >= CONFIG.minSpawnSeparation * 0.7)) continue;
      return { x, y };
    }
    return this._spawnAway(used, radius, false);
  }

  ownsCell(p, x, y) {
    const id = p.territoryId;
    const i = this.grid.idx(x, y);
    return this.grid.owner[i] === id || this.grid.cloak[i] === id;
  }

  setHumanDir(dir) {
    this.setPlayerDir(this.human, dir);
  }

  setPlayerDir(p, dir) {
    if (!p || !p.alive || this.over) return;
    if (this.teleportPicker) return;
    if (this.freezeTicks > 0 && p.isHuman) {
      p.dir = dir;
      p.nextDir = dir;
      return;
    }
    p.setDirection(dir);
  }

  setHumanBoost(on) {
    if (this.human) this.human.wantBoost = !!on;
  }

  /** @param {number} slot 0..4 */
  activateInventorySlot(slot, player = this.human) {
    if (!player || !player.alive || this.over) return false;
    if (slot < 0 || slot >= player.inventory.length) return false;
    const type = player.inventory[slot];
    player.inventory.splice(slot, 1);
    return this._activatePower(player, type);
  }

  activatePowerType(type, player = this.human) {
    if (!player || !player.alive) return false;
    const idx = player.inventory.indexOf(type);
    if (idx < 0) return false;
    player.inventory.splice(idx, 1);
    return this._activatePower(player, type);
  }

  _activatePower(p, type) {
    this.effects.powerActivate?.(p.x, p.y, POWERUP_DEFS[type]?.color || "#fff");
    switch (type) {
      case "shield":
        p.shieldTicks = CONFIG.shieldTicks;
        return true;
      case "invis":
        p.invisTicks = invisDurationTicks(this.rng);
        return true;
      case "speed":
        p.speedTicks = CONFIG.speedBuffTicks;
        return true;
      case "magnet":
        p.magnetReady = true;
        return true;
      case "freeze":
        this._castFreeze(p);
        return true;
      case "paint": {
        const cloaked = p.invisible;
        const gained = this.grid.paintBlob(
          p.x,
          p.y,
          CONFIG.paintBombRadius,
          p.territoryId,
          cloaked,
          this._claimCells
        );
        p.justClaimed = gained;
        this.effects.fillSweep(this._claimCells.slice(0, 200), p.skin.fill);
        this._refreshOwnership();
        return true;
      }
      case "teleport":
        this.teleportPicker = p;
        return true;
      default:
        return false;
    }
  }

  _castFreeze(caster) {
    for (const o of this.players) {
      if (!o.alive || o === caster) continue;
      if (this.mode === "team" && o.team && o.team === caster.team) continue;
      const d = Math.hypot(o.x - caster.x, o.y - caster.y);
      if (d <= 10) {
        o.slowTicks = Math.max(o.slowTicks, CONFIG.freezeSlowTicks);
      }
    }
  }

  /** Complete teleport aim to grid cell. */
  confirmTeleport(gx, gy) {
    const p = this.teleportPicker;
    if (!p || !p.alive) {
      this.teleportPicker = null;
      return false;
    }
    gx = gx | 0;
    gy = gy | 0;
    if (!this.grid.inBounds(gx, gy)) return false;
    p.clearTrail();
    p.x = gx;
    p.y = gy;
    p.outside = !this.ownsCell(p, gx, gy);
    this.effects.teleportBurst?.(gx, gy, p.skin.trail);
    this.teleportPicker = null;
    return true;
  }

  cancelTeleport() {
    this.teleportPicker = null;
  }

  update(dtMs) {
    if (!this.running) return;
    this.effects.update(dtMs / 1000);
    if (this.over) return;
    // While aiming teleport, freeze simulation for fairness
    if (this.teleportPicker) return;

    this.accum += dtMs;
    const step = CONFIG.tickMs;
    if (this.accum > step * 5) this.accum = step * 5;
    while (this.accum >= step) {
      this.accum -= step;
      this.step();
    }
  }

  step() {
    this.tick++;
    const now = this.nowMs();

    for (const p of this.players) {
      if (!p.alive && p.respawnAt && now >= p.respawnAt) this.respawn(p);
    }

    if (this.freezeTicks > 0) {
      this.freezeTicks--;
      if (this.freezeTicks === 0) {
        for (const p of this.players) p.moveAcc = 0;
      }
      return;
    }

    this._spawnPickups();
    this._tickBoostAndStatus();
    this._botIntents();
    this._applyTurns();
    this._resolveMoves();
    this._pickupCollect();
    this._checkFreezeProximity();
    this._refreshOwnership();
    this._checkWin();
  }

  _spawnPickups() {
    if (this.tick % CONFIG.pickupSpawnEveryTicks !== 0) return;
    if (this.pickups.length >= CONFIG.pickupMaxOnMap) return;
    const avoid = [
      ...this.pickups,
      ...this.players.filter((p) => p.alive).map((p) => ({ x: p.x, y: p.y })),
    ];
    const cell = findPickupCell(this.grid, avoid, this.rng);
    if (!cell) return;
    this.pickups.push({
      x: cell.x,
      y: cell.y,
      type: rollPowerUpType(this.rng),
      id: this._pickupSeq++,
    });
  }

  _tickBoostAndStatus() {
    for (const p of this.players) {
      if (!p.alive) continue;
      const wasInvis = p.invisible;
      p.tickStatuses();
      if (wasInvis && !p.invisible) {
        this.grid.revealCloak(p.territoryId);
        this.effects.powerActivate?.(p.x, p.y, "#b59bff");
      }

      const onOwn = this.ownsCell(p, p.x, p.y);
      p.boosting = !!(p.wantBoost && p.boostMeter > 0.02 && !p.frozen);
      if (p.boosting) {
        p.boostMeter = Math.max(0, p.boostMeter - CONFIG.boostDrain);
        if (p.boostMeter <= 0) p.boosting = false;
      } else if (onOwn && !p.outside) {
        p.boostMeter = Math.min(1, p.boostMeter + CONFIG.boostRefill);
      }

      p.moveAcc += p.speedMul();
    }
  }

  _botIntents() {
    for (const p of this.players) {
      if (!p.alive || !p.isBot) continue;
      // visible players for bot (hide invisible enemies)
      const visible = this.players.filter((o) => {
        if (o === p || !o.alive) return true;
        if (o.invisible) return false;
        return true;
      });
      const d = chooseBotDir(p, this.grid, visible, this.tick, this);
      p.setDirection(d);
      // occasional boost / power use
      if (p.outside && p.boostMeter > 0.4 && this.rng() < 0.08) p.wantBoost = true;
      else if (!p.outside) p.wantBoost = false;
      if (p.inventory.length && this.rng() < 0.01) {
        this.activateInventorySlot(0, p);
      }
    }
  }

  _applyTurns() {
    for (const p of this.players) {
      if (!p.alive || p.frozen) continue;
      if (!opposite(p.dir, p.nextDir)) p.dir = p.nextDir;
      if (p.isBot && p.graceTicks > 0 && !p.outside) stayOnLand(p, this, this.grid);
    }
  }

  _resolveMoves() {
    // Multi-step for boost/speed via moveAcc
    let guard = 0;
    while (guard++ < 4) {
      const movers = [];
      for (const p of this.players) {
        if (!p.alive || p.frozen) continue;
        if (p.moveAcc < 1) continue;
        movers.push(p);
      }
      if (!movers.length) break;
      for (const p of movers) p.moveAcc -= 1;
      this._moveBatch(movers);
    }
  }

  /**
   * @param {Player[]} batch
   */
  _moveBatch(batch) {
    /** @type {Map<number, Player[]>} */
    const headClaims = new Map();
    /** @type {Set<Player>} */
    const movers = new Set();
    /** @type {Map<Player, {victim:Player, key:number}>} */
    const pendingCuts = new Map();

    for (const p of batch) {
      if (!p.alive) continue;
      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;

      if (!this.grid.inBounds(nx, ny)) {
        if (p.graceTicks > 0 || (p.isHuman && this.humanEdgeForgiveLeft > 0)) {
          if (p.isHuman && p.graceTicks <= 0) this.humanEdgeForgiveLeft--;
          const safe = faceSafe(p, this.grid);
          p.dir = safe;
          p.nextDir = safe;
          continue;
        }
        this.kill(p, null, "edge");
        continue;
      }

      if (p.isBot && p.graceTicks > 0 && !p.outside && !this.ownsCell(p, nx, ny)) {
        continue;
      }

      if (p.hasTrailAt(nx, ny)) {
        this.kill(p, null, "self-trail");
        continue;
      }

      for (const o of this.players) {
        if (!o.alive || o === p) continue;
        if (o.graceTicks > 0 || p.graceTicks > 0) continue;
        if (o.shielded) continue;
        if (!o.hasTrailAt(nx, ny)) continue;
        if (this.mode === "team" && p.team && o.team === p.team) continue;
        const agg = botAggression(this.tick);
        if (p.isBot && o.isHuman && agg < 0.45) break;
        const key = o.trailKey(nx, ny);
        pendingCuts.set(p, { victim: o, key });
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

    const occupiedStay = new Set();
    for (const p of this.players) {
      if (p.alive && !movers.has(p)) occupiedStay.add(p.y * CONFIG.cols + p.x);
    }

    for (const p of batch) {
      if (!p.alive || !movers.has(p)) continue;
      const nx = p.x + p.dir.x;
      const ny = p.y + p.dir.y;
      if (!this.grid.inBounds(nx, ny)) continue;
      const destKey = ny * CONFIG.cols + nx;
      const liveGroup = (headClaims.get(destKey) || []).filter((q) => q.alive && movers.has(q));
      if (liveGroup.length > 1) continue;
      if (occupiedStay.has(destKey)) continue;

      const cut = pendingCuts.get(p);
      if (cut && cut.victim.alive) {
        if (cut.victim.frozen) {
          const hits = (cut.victim.trailHits.get(cut.key) || 0) + 1;
          cut.victim.trailHits.set(cut.key, hits);
          if (hits >= CONFIG.freezeTrailHits) this.kill(cut.victim, p, "cut");
        } else {
          this.kill(cut.victim, p, "cut");
        }
      }
      if (!p.alive) continue;

      const onOwn = this.ownsCell(p, nx, ny);
      const wide = p.boosting;

      if (!p.outside) {
        if (!onOwn) {
          p.outside = true;
          p.pushTrailStep(nx, ny, p.dir, wide, (x, y) => this.grid.inBounds(x, y));
        }
      } else if (onOwn) {
        this._closeLoop(p);
      } else {
        p.pushTrailStep(nx, ny, p.dir, wide, (x, y) => this.grid.inBounds(x, y));
      }

      p.x = nx;
      p.y = ny;
      p.aliveTicks++;
      if (p.graceTicks > 0) p.graceTicks--;
    }
  }

  _closeLoop(p) {
    const core = p.trailCore.slice();
    const cloaked = p.invisible;
    const gained = this.grid.claimLoop(p.territoryId, core, this._claimCells, cloaked);
    let extra = 0;
    if (p.magnetReady) {
      p.magnetReady = false;
      const ringCells = [];
      extra = this.grid.expandRing(
        p.territoryId,
        this._claimCells.length ? this._claimCells : core,
        CONFIG.magnetRing,
        cloaked,
        ringCells
      );
      for (const c of ringCells) this._claimCells.push(c);
    }
    p.clearTrail();
    p.justClaimed = gained + extra;
    const fx = this._claimCells.slice(0, Math.min(420, this._claimCells.length));
    this.effects.fillSweep(fx, p.skin.fill);
    if (p.justClaimed > 0) {
      this.effects.scorePop(p.x, p.y, `+${pct(p.justClaimed, this.totalCells)}%`, p.skin.trail);
    }
  }

  _pickupCollect() {
    for (const p of this.players) {
      if (!p.alive) continue;
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const pk = this.pickups[i];
        if (pk.x !== p.x || pk.y !== p.y) continue;
        if (p.addPowerUp(/** @type {any} */ (pk.type))) {
          this.effects.pickupBurst?.(pk.x, pk.y, POWERUP_DEFS[pk.type]?.color || "#fff");
          this.pickups.splice(i, 1);
        }
      }
    }
  }

  _checkFreezeProximity() {
    for (const a of this.players) {
      if (!a.alive || a.slowTicks <= 0 || a.frozen) continue;
      for (const b of this.players) {
        if (!b.alive || b === a) continue;
        if (this.mode === "team" && a.team && a.team === b.team) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) <= CONFIG.freezeProximity) {
          a.frozenTicks = Math.max(a.frozenTicks, CONFIG.freezeHardTicks);
          a.slowTicks = 0;
        }
      }
    }
  }

  _refreshOwnership() {
    for (const p of this.players) {
      p.cellsOwned = this.grid.countOwner(p.territoryId);
      const pctOwned = (p.cellsOwned / this.totalCells) * 100;
      // In team mode personal best still tracks team share
      if (pctOwned > p.bestPct) p.bestPct = pctOwned;
    }
    if (this.human) {
      const hp = (this.human.cellsOwned / this.totalCells) * 100;
      if (hp > this.humanPeakPct) this.humanPeakPct = hp;
    }
  }

  _checkWin() {
    if (!this.human || !this.human.alive) return;
    if (this.mode === "team") {
      const red = this.grid.countOwnerPublic(TEAM.red.id) + this._cloakCount(TEAM.red.id);
      const blue = this.grid.countOwnerPublic(TEAM.blue.id) + this._cloakCount(TEAM.blue.id);
      const my = this.human.team === "red" ? red : blue;
      if (my / this.totalCells >= 0.55) this.endRound("victory", "Your team owns the grid.");
      return;
    }
    if (this.human.cellsOwned / this.totalCells >= 0.55) {
      this.endRound("victory", "You own the grid.");
    }
  }

  _cloakCount(id) {
    let n = 0;
    for (let i = 0; i < this.grid.cloak.length; i++) if (this.grid.cloak[i] === id) n++;
    return n;
  }

  kill(victim, killer, reason) {
    if (!victim.alive) return;
    victim.alive = false;
    this.effects.knockout(victim.x, victim.y, victim.skin.trail);
    victim.clearTrail();
    // In team mode, don't wipe whole team land on one death
    if (this.mode !== "team") {
      this.grid.clearOwner(victim.territoryId);
      victim.cellsOwned = 0;
    } else {
      victim.cellsOwned = this.grid.countOwner(victim.territoryId);
    }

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

  respawn(p) {
    const others = this.players.filter((o) => o !== p && o.alive).map((o) => ({ x: o.x, y: o.y }));
    const radius = CONFIG.startTerritory + (p.isHuman ? CONFIG.humanStartBonus : 0);
    const spawn =
      this.mode === "team" && p.team
        ? this._spawnTeam(p.team, others, radius)
        : this._spawnAway(others, radius, !!p.isHuman);
    if (!spawn) {
      p.respawnAt = this.nowMs() + 500;
      return;
    }
    const dir = faceInward(spawn.x, spawn.y);
    p.reset(spawn, dir);
    p.graceTicks = CONFIG.spawnGraceTicks + (p.isHuman ? CONFIG.humanGraceBonus : 0);
    this.grid.paintBlock(spawn.x, spawn.y, radius, p.territoryId);
    p.cellsOwned = this.grid.countOwner(p.territoryId);
  }

  humanEdgeDistance() {
    if (!this.human || !this.human.alive) return 99;
    const { x, y } = this.human;
    return Math.min(x, y, CONFIG.cols - 1 - x, CONFIG.rows - 1 - y);
  }

  endRound(kind, detail) {
    if (this.over) return;
    this.over = true;
    this.running = false;
    this.endedAt = this.nowMs();
    this.overReason = detail;
    this.overKind = kind;
    this.teleportPicker = null;
  }

  leaderboard() {
    if (this.mode === "team") {
      const red = this.grid.countOwner(TEAM.red.id);
      const blue = this.grid.countOwner(TEAM.blue.id);
      return [
        {
          id: TEAM.red.id,
          name: "Red Team",
          color: TEAM.red.fill,
          pct: (red / this.totalCells) * 100,
          kills: this.players.filter((p) => p.team === "red").reduce((s, p) => s + p.kills, 0),
          alive: true,
          you: this.human?.team === "red",
          team: "red",
        },
        {
          id: TEAM.blue.id,
          name: "Blue Team",
          color: TEAM.blue.fill,
          pct: (blue / this.totalCells) * 100,
          kills: this.players.filter((p) => p.team === "blue").reduce((s, p) => s + p.kills, 0),
          alive: true,
          you: this.human?.team === "blue",
          team: "blue",
        },
      ].sort((a, b) => b.pct - a.pct);
    }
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

function stayOnLand(p, game, grid) {
  const nx = p.x + p.dir.x;
  const ny = p.y + p.dir.y;
  if (grid.inBounds(nx, ny) && game.ownsCell(p, nx, ny)) return;
  const opts = DIR_LIST.filter((d) => !opposite(p.dir, d));
  for (const d of opts) {
    const x = p.x + d.x;
    const y = p.y + d.y;
    if (grid.inBounds(x, y) && game.ownsCell(p, x, y)) {
      p.dir = d;
      p.nextDir = d;
      return;
    }
  }
}
