/** Central gameplay tuning. Units: metres, seconds. */
export const MOVE = {
  radius: 0.32,
  standHeight: 1.78,
  crouchHeight: 1.18,
  eyeStand: 1.62,
  eyeCrouch: 1.02,
  walk: 2.6, // moving while aiming: a rifle-up jog (an unhurried human walk is ~1.6 m/s, see the gait ladder in character.ts)
  run: 5.0, // default jog
  sprint: 7.4,
  crouch: 1.5, // a crouch-walk stride is 1.43 m; 1.5 m/s gives a natural ~1 s cycle (2.3 m/s needed a frantic 0.6 s)
  swim: 2.8,
  // 5 m/s is reached in ~0.2 s and shed in ~0.17 s: a start and a stop take a step, they do not snap (were 52 / 44)
  accelGround: 26,
  decelGround: 30,
  accelAir: 11,
  gravity: 22,
  jumpSpeed: 7.1,
  terminal: 55,
  coyote: 0.12,
  jumpBuffer: 0.14,
  stepHeight: 0.42,
  snap: 0.35,
  vaultMin: 0.45,
  vaultMax: 1.45,
  vaultReach: 1.05,
  vaultTime: 0.46,
  vaultSpeed: 4.6,
} as const;

export const WORLD = {
  half: 125, // district is 250 m across
  boundary: 150, // containment field half-size
  waterLevel: -1.1,
  seabed: -4.2,
  quayZ: 96, // south edge of the quay
} as const;

export const CAMERA = {
  fovHip: 68,
  fovSprint: 74,
  tpDistance: 3.3,
  tpAimDistance: 2.0,
  tpAimShoulder: 0.78,
  tpShoulder: 0.62,
  tpHeight: 1.58,
  sensitivity: 0.0022,
  pitchMin: -1.35,
  pitchMax: 1.3,
} as const;

/** Backpacks and healing items (Part B). Capacity is in carry units; weapons and worn armor weigh nothing. */
export const ITEMS = {
  /** Carry units by backpack level: none, level 1, level 2, level 3. */
  capacity: [60, 100, 150, 210],
  /** Carry units per round of ammunition / per healing item. */
  weight: { cell: 0.2, shell: 1, core: 1.5, rocket: 4, bandage: 3, aid: 8, med: 14 },
  /** Healing rules: seconds to use, health restored per use, and the health the item cannot heal above. */
  heal: {
    bandage: { time: 2.0, amount: 15, cap: 75 },
    aid: { time: 4.5, amount: 100, cap: 75 },
    med: { time: 7.0, amount: 100, cap: 100 },
  },
  /** Movement speed multiplier while an item is being used. */
  useMoveScale: 0.55,
} as const;
