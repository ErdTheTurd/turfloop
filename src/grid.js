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
   * Find a clear spawn center far from dense ownership if possible.
   * @param {number} radius
   * @param {() => number} rand
   */
  findSpawn(radius, rand = Math.random) {
    const { cols, rows } = this;
    const margin = radius + 6;
    let bestX = (cols / 2) | 0;
    let bestY = (rows / 2) | 0;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 60; attempt++) {
      const x = margin + ((rand() * (cols - margin * 2)) | 0);
      const y = margin + ((rand() * (rows - margin * 2)) | 0);
      let score = 0;
      let blocked = false;
      for (let yy = y - radius - 2; yy <= y + radius + 2 && !blocked; yy++) {
        for (let xx = x - radius - 2; xx <= x + radius + 2; xx++) {
          if (!this.inBounds(xx, yy)) {
            blocked = true;
            break;
          }
          const own = this.get(xx, yy);
          if (own === 0) score += 1;
          else score -= 4;
        }
      }
      // Prefer interior of map
      score += Math.min(x, cols - 1 - x, y, rows - 1 - y) * 0.35;
      if (!blocked && score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
      }
    }
    return { x: bestX, y: bestY };
  }
}
