// Network layer. All transport details live here so the rest of the client never knows whether
// the server is reached through HTTP polling (default) or a WebSocket/Colyseus transport.
import type { Evt, GameAct, LobbyState, MoveCmd, Req, Resp, Snapshot } from "@/shared/protocol";

export interface Session { code: string; pid: string; token: string }
export interface BufferedSnap { local: number; snap: Snapshot }

const ENDPOINT = process.env.NEXT_PUBLIC_GAME_API_URL || "/api/game";

export class GameClient {
  session: Session | null = null;
  lobby: LobbyState | null = null;
  snap: Snapshot | null = null;
  buffer: BufferedSnap[] = [];
  /** estimated (local ms - server ms) clock offset */
  offset = 0;
  rtt = 0;
  error: string | null = null;
  private cmds: MoveCmd[] = [];
  private acts: GameAct[] = [];
  private lastEvt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private inflight = false;
  private failSince = 0;
  private subs = new Set<() => void>();
  private evtSubs = new Set<(e: Evt) => void>();
  private snapSubs = new Set<(s: Snapshot) => void>();
  private phaseSeen = "";

  subscribe(fn: () => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  onEvent(fn: (e: Evt) => void) { this.evtSubs.add(fn); return () => { this.evtSubs.delete(fn); }; }
  onSnapshot(fn: (s: Snapshot) => void) { this.snapSubs.add(fn); return () => { this.snapSubs.delete(fn); }; }
  private notify() { this.subs.forEach((f) => f()); }

  private async post(body: object): Promise<Resp> {
    const t0 = performance.now();
    const res = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const json = (await res.json()) as Resp;
    this.rtt = this.rtt * 0.8 + (performance.now() - t0) * 0.2;
    return json;
  }

  async request(r: Req): Promise<Resp> {
    try {
      const resp = await this.post({ ...r, ...(this.session ?? {}) });
      if (resp.you) {
        this.session = { code: resp.you.code, pid: resp.you.id, token: resp.you.token };
        try { sessionStorage.setItem("hollow.session", JSON.stringify(this.session)); } catch { /* ignore */ }
      }
      if (resp.lobby) this.lobby = resp.lobby;
      if (!resp.ok && resp.err === "err.session") this.clearSession();
      this.notify();
      return resp;
    } catch {
      return { ok: false, err: "err.network" };
    }
  }

  clearSession() {
    this.session = null; this.lobby = null; this.snap = null; this.buffer = []; this.lastEvt = 0;
    try { sessionStorage.removeItem("hollow.session"); } catch { /* ignore */ }
    this.stop();
    this.notify();
  }

  async tryRestore(): Promise<boolean> {
    try {
      const raw = sessionStorage.getItem("hollow.session");
      if (!raw) return false;
      this.session = JSON.parse(raw) as Session;
      const r = await this.request({ a: "sync" });
      if (r.ok) { this.start(); return true; }
      this.clearSession();
    } catch { /* ignore */ }
    return false;
  }

  async leave() {
    if (this.session) await this.request({ a: "leave" });
    this.clearSession();
  }

  pushCmd(c: MoveCmd) { this.cmds.push(c); if (this.cmds.length > 120) this.cmds.splice(0, this.cmds.length - 120); }
  pushAct(a: GameAct) { this.acts.push(a); }

  start() {
    if (this.running) return;
    this.running = true;
    this.failSince = 0;
    const loop = async () => {
      if (!this.running) return;
      await this.sync();
      const playing = this.lobby?.phase === "playing";
      this.timer = setTimeout(loop, playing ? 55 : this.lobby?.phase === "ended" ? 700 : 450);
    };
    void loop();
  }
  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async sync() {
    if (!this.session || this.inflight) return;
    this.inflight = true;
    const cmds = this.cmds; const acts = this.acts;
    this.cmds = []; this.acts = [];
    try {
      const resp = await this.post({ a: "sync", cmds, acts, ack: this.lastEvt, ...this.session });
      if (!resp.ok) {
        if (resp.err === "err.session") { this.error = resp.err; this.clearSession(); }
        return;
      }
      this.failSince = 0;
      this.error = null;
      if (resp.lobby) this.lobby = resp.lobby;
      if (resp.snap) {
        const now = performance.now();
        const off = now - resp.snap.t * 1000;
        this.offset = this.buffer.length === 0 ? off : this.offset * 0.9 + off * 0.1;
        this.snap = resp.snap;
        this.buffer.push({ local: now, snap: resp.snap });
        if (this.buffer.length > 40) this.buffer.shift();
        this.snapSubs.forEach((f) => f(resp.snap!));
      }
      for (const e of resp.events ?? []) {
        if (e.seq <= this.lastEvt) continue;
        this.lastEvt = e.seq;
        this.evtSubs.forEach((f) => f(e));
      }
      if (this.lobby && this.lobby.phase !== this.phaseSeen) {
        if (this.lobby.phase === "lobby") { this.snap = null; this.buffer = []; this.lastEvt = 0; }
        this.phaseSeen = this.lobby.phase;
      }
      this.notify();
    } catch {
      // keep unsent commands out (they are stale); track outage
      if (!this.failSince) this.failSince = performance.now();
      if (performance.now() - this.failSince > 20000) { this.error = "err.network"; this.notify(); }
    } finally {
      this.inflight = false;
    }
  }
}

export const gameClient = new GameClient();
