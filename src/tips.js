import { CONFIG } from "./config.js";

/** @typedef {"tutorial"|"turret"|"pickup"|"gear"|"heli"|"boost"} TipId */

/** Lobby-only tip copy — never shown as in-game overlays. Plain words, no em dashes. */
export const TIP_COPY = {
  tutorial: {
    title: "How to play",
    body: "Steer with WASD or drag. Leave your land, loop back, claim the fill. Cut enemy trails to knock them out. Hold Space or BOOST for speed. Your trail gets wider for enemies to cut.",
  },
  turret: {
    title: "Turrets",
    body: "Towers zap heads and trails after a wind-up. Loop a claim around a turret to capture it. Neutral ones start unowned.",
  },
  pickup: {
    title: "Power-ups",
    body: "Walk over a pickup to stash it (max 5). Activate with keys 1 to 5 or tap a slot. They do not fire on pickup.",
  },
  gear: {
    title: "Gear",
    body: "Buy deployables in the Shop, then tap a gear chip in-round to place. Defense pieces are capped per round.",
  },
  heli: {
    title: "Helicopter",
    body: "Press H or HELI to fly: no trail, no claim, limited fuel. Drop anywhere, then stay vulnerable briefly after landing.",
  },
  boost: {
    title: "Boost risk",
    body: "Boosting is fast but your collision trail is 3 wide, easy for foes to cut. Closing a loop still claims as a thin path.",
  },
};

/** Short one-liners for the lobby rotator (no titles, no em dashes). */
export const LOBBY_TIP_LINES = [
  "Loop around empty turf, then return home to claim it.",
  "Boost makes a wide trail that foes can cut.",
  "Capture turrets by looping a claim around them.",
  "Pickups stash in slots. Tap 1 to 5 to use them.",
  "Buy gear in the Shop, then place it on your land.",
];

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
