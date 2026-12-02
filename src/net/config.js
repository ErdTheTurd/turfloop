/** Shared Supabase project (also hosts Orbivore). Public publishable key only. */
export const SUPABASE_URL = "https://qhiddojozadcdafzaptx.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_CLr8K1b9RJwGGDkqMtnQYg__fYYarZa";

/** Every Realtime channel must use this prefix so we never collide with Orbivore. */
export const CHANNEL_PREFIX = "turfloop:";

export const NET = {
  /** Soft cap on humans per room */
  maxHumans: 10,
  /** Humans + bots target fill; bots shrink as humans join */
  targetPopulation: 6,
  /** Try rooms 1..roomSlots for the selected mode */
  roomSlots: 8,
  /** Snapshot broadcast cadence (ms) — keep modest for Realtime limits */
  snapshotMs: 320,
  /** Full grid RLE at least this often even if deltas are small */
  fullGridMs: 2400,
  /** Input re-send heartbeat */
  inputHeartbeatMs: 500,
  /** Give up joining and fall back to solo */
  joinTimeoutMs: 4500,
  /** Host silence before clients skip that peer and elect a successor */
  hostTimeoutMs: 2800,
};

export function onlineChannel() {
  return `${CHANNEL_PREFIX}online`;
}

export function roomChannel(mode, slot) {
  return `${CHANNEL_PREFIX}room:${mode}:${slot}`;
}

export function makePeerId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
