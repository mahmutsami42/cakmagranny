// Deterministic collision + movement shared by the authoritative server and client prediction.
import { LEVEL_H, PLAYER_RADIUS, WORLD } from "./constants";
import {
  COLLIDERS, GLASS_ZONES, HOUSE_FOOTPRINT, OUTDOOR_ZONES, RAMPS, inRect, levelOf, roomAt,
  type Collider, type Rect, type SurfaceId,
} from "./map";

export interface Ctx { doorOpen: (id: string) => boolean }
export const CLOSED: Ctx = { doorOpen: () => false };
export const ALL_OPEN: Ctx = { doorOpen: () => true };
export interface Pos { x: number; y: number; z: number }
export interface MoveInput { f: number; s: number; yaw: number; stealth: boolean; dt: number }

const isActive = (c: Collider, ctx: Ctx) => !(c.door && ctx.doorOpen(c.door));

export function circleBlocked(x: number, z: number, y: number, r: number, ctx: Ctx): boolean {
  const ya = y + 0.25, yb = y + 1.75;
  for (const c of COLLIDERS) {
    if (c.y1 <= ya || c.y0 >= yb || !isActive(c, ctx)) continue;
    const cx = x < c.x0 ? c.x0 : x > c.x1 ? c.x1 : x;
    const cz = z < c.z0 ? c.z0 : z > c.z1 ? c.z1 : z;
    const dx = x - cx, dz = z - cz;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

export function resolveCircle(x: number, z: number, y: number, r: number, ctx: Ctx): { x: number; z: number } {
  const ya = y + 0.25, yb = y + 1.75;
  for (let it = 0; it < 4; it++) {
    let moved = false;
    for (const c of COLLIDERS) {
      if (c.y1 <= ya || c.y0 >= yb || !isActive(c, ctx)) continue;
      const cx = x < c.x0 ? c.x0 : x > c.x1 ? c.x1 : x;
      const cz = z < c.z0 ? c.z0 : z > c.z1 ? c.z1 : z;
      let dx = x - cx, dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      moved = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        x += (dx / d) * (r - d);
        z += (dz / d) * (r - d);
      } else {
        // centre inside box: push out via the shallowest axis
        dx = Math.min(x - c.x0, c.x1 - x);
        dz = Math.min(z - c.z0, c.z1 - z);
        if (dx < dz) x += (x - c.x0 < c.x1 - x ? -(dx + r) : dx + r);
        else z += (z - c.z0 < c.z1 - z ? -(dz + r) : dz + r);
      }
    }
    if (!moved) break;
  }
  return { x, z };
}

export function rampAt(x: number, z: number, y: number) {
  for (const r of RAMPS) {
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
    const lo = Math.min(r.yA, r.yB), hi = Math.max(r.yA, r.yB);
    if (y < lo - 0.6 || y > hi + 0.6) continue;
    return r;
  }
  return null;
}

export function groundY(x: number, z: number, y: number): number {
  const r = rampAt(x, z, y);
  if (r) {
    const c = r.axis === "z" ? z : x;
    const t = Math.min(1, Math.max(0, (c - r.from) / (r.to - r.from)));
    return r.yA + (r.yB - r.yA) * t;
  }
  return Math.round(y / LEVEL_H) * LEVEL_H;
}

/** Applies one movement command. Returns the horizontal distance actually moved. */
export function stepMove(p: Pos, cmd: MoveInput, speed: number, ctx: Ctx): number {
  const sy = Math.sin(cmd.yaw), cy = Math.cos(cmd.yaw);
  let dx = -sy * cmd.f + cy * cmd.s;
  let dz = -cy * cmd.f - sy * cmd.s;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return 0;
  if (len > 1) { dx /= len; dz /= len; }
  const sp = speed * (cmd.stealth ? 0.5 : 1) * Math.min(Math.max(cmd.dt, 0), 0.05);
  const ox = p.x, oz = p.z;
  let nx = p.x + dx * sp, nz = p.z + dz * sp;
  const r = resolveCircle(nx, nz, p.y, PLAYER_RADIUS, ctx);
  nx = Math.min(WORLD.maxX, Math.max(WORLD.minX, r.x));
  nz = Math.min(WORLD.maxZ, Math.max(WORLD.minZ, r.z));
  p.x = nx; p.z = nz;
  p.y = groundY(nx, nz, p.y);
  return Math.hypot(nx - ox, nz - oz);
}

function segHitsRect(ax: number, az: number, bx: number, bz: number, c: Rect): boolean {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax - c.x0, c.x1 - ax, az - c.z0, c.z1 - az];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; }
    else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return true;
}

export function countOccluders(a: Pos, b: Pos, ctx: Ctx, eye = 1.5): number {
  const ey = (a.y + b.y) / 2 + eye;
  let n = 0;
  for (const c of COLLIDERS) {
    if (!c.opaque || !isActive(c, ctx) || c.y0 > ey || c.y1 < ey) continue;
    if (segHitsRect(a.x, a.z, b.x, b.z, c)) n++;
  }
  return n;
}

export function losClear(a: Pos, b: Pos, ctx: Ctx): boolean {
  if (Math.abs(a.y - b.y) > 1.7) return false;
  return countOccluders(a, b, ctx) === 0;
}

export function surfaceAt(x: number, z: number, y: number): SurfaceId {
  const level = levelOf(y);
  for (const g of GLASS_ZONES) if (g.level === level && inRect(g, x, z)) return "glass";
  const room = roomAt(x, z, level);
  if (room) return room.surface;
  if (inRect(HOUSE_FOOTPRINT, x, z)) return level < 0 ? "concrete" : "wood";
  for (const o of OUTDOOR_ZONES) if (inRect(o, x, z)) return o.surface;
  return "grass";
}

export function inAnyRamp(x: number, z: number, margin = 0): boolean {
  return RAMPS.some((r) => x > r.x0 - margin && x < r.x1 + margin && z > r.z0 - margin && z < r.z1 + margin);
}

/** Finds a nearby standable point (used for dropping items and placing things safely). */
export function findFreePoint(x: number, z: number, y: number, ctx: Ctx, r = 0.45): { x: number; z: number } | null {
  const origin: Pos = { x, y, z };
  for (const rad of [0, 0.5, 0.9, 1.3, 1.8]) {
    const steps = rad === 0 ? 1 : 8;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const px = x + Math.cos(ang) * rad, pz = z + Math.sin(ang) * rad;
      if (px < WORLD.minX || px > WORLD.maxX || pz < WORLD.minZ || pz > WORLD.maxZ) continue;
      if (circleBlocked(px, pz, y, r, ctx) || inAnyRamp(px, pz, 0.3)) continue;
      if (rad > 0 && !losClear(origin, { x: px, y, z: pz }, ctx)) continue;
      return { x: px, z: pz };
    }
  }
  return null;
}
