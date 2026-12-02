import { onlineChannel, makePeerId } from "./config.js";
import { getSupabase } from "./supabase.js";

/** @type {import('@supabase/supabase-js').RealtimeChannel | null} */
let channel = null;
let peerId = makePeerId();
/** @type {(n:number)=>void} */
let onCount = () => {};
let started = false;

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
  const sb = await getSupabase();
  if (!sb) {
    onCount(0);
    return;
  }
  try {
    channel = sb.channel(onlineChannel(), {
      config: {
        private: false,
        broadcast: { self: false },
        presence: { key: peerId },
      },
    });
    channel.on("presence", { event: "sync" }, () => {
      const state = channel?.presenceState() || {};
      onCount(Object.keys(state).length);
    });
    const status = await new Promise((resolve) => {
      channel.subscribe((s) => {
        if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          resolve(s);
        }
      });
    });
    if (status !== "SUBSCRIBED") {
      onCount(0);
      return;
    }
    await channel.track({ peerId, at: Date.now() });
  } catch (err) {
    console.warn("[turfloop] online presence failed", err);
    onCount(0);
  }
}

export async function stopOnlinePresence() {
  started = false;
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
