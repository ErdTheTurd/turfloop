/**
 * Deterministic headless gameplay tests for Turfloop.
 * Run: node --test tests/gameplay.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Game } from "../src/game.js";
import { CONFIG, DIRS } from "../src/config.js";

const HUMAN_R = CONFIG.startTerritory + CONFIG.humanStartBonus;
const BOT_R = CONFIG.startTerritory;

function radiusFor(p) {
  return p.isHuman ? HUMAN_R : BOT_R;
}

function padsOverlap(a, b) {
  const ra = radiusFor(a);
  const rb = radiusFor(b);
  return Math.abs(a.x - b.x) <= ra + rb && Math.abs(a.y - b.y) <= ra + rb;
}

function skipFreeze(game) {
  while (game.freezeTicks > 0 && !game.over) game.step();
}

function drive(game, dirs) {
  for (const d of dirs) {
    if (!game.human?.alive || game.over) break;
    game.setHumanDir(d);
    game.step();
  }
}

describe("spawns", () => {
  it("never overlaps pads across many seeds", () => {
    for (let seed = 0; seed < 40; seed++) {
      const g = new Game();
      g.start("Tester", { seed });
      assert.equal(g.players.length, 1 + CONFIG.botCount);
      for (let i = 0; i < g.players.length; i++) {
        const a = g.players[i];
        assert.equal(g.grid.get(a.x, a.y), a.id, `seed ${seed}: head not on own land`);
        for (let j = i + 1; j < g.players.length; j++) {
          const b = g.players[j];
          assert.equal(
            padsOverlap(a, b),
            false,
            `seed ${seed}: ${a.name}@${a.x},${a.y} overlaps ${b.name}@${b.x},${b.y}`
          );
        }
      }
      assert.equal(g.human.cellsOwned, (HUMAN_R * 2 + 1) ** 2);
    }
  });
});

describe("idle player", () => {
  it("is not killed by own trail when no keys are pressed", () => {
    for (const seed of [1, 7, 42, 99, 2026]) {
      const g = new Game();
      g.start("Tester", { seed });
      // ~20s of sim time
      const limit = Math.ceil(20000 / CONFIG.tickMs) + CONFIG.roundFreezeTicks;
      for (let t = 0; t < limit && !g.over; t++) g.step();
      if (g.over) {
        assert.notEqual(
          g.overReason,
          "Ran into your own trail",
          `seed ${seed}: idle died to own trail after ${g.tick} ticks`
        );
      }
    }
  });
});

describe("scripted claim loop", () => {
  it("fills enclosed cells and raises ownership %", () => {
    const g = new Game();
    g.start("Tester", { seed: 11, botCount: 0, freezeTicks: 0 });
    const before = g.human.cellsOwned;
    const beforePct = (before / g.totalCells) * 100;
    const y0 = g.human.y;

    // Leave east edge of pad
    for (let i = 0; i < HUMAN_R + 1; i++) {
      g.setHumanDir(DIRS.RIGHT);
      g.step();
    }
    assert.equal(g.human.outside, true);
    const exitX = g.human.x;

    // Rectangle that re-enters on owned land (west of exit), not the trail start
    drive(g, [
      DIRS.RIGHT, DIRS.RIGHT, DIRS.RIGHT, DIRS.RIGHT,
      DIRS.DOWN, DIRS.DOWN, DIRS.DOWN, DIRS.DOWN,
      DIRS.LEFT, DIRS.LEFT, DIRS.LEFT, DIRS.LEFT, DIRS.LEFT,
      DIRS.UP, DIRS.UP, DIRS.UP, DIRS.UP,
    ]);

    assert.equal(g.human.alive, true, g.overReason || "dead");
    assert.equal(g.human.outside, false);
    assert.ok(g.human.cellsOwned > before, `owned ${g.human.cellsOwned} <= ${before}`);
    const afterPct = (g.human.cellsOwned / g.totalCells) * 100;
    assert.ok(afterPct > beforePct);

    // Interior of the loop should be human-owned
    const sampleX = exitX + 2;
    const sampleY = y0 + 2;
    assert.equal(g.grid.get(sampleX, sampleY), g.human.id);
  });
});

describe("trail cut", () => {
  it("knocks out a bot when the human steps on its trail", () => {
    const g = new Game();
    g.start("Tester", { seed: 3, botCount: 1, freezeTicks: 0 });
    const bot = g.players[1];
    assert.ok(bot);

    // Park human safely on their land; fabricate a bot trail cell adjacent
    const hx = g.human.x;
    const hy = g.human.y;
    // Place a trail cell just east of human inside empty space if possible
    let tx = hx + HUMAN_R + 2;
    let ty = hy;
    if (!g.grid.inBounds(tx, ty) || g.grid.get(tx, ty) !== 0) {
      tx = hx;
      ty = hy + HUMAN_R + 2;
    }
    bot.outside = true;
    bot.clearTrail();
    bot.outside = true;
    bot.pushTrail(tx, ty);
    bot.x = tx + 3;
    bot.y = ty;
    bot.dir = DIRS.RIGHT;
    bot.nextDir = DIRS.RIGHT;
    bot.graceTicks = 0;
    g.human.graceTicks = 0;

    // Walk human onto the trail cell
    g.human.x = tx - 1;
    g.human.y = ty;
    g.human.dir = DIRS.RIGHT;
    g.human.nextDir = DIRS.RIGHT;
    g.human.outside = true;
    // Ensure human is not on bot trail yet
    assert.equal(bot.hasTrailAt(g.human.x, g.human.y), false);

    g.step();

    assert.equal(bot.alive, false, "bot should be knocked out");
    assert.equal(g.human.alive, true);
    assert.ok(g.human.kills >= 1);
  });
});

describe("freeze input buffer", () => {
  it("applies a countdown direction on the first moving tick", () => {
    const g = new Game();
    g.start("Tester", { seed: 5, botCount: 0, freezeTicks: 5 });
    // Default spawn facing may be RIGHT/LEFT/etc — force UP during freeze
    g.setHumanDir(DIRS.UP);
    assert.equal(g.human.dir, DIRS.UP);
    assert.ok(g.freezeTicks > 0);

    const x0 = g.human.x;
    const y0 = g.human.y;
    skipFreeze(g);
    // First moving tick
    g.step();
    assert.equal(g.human.x, x0);
    assert.equal(g.human.y, y0 - 1);
    assert.equal(g.human.dir, DIRS.UP);
  });
});

describe("opening safety", () => {
  it("bots do not reach a fresh human within ~10s", () => {
    const reach = 8;
    const ticks = Math.ceil(10000 / CONFIG.tickMs) + CONFIG.roundFreezeTicks;
    for (const seed of [1, 8, 15, 22, 33]) {
      const g = new Game();
      g.start("Tester", { seed });
      const homeX = g.human.x;
      const homeY = g.human.y;
      let closest = Infinity;
      for (let t = 0; t < ticks && !g.over; t++) {
        g.step();
        if (g.freezeTicks > 0) continue;
        // Probe a "fresh" stationary player: pin human to starter pad
        if (g.human.alive) {
          g.human.x = homeX;
          g.human.y = homeY;
          g.human.clearTrail();
          g.human.outside = false;
        }
        for (const p of g.players) {
          if (!p.alive || p.isHuman) continue;
          closest = Math.min(closest, Math.hypot(p.x - homeX, p.y - homeY));
        }
      }
      assert.ok(
        closest > reach,
        `seed ${seed}: bot reached distance ${closest.toFixed(1)} within 10s`
      );
      assert.equal(g.over, false, `seed ${seed}: round ended early: ${g.overReason}`);
    }
  });
});
