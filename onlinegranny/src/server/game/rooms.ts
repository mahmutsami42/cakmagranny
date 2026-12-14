// Lobby, room codes, hunter selection, countdown, match lifecycle and reconnect handling.
import { RULES, TICK_RATE } from "@/shared/constants";
import type { HunterPick, LobbyPlayer, LobbyState, Mode, Phase, Req, ReqEnvelope, Resp, RoomSettings } from "@/shared/protocol";
import { hunterCount, selectHunters } from "@/shared/rules";
import { Match } from "./match";
import type { MatchResult } from "@/shared/protocol";

interface RP {
  id: string; token: string; name: string; ready: boolean; volunteer: boolean; hostPick: boolean;
  bot: boolean; lastSeen: number; wantsRematch: boolean; gone: boolean; disconnectedAt: number | null;
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const nowSec = () => Date.now() / 1000;

export class Room {
  phase: Phase = "lobby";
  players: RP[] = [];
  hostId = "";
  match: Match | null = null;
  result: MatchResult | null = null;
  countdownEnd = 0;
  counts: Record<string, number> = {};
  lastHunters: string[] = [];
  emptySince: number | null = null;
  private botN = 0;
  constructor(public code: string, public settings: RoomSettings, private rng: () => number = Math.random) {}

  get humans() { return this.players.filter((p) => !p.bot); }
  private hunterTarget() { return hunterCount(this.settings.mode); }

  block(): string | null {
    if (this.players.length < 4) return "lobby.block.full";
    if (!this.players.every((p) => p.ready || p.bot)) return "lobby.block.ready";
    if (this.settings.hunterPick === "host" && this.players.filter((p) => p.hostPick).length !== this.hunterTarget()) return "lobby.block.hostPick";
    return null;
  }

  lobbyState(): LobbyState {
    const block = this.block();
    return {
      code: this.code, phase: this.phase, settings: this.settings, hostId: this.hostId,
      players: this.players.map((p): LobbyPlayer => ({
        id: p.id, name: p.name, ready: p.ready || p.bot, volunteer: p.volunteer, hostPick: p.hostPick,
        isHost: p.id === this.hostId, bot: p.bot, connected: p.bot || p.disconnectedAt === null, wantsRematch: p.wantsRematch,
      })),
      countdown: this.phase === "countdown" ? Math.max(0, this.countdownEnd - nowSec()) : null,
      canStart: block === null, startBlock: block, result: this.result,
    };
  }

  addPlayer(name: string, bot = false): RP {
    const p: RP = {
      id: crypto.randomUUID().slice(0, 8), token: crypto.randomUUID(), name, ready: bot, volunteer: false, hostPick: false,
      bot, lastSeen: nowSec(), wantsRematch: false, gone: false, disconnectedAt: null,
    };
    this.players.push(p);
    if (!this.hostId && !bot) this.hostId = p.id;
    return p;
  }

  removePlayer(id: string) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    if (this.match && this.phase === "playing") this.match.forfeit(id);
    this.players.splice(i, 1);
    if (this.hostId === id) this.hostId = this.humans[0]?.id ?? "";
    if (this.phase === "countdown") this.phase = "lobby";
    if (!this.humans.length) this.emptySince = nowSec();
  }

  addBot() {
    this.botN++;
    this.addPlayer(`Bot-${this.botN}`, true);
  }

  startMatch() {
    const ids = this.players.map((p) => p.id);
    const hunters = selectHunters({
      mode: this.settings.mode, ids, pick: this.settings.hunterPick,
      volunteers: this.players.filter((p) => p.volunteer).map((p) => p.id),
      hostPicks: this.players.filter((p) => p.hostPick).map((p) => p.id),
      lastHunters: this.lastHunters, counts: this.counts, rng: this.rng,
    });
    for (const h of hunters) this.counts[h] = (this.counts[h] ?? 0) + 1;
    this.lastHunters = hunters;
    this.match = new Match({
      mode: this.settings.mode, lives: this.settings.lives, rng: this.rng,
      players: this.players.map((p) => ({ id: p.id, name: p.name, role: hunters.includes(p.id) ? "hunter" : "survivor", bot: p.bot })),
    });
    this.result = null;
    this.phase = "playing";
    for (const p of this.players) { p.lastSeen = nowSec(); p.disconnectedAt = null; }
  }

  resetToLobby() {
    this.phase = "lobby";
    this.match = null;
    this.result = null;
    for (const p of this.players) { p.ready = p.bot; p.wantsRematch = false; p.volunteer = false; p.hostPick = false; }
  }

  tick(dt: number) {
    const now = nowSec();
    if (this.phase === "lobby" || this.phase === "countdown") {
      for (const p of [...this.humans]) if (now - p.lastSeen > RULES.idleKickLobbySec) this.removePlayer(p.id);
      const ok = this.block() === null;
      if (this.phase === "lobby" && ok) { this.phase = "countdown"; this.countdownEnd = now + RULES.countdownSec; }
      else if (this.phase === "countdown" && !ok) this.phase = "lobby";
      else if (this.phase === "countdown" && now >= this.countdownEnd) this.startMatch();
    } else if (this.phase === "playing" && this.match) {
      for (const p of this.humans) {
        if (now - p.lastSeen > 8 && p.disconnectedAt === null) p.disconnectedAt = now;
        if (p.disconnectedAt !== null && now - p.disconnectedAt > RULES.reconnectGraceSec && !p.gone) { p.gone = true; this.match.forfeit(p.id); }
      }
      this.match.tick(dt);
      if (this.match.result) { this.result = this.match.result; this.phase = "ended"; }
    }
    if (this.phase === "ended") {
      for (const p of this.humans) if (now - p.lastSeen > 120) this.removePlayer(p.id);
    }
    if (!this.humans.length && this.emptySince === null) this.emptySince = now;
    if (this.humans.length) this.emptySince = null;
  }
}

const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 16);

export class Registry {
  rooms = new Map<string, Room>();
  private timer: ReturnType<typeof setInterval> | null = null;

  start() {
    if (this.timer) return;
    let last = Date.now();
    this.timer = setInterval(() => {
      const n = Date.now();
      const dt = Math.min(0.2, (n - last) / 1000);
      last = n;
      this.tickAll(dt);
    }, 1000 / TICK_RATE);
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }

  tickAll(dt: number) {
    for (const [code, r] of this.rooms) {
      r.tick(dt);
      if (r.emptySince !== null && nowSec() - r.emptySince > 90) this.rooms.delete(code);
    }
  }

  private newCode() {
    for (let i = 0; i < 50; i++) {
      let c = "";
      for (let j = 0; j < 5; j++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
    throw new Error("code");
  }

  create(name: string, isPrivate: boolean): Resp {
    if (this.rooms.size > 80) return { ok: false, err: "err.tooMany" };
    const nm = cleanName(name);
    if (!nm) return { ok: false, err: "err.badName" };
    const room = new Room(this.newCode(), { mode: "classic", lives: RULES.defaultLives, hunterPick: "random", isPrivate });
    this.rooms.set(room.code, room);
    const p = room.addPlayer(nm);
    return { ok: true, you: { id: p.id, token: p.token, code: room.code }, lobby: room.lobbyState() };
  }

  join(code: string, name: string): Resp {
    const nm = cleanName(name);
    if (!nm) return { ok: false, err: "err.badName" };
    const room = this.rooms.get(String(code ?? "").toUpperCase().trim());
    if (!room) return { ok: false, err: "err.noRoom" };
    if (room.phase !== "lobby" && room.phase !== "countdown") return { ok: false, err: "err.started" };
    if (room.players.length >= 4) return { ok: false, err: "err.full" };
    const p = room.addPlayer(nm);
    return { ok: true, you: { id: p.id, token: p.token, code: room.code }, lobby: room.lobbyState() };
  }

  quick(name: string): Resp {
    for (const r of this.rooms.values()) {
      if (!r.settings.isPrivate && r.phase === "lobby" && r.players.length < 4 && r.humans.length) return this.join(r.code, name);
    }
    return this.create(name, false);
  }

  handle(req: ReqEnvelope): Resp {
    switch (req.a) {
      case "create": return this.create(req.name, req.isPrivate !== false);
      case "join": return this.join(req.code, req.name);
      case "quick": return this.quick(req.name);
      default: break;
    }
    const room = this.rooms.get(String(req.code ?? "").toUpperCase());
    if (!room) return { ok: false, err: "err.session" };
    const me = room.players.find((p) => p.id === req.pid && p.token === req.token);
    if (!me) return { ok: false, err: "err.session" };
    me.lastSeen = nowSec();
    if (me.disconnectedAt !== null) me.disconnectedAt = null;
    const r = req as Req;
    const host = room.hostId === me.id;
    const inLobby = room.phase === "lobby" || room.phase === "countdown";
    switch (r.a) {
      case "rejoin": break;
      case "leave": room.removePlayer(me.id); return { ok: true };
      case "ready": if (inLobby) { me.ready = !!r.ready; } break;
      case "volunteer": if (inLobby) me.volunteer = !!r.value; break;
      case "settings":
        if (!host || !inLobby || room.settings.isPrivate === false) return { ok: false, err: "err.denied" };
        if (r.mode === "classic" || r.mode === "double") { room.settings.mode = r.mode as Mode; for (const p of room.players) p.hostPick = false; }
        if (typeof r.lives === "number") room.settings.lives = Math.max(RULES.minLives, Math.min(RULES.maxLives, Math.round(r.lives)));
        if (r.hunterPick) {
          const hp: HunterPick = r.hunterPick;
          if (hp === "host" && !room.settings.isPrivate) return { ok: false, err: "err.denied" };
          room.settings.hunterPick = hp;
        }
        for (const p of room.players) p.ready = p.bot;
        break;
      case "hostPick": {
        if (!host || !inLobby || !room.settings.isPrivate) return { ok: false, err: "err.denied" };
        const t = room.players.find((p) => p.id === r.targetId);
        if (!t) break;
        t.hostPick = !!r.value;
        const picks = room.players.filter((p) => p.hostPick);
        const k = hunterCount(room.settings.mode);
        let extra = picks.length - k;
        for (const p of picks) { if (extra <= 0) break; if (p.id !== t.id) { p.hostPick = false; extra--; } }
        break;
      }
      case "addBot": if (host && inLobby && room.players.length < 4 && room.settings.isPrivate) room.addBot(); else if (!host || !room.settings.isPrivate) return { ok: false, err: "err.denied" }; break;
      case "removeBot": if (host && inLobby) { const b = room.players.find((p) => p.id === r.targetId && p.bot); if (b) room.removePlayer(b.id); } break;
      case "rematch":
        if (room.phase === "ended") {
          me.wantsRematch = true;
          if (host || room.humans.every((p) => p.wantsRematch)) room.resetToLobby();
        }
        break;
      case "sync": {
        const resp: Resp = { ok: true, lobby: room.lobbyState() };
        if (room.match && (room.phase === "playing" || room.phase === "ended")) {
          if (room.phase === "playing") {
            if (r.cmds?.length) room.match.applyCmds(me.id, r.cmds);
            for (const a of (r.acts ?? []).slice(0, 8)) room.match.act(me.id, a);
          }
          const snap = room.match.snapshotFor(me.id);
          if (snap) resp.snap = snap;
          resp.events = room.match.drain(me.id, r.ack ?? 0);
        }
        return resp;
      }
      default: return { ok: false, err: "err.denied" };
    }
    return { ok: true, lobby: room.lobbyState(), you: { id: me.id, token: me.token, code: room.code } };
  }
}

const g = globalThis as unknown as { __hollowRegistry?: Registry };
export function getRegistry(): Registry {
  if (!g.__hollowRegistry) g.__hollowRegistry = new Registry();
  g.__hollowRegistry.start();
  return g.__hollowRegistry;
}
