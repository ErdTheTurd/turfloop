import { CONFIG, DIR_LIST, DIRS, opposite, botAggression } from "./config.js";

/**
 * Bot brains. Each persona biases decisions; aggression ramps over the round
 * so the opening stays fair while late game stays sharp.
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

function humanPlayer(players) {
  for (let i = 0; i < players.length; i++) {
    if (players[i].isHuman) return players[i];
  }
  return null;
}

/**
 * @param {import('./player.js').Player} bot
 * @param {import('./grid.js').Grid} grid
 * @param {import('./player.js').Player[]} players
 * @param {number} tick
 */
/**
 * @param {import('./player.js').Player} bot
 * @param {import('./grid.js').Grid} grid
 * @param {import('./player.js').Player[]} players already visibility-filtered
 * @param {number} tick
 * @param {import('./game.js').Game} [game]
 */
export function chooseBotDir(bot, grid, players, tick, game = null) {
  if (!bot.alive || bot.frozen) return bot.dir;
  let seed = (tick * 131 + bot.id * 997 + bot.x * 13 + bot.y * 29) | 0;
  const rng = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), seed | 1) + tick) | 0;
    return mulberry(seed);
  };
  const persona = bot.persona;
  const agg = botAggression(tick);
  const human = humanPlayer(players);

  const dangerDir = avoidImmediateDeath(bot, grid, players, rng, human, agg, game);
  if (dangerDir) return dangerDir;

  // Hard keep-away bubble while aggression is still warming up
  if (human && human.alive && agg < 0.2) {
    const dist = Math.hypot(bot.x - human.x, bot.y - human.y);
    const bubble = agg < 0.05 ? 16 : 12;
    if (dist < bubble) {
      const away = steerAwayFrom(bot, human.x, human.y, grid, rng);
      if (away) return away;
    }
  }

  if (bot.outside && bot.trail.length > trailBudget(persona, agg)) {
    return steerHome(bot, grid, rng);
  }

  // Hunting / cutting — gated hard early
  if (agg > 0.25) {
    const hunt = findTrailToCut(bot, players, persona, rng, agg, human);
    if (hunt) {
      const d = dirToward(bot.x, bot.y, hunt.x, hunt.y, bot.dir);
      if (safeStep(bot, d, grid)) return d;
    }
  }

  if (agg > 0.4 && (persona === "defender" || (persona === "opportunist" && rng() < 0.45 * agg))) {
    const intruder = findIntruder(bot, players, human, agg);
    if (intruder) {
      const d = dirToward(bot.x, bot.y, intruder.x, intruder.y, bot.dir);
      if (safeStep(bot, d, grid)) return d;
    }
  }

  if (!bot.outside) {
    if (persona === "defender" && rng() < 0.55) {
      return patrolEdge(bot, grid, rng, human, agg);
    }
    if (rng() < exitChance(persona, agg)) {
      return leaveTerritory(bot, grid, rng, human, agg);
    }
    return patrolEdge(bot, grid, rng, human, agg);
  }

  if (shouldReturn(bot, persona, rng, agg)) {
    return steerHome(bot, grid, rng);
  }

  return expandAway(bot, grid, players, persona, rng, human, agg);
}

function trailBudget(persona, agg) {
  const base =
    persona === "aggressor"
      ? 55
      : persona === "hunter"
        ? 40
        : persona === "defender"
          ? 22
          : persona === "opportunist"
            ? 34
            : 30;
  // Early: shorter, safer loops
  return Math.max(12, Math.floor(base * (0.55 + 0.45 * agg)));
}

function exitChance(persona, agg) {
  const base =
    persona === "aggressor"
      ? 0.55
      : persona === "claimer"
        ? 0.42
        : persona === "hunter"
          ? 0.38
          : persona === "defender"
            ? 0.22
            : 0.35;
  // Opening: still expand, but gently
  return base * (0.55 + 0.45 * Math.max(0.35, agg));
}

function shouldReturn(bot, persona, rng, agg) {
  const len = bot.trail.length;
  if (len < 8) return false;
  const early = 1 - agg * 0.5;
  if (persona === "aggressor") return len > 22 && rng() < 0.18 * early + 0.1;
  if (persona === "defender") return len > 10 && rng() < 0.42;
  if (persona === "claimer") return len > 14 && rng() < 0.3;
  return len > 16 && rng() < 0.28;
}

function avoidImmediateDeath(bot, grid, players, rng, human, agg, game = null) {
  const nx = bot.x + bot.dir.x;
  const ny = bot.y + bot.dir.y;
  const nextBad = isFatalCell(bot, nx, ny, grid, players, agg, game);
  // Early: treat stepping deep into human land as something to avoid (not fatal, but redirect)
  if (!nextBad && human && human.alive && agg < 0.55) {
    if (grid.inBounds(nx, ny) && grid.get(nx, ny) === human.territoryId && rng() < 0.85 - agg) {
      return steerAwayFrom(bot, human.x, human.y, grid, rng);
    }
  }
  if (!nextBad) {
    if (bot.outside && bot.trail.length > 12) {
      const open = countOpen(bot, bot.dir, grid, players, agg, game);
      if (open <= 1 && rng() < 0.85) return steerHome(bot, grid, rng);
    }
    return null;
  }

  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  let best = null;
  let bestScore = -Infinity;
  for (const d of opts) {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (isFatalCell(bot, x, y, grid, players, agg, game)) continue;
    let score = 2;
    if (grid.inBounds(x, y) && grid.get(x, y) === bot.territoryId) score += 5;
    if (bot.outside && towardHomeScore(bot, d) > 0) score += 3;
    if (human && human.alive && agg < 0.5 && grid.inBounds(x, y) && grid.get(x, y) === human.territoryId) {
      score -= 6;
    }
    score += rng() * 0.5;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best || randomSafeDir(bot, rng);
}

function isFatalCell(bot, x, y, grid, players, agg = 1, game = null) {
  if (!grid.inBounds(x, y)) return true;
  if (bot.hasCoreTrailAt(x, y)) return true;
  if (game?.structures) {
    for (const s of game.structures) {
      if (s.kind !== "wall" || !s.cells) continue;
      if (s.ownerId === bot.territoryId) continue;
      if (bot.team && s.team && bot.team === s.team) continue;
      if (s.cells.some((c) => c.x === x && c.y === y)) return true;
    }
    for (const s of game.structures) {
      if (s.kind !== "turret" || s.ownerId == null) continue;
      if (s.ownerId === bot.territoryId) continue;
      if (bot.team && s.team && bot.team === s.team) continue;
      if (Math.hypot(s.x - x, s.y - y) <= 4) return true;
    }
  }
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive || p === bot) continue;
    if (p.flying) continue;
    if (p.hasTrailAt(x, y)) {
      if (p.isHuman && agg < 0.5) return true;
      return false;
    }
    if (p.x === x && p.y === y) return true;
  }
  return false;
}

function countOpen(bot, dir, grid, players, agg = 1, game = null) {
  let n = 0;
  for (const d of DIR_LIST) {
    if (opposite(dir, d) && d !== dir) continue;
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (!isFatalCell(bot, x, y, grid, players, agg, game)) n++;
  }
  return n;
}

function towardHomeScore(bot, dir) {
  if (!bot.trail.length) return 0;
  const start = bot.trail[0];
  const before = Math.abs(bot.x - start.x) + Math.abs(bot.y - start.y);
  const after = Math.abs(bot.x + dir.x - start.x) + Math.abs(bot.y + dir.y - start.y);
  return before - after;
}

function steerHome(bot, grid, rng) {
  let target = null;
  let best = Infinity;
  const r = 18;
  for (let y = Math.max(0, bot.y - r); y <= Math.min(grid.rows - 1, bot.y + r); y++) {
    for (let x = Math.max(0, bot.x - r); x <= Math.min(grid.cols - 1, bot.x + r); x++) {
      if (grid.get(x, y) !== bot.territoryId) continue;
      const d = Math.abs(x - bot.x) + Math.abs(y - bot.y);
      if (d < best && d > 0) {
        best = d;
        target = { x, y };
      }
    }
  }
  if (!target && bot.trail.length) target = bot.trail[0];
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
    if (grid.inBounds(nx, ny) && !bot.hasCoreTrailAt(nx, ny)) return d;
  }
  return opts[0] || bot.dir;
}

function steerAwayFrom(bot, tx, ty, grid, rng) {
  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  opts.sort((a, b) => {
    const da = Math.abs(bot.x + a.x - tx) + Math.abs(bot.y + a.y - ty);
    const db = Math.abs(bot.x + b.x - tx) + Math.abs(bot.y + b.y - ty);
    // prefer farther from target
    return db - da + (rng() - 0.5) * 0.2;
  });
  for (const d of opts) {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (grid.inBounds(x, y) && !bot.hasCoreTrailAt(x, y)) return d;
  }
  return opts[0] || bot.dir;
}

function leaveTerritory(bot, grid, rng, human, agg) {
  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  const scored = opts.map((d) => {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    let s = rng();
    if (!grid.inBounds(x, y)) s -= 10;
    else if (grid.get(x, y) === 0) s += 3;
    else if (human && grid.get(x, y) === human.territoryId) s -= agg < 0.55 ? 8 : 1;
    else if (grid.get(x, y) !== bot.territoryId) s += 0.4 + agg;
    else s -= 0.5;
    // Early: bias away from human
    if (human && human.alive && agg < 0.45) {
      const closer =
        Math.abs(x - human.x) + Math.abs(y - human.y) < Math.abs(bot.x - human.x) + Math.abs(bot.y - human.y);
      if (closer) s -= 3;
      else s += 1.5;
    }
    return { d, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored[0]?.d || bot.dir;
}

function patrolEdge(bot, grid, rng, human, agg) {
  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d));
  let best = bot.dir;
  let bestScore = -Infinity;
  for (const d of opts) {
    const x = bot.x + d.x;
    const y = bot.y + d.y;
    if (!grid.inBounds(x, y)) continue;
    const own = grid.get(x, y) === bot.territoryId;
    let edge = 0;
    for (const n of DIR_LIST) {
      const nx = x + n.x;
      const ny = y + n.y;
      if (!grid.inBounds(nx, ny) || grid.get(nx, ny) !== bot.territoryId) edge++;
    }
    let score = (own ? 1 : -2) + edge * 0.8 + rng() * 0.3;
    if (human && human.alive && agg < 0.5) {
      const dist = Math.abs(x - human.x) + Math.abs(y - human.y);
      if (dist < 14) score -= (14 - dist) * 0.35;
    }
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function expandAway(bot, grid, players, persona, rng, human, agg) {
  let cx = 0;
  let cy = 0;
  let n = 0;
  const r = 12;
  for (let y = Math.max(0, bot.y - r); y <= Math.min(grid.rows - 1, bot.y + r); y++) {
    for (let x = Math.max(0, bot.x - r); x <= Math.min(grid.cols - 1, bot.x + r); x++) {
      if (grid.get(x, y) === bot.territoryId) {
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

  // Early: explicitly expand away from the human
  if (human && human.alive && agg < 0.5) {
    aimX = bot.x + (bot.x - human.x) * 2;
    aimY = bot.y + (bot.y - human.y) * 2;
  } else if (persona === "aggressor" && agg > 0.55) {
    const prey = richestEnemy(bot, players, human, agg);
    if (prey) {
      aimX = prey.x;
      aimY = prey.y;
    }
  }

  const opts = DIR_LIST.filter((d) => !opposite(bot.dir, d)).map((d) => ({
    d,
    jitter: rng() * 0.2,
  }));
  opts.sort((a, b) => {
    const sa = Math.abs(bot.x + a.d.x - aimX) + Math.abs(bot.y + a.d.y - aimY) + a.jitter;
    const sb = Math.abs(bot.x + b.d.x - aimX) + Math.abs(bot.y + b.d.y - aimY) + b.jitter;
    return sa + pen(bot, a.d, grid, human, agg) - (sb + pen(bot, b.d, grid, human, agg));
  });
  return opts[0]?.d || bot.dir;
}

function safeStep(bot, d, grid) {
  const x = bot.x + d.x;
  const y = bot.y + d.y;
  return grid.inBounds(x, y) && !bot.hasCoreTrailAt(x, y);
}

function pen(bot, d, grid, human, agg) {
  const x = bot.x + d.x;
  const y = bot.y + d.y;
  if (!grid.inBounds(x, y)) return 100;
  if (bot.hasCoreTrailAt(x, y)) return 100;
  if (human && human.alive && grid.get(x, y) === human.territoryId && agg < 0.6) return 40;
  return 0;
}

function richestEnemy(bot, players, human, agg) {
  let best = null;
  let cells = -1;
  for (const p of players) {
    if (p === bot || !p.alive) continue;
    if (p.isHuman && agg < 0.7) continue;
    if (p.cellsOwned > cells) {
      cells = p.cellsOwned;
      best = p;
    }
  }
  return best;
}

function findTrailToCut(bot, players, persona, rng, agg, human) {
  if (bot.graceTicks > 0) return null;
  const huntBias =
    (persona === "hunter" ? 1 : persona === "opportunist" ? 0.7 : persona === "aggressor" ? 0.55 : 0.35) * agg;
  if (rng() > huntBias) return null;

  let best = null;
  let bestDist = persona === "hunter" ? 18 + agg * 8 : 10 + agg * 8;
  for (const p of players) {
    if (p === bot || !p.alive || !p.outside || p.trail.length < 3 || p.graceTicks > 0) continue;
    // Soft protect human early
    if (p.isHuman && agg < 0.45) continue;
    if (p.isHuman && agg < 0.75 && rng() > agg) continue;
    const idx = (p.trail.length * (persona === "hunter" ? 0.55 : 0.7)) | 0;
    const t = p.trail[idx];
    const d = Math.abs(t.x - bot.x) + Math.abs(t.y - bot.y);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  void human;
  return best;
}

function findIntruder(bot, players, human, agg) {
  let best = null;
  let bestDist = 12 + agg * 8;
  for (const p of players) {
    if (p === bot || !p.alive || !p.outside) continue;
    if (p.isHuman && agg < 0.5) continue;
    const d = Math.abs(p.x - bot.x) + Math.abs(p.y - bot.y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  void human;
  return best;
}
