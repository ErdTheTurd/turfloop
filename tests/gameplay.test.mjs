/**
 * Deterministic headless gameplay tests for Turfloop v2.
 * Run: node --test tests/gameplay.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Game } from "../src/game.js";
import { CONFIG, DIRS } from "../src/config.js";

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
    g.start("Tester", { seed: 11, botCount: 0, freezeTicks: 0 });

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
    // Wide-only cell adjacent to a straight boosted run is outside the 1-wide polyline
    // and should remain empty unless it was already owned.
    if (g.grid.get(side.x, side.y) !== g.human.territoryId) {
      assert.equal(g.grid.get(side.x, side.y), 0, "boost width must not paint perimeter");
    }
    assert.ok(g.grid.countOwner(g.human.territoryId) >= before);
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
    g.start("Tester", { seed: 5, botCount: 0, freezeTicks: 5 });
    g.setHumanDir(DIRS.UP);
    const x0 = g.human.x;
    const y0 = g.human.y;
    while (g.freezeTicks > 0) g.step();
    stepOnce(g);
    assert.equal(g.human.x, x0);
    assert.equal(g.human.y, y0 - 1);
  });
});
