// Authoritative match simulation. The client only sends *intent* (movement commands and
// action requests); everything else (catches, pickups, escapes, effects, timers) is decided here.
import { CAR_POS, FRONT_EXIT, GARAGE_DOOR, RULES, WORLD } from "@/shared/constants";
import {
  CLOSED, countOccluders, findFreePoint, groundY, losClear, stepMove, surfaceAt, type Ctx, type Pos,
} from "@/shared/collision";
import { DOORS, HIDE_SPOTS, HUNTER_SPAWNS, PASSAGES, RESPAWN_EXTRA, SURVIVOR_SPAWNS, levelBase, levelOf, type Door } from "@/shared/map";
import type {
  BonusId, Evt, GameAct, ItemKind, MatchResult, MoveCmd, NoiseMarker, ObjId, PlayerPub, PlayerState, Role, SelfState,
  Snapshot, SoundId, TargetPrompt,
} from "@/shared/protocol";
import type { Mode } from "@/shared/protocol";
import {
  SOUND_DEFS, TrapManager, evaluateWin, makeRng, placeItems, requiredEscapes, stepSoundForSurface, trapSpot,
  validateTrapPlacement, type Rng,
} from "@/shared/rules";

export interface MatchPlayerInit { id: string; name: string; role: Role; bot: boolean }
export interface MatchOpts { players: MatchPlayerInit[]; mode: Mode; lives: number; rng?: Rng }

interface Action { kind: string; id: string; start: number; dur: number; x: number; z: number }
interface Hide { spot: string; phase: "in" | "in_hidden" | "out"; start: number; until: number }
interface Travel { passage: string; start: number; until: number; from: Pos; to: Pos; kind: string }

export interface P {
  id: string; name: string; role: Role; bot: boolean;
  x: number; y: number; z: number; yaw: number; pitch: number;
  state: PlayerState; lives: number;
  obj: ObjId[]; bonus: BonusId | null;
  hide: Hide | null; travel: Travel | null; action: Action | null;
  respawnAt: number; protectUntil: number; slowUntil: number; frozenUntil: number; blindUntil: number; immuneUntil: number;
  budget: number; lastSeq: number; stepAcc: number; lastMarkerAt: number;
  lastMoveAt: number; lastStealth: boolean;
  vis: { name: string; t0: number; until: number };
  attackCd: number; pendingAttack: number | null;
  escapedVia: "front" | "car" | null;
  spectate: string | null;
  lastPingAt: number;
  events: Evt[]; evSeq: number;
  left: boolean;
}

type EvtIn = Evt extends infer E ? (E extends { seq: number } ? Omit<E, "seq"> : never) : never;
interface GroundItem { id: number; kind: ItemKind; x: number; y: number; z: number }
interface Marker { id: number; x: number; y: number; z: number; r: number; t0: number; ttl: number }

const rad = (d: number) => (d * Math.PI) / 180;
const dist2 = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

export class Match {
  t = 0;
  mode: Mode;
  rng: Rng;
  players = new Map<string, P>();
  order: string[] = [];
  doors: Record<string, boolean> = {};
  items: GroundItem[] = [];
  traps = new TrapManager();
  markers: Marker[] = [];
  found = new Set<ObjId>();
  front = { chain: true, locked: true, open: false };
  car = { fueled: false, started: false, departed: false, startedAt: 0, departT: 0, lastAlarm: 0 };
  result: MatchResult | null = null;
  private nextId = 1;
  private headStartAnnounced = false;
  private lastHunterEvent = 0;
  readonly totalSurvivors: number;
  readonly ctx: Ctx;

  constructor(o: MatchOpts) {
    this.mode = o.mode;
    this.rng = o.rng ?? Math.random;
    this.ctx = { doorOpen: (id) => this.doors[id] === true };
    for (const d of DOORS) this.doors[d.id] = d.kind === "door" && !d.locked && this.rng() < 0.3;
    const sSpawns = [...SURVIVOR_SPAWNS].sort(() => this.rng() - 0.5);
    const hSpawns = [...HUNTER_SPAWNS];
    let si = 0, hi = 0;
    for (const pi of o.players) {
      const sp = pi.role === "survivor" ? sSpawns[si++ % sSpawns.length] : hSpawns[hi++ % hSpawns.length];
      const p: P = {
        id: pi.id, name: pi.name, role: pi.role, bot: pi.bot, x: sp.x, y: 0, z: sp.z,
        yaw: pi.role === "survivor" ? (sp.z > 0 ? 0 : Math.PI) : Math.PI,
        pitch: 0, state: "alive", lives: pi.role === "survivor" ? o.lives : 0,
        obj: [], bonus: null, hide: null, travel: null, action: null,
        respawnAt: 0, protectUntil: 0, slowUntil: 0, frozenUntil: 0, blindUntil: 0, immuneUntil: 0,
        budget: 0.3, lastSeq: 0, stepAcc: 0, lastMarkerAt: -99, lastMoveAt: -99, lastStealth: false,
        vis: { name: "", t0: 0, until: 0 }, attackCd: 0, pendingAttack: null, escapedVia: null, spectate: null,
        lastPingAt: -99, events: [], evSeq: 0, left: false,
      };
      this.players.set(p.id, p);
      this.order.push(p.id);
    }
    this.totalSurvivors = o.players.filter((p) => p.role === "survivor").length;
    for (const it of placeItems(this.rng)) this.items.push({ id: this.nextId++, kind: it.kind, x: it.x, y: it.y, z: it.z });
  }

  // ------------------------------------------------------------ helpers
  get headStartLeft() { return Math.max(0, RULES.headStartSec - this.t); }
  get timeLeft() { return Math.max(0, RULES.matchSec - this.t); }
  get ended() { return this.result !== null; }
  get(id: string) { return this.players.get(id); }
  survivors() { return [...this.players.values()].filter((p) => p.role === "survivor"); }
  hunters() { return [...this.players.values()].filter((p) => p.role === "hunter"); }
  private escapedCount() { return this.survivors().filter((p) => p.state === "escaped").length; }
  private eliminatedCount() { return this.survivors().filter((p) => p.state === "eliminated").length; }

  private emit(p: P, e: EvtIn) {
    p.events.push({ ...e, seq: ++p.evSeq } as Evt);
    if (p.events.length > 200) p.events.splice(0, p.events.length - 200);
  }
  private msg(p: P, m: string, params?: Record<string, string | number>) { this.emit(p, { k: "msg", m, p: params }); }
  private msgTeam(role: Role, m: string, params?: Record<string, string | number>, except?: string) {
    for (const p of this.players.values()) if (p.role === role && p.id !== except) this.msg(p, m, params);
  }
  private setVis(p: P, name: string, dur: number) { p.vis = { name, t0: this.t, until: this.t + dur }; }
  private frozen(p: P) { return this.t < p.frozenUntil; }
  private blind(p: P) { return this.t < p.blindUntil; }
  private ctrlLocked(p: P) { return this.t < Math.max(p.frozenUntil, p.blindUntil, p.immuneUntil); }
  private hunterLocked(p: P) { return p.role === "hunter" && this.t < RULES.headStartSec; }
  private canAct(p: P) {
    return !this.ended && p.state === "alive" && !p.travel && !(p.hide && p.hide.phase !== "in_hidden") && !this.frozen(p) && !this.hunterLocked(p);
  }
  private canMove(p: P) { return this.canAct(p) && !p.hide; }
  private speedOf(p: P) {
    const base = p.role === "hunter" ? RULES.hunterSpeed : RULES.survivorSpeed;
    return base * (this.t < p.slowUntil ? RULES.slowMul : 1);
  }
  private level(p: P) { return levelOf(p.y); }

  // ------------------------------------------------------------ sound & noise
  sound(snd: SoundId, at: Pos, src: P | null, opt: { marker?: boolean; vol?: number } = {}) {
    const def = SOUND_DEFS[snd];
    for (const q of this.players.values()) {
      if (q.state === "eliminated" || q.state === "escaped" || q.state === "downed") continue;
      const d = Math.hypot(q.x - at.x, q.z - at.z, (q.y - at.y) * 1.5);
      if (d <= def.radius) this.emit(q, { k: "snd", s: snd, x: at.x, y: at.y, z: at.z, v: def.vol * (opt.vol ?? 1), src: src?.id ?? "" });
    }
    if (def.marker && opt.marker !== false && (!src || src.role === "survivor")) this.addMarker(at, def.marker.r, def.marker.ttl);
  }
  private addMarker(at: Pos, r: number, ttl: number) {
    const j = r * 0.4;
    this.markers.push({ id: this.nextId++, x: at.x + (this.rng() - 0.5) * 2 * j, z: at.z + (this.rng() - 0.5) * 2 * j, y: at.y, r, t0: this.t, ttl });
    if (this.markers.length > 60) this.markers.shift();
  }

  // ------------------------------------------------------------ movement
  applyCmds(pid: string, cmds: MoveCmd[]) {
    const p = this.players.get(pid);
    if (!p || this.ended) return;
    for (const c of cmds.slice(0, 40)) {
      if (!(c.seq > p.lastSeq)) continue;
      p.lastSeq = c.seq;
      if (!Number.isFinite(c.yaw) || !Number.isFinite(c.f) || !Number.isFinite(c.s)) continue;
      if (p.state === "alive" && !(p.travel)) { p.yaw = c.yaw; p.pitch = Math.max(-1.5, Math.min(1.5, Number.isFinite(c.pitch) ? c.pitch : 0)); }
      const dt = Math.min(Math.max(c.dt || 0, 0), 0.05);
      if (dt <= 0 || p.budget < dt || !this.canMove(p)) continue;
      p.budget -= dt;
      const f = Math.max(-1, Math.min(1, c.f)), s = Math.max(-1, Math.min(1, c.s));
      const stealth = !!c.stealth;
      const moved = stepMove(p, { f, s, yaw: c.yaw, stealth, dt }, this.speedOf(p), this.ctx);
      if (moved <= 0) continue;
      p.lastMoveAt = this.t; p.lastStealth = stealth;
      if (p.action && dist2(p.x, p.z, p.action.x, p.action.z) > 0.7) this.cancelAction(p);
      if (stealth) { p.stepAcc = 0; continue; }
      p.stepAcc += moved;
      if (p.stepAcc >= RULES.strideNormal) {
        p.stepAcc -= RULES.strideNormal;
        const snd = stepSoundForSurface(surfaceAt(p.x, p.z, p.y), this.rng);
        const markerOk = p.role === "survivor" && this.t - p.lastMarkerAt >= RULES.markerMinGapSec;
        if (markerOk) p.lastMarkerAt = this.t;
        this.sound(snd, p, p, { marker: markerOk });
      }
    }
  }

  // ------------------------------------------------------------ actions
  act(pid: string, a: GameAct) {
    const p = this.players.get(pid);
    if (!p || this.ended) return;
    switch (a.g) {
      case "interact": return this.interact(p);
      case "bonus": return this.useBonus(p);
      case "trap": return this.placeTrap(p);
      case "attack": return this.attack(p);
      case "drop": return this.dropLast(p);
      case "ping": return this.ping(p, a);
      case "spectate": return this.cycleSpectate(p);
    }
  }

  private cancelAction(p: P) {
    if (p.action) { p.action = null; this.msg(p, "msg.actionCancelled"); }
  }

  private doorCenter(d: Door) {
    return d.axis === "x" ? { x: (d.a + d.b) / 2, z: d.fixed } : { x: d.fixed, z: (d.a + d.b) / 2 };
  }
  private facing(p: P, x: number, z: number) {
    const d = dist2(p.x, p.z, x, z);
    if (d < 0.9) return true;
    const dot = ((x - p.x) * -Math.sin(p.yaw) + (z - p.z) * -Math.cos(p.yaw)) / d;
    return dot > 0.4;
  }

  private spotOccupant(spotId: string): P | undefined {
    for (const q of this.players.values()) if (q.hide && q.hide.spot === spotId && q.state === "alive") return q;
    return undefined;
  }

  /** Best interaction candidate for this player (also used for the HUD prompt). */
  findTarget(p: P): (TargetPrompt & { score: number }) | null {
    if (p.state !== "alive" || p.travel || this.ended) return null;
    const c: (TargetPrompt & { score: number })[] = [];
    const lvl = this.level(p);
    if (p.hide) {
      if (p.hide.phase === "in_hidden") return { kind: "unhide", id: p.hide.spot, textKey: "act.unhide", enabled: true, dur: 0, score: 0 };
      return null;
    }
    const add = (kind: string, id: string, textKey: string, enabled: boolean, dur: number, score: number) => c.push({ kind, id, textKey, enabled, dur, score });
    const surv = p.role === "survivor";
    if (surv) {
      for (const it of this.items) {
        const d = dist2(p.x, p.z, it.x, it.z);
        if (d < 1.9 && Math.abs(it.y - p.y) < 1.8 && this.facing(p, it.x, it.z)) {
          const isBonus = it.kind === "freeze" || it.kind === "flash";
          const ok = isBonus ? p.bonus === null : p.obj.length < 2;
          add("pickup", String(it.id), ok ? "act.pickup" : "act.pickup.full", ok, 0, d - 0.4);
        }
      }
      if (lvl === 0 && !this.front.open && dist2(p.x, p.z, FRONT_EXIT.x, FRONT_EXIT.interactZ) < 2.3 && p.z > 6.8) {
        if (this.front.chain) {
          const ok = p.obj.includes("boltCutters");
          add("cut", "front", ok ? "act.cut" : "act.needCutters", ok, RULES.cutChainSec, 0.5);
        } else {
          const ok = p.obj.includes("frontKey");
          add("unlock", "front", ok ? "act.unlock" : "act.needKey", ok, RULES.unlockSec, 0.5);
        }
      }
      if (lvl === 0 && !this.car.started && dist2(p.x, p.z, CAR_POS.x, CAR_POS.z) < 3.1) {
        if (!this.car.fueled) {
          const ok = p.obj.includes("fuelCan");
          add("fuel", "car", ok ? "act.fuel" : "act.needFuel", ok, RULES.fuelSec, 0.8);
        } else {
          const ok = p.obj.includes("carKey");
          add("start", "car", ok ? "act.start" : "act.needCarKey", ok, RULES.startCarSec, 0.8);
        }
      }
      for (const h of HIDE_SPOTS) {
        if (h.level === lvl && dist2(p.x, p.z, h.entry.x, h.entry.z) < 1.3 && !this.spotOccupant(h.id)) add("hide", h.id, "act.hide", true, 0, dist2(p.x, p.z, h.entry.x, h.entry.z));
      }
      for (const ps of PASSAGES) {
        const ends = ps.twoWay ? [ps.a, ps.b] : [ps.a];
        for (const e of ends) if (e.level === lvl && dist2(p.x, p.z, e.x, e.z) < 1.3) add("passage", ps.id, `act.passage.${ps.kind}`, true, ps.dur, dist2(p.x, p.z, e.x, e.z));
      }
      for (const tr of this.traps.traps) {
        const d = dist2(p.x, p.z, tr.x, tr.z);
        if (d < 1.6 && Math.abs(tr.y - p.y) < 1.2) add("disarm", String(tr.id), "act.disarm", true, RULES.disarmSec, d - 0.3);
      }
    } else {
      for (const h of HIDE_SPOTS) {
        if (h.level === lvl && dist2(p.x, p.z, h.entry.x, h.entry.z) < 1.6 && this.spotOccupant(h.id)) add("search", h.id, "act.search", true, RULES.searchSec, dist2(p.x, p.z, h.entry.x, h.entry.z));
      }
    }
    for (const d of DOORS) {
      if (d.kind !== "door" || d.level !== lvl) continue;
      const m = this.doorCenter(d);
      const dd = dist2(p.x, p.z, m.x, m.z);
      if (dd < 2.0 && this.facing(p, m.x, m.z)) {
        const open = this.doors[d.id];
        const locked = d.locked && surv;
        add("door", d.id, locked ? "act.door.locked" : open ? "act.door.close" : "act.door.open", !locked, 0, dd + 0.35);
      }
    }
    if (!c.length) return null;
    c.sort((a, b) => a.score - b.score);
    return c[0];
  }

  private interact(p: P) {
    if (p.state === "eliminated" || p.state === "escaped") { this.cycleSpectate(p); return; }
    if (p.action) return;
    if (p.hide) {
      if (p.hide.phase === "in_hidden") this.beginUnhide(p);
      return;
    }
    if (!this.canAct(p)) return;
    const tg = this.findTarget(p);
    if (!tg || !tg.enabled) return;
    switch (tg.kind) {
      case "door": return this.toggleDoor(p, tg.id);
      case "pickup": return this.pickup(p, Number(tg.id));
      case "hide": return this.beginHide(p, tg.id);
      case "passage": return this.beginTravel(p, tg.id);
      case "cut": case "unlock": case "fuel": case "start": case "disarm": case "search":
        p.action = { kind: tg.kind, id: tg.id, start: this.t, dur: tg.dur, x: p.x, z: p.z };
        this.setVis(p, "work", tg.dur);
        return;
    }
  }

  private toggleDoor(p: P, id: string) {
    const d = DOORS.find((x) => x.id === id);
    if (!d) return;
    if (d.locked && p.role === "survivor") return;
    if (d.locked && p.role === "hunter") d.locked = false;
    const open = !this.doors[id];
    // do not close a door on top of a player
    if (!open) {
      for (const q of this.players.values()) {
        if (q.state !== "alive" || q.travel || q.hide) continue;
        const c = d.collider;
        if (q.x > c.x0 - 0.5 && q.x < c.x1 + 0.5 && q.z > c.z0 - 0.5 && q.z < c.z1 + 0.5 && Math.abs(q.y - c.y0) < 1) return;
      }
    }
    this.doors[id] = open;
    this.setVis(p, "door", 0.6);
    const m = this.doorCenter(d);
    const at = { x: m.x, y: levelBase(d.level) + 1, z: m.z };
    this.sound(d.noisy ? "door_creak" : open ? "door_open" : "door_close", at, p);
  }

  private pickup(p: P, itemId: number) {
    const i = this.items.findIndex((x) => x.id === itemId);
    if (i < 0) return;
    const it = this.items[i];
    const isBonus = it.kind === "freeze" || it.kind === "flash";
    if (isBonus) { if (p.bonus) return; p.bonus = it.kind as BonusId; }
    else { if (p.obj.length >= 2) return; p.obj.push(it.kind as ObjId); this.found.add(it.kind as ObjId); }
    this.items.splice(i, 1);
    this.setVis(p, "pickup", 0.7);
    this.sound("pickup", p, p);
  }

  private dropLast(p: P) {
    if (p.state !== "alive" || !p.obj.length || p.hide || p.travel) return;
    const kind = p.obj.pop() as ObjId;
    this.placeDropped(p, kind);
    this.setVis(p, "pickup", 0.6);
    this.msg(p, "msg.dropped");
    this.sound("drop", p, p);
  }

  private placeDropped(p: Pos, kind: ItemKind) {
    const spot = findFreePoint(p.x, p.z, p.y, this.ctx, 0.5) ?? { x: p.x, z: p.z };
    this.items.push({ id: this.nextId++, kind, x: spot.x, y: p.y + 0.15, z: spot.z });
  }

  private beginHide(p: P, spotId: string) {
    const s = HIDE_SPOTS.find((h) => h.id === spotId);
    if (!s) return;
    p.x = s.entry.x; p.z = s.entry.z;
    p.hide = { spot: s.id, phase: "in", start: this.t, until: this.t + RULES.hideTransitionSec };
    this.sound("hide_in", p, p);
  }
  private beginUnhide(p: P) {
    if (!p.hide) return;
    p.hide = { ...p.hide, phase: "out", start: this.t, until: this.t + RULES.hideTransitionSec };
    this.sound("hide_out", p, p);
  }

  private beginTravel(p: P, id: string) {
    const ps = PASSAGES.find((x) => x.id === id);
    if (!ps || p.role !== "survivor") { this.msg(p, "msg.cantHunter"); return; }
    const lvl = this.level(p);
    let from = ps.a, to = ps.b;
    if (ps.twoWay && ps.b.level === lvl && dist2(p.x, p.z, ps.b.x, ps.b.z) < dist2(p.x, p.z, ps.a.x, ps.a.z)) { from = ps.b; to = ps.a; }
    else if (from.level !== lvl) return;
    p.travel = {
      passage: ps.id, start: this.t, until: this.t + ps.dur, kind: ps.kind,
      from: { x: from.x, y: levelBase(from.level), z: from.z }, to: { x: to.x, y: levelBase(to.level), z: to.z },
    };
    p.action = null;
    this.sound(ps.kind === "bookshelf" ? "bookshelf" : "crawl", p, p);
  }

  private completeTravel(p: P) {
    const tr = p.travel;
    if (!tr) return;
    p.x = tr.to.x; p.y = tr.to.y; p.z = tr.to.z;
    p.travel = null;
    this.sound(tr.kind === "chute" ? "chute_land" : tr.kind === "bookshelf" ? "bookshelf" : "crawl", p, p);
  }

  private completeAction(p: P) {
    const a = p.action;
    if (!a) return;
    p.action = null;
    switch (a.kind) {
      case "cut":
        if (!p.obj.includes("boltCutters") || !this.front.chain) return;
        this.front.chain = false;
        this.sound("chain_cut", { x: FRONT_EXIT.x, y: 1.2, z: FRONT_EXIT.z }, p);
        this.msgTeam("survivor", "msg.chainCut");
        return;
      case "unlock":
        if (!p.obj.includes("frontKey") || this.front.chain || this.front.open) return;
        this.front.locked = false; this.front.open = true; this.doors["front"] = true;
        this.sound("key_unlock", { x: FRONT_EXIT.x, y: 1.2, z: FRONT_EXIT.z }, p);
        this.sound("door_creak", { x: FRONT_EXIT.x, y: 1.2, z: FRONT_EXIT.z }, p);
        this.msgTeam("survivor", "msg.doorUnlocked");
        return;
      case "fuel": {
        const i = p.obj.indexOf("fuelCan");
        if (i < 0 || this.car.fueled) return;
        p.obj.splice(i, 1);
        this.car.fueled = true;
        this.sound("fuel_fill", { x: CAR_POS.x, y: 1, z: CAR_POS.z }, p);
        this.msgTeam("survivor", "msg.fueled");
        return;
      }
      case "start": {
        if (!p.obj.includes("carKey") || !this.car.fueled || this.car.started) return;
        this.car.started = true; this.car.startedAt = this.t; this.car.lastAlarm = this.t;
        this.doors["garage"] = true;
        this.sound("car_start", { x: CAR_POS.x, y: 1, z: CAR_POS.z }, p);
        this.msgTeam("survivor", "msg.carStarted");
        return;
      }
      case "disarm": {
        const tr = this.traps.traps.find((x) => x.id === Number(a.id));
        if (!tr) return;
        this.traps.remove(tr.id);
        this.sound("trap_disarm", { x: tr.x, y: tr.y + 0.2, z: tr.z }, p);
        this.msg(p, "msg.trapDisarmed");
        return;
      }
      case "search": {
        const occ = this.spotOccupant(a.id);
        if (occ && occ.hide) {
          this.setVis(p, "attack", 0.5);
          this.catchPlayer(occ, p);
        }
        return;
      }
    }
  }

  // ------------------------------------------------------------ hunters
  private attack(p: P) {
    if (p.role !== "hunter" || !this.canAct(p) || this.t < p.attackCd || p.pendingAttack !== null) return;
    p.pendingAttack = this.t + RULES.attackWindup;
    p.attackCd = this.t + RULES.attackMissCd;
    this.setVis(p, "attack", 0.6);
    this.sound("attack_swing", p, p);
  }

  private resolveAttack(h: P) {
    h.pendingAttack = null;
    if (!this.canAct(h)) return;
    let best: P | null = null, bd: number = RULES.attackRange;
    for (const s of this.players.values()) {
      if (s.role !== "survivor" || s.state !== "alive" || s.hide || s.travel || this.t < s.protectUntil) continue;
      const d = dist2(h.x, h.z, s.x, s.z);
      if (d > bd || Math.abs(s.y - h.y) > 1.3) continue;
      if (d > 0.8) {
        const dot = ((s.x - h.x) * -Math.sin(h.yaw) + (s.z - h.z) * -Math.cos(h.yaw)) / d;
        if (dot < Math.cos(rad(65))) continue;
      }
      if (!losClear({ x: h.x, y: h.y, z: h.z }, { x: s.x, y: s.y, z: s.z }, this.ctx)) continue;
      best = s; bd = d;
    }
    if (best) { h.attackCd = this.t + RULES.attackHitCd; this.catchPlayer(best, h); }
  }

  private placeTrap(p: P) {
    if (p.role !== "hunter" || !this.canAct(p)) return;
    if (this.t < RULES.headStartSec) { this.msg(p, "msg.trapHeadStart"); return; }
    const why = this.traps.canPlace(this.t);
    if (why === "cooldown") { this.msg(p, "msg.trapCooldown"); return; }
    if (why === "limit") { this.msg(p, "msg.trapLimit"); return; }
    const spot = trapSpot(p);
    if (validateTrapPlacement(spot.x, spot.z, spot.y, this.ctx, this.traps.traps)) { this.msg(p, "msg.trapInvalid"); return; }
    this.traps.place(this.t, spot.x, spot.y, spot.z);
    this.setVis(p, "trap", 0.9);
    this.sound("trap_set", { x: spot.x, y: spot.y, z: spot.z }, p);
    this.msgTeam("hunter", "msg.trapPlaced");
  }

  // ------------------------------------------------------------ bonus items
  private useBonus(p: P) {
    if (p.role !== "survivor" || !p.bonus || !this.canAct(p) || p.hide) return;
    const kind = p.bonus;
    let target: P | null = null, bd: number = RULES.bonusRange;
    for (const h of this.hunters()) {
      if (h.state !== "alive") continue;
      const d = dist2(p.x, p.z, h.x, h.z);
      if (d > bd || Math.abs(h.y - p.y) > 2) continue;
      const dot = d < 0.5 ? 1 : ((h.x - p.x) * -Math.sin(p.yaw) + (h.z - p.z) * -Math.cos(p.yaw)) / d;
      if (dot < Math.cos(rad(RULES.bonusAimDeg))) continue;
      if (!losClear({ x: p.x, y: p.y, z: p.z }, { x: h.x, y: h.y, z: h.z }, this.ctx)) continue;
      target = h; bd = d;
    }
    if (!target) { this.msg(p, "msg.noTarget"); return; }
    if (this.ctrlLocked(target)) { this.msg(p, "msg.targetImmune"); return; }
    p.bonus = null;
    this.setVis(p, "pickup", 0.7);
    if (kind === "freeze") {
      target.frozenUntil = this.t + RULES.freezeSec;
      target.immuneUntil = target.frozenUntil + RULES.ctrlImmunitySec;
      target.action = null; target.pendingAttack = null;
      this.setVis(target, "stun", RULES.freezeSec);
      this.emit(target, { k: "freeze" });
      this.msg(target, "msg.youFrozen");
      this.msg(p, "msg.freezeHit");
      this.sound("freeze", target, p, { marker: false });
      this.sound("freeze", p, p);
    } else {
      target.blindUntil = this.t + RULES.blindSec;
      target.immuneUntil = target.blindUntil + RULES.ctrlImmunitySec;
      this.setVis(target, "blind", RULES.blindSec);
      this.emit(target, { k: "blind" });
      this.msg(target, "msg.youBlind");
      this.msg(p, "msg.flashHit");
      this.sound("flash", target, p, { marker: false });
      this.sound("flash", p, p);
    }
  }

  // ------------------------------------------------------------ catches, respawn, escape
  catchPlayer(s: P, h: P) {
    if (s.state !== "alive" || this.ended) return;
    s.action = null; s.hide = null; s.travel = null; s.pendingAttack = null;
    for (const k of s.obj) this.placeDropped(s, k);
    s.obj = []; s.bonus = null;
    s.lives = Math.max(0, s.lives - 1);
    this.sound("hit", s, h, { marker: false });
    this.emit(s, { k: "caught", by: h.name });
    if (s.lives > 0) {
      s.state = "downed";
      s.respawnAt = this.t + RULES.respawnSec;
      this.msg(s, "msg.caught");
    } else {
      s.state = "eliminated";
      this.msg(s, "msg.eliminated");
      this.pickSpectate(s);
    }
    this.msgTeam("survivor", "msg.teammateCaught", { name: s.name }, s.id);
    this.msg(h, "msg.hunterCatch", { name: s.name });
    this.checkEnd();
  }

  private respawn(s: P) {
    const spots = [...SURVIVOR_SPAWNS, ...RESPAWN_EXTRA];
    const hs = this.hunters();
    const scored = spots.map((sp) => ({ sp, d: Math.min(99, ...hs.map((h) => dist2(h.x, h.z, sp.x, sp.z))) }));
    let pool = scored.filter((x) => x.d >= 14);
    if (!pool.length) pool = [scored.sort((a, b) => b.d - a.d)[0]];
    const pick = pool[Math.floor(this.rng() * pool.length)].sp;
    s.x = pick.x; s.z = pick.z; s.y = 0;
    s.state = "alive"; s.protectUntil = this.t + RULES.respawnProtectSec; s.slowUntil = 0;
    s.yaw = pick.z > 0 ? 0 : Math.PI;
    this.emit(s, { k: "respawn" });
    this.msg(s, "msg.respawned");
    this.sound("respawn", s, s, { marker: false });
  }

  private escape(p: P, via: "front" | "car") {
    for (const k of p.obj) this.placeDropped(p, k);
    p.obj = [];
    p.state = "escaped"; p.escapedVia = via; p.action = null; p.hide = null;
    this.emit(p, { k: "escape", via });
    this.msgTeam("survivor", "msg.teammateEscaped", { name: p.name }, p.id);
    this.pickSpectate(p);
    this.checkEnd();
  }

  private pickSpectate(p: P) {
    const alive = this.survivors().filter((s) => s.state === "alive" && s.id !== p.id);
    p.spectate = alive.length ? alive[0].id : null;
  }
  private cycleSpectate(p: P) {
    if (p.state !== "eliminated" && p.state !== "escaped") return;
    const alive = this.survivors().filter((s) => s.state === "alive" && s.id !== p.id);
    if (!alive.length) { p.spectate = null; return; }
    const i = alive.findIndex((s) => s.id === p.spectate);
    p.spectate = alive[(i + 1) % alive.length].id;
  }

  private ping(p: P, a: Extract<GameAct, { g: "ping" }>) {
    if (p.state !== "alive" && p.state !== "escaped" && p.state !== "eliminated") return;
    if (this.t - p.lastPingAt < 1.2) return;
    if (![a.x, a.y, a.z].every(Number.isFinite) || Math.hypot(a.x - p.x, a.z - p.z) > 60) { this.msg(p, "msg.pingDenied"); return; }
    p.lastPingAt = this.t;
    for (const q of this.players.values()) {
      if (q.role === p.role) this.emit(q, { k: "ping", from: p.id, name: p.name, kind: a.kind, x: a.x, y: a.y, z: a.z });
    }
  }

  forfeit(pid: string) {
    const p = this.players.get(pid);
    if (!p || p.left || this.ended) return;
    p.left = true;
    if (p.role === "survivor" && (p.state === "alive" || p.state === "downed")) {
      for (const k of p.obj) this.placeDropped(p, k);
      p.obj = []; p.state = "eliminated"; p.hide = null; p.travel = null; p.action = null;
      this.checkEnd();
    } else if (p.role === "hunter") {
      p.state = "eliminated";
      if (this.hunters().every((h) => h.left)) this.finish("survivors", "forfeit");
    }
  }

  // ------------------------------------------------------------ tick
  tick(dt: number) {
    if (this.ended) return;
    this.t += dt;
    if (!this.headStartAnnounced && this.t >= RULES.headStartSec) {
      this.headStartAnnounced = true;
      for (const p of this.players.values()) this.msg(p, "msg.headStartOver");
    }
    for (const p of this.players.values()) {
      p.budget = Math.min(RULES.maxCmdBudgetSec, p.budget + dt);
      if (p.hide && this.t >= p.hide.until) {
        if (p.hide.phase === "in") {
          const s = HIDE_SPOTS.find((h) => h.id === p.hide!.spot)!;
          p.x = s.inside.x; p.z = s.inside.z;
          p.hide = { ...p.hide, phase: "in_hidden" };
        } else if (p.hide.phase === "out") {
          const s = HIDE_SPOTS.find((h) => h.id === p.hide!.spot)!;
          p.x = s.entry.x; p.z = s.entry.z;
          p.hide = null;
        }
      }
      if (p.travel && this.t >= p.travel.until) this.completeTravel(p);
      if (p.action && this.t >= p.action.start + p.action.dur) this.completeAction(p);
      if (p.action && (this.frozen(p) || p.state !== "alive")) p.action = null;
      if (p.state === "downed" && this.t >= p.respawnAt) this.respawn(p);
      if (p.pendingAttack !== null && this.t >= p.pendingAttack) this.resolveAttack(p);
    }
    // traps
    this.traps.expire(this.t);
    for (const tr of [...this.traps.traps]) {
      if (this.t < tr.placedAt + RULES.trapArmSec) continue;
      for (const s of this.survivors()) {
        if (s.state !== "alive" || s.hide || s.travel || this.t < s.protectUntil) continue;
        if (dist2(s.x, s.z, tr.x, tr.z) < RULES.trapRadius && Math.abs(s.y - tr.y) < 1.2) {
          this.traps.remove(tr.id);
          if (this.t >= s.slowUntil) s.slowUntil = this.t + RULES.trapSlowSec; // never stacks or extends
          this.msg(s, "msg.slowed");
          this.sound("trap_snap", { x: tr.x, y: tr.y + 0.2, z: tr.z }, s);
          this.msgTeam("hunter", "msg.trapTriggered");
          break;
        }
      }
    }
    this.markers = this.markers.filter((m) => this.t - m.t0 < m.ttl);
    // front-door escape zone
    if (this.front.open) {
      const z = FRONT_EXIT.zone;
      for (const s of this.survivors()) if (s.state === "alive" && !s.hide && s.x > z.x0 && s.x < z.x1 && s.z > z.z0 && s.z < z.z1) this.escape(s, "front");
    }
    // car
    if (this.car.started && !this.car.departed) {
      if (this.t - this.car.lastAlarm >= 3) { this.car.lastAlarm = this.t; this.sound("alarm", { x: CAR_POS.x, y: 1.2, z: CAR_POS.z }, null); }
      if (this.t >= this.car.startedAt + RULES.carDepartDelay) {
        const riders = this.survivors().filter((s) => s.state === "alive" && !s.hide && !s.travel && levelOf(s.y) === 0 && dist2(s.x, s.z, CAR_POS.x, CAR_POS.z) <= RULES.carBoardRadius);
        if (riders.length) {
          this.car.departed = true; this.car.departT = this.t;
          this.sound("car_depart", { x: GARAGE_DOOR.x, y: 1, z: GARAGE_DOOR.z }, null);
          for (const r of riders) this.escape(r, "car");
        }
      }
    }
    this.checkEnd();
  }

  private checkEnd() {
    if (this.ended) return;
    const w = evaluateWin({ mode: this.mode, totalSurvivors: this.totalSurvivors, escaped: this.escapedCount(), eliminated: this.eliminatedCount(), timeLeft: this.timeLeft });
    if (w) this.finish(w.winner, w.reason);
  }

  private finish(winner: "survivors" | "hunters", reason: string) {
    if (this.result) return;
    this.result = {
      winner, reason, required: requiredEscapes(this.mode),
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, role: p.role, state: p.state, escapedVia: p.escapedVia, lives: p.lives })),
    };
    for (const p of this.players.values()) this.emit(p, { k: "end" });
  }

  // ------------------------------------------------------------ snapshots
  drain(pid: string, ack: number): Evt[] {
    const p = this.players.get(pid);
    if (!p) return [];
    if (ack > 0) p.events = p.events.filter((e) => e.seq > ack);
    return p.events.slice(0, 100);
  }

  private pub(o: P): PlayerPub {
    const moving = this.t - o.lastMoveAt < 0.25;
    return {
      id: o.id, name: o.name, role: o.role, x: o.x, y: o.y, z: o.z, yaw: o.yaw, pitch: o.pitch,
      mv: moving ? (o.lastStealth ? 2 : 1) : 0,
      act: o.action ? "work" : this.t < o.vis.until ? o.vis.name : "",
      actT: this.t - o.vis.t0,
      fade: this.t < o.protectUntil ? 1 - (o.protectUntil - this.t) / RULES.respawnProtectSec : 1,
      frozen: this.frozen(o), blind: this.blind(o), slowed: this.t < o.slowUntil,
      hiding: o.hide && o.hide.phase !== "in_hidden" ? (o.hide.phase as "in" | "out") : "",
      spot: o.hide?.spot ?? "",
    };
  }

  snapshotFor(pid: string): Snapshot | null {
    const p = this.players.get(pid);
    if (!p) return null;
    let pov = p;
    if ((p.state === "eliminated" || p.state === "escaped") && p.role === "survivor") {
      const f = p.spectate ? this.players.get(p.spectate) : undefined;
      if (f && f.state === "alive") pov = f; else { this.pickSpectate(p); const f2 = p.spectate ? this.players.get(p.spectate) : undefined; if (f2) pov = f2; }
    }
    const povPos: Pos = { x: pov.x, y: pov.y, z: pov.z };
    const players: PlayerPub[] = [];
    for (const o of this.players.values()) {
      if (o.id === p.id && pov === p) continue;
      if (o.state !== "alive" || (o.hide && o.hide.phase === "in_hidden" && o.id !== pov.id) || o.travel) continue;
      if (o.id === p.id) continue; // a spectator's own avatar is gone
      if (o.id === pov.id) { players.push(this.pub(o)); continue; }
      const d = Math.hypot(o.x - pov.x, o.z - pov.z);
      if (d > RULES.visionRange) continue;
      if (d > RULES.nearSeeRange && !losClear({ ...povPos, y: povPos.y }, { x: o.x, y: o.y, z: o.z }, this.ctx)) continue;
      players.push(this.pub(o));
    }
    const prompt = p.state === "alive" ? this.findTarget(p) : null;
    const you: SelfState = {
      id: p.id, role: p.role, state: p.state,
      x: pov.x, y: pov.y, z: pov.z, lastSeq: p.lastSeq,
      speed: this.speedOf(p), canMove: this.canMove(p), lives: p.lives,
      obj: [...p.obj], bonus: p.bonus, hidden: !!p.hide && p.hide.phase === "in_hidden",
      hidingSpot: p.hide?.spot ?? "", hidePhase: p.hide?.phase ?? "", hideT: p.hide ? this.t - p.hide.start : 0,
      travel: p.travel ? {
        passage: p.travel.passage, kind: p.travel.kind, p: (this.t - p.travel.start) / (p.travel.until - p.travel.start),
        fx: p.travel.from.x, fy: p.travel.from.y, fz: p.travel.from.z, tx: p.travel.to.x, ty: p.travel.to.y, tz: p.travel.to.z,
      } : null,
      respawnLeft: p.state === "downed" ? Math.max(0, p.respawnAt - this.t) : 0,
      protectLeft: Math.max(0, p.protectUntil - this.t),
      slowLeft: Math.max(0, p.slowUntil - this.t),
      frozenLeft: Math.max(0, p.frozenUntil - this.t),
      blindLeft: Math.max(0, p.blindUntil - this.t),
      immuneLeft: Math.max(0, p.immuneUntil - this.t),
      action: p.action ? { kind: p.action.kind, p: Math.min(1, (this.t - p.action.start) / p.action.dur) } : null,
      prompt: prompt ? { kind: prompt.kind, id: prompt.id, textKey: prompt.textKey, enabled: prompt.enabled, dur: prompt.dur } : null,
      spectating: pov !== p ? pov.id : null,
      escapedVia: p.escapedVia, headStart: this.t < RULES.headStartSec,
    };
    const items = this.items
      .filter((i) => Math.hypot(i.x - pov.x, i.z - pov.z) < 15 && Math.abs(i.y - pov.y) < 4.5)
      .map((i) => ({ id: i.id, kind: i.kind, x: i.x, y: i.y, z: i.z }));
    const hunterView = p.role === "hunter";
    const traps = this.traps.traps
      .filter((tr) => hunterView || Math.hypot(tr.x - pov.x, tr.z - pov.z) < 20)
      .map((tr) => ({ id: tr.id, x: tr.x, y: tr.y, z: tr.z, armed: this.t >= tr.placedAt + RULES.trapArmSec, life: tr.expiresAt - this.t }));
    const snap: Snapshot = {
      t: this.t, timeLeft: this.timeLeft, headStartLeft: this.headStartLeft, players, you,
      doors: { ...this.doors }, items, traps,
      exits: { front: { ...this.front }, car: { fueled: this.car.fueled, started: this.car.started, departed: this.car.departed, departT: this.car.departed ? this.t - this.car.departT : 0 } },
      team: [...this.players.values()].map((o) => ({ id: o.id, name: o.name, role: o.role, state: o.state, lives: o.lives })),
      objFound: hunterView ? [] : [...this.found],
      escapes: this.escapedCount(), required: requiredEscapes(this.mode),
    };
    if (hunterView) {
      // PRIVATE hunter-only channel: temporary noise markers (never live positions).
      const markers: NoiseMarker[] = this.markers.map((m) => ({ id: m.id, x: m.x, y: m.y, z: m.z, level: levelOf(m.y), r: m.r, age: this.t - m.t0, ttl: m.ttl }));
      snap.hunter = { cdLeft: this.traps.cooldownLeft(this.t), traps: this.traps.traps.length, maxTraps: RULES.maxTraps, markers };
    }
    return snap;
  }
}

export { WORLD, CLOSED, countOccluders, groundY };
