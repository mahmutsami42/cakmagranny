// Pure, deterministic game rules (unit tested). No I/O, no timers.
import { CAR_POS, FRONT_EXIT, GARAGE_DOOR, RULES } from "./constants";
import { circleBlocked, groundY, inAnyRamp, type Ctx } from "./collision";
import { BONUS_SPOTS, HUNTER_SPAWNS, ITEM_POOLS, PASSAGES, RESPAWN_EXTRA, SURVIVOR_SPAWNS, levelBase, levelOf, type SpawnSpot } from "./map";
import type { BonusId, HunterPick, ItemKind, Mode, ObjId, SoundId } from "./protocol";

export type Rng = () => number;
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const requiredEscapes = (mode: Mode) => (mode === "classic" ? 2 : 1);
export const hunterCount = (mode: Mode) => (mode === "classic" ? 1 : 2);
export const survivorCount = (mode: Mode) => 4 - hunterCount(mode);

export function weightedPick<T>(items: T[], weight: (t: T) => number, k: number, rng: Rng): T[] {
  const pool = [...items];
  const out: T[] = [];
  while (out.length < k && pool.length) {
    const ws = pool.map(weight);
    const total = ws.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    let idx = 0;
    for (; idx < pool.length; idx++) { r -= ws[idx]; if (r <= 0) break; }
    out.push(...pool.splice(Math.min(idx, pool.length - 1), 1));
  }
  return out;
}

export interface HunterSelectArgs {
  mode: Mode;
  ids: string[];
  pick: HunterPick;
  volunteers: string[];
  hostPicks: string[];
  lastHunters: string[];
  counts: Record<string, number>;
  rng: Rng;
}

export function selectHunters(a: HunterSelectArgs): string[] {
  const k = hunterCount(a.mode);
  const weight = (id: string) => 1 / (1 + (a.counts[id] ?? 0) * 2);
  const randomFill = (have: string[]): string[] => {
    let pool = a.ids.filter((i) => !have.includes(i));
    const fresh = pool.filter((i) => !a.lastHunters.includes(i));
    if (fresh.length >= k - have.length) pool = fresh; // avoid repeating the previous hunter when possible
    return [...have, ...weightedPick(pool, weight, k - have.length, a.rng)];
  };
  if (a.pick === "host") {
    const picks = a.hostPicks.filter((i) => a.ids.includes(i)).slice(0, k);
    return picks.length === k ? picks : randomFill(picks);
  }
  if (a.pick === "volunteer") {
    const vols = a.volunteers.filter((i) => a.ids.includes(i));
    if (vols.length >= k) return weightedPick(vols, () => 1, k, a.rng);
    return randomFill(vols);
  }
  return randomFill([]);
}

export interface WinInput { mode: Mode; totalSurvivors: number; escaped: number; eliminated: number; timeLeft: number }
export function evaluateWin(w: WinInput): { winner: "survivors" | "hunters"; reason: "escapes" | "time" | "eliminated" } | null {
  const req = requiredEscapes(w.mode);
  if (w.escaped >= req) return { winner: "survivors", reason: "escapes" };
  const inPlay = w.totalSurvivors - w.escaped - w.eliminated;
  if (w.escaped + inPlay < req) return { winner: "hunters", reason: "eliminated" };
  if (w.timeLeft <= 0) return { winner: "hunters", reason: "time" };
  return null;
}

// ---------------- sound definitions ----------------
export interface SoundDef { radius: number; marker?: { r: number; ttl: number }; cap?: string; vol: number }
export const SOUND_DEFS: Record<SoundId, SoundDef> = {
  step_wood: { radius: 14, marker: { r: 3, ttl: 2 }, cap: "cap.step", vol: 0.5 },
  step_creak: { radius: 22, marker: { r: 4, ttl: 2.5 }, cap: "cap.step", vol: 0.8 },
  step_glass: { radius: 26, marker: { r: 5, ttl: 3 }, cap: "cap.glass", vol: 0.95 },
  step_gravel: { radius: 20, marker: { r: 4, ttl: 2.5 }, cap: "cap.step", vol: 0.75 },
  step_grass: { radius: 9, marker: { r: 3, ttl: 2 }, vol: 0.35 },
  step_wet: { radius: 14, marker: { r: 3, ttl: 2 }, cap: "cap.step", vol: 0.55 },
  step_tile: { radius: 15, marker: { r: 3, ttl: 2 }, cap: "cap.step", vol: 0.55 },
  step_concrete: { radius: 14, marker: { r: 3, ttl: 2 }, cap: "cap.step", vol: 0.5 },
  step_carpet: { radius: 7, marker: { r: 2.5, ttl: 2 }, vol: 0.3 },
  door_open: { radius: 18, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.door", vol: 0.6 },
  door_close: { radius: 20, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.door", vol: 0.7 },
  door_creak: { radius: 28, marker: { r: 5, ttl: 3 }, cap: "cap.door", vol: 0.9 },
  chain_cut: { radius: 45, marker: { r: 7, ttl: 3 }, cap: "cap.chain", vol: 1 },
  key_unlock: { radius: 40, marker: { r: 6, ttl: 3 }, cap: "cap.key", vol: 0.9 },
  car_start: { radius: 55, marker: { r: 8, ttl: 3 }, cap: "cap.car", vol: 1 },
  car_depart: { radius: 60, marker: { r: 8, ttl: 3 }, cap: "cap.car", vol: 1 },
  alarm: { radius: 60, marker: { r: 8, ttl: 3 }, cap: "cap.alarm", vol: 1 },
  trap_set: { radius: 8, cap: "cap.trap", vol: 0.4 },
  trap_snap: { radius: 40, marker: { r: 5, ttl: 3 }, cap: "cap.trap", vol: 0.95 },
  trap_disarm: { radius: 16, marker: { r: 4, ttl: 2.5 }, cap: "cap.trap", vol: 0.6 },
  pickup: { radius: 9, marker: { r: 2.5, ttl: 2 }, cap: "cap.item", vol: 0.35 },
  drop: { radius: 16, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.item", vol: 0.7 },
  freeze: { radius: 14, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.freeze", vol: 0.6 },
  flash: { radius: 18, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.flash", vol: 0.7 },
  chute_land: { radius: 40, marker: { r: 6, ttl: 3 }, cap: "cap.chute", vol: 1 },
  crawl: { radius: 12, marker: { r: 3, ttl: 2 }, cap: "cap.crawl", vol: 0.5 },
  bookshelf: { radius: 16, marker: { r: 3.5, ttl: 2.5 }, cap: "cap.bookshelf", vol: 0.65 },
  hide_in: { radius: 11, marker: { r: 3, ttl: 2 }, cap: "cap.hide", vol: 0.5 },
  hide_out: { radius: 11, marker: { r: 3, ttl: 2 }, cap: "cap.hide", vol: 0.5 },
  glass_break: { radius: 40, marker: { r: 6, ttl: 3 }, cap: "cap.glass", vol: 1 },
  attack_swing: { radius: 15, cap: "cap.attack", vol: 0.6 },
  hit: { radius: 30, marker: { r: 5, ttl: 3 }, cap: "cap.attack", vol: 0.9 },
  fuel_fill: { radius: 30, marker: { r: 5, ttl: 3 }, cap: "cap.fuel", vol: 0.8 },
  ping: { radius: 0, vol: 0.3 },
  respawn: { radius: 10, vol: 0.3 },
};

export function stepSoundForSurface(surface: string, rng: Rng): SoundId {
  switch (surface) {
    case "creaky": return rng() < 0.45 ? "step_creak" : "step_wood";
    case "wood": return rng() < 0.12 ? "step_creak" : "step_wood";
    case "glass": return "step_glass";
    case "gravel": return "step_gravel";
    case "wet": return "step_wet";
    case "soil": return "step_wet";
    case "grass": return "step_grass";
    case "tile": return "step_tile";
    case "carpet": return "step_carpet";
    default: return "step_concrete";
  }
}

// ---------------- traps ----------------
export interface Trap { id: number; x: number; y: number; z: number; placedAt: number; expiresAt: number }

/** Trap limits are SHARED by the whole hunter team (Double Hunt does not double them). */
export class TrapManager {
  traps: Trap[] = [];
  nextAllowedAt = 0;
  private nextId = 1;
  canPlace(now: number): "cooldown" | "limit" | null {
    if (this.traps.length >= RULES.maxTraps) return "limit";
    if (now < this.nextAllowedAt) return "cooldown";
    return null;
  }
  place(now: number, x: number, y: number, z: number): Trap {
    const t = { id: this.nextId++, x, y, z, placedAt: now, expiresAt: now + RULES.trapLifeSec };
    this.traps.push(t);
    this.nextAllowedAt = now + RULES.trapCooldownSec;
    return t;
  }
  expire(now: number): Trap[] {
    const gone = this.traps.filter((t) => now >= t.expiresAt);
    if (gone.length) this.traps = this.traps.filter((t) => now < t.expiresAt);
    return gone;
  }
  remove(id: number) { this.traps = this.traps.filter((t) => t.id !== id); }
  cooldownLeft(now: number) { return Math.max(0, this.nextAllowedAt - now); }
}

export function trapSpot(p: { x: number; y: number; z: number; yaw: number }) {
  const x = p.x - Math.sin(p.yaw) * 1.3, z = p.z - Math.cos(p.yaw) * 1.3;
  return { x, z, y: groundY(x, z, p.y) };
}

export function validateTrapPlacement(x: number, z: number, y: number, ctx: Ctx, traps: Trap[]): string | null {
  if (circleBlocked(x, z, y, 0.4, ctx)) return "blocked";
  if (inAnyRamp(x, z, 0.6)) return "stairs";
  for (const s of [...SURVIVOR_SPAWNS, ...RESPAWN_EXTRA]) if (Math.hypot(s.x - x, s.z - z) < 3.5 && levelOf(y) === 0) return "spawn";
  for (const s of HUNTER_SPAWNS) if (Math.hypot(s.x - x, s.z - z) < 2.2 && levelOf(y) === 0) return "spawn";
  if (levelOf(y) === 0) {
    if (Math.hypot(FRONT_EXIT.x - x, FRONT_EXIT.z + 1 - z) < 3.5) return "exit";
    if (Math.hypot(GARAGE_DOOR.x - x, GARAGE_DOOR.z - z) < 3.5) return "exit";
    if (Math.hypot(CAR_POS.x - x, CAR_POS.z - z) < 3.2) return "exit";
  }
  for (const p of PASSAGES) {
    for (const end of [p.a, p.b]) if (end.level === levelOf(y) && Math.hypot(end.x - x, end.z - z) < 2.5) return "passage";
  }
  for (const t of traps) if (Math.hypot(t.x - x, t.z - z) < 1.2 && Math.abs(t.y - y) < 1) return "blocked";
  return null;
}

// ---------------- item placement ----------------
export interface PlacedItem { kind: ItemKind; x: number; y: number; z: number; room: string }

export function placeItems(rng: Rng): PlacedItem[] {
  const ids = Object.keys(ITEM_POOLS) as ObjId[];
  let chosen: { id: ObjId; spot: SpawnSpot }[] = [];
  for (let attempt = 0; attempt < 200; attempt++) {
    chosen = ids.map((id) => ({ id, spot: ITEM_POOLS[id][Math.floor(rng() * ITEM_POOLS[id].length)] }));
    const rooms = new Set(chosen.map((c) => c.spot.room));
    const levels = new Set(chosen.map((c) => Math.round(c.spot.y / 3.2 + 0.2)));
    if (rooms.size === ids.length && levels.size >= 2) break;
  }
  const out: PlacedItem[] = chosen.map((c) => ({ kind: c.id, x: c.spot.x, y: c.spot.y, z: c.spot.z, room: c.spot.room }));
  const free = BONUS_SPOTS.filter((s) => !out.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 0.5 && Math.abs(o.y - s.y) < 1));
  const picks = weightedPick(free, () => 1, 4, rng);
  const kinds: BonusId[] = ["freeze", "freeze", "flash", "flash"];
  picks.forEach((s, i) => out.push({ kind: kinds[i], x: s.x, y: s.y, z: s.z, room: s.room }));
  return out;
}

export const floorY = (level: number) => levelBase(level);
