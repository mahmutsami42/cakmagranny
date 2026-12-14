// Character avatars. The game logic only talks to the `Avatar` interface, so the procedural
// fallback below can be replaced by a rigged GLB (see createGlbAvatar + public/assets/manifest.json).
import * as THREE from "three";
import type { Role } from "@/shared/protocol";

export interface AvatarState {
  mv: 0 | 1 | 2; // idle / walk / stealth
  act: string; // attack | door | pickup | trap | stun | blind | work | use | hit | ''
  actT: number;
  fade: number;
  frozen: boolean;
  blind: boolean;
  hiding: "" | "in" | "out";
}
export interface Avatar {
  object: THREE.Group;
  update(dt: number, s: AvatarState): void;
  dispose(): void;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (x: number) => Math.sin(Math.min(1, Math.max(0, x)) * Math.PI);

export function createProceduralAvatar(role: Role, tint: number): Avatar {
  const hunter = role === "hunter";
  const root = new THREE.Group();
  const mats: THREE.MeshStandardMaterial[] = [];
  const mat = (color: number, rough = 0.8, emissive = 0) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.05, transparent: true, emissive, emissiveIntensity: emissive ? 1.5 : 0 });
    mats.push(m); return m;
  };
  const coat = mat(hunter ? 0x1a1618 : tint, 0.9);
  const pants = mat(hunter ? 0x111012 : 0x2b3042, 0.9);
  const skin = mat(hunter ? 0xd8d2c4 : 0xc99a7a, 0.7);
  const geos: THREE.BufferGeometry[] = [];
  const part = (geo: THREE.BufferGeometry, m: THREE.Material, y = 0) => { geos.push(geo); const o = new THREE.Mesh(geo, m); o.position.y = y; o.castShadow = true; return o; };
  const S = hunter ? 1.12 : 1;
  const body = new THREE.Group(); body.scale.setScalar(S); body.rotation.y = Math.PI; root.add(body); // model faces +z; world forward is -z
  const pelvis = new THREE.Group(); pelvis.position.y = 0.9; body.add(pelvis);
  const legs: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(s * 0.12, 0, 0);
    leg.add(part(new THREE.CylinderGeometry(0.075, 0.065, 0.88, 8), pants, -0.44));
    pelvis.add(leg); legs.push(leg);
  }
  const torso = new THREE.Group(); pelvis.add(torso);
  torso.add(part(new THREE.BoxGeometry(hunter ? 0.52 : 0.46, 0.62, 0.26), coat, 0.33));
  if (hunter) { const skirt = part(new THREE.CylinderGeometry(0.26, 0.4, 0.7, 10), coat, -0.15); torso.add(skirt); }
  const head = new THREE.Group(); head.position.y = 0.72; torso.add(head);
  head.add(part(new THREE.SphereGeometry(0.13, 12, 10), skin, 0.1));
  if (hunter) {
    const hood = part(new THREE.ConeGeometry(0.19, 0.4, 10), coat, 0.2); head.add(hood);
    const mask = part(new THREE.BoxGeometry(0.2, 0.22, 0.05), mat(0xe8e4d8, 0.5), 0.09); mask.position.z = 0.11; head.add(mask);
    for (const s of [-1, 1]) { const eye = part(new THREE.SphereGeometry(0.02, 6, 6), mat(0x330000, 0.5, 0xff2200), 0.12); eye.position.set(s * 0.05, 0.12, 0.14); head.add(eye); }
  } else {
    const hair = part(new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(0x2a1d14), 0.12); head.add(hair);
  }
  const arms: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(s * (hunter ? 0.33 : 0.29), 0.58, 0);
    arm.add(part(new THREE.CylinderGeometry(0.06, 0.05, hunter ? 0.78 : 0.66, 8), coat, hunter ? -0.37 : -0.31));
    arm.add(part(new THREE.SphereGeometry(0.055, 8, 6), skin, hunter ? -0.78 : -0.66));
    torso.add(arm); arms.push(arm);
  }
  if (hunter) { const claw = part(new THREE.BoxGeometry(0.04, 0.4, 0.04), mat(0x777777, 0.4), -0.98); arms[1].add(claw); claw.rotation.x = -0.4; }

  let phase = 0, walkW = 0, sneakW = 0, hideT = 0, lastHide = "";
  return {
    object: root,
    update(dt, s) {
      walkW = lerp(walkW, s.mv === 1 ? 1 : 0, Math.min(1, dt * 9));
      sneakW = lerp(sneakW, s.mv === 2 ? 1 : 0, Math.min(1, dt * 9));
      phase += dt * (walkW * 8.5 + sneakW * 4.5);
      const swing = Math.sin(phase) * (0.75 * walkW + 0.35 * sneakW);
      const idle = Math.sin(performance.now() / 900) * 0.02;
      const crouch = sneakW * 0.2;
      let crouchAct = 0, lean = 0.28 * sneakW + 0.05 * walkW, armR = 0, armL = 0, headShake = 0, shake = 0;
      const a = s.act, t = s.actT;
      if (a === "attack") { armR = -2.4 * ease(t / 0.55) - 0.4; armL = -0.8 * ease(t / 0.55); lean += 0.35 * ease(t / 0.6); }
      else if (a === "door") { armR = -1.3 * ease(t / 0.6); lean += 0.1; }
      else if (a === "pickup" || a === "use") { lean += 0.7 * ease(t / 0.7); armR = -0.9 * ease(t / 0.7); armL = -0.5 * ease(t / 0.7); }
      else if (a === "trap") { crouchAct = 0.45 * Math.min(1, ease(t / 0.9) * 1.6); lean += 0.6 * ease(t / 0.9); armR = -1.2; armL = -1.2; }
      else if (a === "work") { armR = -1.1 + Math.sin(performance.now() / 120) * 0.25; armL = -1.0; lean += 0.2; }
      else if (a === "stun" || s.frozen) { armR = -2.6; armL = -2.4; shake = 0.02; lean = -0.1; }
      else if (a === "blind" || s.blind) { armR = -2.2; armL = -2.2; headShake = Math.sin(performance.now() / 70) * 0.25; lean += 0.15; }
      else if (a === "hit") { lean = -0.4; shake = 0.03; }
      if (s.hiding !== lastHide) { lastHide = s.hiding; hideT = 0; }
      hideT += dt;
      if (s.hiding) crouchAct = Math.max(crouchAct, 0.55);
      pelvis.position.y = 0.9 - crouch - crouchAct * 0.55;
      legs[0].rotation.x = swing + crouchAct * 0.9; legs[1].rotation.x = -swing + crouchAct * 0.9;
      legs.forEach((l) => (l.scale.y = 1 - crouch * 0.4 - crouchAct * 0.35));
      torso.rotation.x = lean + idle + crouchAct * 0.4;
      torso.position.x = (Math.random() - 0.5) * shake;
      head.rotation.y = headShake;
      arms[0].rotation.x = a || s.frozen || s.blind ? armL : -swing * 0.9 * (walkW + 0.5 * sneakW);
      arms[1].rotation.x = a || s.frozen || s.blind ? armR : swing * 0.9 * (walkW + 0.5 * sneakW);
      let op = s.fade;
      if (s.hiding === "in") op *= Math.max(0, 1 - hideT / 0.9);
      if (s.hiding === "out") op *= Math.min(1, hideT / 0.5);
      for (const m of mats) { m.opacity = op; m.emissive.setHex(m.emissiveIntensity > 0 ? m.emissive.getHex() : s.frozen ? 0x1a4a88 : 0x000000); }
      root.visible = op > 0.02;
    },
    dispose() { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); },
  };
}

/**
 * Wrap a rigged GLB. Expected clip names (case-insensitive substring match): idle, walk, sneak/crouch,
 * attack, hit/stun, blind, door, pickup, trap, hide, respawn, escape. Missing clips fall back to idle.
 */
export function createGlbAvatar(scene: THREE.Group, clips: THREE.AnimationClip[]): Avatar {
  const root = new THREE.Group(); root.add(scene);
  const mixer = new THREE.AnimationMixer(scene);
  const find = (n: string) => clips.find((c) => c.name.toLowerCase().includes(n));
  const actions: Record<string, THREE.AnimationAction | undefined> = {};
  const names: Record<string, string[]> = { idle: ["idle"], walk: ["walk", "run"], sneak: ["sneak", "crouch"], attack: ["attack"], stun: ["stun", "hit"], blind: ["blind"], door: ["door"], pickup: ["pickup", "use"], trap: ["trap"], hide: ["hide"] };
  for (const [k, list] of Object.entries(names)) { const c = list.map(find).find(Boolean); if (c) actions[k] = mixer.clipAction(c); }
  let current: THREE.AnimationAction | undefined;
  const play = (key: string) => {
    const next = actions[key] ?? actions.idle;
    if (!next || next === current) return;
    next.reset().fadeIn(0.2).play();
    current?.fadeOut(0.2);
    current = next;
  };
  return {
    object: root,
    update(dt, s) {
      const key = s.frozen || s.act === "stun" ? "stun" : s.blind ? "blind" : s.act && actions[s.act] ? s.act : s.hiding ? "hide" : s.mv === 1 ? "walk" : s.mv === 2 ? "sneak" : "idle";
      play(key);
      mixer.update(dt);
      root.visible = s.fade > 0.02;
    },
    dispose() { mixer.stopAllAction(); },
  };
}
