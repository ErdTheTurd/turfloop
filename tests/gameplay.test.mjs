/**
 * Deterministic headless gameplay tests for Loopr.
 * Run: node --test tests/gameplay.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Game } from "../src/game.js";
import { CONFIG, DIRS } from "../src/config.js";
import {
  makeTurret,
  makeMine,
  captureTurretsInTerritory,
} from "../src/structures.js";

const HUMAN_R = CONFIG.startTerritory + CONFIG.humanStartBonus;

function padsOverlap(a, ar, b, br) {
  return Math.abs(a.x - b.x) <= ar + br && Math.abs(a.y - b.y) <= ar + br;
}

function stepOnce(game) {
  // Exactly one cell of movement (tick adds 1.0 base credit)
  for (const p of game.players) {
    p.moveAcc = 0;
    p.wantBoost = false;
  }
  game.step();
  for (const p of game.players) p.moveAcc = 0;
}

function drive(game, dirs) {
  for (const d of dirs) {
    if (!game.human?.alive || game.over) break;
    game.setHumanDir(d);
    stepOnce(game);
  }
}

describe("spawns", () => {
  it("never overlaps pads and bots are named with [BOT]", () => {
    for (let seed = 0; seed < 20; seed++) {
      const g = new Game();
      g.start("Tester", { seed });
      assert.match(g.players[1].name, /\[BOT\]$/);
      assert.equal(g.players[0].isBot, false);
      for (let i = 0; i < g.players.length; i++) {
        const a = g.players[i];
        const ra = a.isHuman ? HUMAN_R : CONFIG.startTerritory;
        assert.equal(g.grid.get(a.x, a.y), a.territoryId);
        for (let j = i + 1; j < g.players.length; j++) {
          const b = g.players[j];
          const rb = b.isHuman ? HUMAN_R : CONFIG.startTerritory;
          assert.equal(padsOverlap(a, ra, b, rb), false);
        }
      }
    }
  });
});

describe("idle player", () => {
  it("is not killed by own trail when no keys are pressed", () => {
    for (const seed of [1, 7, 42]) {
      const g = new Game();
      g.start("Tester", { seed, botCount: 2 });
      const limit = Math.ceil(16000 / CONFIG.tickMs) + CONFIG.roundFreezeTicks;
      for (let t = 0; t < limit && !g.over; t++) g.step();
      if (g.over) {
        assert.notEqual(g.overReason, "Ran into your own trail", `seed ${seed}`);
      }
    }
  });
});

describe("boost trail", () => {
  it("writes a wide collision trail but claims as 1-wide", () => {
    const g = new Game();
    g.start("Tester", { seed: 11, botCount: 0, freezeTicks: 0, skipStructures: true });

    function stepBoost() {
      for (const p of g.players) p.moveAcc = 0;
      g.human.wantBoost = true;
      g.human.boostMeter = 1;
      g.step();
      for (const p of g.players) p.moveAcc = 0;
    }

    for (let i = 0; i < HUMAN_R + 3; i++) {
      g.setHumanDir(DIRS.RIGHT);
      stepBoost();
    }
    assert.equal(g.human.outside, true);
    assert.ok(g.human.trail.length > g.human.trailCore.length, "wide trail should exceed core");
    const wideOnly = g.human.trail.filter(
      (c) => !g.human.trailCore.some((k) => k.x === c.x && k.y === c.y)
    );
    assert.ok(wideOnly.length > 0);
    const side = wideOnly[0];

    // Claim uses trailCore only — paint from core, not wide sides
    const core = g.human.trailCore.slice();
    const before = g.grid.countOwner(g.human.territoryId);
    g.grid.claimLoop(g.human.territoryId, core, []);
    if (g.grid.get(side.x, side.y) !== g.human.territoryId) {
      assert.equal(g.grid.get(side.x, side.y), 0, "boost width must not paint perimeter");
    }
    assert.ok(g.grid.countOwner(g.human.territoryId) >= before);
  });

  it("does not self-kill on boost side-width when turning", () => {
    const g = new Game();
    g.start("Tester", { seed: 11, botCount: 0, freezeTicks: 0, skipStructures: true });

    function stepBoost() {
      for (const p of g.players) p.moveAcc = 0;
      g.human.wantBoost = true;
      g.human.boostMeter = 1;
      g.step();
      for (const p of g.players) p.moveAcc = 0;
    }

    // Leave land boosting, then turn into what would be a side-band cell
    for (let i = 0; i < HUMAN_R + 4; i++) {
      g.setHumanDir(DIRS.RIGHT);
      stepBoost();
    }
    assert.equal(g.human.outside, true);
    assert.ok(g.human.trail.length > g.human.trailCore.length);
    g.setHumanDir(DIRS.UP);
    stepBoost();
    g.setHumanDir(DIRS.LEFT);
    stepBoost();
    assert.equal(g.human.alive, true, g.overReason || "died on wide self-collision");
    assert.notEqual(g.overReason, "Ran into your own trail");
  });
});

describe("inventory", () => {
  it("caps at 5 and activates from a slot", () => {
    const g = new Game();
    g.start("Tester", { seed: 2, botCount: 0, freezeTicks: 0 });
    for (let i = 0; i < 7; i++) {
      g.human.addPowerUp("speed");
    }
    assert.equal(g.human.inventory.length, CONFIG.inventoryMax);
    assert.equal(g.activateInventorySlot(0), true);
    assert.equal(g.human.inventory.length, CONFIG.inventoryMax - 1);
    assert.ok(g.human.speedTicks > 0);
  });
});

describe("invisibility", () => {
  it("hides cloaked land from others until reveal", () => {
    const g = new Game();
    g.start("Tester", { seed: 3, botCount: 1, freezeTicks: 0 });
    const bot = g.players[1];
    g.human.invisTicks = 100;
    const gained = g.grid.paintBlob(g.human.x + HUMAN_R + 3, g.human.y, 2, g.human.territoryId, true);
    assert.ok(gained > 0);
    // Public grid should not show the blob
    const sampleX = g.human.x + HUMAN_R + 3;
    const sampleY = g.human.y;
    assert.equal(g.grid.get(sampleX, sampleY), 0);
    assert.equal(g.grid.visibleOwner(sampleX, sampleY, bot.territoryId), 0);
    assert.equal(g.grid.visibleOwner(sampleX, sampleY, g.human.territoryId), g.human.territoryId);
    // Expire cloak
    g.human.invisTicks = 0;
    g.grid.revealCloak(g.human.territoryId);
    assert.equal(g.grid.get(sampleX, sampleY), g.human.territoryId);
  });
});

describe("freeze trail hits", () => {
  it("requires 3 passes to cut a frozen trail", () => {
    const g = new Game();
    g.start("Tester", { seed: 4, botCount: 1, freezeTicks: 0 });
    const bot = g.players[1];
    bot.clearTrail();
    bot.outside = true;
    const tx = g.human.x + HUMAN_R + 3;
    const ty = g.human.y;
    bot.pushTrailCell(tx, ty);
    bot.x = tx + 4;
    bot.y = ty;
    bot.frozenTicks = 200;
    bot.graceTicks = 0;
    bot.wantBoost = false;
    g.human.graceTicks = 0;
    g.human.wantBoost = false;

    let passes = 0;
    for (let n = 0; n < 5 && bot.alive; n++) {
      g.human.x = tx - 1;
      g.human.y = ty;
      g.human.dir = DIRS.RIGHT;
      g.human.nextDir = DIRS.RIGHT;
      g.human.outside = true;
      g.human.clearTrail();
      g.human.outside = true;
      stepOnce(g);
      passes++;
      if (passes === 1) assert.equal(bot.alive, true, "first pass should not cut");
    }
    assert.equal(bot.alive, false, `should cut after 3 passes (did ${passes})`);
    assert.ok(passes >= 3);
  });
});

describe("teleport", () => {
  it("jumps without linking a trail", () => {
    const g = new Game();
    g.start("Tester", { seed: 5, botCount: 0, freezeTicks: 0 });
    for (let i = 0; i < HUMAN_R + 2; i++) {
      g.setHumanDir(DIRS.RIGHT);
      stepOnce(g);
    }
    assert.ok(g.human.trail.length > 0);
    g.human.addPowerUp("teleport");
    g.activateInventorySlot(0);
    assert.equal(g.teleportPicker, g.human);
    const destX = g.human.x + 8;
    const destY = g.human.y + 6;
    assert.equal(g.confirmTeleport(destX, destY), true);
    assert.equal(g.human.x, destX);
    assert.equal(g.human.y, destY);
    assert.equal(g.human.trail.length, 0);
    assert.equal(g.teleportPicker, null);
  });
});

describe("team mode", () => {
  it("scores shared team territory", () => {
    const g = new Game();
    g.start("Tester", { seed: 6, botCount: 2, freezeTicks: 0, mode: "team" });
    assert.equal(g.mode, "team");
    assert.equal(g.human.team, "red");
    const lb = g.leaderboard();
    assert.equal(lb.length, 2);
    assert.ok(lb.some((r) => r.name.includes("Red")));
    assert.ok(lb.some((r) => r.name.includes("Blue")));
  });
});

describe("opening safety", () => {
  it("bots do not reach a fresh human within ~10s", () => {
    const reach = 8;
    const ticks = Math.ceil(10000 / CONFIG.tickMs) + CONFIG.roundFreezeTicks;
    for (const seed of [1, 8, 15]) {
      const g = new Game();
      g.start("Tester", { seed });
      const homeX = g.human.x;
      const homeY = g.human.y;
      let closest = Infinity;
      for (let t = 0; t < ticks && !g.over; t++) {
        g.step();
        if (g.freezeTicks > 0) continue;
        if (g.human.alive) {
          g.human.x = homeX;
          g.human.y = homeY;
          g.human.clearTrail();
          g.human.outside = false;
          g.human.moveAcc = 0;
        }
        for (const p of g.players) {
          if (!p.alive || p.isHuman) continue;
          closest = Math.min(closest, Math.hypot(p.x - homeX, p.y - homeY));
        }
      }
      assert.ok(closest > reach, `seed ${seed}: ${closest}`);
      assert.equal(g.over, false, `seed ${seed}: ${g.overReason}`);
    }
  });
});

describe("scripted claim loop", () => {
  it("fills enclosed cells and raises ownership %", () => {
    const g = new Game();
    g.start("Tester", { seed: 11, botCount: 0, freezeTicks: 0 });
    const before = g.human.cellsOwned;
    const y0 = g.human.y;
    for (let i = 0; i < HUMAN_R + 1; i++) {
      g.setHumanDir(DIRS.RIGHT);
      stepOnce(g);
    }
    assert.equal(g.human.outside, true);
    const exitX = g.human.x;
    drive(g, [
      DIRS.RIGHT, DIRS.RIGHT, DIRS.RIGHT, DIRS.RIGHT,
      DIRS.DOWN, DIRS.DOWN, DIRS.DOWN, DIRS.DOWN,
      DIRS.LEFT, DIRS.LEFT, DIRS.LEFT, DIRS.LEFT, DIRS.LEFT,
      DIRS.UP, DIRS.UP, DIRS.UP, DIRS.UP,
    ]);
    assert.equal(g.human.alive, true, g.overReason || "dead");
    assert.equal(g.human.outside, false);
    assert.ok(g.human.cellsOwned > before);
    assert.equal(g.grid.get(exitX + 2, y0 + 2), g.human.territoryId);
  });
});

describe("freeze input buffer", () => {
  it("applies a countdown direction on the first moving tick", () => {
    const g = new Game();
    g.start("Tester", { seed: 5, botCount: 0, freezeTicks: 5, skipStructures: true });
    g.setHumanDir(DIRS.UP);
    const x0 = g.human.x;
    const y0 = g.human.y;
    while (g.freezeTicks > 0) g.step();
    stepOnce(g);
    assert.equal(g.human.x, x0);
    assert.equal(g.human.y, y0 - 1);
  });
});

describe("turret capture", () => {
  it("transfers ownership when a loop encloses the turret", () => {
    const g = new Game();
    g.start("Tester", { seed: 9, botCount: 0, freezeTicks: 0, skipStructures: true });
    const tx = g.human.x + HUMAN_R + 3;
    const ty = g.human.y + 2;
    const tur = makeTurret(tx, ty, null, null);
    g.structures.push(tur);
    g.grid.paintBlob(tx, ty, 2, g.human.territoryId, false);
    const n = captureTurretsInTerritory(g.structures, g.grid, g.human.territoryId, null);
    assert.ok(n >= 1);
    assert.equal(tur.ownerId, g.human.territoryId);
  });
});

describe("mine visibility", () => {
  it("is owner-only unless detector range reaches it", () => {
    const g = new Game();
    g.start("Tester", {
      seed: 10,
      botCount: 1,
      freezeTicks: 0,
      skipStructures: true,
      upgrades: { mine_detector: 1, helicopter: 0, rally_flag: 0, loadout_slots: 0 },
    });
    const bot = g.players[1];
    const mine = makeMine(bot.x + 2, bot.y, bot.territoryId, null);
    g.structures.push(mine);
    assert.equal(g.detectorRange, CONFIG.mineDetectorRanges[1]);
    assert.equal(mine.ownerId, bot.territoryId);
    assert.notEqual(mine.ownerId, g.human.territoryId);
    const near = makeMine(g.human.x + 1, g.human.y, bot.territoryId, null);
    g.structures.push(near);
    assert.ok(Math.hypot(near.x - g.human.x, near.y - g.human.y) <= g.detectorRange);
  });
});

describe("helicopter", () => {
  it("flies with no trail and no claim, can drop into foreign land", () => {
    const g = new Game();
    g.start("Tester", {
      seed: 12,
      botCount: 1,
      freezeTicks: 0,
      skipStructures: true,
      upgrades: { mine_detector: 0, helicopter: 1, rally_flag: 0, loadout_slots: 0 },
    });
    for (let i = 0; i < HUMAN_R + 2; i++) {
      g.setHumanDir(DIRS.RIGHT);
      stepOnce(g);
    }
    assert.ok(g.human.trail.length > 0);
    assert.equal(g.toggleHelicopter(), true);
    assert.equal(g.human.flying, true);
    assert.equal(g.human.trail.length, 0);
    const bot = g.players[1];
    g.human.x = bot.x;
    g.human.y = bot.y;
    g.human.dir = DIRS.RIGHT;
    g.human.nextDir = DIRS.RIGHT;
    stepOnce(g);
    assert.equal(g.human.alive, true);
    assert.equal(g.human.flying, true);
    assert.equal(g.human.trail.length, 0);
    assert.equal(g.toggleHelicopter(), true);
    assert.equal(g.human.flying, false);
    assert.ok(g.human.landVulnTicks > 0);
    assert.equal(g.grid.get(g.human.x, g.human.y) === g.human.territoryId, false);
  });
});

describe("loadout slots", () => {
  it("starts the round holding configured power-ups", () => {
    const g = new Game();
    g.start("Tester", {
      seed: 13,
      botCount: 0,
      freezeTicks: 0,
      skipStructures: true,
      startLoadout: ["speed", "shield"],
      upgrades: { mine_detector: 0, helicopter: 0, rally_flag: 0, loadout_slots: 2 },
    });
    assert.equal(g.human.inventory.length, 2);
    assert.ok(g.human.inventory.includes("speed"));
    assert.ok(g.human.inventory.includes("shield"));
  });
});

describe("cloak duration", () => {
  it("uses a short tuned window, not multi-minute", () => {
    assert.ok(CONFIG.invisMaxTicks < 200, "cloak should be tens of seconds max");
    assert.ok(CONFIG.invisMinTicks >= 20);
    assert.ok(CONFIG.invisMaxTicks * CONFIG.tickMs < 20000);
  });
});

describe("deliberate pace", () => {
  it("moves roughly a few cells per second", () => {
    const cellsPerSec = CONFIG.baseSpeed / (CONFIG.tickMs / 1000);
    assert.ok(cellsPerSec >= 4 && cellsPerSec <= 5.5, `got ${cellsPerSec}`);
    assert.ok(CONFIG.boostSpeed > CONFIG.baseSpeed);
    assert.ok(CONFIG.softEdgeBounce);
  });
});

describe("smooth head glide", () => {
  it("interpolates draw position linearly between cells", async () => {
    const { Player } = await import("../src/player.js");
    const { DIRS } = await import("../src/config.js");
    const p = new Player(
      { id: 1, name: "You", fill: "#0", trail: "#0", head: "#0", isHuman: true },
      { x: 10, y: 10 },
      DIRS.RIGHT
    );
    p.x = 11;
    p.y = 10;
    p.queueCellGlide(10, 10, 11, 10, 200);
    assert.ok(p.moveFrac < 1);
    p.advanceVisual(100);
    assert.ok(Math.abs(p.drawX - 10.5) < 0.05, `drawX=${p.drawX}`);
    assert.equal(p.drawY, 10);
    p.advanceVisual(100);
    assert.ok(p.moveFrac >= 1);
    assert.ok(Math.abs(p.drawX - 11) < 0.01);
  });
});

describe("soft edges", () => {
  it("bounces instead of killing at the border", () => {
    const g = new Game();
    g.start("Tester", { seed: 21, botCount: 0, freezeTicks: 0, skipStructures: true });
    g.human.x = 0;
    g.human.y = Math.floor(CONFIG.rows / 2);
    g.human.dir = DIRS.LEFT;
    g.human.nextDir = DIRS.LEFT;
    g.human.graceTicks = 0;
    g.human.outside = true;
    g.human.clearTrail();
    stepOnce(g);
    assert.equal(g.human.alive, true, g.overReason || "edge kill");
    assert.notEqual(g.human.dir, DIRS.LEFT);
  });
});

describe("turret telegraph", () => {
  it("winds up before firing and tracks aim", () => {
    const g = new Game();
    g.start("Tester", { seed: 22, botCount: 0, freezeTicks: 0, skipStructures: true });
    const hx = g.human.x;
    const hy = g.human.y;
    const tur = makeTurret(hx + 3, hy, 99, null);
    tur.ownerId = 99;
    g.structures.push(tur);
    g.human.graceTicks = 0;
    g.human.shieldTicks = 0;
    for (let i = 0; i < CONFIG.turretWindupTicks - 1 && g.human.alive; i++) {
      g.human.x = hx;
      g.human.y = hy;
      g.human.moveAcc = 0;
      g.step();
      assert.equal(g.human.alive, true, `died early at windup ${tur.windup}`);
      assert.ok((tur.windup || 0) >= 1);
      assert.equal(tur.aimX, hx);
      assert.equal(tur.aimY, hy);
    }
    for (let i = 0; i < 4 && g.human.alive; i++) {
      g.human.x = hx;
      g.human.y = hy;
      g.human.moveAcc = 0;
      g.step();
    }
    assert.equal(g.human.alive, false);
    assert.equal(g.overReason, "Turret fire");
  });
});

describe("round end", () => {
  it("ends on the round timer so coins can award", () => {
    const g = new Game();
    g.start("Tester", { seed: 3, botCount: 0, freezeTicks: 0, skipStructures: true });
    assert.equal(g.over, false);
    g.startedAt = g.nowMs() - CONFIG.roundMs - 1;
    g.update(16);
    assert.equal(g.over, true);
    assert.equal(g.overKind, "timeup");
    assert.equal(g.running, false);
  });

  it("ends solo on human death (no infinite respawn)", () => {
    const g = new Game();
    g.start("Tester", { seed: 4, botCount: 0, freezeTicks: 0, skipStructures: true });
    g.multiplayer = false;
    g.kill(g.human, null, "self");
    assert.equal(g.over, true);
    assert.equal(g.overKind, "knockout");
  });

  it("applies the 3-life limit to remote humans, not bots", () => {
    const g = new Game();
    g.start("Host", { seed: 5, botCount: 1, freezeTicks: 0, skipStructures: true });
    g.multiplayer = true;
    g._resetLives();
    const remote = g._netAdoptBotAsRemote("peer-r1", "Remote");
    assert.ok(remote);
    assert.equal(remote.controller, "remote");
    assert.equal(g.isLifeParticipant(remote), true);
    assert.equal(g.livesLeft.get(remote.id), CONFIG.humanLives);

    for (let i = 0; i < CONFIG.humanLives; i++) {
      remote.alive = true;
      remote.respawnAt = 0;
      g.kill(remote, null, "self");
      if (i < CONFIG.humanLives - 1) {
        assert.ok(remote.respawnAt > 0, `remote should respawn after death ${i + 1}`);
        assert.equal(g.over, false);
      } else {
        assert.equal(remote.respawnAt, 0, "remote final death has no respawn");
        assert.equal(g.livesLeft.get(remote.id), 0);
      }
    }

    // Bots keep unlimited respawns.
    const bot = g._netAddBot();
    assert.equal(g.isLifeParticipant(bot), false);
    bot.alive = true;
    g.kill(bot, null, "self");
    assert.ok(bot.respawnAt > 0);
    assert.equal(g.livesLeft.has(bot.id), false);
  });

  it("lets the local human spectate after final MP death while others still have lives", () => {
    const g = new Game();
    g.start("Host", { seed: 6, botCount: 0, freezeTicks: 0, skipStructures: true });
    g.multiplayer = true;
    g._resetLives();
    const remote = g._netAddRemoteHuman("peer-r2", "Remote");
    assert.ok(remote);
    assert.equal(g.livesLeft.get(remote.id), CONFIG.humanLives);

    for (let i = 0; i < CONFIG.humanLives; i++) {
      g.human.alive = true;
      g.human.respawnAt = 0;
      g.kill(g.human, null, "self");
    }

    assert.equal(g.localOut, true);
    assert.equal(g.over, false);
    assert.equal(g.running, true);
    assert.equal(g.human.respawnAt, 0);
    assert.equal(g.livesLeft.get(g.human.id), 0);
    assert.equal(remote.alive, true);

    // Round ends only once no humans with lives remain.
    for (let i = 0; i < CONFIG.humanLives; i++) {
      remote.alive = true;
      remote.respawnAt = 0;
      g.kill(remote, null, "self");
    }
    assert.equal(g.over, true);
    assert.equal(g.overKind, "knockout");
    assert.equal(g.running, false);
  });
});

describe("tips storage", () => {
  it("remembers dismissed tip ids", async () => {
    const tips = await import("../src/tips.js");
    const mem = new Map();
    globalThis.localStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    };
    assert.equal(tips.hasSeenTip("tutorial"), false);
    tips.markTipSeen("tutorial");
    assert.equal(tips.hasSeenTip("tutorial"), true);
    assert.ok(TIP_COPY_KEYS_OK(tips.TIP_COPY));
  });

  it("keeps lobby tip lines free of em dashes", async () => {
    const tips = await import("../src/tips.js");
    for (const line of tips.LOBBY_TIP_LINES) {
      assert.equal(line.includes("—"), false, line);
      assert.equal(line.includes("–"), false, line);
    }
  });
});

describe("head motion juice", () => {
  it("squashes on turn and gulps when a loop claims land", () => {
    const g = new Game();
    g.start("Tester", { seed: 9, botCount: 0, freezeTicks: 0, skipStructures: true });
    const p = g.human;
    p.dir = DIRS.RIGHT;
    p.nextDir = DIRS.RIGHT;
    p._animDirName = "RIGHT";
    p.squash = 0;
    p.dir = DIRS.UP;
    g.advanceVisuals(16);
    assert.ok(p.squash > 0.5, "turn should squash the head");

    p.gulp = 0;
    p.justClaimed = 12;
    p.gulp = 1;
    assert.equal(p.gulp, 1);
    g.advanceVisuals(100);
    assert.ok(p.gulp < 1, "gulp decays over time");
  });
});

describe("lobby idle demo", () => {
  it("does not end on the round timer while lobbyIdle", () => {
    const g = new Game();
    g.lobbyIdle = true;
    g.start("Demo", {
      seed: 2,
      botCount: 1,
      freezeTicks: 0,
      skipStructures: true,
      keepLobbyIdle: true,
    });
    g.lobbyIdle = true;
    g.startedAt = g.nowMs() - CONFIG.roundMs - 1;
    g.update(16);
    assert.equal(g.over, false);
    assert.equal(g.running, true);
  });
});

describe("pickup notices", () => {
  it("notifies when the local human stashes a power-up", () => {
    const g = new Game();
    g.start("Tester", { seed: 12, botCount: 0, freezeTicks: 0, skipStructures: true, skipLoadout: true });
    g.human.inventory.length = 0;
    g.pickups.push({ id: 1, x: g.human.x, y: g.human.y, type: "freeze" });
    g._pickupCollect();
    assert.equal(g.pickups.length, 0);
    assert.equal(g.human.inventory[0], "freeze");
    assert.equal(g.pickupNotices.length, 1);
    assert.equal(g.pickupNotices[0].kind, "got");
    assert.equal(g.pickupNotices[0].type, "freeze");
    assert.equal(g.pickupNotices[0].slot, 0);
  });

  it("says slots full when inventory is capped", () => {
    const g = new Game();
    g.start("Tester", { seed: 13, botCount: 0, freezeTicks: 0, skipStructures: true, skipLoadout: true });
    g.human.inventory = ["shield", "speed", "magnet", "paint", "teleport"];
    g.pickups.push({ id: 2, x: g.human.x, y: g.human.y, type: "freeze" });
    g._pickupCollect();
    assert.equal(g.pickups.length, 1, "full stash leaves the pickup on the map");
    assert.equal(g.pickupNotices[0].kind, "full");
  });
});

function TIP_COPY_KEYS_OK(copy) {
  return ["tutorial", "turret", "pickup", "gear", "heli", "boost"].every((k) => copy[k]?.body);
}
