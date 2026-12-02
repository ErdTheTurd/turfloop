import { CONFIG, DIRS, DIR_LIST, SKINS, TEAM, opposite, botAggression } from "./config.js";
import { Grid } from "./grid.js";
import { Player, resetEntityIds, formatDisplayName } from "./player.js";
import { chooseBotDir } from "./bots.js";
import { Effects } from "./effects.js";
import { mulberry32 } from "./rng.js";
import {
  POWERUP_DEFS,
  findPickupCell,
  rollPowerUpType,
  invisDurationTicks,
} from "./powerups.js";
import {
  resetStructureIds,
  spawnNeutralTurrets,
  makeSentry,
  makeTurret,
  makeWall,
  makeMine,
  wallBlocks,
  captureTurretsInTerritory,
  countDefenses,
} from "./structures.js";
import {
  applyLoadoutToInventory,
  loadUpgrades,
  startRadiusBonus,
  mineDetectorRange,
  consumeGear,
} from "./economy.js";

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
    /** @type {Array<{ kind: "got"|"full", type?: string, slot?: number }>} */
    this.pickupNotices = [];
    /** @type {Player|null} */
    this.teleportPicker = null;
    this.coinsEarned = 0;
    /** @type {import('./structures.js').Structure[]} */
    this.structures = [];
    /** @type {{player: Player, kind: string}|null} */
    this.placeMode = null;
    /** Human upgrades snapshot for the round */
    this.upgrades = loadUpgrades();
    this.detectorRange = 0;
    /** When true, humans respawn (limited lives) instead of ending on first death */
    this.multiplayer = false;
    /** @type {Map<number, number>} lives remaining per player id (MP humans) */
    this.livesLeft = new Map();
    /** Local human out of lives in MP — spectate while the round continues. */
    this.localOut = false;
    /** Timestamp when localOut started (freezes coin time). */
    this.localOutAt = 0;
    /** Lobby background demo — no round timer / win pressure. */
    this.lobbyIdle = false;
  }

  /**
   * @param {string} nickname
   * @param {{seed?: number, botCount?: number, freezeTicks?: number, mode?: "individual"|"team"}} [opts]
   */
  start(nickname, opts = {}) {
    resetEntityIds();
    resetStructureIds();
    this.grid.clear();
    this.players.length = 0;
    this.pickups.length = 0;
    this.pickupNotices.length = 0;
    this.structures.length = 0;
    this.teleportPicker = null;
    this.placeMode = null;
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
    this.livesLeft = new Map();
    this.localOut = false;
    this.localOutAt = 0;
    if (!opts.keepLobbyIdle) this.lobbyIdle = false;
    this.seed = opts.seed != null ? opts.seed | 0 : (Math.random() * 1e9) | 0;
    this.rng = mulberry32(this.seed);
    this.freezeTicks = opts.freezeTicks != null ? opts.freezeTicks : CONFIG.roundFreezeTicks;
    this.humanEdgeForgiveLeft = CONFIG.humanEdgeForgive;
    this.mode = opts.mode === "team" ? "team" : "individual";
    this.upgrades = opts.upgrades || loadUpgrades();
    this.detectorRange = mineDetectorRange(this.upgrades.mine_detector);
    this.effects.clear();
    this.effects.refreshMotionPref();

    const botCount = opts.botCount != null ? opts.botCount : CONFIG.botCount;
    const skins = SKINS.map((s) => ({ ...s }));
    const nick = (nickname || "You").slice(0, 12);
    skins[0].name = nick;

    const used = [];
    const humanTeam = this.mode === "team" ? "red" : null;
    const rally = startRadiusBonus(this.upgrades);

    {
      const radius = CONFIG.startTerritory + CONFIG.humanStartBonus + rally;
      const spawn =
        this.mode === "team"
          ? this._spawnTeam("red", used, radius)
          : this._spawnAway(used, radius, true);
      if (!spawn) throw new Error("Loopr: failed to place human spawn");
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
      if (Array.isArray(opts.startLoadout)) {
        for (const t of opts.startLoadout) p.addPowerUp(/** @type {any} */ (t));
      } else if (!opts.skipLoadout) {
        applyLoadoutToInventory(p);
      }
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
      if (!spawn) throw new Error(`Loopr: failed to place bot spawn ${i}`);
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

    if (!opts.skipStructures) {
      this.structures = spawnNeutralTurrets(this.grid, this.rng, CONFIG.neutralTurretCount);
    }

    this._resetLives();
  }

  /** Local or remote human seat — never bots. */
  isLifeParticipant(p) {
    return !!p && (p.controller === "human" || p.controller === "remote");
  }

  _resetLives() {
    this.livesLeft = new Map();
    for (const p of this.players) this._ensureLives(p);
  }

  _ensureLives(p) {
    if (!this.isLifeParticipant(p)) return;
    if (!this.livesLeft.has(p.id)) {
      this.livesLeft.set(p.id, Math.max(1, CONFIG.humanLives | 0));
    }
  }

  /** Any local/remote human still alive or waiting to respawn. */
  _humansStillInRound() {
    return this.players.some((p) => this.isLifeParticipant(p) && (p.alive || p.respawnAt));
  }

  /** Local player eliminated — show coin summary while host round continues. */
  markLocalOut(detail) {
    if (this.localOut) return;
    this.localOut = true;
    this.localOutAt = this.nowMs();
    this.overKind = "knockout";
    this.overReason = detail || "Out of lives.";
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

  /** Begin placing a gear item (consumes stash on successful place). */
  beginPlace(kind, player = this.human) {
    if (!player || !player.alive || this.over || player.flying) return false;
    if (!["sentry", "turret", "wall", "mine", "scout"].includes(kind)) return false;
    if (kind === "scout") {
      if (player.isHuman && !consumeGear("scout")) return false;
      this._activateScout(player);
      return true;
    }
    this.placeMode = { player, kind };
    this.teleportPicker = null;
    return true;
  }

  cancelPlace() {
    this.placeMode = null;
  }

  /**
   * Confirm placement at grid cell. Human spends stash; bots place free under cap.
   * @param {number} gx
   * @param {number} gy
   */
  confirmPlace(gx, gy) {
    const mode = this.placeMode;
    if (!mode) return false;
    const p = mode.player;
    if (!p?.alive) {
      this.placeMode = null;
      return false;
    }
    gx = gx | 0;
    gy = gy | 0;
    if (!this.grid.inBounds(gx, gy)) return false;
    if (countDefenses(this.structures, p.territoryId) >= CONFIG.defenseCapPerRound) {
      this.placeMode = null;
      return false;
    }
    const kind = mode.kind;
    if (kind === "sentry" || kind === "turret" || kind === "wall") {
      if (!this.ownsCell(p, gx, gy)) return false;
    }
    if (p.isHuman && !consumeGear(kind)) {
      this.placeMode = null;
      return false;
    }
    let s = null;
    if (kind === "sentry") s = makeSentry(gx, gy, p.territoryId, p.team);
    else if (kind === "turret") s = makeTurret(gx, gy, p.territoryId, p.team);
    else if (kind === "wall") {
      const horiz = Math.abs(p.dir.x) >= Math.abs(p.dir.y);
      s = makeWall(gx, gy, p.territoryId, p.team, horiz);
      s.cells = s.cells.filter((c) => this.grid.inBounds(c.x, c.y));
    } else if (kind === "mine") s = makeMine(gx, gy, p.territoryId, p.team);
    if (!s) return false;
    this.structures.push(s);
    this.effects.powerActivate?.(gx, gy, p.skin.trail);
    this.placeMode = null;
    return true;
  }

  toggleHelicopter(player = this.human) {
    if (!player || !player.alive || this.over) return false;
    if (player.isHuman && !(this.upgrades.helicopter > 0)) return false;
    if (player.flying) {
      this._landHelicopter(player);
      return true;
    }
    if (player.heliCooldown > 0 || player.frozen) return false;
    player.clearTrail();
    player.flying = true;
    player.outside = false;
    player.heliFuel = CONFIG.heliFuelTicks;
    player.wantBoost = false;
    this.effects.teleportBurst?.(player.x, player.y, "#ffe066");
    return true;
  }

  _landHelicopter(p) {
    if (!p.flying) return;
    p.flying = false;
    p.heliFuel = 0;
    p.heliCooldown = CONFIG.heliCooldownTicks;
    p.landVulnTicks = CONFIG.heliLandVulnTicks;
    p.outside = !this.ownsCell(p, p.x, p.y);
    // Dropping into enemy land: start a fresh trail if outside
    if (p.outside) {
      p.pushTrailStep(p.x, p.y, p.dir, false, (x, y) => this.grid.inBounds(x, y));
    }
    this.effects.teleportBurst?.(p.x, p.y, p.skin.trail);
  }

  _activateScout(p) {
    const near = CONFIG.scoutNearLand;
    for (const o of this.players) {
      if (!o.alive || o === p) continue;
      if (!o.invisible) continue;
      if (this.mode === "team" && o.team && o.team === p.team) continue;
      // Near caster's land: sample around opponent
      let close = false;
      for (let dy = -near; dy <= near && !close; dy++) {
        for (let dx = -near; dx <= near; dx++) {
          const x = o.x + dx;
          const y = o.y + dy;
          if (!this.grid.inBounds(x, y)) continue;
          if (this.ownsCell(p, x, y)) {
            close = true;
            break;
          }
        }
      }
      if (close || Math.hypot(o.x - p.x, o.y - p.y) <= near) {
        o.revealedTicks = Math.max(o.revealedTicks, CONFIG.scoutRevealTicks);
      }
    }
    this.effects.powerActivate?.(p.x, p.y, "#9ad7ff");
  }

  /** @param {number} slot 0..4 */
  activateInventorySlot(slot, player = this.human) {
    if (!player || !player.alive || this.over) return false;
    if (slot < 0 || slot >= player.inventory.length) return false;
    const type = player.inventory[slot];
    player.inventory.splice(slot, 1);
    return this._activatePower(player, type);
  }

  activateInventorySlotFor(player, slot) {
    return this.activateInventorySlot(slot, player);
  }

  toggleHelicopterFor(player) {
    return this.toggleHelicopter(player);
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
    p.snapVisual(gx, gy);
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
    if (this.over) {
      this.advanceVisuals(dtMs);
      return;
    }
    if (!this.lobbyIdle && CONFIG.roundMs > 0 && this.elapsedMs() >= CONFIG.roundMs) {
      this.endRound("timeup", "Time's up — round over.");
      this.advanceVisuals(dtMs);
      return;
    }
    // While aiming teleport / placing gear, freeze simulation for fairness
    if (!(this.teleportPicker || this.placeMode)) {
      this.accum += dtMs;
      const step = CONFIG.tickMs;
      if (this.accum > step * 5) this.accum = step * 5;
      while (this.accum >= step) {
        this.accum -= step;
        this.step();
      }
    }
    this.advanceVisuals(dtMs);
  }

  /** Glide heads every frame (also called on MP clients that don't host the sim). */
  advanceVisuals(dtMs) {
    for (const p of this.players) {
      if (!p.alive) {
        p.snapVisual(p.x, p.y);
        continue;
      }
      p.advanceVisual(dtMs);
      const dn = p.dir?.name || "RIGHT";
      if (p._animDirName !== dn) {
        p.squash = 1;
        p._animDirName = dn;
      }
      if (p.squash > 0) p.squash = Math.max(0, p.squash - dtMs / 140);
      if (p.gulp > 0) p.gulp = Math.max(0, p.gulp - dtMs / 220);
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
    this._tickHelicopter();
    this._tickStructures();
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
      p.boosting = !!(p.wantBoost && p.boostMeter > 0.02 && !p.frozen && !p.flying);
      if (p.boosting) {
        p.boostMeter = Math.max(0, p.boostMeter - CONFIG.boostDrain);
        if (p.boostMeter <= 0) p.boosting = false;
      } else if (onOwn && !p.outside && !p.flying) {
        p.boostMeter = Math.min(1, p.boostMeter + CONFIG.boostRefill);
      }

      p.moveAcc += p.speedMul();
    }
  }

  _tickHelicopter() {
    for (const p of this.players) {
      if (!p.alive || !p.flying) continue;
      p.heliFuel--;
      if (p.heliFuel <= 0) this._landHelicopter(p);
    }
  }

  /** Progress cue while a living player's trail surrounds a turret cell. */
  _updateTurretCaptureProgress() {
    for (const s of this.structures) {
      if (s.kind !== "turret") continue;
      let best = 0;
      for (const p of this.players) {
        if (!p.alive || !p.outside || p.flying || p.trailCore.length < 4) continue;
        if (s.ownerId === p.territoryId) continue;
        // Count distinct trail-core cells in a 3-radius around the turret
        let near = 0;
        const need = 8;
        for (const c of p.trailCore) {
          if (Math.abs(c.x - s.x) <= 3 && Math.abs(c.y - s.y) <= 3) near++;
        }
        best = Math.max(best, Math.min(1, near / need));
      }
      s.captureProgress = best;
    }
  }

  _tickStructures() {
    // Sentries
    for (let i = this.structures.length - 1; i >= 0; i--) {
      const s = this.structures[i];
      if (s.kind !== "sentry") continue;
      let hit = null;
      for (const o of this.players) {
        if (!o.alive || o.flying) continue;
        if (o.territoryId === s.ownerId) continue;
        if (this.mode === "team" && o.team && o.team === s.team) continue;
        if (o.graceTicks > 0 || o.shielded) continue;
        if (Math.hypot(o.x - s.x, o.y - s.y) <= CONFIG.sentryRange) {
          hit = o;
          break;
        }
      }
      if (hit) {
        this.kill(hit, null, "sentry");
        s.zaps = (s.zaps || 0) + 1;
        this.effects.knockout(hit.x, hit.y, "#ff8fab");
        if (s.zaps >= CONFIG.sentryMaxZaps) this.structures.splice(i, 1);
      }
    }

    // Capture progress: trail wrapping an unowned/enemy turret
    this._updateTurretCaptureProgress();

    // Turrets — wind-up telegraph, aim line, then visible shot
    for (const s of this.structures) {
      if (s.kind !== "turret" || s.ownerId == null) continue;
      let target = null;
      let aimX = s.x;
      let aimY = s.y;
      let tKey = null;
      for (const o of this.players) {
        if (!o.alive || o.flying) continue;
        if (o.territoryId === s.ownerId) continue;
        if (this.mode === "team" && o.team && o.team === s.team) continue;
        if (o.graceTicks > 0 || o.shielded) continue;
        const dh = Math.hypot(o.x - s.x, o.y - s.y);
        if (dh <= CONFIG.turretRange) {
          target = o;
          aimX = o.x;
          aimY = o.y;
          tKey = o.y * CONFIG.cols + o.x;
          break;
        }
        for (const c of o.trail) {
          if (Math.hypot(c.x - s.x, c.y - s.y) <= CONFIG.turretRange) {
            target = o;
            aimX = c.x;
            aimY = c.y;
            tKey = c.y * CONFIG.cols + c.x;
            break;
          }
        }
        if (target) break;
      }
      if (!target) {
        s.windup = 0;
        s.targetKey = null;
        s.aimX = s.x;
        s.aimY = s.y;
        continue;
      }
      s.aimX = aimX;
      s.aimY = aimY;
      if (s.targetKey !== tKey) {
        s.targetKey = tKey;
        s.windup = 1;
      } else {
        s.windup = (s.windup || 0) + 1;
      }
      if ((s.windup || 0) >= CONFIG.turretWindupTicks) {
        this.effects.laserShot?.(s.x, s.y, aimX, aimY, "#ff8a5c");
        this.kill(target, null, "turret");
        this.effects.knockout(target.x, target.y, "#e8897c");
        s.windup = 0;
        s.targetKey = null;
      }
    }

    // Mines
    for (let i = this.structures.length - 1; i >= 0; i--) {
      const s = this.structures[i];
      if (s.kind !== "mine" || s.spent) continue;
      for (const o of this.players) {
        if (!o.alive || o.flying) continue;
        if (o.x !== s.x || o.y !== s.y) continue;
        if (o.territoryId === s.ownerId) continue;
        if (this.mode === "team" && o.team && o.team === s.team) continue;
        o.frozenTicks = Math.max(o.frozenTicks, CONFIG.mineFreezeTicks);
        o.slowTicks = 0;
        s.spent = true;
        this.effects.powerActivate?.(s.x, s.y, "#9ad7ff");
        this.structures.splice(i, 1);
        break;
      }
    }
  }

  _botIntents() {
    for (const p of this.players) {
      if (!p.alive || !p.isBot) continue;
      const visible = this.players.filter((o) => {
        if (o === p || !o.alive) return true;
        if (o.effectivelyInvisible) return false;
        return true;
      });
      const d = chooseBotDir(p, this.grid, visible, this.tick, this);
      p.setDirection(d);
      if (p.outside && p.boostMeter > 0.4 && this.rng() < 0.08) p.wantBoost = true;
      else if (!p.outside) p.wantBoost = false;
      if (p.inventory.length && this.rng() < 0.01) {
        this.activateInventorySlot(0, p);
      }
      // Occasional free defense placement under cap
      if (
        !p.outside &&
        this.tick > 80 &&
        this.rng() < 0.004 &&
        countDefenses(this.structures, p.territoryId) < Math.min(2, CONFIG.defenseCapPerRound)
      ) {
        const kind = this.rng() < 0.5 ? "sentry" : "mine";
        const ox = p.x + ((this.rng() * 5) | 0) - 2;
        const oy = p.y + ((this.rng() * 5) | 0) - 2;
        if (this.grid.inBounds(ox, oy)) {
          if (kind === "sentry" && this.ownsCell(p, ox, oy)) {
            this.structures.push(makeSentry(ox, oy, p.territoryId, p.team));
          } else if (kind === "mine") {
            this.structures.push(makeMine(ox, oy, p.territoryId, p.team));
          }
        }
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
        // Soft edge: prefer bounce over death at the slower pace
        const canForgive =
          CONFIG.softEdgeBounce ||
          p.graceTicks > 0 ||
          p.flying ||
          (p.isHuman && this.humanEdgeForgiveLeft > 0) ||
          p.isBot;
        if (canForgive) {
          if (p.isHuman && p.graceTicks <= 0 && !p.flying && this.humanEdgeForgiveLeft > 0) {
            this.humanEdgeForgiveLeft--;
          }
          const safe = faceSafe(p, this.grid);
          p.dir = safe;
          p.nextDir = safe;
          continue;
        }
        this.kill(p, null, "edge");
        continue;
      }

      if (p.isBot && p.graceTicks > 0 && !p.outside && !p.flying && !this.ownsCell(p, nx, ny)) {
        continue;
      }

      if (
        !p.flying &&
        wallBlocks(this.structures, nx, ny, p.territoryId, p.team)
      ) {
        const safe = faceSafe(p, this.grid);
        p.dir = safe;
        p.nextDir = safe;
        continue;
      }

      // Self-collision uses centerline only — boost side-width is for enemies to cut
      if (!p.flying && p.hasCoreTrailAt(nx, ny)) {
        this.kill(p, null, "self-trail");
        continue;
      }

      for (const o of this.players) {
        if (!o.alive || o === p) continue;
        if (o.flying) continue; // can't cut a flyer
        if (p.flying) continue; // flyer doesn't cut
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

      if (p.flying) {
        // Fly: no trail, no claim — just relocate (can enter enemy land)
      } else if (!p.outside) {
        if (!onOwn) {
          p.outside = true;
          p.pushTrailStep(nx, ny, p.dir, wide, (x, y) => this.grid.inBounds(x, y));
        }
      } else if (onOwn) {
        this._closeLoop(p);
      } else {
        p.pushTrailStep(nx, ny, p.dir, wide, (x, y) => this.grid.inBounds(x, y));
      }

      const ox = p.x;
      const oy = p.y;
      p.x = nx;
      p.y = ny;
      const cellMs = CONFIG.tickMs / Math.max(0.35, p.speedMul() || CONFIG.baseSpeed);
      p.queueCellGlide(ox, oy, nx, ny, cellMs);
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
    const captured = captureTurretsInTerritory(this.structures, this.grid, p.territoryId, p.team);
    if (captured > 0) {
      this.effects.scorePop(p.x, p.y, "TURRET", "#ffe066");
      for (const s of this.structures) {
        if (s.kind === "turret" && s.ownerId === p.territoryId) s.captureProgress = 0;
      }
    }
    p.clearTrail();
    p.justClaimed = gained + extra;
    if (p.justClaimed > 0) p.gulp = 1;
    const fx = this._claimCells.slice(0, Math.min(280, this._claimCells.length));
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
        const before = p.inventory.length;
        if (p.addPowerUp(/** @type {any} */ (pk.type))) {
          this.effects.pickupBurst?.(pk.x, pk.y, POWERUP_DEFS[pk.type]?.color || "#fff");
          if (p === this.human) {
            this.pickupNotices.push({
              kind: "got",
              type: pk.type,
              slot: before,
            });
          }
          this.pickups.splice(i, 1);
        } else if (p === this.human && before >= CONFIG.inventoryMax && !pk._fullTold) {
          pk._fullTold = true;
          this.pickupNotices.push({ kind: "full" });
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
    if (this.lobbyIdle) return;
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

    // Solo: first human death ends the round (reliable coin-award screen).
    if (victim.isHuman && !this.multiplayer) {
      this.endRound("knockout", reasonLabel(reason, killer));
      return;
    }

    if (this.multiplayer && this.isLifeParticipant(victim)) {
      this._ensureLives(victim);
      const left = Math.max(0, (this.livesLeft.get(victim.id) ?? CONFIG.humanLives) - 1);
      this.livesLeft.set(victim.id, left);
      if (left <= 0) {
        victim.respawnAt = 0;
        // Local human out → spectate + coin summary; round stays host-authoritative.
        if (victim === this.human) {
          this.markLocalOut(reasonLabel(reason, killer));
        }
        // Round ends only when no local/remote humans remain in play.
        if (!this._humansStillInRound()) {
          this.endRound("knockout", "All players eliminated.");
        }
        return;
      }
    }

    victim.respawnAt = this.nowMs() + CONFIG.respawnDelayMs + this.rng() * 400;
  }

  respawn(p) {
    const others = this.players.filter((o) => o !== p && o.alive).map((o) => ({ x: o.x, y: o.y }));
    const rally = p.isHuman ? startRadiusBonus(this.upgrades) : 0;
    const radius = CONFIG.startTerritory + (p.isHuman ? CONFIG.humanStartBonus : 0) + rally;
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
    // Preserve local-out knockout copy unless the round ends on timer/victory.
    if (!this.localOut || kind === "timeup" || kind === "victory") {
      this.overKind = kind;
      this.overReason = detail;
    } else if (detail) {
      this.overReason = detail;
    }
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
        you: p === this.human,
      }))
      .sort((a, b) => b.pct - a.pct);
  }

  elapsedMs() {
    const end = this.endedAt || (this.localOut ? this.localOutAt : 0) || this.nowMs();
    return Math.max(0, end - this.startedAt);
  }

  // --- Multiplayer helpers (host authority) ---

  /** Promote a player to the local human seat (joiner / host migration). */
  _netClaimLocal(p) {
    if (!p) return;
    p.controller = "human";
    p.isHuman = true;
    p.isBot = false;
    p.baseName = p.baseName || p.name;
    p.name = formatDisplayName(p.baseName, false);
    this.human = p;
    this._ensureLives(p);
  }

  _netRemovePlayer(p) {
    if (!p) return;
    const i = this.players.indexOf(p);
    if (i >= 0) this.players.splice(i, 1);
    if (this.human === p) {
      this.human = this.players.find((x) => x.isHuman) || null;
    }
  }

  _netPaletteFor(seed, nick) {
    const hues = ["#c75245", "#3f73ad", "#d4922a", "#2f9791", "#915684", "#5a8f4a", "#b56a3a", "#4a6fa5"];
    let h = 0;
    const s = String(seed || nick || "p");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const fill = hues[h % hues.length];
    return { fill, trail: fill, head: fill };
  }

  _netAddBot(mode = this.mode) {
    const usedIds = new Set(this.players.map((p) => p.id));
    let skin = SKINS.find((s) => !s.isHuman && !usedIds.has(s.id));
    if (!skin) {
      const id = 20 + this.players.length;
      const pal = this._netPaletteFor(`bot-${id}`, `Bot${id}`);
      skin = {
        id,
        name: `Bot${id}`,
        fill: pal.fill,
        trail: pal.trail,
        head: pal.head,
        persona: "claimer",
      };
    }
    const others = this.players.filter((o) => o.alive).map((o) => ({ x: o.x, y: o.y }));
    let team = null;
    if (mode === "team") {
      const redN = this.players.filter((p) => p.team === "red").length;
      const blueN = this.players.filter((p) => p.team === "blue").length;
      team = redN <= blueN ? "red" : "blue";
    }
    const spawn =
      mode === "team" && team
        ? this._spawnTeam(team, others, CONFIG.startTerritory)
        : this._spawnAway(others, CONFIG.startTerritory, false);
    if (!spawn) return null;
    const dir = faceInward(spawn.x, spawn.y);
    const p = new Player(skin, spawn, dir, { controller: "bot", team, displayName: skin.name });
    p.graceTicks = CONFIG.spawnGraceTicks;
    this.grid.paintBlock(spawn.x, spawn.y, CONFIG.startTerritory, p.territoryId);
    p.cellsOwned = this.grid.countOwner(p.territoryId);
    this.players.push(p);
    return p;
  }

  /**
   * Turn an existing bot into a remote human (keeps territory / entity id).
   * Prefer this over failing to spawn when the arena is crowded.
   */
  _netAdoptBotAsRemote(peerId, nick) {
    const bot = this.players.find((p) => p.isBot);
    if (!bot) return null;
    const pal = this._netPaletteFor(peerId, nick);
    bot.controller = "remote";
    bot.isBot = false;
    bot.isHuman = false;
    bot.netPeerId = peerId;
    bot.baseName = nick;
    bot.name = nick;
    bot.skin = { ...bot.skin, name: nick, fill: pal.fill, trail: pal.trail, head: pal.head, isHuman: false };
    bot.graceTicks = CONFIG.spawnGraceTicks + CONFIG.humanGraceBonus;
    bot.clearTrail();
    this._ensureLives(bot);
    return bot;
  }

  _netAddRemoteHuman(peerId, nick, mode = this.mode) {
    if (this.players.some((p) => p.netPeerId === peerId)) {
      return this.players.find((p) => p.netPeerId === peerId) || null;
    }
    const usedIds = new Set(this.players.map((p) => p.id));
    let skin = SKINS.find((s) => !s.isHuman && !usedIds.has(s.id));
    const pal = this._netPaletteFor(peerId, nick);
    if (!skin) {
      const id = 30 + this.players.length;
      skin = { id, name: nick, fill: pal.fill, trail: pal.trail, head: pal.head };
    } else {
      skin = { ...skin, name: nick, fill: pal.fill, trail: pal.trail, head: pal.head };
    }
    skin = { ...skin, isHuman: false };
    const others = this.players.filter((o) => o.alive).map((o) => ({ x: o.x, y: o.y }));
    let team = null;
    if (mode === "team") {
      const redN = this.players.filter((p) => p.team === "red").length;
      const blueN = this.players.filter((p) => p.team === "blue").length;
      team = redN <= blueN ? "red" : "blue";
    }
    const radius = CONFIG.startTerritory + CONFIG.humanStartBonus;
    const spawn =
      mode === "team" && team
        ? this._spawnTeam(team, others, radius)
        : this._spawnAway(others, radius, false);
    if (!spawn) return this._netAdoptBotAsRemote(peerId, nick);
    const dir = faceInward(spawn.x, spawn.y);
    const p = new Player(skin, spawn, dir, {
      controller: "remote",
      team,
      displayName: nick,
      netPeerId: peerId,
    });
    p.graceTicks = CONFIG.spawnGraceTicks + CONFIG.humanGraceBonus;
    this.grid.paintBlock(spawn.x, spawn.y, radius, p.territoryId);
    p.cellsOwned = this.grid.countOwner(p.territoryId);
    this.players.push(p);
    this._ensureLives(p);
    return p;
  }

  _netSpawnFromWire(row, localPeerId) {
    const isLocal = !!(row.peer && row.peer === localPeerId);
    const isBot = !isLocal && row.ctrl === "bot";
    const skin = {
      id: row.sid || 1,
      name: row.name || "Player",
      fill: row.fill || "#349e63",
      trail: row.trailC || "#6ed49a",
      head: row.head || "#1f7a48",
      isHuman: isLocal,
    };
    const spawn = { x: row.x ?? 10, y: row.y ?? 10 };
    const p = new Player(skin, spawn, DIRS.RIGHT, {
      controller: isLocal ? "human" : isBot ? "bot" : "remote",
      team: row.team || null,
      displayName: row.name || "Player",
      netPeerId: row.peer || null,
    });
    if (row.eid) p.entityId = row.eid;
    p._visReady = false; // first row apply snaps pose
    this.players.push(p);
    if (isLocal) this._netClaimLocal(p);
    return p;
  }

  _netApplyPlayerRow(p, row, localPeerId) {
    const isLocal = !!(row.peer && row.peer === localPeerId);
    const wantBot = !isLocal && row.ctrl === "bot";

    // Keep controller flags in sync with the wire every snap (fixes bot→human adopt).
    if (isLocal) {
      p.controller = "human";
      p.isHuman = true;
      p.isBot = false;
    } else if (wantBot) {
      p.controller = "bot";
      p.isHuman = false;
      p.isBot = true;
    } else {
      p.controller = "remote";
      p.isHuman = false;
      p.isBot = false;
    }

    p.baseName = row.name || p.baseName;
    p.name = formatDisplayName(p.baseName, p.isBot);
    if (row.peer) p.netPeerId = row.peer;
    else if (wantBot) p.netPeerId = null;
    p.team = row.team || null;
    p.alive = !!row.alive;
    p.cellsOwned = row.owned | 0;
    p.kills = row.kills | 0;
    p.boostMeter = (row.boost | 0) / 100;
    p.flying = !!row.flying;
    if (row.fill) p.skin.fill = row.fill;
    if (row.trailC) p.skin.trail = row.trailC;
    if (row.head) p.skin.head = row.head;
    if (row.sid) p.id = row.sid;
    if (row.shield) p.shieldTicks = Math.max(p.shieldTicks, 1);
    p.graceTicks = row.grace | 0;

    if (row.x != null && row.y != null) {
      const nx = row.x | 0;
      const ny = row.y | 0;
      if (row.dir) {
        const d = DIRS[row.dir] || p.dir;
        p.dir = d;
        p.nextDir = d;
      }
      p.outside = !!row.out;
      const manhattan = Math.abs(nx - p.x) + Math.abs(ny - p.y);
      if (!p.alive || !p._visReady || manhattan > 4) {
        p.x = nx;
        p.y = ny;
        p.snapVisual(nx, ny);
        p._visReady = true;
      } else if (manhattan > 0) {
        p.setNetVisualTarget(nx, ny, p.dir);
      } else {
        p.x = nx;
        p.y = ny;
      }
      if (Array.isArray(row.tr)) {
        p.clearTrail();
        for (let i = 0; i + 1 < row.tr.length; i += 2) p.pushTrailCell(row.tr[i], row.tr[i + 1]);
        if (Array.isArray(row.tc)) {
          p.trailCore.length = 0;
          p.trailCoreSet.clear();
          for (let i = 0; i + 1 < row.tc.length; i += 2) {
            const x = row.tc[i];
            const y = row.tc[i + 1];
            p.trailCore.push({ x, y });
            p.trailCoreSet.add(p.trailKey(x, y));
          }
        }
      }
    } else if (row.invis && !isLocal) {
      p.clearTrail();
      p.invisTicks = Math.max(p.invisTicks, 2);
    }

    if (isLocal) {
      if (Array.isArray(row.inv)) p.inventory = row.inv.slice();
      if (row.invisT != null) p.invisTicks = row.invisT | 0;
      if (row.heliF != null) p.heliFuel = row.heliF | 0;
      if (row.heliCd != null) p.heliCooldown = row.heliCd | 0;
      this._netClaimLocal(p);
    } else if (row.invis) {
      p.invisTicks = Math.max(p.invisTicks, 2);
    } else {
      p.invisTicks = 0;
    }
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
    case "turret":
      return "Turret fire";
    case "sentry":
      return "Sentry zap";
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
    if (p.hasCoreTrailAt(x, y)) continue;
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
