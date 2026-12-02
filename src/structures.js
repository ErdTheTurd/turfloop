import { CONFIG } from "./config.js";

/**
 * Arena structures: turrets (permanent), sentries, walls, mines.
 * Pure data + helpers — Game owns tick / combat logic.
 */

let nextStructId = 1;

export function resetStructureIds() {
  nextStructId = 1;
}

/**
 * @typedef {{
 *   id: number,
 *   kind: "turret"|"sentry"|"wall"|"mine",
 *   x: number,
 *   y: number,
 *   ownerId: number|null,
 *   team: string|null,
 *   zaps?: number,
 *   windup?: number,
 *   targetKey?: number|null,
 *   cells?: Array<{x:number,y:number}>,
 *   spent?: boolean,
 * }} Structure
 */

export function makeTurret(x, y, ownerId = null, team = null) {
  return {
    id: nextStructId++,
    kind: "turret",
    x,
    y,
    ownerId,
    team,
    windup: 0,
    targetKey: null,
    aimX: x,
    aimY: y,
    /** 0..1 while a living player is enclosing this turret with a trail */
    captureProgress: 0,
  };
}

export function makeSentry(x, y, ownerId, team = null) {
  return {
    id: nextStructId++,
    kind: "sentry",
    x,
    y,
    ownerId,
    team,
    zaps: 0,
  };
}

export function makeMine(x, y, ownerId, team = null) {
  return {
    id: nextStructId++,
    kind: "mine",
    x,
    y,
    ownerId,
    team,
    spent: false,
  };
}

/** Wall is a short horizontal or vertical segment centered on (x,y). */
export function makeWall(x, y, ownerId, team = null, horizontal = true) {
  const cells = [];
  const half = (CONFIG.wallLength / 2) | 0;
  for (let i = -half; i <= half; i++) {
    cells.push(horizontal ? { x: x + i, y } : { x, y: y + i });
  }
  return {
    id: nextStructId++,
    kind: "wall",
    x,
    y,
    ownerId,
    team,
    cells,
  };
}

/**
 * Spawn a few neutral turrets away from edges and each other.
 * @param {import('./grid.js').Grid} grid
 * @param {() => number} rng
 * @param {number} count
 * @returns {Structure[]}
 */
export function spawnNeutralTurrets(grid, rng, count = CONFIG.neutralTurretCount) {
  /** @type {Structure[]} */
  const out = [];
  const pad = 10;
  for (let attempt = 0; attempt < count * 40 && out.length < count; attempt++) {
    const x = pad + ((rng() * (grid.cols - pad * 2)) | 0);
    const y = pad + ((rng() * (grid.rows - pad * 2)) | 0);
    if (grid.get(x, y) !== 0) continue;
    if (out.some((t) => Math.hypot(t.x - x, t.y - y) < 14)) continue;
    out.push(makeTurret(x, y, null, null));
  }
  return out;
}

/** @param {Structure[]} structures */
export function wallBlocks(structures, x, y, moverTerritoryId, moverTeam) {
  for (const s of structures) {
    if (s.kind !== "wall" || !s.cells) continue;
    if (s.ownerId === moverTerritoryId) continue;
    if (moverTeam && s.team && moverTeam === s.team) continue;
    if (s.cells.some((c) => c.x === x && c.y === y)) return true;
  }
  return false;
}

/**
 * After a claim, any turret whose cell is now owned transfers to that owner.
 * @param {Structure[]} structures
 * @param {import('./grid.js').Grid} grid
 * @param {number} territoryId
 * @param {string|null} team
 */
export function captureTurretsInTerritory(structures, grid, territoryId, team = null) {
  let n = 0;
  for (const s of structures) {
    if (s.kind !== "turret") continue;
    if (grid.get(s.x, s.y) === territoryId || grid.cloak[grid.idx(s.x, s.y)] === territoryId) {
      if (s.ownerId !== territoryId) {
        s.ownerId = territoryId;
        s.team = team;
        s.windup = 0;
        s.targetKey = null;
        n++;
      }
    }
  }
  return n;
}

/** Count defensive structures owned by a territory this round (cap). */
export function countDefenses(structures, ownerId) {
  let n = 0;
  for (const s of structures) {
    if (s.ownerId !== ownerId) continue;
    if (s.kind === "sentry" || s.kind === "wall" || s.kind === "mine" || s.kind === "turret") n++;
  }
  return n;
}
