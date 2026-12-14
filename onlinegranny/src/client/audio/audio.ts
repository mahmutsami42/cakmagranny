// Procedural 3D audio. Every sound is synthesised into an AudioBuffer so the game runs without
// any audio files. To use licensed recordings instead, list them in public/assets/manifest.json
// (audio: { "door_open": "audio/door_open.ogg" }) – they override the synthesised version.
import { settings } from "../settings";
import type { SoundId } from "@/shared/protocol";

type LocalId = SoundId | "bell" | "heartbeat" | "thunder";
interface Tone { f0: number; f1?: number; decay: number; gain: number; wave?: "sine" | "saw" | "square"; vib?: number; am?: number; seq?: number[]; seqRate?: number; delay?: number }
interface Noise { lp: number; hp?: number; decay: number; gain: number; clicks?: number; mod?: { f: number; d: number }; swell?: boolean }
interface Spec { dur: number; noise?: Noise; tones?: Tone[] }

const SPECS: Record<LocalId, Spec> = {
  step_wood: { dur: 0.18, noise: { lp: 900, decay: 0.04, gain: 0.8 }, tones: [{ f0: 90, decay: 0.06, gain: 0.8 }] },
  step_creak: { dur: 0.7, noise: { lp: 700, decay: 0.05, gain: 0.5 }, tones: [{ f0: 150, f1: 230, decay: 0.5, gain: 0.35, wave: "saw", vib: 9 }] },
  step_glass: { dur: 0.35, noise: { lp: 9000, hp: 2500, decay: 0.12, gain: 0.9, clicks: 60 } },
  step_gravel: { dur: 0.3, noise: { lp: 5000, hp: 700, decay: 0.12, gain: 0.8, clicks: 90 } },
  step_grass: { dur: 0.2, noise: { lp: 1800, hp: 200, decay: 0.07, gain: 0.5 } },
  step_wet: { dur: 0.25, noise: { lp: 1400, decay: 0.08, gain: 0.6 }, tones: [{ f0: 320, f1: 110, decay: 0.07, gain: 0.4 }] },
  step_tile: { dur: 0.12, noise: { lp: 3500, hp: 500, decay: 0.02, gain: 0.7 }, tones: [{ f0: 600, decay: 0.02, gain: 0.3 }] },
  step_concrete: { dur: 0.15, noise: { lp: 2500, decay: 0.03, gain: 0.8 }, tones: [{ f0: 110, decay: 0.05, gain: 0.4 }] },
  step_carpet: { dur: 0.12, noise: { lp: 500, decay: 0.04, gain: 0.4 } },
  door_open: { dur: 0.9, noise: { lp: 1200, decay: 0.3, gain: 0.15 }, tones: [{ f0: 110, f1: 260, decay: 0.6, gain: 0.4, wave: "saw", vib: 5 }] },
  door_close: { dur: 0.35, noise: { lp: 500, decay: 0.06, gain: 0.9 }, tones: [{ f0: 70, decay: 0.1, gain: 0.9 }] },
  door_creak: { dur: 1.4, noise: { lp: 900, decay: 0.6, gain: 0.12 }, tones: [{ f0: 90, f1: 340, decay: 1.0, gain: 0.5, wave: "saw", vib: 7 }, { f0: 130, f1: 400, decay: 0.8, gain: 0.2, wave: "square" }] },
  chain_cut: { dur: 1.2, noise: { lp: 7000, hp: 1500, decay: 0.05, gain: 0.9 }, tones: [{ f0: 1850, decay: 0.4, gain: 0.35 }, { f0: 2790, decay: 0.25, gain: 0.3 }, { f0: 4150, decay: 0.15, gain: 0.2 }] },
  key_unlock: { dur: 0.7, noise: { lp: 4000, hp: 1500, decay: 0.03, gain: 0.6, clicks: 14 }, tones: [{ f0: 2400, decay: 0.05, gain: 0.4 }, { f0: 1800, decay: 0.12, gain: 0.3, delay: 0.15 }] },
  car_start: { dur: 2.6, noise: { lp: 400, decay: 1.5, gain: 0.4 }, tones: [{ f0: 48, f1: 62, decay: 2.2, gain: 0.6, wave: "saw", am: 22 }, { f0: 96, f1: 124, decay: 2, gain: 0.3, wave: "saw", am: 22 }] },
  car_depart: { dur: 3.2, noise: { lp: 900, decay: 2, gain: 0.3 }, tones: [{ f0: 70, f1: 180, decay: 3, gain: 0.6, wave: "saw", am: 30 }] },
  alarm: { dur: 1.4, tones: [{ f0: 880, decay: 5, gain: 0.35, wave: "square", seq: [880, 660], seqRate: 4 }] },
  trap_set: { dur: 0.3, noise: { lp: 5000, hp: 1000, decay: 0.02, gain: 0.5, clicks: 20 }, tones: [{ f0: 1200, decay: 0.04, gain: 0.4 }] },
  trap_snap: { dur: 0.9, noise: { lp: 8000, hp: 800, decay: 0.08, gain: 1 }, tones: [{ f0: 700, decay: 0.35, gain: 0.4 }, { f0: 1900, decay: 0.2, gain: 0.3 }] },
  trap_disarm: { dur: 0.5, noise: { lp: 4000, hp: 1200, decay: 0.05, gain: 0.6, clicks: 10 }, tones: [{ f0: 900, decay: 0.05, gain: 0.3 }] },
  pickup: { dur: 0.35, noise: { lp: 2500, hp: 500, decay: 0.06, gain: 0.4 }, tones: [{ f0: 1500, f1: 1900, decay: 0.1, gain: 0.2 }] },
  drop: { dur: 0.5, noise: { lp: 900, decay: 0.08, gain: 0.8 }, tones: [{ f0: 95, decay: 0.12, gain: 0.8 }] },
  freeze: { dur: 1.4, tones: [{ f0: 1800, f1: 2600, decay: 0.8, gain: 0.25, vib: 14 }, { f0: 2700, decay: 0.9, gain: 0.2 }, { f0: 3600, decay: 0.6, gain: 0.15 }] },
  flash: { dur: 1.0, noise: { lp: 9000, hp: 3000, decay: 0.2, gain: 0.7 }, tones: [{ f0: 600, f1: 3200, decay: 0.5, gain: 0.3, wave: "saw" }] },
  chute_land: { dur: 1.4, noise: { lp: 700, decay: 0.25, gain: 1 }, tones: [{ f0: 60, decay: 0.3, gain: 1 }, { f0: 140, decay: 0.15, gain: 0.5 }] },
  crawl: { dur: 1.0, noise: { lp: 2000, hp: 400, decay: 0.5, gain: 0.5, mod: { f: 9, d: 0.6 } } },
  bookshelf: { dur: 1.6, noise: { lp: 600, decay: 0.9, gain: 0.5, mod: { f: 6, d: 0.8 } }, tones: [{ f0: 70, f1: 90, decay: 1.2, gain: 0.4, wave: "saw" }] },
  hide_in: { dur: 0.6, noise: { lp: 900, decay: 0.1, gain: 0.5 }, tones: [{ f0: 200, f1: 260, decay: 0.3, gain: 0.3, wave: "saw", vib: 6 }] },
  hide_out: { dur: 0.6, noise: { lp: 900, decay: 0.1, gain: 0.5 }, tones: [{ f0: 260, f1: 190, decay: 0.3, gain: 0.3, wave: "saw", vib: 6 }] },
  glass_break: { dur: 1.2, noise: { lp: 12000, hp: 3000, decay: 0.3, gain: 1, clicks: 80 }, tones: [{ f0: 3100, decay: 0.3, gain: 0.2 }] },
  attack_swing: { dur: 0.4, noise: { lp: 3000, hp: 500, decay: 0.12, gain: 0.6, swell: true } },
  hit: { dur: 0.5, noise: { lp: 600, decay: 0.1, gain: 0.9 }, tones: [{ f0: 60, decay: 0.2, gain: 1 }] },
  fuel_fill: { dur: 1.2, noise: { lp: 1200, hp: 200, decay: 0.8, gain: 0.5, mod: { f: 12, d: 0.8 } } },
  ping: { dur: 0.25, tones: [{ f0: 880, f1: 1320, decay: 0.1, gain: 0.3 }] },
  respawn: { dur: 0.9, noise: { lp: 2000, decay: 0.4, gain: 0.1 }, tones: [{ f0: 220, f1: 440, decay: 0.5, gain: 0.25, vib: 4 }] },
  bell: { dur: 1.6, tones: [{ f0: 660, decay: 0.7, gain: 0.35 }, { f0: 1320, decay: 0.4, gain: 0.15 }] },
  heartbeat: { dur: 0.7, tones: [{ f0: 55, decay: 0.08, gain: 1 }, { f0: 50, decay: 0.09, gain: 0.8, delay: 0.22 }] },
  thunder: { dur: 4, noise: { lp: 160, decay: 1.6, gain: 1.4, mod: { f: 3, d: 0.5 } } },
};

function synth(ctx: AudioContext, spec: Spec): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(spec.dur * sr);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const nz = spec.noise;
  const aLp = nz ? 1 - Math.exp((-2 * Math.PI * nz.lp) / sr) : 0;
  const aHp = nz?.hp ? 1 - Math.exp((-2 * Math.PI * nz.hp) / sr) : 0;
  let yLp = 0, yHp = 0, click = 0;
  const phases = (spec.tones ?? []).map(() => 0);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s = 0;
    if (nz) {
      let x = Math.random() * 2 - 1;
      yLp += aLp * (x - yLp); x = yLp;
      if (aHp) { yHp += aHp * (x - yHp); x -= yHp; }
      let env = Math.exp(-t / nz.decay);
      if (nz.swell) env = Math.sin(Math.PI * Math.min(1, t / spec.dur)) ** 1.5;
      if (nz.clicks) { if (Math.random() < nz.clicks / sr * 6) click = 1; click *= 0.985; env *= 0.15 + click; }
      if (nz.mod) env *= 1 - nz.mod.d + nz.mod.d * (0.5 + 0.5 * Math.sin(2 * Math.PI * nz.mod.f * t));
      s += x * env * nz.gain * 2.2;
    }
    (spec.tones ?? []).forEach((tn, k) => {
      const tt = t - (tn.delay ?? 0);
      if (tt < 0) return;
      let f = tn.seq ? tn.seq[Math.floor(t * (tn.seqRate ?? 4)) % tn.seq.length] : tn.f0 + ((tn.f1 ?? tn.f0) - tn.f0) * Math.min(1, t / spec.dur);
      if (tn.vib) f *= 1 + 0.03 * Math.sin(2 * Math.PI * tn.vib * t);
      phases[k] += (2 * Math.PI * f) / sr;
      const p = phases[k];
      const w = tn.wave === "saw" ? 2 * ((p / (2 * Math.PI)) % 1) - 1 : tn.wave === "square" ? Math.sign(Math.sin(p)) * 0.6 : Math.sin(p);
      let g = Math.exp(-tt / tn.decay) * Math.min(1, tt / 0.004);
      if (tn.am) g *= 0.6 + 0.4 * Math.sin(2 * Math.PI * tn.am * t);
      s += w * g * tn.gain;
    });
    const fade = Math.min(1, (n - i) / (0.02 * sr));
    d[i] = Math.tanh(s * 0.9) * fade;
  }
  return buf;
}

export interface Vec3 { x: number; y: number; z: number }

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private rainGain!: GainNode;
  private cache = new Map<string, AudioBuffer>();
  private ambStarted = false;
  private override: Record<string, string> = {};
  occluder: ((a: Vec3, b: Vec3) => number) | null = null;
  private listener: Vec3 = { x: 0, y: 0, z: 0 };

  /** Must be called from a user gesture (Start / Join / click). */
  async init() {
    if (this.ctx) { if (this.ctx.state === "suspended") await this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    const c = this.ctx;
    this.master = c.createGain(); this.master.connect(c.destination);
    this.music = c.createGain(); this.sfx = c.createGain(); this.amb = c.createGain();
    this.music.connect(this.master); this.sfx.connect(this.master); this.amb.connect(this.master);
    this.applyVolumes();
    try {
      const res = await fetch("/assets/manifest.json", { cache: "no-store" });
      if (res.ok) { const m = await res.json(); this.override = m.audio ?? {}; }
    } catch { /* optional manifest */ }
    if (c.state === "suspended") await c.resume();
    this.startAmbience();
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = settings.master;
    this.music.gain.value = settings.music * 0.35;
    this.sfx.gain.value = settings.sfx;
    this.amb.gain.value = settings.amb;
  }

  private async buffer(id: LocalId): Promise<AudioBuffer> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const ctx = this.ctx!;
    const url = this.override[id];
    let b: AudioBuffer | null = null;
    if (url) {
      try { b = await ctx.decodeAudioData(await (await fetch(`/assets/${url}`)).arrayBuffer()); } catch { b = null; }
    }
    if (!b) b = synth(ctx, SPECS[id]);
    this.cache.set(id, b);
    return b;
  }

  setListener(p: Vec3, yaw: number) {
    if (!this.ctx) return;
    this.listener = p;
    const l = this.ctx.listener;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(p.x, t); l.positionY.setValueAtTime(p.y + 1.6, t); l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(fx, t); l.forwardY.setValueAtTime(0, t); l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    }
  }

  /** Plays a sound; with `pos` it is spatialised (HRTF, distance rolloff, wall occlusion). */
  async play(id: LocalId, pos?: Vec3, vol = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const buf = await this.buffer(id);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = ctx.createGain();
    g.gain.value = vol;
    if (pos) {
      const p = ctx.createPanner();
      p.panningModel = "HRTF"; p.distanceModel = "inverse";
      p.refDistance = 2.5; p.maxDistance = 70; p.rolloffFactor = 1.5;
      p.positionX.value = pos.x; p.positionY.value = pos.y + 1.2; p.positionZ.value = pos.z;
      const occ = this.occluder ? this.occluder(this.listener, pos) : 0;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = Math.max(500, 14000 / (1 + occ * 2.2));
      g.gain.value = vol * Math.pow(0.62, occ);
      src.connect(lp); lp.connect(g); g.connect(p); p.connect(this.sfx);
    } else {
      src.connect(g); g.connect(this.sfx);
    }
    src.start();
  }

  private noiseBuffer(sec: number) {
    const c = this.ctx!;
    const b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = (w * 0.5 + last * 8) * 0.5; }
    return b;
  }

  private startAmbience() {
    if (this.ambStarted || !this.ctx) return;
    this.ambStarted = true;
    const c = this.ctx;
    const rain = c.createBufferSource(); rain.buffer = this.noiseBuffer(4); rain.loop = true;
    const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 700;
    const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 7000;
    this.rainGain = c.createGain(); this.rainGain.gain.value = 0.35;
    rain.connect(hp); hp.connect(lp); lp.connect(this.rainGain); this.rainGain.connect(this.amb); rain.start();
    const wind = c.createBufferSource(); wind.buffer = this.noiseBuffer(6); wind.loop = true;
    const wl = c.createBiquadFilter(); wl.type = "lowpass"; wl.frequency.value = 320;
    const wg = c.createGain(); wg.gain.value = 0.25;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.11;
    const lg = c.createGain(); lg.gain.value = 0.18;
    lfo.connect(lg); lg.connect(wg.gain); lfo.start();
    wind.connect(wl); wl.connect(wg); wg.connect(this.amb); wind.start();
    // dark drone "music"
    const mk = (f: number, type: OscillatorType, gain: number) => {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const l = c.createBiquadFilter(); l.type = "lowpass"; l.frequency.value = 420;
      const gg = c.createGain(); gg.gain.value = gain;
      const m = c.createOscillator(); m.frequency.value = 0.05 + Math.random() * 0.06;
      const mg = c.createGain(); mg.gain.value = gain * 0.6;
      m.connect(mg); mg.connect(gg.gain); m.start();
      o.connect(l); l.connect(gg); gg.connect(this.music); o.start();
    };
    mk(55, "sawtooth", 0.18); mk(55.7, "sawtooth", 0.14); mk(82.4, "triangle", 0.1); mk(77.8, "sine", 0.08);
  }

  setIndoors(indoors: boolean) {
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(indoors ? 0.12 : 0.45, this.ctx.currentTime, 0.4);
  }
}

export const audio = new AudioEngine();
