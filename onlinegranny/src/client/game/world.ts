// Builds the 3D house, garden and forest from the SHARED map definition (same data the server uses
// for collision). Static geometry is merged per material/floor to keep draw calls low.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { LEVEL_H } from "@/shared/constants";
import {
  BOUNDS, DOORS, FURNITURE, HIDE_SPOTS, LAMPS, OPENINGS, OUTDOOR_ZONES, RAMPS, ROOMS, WALLS, WINDOWS, COLLIDERS, levelBase,
  type Furn, type Rect, type Room,
} from "@/shared/map";
import type { ItemKind } from "@/shared/protocol";
import type { Quality } from "../settings";
import { createGlowTexture, createMaterials, createPhotoTextures, createStainTexture, type MatKey } from "./textures";

export type GroupKey = "b" | "g" | "u" | "a";
const grpOf = (level: number): GroupKey => (level < 0 ? "b" : level === 0 ? "g" : level === 1 ? "u" : "a");
const T = 0.3;
const wallMat: Record<string, MatKey> = { siding: "siding", wallpaper: "wallpaper", concrete: "concrete", wood: "planks" };
const floorMat: Record<string, MatKey> = { wood: "planks", creaky: "planks", tile: "tile", concrete: "concrete", carpet: "carpet", glass: "planks", gravel: "gravel", grass: "grass", wet: "soil", soil: "soil" };

export interface DoorView { id: string; pivot: THREE.Group; kind: string; open: number; target: number; axis: "x" | "z"; baseY: number; h: number }
export interface LampView { x: number; y: number; z: number; level: number; color: number; intensity: number; flicker: number; bulb: THREE.MeshBasicMaterial }
export interface World {
  root: THREE.Group;
  groups: Record<GroupKey, THREE.Group>;
  doors: Map<string, DoorView>;
  hideDoors: Map<string, { pivot: THREE.Group; sign: number }>;
  car: THREE.Group;
  chain: THREE.Group;
  lamps: LampView[];
  glow: THREE.Texture;
  setDoorState(id: string, open: boolean): void;
  update(dt: number, time: number): void;
  makeItem(kind: ItemKind): THREE.Object3D;
  makeTrap(): THREE.Group;
  dispose(): void;
}

class Batcher {
  geos = new Map<string, THREE.BufferGeometry[]>();
  private add(g: GroupKey, mat: string, geo: THREE.BufferGeometry, color: number) {
    const c = new THREE.Color(color);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    const key = `${g}|${mat}`;
    if (!this.geos.has(key)) this.geos.set(key, []);
    this.geos.get(key)!.push(geo);
  }
  private uvs(geo: THREE.BufferGeometry, scale: number) {
    const p = geo.attributes.position, nr = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(nr.getX(i)), ay = Math.abs(nr.getY(i));
      if (ax > 0.5) uv.setXY(i, p.getZ(i) * scale, p.getY(i) * scale);
      else if (ay > 0.5) uv.setXY(i, p.getX(i) * scale, p.getZ(i) * scale);
      else uv.setXY(i, p.getX(i) * scale, p.getY(i) * scale);
    }
  }
  box(g: GroupKey, mat: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color = 0xffffff, uv = 0.5) {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.uvs(geo, uv);
    this.add(g, mat, geo, color);
  }
  cyl(g: GroupKey, mat: string, cx: number, y0: number, cz: number, r: number, h: number, color = 0xffffff, seg = 12) {
    const geo = new THREE.CylinderGeometry(r, r, h, seg);
    geo.translate(cx, y0 + h / 2, cz);
    this.uvs(geo, 0.6);
    this.add(g, mat, geo, color);
  }
  build(mats: Record<string, THREE.Material>, groups: Record<GroupKey, THREE.Group>, shadows: boolean) {
    for (const [key, list] of this.geos) {
      const [g, mat] = key.split("|") as [GroupKey, string];
      const merged = mergeGeometries(list, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mats[mat]);
      mesh.castShadow = shadows && mat !== "glass"; mesh.receiveShadow = shadows;
      groups[g].add(mesh);
      list.forEach((l) => l.dispose());
    }
  }
}

function subtract(r: Rect, holes: Rect[]): Rect[] {
  let out: Rect[] = [r];
  for (const h of holes) {
    const next: Rect[] = [];
    for (const a of out) {
      if (h.x1 <= a.x0 || h.x0 >= a.x1 || h.z1 <= a.z0 || h.z0 >= a.z1) { next.push(a); continue; }
      if (h.z0 > a.z0) next.push({ x0: a.x0, x1: a.x1, z0: a.z0, z1: h.z0 });
      if (h.z1 < a.z1) next.push({ x0: a.x0, x1: a.x1, z0: h.z1, z1: a.z1 });
      const zz0 = Math.max(a.z0, h.z0), zz1 = Math.min(a.z1, h.z1);
      if (h.x0 > a.x0) next.push({ x0: a.x0, x1: h.x0, z0: zz0, z1: zz1 });
      if (h.x1 < a.x1) next.push({ x0: h.x1, x1: a.x1, z0: zz0, z1: zz1 });
    }
    out = next;
  }
  return out;
}

const rng = (() => { let s = 99; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
const WOOD = [0xb8a58f, 0x9c8068, 0xcdb89b, 0x8d7258];
const PAL = [0x7a2c2c, 0x2c4a6a, 0x3c5a3c, 0x6a5a2a, 0x4a3050, 0x802a1a, 0x2a2a2a];

function addFurniture(b: Batcher, f: Furn) {
  const base = levelBase(f.level), g = grpOf(f.level);
  const { x0, z0, x1, z1, h } = f;
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const bx = (m: string, a0: number, y0: number, c0: number, a1: number, y1: number, c1: number, col = 0xffffff) => b.box(g, m, a0, base + y0, c0, a1, base + y1, c1, col);
  const wood = WOOD[Math.floor(rng() * WOOD.length)];
  // direction toward the house centre = "front" for shelving / books
  const faceZ = d < w ? (cz > 0 ? -1 : 1) : 0, faceX = d >= w ? (cx > 0 ? -1 : 1) : 0;
  const hs = HIDE_SPOTS.find((s) => s.inside.x > x0 - 0.2 && s.inside.x < x1 + 0.2 && s.inside.z > z0 - 0.2 && s.inside.z < z1 + 0.2 && s.level === f.level);
  switch (f.kind) {
    case "sofa": case "armchair": {
      bx("fabric", x0, 0.12, z0, x1, h * 0.55, z1, 0x9a6a5a);
      const back = d <= w ? 0 : 1;
      if (back === 0) { bx("fabric", x0, 0.12, z0, x1, h + 0.25, z0 + 0.3, 0x8a5a4c); bx("fabric", x0, 0.12, z0, x0 + 0.25, h * 0.8, z1, 0x8a5a4c); bx("fabric", x1 - 0.25, 0.12, z0, x1, h * 0.8, z1, 0x8a5a4c); }
      else { bx("fabric", x0, 0.12, z0, x0 + 0.3, h + 0.25, z1, 0x8a5a4c); bx("fabric", x0, 0.12, z0, x1, h * 0.8, z0 + 0.25, 0x8a5a4c); bx("fabric", x0, 0.12, z1 - 0.25, x1, h * 0.8, z1, 0x8a5a4c); }
      bx("planks", x0 + 0.05, 0, z0 + 0.05, x0 + 0.15, 0.14, z0 + 0.15, 0x555555); bx("planks", x1 - 0.15, 0, z1 - 0.15, x1 - 0.05, 0.14, z1 - 0.05, 0x555555);
      break;
    }
    case "table": case "coffee": case "desk": {
      bx("planks", x0, h - 0.07, z0, x1, h, z1, wood);
      for (const [lx, lz] of [[x0 + 0.06, z0 + 0.06], [x1 - 0.14, z0 + 0.06], [x0 + 0.06, z1 - 0.14], [x1 - 0.14, z1 - 0.14]]) bx("planks", lx, 0, lz, lx + 0.08, h - 0.07, lz + 0.08, 0x8a7560);
      if (f.kind === "desk") { bx("planks", x0 + 0.05, 0.1, z0 + 0.05, x0 + 0.5, h - 0.07, z1 - 0.05, 0x8a7560); }
      break;
    }
    case "bed": {
      bx("planks", x0, 0.08, z0, x1, 0.32, z1, 0x7a6350);
      bx("fabric", x0 + 0.04, 0.32, z0 + 0.04, x1 - 0.04, h, z1 - 0.04, 0xb8a79a);
      if (d >= w) { bx("planks", x0, 0, z0, x1, 1.1, z0 + 0.1, 0x6a5240); bx("fabric", x0 + 0.15, h, z0 + 0.12, x1 - 0.15, h + 0.15, z0 + 0.6, 0xd8d0c0); bx("fabric", x0 + 0.04, h + 0.01, z0 + 1.0, x1 - 0.04, h + 0.04, z1 - 0.04, 0x6a4048); }
      else { bx("planks", x0, 0, z0, x0 + 0.1, 1.1, z1, 0x6a5240); bx("fabric", x0 + 0.12, h, z0 + 0.15, x0 + 0.6, h + 0.15, z1 - 0.15, 0xd8d0c0); bx("fabric", x0 + 1.0, h + 0.01, z0 + 0.04, x1 - 0.04, h + 0.04, z1 - 0.04, 0x6a4048); }
      break;
    }
    case "wardrobe": {
      const inset = 0.06;
      const fx0 = hs?.face === "x-" ? x0 + inset : x0, fx1 = hs?.face === "x+" ? x1 - inset : x1;
      const fz0 = hs?.face === "z-" ? z0 + inset : z0, fz1 = hs?.face === "z+" ? z1 - inset : z1;
      bx("planks", fx0, 0, fz0, fx1, h, fz1, 0x6a5444);
      bx("planks", x0, h - 0.04, z0, x1, h, z1, 0x594636);
      if (hs) bx("dark", hs.face.startsWith("z") ? x0 + 0.06 : x0 + 0.02, 0.1, hs.face.startsWith("z") ? z0 + 0.02 : z0 + 0.06, hs.face.startsWith("z") ? x1 - 0.06 : x1 - 0.02, h - 0.1, hs.face.startsWith("z") ? z1 - 0.02 : z1 - 0.06, 0x333333);
      break;
    }
    case "bookcase": {
      bx("planks", x0, 0, z0, x1, h, z1, 0x5c4636);
      const n = 5;
      for (let r = 0; r < n; r++) {
        const y = 0.2 + r * ((h - 0.35) / n);
        let p = 0.1;
        const len = faceZ !== 0 ? w : d;
        while (p < len - 0.2) {
          const bw = 0.05 + rng() * 0.05, bh = 0.2 + rng() * 0.15, col = PAL[Math.floor(rng() * PAL.length)];
          if (faceZ !== 0) { const zf = faceZ < 0 ? z0 : z1; bx("fabric", x0 + p, y, zf < cz ? zf - 0.03 : zf, x0 + p + bw, y + bh, zf < cz ? zf : zf + 0.03, col); }
          else { const xf = faceX < 0 ? x0 : x1; bx("fabric", xf < cx ? xf - 0.03 : xf, y, z0 + p, xf < cx ? xf : xf + 0.03, y + bh, z0 + p + bw, col); }
          p += bw + 0.01;
        }
      }
      break;
    }
    case "counter": case "island": case "console": case "dresser": case "sideboard": case "cabinet": {
      bx("planks", x0, 0, z0, x1, h - 0.04, z1, f.kind === "counter" || f.kind === "island" ? 0x7a6a58 : wood);
      bx("concrete", x0 - 0.02, h - 0.04, z0 - 0.02, x1 + 0.02, h, z1 + 0.02, 0xbbb5a8);
      if (f.kind !== "island" && faceZ !== 0) bx("dark", x0 + 0.1, 0.1, faceZ < 0 ? z0 - 0.01 : z1, x1 - 0.1, h - 0.15, faceZ < 0 ? z0 : z1 + 0.01, 0x222222);
      break;
    }
    case "fridge": bx("metal", x0, 0, z0, x1, h, z1, 0xc9ced0); bx("dark", x1 - 0.05, h * 0.55, z0 + 0.1, x1 + 0.02, h * 0.85, z0 + 0.16, 0x222222); break;
    case "shelf": case "trunk": case "crate": case "bench": {
      if (f.kind === "shelf") {
        const post = 0.06;
        for (const [px, pz] of [[x0, z0], [x1 - post, z0], [x0, z1 - post], [x1 - post, z1 - post]]) bx("planks", px, 0, pz, px + post, h, pz + post, 0x5a4a3a);
        for (let r = 0; r < 4; r++) {
          const y = 0.15 + r * (h - 0.2) / 3.2;
          bx("planks", x0, y, z0, x1, y + 0.04, z1, 0x76624f);
          let p = 0.1; const len = Math.max(w, d);
          while (p < len - 0.3 && r < 3) { const s = 0.15 + rng() * 0.2; const col = PAL[Math.floor(rng() * PAL.length)];
            if (w >= d) bx("metal", x0 + p, y + 0.04, cz - Math.min(d / 2 - 0.05, 0.1), x0 + p + s, y + 0.04 + s * 0.8, cz + Math.min(d / 2 - 0.05, 0.1), col);
            else bx("metal", cx - Math.min(w / 2 - 0.05, 0.1), y + 0.04, z0 + p, cx + Math.min(w / 2 - 0.05, 0.1), y + 0.04 + s * 0.8, z0 + p + s, col);
            p += s + 0.1; }
        }
      } else if (f.kind === "bench") {
        bx("planks", x0, h - 0.08, z0, x1, h, z1, 0x7a6550);
        for (const [lx, lz] of [[x0 + 0.04, z0 + 0.04], [x1 - 0.12, z0 + 0.04], [x0 + 0.04, z1 - 0.12], [x1 - 0.12, z1 - 0.12]]) bx("planks", lx, 0, lz, lx + 0.08, h - 0.08, lz + 0.08, 0x5a4a3a);
        bx("metal", cx - 0.2, h, cz - 0.1, cx + 0.25, h + 0.1, cz + 0.1, 0x9a2a1a);
      } else {
        bx("planks", x0, 0, z0, x1, h, z1, f.kind === "trunk" ? 0x6a4a30 : 0xa89070);
        bx("metal", x0 - 0.01, 0, cz - 0.05, x1 + 0.01, h, cz + 0.05, 0x3a3a3a);
        bx("metal", cx - 0.05, 0, z0 - 0.01, cx + 0.05, h, z1 + 0.01, 0x3a3a3a);
      }
      break;
    }
    case "piano": bx("dark", x0, 0.2, z0, x1, h, z1, 0x15151a); bx("planks", x0 + 0.1, 0, z0 + 0.1, x0 + 0.2, 0.2, z0 + 0.2, 0x222222); bx("planks", x1 - 0.2, 0, z0 + 0.1, x1 - 0.1, 0.2, z0 + 0.2, 0x222222); bx("concrete", x0 + 0.1, 0.78, z0 + 0.25, x1 - 0.1, 0.84, z0 + 0.6, 0xeeeeee); break;
    case "washer": bx("metal", x0, 0, z0, x1, h, z1, 0xd6d6cc); bx("dark", cx - 0.25, 0.3, faceZ < 0 || d > w ? z0 - 0.02 : z0 - 0.02, cx + 0.25, 0.75, z0 + 0.01, 0x222a30); break;
    case "fireplace": bx("concrete", x0, 0, z0, x1, h, z1, 0x8a8a84); bx("dark", x1 - 0.1, 0.1, z0 + 0.3, x1 + 0.01, 0.9, z1 - 0.3, 0x0a0a0a); break;
    case "tub": bx("tile", x0, 0, z0, x1, h, z1, 0xe2e0d6); bx("dark", x0 + 0.1, h - 0.02, z0 + 0.1, x1 - 0.1, h + 0.01, z1 - 0.1, 0x3a423c); break;
    case "sink": bx("planks", x0, 0, z0, x1, h - 0.1, z1, 0x8a8478); bx("tile", x0, h - 0.1, z0, x1, h, z1, 0xe2e0d6); break;
    case "toilet": bx("tile", x0, 0, z0, x1, h, z1, 0xe2e0d6); bx("tile", x0, h, z0, x1, h + 0.4, z0 + 0.2, 0xe2e0d6); break;
    case "chute": bx("metal", x0, 0, z0, x1, h, z1, 0x6a6a66); bx("dark", x0 - 0.02, 0.3, z0 + 0.1, x0 + 0.02, 0.9, z1 - 0.1, 0x050505); break;
    case "barrel": b.cyl(g, "metal", cx, base, cz, Math.min(w, d) / 2, h, 0x4a5a6a); b.cyl(g, "dark", cx, base + h * 0.3, cz, Math.min(w, d) / 2 + 0.01, 0.06, 0x222222); break;
    case "boiler": b.cyl(g, "metal", cx, base, cz, Math.min(w, d) / 2, h, 0x8a6a4a, 14); bx("metal", cx - 0.05, h, cz - 0.05, cx + 0.05, h + 0.8, cz + 0.05, 0x5a5a5a); break;
    case "clock": bx("planks", x0, 0, z0, x1, h, z1, 0x4a3524); bx("concrete", cx - 0.2, h - 0.5, z0 - 0.01, cx + 0.2, h - 0.1, z0 + 0.02, 0xd8cdb0); break;
    case "rock": b.cyl(g, "concrete", cx, base, cz, Math.min(w, d) / 2, h, 0x555555, 7); break;
    case "gardenbench": bx("planks", x0, 0.4, z0, x1, 0.46, z1, 0x5a4a3a); bx("planks", x0, 0.4, z1 - 0.08, x1, 0.9, z1, 0x5a4a3a); bx("metal", x0 + 0.1, 0, z0 + 0.05, x0 + 0.16, 0.4, z1 - 0.05, 0x333333); bx("metal", x1 - 0.16, 0, z0 + 0.05, x1 - 0.1, 0.4, z1 - 0.05, 0x333333); break;
    default: bx("planks", x0, 0, z0, x1, h, z1, wood);
  }
}

export function buildWorld(quality: Quality, anisotropy: number): World {
  const mats = createMaterials(quality, anisotropy);
  const glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0xffffff });
  const allMats: Record<string, THREE.Material> = { ...mats, glass: glassMat };
  const shadows = quality !== "low";
  const root = new THREE.Group();
  const groups: Record<GroupKey, THREE.Group> = { b: new THREE.Group(), g: new THREE.Group(), u: new THREE.Group(), a: new THREE.Group() };
  Object.values(groups).forEach((g) => root.add(g));
  const b = new Batcher();
  const disposables: { dispose(): void }[] = [glassMat];

  // ---- walls ----
  for (const w of WALLS) {
    const base = levelBase(w.level), g = grpOf(w.level), mat = wallMat[w.style];
    const ops = OPENINGS.filter((o) => o.level === w.level && o.axis === w.axis && o.fixed === w.fixed).sort((p, q) => p.a - q.a);
    const seg = (s0: number, s1: number, y0: number, y1: number) => {
      if (s1 - s0 < 0.01) return;
      if (w.axis === "x") b.box(g, mat, s0, y0, w.fixed - T / 2, s1, y1, w.fixed + T / 2); else b.box(g, mat, w.fixed - T / 2, y0, s0, w.fixed + T / 2, y1, s1);
    };
    let cur = w.a - T / 2;
    for (const o of ops) {
      seg(cur, o.a, base - 0.2, base + LEVEL_H);
      seg(o.a, o.b, base + o.h, base + LEVEL_H); // lintel
      const fr = 0.07;
      if (o.h < 2.5 || true) { // door frame
        seg(o.a, o.a + fr, base, base + o.h); seg(o.b - fr, o.b, base, base + o.h);
      }
      cur = o.b;
    }
    seg(cur, w.b + T / 2, base - 0.2, base + LEVEL_H);
  }
  // attic perimeter (visual) + gables + roof
  const eave = 3 * LEVEL_H;
  const roofY = (z: number) => eave + 3.4 * (1 - Math.min(1, Math.abs(z) / 9.6));
  b.box("a", "siding", -14.15, 2 * LEVEL_H, 8.85, 14.15, eave, 9.15);
  b.box("a", "siding", 3, 2 * LEVEL_H, -9.15, 14.15, eave, -8.85);
  b.box("a", "siding", 13.85, 2 * LEVEL_H, -9, 14.15, eave, 9);
  b.box("a", "siding", -14.15, 2 * LEVEL_H, -1, -13.85, eave, 9);
  b.box("a", "wood", -14.15, eave, -1.15, 3.15, roofY(-1), -0.85);
  const gable = (x: number, zA: number, zB: number, yBase: number, mat: MatKey) => {
    const sh = new THREE.Shape();
    const n = 12;
    sh.moveTo(zA, yBase); sh.lineTo(zB, yBase);
    for (let i = 0; i <= n; i++) { const z = zB + ((zA - zB) * i) / n; sh.lineTo(z, Math.max(yBase, roofY(z))); }
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.3, bevelEnabled: false });
    geo.rotateY(-Math.PI / 2); geo.translate(x + 0.15, 0, 0);
    const c = new Float32Array(geo.attributes.position.count * 3).fill(1);
    geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
    const m = new THREE.Mesh(geo, mats[mat]); m.castShadow = shadows; groups.a.add(m); disposables.push(geo);
  };
  gable(-14, -9.6, 9.6, eave, "siding"); gable(14, -9.6, 9.6, eave, "siding");
  gable(3, -9, -1, eave, "planks");
  const roofMat = mats.roof.clone(); roofMat.side = THREE.DoubleSide; roofMat.vertexColors = false; disposables.push(roofMat);
  for (const s of [-1, 1]) {
    const run = 10.4, rise = roofY(0) - (eave - 0.8 * (3.4 / 9.6));
    const len = Math.hypot(run, rise);
    const m = new THREE.Mesh(new THREE.BoxGeometry(29.6, 0.2, len), roofMat);
    m.position.set(0, (roofY(0) + eave - 0.8 * (3.4 / 9.6)) / 2 + 0.1, (s * run) / 2);
    m.rotation.x = s * Math.atan2(rise, run) * (s < 0 ? 1 : 1);
    m.rotation.x = -s * Math.atan2(rise, run) * -1;
    m.castShadow = shadows; groups.a.add(m); disposables.push(m.geometry);
  }

  // ---- floors / ceilings ----
  for (const r of ROOMS) {
    const base = levelBase(r.level), g = grpOf(r.level);
    const holes = RAMPS.filter((rp) => Math.abs(Math.max(rp.yA, rp.yB) - base) < 0.01);
    const fm = floorMat[r.surface], col = r.surface === "creaky" ? 0xa89888 : r.surface === "glass" ? 0xffffff : 0xffffff;
    for (const piece of subtract(r, holes)) b.box(g, fm, piece.x0 - 0.1, base - 0.22, piece.z0 - 0.1, piece.x1 + 0.1, base - 0.01, piece.z1 + 0.1, col, 0.45);
    const above = ROOMS.some((o) => o.level === r.level + 1 && (r.x0 + r.x1) / 2 >= o.x0 && (r.x0 + r.x1) / 2 <= o.x1 && (r.z0 + r.z1) / 2 >= o.z0 && (r.z0 + r.z1) / 2 <= o.z1);
    if (!above && r.level < 2) b.box(g, "plaster", r.x0 - 0.1, base + LEVEL_H - 0.2, r.z0 - 0.1, r.x1 + 0.1, base + LEVEL_H, r.z1 + 0.1, 0xb8b0a4);
  }
  // house foundation + ground + path pieces
  b.box("g", "grass", -90, -0.4, -90, 90, -0.02, 90, 0xffffff, 0.3);
  b.box("g", "concrete", -14.2, -0.4, -9.2, 14.2, 0.3, 9.2, 0x777777);
  for (const z of OUTDOOR_ZONES) b.box("g", floorMat[z.surface], z.x0, -0.03, z.z0, z.x1, z.surface === "wood" ? 0.04 : 0.02, z.z1, z.surface === "wet" ? 0x707070 : 0xffffff, z.surface === "gravel" ? 0.8 : 0.5);
  // porch roof + posts
  b.box("g", "planks", -3.4, 3.1, 9.0, 1.4, 3.3, 11.9, 0x6a5a4a);
  for (const px of [-3.2, 1.2]) b.box("g", "planks", px - 0.1, 0, 11.6, px + 0.1, 3.1, 11.8, 0x7a6a58);
  // ramps (steps)
  for (const r of RAMPS) {
    const lowY = Math.min(r.yA, r.yB), highY = Math.max(r.yA, r.yB), n = 16;
    const lowEnd = r.yA < r.yB ? r.from : r.to, highEnd = r.yA < r.yB ? r.to : r.from;
    const g = grpOf(Math.round(lowY / LEVEL_H));
    const gg = lowY >= 0 ? grpOf(Math.round(lowY / LEVEL_H)) : "b";
    for (let i = 0; i < n; i++) {
      const c0 = lowEnd + ((highEnd - lowEnd) * i) / n, c1 = lowEnd + ((highEnd - lowEnd) * (i + 1)) / n;
      const top = lowY + ((highY - lowY) * (i + 0.5)) / n;
      const a0 = Math.min(c0, c1), a1 = Math.max(c0, c1);
      if (r.axis === "z") b.box(gg, "planks", r.x0, top - 0.25, a0, r.x1, top, a1, 0xb0a090);
      else b.box(gg, "planks", a0, top - 0.25, r.z0, a1, top, r.z1, 0xb0a090);
    }
    void g;
  }
  for (const c of COLLIDERS) if (c.tag === "stair") b.box(c.y0 >= 0 ? (c.y0 >= 2 * LEVEL_H ? "a" : c.y0 >= LEVEL_H - 0.1 ? "u" : "g") : "b", "planks", c.x0, c.y0 + 0.0, c.z0, c.x1, c.y1, c.z1, 0x6a5a4a);

  // furniture
  for (const f of FURNITURE) addFurniture(b, f);
  // rugs
  const rug = (lvl: number, x0: number, z0: number, x1: number, z1: number, col: number) => b.box(grpOf(lvl), "carpet", x0, levelBase(lvl) + 0.005, z0, x1, levelBase(lvl) + 0.03, z1, col);
  rug(0, -12, 3.6, -8.4, 6.2, 0x6a3a3a); rug(0, -2.6, 2.5, 0.8, 6, 0x4a4a5a); rug(0, 4.2, 3.4, 6.8, 6.6, 0x5a4a3a); rug(1, -12.4, -4, -9, -1.5, 0x4a5a4a); rug(1, -2.4, 2, 1, 6, 0x5a3a3a); rug(1, -12, 3, -9, 5.4, 0x3a4a6a);
  // basement ducts
  b.box("b", "metal", -13, levelBase(-1) + 2.55, -4.05, 7, levelBase(-1) + 2.8, -3.8, 0x6a5a50);
  b.box("b", "metal", -4.6, levelBase(-1) + 2.3, -8.7, -4.35, levelBase(-1) + 2.9, 2.6, 0x5a5a5a);
  // windows
  for (const w of WINDOWS) {
    const base = levelBase(w.level), g = grpOf(w.level);
    const hw = 0.65;
    for (const side of [-1, 1]) {
      const off = side * 0.17;
      if (w.axis === "x") b.box(g, "glass", w.c - hw, base + 1.0, w.fixed + off - 0.01, w.c + hw, base + 2.35, w.fixed + off + 0.01, 0x395a86);
      else b.box(g, "glass", w.fixed + off - 0.01, base + 1.0, w.c - hw, w.fixed + off + 0.01, base + 2.35, w.c + hw, 0x395a86);
    }
    const fr = (a0: number, y0: number, a1: number, y1: number) => {
      if (w.axis === "x") b.box(g, "planks", a0, base + y0, w.fixed - 0.2, a1, base + y1, w.fixed + 0.2, 0x3a2e24); else b.box(g, "planks", w.fixed - 0.2, base + y0, a0, w.fixed + 0.2, base + y1, a1, 0x3a2e24);
    };
    fr(w.c - hw - 0.06, 0.95, w.c + hw + 0.06, 1.0); fr(w.c - hw - 0.06, 2.35, w.c + hw + 0.06, 2.42); fr(w.c - 0.03, 1.0, w.c + 0.03, 2.35);
    fr(w.c - hw - 0.06, 1.0, w.c - hw, 2.35); fr(w.c + hw, 1.0, w.c + hw + 0.06, 2.35);
  }
  // fence + shed roof etc
  for (let x = BOUNDS.x0; x <= BOUNDS.x1; x += 2.4) for (const z of [BOUNDS.z0 - 0.5, BOUNDS.z1 + 0.5]) b.box("g", "metal", x - 0.05, 0, z - 0.05, x + 0.05, 1.4, z + 0.05, 0x2a2a2a);
  for (let z = BOUNDS.z0; z <= BOUNDS.z1; z += 2.4) for (const x of [BOUNDS.x0 - 0.5, BOUNDS.x1 + 0.5]) b.box("g", "metal", x - 0.05, 0, z - 0.05, x + 0.05, 1.4, z + 0.05, 0x2a2a2a);
  for (const y of [0.5, 1.2]) {
    b.box("g", "metal", BOUNDS.x0 - 0.5, y, BOUNDS.z0 - 0.52, BOUNDS.x1 + 0.5, y + 0.05, BOUNDS.z0 - 0.48, 0x2a2a2a);
    b.box("g", "metal", BOUNDS.x0 - 0.5, y, BOUNDS.z1 + 0.48, BOUNDS.x1 + 0.5, y + 0.05, BOUNDS.z1 + 0.52, 0x2a2a2a);
    b.box("g", "metal", BOUNDS.x0 - 0.52, y, BOUNDS.z0 - 0.5, BOUNDS.x0 - 0.48, y + 0.05, BOUNDS.z1 + 0.5, 0x2a2a2a);
    b.box("g", "metal", BOUNDS.x1 + 0.48, y, BOUNDS.z0 - 0.5, BOUNDS.x1 + 0.52, y + 0.05, BOUNDS.z1 + 0.5, 0x2a2a2a);
  }
  b.box("g", "roof", -22.4, 3.1, -13.4, -16.6, 3.35, -9.6, 0x888888);
  b.build(allMats, groups, shadows);

  // ---- doors ----
  const doors = new Map<string, DoorView>();
  const hideDoors = new Map<string, { pivot: THREE.Group; sign: number }>();
  const doorMat = mats.planks.clone(); doorMat.vertexColors = false; doorMat.color = new THREE.Color(0x8a7058); disposables.push(doorMat);
  const heavyMat = mats.planks.clone(); heavyMat.vertexColors = false; heavyMat.color = new THREE.Color(0x4a3a30); disposables.push(heavyMat);
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, metalness: 0.8, roughness: 0.45 }); disposables.push(metalMat);
  const chain = new THREE.Group();
  for (const d of DOORS) {
    const len = d.b - d.a, base = levelBase(d.level);
    const pivot = new THREE.Group();
    const hgt = d.h - 0.03;
    const geo = d.axis === "x" ? new THREE.BoxGeometry(len, hgt, 0.08) : new THREE.BoxGeometry(0.08, hgt, len);
    if (d.axis === "x") geo.translate(len / 2, hgt / 2, 0); else geo.translate(0, hgt / 2, len / 2);
    const leaf = new THREE.Mesh(geo, d.kind === "door" ? doorMat : heavyMat);
    leaf.castShadow = shadows; leaf.receiveShadow = shadows;
    pivot.add(leaf);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), metalMat);
    if (d.axis === "x") knob.position.set(len - 0.12, 1.0, 0.07); else knob.position.set(0.07, 1.0, len - 0.12);
    pivot.add(knob);
    pivot.position.set(d.axis === "x" ? d.a : d.fixed, base, d.axis === "x" ? d.fixed : d.a);
    groups[grpOf(d.level)].add(pivot);
    doors.set(d.id, { id: d.id, pivot, kind: d.kind, open: 0, target: 0, axis: d.axis, baseY: base, h: d.h });
    disposables.push(geo);
    if (d.kind === "front") {
      for (const rot of [0.6, -0.6]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(len * 1.15, 0.07, 0.14), metalMat);
        bar.position.set(len / 2, 1.2, 0.09); bar.rotation.z = rot * 0.35; chain.add(bar);
      }
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.12), metalMat); lock.position.set(len / 2, 1.1, 0.15); chain.add(lock);
      pivot.add(chain);
    }
  }
  // wardrobe doors for hide spots
  for (const s of HIDE_SPOTS) {
    const f = FURNITURE.find((q) => q.level === s.level && s.inside.x > q.x0 - 0.2 && s.inside.x < q.x1 + 0.2 && s.inside.z > q.z0 - 0.2 && s.inside.z < q.z1 + 0.2 && (q.kind === "wardrobe" || q.kind === "bed"));
    if (!f || f.kind !== "wardrobe") continue;
    const base = levelBase(f.level);
    const run = s.face.startsWith("z") ? f.x1 - f.x0 : f.z1 - f.z0, hgt = f.h - 0.12;
    const geo = s.face.startsWith("z") ? new THREE.BoxGeometry(run, hgt, 0.05) : new THREE.BoxGeometry(0.05, hgt, run);
    if (s.face.startsWith("z")) geo.translate(run / 2, hgt / 2, 0); else geo.translate(0, hgt / 2, run / 2);
    const leaf = new THREE.Mesh(geo, heavyMat); leaf.castShadow = shadows;
    const pivot = new THREE.Group(); pivot.add(leaf);
    const plane = s.face === "z-" ? f.z0 : s.face === "z+" ? f.z1 : s.face === "x-" ? f.x0 : f.x1;
    if (s.face.startsWith("z")) pivot.position.set(f.x0, base + 0.06, plane); else pivot.position.set(plane, base + 0.06, f.z0);
    const sign = s.face === "z-" || s.face === "x+" ? 1 : -1;
    groups[grpOf(f.level)].add(pivot);
    hideDoors.set(s.id, { pivot, sign });
    disposables.push(geo);
  }

  // ---- lamps (visual bulbs) ----
  const lamps: LampView[] = [];
  const bulbGeo = new THREE.SphereGeometry(0.09, 10, 8); disposables.push(bulbGeo);
  for (const l of LAMPS) {
    const mat = new THREE.MeshBasicMaterial({ color: l.color });
    disposables.push(mat);
    const m = new THREE.Mesh(bulbGeo, mat); m.position.set(l.x, l.y + levelBase(l.level) - 0.35, l.z);
    if (l.y < 3.5 && !(l.level === 0 && (l.z > 10 || l.z < -10))) {
      groups[grpOf(l.level)].add(m);
      const cord = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.4, 0.02), metalMat); cord.position.set(l.x, l.y + levelBase(l.level) - 0.1, l.z); groups[grpOf(l.level)].add(cord);
    }
    lamps.push({ ...l, bulb: mat });
  }

  // ---- decor: photos & stains ----
  const photos = createPhotoTextures(5);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a1e14, roughness: 0.8 }); disposables.push(frameMat);
  const photoSpots: [number, number, number, number, number][] = [ // level, x, z, nx, nz
    [0, -5.2, 5, 1, 0], [0, -13.8, 0.2, 0, 0], [0, -4.8, 3, 1, 0], [0, 2.8, 2, -1, 0], [1, -4.8, 5, 1, 0], [1, 2.8, 6, -1, 0], [1, -13.8, 3, 1, 0], [0, 1.5, -8.8, 0, 1], [1, -1, -8.8, 0, 1], [1, -9, -8.8, 0, 1],
  ];
  photoSpots.forEach(([lv, x, z, nx, nz], i) => {
    const grp = new THREE.Group();
    const fr = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.64, 0.04), frameMat);
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.56), new THREE.MeshStandardMaterial({ map: photos[i % photos.length], roughness: 0.9 }));
    pic.position.z = 0.025; grp.add(fr, pic);
    grp.position.set(x, levelBase(lv) + 1.7, z);
    grp.rotation.y = Math.atan2(nx, nz) + (nx === 0 && nz === 0 ? 0 : 0);
    if (nx !== 0 || nz !== 0) groups[grpOf(lv)].add(grp);
    disposables.push(fr.geometry, pic.geometry);
  });
  const stainTex = createStainTexture();
  const stainMat = new THREE.MeshBasicMaterial({ map: stainTex, transparent: true, depthWrite: false, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -2 });
  disposables.push(stainTex, stainMat);
  const stainGeo = new THREE.PlaneGeometry(1.4, 1.4); stainGeo.rotateX(-Math.PI / 2); disposables.push(stainGeo);
  const place = (r: Room, n: number) => { for (let i = 0; i < n; i++) { const m = new THREE.Mesh(stainGeo, stainMat); m.position.set(r.x0 + 1 + rng() * (r.x1 - r.x0 - 2), levelBase(r.level) + 0.03, r.z0 + 1 + rng() * (r.z1 - r.z0 - 2)); m.rotation.y = rng() * 6; m.scale.setScalar(0.6 + rng()); groups[grpOf(r.level)].add(m); } };
  for (const r of ROOMS) if (r.id !== "shed") place(r, quality === "low" ? 0 : 1);

  // ---- outdoors: forest, grass, bushes (instanced) ----
  const plainBark = mats.bark.clone(); plainBark.vertexColors = false; disposables.push(plainBark);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x0f2216, roughness: 1 }); disposables.push(leafMat);
  const treeN = quality === "low" ? 110 : quality === "medium" ? 230 : 380;
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 7, 6); trunkGeo.translate(0, 3.5, 0);
  const coneGeo = new THREE.ConeGeometry(2.4, 5.5, 7); coneGeo.translate(0, 0, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, plainBark, treeN);
  const cones1 = new THREE.InstancedMesh(coneGeo, leafMat, treeN), cones2 = new THREE.InstancedMesh(coneGeo, leafMat, treeN);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  for (let i = 0; i < treeN; i++) {
    let x = 0, z = 0;
    do { x = (rng() * 2 - 1) * 70; z = (rng() * 2 - 1) * 60; } while (Math.abs(x) < 26.5 && Math.abs(z) < 20.5);
    const s = 0.8 + rng() * 0.9;
    q.setFromEuler(new THREE.Euler(0, rng() * 6, 0));
    trunks.setMatrixAt(i, m4.compose(ps.set(x, 0, z), q, sc.set(s, s, s)));
    cones1.setMatrixAt(i, m4.compose(ps.set(x, 5.2 * s, z), q, sc.set(s, s, s)));
    cones2.setMatrixAt(i, m4.compose(ps.set(x, 8 * s, z), q, sc.set(s * 0.75, s * 0.8, s * 0.75)));
  }
  groups.g.add(trunks, cones1, cones2);
  disposables.push(trunkGeo, coneGeo);
  const tuftN = quality === "low" ? 250 : quality === "medium" ? 700 : 1400;
  const tuftGeo = new THREE.ConeGeometry(0.1, 0.9, 3); tuftGeo.translate(0, 0.45, 0);
  const tuftMat = new THREE.MeshStandardMaterial({ color: 0x1f3a22, roughness: 1 }); disposables.push(tuftGeo, tuftMat);
  const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftN);
  let placed = 0;
  while (placed < tuftN) {
    const x = BOUNDS.x0 + rng() * (BOUNDS.x1 - BOUNDS.x0), z = BOUNDS.z0 + rng() * (BOUNDS.z1 - BOUNDS.z0);
    if (Math.abs(x) < 15.5 && Math.abs(z) < 10.5) continue;
    if (OUTDOOR_ZONES.some((o) => o.surface !== "soil" && x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1)) continue;
    const s = 0.6 + rng() * 1.4;
    tufts.setMatrixAt(placed++, m4.compose(ps.set(x, 0, z), q.setFromEuler(new THREE.Euler((rng() - 0.5) * 0.3, rng() * 6, (rng() - 0.5) * 0.3)), sc.set(s, s * (0.8 + rng()), s)));
  }
  groups.g.add(tufts);
  const bushGeo = new THREE.IcosahedronGeometry(0.8, 0); const bushes = new THREE.InstancedMesh(bushGeo, leafMat, 26); disposables.push(bushGeo);
  for (let i = 0; i < 26; i++) {
    const side = i % 4; const t = rng();
    const x = side < 2 ? -14.8 + t * 29.6 : (side === 2 ? -14.9 : 14.9), z = side < 2 ? (side === 0 ? 9.8 : -9.8) : -9 + t * 18;
    if (Math.abs(x + 1) < 3.5 && z > 9) continue;
    const s = 0.6 + rng() * 0.8;
    bushes.setMatrixAt(i, m4.compose(ps.set(x, 0.4, z), q.setFromEuler(new THREE.Euler(0, rng() * 6, 0)), sc.set(s, s * 0.8, s)));
  }
  groups.g.add(bushes);

  // ---- car ----
  const car = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2f4637, roughness: 0.55, metalness: 0.45 });
  const winMat = new THREE.MeshStandardMaterial({ color: 0x0b1118, roughness: 0.2, metalness: 0.6 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.9 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff1c0 });
  disposables.push(bodyMat, winMat, tireMat, headMat);
  const cb = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const mm = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mm.position.set(x, y, z); mm.castShadow = shadows; car.add(mm); disposables.push(mm.geometry); };
  cb(3.7, 0.65, 1.85, 0, 0.62, 0, bodyMat); cb(1.9, 0.6, 1.65, -0.25, 1.25, 0, bodyMat); cb(1.95, 0.45, 1.7, -0.25, 1.27, 0, winMat);
  for (const [x, z] of [[1.15, 0.85], [1.15, -0.85], [-1.15, 0.85], [-1.15, -0.85]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.25, 14), tireMat); w.rotation.x = Math.PI / 2; w.position.set(x, 0.34, z); car.add(w); disposables.push(w.geometry); }
  for (const z of [0.6, -0.6]) { const hl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), headMat); hl.position.set(1.86, 0.7, z); car.add(hl); disposables.push(hl.geometry); }
  car.position.set(11.2, 0, -4.5);
  groups.g.add(car);

  const glow = createGlowTexture();
  disposables.push(glow);

  const makeItem = (kind: ItemKind): THREE.Object3D => {
    const g = new THREE.Group();
    const mk = (geo: THREE.BufferGeometry, color: number, emissive = 0, metal = 0.6) => {
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: 0.4, emissive, emissiveIntensity: emissive ? 1.2 : 0 }));
      m.castShadow = false; return m;
    };
    if (kind === "frontKey" || kind === "carKey") {
      const col = kind === "frontKey" ? 0xc9a24a : 0x2a2a2a;
      const ring = mk(new THREE.TorusGeometry(0.07, 0.018, 6, 12), col); ring.rotation.x = Math.PI / 2;
      const shaft = mk(new THREE.BoxGeometry(0.2, 0.025, 0.025), kind === "frontKey" ? col : 0x9a9a9a); shaft.position.x = 0.15;
      g.add(ring, shaft);
      if (kind === "carKey") { const fob = mk(new THREE.BoxGeometry(0.1, 0.03, 0.06), 0x1a1a1a); fob.position.x = -0.1; g.add(fob); }
    } else if (kind === "boltCutters") {
      for (const s of [-1, 1]) { const arm = mk(new THREE.BoxGeometry(0.7, 0.04, 0.04), 0xa02020, 0, 0.1); arm.rotation.y = s * 0.12; arm.position.z = s * 0.03; g.add(arm); }
      const jaw = mk(new THREE.BoxGeometry(0.1, 0.05, 0.08), 0x777777); jaw.position.x = 0.38; g.add(jaw);
    } else if (kind === "fuelCan") {
      const body = mk(new THREE.BoxGeometry(0.3, 0.38, 0.14), 0xb02a1a, 0, 0.2); body.position.y = 0.19; g.add(body);
      const spout = mk(new THREE.CylinderGeometry(0.03, 0.03, 0.15, 8), 0xe0c040); spout.position.set(0.1, 0.45, 0); g.add(spout);
    } else if (kind === "freeze") {
      const c = mk(new THREE.OctahedronGeometry(0.13), 0x66ccff, 0x2288ff, 0.1); c.position.y = 0.15; g.add(c);
    } else {
      const c = mk(new THREE.SphereGeometry(0.11, 12, 8), 0xffe566, 0xffcc00, 0.1); c.position.y = 0.14; g.add(c);
    }
    const col = kind === "freeze" ? 0x66ccff : kind === "flash" ? 0xffdd55 : 0xffeecc;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: col, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    sp.scale.setScalar(0.9); sp.position.y = 0.15; g.add(sp);
    return g;
  };

  const makeTrap = (): THREE.Group => {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.06, 14), new THREE.MeshStandardMaterial({ color: 0x3a3a3c, metalness: 0.8, roughness: 0.5 }));
    base.position.y = 0.03; g.add(base);
    const jawMat = new THREE.MeshStandardMaterial({ color: 0x6a4a3a, metalness: 0.8, roughness: 0.6 });
    for (const s of [-1, 1]) {
      const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 6, 14, Math.PI), jawMat);
      jaw.rotation.set(0, Math.PI / 2 * 0 , 0); jaw.rotation.y = s > 0 ? 0 : Math.PI; jaw.position.set(0, 0.07, 0); jaw.rotation.x = -Math.PI / 2 + s * 0.15;
      g.add(jaw);
    }
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
    led.position.set(0, 0.12, 0); led.name = "led"; g.add(led);
    return g;
  };

  const update = (dt: number, time: number) => {
    for (const d of doors.values()) {
      d.open += (d.target - d.open) * Math.min(1, dt * (d.kind === "garage" ? 2.2 : 5));
      if (d.kind === "garage") { d.pivot.position.y = d.baseY + d.open * (d.h + 0.2); d.pivot.rotation.y = 0; }
      else d.pivot.rotation.y = d.open * 1.75;
    }
    for (const l of lamps) {
      const f = l.flicker > 0 ? 1 - l.flicker * (Math.sin(time * 31 + l.x * 7) > 0.85 && Math.sin(time * 5 + l.z) > 0.2 ? 0.8 : 0) : 1;
      l.bulb.color.setHex(l.color).multiplyScalar(0.3 + 0.7 * f);
    }
  };

  return {
    root, groups, doors, hideDoors, car, chain, lamps, glow,
    setDoorState(id, open) { const d = doors.get(id); if (d) d.target = open ? 1 : 0; },
    update, makeItem, makeTrap,
    dispose() {
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
      Object.values(mats).forEach((m) => { m.map?.dispose(); m.normalMap?.dispose(); m.dispose(); });
      disposables.forEach((d) => d.dispose());
    },
  };
}
