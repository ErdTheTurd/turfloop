import { onlineChannel, makePeerId } from "./config.js";
import { getSupabase } from "./supabase.js";

/** @type {import('@supabase/supabase-js').RealtimeChannel | null} */
let channel = null;
let peerId = makePeerId();
/** @type {(n:number)=>void} */
let onCount = () => {};
let started = false;
/** Bumped on stop so a start still awaiting Supabase cannot subscribe afterwards. */
let attemptId = 0;

export function getOnlinePeerId() {
  return peerId;
}

/**
 * Track presence on turfloop:online for the menu player count.
 * @param {(n:number)=>void} cb
 */
export async function startOnlinePresence(cb) {
  onCount = cb || (() => {});
  if (started) return;
  started = true;
  const attempt = ++attemptId;
  const sb = await getSupabase();
  if (attempt !== attemptId) return;
  if (!sb) {
    onCount(0);
    return;
  }
  /** @type {import('@supabase/supabase-js').RealtimeChannel | null} */
  let ch = null;
  try {
    ch = sb.channel(onlineChannel(), {
      config: {
        private: false,
        broadcast: { self: false },
        presence: { key: peerId },
      },
    });
    channel = ch;
    ch.on("presence", { event: "sync" }, () => {
      const state = ch?.presenceState() || {};
      onCount(Object.keys(state).length);
    });
    const status = await new Promise((resolve) => {
      ch.subscribe((s) => {
        if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          resolve(s);
        }
      });
    });
    if (attempt !== attemptId) {
      await tearDown(ch);
      return;
    }
    if (status !== "SUBSCRIBED") {
      onCount(0);
      return;
    }
    await ch.track({ peerId, at: Date.now() });
    if (attempt !== attemptId) {
      await tearDown(ch);
    }
  } catch (err) {
    console.warn("[turfloop] online presence failed", err);
    onCount(0);
  }
}

/** @param {import('@supabase/supabase-js').RealtimeChannel} ch */
async function tearDown(ch) {
  if (channel === ch) channel = null;
  try {
    await ch.untrack();
    await ch.unsubscribe();
  } catch {
    /* ignore */
  }
}

export async function stopOnlinePresence() {
  started = false;
  attemptId++;
  if (channel) {
    try {
      await channel.untrack();
      await channel.unsubscribe();
    } catch {
      /* ignore */
    }
    channel = null;
  }
}
