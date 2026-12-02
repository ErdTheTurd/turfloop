import { CONFIG, SHOP_ITEMS } from "./config.js";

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

/** Coins earned from a finished round. */
export function coinsForRound({ peakPct, kills, secs, victory }) {
  const base = 4 + Math.floor(peakPct * 0.35) + kills * 2 + Math.min(12, (secs / 20) | 0);
  return victory ? base + 15 : base;
}

export function cosmeticColors(equipped = loadEquipped()) {
  const head = SHOP_ITEMS.find((i) => i.id === equipped.head);
  const trail = SHOP_ITEMS.find((i) => i.id === equipped.trail);
  return {
    head: head?.preview || "#1f7a48",
    trail: trail?.preview || "#6ed49a",
  };
}
