// Network contracts shared by client and server.

export type Mode = "classic" | "double";
export type HunterPick = "random" | "volunteer" | "host";
export type Role = "survivor" | "hunter";
export type ObjId = "frontKey" | "boltCutters" | "carKey" | "fuelCan";
export type BonusId = "freeze" | "flash";
export type ItemKind = ObjId | BonusId;
export type PingKind = "item" | "help" | "exit" | "danger";
export type Phase = "lobby" | "countdown" | "playing" | "ended";
export type PlayerState = "alive" | "downed" | "eliminated" | "escaped";

export type SoundId =
  | "step_wood" | "step_creak" | "step_glass" | "step_gravel" | "step_grass" | "step_wet"
  | "step_tile" | "step_concrete" | "step_carpet"
  | "door_open" | "door_close" | "door_creak" | "chain_cut" | "key_unlock" | "car_start" | "car_depart"
  | "alarm" | "trap_set" | "trap_snap" | "trap_disarm" | "pickup" | "drop" | "freeze" | "flash"
  | "chute_land" | "crawl" | "bookshelf" | "hide_in" | "hide_out" | "glass_break" | "attack_swing"
  | "hit" | "fuel_fill" | "ping" | "respawn";

export interface RoomSettings {
  mode: Mode;
  lives: number;
  hunterPick: HunterPick;
  isPrivate: boolean;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  ready: boolean;
  volunteer: boolean;
  hostPick: boolean;
  isHost: boolean;
  bot: boolean;
  connected: boolean;
  wantsRematch: boolean;
}

export interface MatchResult {
  winner: "survivors" | "hunters";
  reason: string;
  required: number;
  players: { id: string; name: string; role: Role; state: PlayerState; escapedVia: "front" | "car" | null; lives: number }[];
}

export interface LobbyState {
  code: string;
  phase: Phase;
  settings: RoomSettings;
  hostId: string;
  players: LobbyPlayer[];
  countdown: number | null;
  canStart: boolean;
  startBlock: string | null;
  result: MatchResult | null;
}

export interface MoveCmd {
  seq: number;
  f: number;
  s: number;
  yaw: number;
  pitch: number;
  stealth: boolean;
  dt: number;
}

export type GameAct =
  | { g: "interact" }
  | { g: "bonus" }
  | { g: "trap" }
  | { g: "attack" }
  | { g: "drop" }
  | { g: "spectate" }
  | { g: "ping"; kind: PingKind; x: number; y: number; z: number };

export type Req =
  | { a: "create"; name: string; isPrivate?: boolean }
  | { a: "join"; code: string; name: string }
  | { a: "quick"; name: string }
  | { a: "rejoin"; code: string; pid: string; token: string }
  | { a: "leave" }
  | { a: "ready"; ready: boolean }
  | { a: "volunteer"; value: boolean }
  | { a: "settings"; mode?: Mode; lives?: number; hunterPick?: HunterPick }
  | { a: "hostPick"; targetId: string; value: boolean }
  | { a: "addBot" }
  | { a: "removeBot"; targetId: string }
  | { a: "rematch" }
  | { a: "sync"; cmds?: MoveCmd[]; acts?: GameAct[]; ack?: number };

export type ReqEnvelope = Req & { code?: string; pid?: string; token?: string };

export interface PlayerPub {
  id: string;
  name: string;
  role: Role;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  mv: 0 | 1 | 2; // idle / walk / stealth
  act: string; // current visible action
  actT: number; // seconds since action began
  fade: number; // 0..1 respawn fade in
  frozen: boolean;
  blind: boolean;
  slowed: boolean;
  hiding: "" | "in" | "out";
  spot: string;
}

export interface TargetPrompt {
  kind: string;
  id: string;
  textKey: string;
  enabled: boolean;
  dur: number;
}

export interface SelfState {
  id: string;
  role: Role;
  state: PlayerState;
  x: number;
  y: number;
  z: number;
  lastSeq: number;
  speed: number; // base m/s incl. slow, excluding stealth
  canMove: boolean;
  lives: number;
  obj: ObjId[];
  bonus: BonusId | null;
  hidden: boolean;
  hidingSpot: string;
  hidePhase: "" | "in" | "in_hidden" | "out";
  hideT: number;
  travel: { passage: string; p: number; fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; kind: string } | null;
  respawnLeft: number;
  protectLeft: number;
  slowLeft: number;
  frozenLeft: number;
  blindLeft: number;
  immuneLeft: number;
  action: { kind: string; p: number } | null;
  prompt: TargetPrompt | null;
  spectating: string | null;
  escapedVia: "front" | "car" | null;
  headStart: boolean;
}

export interface NoiseMarker {
  id: number;
  x: number;
  z: number;
  y: number;
  level: number;
  r: number;
  age: number;
  ttl: number;
}

export interface Snapshot {
  t: number;
  timeLeft: number;
  headStartLeft: number;
  players: PlayerPub[];
  you: SelfState;
  doors: Record<string, boolean>;
  items: { id: number; kind: ItemKind; x: number; y: number; z: number }[];
  traps: { id: number; x: number; y: number; z: number; armed: boolean; life: number }[];
  exits: {
    front: { chain: boolean; locked: boolean; open: boolean };
    car: { fueled: boolean; started: boolean; departed: boolean; departT: number };
  };
  team: { id: string; name: string; role: Role; state: PlayerState; lives: number }[];
  objFound: ObjId[];
  escapes: number;
  required: number;
  hunter?: { cdLeft: number; traps: number; maxTraps: number; markers: NoiseMarker[] };
}

export type Evt =
  | { seq: number; k: "snd"; s: SoundId; x: number; y: number; z: number; v: number; src: string }
  | { seq: number; k: "msg"; m: string; p?: Record<string, string | number> }
  | { seq: number; k: "ping"; from: string; name: string; kind: PingKind; x: number; y: number; z: number }
  | { seq: number; k: "caught"; by: string }
  | { seq: number; k: "respawn" }
  | { seq: number; k: "escape"; via: "front" | "car" }
  | { seq: number; k: "blind" }
  | { seq: number; k: "freeze" }
  | { seq: number; k: "end" };

export interface Resp {
  ok: boolean;
  err?: string;
  you?: { id: string; token: string; code: string };
  lobby?: LobbyState;
  snap?: Snapshot;
  events?: Evt[];
}
