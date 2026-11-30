// A small force-directed layout for the graph view, written for this app so it
// needs no dependency. Velocity Verlet-style integration with the same forces
// d3-force uses: link springs, many-body repulsion (exact below a few hundred
// nodes, Barnes–Hut above), a weak pull to the middle, recentring, and
// collision. It cools from alpha 1 and stops itself once settled; the caller
// drives `tick()` from requestAnimationFrame.

export interface SimNodeInput {
  radius: number;
  x?: number;
  y?: number;
  /** Index of a node whose position this one should start next to. */
  anchor?: number;
  /** Pull towards the centre, as a multiple of the gravity option. 1 by default. */
  gravity?: number;
}

export interface SimLinkInput {
  source: number;
  target: number;
  /** Rest length on top of the two radii. */
  distance?: number;
  /** Spring strength multiplier, 1 by default. */
  strength?: number;
}

export interface SimulationOptions {
  /** Base rest length of a link, before radii. */
  linkDistance: number;
  /** Repulsion per node; scaled up a little for bigger nodes. */
  charge: number;
  /** Pull towards the origin, per tick at alpha 1. */
  gravity: number;
  /** Extra gap kept between two nodes' rims. */
  collidePadding: number;
  /** Velocity lost per tick (0..1). */
  velocityDecay: number;
  /** Alpha below which the simulation is settled. */
  alphaMin: number;
  /** Ticks to cool from alpha 1 to alphaMin. */
  coolingTicks: number;
  /** Barnes–Hut opening angle. */
  theta: number;
  /** Node count from which repulsion is approximated. */
  approximateFrom: number;
}

export const defaultSimulationOptions: SimulationOptions = {
  linkDistance: 46,
  charge: -150,
  gravity: 0.05,
  collidePadding: 4,
  velocityDecay: 0.42,
  alphaMin: 0.002,
  coolingTicks: 260,
  theta: 0.9,
  approximateFrom: 700,
};

/** Deterministic pseudo-random numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const goldenAngle = Math.PI * (3 - Math.sqrt(5));

interface Quad {
  x0: number;
  y0: number;
  size: number;
  /** Summed charge of the bodies inside (negative pushes apart). */
  charge: number;
  cx: number;
  cy: number;
  body: number;
  /** Bodies that landed on the same point once the cell got too small. */
  extra: number[] | null;
  kids: (Quad | null)[] | null;
}

export class Simulation {
  readonly size: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly radius: Float64Array;
  /** Pinned position per node, NaN when free. */
  readonly fx: Float64Array;
  readonly fy: Float64Array;
  alpha = 1;
  alphaTarget = 0;
  /**
   * Width over height of the space the layout is shown in. Gravity pulls
   * harder across the short side, so the layout takes the viewport's shape.
   */
  aspect = 1;
  ticks = 0;
  /** How far recentring moved every node since the last takeShift(), so a view can follow. */
  private shiftX = 0;
  private shiftY = 0;
  /** Ticks left of the gentle settle after a dragged node is let go. */
  private calm = 0;
  private calmLength = 1;
  private readonly options: SimulationOptions;
  private readonly alphaDecay: number;
  private readonly charge: Float64Array;
  private readonly pull: Float64Array;
  private readonly linkSource: Int32Array;
  private readonly linkTarget: Int32Array;
  private readonly linkLength: Float64Array;
  private readonly linkStrength: Float64Array;
  private readonly linkBias: Float64Array;
  private readonly maxRadius: number;

  constructor(nodes: SimNodeInput[], links: SimLinkInput[], options: Partial<SimulationOptions> = {}, seed = 1) {
    this.options = { ...defaultSimulationOptions, ...options };
    const n = nodes.length;
    this.size = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.radius = new Float64Array(n);
    this.fx = new Float64Array(n).fill(Number.NaN);
    this.fy = new Float64Array(n).fill(Number.NaN);
    this.charge = new Float64Array(n);
    this.pull = new Float64Array(n);
    this.alphaDecay = 1 - Math.pow(this.options.alphaMin, 1 / Math.max(1, this.options.coolingTicks));

    let maxRadius = 1;
    for (let i = 0; i < n; i++) {
      const r = Math.max(1, nodes[i].radius);
      this.radius[i] = r;
      this.charge[i] = this.options.charge * (1 + (r - 4) * 0.12);
      this.pull[i] = Math.max(0, nodes[i].gravity ?? 1);
      if (r > maxRadius) maxRadius = r;
    }
    this.maxRadius = maxRadius;

    // Starting positions: kept when given, next to an anchor when it has one,
    // otherwise on a sunflower spiral so the first frames are already spread.
    const random = seededRandom(seed);
    const placed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const node = nodes[i];
      if (Number.isFinite(node.x) && Number.isFinite(node.y)) {
        this.x[i] = node.x as number;
        this.y[i] = node.y as number;
        placed[i] = 1;
      }
    }
    const spacing = this.options.linkDistance * 0.55;
    for (let i = 0; i < n; i++) {
      if (placed[i]) continue;
      const anchor = nodes[i].anchor;
      if (anchor !== undefined && anchor >= 0 && anchor < n && placed[anchor]) {
        const angle = random() * Math.PI * 2;
        const distance = this.options.linkDistance * (0.6 + random() * 0.5);
        this.x[i] = this.x[anchor] + Math.cos(angle) * distance;
        this.y[i] = this.y[anchor] + Math.sin(angle) * distance;
      } else {
        const r = spacing * Math.sqrt(0.5 + i);
        const angle = i * goldenAngle;
        this.x[i] = r * Math.cos(angle);
        this.y[i] = r * Math.sin(angle);
      }
      placed[i] = 1;
    }

    const valid = links.filter((link) => link.source !== link.target && link.source >= 0 && link.target >= 0 && link.source < n && link.target < n);
    const m = valid.length;
    this.linkSource = new Int32Array(m);
    this.linkTarget = new Int32Array(m);
    this.linkLength = new Float64Array(m);
    this.linkStrength = new Float64Array(m);
    this.linkBias = new Float64Array(m);
    const count = new Float64Array(n);
    for (const link of valid) {
      count[link.source]++;
      count[link.target]++;
    }
    for (let k = 0; k < m; k++) {
      const { source, target } = valid[k];
      this.linkSource[k] = source;
      this.linkTarget[k] = target;
      this.linkLength[k] = (valid[k].distance ?? this.options.linkDistance) + this.radius[source] + this.radius[target];
      // Like d3: a hub's springs are weaker each, so hubs don't collapse their leaves.
      this.linkStrength[k] = (valid[k].strength ?? 1) / Math.min(count[source], count[target]);
      this.linkBias[k] = count[source] / (count[source] + count[target]);
    }
  }

  /** True while the layout is still moving. */
  get running(): boolean {
    return this.alpha >= this.options.alphaMin || this.alphaTarget > 0;
  }

  /** Warm the layout back up, e.g. after the graph changed or a node is dragged. */
  reheat(alpha = 0.6) {
    this.alpha = Math.max(this.alpha, alpha);
  }

  fix(index: number, x: number, y: number) {
    if (index < 0 || index >= this.size) return;
    this.fx[index] = x;
    this.fy[index] = y;
  }

  release(index: number) {
    if (index < 0 || index >= this.size) return;
    this.fx[index] = Number.NaN;
    this.fy[index] = Number.NaN;
  }

  /**
   * Settle softly for the next `ticks` steps: more damping and a speed limit that ease
   * off over time, so a released node glides back instead of snapping.
   */
  calmDown(ticks = 110) {
    this.calm = this.calmLength = Math.max(1, ticks);
  }

  /** The offset recentring applied since the last call; add it to a camera to keep the picture still. */
  takeShift(): { x: number; y: number } {
    const shift = { x: this.shiftX, y: this.shiftY };
    this.shiftX = 0;
    this.shiftY = 0;
    return shift;
  }

  /** Advances one step. Returns whether the layout is still moving. */
  tick(): boolean {
    if (!this.running) return false;
    const n = this.size;
    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
    const alpha = this.alpha;
    this.ticks++;

    this.applyLinks(alpha);
    if (n > 1) {
      if (n >= this.options.approximateFrom) this.applyChargeApprox(alpha);
      else this.applyChargeExact(alpha);
      this.applyCollision();
    }

    const { x, y, vx, vy, fx, fy, pull } = this;
    const gravity = this.options.gravity * alpha;
    const shape = Math.min(2.5, Math.max(0.4, this.aspect || 1));
    const gx = gravity / shape;
    const gy = gravity * shape;
    let keep = 1 - this.options.velocityDecay;
    let cap = Infinity;
    if (this.calm > 0) {
      const t = this.calm / this.calmLength; // 1 → 0 over the calm period
      keep *= 1 - 0.45 * t;
      cap = 0.8 + 9 * (1 - t) * (1 - t);
      this.calm--;
    }
    for (let i = 0; i < n; i++) {
      vx[i] -= x[i] * gx * pull[i];
      vy[i] -= y[i] * gy * pull[i];
      if (Number.isNaN(fx[i])) {
        vx[i] *= keep;
        vy[i] *= keep;
        if (cap !== Infinity) {
          const speed = Math.hypot(vx[i], vy[i]);
          if (speed > cap) {
            vx[i] *= cap / speed;
            vy[i] *= cap / speed;
          }
        }
        x[i] += vx[i];
        y[i] += vy[i];
      } else {
        x[i] = fx[i];
        y[i] = fy[i];
        vx[i] = 0;
        vy[i] = 0;
      }
    }
    this.recenter();
    return this.running;
  }

  /** Runs ticks until settled or `maxTicks` is reached; returns the ticks run. */
  settle(maxTicks = 600): number {
    let done = 0;
    while (done < maxTicks && this.tick()) done++;
    return done;
  }

  /** Sum of squared speeds; falls towards zero as the layout settles. */
  kineticEnergy(): number {
    let total = 0;
    for (let i = 0; i < this.size; i++) total += this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i];
    return total;
  }

  /** Bounding box of every node's disc. */
  bounds(): { x0: number; y0: number; x1: number; y1: number } {
    if (this.size === 0) return { x0: -1, y0: -1, x1: 1, y1: 1 };
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < this.size; i++) {
      const r = this.radius[i];
      x0 = Math.min(x0, this.x[i] - r);
      y0 = Math.min(y0, this.y[i] - r);
      x1 = Math.max(x1, this.x[i] + r);
      y1 = Math.max(y1, this.y[i] + r);
    }
    return { x0, y0, x1, y1 };
  }

  private applyLinks(alpha: number) {
    const { x, y, vx, vy } = this;
    for (let k = 0; k < this.linkSource.length; k++) {
      const s = this.linkSource[k];
      const t = this.linkTarget[k];
      let dx = x[t] + vx[t] - x[s] - vx[s];
      let dy = y[t] + vy[t] - y[s] - vy[s];
      if (dx === 0 && dy === 0) {
        dx = (k % 2 ? 1 : -1) * 1e-3;
        dy = 1e-3;
      }
      let l = Math.sqrt(dx * dx + dy * dy);
      l = ((l - this.linkLength[k]) / l) * alpha * this.linkStrength[k];
      dx *= l;
      dy *= l;
      const bias = this.linkBias[k];
      vx[t] -= dx * bias;
      vy[t] -= dy * bias;
      vx[s] += dx * (1 - bias);
      vy[s] += dy * (1 - bias);
    }
  }

  private applyChargeExact(alpha: number) {
    const { x, y, vx, vy, charge } = this;
    const n = this.size;
    for (let i = 0; i < n; i++) {
      const xi = x[i];
      const yi = y[i];
      const ci = charge[i] * alpha;
      for (let j = i + 1; j < n; j++) {
        let dx = x[j] - xi;
        let dy = y[j] - yi;
        let l2 = dx * dx + dy * dy;
        if (l2 === 0) {
          dx = (j - i) * 1e-3;
          dy = 1e-3;
          l2 = dx * dx + dy * dy;
        }
        if (l2 < 1) l2 = Math.sqrt(l2);
        const fi = (charge[j] * alpha) / l2;
        const fj = ci / l2;
        vx[i] += dx * fi;
        vy[i] += dy * fi;
        vx[j] -= dx * fj;
        vy[j] -= dy * fj;
      }
    }
  }

  private applyChargeApprox(alpha: number) {
    const root = this.buildQuadtree();
    if (!root) return;
    const theta2 = this.options.theta * this.options.theta;
    const { x, y, vx, vy, charge } = this;
    const stack: Quad[] = [];
    for (let i = 0; i < this.size; i++) {
      const xi = x[i];
      const yi = y[i];
      stack.length = 0;
      stack.push(root);
      while (stack.length > 0) {
        const quad = stack.pop() as Quad;
        if (quad.charge === 0) continue;
        let dx = quad.cx - xi;
        let dy = quad.cy - yi;
        let l2 = dx * dx + dy * dy;
        if (quad.kids) {
          if ((quad.size * quad.size) / theta2 < l2) {
            if (l2 < 1) l2 = Math.sqrt(l2);
            const f = (quad.charge * alpha) / l2;
            vx[i] += dx * f;
            vy[i] += dy * f;
          } else {
            for (const kid of quad.kids) if (kid) stack.push(kid);
          }
          continue;
        }
        const bodies = quad.extra ? [quad.body, ...quad.extra] : [quad.body];
        for (const j of bodies) {
          if (j === i) continue;
          dx = x[j] - xi;
          dy = y[j] - yi;
          l2 = dx * dx + dy * dy;
          if (l2 === 0) {
            dx = (j - i) * 1e-3;
            dy = 1e-3;
            l2 = dx * dx + dy * dy;
          }
          if (l2 < 1) l2 = Math.sqrt(l2);
          const f = (charge[j] * alpha) / l2;
          vx[i] += dx * f;
          vy[i] += dy * f;
        }
      }
    }
  }

  private buildQuadtree(): Quad | null {
    const n = this.size;
    if (n === 0) return null;
    const { x, y, charge } = this;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      if (x[i] < x0) x0 = x[i];
      if (y[i] < y0) y0 = y[i];
      if (x[i] > x1) x1 = x[i];
      if (y[i] > y1) y1 = y[i];
    }
    const size = Math.max(x1 - x0, y1 - y0, 1) * 1.0001;
    const leaf = (qx: number, qy: number, qs: number, body: number): Quad => ({
      x0: qx,
      y0: qy,
      size: qs,
      charge: 0,
      cx: 0,
      cy: 0,
      body,
      extra: null,
      kids: null,
    });
    const root = leaf(x0, y0, size, -1);
    const childFor = (quad: Quad, i: number) => {
      const half = quad.size / 2;
      const right = x[i] >= quad.x0 + half ? 1 : 0;
      const bottom = y[i] >= quad.y0 + half ? 1 : 0;
      const slot = bottom * 2 + right;
      const kids = quad.kids as (Quad | null)[];
      if (!kids[slot]) kids[slot] = leaf(quad.x0 + right * half, quad.y0 + bottom * half, half, -1);
      return kids[slot] as Quad;
    };
    for (let i = 0; i < n; i++) {
      let quad = root;
      for (let depth = 0; ; depth++) {
        if (quad.kids) {
          quad = childFor(quad, i);
          continue;
        }
        if (quad.body < 0) {
          quad.body = i;
          break;
        }
        const other = quad.body;
        if (depth > 40 || (x[other] === x[i] && y[other] === y[i])) {
          (quad.extra ??= []).push(i);
          break;
        }
        quad.kids = [null, null, null, null];
        quad.body = -1;
        childFor(quad, other).body = other;
        quad = childFor(quad, i);
      }
    }
    // Accumulate charge and its centre, children first.
    const accumulate = (quad: Quad) => {
      let total = 0;
      let weight = 0;
      let cx = 0;
      let cy = 0;
      if (quad.kids) {
        for (const kid of quad.kids) {
          if (!kid) continue;
          accumulate(kid);
          const w = Math.abs(kid.charge);
          total += kid.charge;
          weight += w;
          cx += kid.cx * w;
          cy += kid.cy * w;
        }
      } else if (quad.body >= 0) {
        const bodies = quad.extra ? [quad.body, ...quad.extra] : [quad.body];
        for (const j of bodies) {
          const w = Math.abs(charge[j]);
          total += charge[j];
          weight += w;
          cx += x[j] * w;
          cy += y[j] * w;
        }
      }
      quad.charge = total;
      quad.cx = weight > 0 ? cx / weight : quad.x0 + quad.size / 2;
      quad.cy = weight > 0 ? cy / weight : quad.y0 + quad.size / 2;
    };
    accumulate(root);
    return root;
  }

  private applyCollision() {
    const { x, y, vx, vy, radius } = this;
    const n = this.size;
    const pad = this.options.collidePadding;
    const cell = this.maxRadius * 2 + pad;
    const grid = new Map<number, number[]>();
    const key = (cx: number, cy: number) => cx * 73856093 + cy * 19349663;
    const cellX = new Int32Array(n);
    const cellY = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const cx = Math.floor((x[i] + vx[i]) / cell);
      const cy = Math.floor((y[i] + vy[i]) / cell);
      cellX[i] = cx;
      cellY[i] = cy;
      const k = key(cx, cy);
      const bucket = grid.get(k);
      if (bucket) bucket.push(i);
      else grid.set(k, [i]);
    }
    for (let i = 0; i < n; i++) {
      const xi = x[i] + vx[i];
      const yi = y[i] + vy[i];
      const ri = radius[i] + pad / 2;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(key(cellX[i] + ox, cellY[i] + oy));
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const rj = radius[j] + pad / 2;
            const r = ri + rj;
            let dx = xi - x[j] - vx[j];
            let dy = yi - y[j] - vy[j];
            let l2 = dx * dx + dy * dy;
            if (l2 >= r * r) continue;
            if (l2 === 0) {
              dx = (j - i) * 1e-3;
              dy = 1e-3;
              l2 = dx * dx + dy * dy;
            }
            const l = Math.sqrt(l2);
            const push = ((r - l) / l) * 0.7;
            const share = (rj * rj) / (ri * ri + rj * rj);
            vx[i] += dx * push * share;
            vy[i] += dy * push * share;
            vx[j] -= dx * push * (1 - share);
            vy[j] -= dy * push * (1 - share);
          }
        }
      }
    }
  }

  /** Keeps the free nodes' mean at the origin so the picture doesn't drift. */
  private recenter() {
    const n = this.size;
    if (n === 0) return;
    let sx = 0;
    let sy = 0;
    let free = 0;
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(this.fx[i])) return; // a held node anchors the frame
      sx += this.x[i];
      sy += this.y[i];
      free++;
    }
    if (free === 0) return;
    sx /= free;
    sy /= free;
    this.shiftX += sx;
    this.shiftY += sy;
    for (let i = 0; i < n; i++) {
      this.x[i] -= sx;
      this.y[i] -= sy;
    }
  }
}
