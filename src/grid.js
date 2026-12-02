/**
 * Flat ownership grid. 0 = empty. Positive ints = territory ids.
 * `cloak` holds land claimed while invisible (hidden from others).
 */
export class Grid {
  /**
   * @param {number} cols
   * @param {number} rows
   */
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.size = cols * rows;
    this.owner = new Uint8Array(this.size);
    /** Cloaked / invisible claims awaiting reveal */
    this.cloak = new Uint8Array(this.size);
    this._visit = new Uint8Array(this.size);
    this._visitStamp = 1;
    this._queue = new Int32Array(this.size);
    this._scratch = new Uint8Array(this.size);
  }

  idx(x, y) {
    return y * this.cols + x;
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.cols && y < this.rows;
  }

  get(x, y) {
    return this.owner[y * this.cols + x];
  }

  set(x, y, id) {
    this.owner[y * this.cols + x] = id;
  }

  clear() {
    this.owner.fill(0);
    this.cloak.fill(0);
  }

  countOwner(id) {
    let n = 0;
    const o = this.owner;
    const c = this.cloak;
    for (let i = 0; i < o.length; i++) if (o[i] === id || c[i] === id) n++;
    return n;
  }

  /** Public-only count (for opponents / minimap of others). */
  countOwnerPublic(id) {
    let n = 0;
    const o = this.owner;
    for (let i = 0; i < o.length; i++) if (o[i] === id) n++;
    return n;
  }

  /**
   * What a viewer should see at a cell.
   * @param {number} x
   * @param {number} y
   * @param {number|null} viewerTerritoryId self id sees cloak
   */
  visibleOwner(x, y, viewerTerritoryId = null) {
    const i = this.idx(x, y);
    const pub = this.owner[i];
    const clo = this.cloak[i];
    if (clo && viewerTerritoryId != null && clo === viewerTerritoryId) return clo;
    if (clo && clo === viewerTerritoryId) return clo;
    return pub;
  }

  paintBlock(cx, cy, radius, id, cloaked = false) {
    const target = cloaked ? this.cloak : this.owner;
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (!this.inBounds(x, y)) continue;
        const i = this.idx(x, y);
        target[i] = id;
        if (cloaked) {
          /* keep public as-is */
        } else {
          this.cloak[i] = 0;
        }
      }
    }
  }

  /**
   * Soft circular blob claim.
   * @returns {number} gained
   */
  paintBlob(cx, cy, radius, id, cloaked = false, outCells = null) {
    let gained = 0;
    if (outCells) outCells.length = 0;
    const r2 = radius * radius;
    const target = cloaked ? this.cloak : this.owner;
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (!this.inBounds(x, y)) continue;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2 + 0.2) continue;
        const i = this.idx(x, y);
        if (target[i] !== id) {
          gained++;
          if (outCells) outCells.push({ x, y });
        }
        target[i] = id;
        if (!cloaked) this.cloak[i] = 0;
      }
    }
    return gained;
  }

  clearOwner(id) {
    const o = this.owner;
    const c = this.cloak;
    for (let i = 0; i < o.length; i++) {
      if (o[i] === id) o[i] = 0;
      if (c[i] === id) c[i] = 0;
    }
  }

  /** Reveal all cloaked cells for an id into public owner. */
  revealCloak(id) {
    const o = this.owner;
    const c = this.cloak;
    let n = 0;
    for (let i = 0; i < c.length; i++) {
      if (c[i] !== id) continue;
      o[i] = id;
      c[i] = 0;
      n++;
    }
    return n;
  }

  footprintEmpty(cx, cy, radius) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (!this.inBounds(x, y)) return false;
        const i = this.idx(x, y);
        if (this.owner[i] !== 0 || this.cloak[i] !== 0) return false;
      }
    }
    return true;
  }

  /**
   * Expand claimed set by Chebyshev ring.
   * @param {number} id
   * @param {Array<{x:number,y:number}>} cells
   * @param {number} ring
   * @param {boolean} cloaked
   * @param {Array<{x:number,y:number}>} [outCells]
   */
  expandRing(id, cells, ring, cloaked = false, outCells = null) {
    if (ring <= 0 || !cells.length) return 0;
    const target = cloaked ? this.cloak : this.owner;
    const marked = new Set(cells.map((c) => this.idx(c.x, c.y)));
    let gained = 0;
    if (outCells) outCells.length = 0;
    for (const c of cells) {
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          const x = c.x + dx;
          const y = c.y + dy;
          if (!this.inBounds(x, y)) continue;
          const i = this.idx(x, y);
          if (marked.has(i)) continue;
          if (target[i] === id) continue;
          target[i] = id;
          if (!cloaked) this.cloak[i] = 0;
          marked.add(i);
          gained++;
          if (outCells) outCells.push({ x, y });
        }
      }
    }
    return gained;
  }

  /**
   * Claim enclosed region after a trail closes.
   * @param {number} id
   * @param {Array<{x:number,y:number}>} trailCells
   * @param {Array<{x:number,y:number}>} [outCells]
   * @param {boolean} [cloaked]
   */
  claimLoop(id, trailCells, outCells, cloaked = false) {
    const { cols, rows, size, _queue: q } = this;
    const publicOwner = this.owner;
    const scratch = this._scratch;
    // Flood against public + our cloak so we enclose correctly for the claimant
    scratch.set(publicOwner);
    for (let i = 0; i < this.cloak.length; i++) {
      if (this.cloak[i] === id) scratch[i] = id;
    }

    for (let i = 0; i < trailCells.length; i++) {
      const c = trailCells[i];
      scratch[c.y * cols + c.x] = id;
    }

    let stamp = this._visitStamp + 1;
    if (stamp > 250) {
      this._visit.fill(0);
      stamp = 1;
    }
    this._visitStamp = stamp;
    const visit = this._visit;

    let qh = 0;
    let qt = 0;

    const push = (x, y) => {
      const i = y * cols + x;
      if (visit[i] === stamp) return;
      if (scratch[i] === id) return;
      visit[i] = stamp;
      q[qt++] = i;
    };

    for (let x = 0; x < cols; x++) {
      push(x, 0);
      push(x, rows - 1);
    }
    for (let y = 1; y < rows - 1; y++) {
      push(0, y);
      push(cols - 1, y);
    }

    while (qh < qt) {
      const i = q[qh++];
      const x = i % cols;
      const y = (i / cols) | 0;
      if (x > 0) push(x - 1, y);
      if (x < cols - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < rows - 1) push(x, y + 1);
    }

    let gained = 0;
    if (outCells) outCells.length = 0;
    const target = cloaked ? this.cloak : this.owner;
    for (let i = 0; i < size; i++) {
      const enclosed = visit[i] !== stamp;
      const onTrail = scratch[i] === id;
      if (!enclosed && !onTrail) continue;
      if (target[i] !== id) {
        gained++;
        if (outCells) outCells.push({ x: i % cols, y: (i / cols) | 0 });
      }
      target[i] = id;
      if (!cloaked) this.cloak[i] = 0;
    }
    return gained;
  }

  findSpawn(radius, rand = Math.random, opts = {}) {
    const { avoid = [], minSep = 0, preferCenter = false, attempts = 160 } = opts;
    const { cols, rows } = this;
    const margin = radius + 4;
    const span = cols - margin * 2;
    if (span <= 0) return null;

    /** @type {Array<{x:number,y:number,w:number}>} */
    const valid = [];
    const cx = cols / 2;
    const cy = rows / 2;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const x = margin + ((rand() * span) | 0);
      const y = margin + ((rand() * span) | 0);
      if (!this.footprintEmpty(x, y, radius)) continue;
      if (!avoid.every((u) => Math.hypot(u.x - x, u.y - y) >= minSep)) continue;
      const distC = Math.hypot(x - cx, y - cy);
      const w = preferCenter ? 1 / (1 + distC) : 1;
      valid.push({ x, y, w });
    }

    if (!valid.length) return null;
    if (!preferCenter) return valid[(rand() * valid.length) | 0];

    let total = 0;
    for (const v of valid) total += v.w;
    let pick = rand() * total;
    for (const v of valid) {
      pick -= v.w;
      if (pick <= 0) return { x: v.x, y: v.y };
    }
    return { x: valid[0].x, y: valid[0].y };
  }

  findSpawnExhaustive(radius, avoid = [], minSep = 0) {
    const { cols, rows } = this;
    const margin = radius + 2;
    const step = Math.max(1, (radius / 2) | 0);
    for (let y = margin; y < rows - margin; y += step) {
      for (let x = margin; x < cols - margin; x += step) {
        if (!this.footprintEmpty(x, y, radius)) continue;
        if (!avoid.every((u) => Math.hypot(u.x - x, u.y - y) >= minSep)) continue;
        return { x, y };
      }
    }
    return null;
  }
}
