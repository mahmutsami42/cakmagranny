import { describe, expect, it } from "vitest";
import { ALL_OPEN, stepMove, type Pos } from "@/shared/collision";
import {
  BONUS_SPOTS, DOORS, HIDE_SPOTS, HUNTER_SPAWNS, ITEM_POOLS, PASSAGES, RESPAWN_EXTRA, SURVIVOR_SPAWNS, levelBase, levelOf,
} from "@/shared/map";
import { CAR_POS, FRONT_EXIT } from "@/shared/constants";
import { makeRng, placeItems } from "@/shared/rules";

interface Node extends Pos {}
const key = (p: Pos) => `${Math.round(p.x / 0.15)},${Math.round(p.z / 0.15)},${Math.round(p.y / 0.8)}`;

function flood(start: Pos, extraEdges: (n: Node) => Node[], ctx = ALL_OPEN, hunter = false) {
  const seen = new Map<string, Node>();
  const q: Node[] = [{ ...start }];
  seen.set(key(start), q[0]);
  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  while (q.length) {
    const n = q.shift()!;
    const next: Node[] = hunter ? [] : extraEdges(n);
    for (const [dx, dz] of dirs) {
      const p = { ...n };
      // yaw 0 looks toward -z, so f=-dz maps world (dx,dz) -> command
      const moved = stepMove(p, { f: -dz, s: dx, yaw: 0, stealth: false, dt: 0.05 }, 3, ctx);
      if (moved > 0.1) next.push(p);
    }
    for (const p of next) {
      const k = key(p);
      if (!seen.has(k)) { seen.set(k, p); q.push(p); }
    }
  }
  return [...seen.values()];
}

const passageEdges = (n: Node): Node[] => {
  const out: Node[] = [];
  for (const ps of PASSAGES) {
    const ends: [typeof ps.a, typeof ps.b][] = ps.twoWay ? [[ps.a, ps.b], [ps.b, ps.a]] : [[ps.a, ps.b]];
    for (const [f, t] of ends) {
      if (levelOf(n.y) === f.level && Math.hypot(n.x - f.x, n.z - f.z) < 1.3) out.push({ x: t.x, z: t.z, y: levelBase(t.level) });
    }
  }
  return out;
};

const near = (nodes: Node[], x: number, z: number, y: number, r = 1.5) =>
  nodes.some((n) => Math.abs(n.y - y) < 1.9 && Math.hypot(n.x - x, n.z - z) < r && Math.abs(levelBase(levelOf(n.y)) - levelBase(levelOf(y))) < 0.5);

describe("house map connectivity", () => {
  const start: Pos = { x: SURVIVOR_SPAWNS[0].x, y: 0, z: SURVIVOR_SPAWNS[0].z };
  const reach = flood(start, passageEdges);
  const reachNoPassages = flood(start, () => []);

  it("every objective spawn point is reachable on foot by survivors", () => {
    for (const [id, pool] of Object.entries(ITEM_POOLS)) {
      for (const s of pool) {
        const lvl = Math.round((s.y - 0.2) / 3.2);
        expect(near(reach, s.x, s.z, levelBase(lvl)), `${id} @ ${s.room} (${s.x},${s.z})`).toBe(true);
      }
    }
  });

  it("every bonus spawn point is reachable", () => {
    for (const s of BONUS_SPOTS) {
      const lvl = Math.round((s.y - 0.2) / 3.2);
      expect(near(reach, s.x, s.z, levelBase(lvl)), `${s.room} (${s.x},${s.z})`).toBe(true);
    }
  });

  it("all spawns, hiding spots and passage ends are reachable", () => {
    for (const s of [...SURVIVOR_SPAWNS, ...RESPAWN_EXTRA, ...HUNTER_SPAWNS]) expect(near(reach, s.x, s.z, 0), `spawn ${s.x},${s.z}`).toBe(true);
    for (const h of HIDE_SPOTS) expect(near(reach, h.entry.x, h.entry.z, levelBase(h.level), 0.8), `hide ${h.id}`).toBe(true);
    for (const p of PASSAGES) {
      for (const e of [p.a, p.b]) expect(near(reach, e.x, e.z, levelBase(e.level), 0.8), `passage ${p.id}`).toBe(true);
    }
    expect(near(reach, FRONT_EXIT.x, FRONT_EXIT.interactZ, 0, 1)).toBe(true);
    expect(near(reach, CAR_POS.x - 1.5, CAR_POS.z + 2.3, 0, 1)).toBe(true);
  });

  it("hunters (who cannot use passages) still reach every floor and all objective rooms", () => {
    const h = flood({ x: HUNTER_SPAWNS[0].x, y: 0, z: HUNTER_SPAWNS[0].z }, () => [], ALL_OPEN, true);
    for (const lvl of [-1, 0, 1, 2]) expect(h.some((n) => levelOf(n.y) === lvl), `level ${lvl}`).toBe(true);
    for (const pool of Object.values(ITEM_POOLS)) for (const s of pool) {
      const lvl = Math.round((s.y - 0.2) / 3.2);
      expect(near(h, s.x, s.z, levelBase(lvl)), `hunter reach ${s.room}`).toBe(true);
    }
  });

  it("the basement and attic are reachable without any survivor-only passage (stairs)", () => {
    expect(reachNoPassages.some((n) => levelOf(n.y) === -1)).toBe(true);
    expect(reachNoPassages.some((n) => levelOf(n.y) === 2)).toBe(true);
    expect(reachNoPassages.some((n) => levelOf(n.y) === 1)).toBe(true);
  });

  it("randomised item placement always yields all four objective items, distinct rooms, 2+ floors", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const items = placeItems(makeRng(seed));
      const obj = items.filter((i) => ["frontKey", "boltCutters", "carKey", "fuelCan"].includes(i.kind));
      expect(obj.map((o) => o.kind).sort()).toEqual(["boltCutters", "carKey", "frontKey", "fuelCan"]);
      expect(new Set(obj.map((o) => o.room)).size).toBe(4);
      expect(new Set(obj.map((o) => Math.round(o.y / 3.2 + 0.2))).size).toBeGreaterThanOrEqual(2);
      expect(items.filter((i) => i.kind === "freeze" || i.kind === "flash").length).toBe(4);
    }
  });

  it("closed doors block movement and open doors allow it", () => {
    const d = DOORS.find((x) => x.kind === "door" && x.level === 0 && x.axis === "z")!;
    const mid = (d.a + d.b) / 2;
    const run = (open: boolean) => {
      const p: Pos = { x: d.fixed - 1, y: 0, z: mid };
      const ctx = { doorOpen: () => open };
      for (let i = 0; i < 60; i++) stepMove(p, { f: 0, s: 1, yaw: 0, stealth: false, dt: 0.05 }, 4.2, ctx);
      return p.x;
    };
    expect(run(false)).toBeLessThan(d.fixed);
    expect(run(true)).toBeGreaterThan(d.fixed + 0.5);
  });
});
