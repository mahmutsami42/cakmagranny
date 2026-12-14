// Procedural PBR texture set (colour + normal maps generated at runtime). Replace any entry with real
// licensed textures by listing files in public/assets/manifest.json -> "textures": { "planks": {"map": "textures/planks_diff.jpg", "normal": "textures/planks_nor.jpg"} }
import * as THREE from "three";
import type { Quality } from "../settings";
import { getManifest } from "./assets";

export type MatKey =
  | "planks" | "siding" | "wallpaper" | "plaster" | "concrete" | "tile" | "grass" | "gravel" | "soil"
  | "metal" | "fabric" | "bark" | "roof" | "carpet" | "dark";

let seed = 1234;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
type Ctx = CanvasRenderingContext2D;

function speckle(c: Ctx, s: number, count: number, alpha: number, light = false) {
  for (let i = 0; i < count; i++) {
    const v = light ? 200 + rnd() * 55 : rnd() * 60;
    c.fillStyle = `rgba(${v},${v},${v},${alpha * rnd()})`;
    c.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}
function stains(c: Ctx, s: number, n: number, col = "20,14,8", a = 0.35) {
  for (let i = 0; i < n; i++) {
    const x = rnd() * s, y = rnd() * s, r = s * (0.05 + rnd() * 0.18);
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${col},${a * rnd()})`); g.addColorStop(1, `rgba(${col},0)`);
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

const painters: Record<MatKey, (c: Ctx, s: number) => void> = {
  planks(c, s) {
    c.fillStyle = "#5a4230"; c.fillRect(0, 0, s, s);
    const n = 6, h = s / n;
    for (let i = 0; i < n; i++) {
      const sh = 70 + rnd() * 40;
      c.fillStyle = `rgb(${sh + 20},${sh - 5},${sh - 30})`; c.fillRect(0, i * h, s, h - 2);
      for (let g = 0; g < 14; g++) { c.strokeStyle = `rgba(30,18,8,${0.15 + rnd() * 0.25})`; c.beginPath(); const y = i * h + rnd() * h; c.moveTo(0, y); c.bezierCurveTo(s * 0.3, y + rnd() * 4 - 2, s * 0.6, y + rnd() * 4 - 2, s, y); c.stroke(); }
      c.fillStyle = "rgba(10,6,3,0.85)"; c.fillRect(0, (i + 1) * h - 2, s, 2);
      c.fillStyle = "rgba(10,6,3,0.7)"; c.fillRect(rnd() * s, i * h, 2, h);
    }
    stains(c, s, 6); speckle(c, s, s * 6, 0.4);
  },
  siding(c, s) {
    c.fillStyle = "#4f5750"; c.fillRect(0, 0, s, s);
    const n = 8, h = s / n;
    for (let i = 0; i < n; i++) {
      const v = 60 + rnd() * 30; c.fillStyle = `rgb(${v},${v + 8},${v + 2})`; c.fillRect(0, i * h, s, h - 3);
      c.fillStyle = "rgba(0,0,0,0.65)"; c.fillRect(0, (i + 1) * h - 3, s, 3);
      for (let g = 0; g < 10; g++) { c.strokeStyle = `rgba(20,25,20,${0.2 + rnd() * 0.2})`; c.beginPath(); const y = i * h + rnd() * h; c.moveTo(0, y); c.lineTo(s, y + rnd() * 3); c.stroke(); }
    }
    stains(c, s, 10, "10,25,10", 0.35); speckle(c, s, s * 8, 0.35);
  },
  wallpaper(c, s) {
    c.fillStyle = "#6b5b49"; c.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += s / 8) { c.fillStyle = "rgba(95,78,58,0.55)"; c.fillRect(x, 0, s / 16, s); }
    for (let y = 0; y < s; y += s / 8) for (let x = 0; x < s; x += s / 8) { c.fillStyle = "rgba(60,40,30,0.4)"; c.beginPath(); c.arc(x + s / 16, y + s / 16, s / 60, 0, 7); c.fill(); }
    stains(c, s, 12, "25,15,8", 0.45);
    for (let i = 0; i < 5; i++) { c.fillStyle = "rgba(190,175,150,0.35)"; const x = rnd() * s, y = rnd() * s; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 30 * rnd() + 10, y + 5); c.lineTo(x + 8, y + 40 * rnd() + 10); c.fill(); }
    speckle(c, s, s * 5, 0.3);
  },
  plaster(c, s) { c.fillStyle = "#7a766d"; c.fillRect(0, 0, s, s); stains(c, s, 14, "30,25,20", 0.4); speckle(c, s, s * 10, 0.4); speckle(c, s, s * 3, 0.3, true); },
  concrete(c, s) {
    c.fillStyle = "#585a5c"; c.fillRect(0, 0, s, s); stains(c, s, 16, "15,18,20", 0.4); speckle(c, s, s * 12, 0.45); speckle(c, s, s * 4, 0.25, true);
    c.strokeStyle = "rgba(10,10,10,0.5)"; c.beginPath(); c.moveTo(rnd() * s, 0); for (let i = 1; i < 8; i++) c.lineTo(rnd() * s, (i * s) / 8); c.stroke();
  },
  tile(c, s) {
    c.fillStyle = "#2f2e2b"; c.fillRect(0, 0, s, s); const n = 4, t = s / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = 150 + rnd() * 30; c.fillStyle = `rgb(${v},${v - 4},${v - 14})`; c.fillRect(x * t + 2, y * t + 2, t - 4, t - 4); }
    stains(c, s, 12, "40,30,15", 0.4); speckle(c, s, s * 4, 0.3);
  },
  grass(c, s) {
    c.fillStyle = "#1c2f1f"; c.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 14; i++) { const g = 40 + rnd() * 60; c.strokeStyle = `rgba(${g * 0.5},${g},${g * 0.4},0.7)`; const x = rnd() * s, y = rnd() * s; c.beginPath(); c.moveTo(x, y); c.lineTo(x + rnd() * 4 - 2, y - 3 - rnd() * 6); c.stroke(); }
    stains(c, s, 8, "10,10,5", 0.4);
  },
  gravel(c, s) {
    c.fillStyle = "#4a4640"; c.fillRect(0, 0, s, s);
    for (let i = 0; i < s * 2; i++) { const v = 60 + rnd() * 90; c.fillStyle = `rgb(${v},${v - 4},${v - 10})`; c.beginPath(); c.ellipse(rnd() * s, rnd() * s, 1.5 + rnd() * 4, 1 + rnd() * 3, rnd() * 3, 0, 7); c.fill(); }
  },
  soil(c, s) { c.fillStyle = "#2a1f17"; c.fillRect(0, 0, s, s); stains(c, s, 30, "70,50,30", 0.3); speckle(c, s, s * 14, 0.5); },
  metal(c, s) {
    c.fillStyle = "#4b4e52"; c.fillRect(0, 0, s, s);
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(${120 + rnd() * 60},${50 + rnd() * 30},20,${0.15 + rnd() * 0.3})`; c.beginPath(); c.ellipse(rnd() * s, rnd() * s, 5 + rnd() * 30, 3 + rnd() * 20, rnd() * 3, 0, 7); c.fill(); }
    speckle(c, s, s * 8, 0.4);
  },
  fabric(c, s) {
    c.fillStyle = "#5b3b3d"; c.fillRect(0, 0, s, s);
    for (let i = 0; i < s; i += 3) { c.fillStyle = "rgba(0,0,0,0.12)"; c.fillRect(i, 0, 1, s); c.fillRect(0, i, s, 1); }
    stains(c, s, 8, "15,8,8", 0.4); speckle(c, s, s * 6, 0.3);
  },
  bark(c, s) {
    c.fillStyle = "#2a2118"; c.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(${10 + rnd() * 30},${8 + rnd() * 20},5,0.6)`; c.fillRect(rnd() * s, 0, 2 + rnd() * 5, s); }
    speckle(c, s, s * 4, 0.4);
  },
  roof(c, s) {
    c.fillStyle = "#26262a"; c.fillRect(0, 0, s, s); const n = 8, h = s / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < 6; x++) { const v = 30 + rnd() * 25; c.fillStyle = `rgb(${v},${v},${v + 6})`; const w = s / 6; c.fillRect(x * w + (y % 2) * (w / 2), y * h, w - 2, h - 2); }
    stains(c, s, 10, "5,20,5", 0.3);
  },
  carpet(c, s) { c.fillStyle = "#3f2a30"; c.fillRect(0, 0, s, s); speckle(c, s, s * 16, 0.35); speckle(c, s, s * 6, 0.2, true); stains(c, s, 10, "10,5,5", 0.4); },
  dark(c, s) { c.fillStyle = "#1d1d20"; c.fillRect(0, 0, s, s); speckle(c, s, s * 4, 0.3); },
};

const rough: Record<MatKey, number> = {
  planks: 0.82, siding: 0.9, wallpaper: 0.95, plaster: 0.95, concrete: 0.92, tile: 0.4, grass: 1, gravel: 0.95, soil: 1,
  metal: 0.55, fabric: 1, bark: 1, roof: 0.85, carpet: 1, dark: 0.7,
};
const metalness: Partial<Record<MatKey, number>> = { metal: 0.6 };
const normalStrength: Record<MatKey, number> = {
  planks: 2.2, siding: 2.4, wallpaper: 0.8, plaster: 1.2, concrete: 1.6, tile: 1.8, grass: 1.5, gravel: 3, soil: 2, metal: 1.2, fabric: 1.4, bark: 3, roof: 2, carpet: 1.2, dark: 0.5,
};

function normalFrom(src: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const s = src.width;
  const out = document.createElement("canvas"); out.width = out.height = s;
  const sctx = src.getContext("2d")!; const octx = out.getContext("2d")!;
  const d = sctx.getImageData(0, 0, s, s).data;
  const o = octx.createImageData(s, s);
  const h = (x: number, y: number) => { const i = (((y + s) % s) * s + ((x + s) % s)) * 4; return (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255; };
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    const i = (y * s + x) * 4;
    o.data[i] = (-dx / l * 0.5 + 0.5) * 255; o.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; o.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; o.data[i + 3] = 255;
  }
  octx.putImageData(o, 0, 0);
  return out;
}

export function createMaterials(quality: Quality, anisotropy: number): Record<MatKey, THREE.MeshStandardMaterial> {
  const size = quality === "low" ? 128 : quality === "medium" ? 256 : 512;
  const mats = {} as Record<MatKey, THREE.MeshStandardMaterial>;
  seed = 1234;
  for (const key of Object.keys(painters) as MatKey[]) {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = size;
    painters[key](canvas.getContext("2d")!, size);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = anisotropy;
    const m = new THREE.MeshStandardMaterial({ map, roughness: rough[key], metalness: metalness[key] ?? 0, vertexColors: true });
    if (quality !== "low") {
      const nm = new THREE.CanvasTexture(normalFrom(canvas, normalStrength[key]));
      nm.wrapS = nm.wrapT = THREE.RepeatWrapping; nm.anisotropy = anisotropy;
      m.normalMap = nm; m.normalScale = new THREE.Vector2(0.9, 0.9);
    }
    // optional licensed texture override (see public/assets/README.md)
    const ov = getManifest().textures[key];
    const loader = new THREE.TextureLoader();
    const wrap = (t: THREE.Texture) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = anisotropy; return t; };
    if (ov?.map) loader.load(`/assets/${ov.map}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; m.map = wrap(t); m.needsUpdate = true; }, undefined, () => { /* keep procedural */ });
    if (ov?.normal) loader.load(`/assets/${ov.normal}`, (t) => { m.normalMap = wrap(t); m.needsUpdate = true; }, undefined, () => { /* keep procedural */ });
    mats[key] = m;
  }
  return mats;
}

/** Sepia "old photograph" canvas textures for wall decorations. */
export function createPhotoTextures(count: number): THREE.CanvasTexture[] {
  const out: THREE.CanvasTexture[] = [];
  for (let i = 0; i < count; i++) {
    const c = document.createElement("canvas"); c.width = 128; c.height = 160;
    const g = c.getContext("2d")!;
    g.fillStyle = "#8c7a5a"; g.fillRect(0, 0, 128, 160);
    const grd = g.createRadialGradient(64, 70, 10, 64, 80, 90); grd.addColorStop(0, "rgba(255,240,200,0.35)"); grd.addColorStop(1, "rgba(20,10,0,0.7)");
    g.fillStyle = grd; g.fillRect(0, 0, 128, 160);
    g.fillStyle = "rgba(30,20,10,0.85)";
    const n = 1 + (i % 3);
    for (let p = 0; p < n; p++) {
      const cx = 64 + (p - (n - 1) / 2) * 38;
      g.beginPath(); g.arc(cx, 62, 13, 0, 7); g.fill();
      g.fillRect(cx - 17, 78, 34, 70);
    }
    stains(g, 128, 4, "40,20,5", 0.4);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; out.push(t);
  }
  return out;
}

export function createGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.3, "rgba(255,255,255,0.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function createStainTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 9; i++) {
    const x = 64 + (rnd() - 0.5) * 50, y = 64 + (rnd() - 0.5) * 50, r = 10 + rnd() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, "rgba(20,5,5,0.8)"); gr.addColorStop(1, "rgba(20,5,5,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}
