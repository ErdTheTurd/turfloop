import { CONFIG } from "./config.js";

/** @typedef {"shield"|"invis"|"speed"|"magnet"|"freeze"|"paint"|"teleport"} PowerUpType */

/** @type {Record<PowerUpType, { id: PowerUpType, label: string, icon: string, color: string, weight: number }>} */
export const POWERUP_DEFS = {
  shield: { id: "shield", label: "Shield", icon: "🛡", color: "#7ec8e3", weight: 14 },
  invis: { id: "invis", label: "Cloak", icon: "👁", color: "#b59bff", weight: 8 },
  speed: { id: "speed", label: "Swift", icon: "⚡", color: "#ffe066", weight: 14 },
  magnet: { id: "magnet", label: "Magnet", icon: "◎", color: "#ff8fab", weight: 12 },
  freeze: { id: "freeze", label: "Freeze", icon: "❄", color: "#9ad7ff", weight: 10 },
  paint: { id: "paint", label: "Paint", icon: "●", color: "#58c985", weight: 14 },
  teleport: { id: "teleport", label: "Warp", icon: "✦", color: "#f0c36a", weight: 8 },
};

export const POWERUP_TYPES = /** @type {PowerUpType[]} */ (Object.keys(POWERUP_DEFS));

/**
 * @param {() => number} rng
 * @returns {PowerUpType}
 */
export function rollPowerUpType(rng) {
  let total = 0;
  for (const t of POWERUP_TYPES) total += POWERUP_DEFS[t].weight;
  let r = rng() * total;
  for (const t of POWERUP_TYPES) {
    r -= POWERUP_DEFS[t].weight;
    if (r <= 0) return t;
  }
  return "speed";
}

/**
 * @param {import('./grid.js').Grid} grid
 * @param {Array<{x:number,y:number}>} avoid
 * @param {() => number} rng
 */
export function findPickupCell(grid, avoid, rng) {
  for (let i = 0; i < 80; i++) {
    const x = 4 + ((rng() * (grid.cols - 8)) | 0);
    const y = 4 + ((rng() * (grid.rows - 8)) | 0);
    if (grid.get(x, y) !== 0) continue;
    if (grid.cloak && grid.cloak[y * grid.cols + x]) continue;
    if (avoid.some((a) => Math.abs(a.x - x) + Math.abs(a.y - y) < 4)) continue;
    return { x, y };
  }
  return null;
}

export function invisDurationTicks(rng) {
  return (
    CONFIG.invisMinTicks +
    ((rng() * (CONFIG.invisMaxTicks - CONFIG.invisMinTicks)) | 0)
  );
}
