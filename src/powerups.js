import { CONFIG } from "./config.js";

/** @typedef {"shield"|"invis"|"speed"|"magnet"|"freeze"|"paint"|"teleport"} PowerUpType */

/** @type {Record<PowerUpType, { id: PowerUpType, label: string, icon: string, color: string, weight: number, desc: string, blurb: string }>} */
export const POWERUP_DEFS = {
  shield: {
    id: "shield",
    label: "Shield",
    icon: "🛡",
    color: "#7ec8e3",
    weight: 14,
    desc: "Ignore one lethal hit.",
    blurb: "block one lethal hit",
  },
  invis: {
    id: "invis",
    label: "Cloak",
    icon: "👁",
    color: "#b59bff",
    weight: 8,
    desc: "Hide trail + fresh claims briefly.",
    blurb: "hide your trail briefly",
  },
  speed: {
    id: "speed",
    label: "Swift",
    icon: "⚡",
    color: "#ffe066",
    weight: 14,
    desc: "Move faster for a short window.",
    blurb: "move faster for a bit",
  },
  magnet: {
    id: "magnet",
    label: "Magnet",
    icon: "◎",
    color: "#ff8fab",
    weight: 12,
    desc: "Next claim expands one ring.",
    blurb: "next claim grows one ring",
  },
  freeze: {
    id: "freeze",
    label: "Freeze",
    icon: "❄",
    color: "#9ad7ff",
    weight: 10,
    desc: "Slow nearby foes; harden your trail.",
    blurb: "slow nearby players",
  },
  paint: {
    id: "paint",
    label: "Paint",
    icon: "●",
    color: "#2f9e62",
    weight: 14,
    desc: "Splash-claim a small blob.",
    blurb: "splash-claim a small blob",
  },
  teleport: {
    id: "teleport",
    label: "Warp",
    icon: "✦",
    color: "#d4a03c",
    weight: 8,
    desc: "Aim and jump; clears your trail.",
    blurb: "aim and jump clear",
  },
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
