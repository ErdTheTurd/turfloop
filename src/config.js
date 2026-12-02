/** @typedef {{ id: number, name: string, fill: string, trail: string, head: string, lip?: string, isHuman?: boolean, persona?: string }} PlayerSkin */

export const CONFIG = {
  cols: 72,
  rows: 72,
  /** Slower base cadence for strategic play */
  tickMs: 108,
  startTerritory: 5,
  humanStartBonus: 1,
  botCount: 5,
  respawnDelayMs: 1400,
  spawnGraceTicks: 24,
  humanGraceBonus: 8,
  roundFreezeTicks: 22,
  minSpawnSeparation: 26,
  botWarmupTicks: 160,
  botRampTicks: 220,
  edgeWarnCells: 5,
  humanEdgeForgive: 2,
  cameraLerp: 0.14,

  /** Movement: 1.0 base cells/tick credit; boost multiplies */
  baseSpeed: 1,
  boostSpeed: 1.6,
  boostDrain: 0.012,
  boostRefill: 0.018,
  boostTrailWidth: 3,

  inventoryMax: 5,
  pickupSpawnEveryTicks: 90,
  pickupMaxOnMap: 8,

  shieldTicks: 66, // ~5s
  /** Cloak — short enough to read, not a multi-minute fog */
  invisMinTicks: 70, // ~7.5s
  invisMaxTicks: 140, // ~15s
  speedBuffTicks: 180,
  speedBuffMul: 1.35,
  magnetRing: 1,
  freezeSlowTicks: 28, // ~3s
  freezeHardTicks: 93, // ~10s
  freezeProximity: 3,
  freezeTrailHits: 3,
  paintBombRadius: 3,

  /** Structures / shop gear */
  neutralTurretCount: 5,
  turretRange: 6,
  turretWindupTicks: 10, // telegraph before fire (~1s)
  sentryRange: 2,
  sentryMaxZaps: 3,
  wallLength: 3,
  mineFreezeTicks: 28, // ~3s
  scoutRevealTicks: 55, // ~6s
  scoutNearLand: 8,
  heliFuelTicks: 90, // ~10s flight
  heliLandVulnTicks: 10, // ~1s vulnerable after landing
  heliCooldownTicks: 200, // ~22s
  heliSpeedMul: 1.45,
  defenseCapPerRound: 4,
  rallyBonusRadius: 2,
  loadoutSlotMax: 3,
  mineDetectorRanges: [0, 3, 5, 8], // by upgrade tier 0..3

  coinKey: "turfloop_coins",
  cosmeticsKey: "turfloop_cosmetics",
  equippedKey: "turfloop_equipped",
  upgradesKey: "turfloop_upgrades",
  gearStashKey: "turfloop_gear",
  loadoutKey: "turfloop_loadout",
  nicknameKey: "turfloop_nickname",
  lbCollapsedKey: "turfloop_lb_collapsed",
  modeKey: "turfloop_mode",
};

/** @type {PlayerSkin[]} */
export const SKINS = [
  { id: 1, name: "You", fill: "#349e63", trail: "#6ed49a", head: "#1f7a48", lip: "#246b42", isHuman: true },
  { id: 2, name: "Brick", fill: "#c75245", trail: "#e8897c", head: "#8f3229", lip: "#9a3a30", persona: "hunter" },
  { id: 3, name: "Navy", fill: "#3f73ad", trail: "#7aa3d0", head: "#2a547f", lip: "#2f5c8a", persona: "claimer" },
  { id: 4, name: "Amber", fill: "#d4922a", trail: "#e8b96a", head: "#9d6614", lip: "#a86e18", persona: "aggressor" },
  { id: 5, name: "Teal", fill: "#2f9791", trail: "#5fc4bd", head: "#1e6b66", lip: "#22736e", persona: "defender" },
  { id: 6, name: "Plum", fill: "#915684", trail: "#bd87b0", head: "#683a5e", lip: "#724466", persona: "opportunist" },
];

export const TEAM = {
  red: { id: 1, name: "Red", fill: "#c75245", trail: "#e8897c", head: "#8f3229", lip: "#9a3a30" },
  blue: { id: 2, name: "Blue", fill: "#3f73ad", trail: "#7aa3d0", head: "#2a547f", lip: "#2f5c8a" },
};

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

export function botAggression(tick) {
  const t = tick - CONFIG.botWarmupTicks;
  if (t <= 0) return 0;
  return Math.min(1, t / CONFIG.botRampTicks);
}

/** Cosmetics — local coins only, no payments. */
export const SHOP_ITEMS = [
  { id: "head_classic", kind: "head", name: "Classic", cost: 0, preview: "#1f7a48" },
  { id: "head_gold", kind: "head", name: "Gilded", cost: 40, preview: "#c9a227" },
  { id: "head_ice", kind: "head", name: "Ice", cost: 55, preview: "#7ec8e3" },
  { id: "trail_classic", kind: "trail", name: "Classic", cost: 0, preview: "#6ed49a" },
  { id: "trail_neon", kind: "trail", name: "Neon Dash", cost: 70, preview: "#7dffb2" },
  { id: "trail_ember", kind: "trail", name: "Ember", cost: 70, preview: "#ff9a6b" },
];

/**
 * Consumable gear packs (add to stash, deploy in-round).
 * Costs kept modest so grinding isn't pay-to-win vs skill.
 */
export const GEAR_ITEMS = [
  { id: "sentry", kind: "gear", name: "Sentry", cost: 22, desc: "On your land. Zaps 1 head in 2 cells. Breaks after 3." },
  { id: "turret", kind: "gear", name: "Turret kit", cost: 40, desc: "Place on land — permanent, deadly, capturable by loops." },
  { id: "wall", kind: "gear", name: "Wall segment", cost: 14, desc: "Short border barrier enemies must go around." },
  { id: "mine", kind: "gear", name: "Mine", cost: 18, desc: "Invisible to others. Freezes first touch ~3s." },
  { id: "scout", kind: "gear", name: "Scout drone", cost: 26, desc: "Briefly reveals cloaked foes near your land." },
];

/** Permanent / tiered upgrades. */
export const UPGRADE_ITEMS = [
  {
    id: "mine_detector",
    kind: "upgrade",
    name: "Mine Detector",
    maxTier: 3,
    costs: [35, 55, 80],
    desc: "Faintly shows enemy mines when close. Each tier: more range.",
  },
  {
    id: "helicopter",
    kind: "upgrade",
    name: "Helicopter",
    maxTier: 1,
    costs: [160],
    desc: "Press H to fly: no trail, no claim, limited fuel. Drop anywhere.",
  },
  {
    id: "rally_flag",
    kind: "upgrade",
    name: "Rally Flag",
    maxTier: 1,
    costs: [70],
    desc: "Respawn / start with a bigger territory patch.",
  },
  {
    id: "loadout_slots",
    kind: "upgrade",
    name: "Loadout slots",
    maxTier: 3,
    costs: [40, 65, 95],
    desc: "Start rounds already holding power-ups (1–3 slots).",
  },
];

export const LOADOUT_POWER_CHOICES = ["shield", "speed", "magnet", "freeze", "paint"];
