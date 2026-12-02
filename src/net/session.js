import { CONFIG, SKINS } from "../config.js";
import { NET, makePeerId, roomChannel } from "./config.js";
import { getSupabase } from "./supabase.js";
import { buildSnapshot, applySnapshot, dirFromName } from "./codec.js";

/**
 * Host-authoritative multiplayer session over Supabase Realtime
 * (broadcast + presence only; no DB).
 */
export class MultiplayerSession {
  /**
   * @param {import('../game.js').Game} game
   * @param {{onStatus?: (s:string)=>void, onHostChange?: (isHost:boolean)=>void}} [hooks]
   */
  constructor(game, hooks = {}) {
    this.game = game;
    this.hooks = hooks;
    this.peerId = makePeerId();
    this.nick = "Player";
    this.mode = "individual";
    /** @type {import('@supabase/supabase-js').RealtimeChannel | null} */
    this.channel = null;
    this.roomName = "";
    this.slot = 0;
    this.isHost = false;
    this.connected = false;
    this.active = false;
    /** @type {Map<string, {peerId:string, nick:string, joinedAt:number, team?:string|null}>} */
    this.peers = new Map();
    this.hostId = null;
    /** @type {Set<string>} peers that went silent (no snap/host beat) */
    this._silentHosts = new Set();
    this._snapTimer = 0;
    this._inputTimer = 0;
    this._inputSendAcc = 0;
    this._inputDirty = false;
    this._lastHostBeat = 0;
    this._lastSnapTick = -1;
    this._lastSnapTickAt = 0;
    this._prevOwner = new Uint8Array(CONFIG.cols * CONFIG.rows);
    this._fullGridAt = 0;
    this._lastInput = null;
    this._scratch = { prevOwner: this._prevOwner };
    this._status = "idle";
    this._gotLiveSnap = false;
  }

  setStatus(s) {
    this._status = s;
    this.hooks.onStatus?.(s);
  }

  /**
   * Try to join a live room; returns false to signal solo fallback.
   * @param {{nick:string, mode:"individual"|"team"}} opts
   */
  async join(opts) {
    this.nick = (opts.nick || "Player").slice(0, 12);
    this.mode = opts.mode === "team" ? "team" : "individual";
    this.setStatus("connecting");

    const sb = await getSupabase();
    if (!sb) {
      this.setStatus("offline");
      return false;
    }

    const deadline = Date.now() + NET.joinTimeoutMs;
    for (let slot = 1; slot <= NET.roomSlots; slot++) {
      if (Date.now() > deadline) break;
      const ok = await this._tryRoom(sb, slot);
      if (ok) {
        this.active = true;
        this.connected = true;
        this.setStatus(this.isHost ? "host" : "client");
        return true;
      }
    }
    this.setStatus("offline");
    await this.leave();
    return false;
  }

  /**
   * @param {import('@supabase/supabase-js').SupabaseClient} sb
   * @param {number} slot
   */
  async _tryRoom(sb, slot) {
    const name = roomChannel(this.mode, slot);
    if (this.channel) {
      try {
        await this.channel.unsubscribe();
      } catch {
        /* ignore */
      }
      this.channel = null;
    }

    const joinedAt = Date.now();
    const ch = sb.channel(name, {
      config: {
        private: false,
        broadcast: { ack: false, self: false },
        presence: { key: this.peerId },
      },
    });
    this.channel = ch;
    this.roomName = name;
    this.slot = slot;

    ch.on("presence", { event: "sync" }, () => this._onPresenceSync());
    ch.on("broadcast", { event: "input" }, ({ payload }) => this._onInput(payload));
    ch.on("broadcast", { event: "snap" }, ({ payload }) => this._onSnap(payload));
    ch.on("broadcast", { event: "hello" }, ({ payload }) => this._onHello(payload));
    ch.on("broadcast", { event: "host" }, ({ payload }) => this._onHostClaim(payload));

    const status = await new Promise((resolve) => {
      const t = setTimeout(() => resolve("TIMED_OUT"), 2500);
      ch.subscribe((s) => {
        if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          clearTimeout(t);
          resolve(s);
        }
      });
    });
    if (status !== "SUBSCRIBED") {
      try {
        await ch.unsubscribe();
      } catch {
        /* ignore */
      }
      this.channel = null;
      return false;
    }

    await ch.track({
      peerId: this.peerId,
      nick: this.nick,
      joinedAt,
      mode: this.mode,
    });

    // Wait briefly for presence to settle
    await sleep(280);
    this._onPresenceSync();
    const humans = [...this.peers.values()];
    if (humans.length > NET.maxHumans) {
      try {
        await ch.untrack();
        await ch.unsubscribe();
      } catch {
        /* ignore */
      }
      this.channel = null;
      this.peers.clear();
      return false;
    }

    this._electHost();
    if (this.isHost) {
      this._bootstrapAsHost();
      this._broadcastHost();
      // Small delay so late joiners hear host
      await sleep(100);
      this._sendSnap(true);
    } else {
      // Wait until we have OUR local human from a host snapshot (not just bots)
      const got = await waitUntil(
        () =>
          this.game.human &&
          this.game.human.netPeerId === this.peerId &&
          this.game.human.isHuman &&
          !this.game.human.isBot,
        2800
      );
      // Only take over if the room is truly silent — a live host sending snaps
      // must not be usurped just because our seat failed to appear.
      if (!got && !this._gotLiveSnap) {
        this.isHost = true;
        this.hostId = this.peerId;
        this._bootstrapAsHost();
        this._broadcastHost();
        this._sendSnap(true);
      }
    }
    this._lastHostBeat = Date.now();
    return true;
  }

  _onPresenceSync() {
    if (!this.channel) return;
    const state = this.channel.presenceState();
    /** @type {Map<string, {peerId:string, nick:string, joinedAt:number}>} */
    const next = new Map();
    for (const key of Object.keys(state)) {
      const metas = state[key];
      const m = Array.isArray(metas) ? metas[0] : metas;
      if (!m?.peerId) continue;
      next.set(m.peerId, {
        peerId: m.peerId,
        nick: String(m.nick || "Player").slice(0, 12),
        joinedAt: m.joinedAt || 0,
      });
    }
    this.peers = next;
    // Drop silence marks for peers that left
    for (const id of [...this._silentHosts]) {
      if (!next.has(id)) this._silentHosts.delete(id);
    }
    const prevHost = this.hostId;
    this._electHost();
    if (this.active && this.isHost && prevHost !== this.peerId) {
      // Newly elected
      this.hooks.onHostChange?.(true);
      this.setStatus("host");
      this._reconcileBots();
    }
    if (this.isHost) this._reconcileHumansAndBots();
  }

  _electHost({ skipSilent = true } = {}) {
    let list = [...this.peers.values()];
    if (skipSilent && this._silentHosts.size) {
      const filtered = list.filter((p) => !this._silentHosts.has(p.peerId));
      if (filtered.length) {
        list = filtered;
      } else {
        // Every peer is silent — take the seat ourselves if present
        const self = list.find((p) => p.peerId === this.peerId);
        if (self) {
          const was = this.isHost;
          this.hostId = this.peerId;
          this.isHost = true;
          if (!was) this.hooks.onHostChange?.(true);
          return;
        }
      }
    }
    if (!list.length) {
      this.isHost = true;
      this.hostId = this.peerId;
      return;
    }
    list.sort((a, b) => a.joinedAt - b.joinedAt || a.peerId.localeCompare(b.peerId));
    this.hostId = list[0].peerId;
    const was = this.isHost;
    this.isHost = this.hostId === this.peerId;
    if (was !== this.isHost) this.hooks.onHostChange?.(this.isHost);
  }

  _bootstrapAsHost() {
    const g = this.game;
    g.multiplayer = true;
    // If game already running (migration), keep state; else start fresh with bots
    if (!g.running || g.players.length === 0) {
      const botFill = Math.max(0, NET.targetPopulation - 1);
      g.start(this.nick, {
        mode: this.mode,
        botCount: botFill,
        freezeTicks: CONFIG.roundFreezeTicks,
      });
    }

    // Always reclaim / create our own seat — critical on host migration
    let me = g.players.find((x) => x.netPeerId === this.peerId);
    if (!me && g.human && (!g.human.netPeerId || g.human.netPeerId === this.peerId)) {
      me = g.human;
    }
    if (!me) {
      me = g._netAddRemoteHuman(this.peerId, this.nick, this.mode);
    }
    if (me) {
      me.netPeerId = this.peerId;
      me.baseName = this.nick;
      g._netClaimLocal(me);
    }
    this._reconcileHumansAndBots();
    this._prevOwner.set(g.grid.owner);
  }

  _reconcileHumansAndBots() {
    if (!this.isHost) return;
    const g = this.game;

    // How many new remote seats do we need?
    const missing = [];
    for (const peer of this.peers.values()) {
      if (peer.peerId === this.peerId) continue;
      if (!g.players.some((x) => x.netPeerId === peer.peerId)) missing.push(peer);
    }
    const humanCount =
      g.players.filter((p) => !p.isBot).length + missing.length;
    // Pre-shrink bots so spawn/adopt has room and fill stays at target
    const wantBots = Math.max(0, NET.targetPopulation - humanCount);
    const bots = g.players.filter((p) => p.isBot);
    while (bots.length > wantBots) {
      const b = bots.pop();
      if (b) g._netRemovePlayer(b);
    }

    // Ensure every presence peer has a player
    for (const peer of this.peers.values()) {
      let p = g.players.find((x) => x.netPeerId === peer.peerId);
      if (!p) {
        if (peer.peerId === this.peerId) {
          if (g.human) {
            g.human.netPeerId = this.peerId;
            g.human.baseName = this.nick;
            g._netClaimLocal(g.human);
          }
          continue;
        }
        const added = g._netAddRemoteHuman(peer.peerId, peer.nick, this.mode);
        if (!added) g._netAdoptBotAsRemote(peer.peerId, peer.nick);
      } else {
        p.baseName = peer.nick;
        p.name = p.isBot ? `${peer.nick} [BOT]` : peer.nick;
        if (p.isBot) {
          // Presence peer must never stay classified as a bot
          p.controller = "remote";
          p.isBot = false;
          p.isHuman = false;
          p.name = peer.nick;
        }
      }
    }
    // Remove remote humans no longer present
    for (const p of [...g.players]) {
      if (p.netPeerId && p.netPeerId !== this.peerId && !this.peers.has(p.netPeerId)) {
        g._netRemovePlayer(p);
      }
    }
    this._reconcileBots();
  }

  _reconcileBots() {
    if (!this.isHost) return;
    const g = this.game;
    const humans = g.players.filter((p) => !p.isBot);
    const bots = g.players.filter((p) => p.isBot);
    const wantBots = Math.max(0, NET.targetPopulation - humans.length);
    while (bots.length > wantBots) {
      const b = bots.pop();
      if (b) g._netRemovePlayer(b);
    }
    while (bots.length < wantBots) {
      const added = g._netAddBot(this.mode);
      if (!added) break;
      bots.push(added);
    }
  }

  _broadcastHost() {
    this.channel?.send({
      type: "broadcast",
      event: "host",
      payload: { hostId: this.peerId, t: Date.now() },
    });
  }

  _onHostClaim(payload) {
    if (!payload?.hostId) return;
    // A live claim clears silent stigma for that peer
    this._silentHosts.delete(payload.hostId);
    this.hostId = payload.hostId;
    this.isHost = this.hostId === this.peerId;
    this._lastHostBeat = Date.now();
    this.hooks.onHostChange?.(this.isHost);
    this.setStatus(this.isHost ? "host" : "client");
  }

  _onHello(payload) {
    if (!this.isHost || !payload?.peerId) return;
    // Cap humans; prefer presence-backed ids when available
    if (!this.peers.has(payload.peerId)) {
      if (this.peers.size >= NET.maxHumans) return;
      this.peers.set(payload.peerId, {
        peerId: payload.peerId,
        nick: String(payload.nick || "Player").slice(0, 12),
        joinedAt: Date.now(),
      });
    } else if (payload.nick) {
      this.peers.get(payload.peerId).nick = String(payload.nick).slice(0, 12);
    }
    this._reconcileHumansAndBots();
    this._sendSnap(true);
  }

  _onInput(payload) {
    if (!this.isHost || !payload?.peerId || payload.peerId === this.peerId) return;
    const p = this.game.players.find((x) => x.netPeerId === payload.peerId);
    if (!p || !p.alive) return;
    if (payload.dir) this.game.setPlayerDir(p, dirFromName(payload.dir));
    if (payload.boost != null) p.wantBoost = !!payload.boost;
    if (payload.slot != null && payload.slot >= 0) this.game.activateInventorySlotFor(p, payload.slot | 0);
    if (payload.heli) this.game.toggleHelicopterFor(p);
    if (payload.place && Array.isArray(payload.placeAt)) {
      this.game.placeMode = { player: p, kind: payload.place };
      this.game.confirmPlace(payload.placeAt[0] | 0, payload.placeAt[1] | 0);
    } else if (payload.tp && Array.isArray(payload.tp)) {
      this.game.teleportPicker = p;
      this.game.confirmTeleport(payload.tp[0] | 0, payload.tp[1] | 0);
    }
  }

  _onSnap(payload) {
    if (!payload) return;
    const now = Date.now();
    this._gotLiveSnap = true;
    // Live snaps prove the sender is a real host — but only if the sim tick advances
    if (typeof payload.t === "number") {
      if (payload.t !== this._lastSnapTick) {
        this._lastSnapTick = payload.t;
        this._lastSnapTickAt = now;
        if (payload.host) this._silentHosts.delete(payload.host);
        this._lastHostBeat = now;
      } else if (now - this._lastSnapTickAt > NET.hostTimeoutMs) {
        // Host is broadcasting a frozen tick — treat as silent
        if (payload.host) this._silentHosts.add(payload.host);
      } else {
        this._lastHostBeat = now;
      }
    } else {
      this._lastHostBeat = now;
    }
    if (payload.host) this.hostId = payload.host;
    // If we thought we were host but someone else is broadcasting, yield
    if (this.isHost && payload.host && payload.host !== this.peerId) {
      this.isHost = false;
      this.hooks.onHostChange?.(false);
    }
    if (this.isHost) return;
    applySnapshot(this.game, payload, this.peerId, this._scratch);
    this.game.running = !this.game.over;
    this.game.multiplayer = true;
    // Owner deltas are patched by Renderer.syncTerrain — do NOT force full rebuild
    this.hooks.onStatus?.("client");
  }

  _sendSnap(forceFull = false) {
    if (!this.isHost || !this.channel) return;
    const now = Date.now();
    const full = forceFull || now - this._fullGridAt > NET.fullGridMs;
    if (full) this._fullGridAt = now;
    const snap = buildSnapshot(this.game, {
      fullGrid: full,
      prevOwner: full ? null : this._prevOwner,
      localPeerId: this.peerId,
    });
    // Attach private bags for each peer's local fields by embedding per-peer patches
    // (best-effort privacy: cloak land still omitted; invis remotes omit coords)
    snap.self = {};
    for (const p of this.game.players) {
      if (!p.netPeerId) continue;
      snap.self[p.netPeerId] = {
        x: p.x | 0,
        y: p.y | 0,
        dir: p.dir.name,
        inv: p.inventory.slice(),
        invisT: p.invisTicks | 0,
        heliF: p.heliFuel | 0,
        heliCd: p.heliCooldown | 0,
        cloak: p.effectivelyInvisible ? rleCloakFor(this.game, p.territoryId) : null,
      };
    }
    this._prevOwner.set(this.game.grid.owner);
    this.channel.send({ type: "broadcast", event: "snap", payload: snap });
  }

  /**
   * Local input → batched send (≤ ~15 Hz). Host applies immediately.
   * @param {{dir?: string, boost?: boolean, slot?: number, heli?: boolean, place?: string, placeAt?: number[], tp?: number[]}} input
   */
  sendInput(input) {
    const next = { ...(this._lastInput || {}), ...input, peerId: this.peerId, at: Date.now() };
    // Quantize place/tp cells
    if (Array.isArray(next.placeAt)) next.placeAt = [next.placeAt[0] | 0, next.placeAt[1] | 0];
    if (Array.isArray(next.tp)) next.tp = [next.tp[0] | 0, next.tp[1] | 0];
    this._lastInput = next;
    if (this.isHost) {
      this._onInput(this._lastInput);
      // Clear one-shot intents so they aren't re-applied on heartbeat
      delete this._lastInput.slot;
      delete this._lastInput.heli;
      delete this._lastInput.place;
      delete this._lastInput.placeAt;
      delete this._lastInput.tp;
      return;
    }
    this._inputDirty = true;
  }

  _flushInput() {
    if (!this._lastInput || !this.channel) return;
    this.channel.send({ type: "broadcast", event: "input", payload: this._lastInput });
    this._inputDirty = false;
    this._inputTimer = 0;
    // Clear one-shots after send
    delete this._lastInput.slot;
    delete this._lastInput.heli;
    delete this._lastInput.place;
    delete this._lastInput.placeAt;
    delete this._lastInput.tp;
  }

  /** Per-frame pump from main loop — snaps/inputs are timer-batched, never per-frame sends. */
  update(dt) {
    if (!this.active) return;
    if (this.isHost) {
      this._snapTimer += dt;
      if (this._snapTimer >= NET.snapshotMs) {
        this._snapTimer = 0;
        this._sendSnap(false);
      }
      if (Date.now() % 2500 < dt) this._broadcastHost();
    } else {
      // Batched input out
      this._inputSendAcc += dt;
      if (this._inputDirty && this._inputSendAcc >= NET.inputMs) {
        this._inputSendAcc = 0;
        this._flushInput();
      }
      // Client: detect host silence → claim host
      if (Date.now() - this._lastHostBeat > NET.hostTimeoutMs) {
        if (this.hostId && this.hostId !== this.peerId) {
          this._silentHosts.add(this.hostId);
        }
        this._electHost({ skipSilent: true });
        if (this.isHost) {
          this.setStatus("host");
          const me =
            this.game.players.find((p) => p.netPeerId === this.peerId) || this.game.human;
          if (me) {
            me.netPeerId = this.peerId;
            me.baseName = this.nick;
            this.game._netClaimLocal(me);
          }
          this.game.multiplayer = true;
          this.game.running = !this.game.over;
          this._reconcileHumansAndBots();
          this._broadcastHost();
          this._sendSnap(true);
          this.hooks.onHostChange?.(true);
          this._lastHostBeat = Date.now();
        } else {
          // Give elected successor a full timeout before judging it silent
          this._lastHostBeat = Date.now();
        }
      }
      this._inputTimer += dt;
      if (this._inputTimer >= NET.inputHeartbeatMs && this._lastInput) {
        this._flushInput();
      }
    }
  }

  async leave() {
    this.active = false;
    this.connected = false;
    if (this.channel) {
      try {
        await this.channel.untrack();
        await this.channel.unsubscribe();
      } catch {
        /* ignore */
      }
      this.channel = null;
    }
    this.peers.clear();
    this.isHost = false;
    this.hostId = null;
    this.setStatus("idle");
  }
}

function rleCloakFor(game, territoryId) {
  // Compact list of cloaked cell indices for the owner only
  const idx = [];
  const c = game.grid.cloak;
  for (let i = 0; i < c.length; i++) if (c[i] === territoryId) idx.push(i);
  return idx.length > 800 ? idx.slice(0, 800) : idx;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function waitUntil(pred, ms) {
  return new Promise((resolve) => {
    const start = Date.now();
    const iv = setInterval(() => {
      if (pred()) {
        clearInterval(iv);
        resolve(true);
      } else if (Date.now() - start > ms) {
        clearInterval(iv);
        resolve(false);
      }
    }, 50);
  });
}
