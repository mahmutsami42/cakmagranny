// Single source of truth for the house: rooms, walls, doors, ramps, furniture, hiding spots,
// survivor-only passages, item spawn pools, spawn points and lights.
// The server uses it for collision/validation and the client uses it to build the 3D scene.
import { LEVEL_H } from "./constants";
import type { BonusId, ObjId } from "./protocol";

export type SurfaceId = "wood" | "creaky" | "glass" | "gravel" | "grass" | "soil" | "wet" | "tile" | "concrete" | "carpet";
export type WallStyle = "siding" | "wallpaper" | "concrete" | "wood";
export type FurnKind =
  | "sofa" | "armchair" | "table" | "coffee" | "bed" | "wardrobe" | "bookcase" | "desk" | "counter" | "fridge"
  | "shelf" | "crate" | "piano" | "washer" | "car" | "bench" | "fireplace" | "tub" | "sink" | "toilet" | "chute"
  | "barrel" | "boiler" | "clock" | "console" | "sideboard" | "cabinet" | "trunk" | "tree" | "rock" | "gardenbench" | "island" | "dresser";

export interface Rect { x0: number; z0: number; x1: number; z1: number }
export interface Collider extends Rect { y0: number; y1: number; opaque: boolean; door?: string; tag: "wall" | "furn" | "door" | "stair" }
export interface Opening { a: number; b: number; kind: "door" | "arch" | "exit"; id?: string; noisy?: boolean; locked?: boolean; h?: number }
export interface Door {
  id: string; level: number; axis: "x" | "z"; fixed: number; a: number; b: number;
  noisy: boolean; locked: boolean; kind: "door" | "front" | "garage"; collider: Collider; h: number;
}
export interface WallLine { level: number; axis: "x" | "z"; fixed: number; a: number; b: number; style: WallStyle }
export interface Room extends Rect { id: string; level: number; surface: SurfaceId; wall: WallStyle }
export interface Ramp extends Rect { id: string; axis: "x" | "z"; from: number; to: number; yA: number; yB: number }
export interface Furn extends Rect { id: string; kind: FurnKind; level: number; h: number }
export interface HideSpot {
  id: string; kind: "wardrobe" | "bed"; level: number; room: string;
  entry: { x: number; z: number }; inside: { x: number; z: number }; face: "x+" | "x-" | "z+" | "z-";
}
export interface Passage {
  id: string; kind: "crawl" | "chute" | "bookshelf"; twoWay: boolean; dur: number;
  a: { x: number; z: number; level: number }; b: { x: number; z: number; level: number };
}
export interface SpawnSpot { room: string; x: number; z: number; y: number }
export interface Lamp { x: number; y: number; z: number; level: number; color: number; intensity: number; flicker: number }
export interface Win { level: number; axis: "x" | "z"; fixed: number; c: number }

const T = 0.3;
export const levelBase = (level: number) => level * LEVEL_H;

const rooms: Room[] = [];
const R = (id: string, level: number, x0: number, z0: number, x1: number, z1: number, surface: SurfaceId, wall: WallStyle = "wallpaper") =>
  rooms.push({ id, level, x0, z0, x1, z1, surface, wall });

// ---- ROOMS ----
// Ground floor
R("living", 0, -14, 1, -5, 9, "wood");
R("study", 0, -14, -9, -5, 1, "wood");
R("hall", 0, -5, -1, 3, 9, "creaky");
R("kitchen", 0, -5, -9, 3, -1, "tile");
R("dining", 0, 3, 1, 8, 9, "wood");
R("corridor", 0, 3, -4, 8, 1, "creaky");
R("pantry", 0, 3, -9, 8, -4, "wood");
R("laundry", 0, 8, 1, 14, 9, "tile");
R("garage", 0, 8, -9, 14, 1, "concrete", "concrete");
R("shed", 0, -22, -13, -17, -10, "wood", "siding");
// Basement
R("workshop", -1, -14, -9, -5, 3, "concrete", "concrete");
R("hub", -1, -5, -9, 3, -3, "concrete", "concrete");
R("boiler", -1, -5, -3, 3, 3, "concrete", "concrete");
R("storage", -1, 3, -9, 8, 3, "concrete", "concrete");
// Upper floor
R("bed1", 1, -14, 1, -5, 9, "carpet");
R("bed2", 1, -14, -9, -5, 1, "carpet");
R("landing", 1, -5, -1, 3, 9, "creaky");
R("backhall", 1, -5, -9, 3, -1, "creaky");
R("bed3", 1, 3, 1, 8, 9, "carpet");
R("bath", 1, 3, -9, 8, 1, "tile");
R("servis", 1, 8, 1, 14, 9, "wood");
R("loft", 1, 8, -9, 14, 1, "wood");
// Attic
R("attic", 2, -14, -9, 3, -1, "creaky", "wood");

export const ROOMS: Room[] = rooms;

// ---- WALL LINES ----
type LineDef = [level: number, axis: "x" | "z", fixed: number, a: number, b: number, open: Opening[], style?: WallStyle];
// openings are widened by 10 cm per side so a 0.7 m wide player passes comfortably
const D = (a: number, b: number, extra: Partial<Opening> = {}): Opening => ({ a: a - 0.1, b: b + 0.1, kind: "door", ...extra });
const ARCH = (a: number, b: number): Opening => ({ a: a - 0.1, b: b + 0.1, kind: "arch" });

const LINES: LineDef[] = [
  // ground outer
  [0, "x", 9, -14, 14, [{ a: -2, b: 0, kind: "exit", id: "front", h: 2.6 }], "siding"],
  [0, "x", -9, -14, 14, [D(10, 11, { noisy: true })], "siding"],
  [0, "z", -14, -9, 9, [D(5, 6, { noisy: true })], "siding"],
  [0, "z", 14, -9, 9, [{ a: -6, b: -3, kind: "exit", id: "garage", h: 2.7 }], "siding"],
  // ground interior
  [0, "z", -5, -9, 9, [D(-4, -3), D(-0.6, 0.6, { locked: true }), ARCH(7.2, 8.8)]],
  [0, "x", 1, -14, -5, [D(-10, -9)]],
  [0, "x", 1, 3, 8, [D(5, 6)]],
  [0, "x", 1, 8, 14, [D(9, 10)]],
  [0, "x", -1, -5, 3, [ARCH(-2, 0)]],
  [0, "z", 3, -9, 9, [D(-6, -5), D(-3, -2), ARCH(-0.5, 0.5), D(4, 5)]],
  [0, "z", 8, -9, 9, [D(4, 5), D(-2, -1)]],
  [0, "x", -4, 3, 8, [D(5, 6, { noisy: true })]],
  // shed
  [0, "x", -10, -22, -17, [D(-20, -19, { id: "shed", noisy: true })], "siding"],
  [0, "x", -13, -22, -17, [], "siding"],
  [0, "z", -22, -13, -10, [], "siding"],
  [0, "z", -17, -13, -10, [], "siding"],
  // basement
  [-1, "x", 3, -14, 8, [], "concrete"],
  [-1, "x", -9, -14, 8, [], "concrete"],
  [-1, "z", -14, -9, 3, [], "concrete"],
  [-1, "z", 8, -9, 3, [], "concrete"],
  [-1, "z", -5, -9, 3, [D(-6, -5), D(-1, 0)], "concrete"],
  [-1, "z", 3, -9, 3, [D(-6, -5), D(0, 1)], "concrete"],
  [-1, "x", -3, -5, 3, [D(-1, 0, { noisy: true })], "concrete"],
  // upper outer
  [1, "x", 9, -14, 14, [], "siding"],
  [1, "x", -9, -14, 14, [], "siding"],
  [1, "z", -14, -9, 9, [], "siding"],
  [1, "z", 14, -9, 9, [], "siding"],
  // upper interior
  [1, "z", -5, -9, 9, [D(7.8, 8.7), D(-0.5, 0.6), D(-4, -3)]],
  [1, "x", 1, -14, -5, [D(-10, -9)]],
  [1, "x", 1, 3, 8, [D(5, 6)]],
  [1, "x", 1, 8, 14, [D(9, 10)]],
  [1, "x", -1, -5, 3, [ARCH(-2, 0)]],
  [1, "z", 3, -9, 9, [D(-3, -2), D(4, 5)]],
  [1, "z", 8, -9, 9, [D(4, 5), D(-3, -2)]],
  // attic
  [2, "x", -9, -14, 3, [], "wood"],
  [2, "x", -1, -14, 3, [], "wood"],
  [2, "z", -14, -9, -1, [], "wood"],
  [2, "z", 3, -9, -1, [], "wood"],
];

// ---- RAMPS ----
export const RAMPS: Ramp[] = [
  { id: "mainStairs", x0: -4.8, z0: 2, x1: -3.0, z1: 7, axis: "z", from: 7, to: 2, yA: 0, yB: LEVEL_H },
  { id: "serviceStairs", x0: 12.0, z0: 3, x1: 13.85, z1: 8, axis: "z", from: 8, to: 3, yA: 0, yB: LEVEL_H },
  { id: "atticStairs", x0: -1.4, z0: -6.5, x1: 0.4, z1: -2.2, axis: "z", from: -2.2, to: -6.5, yA: LEVEL_H, yB: 2 * LEVEL_H },
  { id: "basementStairs", x0: -3, z0: -8.8, x1: 2.5, z1: -7.2, axis: "x", from: 2.5, to: -3, yA: 0, yB: -LEVEL_H },
];

// ---- FURNITURE (collidable boxes) ----
const FURN: [FurnKind, number, number, number, number, number, number][] = [
  // kind, level, x0, z0, x1, z1, h
  ["sofa", 0, -11.5, 2.2, -8.5, 3.2, 0.85], ["armchair", 0, -7.5, 2, -6.3, 3.2, 0.85], ["coffee", 0, -11, 4, -9.5, 5.2, 0.45],
  ["fireplace", 0, -14, 2.5, -13.3, 4.3, 1.3], ["piano", 0, -13, 7.8, -10.5, 8.9, 1.3], ["wardrobe", 0, -9, 8.2, -7.4, 8.9, 2.1],
  ["desk", 0, -12, -8.5, -9.5, -7.3, 0.8], ["bookcase", 0, -9.2, -8.9, -7.2, -8.4, 2.3], ["bookcase", 0, -13.9, -6, -13.4, -2, 2.3],
  ["armchair", 0, -7.5, -1.5, -6.3, -0.3, 0.85],
  ["console", 0, 1, 8.3, 2.8, 8.9, 0.85], ["clock", 0, 1.2, -0.9, 1.9, -0.3, 2.1],
  ["counter", 0, -5, -2, -2.3, -1.2, 0.9], ["counter", 0, 0.3, -2, 3, -1.2, 0.9], ["island", 0, -2, -5.5, 0.5, -4.2, 0.95], ["fridge", 0, 2.1, -4.6, 2.9, -3.8, 1.9],
  ["table", 0, 4.5, 3.8, 6.5, 6.2, 0.8], ["sideboard", 0, 7.2, 6, 7.9, 8.5, 0.9], ["cabinet", 0, 3.2, 6.5, 3.8, 8.5, 1.9],
  ["shelf", 0, 3.3, -8.9, 6, -8.4, 2], ["shelf", 0, 7.2, -7, 7.8, -5, 2], ["barrel", 0, 3.3, -7.5, 4.2, -6.8, 1],
  ["washer", 0, 8.2, 7.2, 9.2, 8.2, 1], ["washer", 0, 9.3, 7.2, 10.3, 8.2, 1], ["counter", 0, 10.5, 8.3, 12, 8.9, 0.9], ["shelf", 0, 8.2, 5.6, 8.6, 7, 1.8],
  ["car", 0, 9.4, -5.5, 13, -3.5, 1.4], ["bench", 0, 8.3, -8.8, 8.9, -6, 0.9], ["shelf", 0, 13.3, -8.9, 13.8, -7, 1.8],
  ["bench", 0, -21.8, -12.9, -20.5, -12.2, 0.9], ["crate", 0, -18.4, -12.9, -17.4, -12.1, 0.8],
  ["gardenbench", 0, -8, 13, -6.5, 13.6, 0.5], ["rock", 0, 16, 12, 17.2, 13.2, 1.1],
  // basement
  ["bench", -1, -13.5, -8.6, -10.5, -7.6, 0.95], ["shelf", -1, -13.8, -5, -13.2, -1, 1.9], ["crate", -1, -8, 1.5, -6.5, 2.8, 1.2], ["boiler", -1, -8.5, -8.5, -7.8, -7.8, 1.5],
  ["crate", -1, -4.8, -4.4, -3.9, -3.5, 1], ["barrel", -1, 1.8, -4.4, 2.7, -3.6, 1],
  ["boiler", -1, -4.7, 1.2, -3, 2.8, 2],
  ["shelf", -1, 7.2, -3, 7.8, 1, 2], ["crate", -1, 3.3, 1.8, 4.5, 2.8, 1], ["crate", -1, 5, -2.5, 6.2, -1.5, 0.8], ["crate", -1, 3.3, -8.6, 4.3, -7.4, 1.4],
  // upper
  ["bed", 1, -13.9, 5.5, -11.4, 8.9, 0.6], ["wardrobe", 1, -9.5, 8.2, -7.5, 8.9, 2.1], ["dresser", 1, -13.9, 2, -13.2, 4, 0.9], ["console", 1, -11.3, 8.3, -10.7, 8.9, 0.5],
  ["bed", 1, -13.9, -8.9, -11.4, -6, 0.6], ["wardrobe", 1, -8.5, -8.9, -6.8, -8.2, 2.1], ["desk", 1, -13.9, -3, -13.2, -0.5, 0.8],
  ["bed", 1, 3.2, 7.4, 5.8, 8.9, 0.6], ["wardrobe", 1, 7.1, 1.3, 7.8, 3.1, 2.1], ["console", 1, 6, 8.3, 6.6, 8.9, 0.5],
  ["tub", 1, 3.2, -8.9, 4.2, -6.2, 0.6], ["sink", 1, 5, -8.9, 6.2, -8.3, 0.9], ["toilet", 1, 7, -8.9, 7.8, -8.2, 0.5], ["chute", 1, 7.4, -6.8, 7.9, -5.8, 1.1],
  ["console", 1, 1, 8.3, 2.8, 8.9, 0.85], ["bookcase", 1, -4.9, -8.5, -4.4, -5, 2], ["cabinet", 1, 2.3, -8.5, 2.9, -6.5, 1.2],
  ["trunk", 1, 8.3, -8.8, 9.5, -7.5, 0.7], ["crate", 1, 12, -8.8, 13.5, -7.6, 1], ["sofa", 1, 10.5, -0.9, 13, 0, 0.8], ["shelf", 1, 13.3, -6, 13.8, -2, 1.9],
  ["crate", 1, 8.3, 6.5, 9.2, 8.5, 1], ["shelf", 1, 8.2, 1.5, 8.6, 3.5, 1.8],
  // attic
  ["trunk", 2, -12.5, -5.5, -11, -4.2, 0.7], ["wardrobe", 2, -13.8, -8.9, -12.2, -8.2, 2], ["crate", 2, -8, -8.8, -6.2, -7.5, 1.2],
  ["table", 2, -3.5, -3, -2.2, -2, 0.8], ["crate", 2, -13.6, -2.8, -12.4, -1.6, 0.9],
];
export const FURNITURE: Furn[] = FURN.map(([kind, level, x0, z0, x1, z1, h], i) => ({ id: `f${i}`, kind, level, x0, z0, x1, z1, h }));

export const HIDE_SPOTS: HideSpot[] = [
  { id: "w_living", kind: "wardrobe", level: 0, room: "living", entry: { x: -8.2, z: 7.5 }, inside: { x: -8.2, z: 8.55 }, face: "z-" },
  { id: "w_bed1", kind: "wardrobe", level: 1, room: "bed1", entry: { x: -8.5, z: 7.5 }, inside: { x: -8.5, z: 8.55 }, face: "z-" },
  { id: "b_bed1", kind: "bed", level: 1, room: "bed1", entry: { x: -10.7, z: 7.2 }, inside: { x: -12.65, z: 7.2 }, face: "x+" },
  { id: "w_bed2", kind: "wardrobe", level: 1, room: "bed2", entry: { x: -7.65, z: -7.5 }, inside: { x: -7.65, z: -8.55 }, face: "z+" },
  { id: "b_bed2", kind: "bed", level: 1, room: "bed2", entry: { x: -10.7, z: -7.4 }, inside: { x: -12.65, z: -7.4 }, face: "x+" },
  { id: "b_bed3", kind: "bed", level: 1, room: "bed3", entry: { x: 4.5, z: 6.7 }, inside: { x: 4.5, z: 8.15 }, face: "z-" },
  { id: "w_bed3", kind: "wardrobe", level: 1, room: "bed3", entry: { x: 6.3, z: 2.2 }, inside: { x: 7.45, z: 2.2 }, face: "x-" },
  { id: "w_attic", kind: "wardrobe", level: 2, room: "attic", entry: { x: -13, z: -7.4 }, inside: { x: -13, z: -8.55 }, face: "z+" },
];

export const PASSAGES: Passage[] = [
  { id: "crawl", kind: "crawl", twoWay: true, dur: 2.5, a: { x: 6.8, z: -7.6, level: 0 }, b: { x: 6.8, z: -7.7, level: -1 } },
  { id: "chute", kind: "chute", twoWay: false, dur: 1.6, a: { x: 6.8, z: -6.3, level: 1 }, b: { x: 0.6, z: 1.6, level: -1 } },
  { id: "bookshelf", kind: "bookshelf", twoWay: true, dur: 2.2, a: { x: -8.2, z: -7.8, level: 0 }, b: { x: -9.5, z: -7.4, level: 2 } },
];

const S = (room: string, x: number, z: number, y: number): SpawnSpot => ({ room, x, z, y });
export const ITEM_POOLS: Record<ObjId, SpawnSpot[]> = {
  frontKey: [S("study", -10.7, -7.9, 0.9), S("kitchen", -0.75, -4.85, 1.0), S("attic", -11.7, -4.8, 7.15), S("workshop", -12, -8.1, -2.2), S("dining", 7.55, 7.2, 0.95), S("bed2", -13.5, -1.8, 4.05)],
  carKey: [S("bed1", -13.5, 3, 4.15), S("bath", 5.6, -8.6, 4.15), S("living", -11.7, 8.5, 1.35), S("loft", 8.9, -8.1, 3.95), S("pantry", 4.6, -8.65, 1.15), S("bed3", 6.3, 8.6, 3.75)],
  boltCutters: [S("garage", 8.6, -7.4, 0.95), S("shed", -21.1, -12.5, 0.95), S("storage", 5.6, -2, -2.35), S("laundry", 11.2, 8.6, 0.95), S("workshop", -13.5, -3, -1.9)],
  fuelCan: [S("shed", -19.5, -11.6, 0.1), S("garage", 12.7, -7.8, 0.1), S("laundry", 10.5, 2.6, 0.1), S("storage", 4.5, -4.5, -3.1), S("hub", 1.3, -5.2, -3.1), S("loft", 11, -6, 3.3)],
};
export const BONUS_SPOTS: SpawnSpot[] = [
  S("hall", 1.9, 8.6, 0.9), S("kitchen", -3.5, -1.6, 0.95), S("dining", 5.5, 5, 0.85), S("attic", -7.1, -8.1, 7.7), S("garage", 9.7, -4.5, 1.45),
  S("loft", 11.7, -0.5, 4.0), S("boiler", -1, 2.5, -3.1), S("workshop", -7.2, 2.2, -1.9), S("shed", -18, -11.5, 0.1), S("pantry", 7.5, -6, 1.1),
  S("laundry", 8.7, 7.7, 1.05), S("living", -10.2, 4.6, 0.5), S("landing", 1.9, 8.6, 4.1),
];

export const SURVIVOR_SPAWNS = [
  { x: -12, z: 15 }, { x: 12, z: 15 }, { x: -20, z: 6 }, { x: 20, z: 10 }, { x: 0, z: -14 }, { x: -8, z: -14 }, { x: 18, z: -12 }, { x: -20, z: -4 },
];
export const RESPAWN_EXTRA = [{ x: -8, z: 5.8 }, { x: 5.5, z: 2.2 }];
export const HUNTER_SPAWNS = [{ x: -1, z: 5 }, { x: 1.2, z: -6.5 }];

export const LAMPS: Lamp[] = [
  { x: -1, y: 2.6, z: 4, level: 0, color: 0xffc27a, intensity: 6, flicker: 0.4 },
  { x: -9.5, y: 2.4, z: 5, level: 0, color: 0xffb060, intensity: 4, flicker: 0 },
  { x: -9.5, y: 2.4, z: -4, level: 0, color: 0xffd9a0, intensity: 4, flicker: 0.2 },
  { x: -1, y: 2.5, z: -5, level: 0, color: 0xfff0c0, intensity: 5, flicker: 0.6 },
  { x: 5.5, y: 2.5, z: 5, level: 0, color: 0xffb870, intensity: 4, flicker: 0 },
  { x: 5.5, y: 2.5, z: -6, level: 0, color: 0xe8e0a0, intensity: 3, flicker: 0.5 },
  { x: 11, y: 2.7, z: 5, level: 0, color: 0xd0e8ff, intensity: 4, flicker: 0.3 },
  { x: 11, y: 2.8, z: -4, level: 0, color: 0xc8e0ff, intensity: 5, flicker: 0.7 },
  { x: -9, y: 2.5, z: -4, level: -1, color: 0xffa860, intensity: 4, flicker: 0.5 },
  { x: -1, y: 2.5, z: -6, level: -1, color: 0xff9050, intensity: 4, flicker: 0.8 },
  { x: -1, y: 2.5, z: 0, level: -1, color: 0xffa060, intensity: 4, flicker: 0.3 },
  { x: 5.5, y: 2.5, z: -3, level: -1, color: 0xffb070, intensity: 3, flicker: 0.4 },
  { x: -9.5, y: 2.5, z: 5, level: 1, color: 0xffc080, intensity: 3.5, flicker: 0 },
  { x: -9.5, y: 2.5, z: -4, level: 1, color: 0xffc080, intensity: 3.5, flicker: 0.3 },
  { x: -1, y: 2.5, z: 4, level: 1, color: 0xffd090, intensity: 4.5, flicker: 0.5 },
  { x: -1, y: 2.5, z: -5, level: 1, color: 0xffd0a0, intensity: 3.5, flicker: 0.2 },
  { x: 5.5, y: 2.5, z: 5, level: 1, color: 0xffc080, intensity: 3.5, flicker: 0 },
  { x: 5.5, y: 2.5, z: -4, level: 1, color: 0xe0f0ff, intensity: 3.5, flicker: 0.6 },
  { x: 11, y: 2.5, z: 5, level: 1, color: 0xffc890, intensity: 3.5, flicker: 0 },
  { x: 11, y: 2.5, z: -4, level: 1, color: 0xffc890, intensity: 3, flicker: 0.4 },
  { x: -6, y: 2.4, z: -5, level: 2, color: 0xffb870, intensity: 3.5, flicker: 0.6 },
  { x: -10, y: 2.4, z: -5, level: 2, color: 0xffb870, intensity: 3, flicker: 0.2 },
  { x: -19.5, y: 2.2, z: -11.5, level: 0, color: 0xffcc88, intensity: 2.5, flicker: 0.5 },
  { x: -1, y: 3.0, z: 12, level: 0, color: 0x9ab8ff, intensity: 5, flicker: 0.1 },
  { x: 8, y: 3.0, z: -12, level: 0, color: 0x9ab8ff, intensity: 4, flicker: 0 },
];

// ---- DERIVED GEOMETRY ----
export const DOORS: Door[] = [];
export const WALLS: WallLine[] = [];
export const OPENINGS: { level: number; axis: "x" | "z"; fixed: number; a: number; b: number; h: number }[] = [];
export const COLLIDERS: Collider[] = [];

let doorN = 0;
for (const [level, axis, fixed, a, b, open, style] of LINES) {
  const base = levelBase(level);
  const sorted = [...open].sort((p, q) => p.a - q.a);
  const wallStyle: WallStyle = style ?? rooms.find((r) => r.level === level)?.wall ?? "wallpaper";
  WALLS.push({ level, axis, fixed, a, b, style: wallStyle });
  const mk = (s0: number, s1: number): Rect =>
    axis === "x" ? { x0: s0, x1: s1, z0: fixed - T / 2, z1: fixed + T / 2 } : { z0: s0, z1: s1, x0: fixed - T / 2, x1: fixed + T / 2 };
  let cur = a - T / 2;
  const addWall = (s0: number, s1: number) => {
    if (s1 - s0 > 0.01) COLLIDERS.push({ ...mk(s0, s1), y0: base, y1: base + 3.1, opaque: true, tag: "wall" });
  };
  for (const o of sorted) {
    addWall(cur, o.a);
    cur = o.b;
    const h = o.h ?? 2.2;
    OPENINGS.push({ level, axis, fixed, a: o.a, b: o.b, h });
    if (o.kind !== "arch") {
      const id = o.id ?? `d${++doorN}`;
      const th = 0.14;
      const r: Rect = axis === "x" ? { x0: o.a, x1: o.b, z0: fixed - th / 2, z1: fixed + th / 2 } : { z0: o.a, z1: o.b, x0: fixed - th / 2, x1: fixed + th / 2 };
      const collider: Collider = { ...r, y0: base, y1: base + h, opaque: true, door: id, tag: "door" };
      COLLIDERS.push(collider);
      DOORS.push({
        id, level, axis, fixed, a: o.a, b: o.b, noisy: !!o.noisy, locked: !!o.locked,
        kind: o.id === "front" ? "front" : o.id === "garage" ? "garage" : "door", collider, h,
      });
    }
  }
  addWall(cur, b + T / 2);
}

// ramp walls
for (const r of RAMPS) {
  const lowY = Math.min(r.yA, r.yB);
  const highY = Math.max(r.yA, r.yB);
  const lowEnd = r.yA < r.yB ? r.from : r.to;
  const highEnd = r.yA < r.yB ? r.to : r.from;
  const dir = Math.sign(highEnd - lowEnd);
  const cStart = lowEnd + dir * 1.0 / ((highY - lowY) / Math.abs(highEnd - lowEnd));
  const lo = Math.min(cStart, highEnd), hi = Math.max(cStart, highEnd);
  const s = 0.2;
  const push = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) =>
    COLLIDERS.push({ x0, z0, x1, z1, y0, y1, opaque: false, tag: "stair" });
  if (r.axis === "z") {
    push(r.x0 - s, lo, r.x0, hi, lowY, highY + 1.2);
    push(r.x1, lo, r.x1 + s, hi, lowY, highY + 1.2);
    push(r.x0 - s, lowEnd < highEnd ? lowEnd - s : lowEnd, r.x1 + s, lowEnd < highEnd ? lowEnd : lowEnd + s, highY, highY + 1.2);
  } else {
    push(lo, r.z0 - s, hi, r.z0, lowY, highY + 1.2);
    push(lo, r.z1, hi, r.z1 + s, lowY, highY + 1.2);
    push(lowEnd < highEnd ? lowEnd - s : lowEnd, r.z0 - s, lowEnd < highEnd ? lowEnd : lowEnd + s, r.z1 + s, highY, highY + 1.2);
  }
}

for (const f of FURNITURE) {
  const base = levelBase(f.level);
  COLLIDERS.push({ x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1, y0: base, y1: base + f.h, opaque: f.h >= 1.8, tag: "furn" });
}

// windows (visual only) along outer walls
export const WINDOWS: Win[] = [];
for (const w of WALLS) {
  if (w.style !== "siding") continue;
  const isOuter = w.level <= 1 && Math.abs(w.b - w.a) >= 18;
  if (!isOuter) continue;
  for (let c = w.a + 2.5; c < w.b - 1.5; c += 4.5) {
    const blocked = OPENINGS.some((o) => o.level === w.level && o.axis === w.axis && o.fixed === w.fixed && c > o.a - 1.6 && c < o.b + 1.6);
    if (!blocked) WINDOWS.push({ level: w.level, axis: w.axis, fixed: w.fixed, c });
  }
}

export const GLASS_ZONES: (Rect & { level: number })[] = [
  { level: 0, x0: -9, z0: -5, x1: -6.5, z1: -2.8 },
  { level: 0, x0: 4, z0: 6.5, x1: 6.8, z1: 8.5 },
  { level: 1, x0: -4.5, z0: -8, x1: -2.5, z1: -6 },
];
export const OUTDOOR_ZONES: { surface: SurfaceId; x0: number; z0: number; x1: number; z1: number }[] = [
  { surface: "wood", x0: -3, z0: 9, x1: 1, z1: 11.5 },
  { surface: "gravel", x0: -2.4, z0: 11.5, x1: 0.4, z1: 22 },
  { surface: "gravel", x0: 14, z0: -7, x1: 24, z1: -2 },
  { surface: "soil", x0: -12, z0: -13, x1: 0, z1: -9 },
  { surface: "soil", x0: 8, z0: 9, x1: 14, z1: 13 },
  { surface: "wet", x0: -8, z0: 12, x1: -4, z1: 15.5 },
  { surface: "wet", x0: 16, z0: 2, x1: 20, z1: 6 },
];

export const BOUNDS = { x0: -24, x1: 24, z0: -18, z1: 18 };
export const HOUSE_FOOTPRINT: Rect = { x0: -14, z0: -9, x1: 14, z1: 9 };

export const inRect = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;

export function roomAt(x: number, z: number, level: number): Room | null {
  for (const r of rooms) if (r.level === level && inRect(r, x, z)) return r;
  return null;
}
export const levelOf = (y: number) => Math.round(y / LEVEL_H);

export function isIndoors(x: number, z: number, y: number): boolean {
  return !!roomAt(x, z, levelOf(y));
}
