import { CONFIG } from "./config.js";

/** @typedef {"tutorial"|"turret"|"pickup"|"gear"|"heli"|"boost"} TipId */

/** Lobby-only tip copy — never shown as in-game overlays. */
export const TIP_COPY = {
  tutorial: {
    title: "How to play",
    body: "Steer with WASD or drag. Leave your land to draw a trail, then loop back to claim the fill. Cut enemy trails to knock them out. Hold Space / BOOST for speed — your trail gets wider for enemies to cut.",
  },
  turret: {
    title: "Turrets",
    body: "Those towers zap heads and trails in range after a wind-up. Loop a claim around a turret to capture it for your color. Neutral ones start unowned.",
  },
  pickup: {
    title: "Power-ups",
    body: "Walk over a pickup to stash it (max 5). Activate with keys 1–5 or tap a slot — they do not fire on pickup.",
  },
  gear: {
    title: "Gear",
    body: "Buy deployables in the Shop, then tap a gear chip in-round to place. Defense pieces are capped per round.",
  },
  heli: {
    title: "Helicopter",
    body: "Press H (or HELI) to fly: no trail, no claim, limited fuel. You can drop anywhere, then stay vulnerable briefly after landing.",
  },
  boost: {
    title: "Boost risk",
    body: "Boosting is fast but your collision trail is 3 wide — easy for foes to cut. Closing a loop still claims as a thin path.",
  },
};

/** Ordered list for the lobby rotator (excludes the long tutorial). */
export const LOBBY_ROTATING_TIPS = /** @type {TipId[]} */ ([
  "turret",
  "pickup",
  "boost",
  "gear",
  "heli",
]);

export function loadSeenTips() {
  try {
    const raw = localStorage.getItem(CONFIG.tipsKey);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function saveSeenTips(set) {
  try {
    localStorage.setItem(CONFIG.tipsKey, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
}

export function markTipSeen(id) {
  const s = loadSeenTips();
  s.add(id);
  saveSeenTips(s);
  return s;
}

export function hasSeenTip(id) {
  return loadSeenTips().has(id);
}
