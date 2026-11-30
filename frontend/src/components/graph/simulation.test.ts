import { describe, expect, it } from "vitest";
import { Simulation, seededRandom, type SimLinkInput, type SimNodeInput } from "./simulation";

function distance(sim: Simulation, a: number, b: number) {
  return Math.hypot(sim.x[a] - sim.x[b], sim.y[a] - sim.y[b]);
}

function allFinite(sim: Simulation) {
  for (let i = 0; i < sim.size; i++) {
    if (!Number.isFinite(sim.x[i]) || !Number.isFinite(sim.y[i])) return false;
  }
  return true;
}

function randomGraph(count: number, linkCount: number, seed = 7) {
  const random = seededRandom(seed);
  const nodes: SimNodeInput[] = Array.from({ length: count }, () => ({ radius: 4 + random() * 4 }));
  const links: SimLinkInput[] = [];
  for (let k = 0; k < linkCount; k++) {
    links.push({ source: Math.floor(random() * count), target: Math.floor(random() * count) });
  }
  return { nodes, links };
}

describe("Simulation", () => {
  it("settles and stops on its own", () => {
    const { nodes, links } = randomGraph(60, 80);
    const sim = new Simulation(nodes, links);
    const ticks = sim.settle(2000);
    expect(ticks).toBeGreaterThan(50);
    expect(ticks).toBeLessThan(2000);
    expect(sim.running).toBe(false);
    expect(sim.tick()).toBe(false);
    expect(allFinite(sim)).toBe(true);
  });

  it("is deterministic for the same input and seed", () => {
    const { nodes, links } = randomGraph(40, 50);
    const a = new Simulation(nodes, links, {}, 3);
    const b = new Simulation(nodes, links, {}, 3);
    a.settle();
    b.settle();
    expect(Array.from(a.x)).toEqual(Array.from(b.x));
    expect(Array.from(a.y)).toEqual(Array.from(b.y));
  });

  it("loses energy as it cools", () => {
    const { nodes, links } = randomGraph(80, 120);
    const sim = new Simulation(nodes, links);
    for (let i = 0; i < 20; i++) sim.tick();
    const early = sim.kineticEnergy();
    for (let i = 0; i < 200; i++) sim.tick();
    expect(sim.kineticEnergy()).toBeLessThan(early);
  });

  it("pulls linked nodes together and pushes unlinked ones apart", () => {
    // Two triangles with no link between them.
    const nodes: SimNodeInput[] = Array.from({ length: 6 }, () => ({ radius: 5 }));
    const links: SimLinkInput[] = [
      { source: 0, target: 1 },
      { source: 1, target: 2 },
      { source: 2, target: 0 },
      { source: 3, target: 4 },
      { source: 4, target: 5 },
      { source: 5, target: 3 },
    ];
    const sim = new Simulation(nodes, links);
    sim.settle();
    const within = (distance(sim, 0, 1) + distance(sim, 3, 4)) / 2;
    const across = distance(sim, 0, 3);
    expect(within).toBeLessThan(across);
    // A link settles near its rest length (distance + both radii).
    expect(distance(sim, 0, 1)).toBeGreaterThan(30);
    expect(distance(sim, 0, 1)).toBeLessThan(110);
  });

  it("keeps discs from overlapping", () => {
    const nodes: SimNodeInput[] = Array.from({ length: 30 }, () => ({ radius: 8, x: 0, y: 0 }));
    const sim = new Simulation(nodes, [], { charge: -5 });
    sim.settle();
    let closest = Infinity;
    for (let i = 0; i < sim.size; i++) {
      for (let j = i + 1; j < sim.size; j++) closest = Math.min(closest, distance(sim, i, j));
    }
    expect(allFinite(sim)).toBe(true);
    // 16 for the two radii; allow a little give at the end of cooling.
    expect(closest).toBeGreaterThan(13);
  });

  it("keeps a pinned node where it was put", () => {
    const { nodes, links } = randomGraph(20, 30);
    const sim = new Simulation(nodes, links);
    sim.fix(4, 120, -80);
    for (let i = 0; i < 100; i++) sim.tick();
    expect(sim.x[4]).toBe(120);
    expect(sim.y[4]).toBe(-80);
    sim.release(4);
    sim.reheat(0.5);
    sim.tick();
    expect(Number.isNaN(sim.fx[4])).toBe(true);
  });

  it("keeps given starting positions and starts new nodes beside their anchor", () => {
    const sim = new Simulation(
      [
        { radius: 5, x: 500, y: 500 },
        { radius: 5, anchor: 0 },
      ],
      [],
    );
    expect(sim.x[0]).toBe(500);
    expect(distance(sim, 0, 1)).toBeLessThan(80);
  });

  it("stays running while held warm and cools after", () => {
    const { nodes, links } = randomGraph(10, 12);
    const sim = new Simulation(nodes, links);
    sim.settle();
    sim.alphaTarget = 0.3;
    for (let i = 0; i < 400; i++) sim.tick();
    expect(sim.running).toBe(true);
    sim.alphaTarget = 0;
    sim.settle(2000);
    expect(sim.running).toBe(false);
  });

  it("handles empty, single and coincident inputs", () => {
    const empty = new Simulation([], []);
    expect(empty.tick()).toBe(true);
    expect(empty.settle()).toBeGreaterThan(0);
    const single = new Simulation([{ radius: 4 }], [{ source: 0, target: 0 }]);
    single.settle();
    expect(allFinite(single)).toBe(true);
    const stacked = new Simulation(
      Array.from({ length: 5 }, () => ({ radius: 4, x: 10, y: 10 })),
      [{ source: 0, target: 1 }],
    );
    stacked.settle();
    expect(allFinite(stacked)).toBe(true);
  });

  it("approximates repulsion for large graphs and agrees with the exact pass", () => {
    const { nodes, links } = randomGraph(300, 400, 11);
    const exact = new Simulation(nodes, links, { approximateFrom: 10_000 });
    const approx = new Simulation(nodes, links, { approximateFrom: 1 });
    exact.settle();
    approx.settle();
    expect(allFinite(approx)).toBe(true);
    const spread = (sim: Simulation) => {
      const b = sim.bounds();
      return Math.max(b.x1 - b.x0, b.y1 - b.y0);
    };
    // Barnes–Hut changes details, not the overall size of the picture.
    expect(spread(approx) / spread(exact)).toBeGreaterThan(0.75);
    expect(spread(approx) / spread(exact)).toBeLessThan(1.33);
  });

  it("lays out 2000 nodes in reasonable time", () => {
    const { nodes, links } = randomGraph(2000, 3000, 5);
    const sim = new Simulation(nodes, links);
    const start = performance.now();
    for (let i = 0; i < 20; i++) sim.tick();
    const perTick = (performance.now() - start) / 20;
    expect(allFinite(sim)).toBe(true);
    // A loose bound so slow CI machines pass; it is ~10ms on a laptop.
    expect(perTick).toBeLessThan(120);
  });

  it("takes the shape of a tall viewport", () => {
    const { nodes, links } = randomGraph(80, 60, 3);
    const wide = new Simulation(nodes, links, {}, 5);
    wide.aspect = 2;
    wide.settle(1500);
    const tall = new Simulation(nodes, links, {}, 5);
    tall.aspect = 0.5;
    tall.settle(1500);
    const ratio = (b: { x0: number; y0: number; x1: number; y1: number }) => (b.x1 - b.x0) / (b.y1 - b.y0);
    expect(ratio(wide.bounds())).toBeGreaterThan(ratio(tall.bounds()) * 1.3);
  });

  it("pulls unlinked nodes in harder when asked", () => {
    const nodes: SimNodeInput[] = [{ radius: 5 }, { radius: 5 }, { radius: 5, gravity: 1 }, { radius: 5, gravity: 4 }];
    const near = (pull: number) => {
      const sim = new Simulation(
        nodes.map((n, i) => (i >= 2 ? { ...n, gravity: pull } : n)),
        [{ source: 0, target: 1 }],
        {},
        2,
      );
      sim.settle(1500);
      return Math.hypot(sim.x[3], sim.y[3]);
    };
    expect(near(4)).toBeLessThan(near(1));
  });
});

describe("letting go of a dragged node", () => {
  /** Drags node 0 far out, lets go, and returns the largest on-screen step of any node per tick. */
  function release(calm: boolean) {
    const { nodes, links } = randomGraph(40, 60, 3);
    const sim = new Simulation(nodes, links);
    sim.settle(2000);
    sim.takeShift();
    sim.alphaTarget = 0.16;
    for (let t = 0; t < 40; t++) {
      sim.fix(0, 400, 300);
      sim.tick();
    }
    sim.release(0);
    sim.alphaTarget = 0;
    if (calm) {
      sim.alpha = Math.min(sim.alpha, 0.18);
      sim.calmDown();
    }
    // A camera that follows recentring, as GraphCanvas does.
    const camera = { x: 0, y: 0 };
    let worst = 0;
    for (let t = 0; t < 120; t++) {
      const before = Array.from({ length: sim.size }, (_, i) => [sim.x[i] - camera.x, sim.y[i] - camera.y]);
      sim.tick();
      const shift = sim.takeShift();
      camera.x -= shift.x;
      camera.y -= shift.y;
      for (let i = 0; i < sim.size; i++) {
        worst = Math.max(worst, Math.hypot(sim.x[i] - camera.x - before[i][0], sim.y[i] - camera.y - before[i][1]));
      }
    }
    expect(allFinite(sim)).toBe(true);
    return worst;
  }

  it("glides back instead of snapping", () => {
    // Without the calm period the node jumps ~13 units in its first step back.
    const calm = release(true);
    expect(calm).toBeLessThan(3.5);
    expect(calm * 3).toBeLessThan(release(false));
  });

  it("reports the recentring shift so a view can follow it", () => {
    const { nodes, links } = randomGraph(10, 12, 5);
    const sim = new Simulation(nodes, links);
    sim.settle(500);
    sim.takeShift();
    for (let i = 0; i < sim.size; i++) sim.x[i] += 50;
    sim.alpha = 0.1;
    sim.tick();
    expect(sim.takeShift().x).toBeGreaterThan(40);
    expect(sim.takeShift()).toEqual({ x: 0, y: 0 });
  });
});
