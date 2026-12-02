/** Shared Supabase project (also hosts Orbivore). Public publishable key only. */
export const SUPABASE_URL = "https://qhiddojozadcdafzaptx.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_CLr8K1b9RJwGGDkqMtnQYg__fYYarZa";

/** Every Realtime channel must use this prefix so we never collide with Orbivore. */
export const CHANNEL_PREFIX = "turfloop:";

export const NET = {
  /** Soft cap on humans per room (shared project — keep modest) */
  maxHumans: 12,
  /** Humans + bots target fill; bots shrink as humans join */
  targetPopulation: 6,
  /** Try rooms 1..roomSlots for the selected mode */
  roomSlots: 8,
  /**
   * Snapshot broadcast cadence. Cap is ~15–20 Hz project-wide etiquette;
   * we stay lower (~10 Hz) because the Realtime quota is shared by 4 games.
   */
  snapshotMs: 100,
  /** Full grid RLE at least this often even if deltas are small */
  fullGridMs: 4000,
  /** Input send rate cap (batched latest state — never per-frame) */
  inputMs: 66, // ~15 Hz
  /** Re-send last input while held so host doesn't miss sticky boost */
  inputHeartbeatMs: 280,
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
