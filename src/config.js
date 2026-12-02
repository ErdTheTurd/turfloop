/** @typedef {{ id: number, name: string, fill: string, trail: string, head: string, lip?: string, isHuman?: boolean, persona?: string }} PlayerSkin */

export const CONFIG = {
  cols: 72,
  rows: 72,
  tickMs: 76,
  /** Starter pad radius (human gets humanStartBonus extra). radius 5 → ~2.3% */
  startTerritory: 5,
  humanStartBonus: 1,
  botCount: 5,
  respawnDelayMs: 1200,
  spawnGraceTicks: 24,
  humanGraceBonus: 8,
  roundFreezeTicks: 22,
  minSpawnSeparation: 26,
  /** Bots ignore the human until this many ticks after freeze ends */
  botWarmupTicks: 160,
  /** Extra ticks to ramp from passive → full aggression */
  botRampTicks: 220,
  edgeWarnCells: 5,
  /** Human gets this many free edge bounces after freeze (opening fairness) */
  humanEdgeForgive: 2,
  cameraLerp: 0.14,
  nicknameKey: "turfloop_nickname",
  lbCollapsedKey: "turfloop_lb_collapsed",
};

/** Distinct flat player colors — readable on the slate arena. */
/** @type {PlayerSkin[]} */
export const SKINS = [
  { id: 1, name: "You", fill: "#349e63", trail: "#6ed49a", head: "#1f7a48", lip: "#246b42", isHuman: true },
  { id: 2, name: "Brick", fill: "#c75245", trail: "#e8897c", head: "#8f3229", lip: "#9a3a30", persona: "hunter" },
  { id: 3, name: "Navy", fill: "#3f73ad", trail: "#7aa3d0", head: "#2a547f", lip: "#2f5c8a", persona: "claimer" },
  { id: 4, name: "Amber", fill: "#d4922a", trail: "#e8b96a", head: "#9d6614", lip: "#a86e18", persona: "aggressor" },
  { id: 5, name: "Teal", fill: "#2f9791", trail: "#5fc4bd", head: "#1e6b66", lip: "#22736e", persona: "defender" },
  { id: 6, name: "Plum", fill: "#915684", trail: "#bd87b0", head: "#683a5e", lip: "#724466", persona: "opportunist" },
];

export const ARENA = {
  empty: "#c9d2db",
  emptyAlt: "#c0cad5",
  emptyDeep: "#b6c1cd",
  border: "#445567",
  borderInner: "#eaf0f6",
  outside: "#141a22",
  outsideHi: "#222a35",
  gridLine: "rgba(40, 52, 64, 0.11)",
  edgeWarn: "rgba(224, 169, 59, 0.55)",
  wall: "#10151c",
  wallLip: "#2c3644",
};

export const DIRS = {
  UP: { x: 0, y: -1, name: "UP" },
  DOWN: { x: 0, y: 1, name: "DOWN" },
  LEFT: { x: -1, y: 0, name: "LEFT" },
  RIGHT: { x: 1, y: 0, name: "RIGHT" },
};

export const DIR_LIST = [DIRS.UP, DIRS.DOWN, DIRS.LEFT, DIRS.RIGHT];

export function opposite(a, b) {
  return a.x + b.x === 0 && a.y + b.y === 0;
}

export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 0 = opening passive, 1 = full aggression. */
export function botAggression(tick) {
  const t = tick - CONFIG.botWarmupTicks;
  if (t <= 0) return 0;
  return Math.min(1, t / CONFIG.botRampTicks);
}
