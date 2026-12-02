import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

/** @type {import('@supabase/supabase-js').SupabaseClient | null} */
let client = null;
let loadPromise = null;

/**
 * Lazy-load supabase-js from CDN (no bundler). Returns null on failure.
 * @returns {Promise<import('@supabase/supabase-js').SupabaseClient | null>}
 */
export async function getSupabase() {
  if (client) return client;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const mod = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/+esm");
      const createClient = mod.createClient;
      client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: 12 } },
      });
      return client;
    } catch (err) {
      console.warn("[turfloop] supabase load failed", err);
      client = null;
      return null;
    }
  })();
  return loadPromise;
}

export function resetSupabaseForTests() {
  client = null;
  loadPromise = null;
}
