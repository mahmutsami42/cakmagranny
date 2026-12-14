import { describe, expect, it } from "vitest";
import { RULES } from "@/shared/constants";
import { TrapManager, evaluateWin, hunterCount, makeRng, requiredEscapes, selectHunters } from "@/shared/rules";

const ids = ["a", "b", "c", "d"];
const base = { ids, volunteers: [], hostPicks: [], lastHunters: [], counts: {}, rng: makeRng(3) };

describe("hunter selection", () => {
  it("classic picks 1 hunter, double picks 2", () => {
    expect(selectHunters({ ...base, mode: "classic", pick: "random" })).toHaveLength(1);
    const two = selectHunters({ ...base, mode: "double", pick: "random" });
    expect(two).toHaveLength(2);
    expect(new Set(two).size).toBe(2);
  });
  it("random avoids repeating the previous hunter when possible", () => {
    for (let s = 1; s < 80; s++) {
      const h = selectHunters({ ...base, rng: makeRng(s), mode: "classic", pick: "random", lastHunters: ["a"], counts: { a: 1 } });
      expect(h).not.toContain("a");
    }
    for (let s = 1; s < 80; s++) {
      const h = selectHunters({ ...base, rng: makeRng(s), mode: "double", pick: "random", lastHunters: ["a", "b"], counts: { a: 1, b: 1 } });
      expect(h.sort()).toEqual(["c", "d"]);
    }
  });
  it("volunteer: uses volunteers, fills remaining slots randomly", () => {
    expect(selectHunters({ ...base, mode: "classic", pick: "volunteer", volunteers: ["c"] })).toEqual(["c"]);
    const h = selectHunters({ ...base, mode: "double", pick: "volunteer", volunteers: ["b"] });
    expect(h).toContain("b");
    expect(h).toHaveLength(2);
    const none = selectHunters({ ...base, mode: "classic", pick: "volunteer" });
    expect(none).toHaveLength(1);
    const many = selectHunters({ ...base, mode: "classic", pick: "volunteer", volunteers: ["a", "b", "c"] });
    expect(["a", "b", "c"]).toContain(many[0]);
  });
  it("host selection honours the host's picks", () => {
    expect(selectHunters({ ...base, mode: "double", pick: "host", hostPicks: ["b", "d"] }).sort()).toEqual(["b", "d"]);
    expect(selectHunters({ ...base, mode: "classic", pick: "host", hostPicks: ["c"] })).toEqual(["c"]);
  });
});

describe("win conditions", () => {
  const w = (over = {}) => evaluateWin({ mode: "classic", totalSurvivors: 3, escaped: 0, eliminated: 0, timeLeft: 100, ...over });
  it("classic needs 2 escapes, double needs 1", () => {
    expect(requiredEscapes("classic")).toBe(2);
    expect(requiredEscapes("double")).toBe(1);
    expect(hunterCount("double")).toBe(2);
    expect(w({ escaped: 1 })).toBeNull();
    expect(w({ escaped: 2 })?.winner).toBe("survivors");
    expect(evaluateWin({ mode: "double", totalSurvivors: 2, escaped: 1, eliminated: 0, timeLeft: 10 })?.winner).toBe("survivors");
  });
  it("hunters win on timer or when the requirement is impossible", () => {
    expect(w({ timeLeft: 0 })).toEqual({ winner: "hunters", reason: "time" });
    expect(w({ eliminated: 3 })?.winner).toBe("hunters");
    expect(w({ escaped: 1, eliminated: 2 })?.winner).toBe("hunters");
    expect(w({ escaped: 1, eliminated: 1 })).toBeNull();
  });
});

describe("shared trap manager", () => {
  it("enforces a 20s shared cooldown, 3 active traps and 60s expiry", () => {
    const tm = new TrapManager();
    expect(tm.canPlace(16)).toBeNull();
    tm.place(16, 0, 0, 0);
    expect(tm.canPlace(17)).toBe("cooldown");
    expect(tm.canPlace(16 + RULES.trapCooldownSec)).toBeNull();
    tm.place(36, 5, 0, 0);
    tm.place(56, 10, 0, 0);
    expect(tm.canPlace(80)).toBe("limit");
    expect(tm.expire(76 - 0.1)).toHaveLength(0);
    expect(tm.expire(76)).toHaveLength(1); // first trap, placed at 16, lives 60s
    expect(tm.canPlace(80)).toBeNull();
  });
});
