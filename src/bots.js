import { CONFIG, DIR_LIST, DIRS, opposite } from "./config.js";

/**
 * Bot brains. Each persona biases decisions; all share safe pathing primitives.
 * Deterministic-ish with a tiny mulberry-ish RNG seeded per tick + id.
 */

function mulberry(seed) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function dirToward(fromX, fromY, toX, toY, current) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  /** @type {typeof DIR_LIST} */
  const options = [];
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx > 0) options.push(DIRS.RIGHT);
    if (dx < 0) options.push(DIRS.LEFT);
    if (dy > 0) options.push(DIRS.DOWN);
    if (dy < 0) options.push(DIRS.UP);
  } else {
    if (dy > 0) options.push(DIRS.DOWN);
    if (dy < 0) options.push(DIRS.UP);
    if (dx > 0) options.push(DIRS.RIGHT);
    if (dx < 0) options.push(DIRS.LEFT);
  }
  for (const d of options) {
    if (!opposite(current, d)) return d;
  }
  return current;
}

function randomSafeDir(player, rng) {
  const opts = DIR_LIST.filter((d) => !opposite(player.dir, d));
  return opts[(rng() * opts.length) | 0] || player.dir;
}

/**
 * @param {import('./player.js').Player} bot
 * @param {import('./grid.js').Grid} grid
 * @param {import('./player.js').Player[]} players
 * @param {number} tick
 */
export function chooseBotDir(bot, grid, players, tick) {
  if (!bot.alive) return bot.dir;
  const rng = () => mulberry((tick * 131 + bot.id * 997 + bot.x * 13 + bot.y * 29) | 0);
  const persona = bot.persona;

  // Immediate danger: about to step on own trail or leave map
  const dangerDir = avoidImmediateDeath(bot, grid, players, rng);
  if (dangerDir) return dangerDir;

  // Long trail → head home
  if (bot.outside && bot.trail.length > trailBudget(persona)) {
    return steerHome(bot, grid, rng);
  }

  // Cut opportunity
  const hunt = findTrailToCut(bot, players, persona, rng);
  if (hunt) {
    return dirToward(bot.x, bot.y, hunt.x, hunt.y, bot.dir);
  }

  // Intruder on our land
  if (persona === "defender" || (persona === "opportunist" && rng() < 0.45)) {
    const intruder = findIntruder(bot, players);
    if (intruder) {
      return dirToward(bot.x, bot.y, intruder.x, intruder.y, bot.dir);
    }
  }

  if (!bot.outside) {
    // On land: sometimes expand, sometimes patrol edge
    if (persona === "defender" && rng() < 0.55) {
      return patrolEdge(bot, grid, rng);
    }
    if (rng() < exitChance(persona)) {
      return leaveTerritory(bot, grid, rng);
    }
    return patrolEdge(bot, grid, rng);
  }

  // Outside: grow a pocket then return
  if (shouldReturn(bot, persona, rng)) {
    return steerHome(bot, grid, rng);
  }

  return expandAway(bot, grid, players, persona, rng);
}

function trailBudget(persona) {
  switch (persona) {
    case "aggressor":
      return 55;
    case "hunter":
      return 40;
    case "defender":
      return 22;
    case "opportunist":
      return 34;
    default:
      return 30;
  }
}

function exitChance(persona) {
  switch (persona) {
    case "aggressor":
      return 0.55;
    case "claimer":
      return 0.42;
    case "hunter":
      return 0.38;
    case "defender":
      return 0.22;
    default:
      return 0.35;
  }
}

function shouldReturn(bot, persona, rng) {
  const len = bot.trail.length;
  if (len < 8) return false;
  if (persona === "aggressor") return len > 28 && rng() < 0.18;
  if (persona === "defender") return len > 12 && rng() < 0.4;
  if (persona === "claimer") return len > 16 && rng() < 0.28;
  return len > 18 && rng() < 0.25;
}

function avoidImmediateDeath(bot, grid, players, rng) {
  const nx = bot.x + bot.dir.x;
  const ny = bot.y + bot.dir.y;
  const nextBad = isFatalCell(bot, nx, ny, grid, players);
  if (!nextBad) {
    // also avoid boxing into a dead end one step later if trail is long
    if (bot.outside && bot.trail.length > 12) {
      const open = countOpen(bot, bot.dir, grid, players);
      if (open <= 1 && rng() < 0.85) {
        return steerHome(bot, grid, rng);
      }
    }
    return null;
  }

  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  let best = null;
  let bestScore = -Infinity;
  for (const d of opts) {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (isFatalCell(bot, x, y, grid, players)) continue;
    let score = 2;
    if (grid.inBounds(x, y) && grid.get(x, y) === bot.id) score += 5;
    if (bot.outside && towardHomeScore(bot, d) > 0) score += 3;
    score += rng() * 0.5;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best || randomSafeDir(bot, rng);
}

function isFatalCell(bot, x, y, grid, players) {
  if (!grid.inBounds(x, y)) return true;
  if (bot.hasTrailAt(x, y)) return true;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive || p === bot) continue;
    if (p.hasTrailAt(x, y)) return false; // cutting is good, not fatal for us
    if (p.x === x && p.y === y) return true; // head-on / bump
  }
  return false;
}

function countOpen(bot, dir, grid, players) {
  let n = 0;
  for (const d of DIR_LIST) {
    if (opposite(dir, d) && d !== dir) continue;
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (!isFatalCell(bot, x, y, grid, players)) n++;
  }
  return n;
}

function towardHomeScore(bot, dir) {
  // Approximate: prefer moving toward last known owned cell near trail start
  if (!bot.trail.length) return 0;
  const start = bot.trail[0];
  const before = Math.abs(bot.x - start.x) + Math.abs(bot.y - start.y);
  const after = Math.abs(bot.x + dir.x - start.x) + Math.abs(bot.y + dir.y - start.y);
  return before - after;
}

function steerHome(bot, grid, rng) {
  // Greedy walk toward nearest owned cell
  let target = null;
  let best = Infinity;
  const r = 18;
  for (let y = Math.max(0, bot.y - r); y <= Math.min(grid.rows - 1, bot.y + r); y++) {
    for (let x = Math.max(0, bot.x - r); x <= Math.min(grid.cols - 1, bot.x + r); x++) {
      if (grid.get(x, y) !== bot.id) continue;
      const d = Math.abs(x - bot.x) + Math.abs(y - bot.y);
      if (d < best && d > 0) {
        best = d;
        target = { x, y };
      }
    }
  }
  if (!target && bot.trail.length) {
    target = bot.trail[0];
  }
  if (!target) return randomSafeDir(bot, rng);

  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  opts.sort((a, b) => {
    const da = Math.abs(bot.x + a.x - target.x) + Math.abs(bot.y + a.y - target.y);
    const db = Math.abs(bot.x + b.x - target.x) + Math.abs(bot.y + b.y - target.y);
    return da - db;
  });
  for (const d of opts) {
    const nx = bot.x + d.x;
    const ny = bot.y + d.y;
    if (grid.inBounds(nx, ny) && !bot.hasTrailAt(nx, ny)) return d;
  }
  return opts[0] || bot.dir;
}

function leaveTerritory(bot, grid, rng) {
  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  // Prefer stepping onto empty
  const scored = opts.map((d) => {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    let s = rng();
    if (!grid.inBounds(x, y)) s -= 10;
    else if (grid.get(x, y) === 0) s += 3;
    else if (grid.get(x, y) !== bot.id) s += 1.5;
    else s -= 0.5;
    return { d, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored[0]?.d || bot.dir;
}

function patrolEdge(bot, grid, rng) {
  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  let best = bot.dir;
  let bestScore = -Infinity;
  for (const d of opts) {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (!grid.inBounds(x, y)) continue;
    const own = grid.get(x, y) === bot.id;
    let edge = 0;
    for (const n of DIR_LIST) {
      const nx = x + n.x;
      const ny = y + n.y;
      if (!grid.inBounds(nx, ny) || grid.get(nx, ny) !== bot.id) edge++;
    }
    let score = (own ? 1 : -2) + edge * 0.8 + rng() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function expandAway(bot, grid, players, persona, rng) {
  // Bias away from own land center of mass while avoiding walls/trails
  let cx = 0;
  let cy = 0;
  let n = 0;
  // sample owned cells near bot
  const r = 12;
  for (let y = Math.max(0, bot.y - r); y <= Math.min(grid.rows - 1, bot.y + r); y++) {
    for (let x = Math.max(0, bot.x - r); x <= Math.min(grid.cols - 1, bot.x + r); x++) {
      if (grid.get(x, y) === bot.id) {
        cx += x;
        cy += y;
        n++;
      }
    }
  }
  if (n) {
    cx = (cx / n) | 0;
    cy = (cy / n) | 0;
  } else {
    cx = bot.x;
    cy = bot.y;
  }

  let aimX = bot.x + (bot.x - cx);
  let aimY = bot.y + (bot.y - cy);
  if (persona === "aggressor") {
    // aim toward largest enemy blob sample
    const prey = richestEnemy(bot, players);
    if (prey) {
      aimX = prey.x;
      aimY = prey.y;
    }
  }

  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  opts.sort((a, b) => {
    const sa = Math.abs(bot.x + a.x - aimX) + Math.abs(bot.y + a.y - aimY) + rng() * 0.2;
    const sb = Math.abs(bot.x + b.x - aimX) + Math.abs(bot.y + b.y - aimY) + rng() * 0.2;
    // lower is closer to aim — but penalize own trail / oob
    const pa = pen(bot, a, grid);
    const pb = pen(bot, b, grid);
    return sa + pa - (sb + pb);
  });
  return opts[0] || bot.dir;
}

function pen(bot, d, grid) {
  const x = bot.x + d.x;
  const y = bot.y + d.y;
  if (!grid.inBounds(x, y)) return 100;
  if (bot.hasTrailAt(x, y)) return 100;
  return 0;
}

function richestEnemy(bot, players) {
  let best = null;
  let cells = -1;
  for (const p of players) {
    if (p === bot || !p.alive) continue;
    if (p.cellsOwned > cells) {
      cells = p.cellsOwned;
      best = p;
    }
  }
  return best;
}

function findTrailToCut(bot, players, persona, rng) {
  if (bot.graceTicks > 0) return null;
  const huntBias =
    persona === "hunter" ? 1 : persona === "opportunist" ? 0.7 : persona === "aggressor" ? 0.55 : 0.35;
  if (rng() > huntBias) return null;

  let best = null;
  let bestDist = persona === "hunter" ? 22 : 14;
  for (const p of players) {
    if (p === bot || !p.alive || !p.outside || p.trail.length < 3 || p.graceTicks > 0) continue;
    // target a mid-trail cell
    const idx = (p.trail.length * (persona === "hunter" ? 0.55 : 0.7)) | 0;
    const t = p.trail[idx];
    const d = Math.abs(t.x - bot.x) + Math.abs(t.y - bot.y);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best;
}

function findIntruder(bot, players) {
  let best = null;
  let bestDist = 16;
  for (const p of players) {
    if (p === bot || !p.alive || !p.outside) continue;
    // if they're near our land / us
    const d = Math.abs(p.x - bot.x) + Math.abs(p.y - bot.y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}
