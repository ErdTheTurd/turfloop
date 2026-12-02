/** @typedef {{ id: number, name: string, fill: string, trail: string, head: string, isHuman?: boolean, persona?: string }} PlayerSkin */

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
  { id: 1, name: "You", fill: "#2f9e5f", trail: "#57c786", head: "#1d6b3f", isHuman: true },
  { id: 2, name: "Brick", fill: "#c44b3c", trail: "#e07a6c", head: "#8f2f24", persona: "hunter" },
  { id: 3, name: "Navy", fill: "#3b6ea8", trail: "#6d97c7", head: "#274d78", persona: "claimer" },
  { id: 4, name: "Amber", fill: "#d0891f", trail: "#e5b25a", head: "#9a6412", persona: "aggressor" },
  { id: 5, name: "Teal", fill: "#2a8f8a", trail: "#57b8b2", head: "#1b635f", persona: "defender" },
  { id: 6, name: "Plum", fill: "#8a4f7d", trail: "#b47aa8", head: "#623656", persona: "opportunist" },
];

export const ARENA = {
  empty: "#b7c0cb",
  emptyAlt: "#aeb8c4",
  border: "#5c6b7d",
  borderInner: "#dfe5ec",
  outside: "#1e2630",
  gridLine: "rgba(40, 50, 62, 0.12)",
  edgeWarn: "rgba(224, 169, 59, 0.55)",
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
