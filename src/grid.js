/**
 * Flat ownership grid. 0 = empty. Positive ints = player ids.
 * Preallocated helpers avoid per-frame garbage.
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
  }

  countOwner(id) {
    let n = 0;
    const o = this.owner;
    for (let i = 0; i < o.length; i++) if (o[i] === id) n++;
    return n;
  }

  /**
   * Seed a square of territory around a center cell.
   * @param {number} cx
   * @param {number} cy
   * @param {number} radius
   * @param {number} id
   */
  paintBlock(cx, cy, radius, id) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (this.inBounds(x, y)) this.set(x, y, id);
      }
    }
  }

  clearOwner(id) {
    const o = this.owner;
    for (let i = 0; i < o.length; i++) if (o[i] === id) o[i] = 0;
  }

  /** True if every cell in the paint footprint is empty and in bounds. */
  footprintEmpty(cx, cy, radius) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (!this.inBounds(x, y) || this.get(x, y) !== 0) return false;
      }
    }
    return true;
  }

  /**
   * Claim enclosed region after a trail closes.
   * Uses border flood through non-id cells; unreached cells become id.
   * @param {number} id
   * @param {Array<{x:number,y:number}>} trailCells
   * @param {Array<{x:number,y:number}>} [outCells] optional list of newly owned cells
   * @returns {number} newly claimed cell count
   */
  claimLoop(id, trailCells, outCells) {
    const { cols, rows, size, owner, _queue: q } = this;
    const scratch = this._scratch;
    scratch.set(owner);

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
    for (let i = 0; i < size; i++) {
      const enclosed = visit[i] !== stamp;
      const onTrail = scratch[i] === id;
      if (!enclosed && !onTrail) continue;
      if (owner[i] !== id) {
        gained++;
        if (outCells) outCells.push({ x: i % cols, y: (i / cols) | 0 });
      }
      owner[i] = id;
    }
    return gained;
  }

  /**
   * Sample a clear spawn that respects separation from `avoid`.
   * Picks randomly among valid samples — does NOT collapse to map center.
   * @param {number} radius
   * @param {() => number} rand
   * @param {{avoid?: Array<{x:number,y:number}>, minSep?: number, preferCenter?: boolean, attempts?: number}} [opts]
   * @returns {{x:number,y:number}|null}
   */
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

  /**
   * Deterministic lattice scan when random sampling fails.
   * @returns {{x:number,y:number}|null}
   */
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
