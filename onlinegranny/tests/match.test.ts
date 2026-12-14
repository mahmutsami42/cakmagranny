import { describe, expect, it } from "vitest";
import { CAR_POS, FRONT_EXIT, RULES } from "@/shared/constants";
import { Match, type P } from "@/server/game/match";
import { makeRng } from "@/shared/rules";
import type { Mode } from "@/shared/protocol";

function mk(mode: Mode = "classic", lives = 3) {
  const players =
    mode === "classic"
      ? [["h1", "hunter"], ["s1", "survivor"], ["s2", "survivor"], ["s3", "survivor"]]
      : [["h1", "hunter"], ["h2", "hunter"], ["s1", "survivor"], ["s2", "survivor"]];
  const m = new Match({ mode, lives, rng: makeRng(11), players: players.map(([id, role]) => ({ id, name: id.toUpperCase(), role: role as "hunter" | "survivor", bot: false })) });
  const seqs: Record<string, number> = {};
  const adv = (sec: number) => { for (let i = 0; i < Math.round(sec / 0.05); i++) m.tick(0.05); };
  const walk = (id: string, sec: number, o: { f?: number; stealth?: boolean; yaw?: number } = {}) => {
    for (let i = 0; i < Math.round(sec / 0.05); i++) {
      seqs[id] = (seqs[id] ?? 0) + 1;
      m.applyCmds(id, [{ seq: seqs[id], f: o.f ?? 1, s: 0, yaw: o.yaw ?? 0, pitch: 0, stealth: !!o.stealth, dt: 0.05 }]);
      m.tick(0.05);
    }
  };
  const put = (id: string, x: number, z: number, y = 0, yaw = 0): P => { const p = m.get(id)!; p.x = x; p.z = z; p.y = y; p.yaw = yaw; return p; };
  return { m, adv, walk, put };
}
const hs = RULES.headStartSec + 0.1;

describe("match rules", () => {
  it("both modes initialise with the right role split", () => {
    expect(mk("classic").m.hunters()).toHaveLength(1);
    expect(mk("double").m.survivors()).toHaveLength(2);
  });

  it("hunters cannot move, attack or place traps during the 15s head start", () => {
    const { m, put, walk, adv } = mk();
    const h = put("h1", 8, 14, 0, 0);
    walk("h1", 1);
    expect(h.z).toBe(14);
    m.act("h1", { g: "trap" });
    expect(m.traps.traps).toHaveLength(0);
    adv(hs);
    walk("h1", 1);
    expect(h.z).toBeLessThan(14);
  });

  it("stealth moves at exactly half speed and makes no footstep noise; walking does", () => {
    const a = mk(); a.adv(hs);
    const s = a.put("s1", 0, 15);
    a.walk("s1", 1);
    const normal = 15 - s.z;
    const b = mk(); b.adv(hs);
    const s2 = b.put("s1", 0, 15);
    b.walk("s1", 1, { stealth: true });
    const sneak = 15 - s2.z;
    expect(normal).toBeCloseTo(RULES.survivorSpeed, 0);
    expect(sneak / normal).toBeCloseTo(0.5, 1);
    expect(a.m.markers.length).toBeGreaterThan(0);
    expect(b.m.markers.length).toBe(0);
    const hunterEvents = b.m.get("h1")!.events.filter((e) => e.k === "snd");
    expect(hunterEvents).toHaveLength(0);
  });

  it("noise markers go only to hunters, fade, and never carry player identity", () => {
    const { m, adv, put, walk } = mk();
    adv(hs);
    put("s1", 0, 15);
    walk("s1", 2);
    const hunterSnap = m.snapshotFor("h1")!;
    const survSnap = m.snapshotFor("s2")!;
    expect(hunterSnap.hunter!.markers.length).toBeGreaterThan(0);
    expect(survSnap.hunter).toBeUndefined();
    expect(JSON.stringify(hunterSnap.hunter!.markers)).not.toMatch(/s1|name/);
    adv(4);
    expect(m.snapshotFor("h1")!.hunter!.markers.length).toBe(0);
  });

  it("interactions create markers even while holding shift", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const s = put("s1", -1, 8, 0, Math.PI);
    s.obj = ["boltCutters"];
    m.act("s1", { g: "interact" });
    adv(3.2);
    expect(m.front.chain).toBe(false);
    expect(m.markers.length).toBeGreaterThan(0);
  });

  it("server validates catches: lives, 15s respawn, 2s protection, elimination", () => {
    const { m, adv, put } = mk("classic", 2);
    adv(hs);
    const h = put("h1", 8, 14, 0, 0);
    const s = put("s1", 8, 13, 0);
    s.obj = ["fuelCan"];
    m.act("h1", { g: "attack" });
    adv(0.4);
    expect(s.lives).toBe(1);
    expect(s.state).toBe("downed");
    expect(m.items.some((i) => i.kind === "fuelCan")).toBe(true);
    adv(14.8);
    expect(s.state).toBe("downed");
    adv(0.4);
    expect(s.state).toBe("alive");
    expect(m.snapshotFor("s1")!.you.protectLeft).toBeGreaterThan(1);
    // protected: cannot be caught
    put("s1", 8, 13, 0); h.attackCd = 0;
    m.act("h1", { g: "attack" }); adv(0.4);
    expect(s.state).toBe("alive");
    adv(2.1); h.attackCd = 0;
    m.act("h1", { g: "attack" }); adv(0.4);
    expect(s.state).toBe("eliminated");
    expect(s.lives).toBe(0);
  });

  it("a hunter cannot catch through walls", () => {
    const { m, adv, put } = mk();
    adv(hs);
    put("h1", -1, 10, 0, 0); // outside the front wall
    put("s1", -1, 8.5, 0);   // inside hall, wall in between (front door closed)
    m.act("h1", { g: "attack" });
    adv(0.4);
    expect(m.get("s1")!.state).toBe("alive");
  });

  it("freeze: 2s, only the targeted hunter, then 8s immunity; flash: 5s and no stacking", () => {
    const { m, adv, put, walk } = mk("double");
    adv(hs);
    const h1 = put("h1", 8, 11, 0, 0);
    const h2 = put("h2", 20, 11, 0, 0);
    const s = put("s1", 8, 14, 0, 0);
    s.bonus = "freeze";
    m.act("s1", { g: "bonus" });
    expect(s.bonus).toBeNull();
    expect(h1.frozenUntil).toBeGreaterThan(m.t);
    expect(h2.frozenUntil).toBe(0);
    const z0 = h1.z;
    walk("h1", 1);
    expect(h1.z).toBe(z0);
    adv(1.2);
    walk("h1", 0.5);
    expect(h1.z).toBeLessThan(z0);
    // immunity
    s.bonus = "flash";
    put("h1", 8, 11, 0, 0);
    m.act("h1", { g: "attack" });
    m.act("s1", { g: "bonus" });
    expect(s.bonus).toBe("flash");
    expect(h1.blindUntil).toBe(0);
    adv(RULES.ctrlImmunitySec + 0.5);
    put("h1", 8, 11, 0, 0); put("s1", 8, 14, 0, 0);
    m.act("s1", { g: "bonus" });
    expect(m.snapshotFor("h1")!.you.blindLeft).toBeGreaterThan(4.5);
    adv(5.2);
    expect(m.snapshotFor("h1")!.you.blindLeft).toBe(0);
  });

  it("bonus items need range, line of sight and possession", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const h = put("h1", -1, 6, 0, 0);
    const s = put("s1", -1, 10.5, 0, 0);
    s.bonus = "freeze";
    m.act("s1", { g: "bonus" }); // wall between
    expect(h.frozenUntil).toBe(0);
    expect(s.bonus).toBe("freeze");
    put("h1", 8, 2, 0, 0); put("s1", 8, 20, 0, 0); // too far
    m.act("s1", { g: "bonus" });
    expect(m.get("h1")!.frozenUntil).toBe(0);
    s.bonus = null;
    put("h1", 8, 11, 0, 0); put("s1", 8, 14, 0, 0);
    m.act("s1", { g: "bonus" });
    expect(m.get("h1")!.frozenUntil).toBe(0);
  });

  it("traps: shared cooldown/limit/expiry, slow without stacking", () => {
    const { m, adv, put } = mk("double");
    adv(hs);
    const h1 = put("h1", 8, 14, 0, 0);
    const h2 = put("h2", 8, 5, 0, 0);
    m.act("h1", { g: "trap" });
    expect(m.traps.traps).toHaveLength(1);
    m.act("h2", { g: "trap" }); // other hunter shares the cooldown
    expect(m.traps.traps).toHaveLength(1);
    adv(20.1);
    h1.x = 4; m.act("h1", { g: "trap" });
    adv(20.1);
    h1.x = -4; m.act("h1", { g: "trap" });
    expect(m.traps.traps).toHaveLength(3);
    adv(20.1);
    h2.x = 8; h2.z = 5;
    m.act("h2", { g: "trap" });
    expect(m.traps.traps.length).toBeLessThanOrEqual(3);
    // expiry (first trap placed ~60s ago)
    adv(30);
    expect(m.traps.traps.length).toBeLessThan(3);
    // slow
    const first = m.traps.traps[0];
    const s = put("s1", first.x, first.z + 0.2, 0);
    adv(0.1);
    const t0 = s.slowUntil;
    expect(t0).toBeGreaterThan(m.t);
    expect(m.snapshotFor("s1")!.you.speed).toBeCloseTo(RULES.survivorSpeed * 0.5, 5);
    adv(2);
    const second = m.traps.traps[0];
    if (second) { put("s1", second.x, second.z, 0); adv(0.1); expect(s.slowUntil).toBe(t0); }
    adv(3.2);
    expect(m.snapshotFor("s1")!.you.speed).toBeCloseTo(RULES.survivorSpeed, 5);
  });

  it("traps are rejected on exits and spawn points; survivors can never place traps", () => {
    const { m, adv, put } = mk();
    adv(hs);
    put("h1", FRONT_EXIT.x, 11.6, 0, 0); // trap would land near the front door exit
    m.act("h1", { g: "trap" });
    expect(m.traps.traps).toHaveLength(0);
    put("s1", 8, 14, 0, 0);
    m.act("s1", { g: "trap" });
    expect(m.traps.traps).toHaveLength(0);
  });

  it("a survivor can disarm a trap in 3s", () => {
    const { m, adv, put } = mk();
    adv(hs);
    put("h1", 8, 14, 0, 0);
    m.act("h1", { g: "trap" });
    const tr = m.traps.traps[0];
    const s = put("s1", tr.x + 1.3, tr.z, 0, Math.PI / 2);
    s.slowUntil = 0;
    m.act("s1", { g: "interact" });
    expect(s.action?.kind).toBe("disarm");
    adv(3.1);
    expect(m.traps.traps).toHaveLength(0);
    expect(m.markers.length).toBeGreaterThan(0);
  });

  it("hiding: hidden players are not in snapshots, cannot move, can be searched by hunters", () => {
    const { m, adv, put, walk } = mk();
    adv(hs);
    const s = put("s1", -8.2, 7.5, 0, 0);
    m.act("s1", { g: "interact" });
    expect(s.hide?.phase).toBe("in");
    adv(1);
    expect(s.hide?.phase).toBe("in_hidden");
    walk("s1", 0.5);
    expect(s.z).toBeCloseTo(8.55, 1);
    put("h1", -8.2, 6.2, 0, 0);
    expect(m.snapshotFor("h1")!.players.find((p) => p.id === "s1")).toBeUndefined();
    m.act("h1", { g: "attack" });
    adv(0.4);
    expect(s.state).toBe("alive");
    put("h1", -8.2, 7.2, 0, 0);
    m.act("h1", { g: "interact" });
    adv(1.3);
    expect(s.state).toBe("downed");
  });

  it("survivor-only passages: survivors travel, hunters cannot", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const h = put("h1", 6.8, -7.6, 0, 0);
    m.act("h1", { g: "interact" });
    adv(3);
    expect(h.y).toBe(0);
    expect(h.travel).toBeNull();
    const s = put("s1", 6.8, -7.6, 0, 0);
    m.act("s1", { g: "interact" });
    expect(s.travel).not.toBeNull();
    adv(2.6);
    expect(s.y).toBeCloseTo(-3.2, 5);
    expect(s.travel).toBeNull();
    // chute is one-way and loud
    const c = put("s2", 6.8, -6.3, 3.2, 0);
    m.markers.length = 0;
    m.act("s2", { g: "interact" });
    adv(1.7);
    expect(c.y).toBeCloseTo(-3.2, 5);
    expect(m.markers.length).toBeGreaterThan(0);
    m.act("s2", { g: "interact" }); // nothing at chute exit
    expect(c.travel === null || c.travel.passage !== "chute").toBe(true);
  });

  it("front door route: chain + key; survivors win with 2 escapes (classic)", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const a = put("s1", -1, 8, 0, Math.PI);
    a.obj = ["boltCutters", "frontKey"];
    m.act("s1", { g: "interact" });
    adv(3.1);
    expect(m.front.chain).toBe(false);
    m.act("s1", { g: "interact" });
    adv(2.6);
    expect(m.front.open).toBe(true);
    put("s1", -1, 10.5, 0);
    adv(0.1);
    expect(a.state).toBe("escaped");
    expect(m.result).toBeNull();
    // second escape through the car
    const b = put("s2", CAR_POS.x, -2.2, 0, 0);
    b.obj = ["fuelCan", "carKey"];
    m.act("s2", { g: "interact" });
    adv(3.1);
    expect(m.car.fueled).toBe(true);
    m.act("s2", { g: "interact" });
    adv(2.6);
    expect(m.car.started).toBe(true);
    adv(RULES.carDepartDelay);
    expect(b.state).toBe("escaped");
    expect(b.escapedVia).toBe("car");
    expect(m.result?.winner).toBe("survivors");
  });

  it("double hunt: one escape is enough; timer expiry gives hunters the win", () => {
    const d = mk("double");
    d.adv(hs);
    const a = d.put("s1", -1, 8, 0, Math.PI);
    a.obj = ["boltCutters", "frontKey"];
    d.m.act("s1", { g: "interact" }); d.adv(3.1);
    d.m.act("s1", { g: "interact" }); d.adv(2.6);
    d.put("s1", -1, 10.5, 0); d.adv(0.1);
    expect(d.m.result?.winner).toBe("survivors");
    const t = mk();
    t.adv(RULES.matchSec + 1);
    expect(t.m.result).toEqual(expect.objectContaining({ winner: "hunters", reason: "time" }));
  });

  it("all survivors eliminated -> hunters win", () => {
    const { m, adv, put } = mk("double", 1);
    adv(hs);
    put("h1", 8, 14, 0, 0);
    put("s1", 8, 13, 0);
    m.act("h1", { g: "attack" }); adv(0.4);
    put("s2", 8, 13, 0); m.get("h1")!.attackCd = 0;
    m.act("h1", { g: "attack" }); adv(0.4);
    expect(m.result?.winner).toBe("hunters");
  });

  it("objective items can be dropped and picked up by teammates", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const a = put("s1", 8, 14, 0, 0);
    m.items = m.items.filter((i) => i.kind !== "carKey");
    a.obj = ["carKey"];
    m.act("s1", { g: "drop" });
    expect(a.obj).toHaveLength(0);
    const it = m.items.find((i) => i.kind === "carKey")!;
    const b = put("s2", it.x, it.z + 1, 0, 0);
    m.act("s2", { g: "interact" });
    expect(b.obj).toEqual(["carKey"]);
  });

  it("inventory is limited to two objective items and one bonus", () => {
    const { m, adv, put } = mk();
    adv(hs);
    const s = put("s1", 8, 14, 0, 0);
    s.obj = ["carKey", "fuelCan"];
    m.items.push({ id: 999, kind: "frontKey", x: 8, y: 0.1, z: 13 });
    m.act("s1", { g: "interact" });
    expect(s.obj).toHaveLength(2);
  });
});
