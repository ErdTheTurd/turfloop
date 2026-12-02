/** @typedef {{ id: number, name: string, fill: string, trail: string, head: string, lip?: string, isHuman?: boolean, persona?: string }} PlayerSkin */

export const CONFIG = {
  cols: 72,
  rows: 72,
  /**
   * Base pace: 1 cell/tick at ~4.8 cells/sec (~30% faster than the old 280ms tick).
   * Boost ~7.4 cells/sec. Tick-based durations retuned so wall-clock feel matches.
   */
  tickMs: 210,
  startTerritory: 5,
  humanStartBonus: 1,
  botCount: 5,
  respawnDelayMs: 1500,
  /** Multiplayer human lives before they stay out; solo still ends on first death. */
  humanLives: 3,
  /** Hard round cap so matches always reach a coin-award screen. */
  roundMs: 180_000,
  spawnGraceTicks: 19,
  humanGraceBonus: 8,
  roundFreezeTicks: 16,
  minSpawnSeparation: 26,
  botWarmupTicks: 93,
  botRampTicks: 120,
  edgeWarnCells: 6,
  humanEdgeForgive: 5,
  softEdgeBounce: true,
  cameraLerp: 0.14,

  /** Movement: 1.0 base cells/tick; boost multiplies */
  baseSpeed: 1,
  boostSpeed: 1.55,
  boostDrain: 0.01,
  boostRefill: 0.022,
  boostTrailWidth: 3,

  inventoryMax: 5,
  pickupSpawnEveryTicks: 53,
  pickupMaxOnMap: 8,

  shieldTicks: 29, // ~6s
  invisMinTicks: 37, // ~8s
  invisMaxTicks: 67, // ~14s
  speedBuffTicks: 73,
  speedBuffMul: 1.28,
  magnetRing: 1,
  freezeSlowTicks: 15, // ~3s
  freezeHardTicks: 48, // ~10s
  freezeProximity: 3,
  freezeTrailHits: 3,
  paintBombRadius: 3,

  /** Structures / shop gear */
  neutralTurretCount: 5,
  turretRange: 6,
  turretWindupTicks: 11, // ~2.3s readable telegraph
  sentryRange: 2,
  sentryMaxZaps: 3,
  wallLength: 3,
  mineFreezeTicks: 15, // ~3s
  scoutRevealTicks: 29, // ~6s
  scoutNearLand: 8,
  heliFuelTicks: 48, // ~10s flight
  heliLandVulnTicks: 5, // ~1.1s
  heliCooldownTicks: 96, // ~20s
  heliSpeedMul: 1.35,
  defenseCapPerRound: 4,
  rallyBonusRadius: 2,
  loadoutSlotMax: 3,
  mineDetectorRanges: [0, 3, 5, 8],

  tipsKey: "turfloop_tips",
  coinKey: "turfloop_coins",
  cosmeticsKey: "turfloop_cosmetics",
  equippedKey: "turfloop_equipped",
  upgradesKey: "turfloop_upgrades",
  gearStashKey: "turfloop_gear",
  loadoutKey: "turfloop_loadout",
  nicknameKey: "turfloop_nickname",
  lbCollapsedKey: "turfloop_lb_collapsed",
  modeKey: "turfloop_mode",
  /** "online" | "offline" — lobby network preference */
  networkKey: "turfloop_network",
};

/** @type {PlayerSkin[]} */
export const SKINS = [
  { id: 1, name: "You", fill: "#2f9e62", trail: "#6bc992", head: "#1f7a48", lip: "#246b42", isHuman: true },
  { id: 2, name: "Brick", fill: "#d45a4a", trail: "#e8897c", head: "#a63c30", lip: "#9a3a30", persona: "hunter" },
  { id: 3, name: "Navy", fill: "#3d74b8", trail: "#7aa3d0", head: "#2a547f", lip: "#2f5c8a", persona: "claimer" },
  { id: 4, name: "Amber", fill: "#d4a03c", trail: "#e8c06a", head: "#9d6614", lip: "#a86e18", persona: "aggressor" },
  { id: 5, name: "Teal", fill: "#2f9791", trail: "#5fc4bd", head: "#1e6b66", lip: "#22736e", persona: "defender" },
  { id: 6, name: "Plum", fill: "#8a5a92", trail: "#bd87b0", head: "#683a5e", lip: "#724466", persona: "opportunist" },
];

export const TEAM = {
  red: { id: 1, name: "Red", fill: "#d45a4a", trail: "#e8897c", head: "#a63c30", lip: "#9a3a30" },
  blue: { id: 2, name: "Blue", fill: "#3d74b8", trail: "#7aa3d0", head: "#2a547f", lip: "#2f5c8a" },
};

export const ARENA = {
  empty: "#e6e0d4",
  emptyAlt: "#ddd6c8",
  emptyDeep: "#d0c8b8",
  border: "#5c5346",
  borderInner: "#f7f3ea",
  outside: "#c4baa8",
  outsideHi: "#b4a992",
  gridLine: "rgba(42, 38, 32, 0.08)",
  edgeWarn: "rgba(212, 160, 60, 0.55)",
  wall: "#3a342c",
  wallLip: "#5c5346",
  shadow: "rgba(42, 38, 32, 0.14)",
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

/** Cosmetics — local play coins only (no real-money path in UI). */
export const SHOP_ITEMS = [
  { id: "head_classic", kind: "head", name: "Classic", cost: 0, preview: "#2f9e62", desc: "Default green block head." },
  { id: "head_gold", kind: "head", name: "Gilded", cost: 35, preview: "#c9a227", desc: "Gold block with a flat band." },
  { id: "head_ice", kind: "head", name: "Ice", cost: 48, preview: "#7ec8e3", desc: "Icy block with a flat cap." },
  { id: "trail_classic", kind: "trail", name: "Classic", cost: 0, preview: "#6bc992", desc: "Default trail color." },
  { id: "trail_neon", kind: "trail", name: "Neon Dash", cost: 60, preview: "#5fe39a", desc: "Bright mint trail." },
  { id: "trail_ember", kind: "trail", name: "Ember", cost: 60, preview: "#e8895a", desc: "Warm ember trail." },
];

/** @param {"head"|"trail"} kind */
export function shopItemsByKind(kind) {
  return SHOP_ITEMS.filter((i) => i.kind === kind);
}

/**
 * Consumable gear packs (add to stash, deploy in-round).
 * Cheap pieces land in a couple rounds; helicopter stays a longer goal.
 */
export const GEAR_ITEMS = [
  { id: "wall", kind: "gear", name: "Wall segment", cost: 12, desc: "Short border barrier enemies must go around." },
  { id: "mine", kind: "gear", name: "Mine", cost: 16, desc: "Invisible to others. Freezes first touch ~3s." },
  { id: "sentry", kind: "gear", name: "Sentry", cost: 20, desc: "On your land. Zaps 1 head in 2 cells. Breaks after 3." },
  { id: "scout", kind: "gear", name: "Scout drone", cost: 24, desc: "Briefly reveals cloaked foes near your land." },
  { id: "turret", kind: "gear", name: "Turret kit", cost: 35, desc: "Place on land — permanent, deadly, capturable by loops." },
];

/** Permanent / tiered upgrades. */
export const UPGRADE_ITEMS = [
  {
    id: "mine_detector",
    kind: "upgrade",
    name: "Mine Detector",
    maxTier: 3,
    costs: [30, 48, 72],
    desc: "Faintly shows enemy mines when close. Each tier: more range.",
  },
  {
    id: "rally_flag",
    kind: "upgrade",
    name: "Rally Flag",
    maxTier: 1,
    costs: [60],
    desc: "Respawn / start with a bigger territory patch.",
  },
  {
    id: "loadout_slots",
    kind: "upgrade",
    name: "Loadout slots",
    maxTier: 3,
    costs: [35, 55, 85],
    desc: "Start rounds already holding power-ups (1–3 slots).",
  },
  {
    id: "helicopter",
    kind: "upgrade",
    name: "Helicopter",
    maxTier: 1,
    costs: [180],
    desc: "Press H to fly: no trail, no claim, limited fuel. Drop anywhere.",
  },
];

export const LOADOUT_POWER_CHOICES = ["shield", "speed", "magnet", "freeze", "paint"];
