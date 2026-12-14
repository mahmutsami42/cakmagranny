// First-person 3D engine: rendering, input, client-side prediction + server reconciliation,
// remote interpolation, lights, weather, audio hooks and HUD data.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { CAR_POS, EYE_HEIGHT, EYE_HEIGHT_STEALTH, FRONT_EXIT, RULES } from "@/shared/constants";
import { countOccluders, stepMove, surfaceAt, type Ctx, type Pos } from "@/shared/collision";
import { HIDE_SPOTS, LAMPS, isIndoors, levelBase, levelOf } from "@/shared/map";
import type { Evt, MoveCmd, PingKind, PlayerPub, Snapshot } from "@/shared/protocol";
import { SOUND_DEFS, stepSoundForSurface, trapSpot, validateTrapPlacement } from "@/shared/rules";
import { audio } from "../audio/audio";
import type { GameClient } from "../network/client";
import { settings, type Quality } from "../settings";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createGlbAvatar, createProceduralAvatar, type Avatar } from "./avatar";
import { buildWorld, type World } from "./world";
import { getManifest, loadAssetManifest } from "./assets";

export interface HudExtra {
  pings: { id: number; sx: number; sy: number; kind: PingKind; name: string; dist: number; onScreen: boolean }[];
  captions: { id: number; key: string; dir: number; t: number }[];
  wheel: { open: boolean; sel: PingKind | null };
  mapOpen: boolean;
  trapPreview: "ok" | "bad" | null;
  locked: boolean;
  pos: { x: number; z: number; y: number; yaw: number };
  flashlight: boolean;
  fps: number;
  escapeCine: number;
}

interface Remote { avatar: Avatar; group: THREE.Group; lastPos: THREE.Vector3; initialised: boolean }
const TINTS = [0x3b6ea5, 0x4f8a4f, 0xb5883a, 0x8a4f8a];
const lerpAngle = (a: number, b: number, t: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const WHEEL: { kind: PingKind; ang: number }[] = [{ kind: "item", ang: -Math.PI / 2 }, { kind: "exit", ang: 0 }, { kind: "danger", ang: Math.PI / 2 }, { kind: "help", ang: Math.PI }];

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private world!: World;
  private quality: Quality;
  private raf = 0;
  private disposed = false;
  private last = performance.now();
  private remotes = new Map<string, Remote>();
  private itemMeshes = new Map<number, THREE.Object3D>();
  private trapMeshes = new Map<number, THREE.Group>();
  private trapGhost: THREE.Group | null = null;
  private lights: THREE.PointLight[] = [];
  private lampAssign: number[] = [];
  private lampTimer = 0;
  private flash!: THREE.SpotLight;
  private hemi!: THREE.HemisphereLight;
  private moon!: THREE.DirectionalLight;
  private rain: THREE.LineSegments | null = null;
  private rainU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() } };
  private dust: THREE.Points | null = null;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private pred: Pos = { x: 0, y: 0, z: 0 };
  private renderPos = new THREE.Vector3();
  private pending: MoveCmd[] = [];
  private seq = 0;
  private lastSent = { yaw: 0, pitch: 0, t: 0 };
  private doorState: Record<string, boolean> = {};
  private ctx: Ctx = { doorOpen: (id) => this.doorState[id] === true };
  private stepAcc = 0;
  private bobPhase = 0;
  private eye = EYE_HEIGHT;
  private hideOpen = new Map<string, number>();
  private wheelVec = { x: 0, y: 0 };
  private pingId = 1;
  private pings: { id: number; pos: THREE.Vector3; kind: PingKind; name: string; exp: number }[] = [];
  private captions: { id: number; key: string; dir: number; t: number }[] = [];
  private capId = 1;
  private hudTimer = 0;
  private fpsAcc = { n: 0, t: 0, fps: 60 };
  private heartTimer = 0;
  private bellTimer = 0;
  private indoorTimer = 0;
  private thunderAt = 20 + Math.random() * 20;
  private flashBoost = 0;
  private escapeT = 0;
  private glb: Record<string, { scene: THREE.Group; animations: THREE.AnimationClip[] } | null> = {};
  private myId = "";
  private unsubs: (() => void)[] = [];
  private lockedState = false;
  private mapOpen = false;
  private wheelOpen = false;
  private flashlightOn = true;
  hud: HudExtra = { pings: [], captions: [], wheel: { open: false, sel: null }, mapOpen: false, trapPreview: null, locked: false, pos: { x: 0, z: 0, y: 0, yaw: 0 }, flashlight: true, fps: 60, escapeCine: 0 };
  onHud: (h: HudExtra) => void = () => {};
  onLock: (locked: boolean) => void = () => {};

  constructor(private container: HTMLElement, private client: GameClient) {
    this.quality = settings.quality;
    const q = this.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: q !== "low", powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === "low" ? 1 : q === "medium" ? 1.25 : 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    if (q !== "low") { this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = q === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap; }
    this.renderer.domElement.className = "block h-full w-full";
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.05, 220);
    this.scene.add(this.camera);
    this.myId = client.session?.pid ?? "";
  }

  async init() {
    await loadAssetManifest();
    // optional rigged GLB characters: manifest.models = { survivor: "models/survivor.glb", hunter: "models/hunter.glb" }
    for (const role of ["survivor", "hunter"]) {
      const url = getManifest().models[role];
      if (url) new GLTFLoader().loadAsync(`/assets/${url}`).then((g) => { this.glb[role] = { scene: g.scene, animations: g.animations }; }).catch(() => { this.glb[role] = null; });
    }
    if (this.disposed) return; // unmounted (e.g. React strict-mode remount) while loading
    const q = this.quality;
    this.scene.background = new THREE.Color(0x070a12);
    this.scene.fog = new THREE.FogExp2(0x0a0f1a, q === "low" ? 0.028 : 0.022);
    this.world = buildWorld(q, this.renderer.capabilities.getMaxAnisotropy());
    this.scene.add(this.world.root);
    this.hemi = new THREE.HemisphereLight(0x5568a0, 0x1a1510, 0.55);
    this.scene.add(this.hemi, new THREE.AmbientLight(0x4a5470, 0.45));
    this.moon = new THREE.DirectionalLight(0x8fa8d8, q === "high" ? 0.9 : 0.4); // unshadowed moonlight would leak indoors, keep it subtle
    this.moon.position.set(-30, 60, -35);
    if (q === "high") {
      this.moon.castShadow = true; this.moon.shadow.mapSize.set(2048, 2048);
      const c = this.moon.shadow.camera; c.left = -34; c.right = 34; c.top = 30; c.bottom = -30; c.near = 10; c.far = 160;
      this.moon.shadow.bias = -0.0004;
    }
    this.scene.add(this.moon);
    const pool = q === "low" ? 5 : q === "medium" ? 9 : 13;
    for (let i = 0; i < pool; i++) {
      const l = new THREE.PointLight(0xffc080, 0, 15, 1.7);
      if (q === "high" && i < 2) { l.castShadow = true; l.shadow.mapSize.set(512, 512); l.shadow.bias = -0.002; l.shadow.camera.far = 16; }
      this.scene.add(l); this.lights.push(l); this.lampAssign.push(-1);
    }
    this.flash = new THREE.SpotLight(0xfff2d8, 55, 26, 0.5, 0.7, 1.5);
    this.flash.position.set(0.15, -0.1, 0);
    this.flash.target.position.set(0, 0, -5);
    this.camera.add(this.flash, this.flash.target);
    // sky
    const starGeo = new THREE.BufferGeometry();
    const sp: number[] = [];
    for (let i = 0; i < 700; i++) { const a = Math.random() * 6.28, b = Math.random() * 1.2 + 0.1; sp.push(Math.cos(a) * Math.cos(b) * 400, Math.sin(b) * 400, Math.sin(a) * Math.cos(b) * 400); }
    starGeo.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.4, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 }));
    const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdfe8ff, fog: false }));
    moonMesh.position.set(-150, 170, -240);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.world.glow, color: 0x8fa8e0, transparent: true, opacity: 0.5, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(120); halo.position.copy(moonMesh.position);
    this.scene.add(stars, moonMesh, halo);
    this.buildRain();
    // post
    if (q !== "low") {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), q === "high" ? 0.28 : 0.2, 0.6, 0.88));
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    window.addEventListener("resize", this.resize);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("mousemove", this.onMouse);
    document.addEventListener("mousedown", this.onMouseDown);
    document.addEventListener("pointerlockchange", this.onLockChange);
    this.renderer.domElement.addEventListener("click", this.requestLock);
    this.renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());
    this.unsubs.push(this.client.onSnapshot((s) => this.onSnapshot(s)), this.client.onEvent((e) => this.onEvent(e)));
    audio.occluder = (a, b) => {
      const n = countOccluders({ x: a.x, y: a.y, z: a.z }, { x: b.x, y: b.y, z: b.z }, this.ctx);
      return n + Math.round(Math.abs(a.y - b.y) / 3.2);
    };
    const s = this.client.snap;
    if (s) { this.pred = { x: s.you.x, y: s.you.y, z: s.you.z }; this.renderPos.set(s.you.x, s.you.y, s.you.z); this.doorState = s.doors; }
    this.yaw = s?.players.find((p) => p.id === this.myId)?.yaw ?? (this.pred.z > 0 ? 0 : Math.PI);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------------------------------------------------------------- setup helpers
  private buildRain() {
    const n = this.quality === "low" ? 500 : this.quality === "medium" ? 1300 : 2600;
    const pos = new Float32Array(n * 6), tip = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 30, y = Math.random() * 20, z = Math.random() * 30;
      pos.set([x, y, z, x, y, z], i * 6); tip[i * 2] = 0; tip[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aTip", new THREE.BufferAttribute(tip, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.rainU, transparent: true, depthWrite: false,
      vertexShader: `uniform float uTime; uniform vec3 uCam; attribute float aTip; void main(){ vec3 p = position; p.y = mod(p.y - uTime*16., 20.); p.x = mod(p.x - uCam.x + 15., 30.) - 15. + uCam.x; p.z = mod(p.z - uCam.z + 15., 30.) - 15. + uCam.z; p.y += uCam.y - 8.; p.y += aTip*0.55; p.x += aTip*0.04; gl_Position = projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: `void main(){ gl_FragColor = vec4(0.62,0.7,0.85,0.28); }`,
    });
    this.rain = new THREE.LineSegments(g, m);
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
    const dg = new THREE.BufferGeometry();
    const dp = new Float32Array(160 * 3);
    for (let i = 0; i < dp.length; i++) dp[i] = (Math.random() - 0.5) * 8;
    dg.setAttribute("position", new THREE.BufferAttribute(dp, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xd8c8a8, size: 0.025, transparent: true, opacity: 0.35, depthWrite: false }));
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  };

  // ---------------------------------------------------------------- input
  lock() { this.requestLock(); }
  private requestLock = () => {
    try { const p = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined; p?.catch?.(() => {}); } catch { /* unsupported */ }
  };
  private onLockChange = () => {
    this.lockedState = document.pointerLockElement === this.renderer.domElement;
    if (!this.lockedState) { this.keys.clear(); this.wheelOpen = false; }
    this.onLock(this.lockedState);
  };
  private onBlur = () => { this.keys.clear(); this.wheelOpen = false; };
  private onMouse = (e: MouseEvent) => {
    if (!this.lockedState) return;
    if (this.wheelOpen) { this.wheelVec.x = Math.max(-80, Math.min(80, this.wheelVec.x + e.movementX)); this.wheelVec.y = Math.max(-80, Math.min(80, this.wheelVec.y + e.movementY)); return; }
    const k = 0.0022 * settings.sens;
    this.yaw -= e.movementX * k;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - e.movementY * k));
  };
  private onMouseDown = (e: MouseEvent) => {
    if (!this.lockedState || e.button !== 0) return;
    this.client.pushAct({ g: "attack" });
  };
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat && e.code !== "KeyW") { if (["Tab", "KeyG"].includes(e.code)) e.preventDefault(); return; }
    const c = e.code;
    if (c === "Tab") { e.preventDefault(); this.mapOpen = !this.mapOpen; return; }
    if (!this.lockedState) return;
    this.keys.add(c);
    if (c === "KeyE") this.client.pushAct({ g: "interact" });
    else if (c === "KeyQ") this.client.pushAct({ g: "bonus" });
    else if (c === "KeyT") this.client.pushAct({ g: "trap" });
    else if (c === "KeyX") this.client.pushAct({ g: "drop" });
    else if (c === "KeyF") { this.flashlightOn = !this.flashlightOn; }
    else if (c === "KeyG") { this.wheelOpen = true; this.wheelVec = { x: 0, y: 0 }; }
    if (c === "Space") e.preventDefault();
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === "KeyG" && this.wheelOpen) {
      this.wheelOpen = false;
      const sel = this.wheelSel();
      if (sel) { const p = this.aimPoint(); this.client.pushAct({ g: "ping", kind: sel, x: p.x, y: p.y, z: p.z }); void audio.play("ping"); }
    }
  };
  private wheelSel(): PingKind | null {
    const { x, y } = this.wheelVec;
    if (Math.hypot(x, y) < 22) return null;
    const a = Math.atan2(y, x);
    let best = WHEEL[0], bd = 9;
    for (const w of WHEEL) { let d = Math.abs(a - w.ang); if (d > Math.PI) d = Math.PI * 2 - d; if (d < bd) { bd = d; best = w; } }
    return best.kind;
  }
  private aimPoint() {
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let d = 1;
    const y = this.pred.y;
    for (; d < 14; d += 0.5) {
      const px = this.pred.x + fx * d, pz = this.pred.z + fz * d;
      if (countOccluders({ x: this.pred.x, y, z: this.pred.z }, { x: px, y, z: pz }, this.ctx) > 0) { d -= 0.5; break; }
    }
    return { x: this.pred.x + fx * d, y, z: this.pred.z + fz * d };
  }

  // ---------------------------------------------------------------- network hooks
  private onSnapshot(s: Snapshot) {
    this.myId = s.you.id;
    this.doorState = s.doors;
    const y = s.you;
    if (y.state !== "alive" || y.travel) { this.pred = { x: y.x, y: y.y, z: y.z }; this.pending = []; return; }
    const err = Math.hypot(this.pred.x - y.x, this.pred.z - y.z);
    this.pending = this.pending.filter((c) => c.seq > y.lastSeq);
    const p: Pos = { x: y.x, y: y.y, z: y.z };
    if (y.canMove) for (const c of this.pending) stepMove(p, c, y.speed, this.ctx);
    if (err > 2.5 || y.hidden || y.hidePhase) this.renderPos.set(p.x, p.y, p.z);
    this.pred = p;
  }

  private onEvent(e: Evt) {
    if (e.k === "snd") {
      if (e.src === this.myId && e.s.startsWith("step")) return;
      void audio.play(e.s, { x: e.x, y: e.y, z: e.z }, Math.min(1, e.v));
      const def = SOUND_DEFS[e.s];
      if (def.cap && settings.captions && e.src !== this.myId) {
        const dx = e.x - this.pred.x, dz = e.z - this.pred.z;
        const rel = Math.atan2(dx, -dz) + this.yaw; // 0 = ahead, +right
        this.captions.push({ id: this.capId++, key: def.cap, dir: Math.atan2(Math.sin(-rel), Math.cos(-rel)), t: performance.now() });
        if (this.captions.length > 4) this.captions.shift();
      }
    } else if (e.k === "ping") {
      this.pings.push({ id: this.pingId++, pos: new THREE.Vector3(e.x, e.y + 1, e.z), kind: e.kind, name: e.name, exp: performance.now() + 7000 });
      void audio.play("ping");
    } else if (e.k === "caught") { this.flashBoost = 0.6; }
    else if (e.k === "escape") { this.escapeT = 0.001; }
    else if (e.k === "freeze" || e.k === "blind") { this.flashBoost = 1; }
  }

  // ---------------------------------------------------------------- remote sampling
  private sampleRemote(id: string): PlayerPub | null {
    const buf = this.client.buffer;
    const latest = this.client.snap;
    if (!latest || !buf.length) return null;
    const cur = latest.players.find((p) => p.id === id);
    if (!cur) return null;
    const renderT = performance.now() - this.client.offset - 130;
    let a = buf[0], b: typeof a | null = null;
    for (let i = buf.length - 1; i >= 0; i--) { if (buf[i].snap.t * 1000 <= renderT) { a = buf[i]; b = buf[i + 1] ?? null; break; } }
    const pa = a.snap.players.find((p) => p.id === id);
    const pb = b?.snap.players.find((p) => p.id === id);
    if (pa && pb && b) {
      const ta = a.snap.t * 1000, tb = b.snap.t * 1000;
      const u = Math.min(1, Math.max(0, (renderT - ta) / Math.max(1, tb - ta)));
      return { ...pb, x: pa.x + (pb.x - pa.x) * u, y: pa.y + (pb.y - pa.y) * u, z: pa.z + (pb.z - pa.z) * u, yaw: lerpAngle(pa.yaw, pb.yaw, u), pitch: pa.pitch + (pb.pitch - pa.pitch) * u };
    }
    return pa ?? pb ?? cur;
  }

  // ---------------------------------------------------------------- main loop
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const time = now / 1000;
    this.fpsAcc.n++; this.fpsAcc.t += dt;
    if (this.fpsAcc.t > 1) { this.fpsAcc.fps = this.fpsAcc.n / this.fpsAcc.t; this.fpsAcc.n = 0; this.fpsAcc.t = 0; }
    const snap = this.client.snap;
    if (snap) this.step(dt, time, snap);
    this.world.update(dt, time);
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number, time: number, snap: Snapshot) {
    const you = snap.you;
    const alive = you.state === "alive";
    // ---- local input / prediction
    let f = 0, s = 0;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) f += 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) f -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) s += 1;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) s -= 1;
    const stealth = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const moving = (f !== 0 || s !== 0) && this.lockedState;
    const turned = Math.abs(this.yaw - this.lastSent.yaw) > 0.002 || Math.abs(this.pitch - this.lastSent.pitch) > 0.002;
    if (alive && !you.travel) {
      const cmd: MoveCmd = { seq: ++this.seq, f: this.lockedState ? f : 0, s: this.lockedState ? s : 0, yaw: this.yaw, pitch: this.pitch, stealth, dt };
      if (moving || turned || time - this.lastSent.t > 0.25) {
        this.client.pushCmd(cmd);
        this.lastSent = { yaw: this.yaw, pitch: this.pitch, t: time };
        if (you.canMove && moving) {
          this.pending.push(cmd);
          if (this.pending.length > 90) this.pending.shift();
          const moved = stepMove(this.pred, cmd, you.speed, this.ctx);
          if (!stealth && moved > 0) {
            this.stepAcc += moved;
            if (this.stepAcc > RULES.strideNormal) { this.stepAcc = 0; void audio.play(stepSoundForSurface(surfaceAt(this.pred.x, this.pred.z, this.pred.y), Math.random), undefined, 0.35); }
          }
        } else if (!you.canMove) this.pending = [];
        else this.seqNoMove(cmd);
      }
    }
    // smooth render position toward predicted
    const target = new THREE.Vector3(this.pred.x, this.pred.y, this.pred.z);
    if (this.renderPos.distanceTo(target) > 1.5) this.renderPos.copy(target); else this.renderPos.lerp(target, Math.min(1, dt * 22));

    // ---- camera
    let camPos = new THREE.Vector3(), yaw = this.yaw, pitch = this.pitch, roll = 0;
    const eyeTarget = stealth && moving ? EYE_HEIGHT_STEALTH : EYE_HEIGHT;
    this.eye += (eyeTarget - this.eye) * Math.min(1, dt * 8);
    const spectateId = you.spectating;
    let blackout = 0;
    if (!alive && spectateId) {
      const r = this.sampleRemote(spectateId);
      if (r) { camPos.set(r.x, r.y + EYE_HEIGHT, r.z); yaw = r.yaw; pitch = r.pitch; }
      else camPos.set(you.x, you.y + EYE_HEIGHT, you.z);
    } else if (you.travel) {
      const t = you.travel, u = Math.min(1, Math.max(0, t.p));
      const e = u * u * (3 - 2 * u);
      camPos.set(t.fx + (t.tx - t.fx) * e, t.fy + (t.ty - t.fy) * e + (t.kind === "crawl" ? 0.5 : 1.2), t.fz + (t.tz - t.fz) * e);
      if (t.kind === "chute") camPos.y = t.fy + 1.2 + (t.ty - t.fy) * e * e; // fall
      roll = Math.sin(time * 12) * 0.05;
      blackout = Math.sin(u * Math.PI) * 0.85;
    } else if (you.hidePhase) {
      const spot = HIDE_SPOTS.find((h) => h.id === you.hidingSpot);
      if (spot) {
        const ey = spot.kind === "bed" ? 0.45 : 1.45, ex = levelBase(spot.level);
        const inner = new THREE.Vector3(spot.inside.x, ex + ey, spot.inside.z), outer = new THREE.Vector3(spot.entry.x, ex + (spot.kind === "bed" ? 1.0 : EYE_HEIGHT), spot.entry.z);
        const u = Math.min(1, you.hideT / RULES.hideTransitionSec);
        const k = you.hidePhase === "out" ? 1 - u : you.hidePhase === "in_hidden" ? 1 : u;
        camPos.copy(outer).lerp(inner, k * k * (3 - 2 * k));
      } else camPos.set(you.x, you.y + EYE_HEIGHT, you.z);
    } else if (you.state === "escaped" && this.escapeT > 0 && this.escapeT < 5 && you.escapedVia === "car") {
      this.escapeT += dt;
      camPos.set(this.world.car.position.x - 0.4, 1.2, this.world.car.position.z + 0.45); yaw = -Math.PI / 2; pitch = -0.05;
    } else {
      camPos.copy(this.renderPos); camPos.y += this.eye;
      if (alive && !settings.reduceMotion) {
        const speedNow = moving && you.canMove ? (stealth ? 0.5 : 1) : 0;
        this.bobPhase += dt * 9 * (stealth ? 0.6 : 1) * (speedNow > 0 ? 1 : 0);
        camPos.y += Math.sin(this.bobPhase * 2) * 0.035 * speedNow;
        roll = Math.cos(this.bobPhase) * 0.006 * speedNow;
      }
      if (you.state === "downed") { camPos.y = you.y + 0.4; pitch = -0.6; roll = 0.5; blackout = 0.55; }
    }
    this.camera.position.copy(camPos);
    this.camera.rotation.set(pitch, yaw, roll, "YXZ");
    if (this.camera.fov !== settings.fov) { this.camera.fov = settings.fov; this.camera.updateProjectionMatrix(); }
    audio.setListener({ x: camPos.x, y: camPos.y - 1.6, z: camPos.z }, yaw);
    this.hud.escapeCine = you.state === "escaped" ? this.escapeT : 0;

    // ---- visibility per floor
    const ly = camPos.y;
    this.world.groups.b.visible = ly < 2.2;
    this.world.groups.a.visible = ly > -1.5;
    const indoors = isIndoors(camPos.x, camPos.z, camPos.y - 1.6) || ly < -0.5;
    if (this.rain) { this.rain.visible = !indoors; this.rainU.uTime.value = time; this.rainU.uCam.value.copy(camPos); }
    if (this.dust) { this.dust.visible = indoors; this.dust.position.copy(camPos); const p = this.dust.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { p.setY(i, p.getY(i) + Math.sin(time + i) * 0.0015 - 0.0006); if (p.getY(i) < -4) p.setY(i, 4); } p.needsUpdate = true; }
    this.indoorTimer -= dt;
    if (this.indoorTimer <= 0) { this.indoorTimer = 0.4; audio.setIndoors(indoors); }

    // ---- scene sync
    this.syncDoors(snap);
    this.syncRemotes(snap, dt);
    this.syncItems(snap, time);
    this.syncTraps(snap, time, dt);
    this.updateHideDoors(snap, dt);
    this.updateCar(snap);
    this.updateLights(dt, time, camPos);
    this.updateWeather(dt, time);

    // ---- flashlight & hunter specifics
    this.flash.visible = this.flashlightOn && alive;
    this.flash.intensity = you.blindLeft > 0 ? 6 : 55;
    // heartbeat when a hunter is close
    if (you.role === "survivor" && alive) {
      let near = 99;
      for (const p of snap.players) if (p.role === "hunter") near = Math.min(near, Math.hypot(p.x - this.pred.x, p.z - this.pred.z));
      this.heartTimer -= dt;
      if (near < 16 && this.heartTimer <= 0) { this.heartTimer = 0.5 + near * 0.06; void audio.play("heartbeat", undefined, Math.min(1, 1.2 - near / 16)); }
    }
    // blind: audio landmark cue pointing to the nearest usable exit (never a player's position)
    if (you.blindLeft > 0) {
      this.bellTimer -= dt;
      if (this.bellTimer <= 0) {
        this.bellTimer = 1.5;
        const exits: { x: number; z: number }[] = [{ x: FRONT_EXIT.x, z: FRONT_EXIT.z + 0.5 }];
        if (!snap.exits.car.departed) exits.push({ x: CAR_POS.x, z: CAR_POS.z });
        exits.sort((a, b) => Math.hypot(a.x - this.pred.x, a.z - this.pred.z) - Math.hypot(b.x - this.pred.x, b.z - this.pred.z));
        void audio.play("bell", { x: exits[0].x, y: 0, z: exits[0].z }, 0.55);
      }
    }
    // trap placement preview (hunters only)
    this.hud.trapPreview = null;
    if (you.role === "hunter" && alive && this.trapGhost) {
      const sp = trapSpot({ x: this.pred.x, y: this.pred.y, z: this.pred.z, yaw: this.yaw });
      const bad = validateTrapPlacement(sp.x, sp.z, sp.y, this.ctx, snap.traps.map((t) => ({ ...t, placedAt: 0, expiresAt: 0 }))) !== null;
      this.trapGhost.visible = true; this.trapGhost.position.set(sp.x, sp.y, sp.z);
      this.trapGhost.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && "color" in m) (m as THREE.MeshBasicMaterial).color.setHex(bad ? 0xff3030 : 0x40ff70); });
      this.hud.trapPreview = bad ? "bad" : "ok";
    } else if (this.trapGhost) this.trapGhost.visible = false;

    // ---- HUD publish (10 Hz)
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      const nowMs = performance.now();
      this.pings = this.pings.filter((p) => p.exp > nowMs);
      this.captions = this.captions.filter((c) => nowMs - c.t < 3500);
      const w = this.container.clientWidth, h = this.container.clientHeight;
      this.hud.pings = this.pings.map((p) => {
        const v = p.pos.clone().project(this.camera);
        return { id: p.id, sx: (v.x * 0.5 + 0.5) * w, sy: (-v.y * 0.5 + 0.5) * h, kind: p.kind, name: p.name, dist: Math.hypot(p.pos.x - this.pred.x, p.pos.z - this.pred.z), onScreen: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
      });
      this.hud.captions = [...this.captions];
      this.hud.wheel = { open: this.wheelOpen, sel: this.wheelOpen ? this.wheelSel() : null };
      this.hud.mapOpen = this.mapOpen;
      this.hud.locked = this.lockedState;
      this.hud.pos = { x: camPos.x, z: camPos.z, y: this.pred.y, yaw };
      this.hud.flashlight = this.flashlightOn;
      this.hud.fps = Math.round(this.fpsAcc.fps);
      this.hud.escapeCine = this.escapeT;
      void blackout;
      this.hud.pings = this.hud.pings;
      this.blackout = blackout;
      this.onHud(this.hud);
    }
  }
  blackout = 0;
  private seqNoMove(_c: MoveCmd) { /* idle command: nothing to predict */ }

  // ---------------------------------------------------------------- sync helpers
  private syncDoors(snap: Snapshot) {
    for (const [id, open] of Object.entries(snap.doors)) this.world.setDoorState(id, open);
    this.world.chain.visible = snap.exits.front.chain;
  }

  private syncRemotes(snap: Snapshot, dt: number) {
    const seen = new Set<string>();
    for (const p of snap.players) {
      if (p.id === this.myId || p.id === snap.you.spectating) continue; // first-person: never render the body we look through
      seen.add(p.id);
      let r = this.remotes.get(p.id);
      if (!r) {
        const idx = snap.team.findIndex((t) => t.id === p.id);
        const gl = this.glb[p.role];
        const avatar = gl ? createGlbAvatar(cloneSkinned(gl.scene) as THREE.Group, gl.animations) : createProceduralAvatar(p.role, TINTS[idx % TINTS.length]);
        const group = new THREE.Group(); group.add(avatar.object);
        this.scene.add(group);
        r = { avatar, group, lastPos: new THREE.Vector3(p.x, p.y, p.z), initialised: false };
        this.remotes.set(p.id, r);
      }
      const s = this.sampleRemote(p.id) ?? p;
      r.group.position.set(s.x, s.y, s.z);
      r.group.rotation.y = lerpAngle(r.group.rotation.y, s.yaw, Math.min(1, dt * 14)); // yaw 0 faces -z (same as camera)
      r.avatar.update(dt, { mv: p.mv, act: p.act, actT: p.actT, fade: p.fade, frozen: p.frozen, blind: p.blind, hiding: p.hiding });
    }
    for (const [id, r] of this.remotes) {
      if (!seen.has(id)) { this.scene.remove(r.group); r.avatar.dispose(); this.remotes.delete(id); }
    }
  }

  private syncItems(snap: Snapshot, time: number) {
    const seen = new Set<number>();
    for (const it of snap.items) {
      seen.add(it.id);
      let m = this.itemMeshes.get(it.id);
      if (!m) { m = this.world.makeItem(it.kind); this.scene.add(m); this.itemMeshes.set(it.id, m); }
      m.position.set(it.x, it.y + Math.sin(time * 2 + it.id) * 0.02, it.z);
      m.rotation.y = time * 0.6 + it.id;
    }
    for (const [id, m] of this.itemMeshes) if (!seen.has(id)) { this.scene.remove(m); this.itemMeshes.delete(id); }
  }

  private syncTraps(snap: Snapshot, time: number, _dt: number) {
    if (!this.trapGhost && snap.you.role === "hunter") {
      this.trapGhost = this.world.makeTrap();
      this.trapGhost.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) { mesh.material = new THREE.MeshBasicMaterial({ color: 0x40ff70, transparent: true, opacity: 0.45, depthWrite: false }); } });
      this.scene.add(this.trapGhost);
    }
    const seen = new Set<number>();
    for (const t of snap.traps) {
      seen.add(t.id);
      let m = this.trapMeshes.get(t.id);
      if (!m) { m = this.world.makeTrap(); this.scene.add(m); this.trapMeshes.set(t.id, m); }
      m.position.set(t.x, t.y, t.z);
      const led = m.getObjectByName("led") as THREE.Mesh | undefined;
      if (led) led.visible = t.armed ? Math.sin(time * 6 + t.id) > -0.2 : Math.sin(time * 20) > 0;
    }
    for (const [id, m] of this.trapMeshes) if (!seen.has(id)) { this.scene.remove(m); this.trapMeshes.delete(id); }
  }

  private updateHideDoors(snap: Snapshot, dt: number) {
    const want = new Map<string, number>();
    const you = snap.you;
    if (you.hidePhase && you.hidingSpot) {
      const u = Math.min(1, you.hideT / RULES.hideTransitionSec);
      want.set(you.hidingSpot, you.hidePhase === "in" ? (u < 0.55 ? 1 : 1 - (u - 0.55) / 0.45) : you.hidePhase === "out" ? (u < 0.4 ? u / 0.4 : 1) : 0);
    }
    for (const p of snap.players) if (p.hiding && p.spot) want.set(p.spot, 1);
    for (const [id, d] of this.world.hideDoors) {
      const cur = this.hideOpen.get(id) ?? 0;
      const tg = want.get(id) ?? 0;
      const nv = cur + (tg - cur) * Math.min(1, dt * 8);
      this.hideOpen.set(id, nv);
      d.pivot.rotation.y = nv * 1.9 * d.sign;
    }
  }

  private updateCar(snap: Snapshot) {
    const c = snap.exits.car;
    const car = this.world.car;
    if (c.departed) { const t = c.departT; car.position.x = CAR_POS.x + (t < 1 ? t * t * 2 : 2 + (t - 1) * 14 + (t - 1) * (t - 1) * 3); }
    else car.position.x = CAR_POS.x;
  }

  private updateLights(dt: number, time: number, cam: THREE.Vector3) {
    this.lampTimer -= dt;
    const camLevel = Math.round((cam.y - 1.6) / 3.2);
    if (this.lampTimer <= 0) {
      this.lampTimer = 0.3;
      const scored = LAMPS.map((l, i) => ({ i, d: Math.hypot(l.x - cam.x, l.z - cam.z) + Math.abs(l.level - camLevel) * 14 })).sort((a, b) => a.d - b.d);
      for (let k = 0; k < this.lights.length; k++) this.lampAssign[k] = scored[k] && scored[k].d < 40 ? scored[k].i : -1;
    }
    for (let k = 0; k < this.lights.length; k++) {
      const li = this.lampAssign[k], light = this.lights[k];
      if (li < 0) { light.intensity = 0; continue; }
      const l = LAMPS[li], lv = this.world.lamps[li];
      light.position.set(l.x, l.y + levelBase(l.level) - 0.35, l.z);
      light.color.setHex(l.color);
      const flick = l.flicker > 0 ? 1 - l.flicker * (Math.sin(time * 31 + l.x * 7) > 0.85 && Math.sin(time * 5 + l.z) > 0.2 ? 0.85 : 0) : 1;
      const target = l.intensity * 7 * flick;
      light.intensity += (target - light.intensity) * Math.min(1, dt * 14);
      void lv;
    }
  }

  private updateWeather(dt: number, time: number) {
    this.thunderAt -= dt;
    if (this.thunderAt <= 0) {
      this.thunderAt = 28 + Math.random() * 35;
      this.flashBoost = Math.max(this.flashBoost, 0.8);
      setTimeout(() => { void audio.play("thunder", undefined, 0.6); }, 500 + Math.random() * 2000);
    }
    this.flashBoost = Math.max(0, this.flashBoost - dt * 2.2);
    const reduce = settings.reduceFx ? 0.35 : 1;
    this.hemi.intensity = 0.55 + this.flashBoost * 1.6 * reduce * (Math.sin(time * 60) > -0.3 ? 1 : 0.4);
    void time;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("mousemove", this.onMouse);
    document.removeEventListener("mousedown", this.onMouseDown);
    document.removeEventListener("pointerlockchange", this.onLockChange);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.unsubs.forEach((u) => u());
    for (const r of this.remotes.values()) r.avatar.dispose();
    this.world?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export { levelOf };
