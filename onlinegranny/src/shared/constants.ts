// Shared game constants. Server and client both import these so rules never drift apart.

export const LEVEL_H = 3.2;
export const PLAYER_RADIUS = 0.35;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.62;
export const EYE_HEIGHT_STEALTH = 1.2;
export const TICK_RATE = 20;
export const ROOM_SIZE = 4;

export const WORLD = { minX: -24, maxX: 24, minZ: -18, maxZ: 18 };

export const RULES = {
  matchSec: 8 * 60,
  headStartSec: 15,
  respawnSec: 15,
  respawnProtectSec: 2,
  defaultLives: 3,
  minLives: 1,
  maxLives: 5,
  survivorSpeed: 4.2,
  hunterSpeed: 4.6,
  stealthMul: 0.5,
  slowMul: 0.5,
  strideNormal: 2.1,
  trapCooldownSec: 20,
  maxTraps: 3,
  trapLifeSec: 60,
  trapSlowSec: 5,
  trapRadius: 0.85,
  trapArmSec: 0.6,
  disarmSec: 3,
  freezeSec: 2,
  blindSec: 5,
  ctrlImmunitySec: 8,
  bonusRange: 12,
  bonusAimDeg: 38,
  attackRange: 2.1,
  attackMissCd: 1.6,
  attackHitCd: 2.6,
  attackWindup: 0.3,
  interactReach: 2.0,
  cutChainSec: 3,
  unlockSec: 2.5,
  fuelSec: 3,
  startCarSec: 2.5,
  carBoardRadius: 5,
  carDepartDelay: 3.5,
  hideTransitionSec: 0.9,
  searchSec: 1.2,
  countdownSec: 5,
  reconnectGraceSec: 60,
  idleKickLobbySec: 15,
  markerMinGapSec: 1.2,
  maxCmdBudgetSec: 0.5,
  visionRange: 32,
  nearSeeRange: 3,
} as const;

export const CAR_POS = { x: 11.2, z: -4.5 };
export const FRONT_EXIT = { x: -1, z: 9, interactZ: 8.2, zone: { x0: -2, x1: 0, z0: 9.5, z1: 12 } };
export const GARAGE_DOOR = { x: 14, z: -4.5 };
