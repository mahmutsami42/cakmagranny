import { describe, expect, it } from "vitest";
import { Registry } from "@/server/game/rooms";
import type { Req, Resp } from "@/shared/protocol";

type Sess = { code: string; pid: string; token: string };
const call = (reg: Registry, s: Sess | null, r: Req) => reg.handle({ ...(r as object), ...(s ?? {}) } as never) as Resp;
function join4(reg: Registry, priv = true) {
  const c = reg.create("Ada", priv);
  const host: Sess = { code: c.you!.code, pid: c.you!.id, token: c.you!.token };
  const others = ["Bora", "Cem", "Deniz"].map((n) => {
    const j = reg.join(host.code, n);
    return { code: host.code, pid: j.you!.id, token: j.you!.token } as Sess;
  });
  return { host, all: [host, ...others] };
}

describe("rooms & lobby", () => {
  it("creates short codes, restricts rooms to four players, ready-up starts a countdown then a match", () => {
    const reg = new Registry();
    const { host, all } = join4(reg);
    expect(host.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(reg.join(host.code, "Fifth").err).toBe("err.full");
    for (const s of all) call(reg, s, { a: "ready", ready: true });
    const room = reg.rooms.get(host.code)!;
    reg.tickAll(0.05);
    expect(room.phase).toBe("countdown");
    room.countdownEnd = Date.now() / 1000 - 1;
    reg.tickAll(0.05);
    expect(room.phase).toBe("playing");
    expect(room.match!.hunters()).toHaveLength(1);
    expect(reg.join(host.code, "Late").err).toBe("err.started");
    // each client gets only its own role-filtered snapshot
    const snaps = all.map((s) => call(reg, s, { a: "sync" }).snap!);
    expect(snaps.filter((s) => s.hunter).length).toBe(1);
  });

  it("host-only settings; double hunt gives 2 hunters; lives are clamped 1..5; host picks hunters", () => {
    const reg = new Registry();
    const { host, all } = join4(reg);
    expect(call(reg, all[1], { a: "settings", mode: "double" }).ok).toBe(false);
    call(reg, host, { a: "settings", mode: "double", lives: 9, hunterPick: "host" });
    const room = reg.rooms.get(host.code)!;
    expect(room.settings.mode).toBe("double");
    expect(room.settings.lives).toBe(5);
    for (const s of all) call(reg, s, { a: "ready", ready: true });
    expect(room.block()).toBe("lobby.block.hostPick");
    call(reg, host, { a: "hostPick", targetId: all[2].pid, value: true });
    call(reg, host, { a: "hostPick", targetId: all[3].pid, value: true });
    expect(room.block()).toBeNull();
    room.startMatch();
    expect(room.match!.hunters().map((h) => h.id).sort()).toEqual([all[2].pid, all[3].pid].sort());
  });

  it("quick match fills public rooms; private rooms are not matched; public rooms lock settings", () => {
    const reg = new Registry();
    const a = reg.quick("A");
    const b = reg.quick("B");
    expect(b.you!.code).toBe(a.you!.code);
    const priv = reg.create("P", true);
    expect(priv.you!.code).not.toBe(a.you!.code);
    const hostA = { code: a.you!.code, pid: a.you!.id, token: a.you!.token };
    expect(call(reg, hostA, { a: "settings", lives: 5 }).ok).toBe(false);
  });

  it("rematch returns the room to the lobby", () => {
    const reg = new Registry();
    const { host, all } = join4(reg);
    for (const s of all) call(reg, s, { a: "ready", ready: true });
    const room = reg.rooms.get(host.code)!;
    room.startMatch();
    room.match!.tick(RULES_MATCH + 1);
    reg.tickAll(0.05);
    expect(room.phase).toBe("ended");
    expect(call(reg, host, { a: "sync" }).lobby!.result).not.toBeNull();
    call(reg, host, { a: "rematch" });
    expect(room.phase).toBe("lobby");
    expect(room.players.every((p) => !p.ready)).toBe(true);
  });
});
const RULES_MATCH = 8 * 60;
