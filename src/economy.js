import {
  CONFIG,
  SHOP_ITEMS,
  GEAR_ITEMS,
  UPGRADE_ITEMS,
  LOADOUT_POWER_CHOICES,
} from "./config.js";

export function loadCoins() {
  try {
    return Math.max(0, parseInt(localStorage.getItem(CONFIG.coinKey) || "0", 10) || 0);
  } catch {
    return 0;
  }
}

export function saveCoins(n) {
  try {
    localStorage.setItem(CONFIG.coinKey, String(Math.max(0, n | 0)));
  } catch {
    /* ignore */
  }
}

export function addCoins(delta) {
  const next = loadCoins() + (delta | 0);
  saveCoins(next);
  return next;
}

export function loadOwnedCosmetics() {
  try {
    const raw = localStorage.getItem(CONFIG.cosmeticsKey);
    const arr = raw ? JSON.parse(raw) : ["head_classic", "trail_classic"];
    return new Set(Array.isArray(arr) ? arr : ["head_classic", "trail_classic"]);
  } catch {
    return new Set(["head_classic", "trail_classic"]);
  }
}

export function saveOwnedCosmetics(set) {
  try {
    localStorage.setItem(CONFIG.cosmeticsKey, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
}

export function loadEquipped() {
  try {
    const raw = localStorage.getItem(CONFIG.equippedKey);
    const o = raw ? JSON.parse(raw) : {};
    return {
      head: o.head || "head_classic",
      trail: o.trail || "trail_classic",
    };
  } catch {
    return { head: "head_classic", trail: "trail_classic" };
  }
}

export function saveEquipped(eq) {
  try {
    localStorage.setItem(CONFIG.equippedKey, JSON.stringify(eq));
  } catch {
    /* ignore */
  }
}

/** @returns {{ mine_detector: number, helicopter: number, rally_flag: number, loadout_slots: number }} */
export function loadUpgrades() {
  const defaults = { mine_detector: 0, helicopter: 0, rally_flag: 0, loadout_slots: 0 };
  try {
    const raw = localStorage.getItem(CONFIG.upgradesKey);
    const o = raw ? JSON.parse(raw) : {};
    return {
      mine_detector: clampTier(o.mine_detector, 3),
      helicopter: clampTier(o.helicopter, 1),
      rally_flag: clampTier(o.rally_flag, 1),
      loadout_slots: clampTier(o.loadout_slots, CONFIG.loadoutSlotMax),
    };
  } catch {
    return defaults;
  }
}

function clampTier(v, max) {
  return Math.max(0, Math.min(max, (v | 0) || 0));
}

export function saveUpgrades(u) {
  try {
    localStorage.setItem(CONFIG.upgradesKey, JSON.stringify(u));
  } catch {
    /* ignore */
  }
}

/** @returns {Record<string, number>} */
export function loadGearStash() {
  try {
    const raw = localStorage.getItem(CONFIG.gearStashKey);
    const o = raw ? JSON.parse(raw) : {};
    /** @type {Record<string, number>} */
    const out = {};
    for (const g of GEAR_ITEMS) out[g.id] = Math.max(0, (o[g.id] | 0) || 0);
    return out;
  } catch {
    /** @type {Record<string, number>} */
    const out = {};
    for (const g of GEAR_ITEMS) out[g.id] = 0;
    return out;
  }
}

export function saveGearStash(stash) {
  try {
    localStorage.setItem(CONFIG.gearStashKey, JSON.stringify(stash));
  } catch {
    /* ignore */
  }
}

/** @returns {string[]} */
export function loadLoadout() {
  try {
    const raw = localStorage.getItem(CONFIG.loadoutKey);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((t) => LOADOUT_POWER_CHOICES.includes(t)).slice(0, CONFIG.loadoutSlotMax);
  } catch {
    return [];
  }
}

export function saveLoadout(arr) {
  try {
    localStorage.setItem(
      CONFIG.loadoutKey,
      JSON.stringify(arr.filter((t) => LOADOUT_POWER_CHOICES.includes(t)).slice(0, CONFIG.loadoutSlotMax))
    );
  } catch {
    /* ignore */
  }
}

export function buyItem(id) {
  const item = SHOP_ITEMS.find((i) => i.id === id);
  if (!item) return { ok: false, reason: "missing" };
  const owned = loadOwnedCosmetics();
  if (owned.has(id)) return { ok: false, reason: "owned" };
  const coins = loadCoins();
  if (coins < item.cost) return { ok: false, reason: "broke" };
  saveCoins(coins - item.cost);
  owned.add(id);
  saveOwnedCosmetics(owned);
  return { ok: true, coins: coins - item.cost };
}

export function equipItem(id) {
  const item = SHOP_ITEMS.find((i) => i.id === id);
  if (!item) return false;
  const owned = loadOwnedCosmetics();
  if (!owned.has(id)) return false;
  const eq = loadEquipped();
  if (item.kind === "head") eq.head = id;
  if (item.kind === "trail") eq.trail = id;
  saveEquipped(eq);
  return true;
}

export function buyGear(id) {
  const item = GEAR_ITEMS.find((i) => i.id === id);
  if (!item) return { ok: false, reason: "missing" };
  const coins = loadCoins();
  if (coins < item.cost) return { ok: false, reason: "broke" };
  saveCoins(coins - item.cost);
  const stash = loadGearStash();
  stash[id] = (stash[id] || 0) + 1;
  saveGearStash(stash);
  return { ok: true, coins: coins - item.cost, stash };
}

/** Spend one from stash (when deploying). */
export function consumeGear(id) {
  const stash = loadGearStash();
  if (!stash[id]) return false;
  stash[id] -= 1;
  saveGearStash(stash);
  return true;
}

export function buyUpgrade(id) {
  const item = UPGRADE_ITEMS.find((i) => i.id === id);
  if (!item) return { ok: false, reason: "missing" };
  const ups = loadUpgrades();
  const tier = ups[/** @type {keyof typeof ups} */ (id)] || 0;
  if (tier >= item.maxTier) return { ok: false, reason: "max" };
  const cost = item.costs[tier];
  const coins = loadCoins();
  if (coins < cost) return { ok: false, reason: "broke" };
  saveCoins(coins - cost);
  ups[/** @type {keyof typeof ups} */ (id)] = tier + 1;
  saveUpgrades(ups);
  return { ok: true, coins: coins - cost, tier: tier + 1 };
}

export function mineDetectorRange(tier = loadUpgrades().mine_detector) {
  return CONFIG.mineDetectorRanges[Math.min(tier, CONFIG.mineDetectorRanges.length - 1)] || 0;
}

export function startRadiusBonus(ups = loadUpgrades()) {
  return ups.rally_flag > 0 ? CONFIG.rallyBonusRadius : 0;
}

export function loadoutSlotCount(ups = loadUpgrades()) {
  return Math.min(CONFIG.loadoutSlotMax, ups.loadout_slots | 0);
}

/** Apply saved loadout into a player's inventory at round start. */
export function applyLoadoutToInventory(player) {
  const slots = loadoutSlotCount();
  const chosen = loadLoadout().slice(0, slots);
  for (const t of chosen) player.addPowerUp(/** @type {any} */ (t));
  return chosen.length;
}

/**
 * Play-only coin award from a finished round (localStorage only — never server).
 * Formula parts are returned for the end-of-round breakdown UI.
 *
 *   play      = 5 (participation)
 *   land      = floor(peakOwnership% × 0.4)
 *   cuts      = knockouts × 3
 *   time      = min(14, floor(seconds / 18))
 *   place     = 1st→12, 2nd→8, 3rd→5, else→2 (if ranked)
 *   victory   = +18 when the round ends in victory
 *
 * @param {{ peakPct?: number, kills?: number, secs?: number, victory?: boolean, place?: number }} args
 * @returns {{ total: number, parts: { play: number, land: number, cuts: number, time: number, place: number, victory: number } }}
 */
export function coinsForRound({
  peakPct = 0,
  kills = 0,
  secs = 0,
  victory = false,
  place = 0,
} = {}) {
  const play = 5;
  const land = Math.max(0, Math.floor(Number(peakPct) * 0.4));
  const cuts = Math.max(0, (kills | 0) * 3);
  const time = Math.min(14, Math.max(0, Math.floor(Number(secs) / 18)));
  const p = place | 0;
  let placeBonus = 0;
  if (p === 1) placeBonus = 12;
  else if (p === 2) placeBonus = 8;
  else if (p === 3) placeBonus = 5;
  else if (p >= 4) placeBonus = 2;
  const victoryBonus = victory ? 18 : 0;
  const total = play + land + cuts + time + placeBonus + victoryBonus;
  return {
    total,
    parts: {
      play,
      land,
      cuts,
      time,
      place: placeBonus,
      victory: victoryBonus,
    },
  };
}

/**
 * Reserved hook for a future optional real-money path.
 * Intentionally unused — the shop UI never calls this.
 * @param {string} [_sku]
 */
export function realMoneyPurchaseHook(_sku) {
  return { ok: false, reason: "disabled" };
}

export function cosmeticColors(equipped = loadEquipped()) {
  const head = SHOP_ITEMS.find((i) => i.id === equipped.head);
  const trail = SHOP_ITEMS.find((i) => i.id === equipped.trail);
  /** @type {"none"|"band"|"cap"} */
  let hat = "none";
  if (equipped.head === "head_gold") hat = "band";
  else if (equipped.head === "head_ice") hat = "cap";
  return {
    head: head?.preview || "#2f9e62",
    trail: trail?.preview || "#6bc992",
    hat,
  };
}
