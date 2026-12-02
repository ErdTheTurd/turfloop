/**
 * Menu helpers kept free of DOM so lobby gating can be unit-tested.
 */

/**
 * Shop opens from lobby / round-over menus, never mid-match.
 * The lobby idle demo keeps `game.running` true, so lobbyIdle must count as menu.
 * @param {{ running?: boolean, lobbyIdle?: boolean }} game
 */
export function canOpenShop(game) {
  if (!game) return false;
  if (game.lobbyIdle) return true;
  return !game.running;
}

/**
 * @param {unknown} value
 * @returns {"online" | "offline"}
 */
export function normalizeNetwork(value) {
  return value === "offline" ? "offline" : "online";
}

/**
 * @param {unknown} value
 * @returns {"individual" | "team"}
 */
export function normalizeMode(value) {
  return value === "team" ? "team" : "individual";
}

/** Online mode joins Supabase Realtime; offline never opens a channel. */
export function shouldConnectOnline(network) {
  return normalizeNetwork(network) === "online";
}

/** Lobby "N playing" presence count is Online-only. */
export function shouldShowPlayingCount(network) {
  return shouldConnectOnline(network);
}

/** Muted status pill copy while Offline keeps the same lobby row reserved. */
export const OFFLINE_STATUS_LABEL = "Offline · bots only";

/**
 * Status pill text for the lobby row under Play/Shop.
 * Online shows the live count; Offline keeps a matching muted label so the stack does not jump.
 * @param {unknown} network
 * @param {number} [count]
 */
export function lobbyStatusLabel(network, count = 0) {
  if (!shouldShowPlayingCount(network)) return OFFLINE_STATUS_LABEL;
  const n = Math.max(0, Math.floor(Number(count)) || 0);
  return `${n} playing`;
}

export const CONNECT_FAIL_NOTICE = "Couldn't connect. Playing offline.";
