import { CONFIG, DIRS } from "../config.js";

/**
 * Run-length encode a Uint8Array of territory ids into [id, count, id, count, ...]
 * @param {Uint8Array} arr
 * @returns {number[]}
 */
export function rleEncode(arr) {
  const out = [];
  if (!arr.length) return out;
  let cur = arr[0];
  let n = 1;
  for (let i = 1; i < arr.length; i++) {
    const v = arr[i];
    if (v === cur && n < 65535) {
      n++;
    } else {
      out.push(cur, n);
      cur = v;
      n = 1;
    }
  }
  out.push(cur, n);
  return out;
}

/**
 * @param {number[]} rle
 * @param {Uint8Array} dest
 */
export function rleDecode(rle, dest) {
  let i = 0;
  for (let p = 0; p + 1 < rle.length; p += 2) {
    const id = rle[p] & 255;
    const n = rle[p + 1] | 0;
    for (let k = 0; k < n && i < dest.length; k++) dest[i++] = id;
  }
  while (i < dest.length) dest[i++] = 0;
}

/**
 * Sparse delta: flat [idx, id, idx, id, ...]
 * @param {Uint8Array} prev
 * @param {Uint8Array} next
 * @param {number} [max]
 * @returns {number[]|null} null if too many changes (caller should send full)
 */
export function gridDelta(prev, next, max = 900) {
  const out = [];
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) {
      out.push(i, next[i]);
      if (out.length / 2 > max) return null;
    }
  }
  return out;
}

/**
 * @param {number[]} delta
 * @param {Uint8Array} dest
 */
export function applyGridDelta(delta, dest) {
  for (let p = 0; p + 1 < delta.length; p += 2) {
    const i = delta[p] | 0;
    if (i >= 0 && i < dest.length) dest[i] = delta[p + 1] & 255;
  }
}

/** Pack trail cells as [x,y,x,y,...] capped */
export function packTrail(cells, max = 120) {
  const n = Math.min(cells.length, max);
  const start = cells.length - n;
  const out = new Array(n * 2);
  for (let i = 0; i < n; i++) {
    const c = cells[start + i];
    out[i * 2] = c.x;
    out[i * 2 + 1] = c.y;
  }
  return out;
}

export function unpackTrail(flat) {
  const out = [];
  if (!flat) return out;
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
}

export function dirName(dir) {
  return dir?.name || "RIGHT";
}

export function dirFromName(name) {
  return DIRS[name] || DIRS.RIGHT;
}

/**
 * Build a public wire snapshot. Invisible remotes omit position/trail.
 * Cloak grid is never sent — only public owner bytes.
 * @param {import('../game.js').Game} game
 * @param {{fullGrid?: boolean, prevOwner?: Uint8Array|null, localPeerId?: string|null}} opts
 */
export function buildSnapshot(game, opts = {}) {
  const fullGrid = !!opts.fullGrid || !opts.prevOwner;
  let ownerWire;
  if (fullGrid) {
    ownerWire = { full: rleEncode(game.grid.owner) };
  } else {
    const d = gridDelta(opts.prevOwner, game.grid.owner);
    ownerWire = d ? { delta: d } : { full: rleEncode(game.grid.owner) };
  }

  const players = [];
  for (const p of game.players) {
    const invis = p.effectivelyInvisible;
    const isLocal = p.netPeerId && p.netPeerId === opts.localPeerId;
    /** @type {Record<string, unknown>} */
    const ctrl = p.isBot ? "bot" : p.netPeerId ? "remote" : p.controller === "human" ? "human" : "remote";
    const row = {
      eid: p.entityId,
      sid: p.id,
      peer: p.netPeerId || null,
      name: p.baseName || p.name,
      ctrl,
      team: p.team,
      alive: p.alive,
      owned: p.cellsOwned,
      kills: p.kills,
      boost: Math.round(p.boostMeter * 100),
      fill: p.skin.fill,
      trailC: p.skin.trail,
      head: p.skin.head,
      flying: !!p.flying,
      shield: p.shieldTicks > 0,
      grace: p.graceTicks,
      invis: invis,
    };
    // Never leak invisible remote positions / trails over the wire
    if (!invis || isLocal || p.isBot) {
      row.x = p.x;
      row.y = p.y;
      row.dir = dirName(p.dir);
      row.out = p.outside;
      row.tr = packTrail(p.trail);
      row.tc = packTrail(p.trailCore, 80);
    }
    players.push(row);
  }

  const structures = game.structures.map((s) => ({
    id: s.id,
    k: s.kind,
    x: s.x,
    y: s.y,
    o: s.ownerId,
    team: s.team || null,
    w: s.windup || 0,
    ax: s.aimX,
    ay: s.aimY,
    z: s.zaps || 0,
    // Mines: only send to owner via side bag; mark existence without coords for others? omit coords for non-owner in public
    mine: s.kind === "mine",
  }));

  // Strip mine coordinates from public list — host attaches ownedMines privately keyed
  const publicStructures = structures
    .filter((s) => s.k !== "mine")
    .map(({ mine, ...rest }) => rest);

  /** @type {Record<string, Array<{id:number,x:number,y:number,o:number|null,team:string|null}>>} */
  const minesByPeer = {};
  for (const s of game.structures) {
    if (s.kind !== "mine" || s.spent) continue;
    const owner = game.players.find((p) => p.territoryId === s.ownerId && p.netPeerId);
    const key = owner?.netPeerId || "_host";
    if (!minesByPeer[key]) minesByPeer[key] = [];
    minesByPeer[key].push({ id: s.id, x: s.x, y: s.y, o: s.ownerId, team: s.team || null });
  }

  return {
    t: game.tick,
    seed: game.seed,
    mode: game.mode,
    freeze: game.freezeTicks,
    over: game.over,
    overR: game.overReason,
    overK: game.overKind,
    host: opts.localPeerId || null,
    owner: ownerWire,
    players,
    structs: publicStructures,
    mines: minesByPeer,
    pickups: game.pickups.map((p) => ({ id: p.id, x: p.x, y: p.y, type: p.type })),
  };
}

/**
 * Apply a public snapshot onto a client game instance.
 * @param {import('../game.js').Game} game
 * @param {any} snap
 * @param {string} localPeerId
 * @param {{prevOwner?: Uint8Array}} scratch
 */
export function applySnapshot(game, snap, localPeerId, scratch = {}) {
  if (!snap || typeof snap.t !== "number") return;
  if (snap.t < game.tick - 2 && !game._netForceApply) return;

  game.tick = snap.t;
  game.seed = snap.seed ?? game.seed;
  game.mode = snap.mode === "team" ? "team" : "individual";
  game.freezeTicks = snap.freeze | 0;
  game.over = !!snap.over;
  game.overReason = snap.overR || "";
  game.overKind = snap.overK || "";
  if (game.over) game.running = false;

  if (snap.owner?.full) {
    rleDecode(snap.owner.full, game.grid.owner);
  } else if (snap.owner?.delta) {
    applyGridDelta(snap.owner.delta, game.grid.owner);
  }
  // Cloak never synced publicly — clear remote cloak view
  game.grid.cloak.fill(0);

  if (scratch.prevOwner) scratch.prevOwner.set(game.grid.owner);

  const byPeer = new Map();
  const byEid = new Map();
  for (const p of game.players) {
    if (p.netPeerId) byPeer.set(p.netPeerId, p);
    byEid.set(p.entityId, p);
  }

  const seen = new Set();
  for (const row of snap.players || []) {
    const isLocal = !!(row.peer && row.peer === localPeerId);
    let p = null;
    if (row.peer && byPeer.has(row.peer)) {
      p = byPeer.get(row.peer);
    } else if (isLocal && game.human) {
      p = game.human;
    } else if (row.eid != null && byEid.has(row.eid)) {
      const cand = byEid.get(row.eid);
      // Refuse cross-binding: local row must not attach to a bot, and local human
      // must not absorb someone else's row.
      const conflict =
        (isLocal && cand.isBot) ||
        (!isLocal && cand === game.human) ||
        (cand.netPeerId && row.peer && cand.netPeerId !== row.peer) ||
        (cand.netPeerId && !row.peer && cand.netPeerId === localPeerId);
      if (!conflict) p = cand;
    }
    if (!p) {
      p = game._netSpawnFromWire(row, localPeerId);
      if (p?.netPeerId) byPeer.set(p.netPeerId, p);
      if (p) byEid.set(p.entityId, p);
    }
    if (!p) continue;
    seen.add(p);
    game._netApplyPlayerRow(p, row, localPeerId);
    if (p.netPeerId) byPeer.set(p.netPeerId, p);
  }

  // Drop players missing from snapshot
  for (const p of [...game.players]) {
    if (seen.has(p)) continue;
    if (p.netPeerId === localPeerId) continue; // never drop local seat mid-apply
    game._netRemovePlayer(p);
  }

  const local = game.players.find((p) => p.netPeerId === localPeerId);
  if (local) game._netClaimLocal(local);

  game.pickups = (snap.pickups || []).map((p) => ({ ...p }));

  const structs = [];
  for (const s of snap.structs || []) {
    structs.push({
      id: s.id,
      kind: s.k,
      x: s.x,
      y: s.y,
      ownerId: s.o,
      team: s.team,
      windup: s.w || 0,
      aimX: s.ax ?? s.x,
      aimY: s.ay ?? s.y,
      zaps: s.z || 0,
      captureProgress: 0,
    });
  }
  const myMines = (snap.mines && snap.mines[localPeerId]) || [];
  for (const m of myMines) {
    structs.push({
      id: m.id,
      kind: "mine",
      x: m.x,
      y: m.y,
      ownerId: m.o,
      team: m.team,
      spent: false,
    });
  }
  game.structures = structs;

  // Private self bag (position while cloaked + own cloak cells)
  const selfBag = snap.self && snap.self[localPeerId];
  if (selfBag && game.human) {
    const p = game.human;
    if (selfBag.x != null) {
      const nx = selfBag.x | 0;
      const ny = selfBag.y | 0;
      const manhattan = Math.abs(nx - p.x) + Math.abs(ny - p.y);
      if (!p._visReady || manhattan > 4) {
        p.x = nx;
        p.y = ny;
        p.snapVisual(nx, ny);
        p._visReady = true;
      } else if (manhattan > 0) {
        p.setNetVisualTarget(nx, ny, p.dir);
      } else {
        p.x = nx;
        p.y = ny;
      }
    }
    if (selfBag.dir) {
      const d = dirFromName(selfBag.dir);
      p.dir = d;
      p.nextDir = d;
    }
    if (Array.isArray(selfBag.inv)) p.inventory = selfBag.inv.slice();
    if (selfBag.invisT != null) p.invisTicks = selfBag.invisT | 0;
    if (selfBag.heliF != null) p.heliFuel = selfBag.heliF | 0;
    if (selfBag.heliCd != null) p.heliCooldown = selfBag.heliCd | 0;
    if (Array.isArray(selfBag.cloak)) {
      game.grid.cloak.fill(0);
      for (const i of selfBag.cloak) {
        if (i >= 0 && i < game.grid.cloak.length) game.grid.cloak[i] = p.territoryId;
      }
    }
  }

  for (const p of game.players) {
    p.cellsOwned = game.grid.countOwner(p.territoryId);
  }
}
