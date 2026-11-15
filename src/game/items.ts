import { ITEMS } from '../config/tuning';
import { AMMO_INFO, type AmmoType } from './weapons';

/** The three healing items, weakest to strongest. */
export type HealId = 'bandage' | 'aid' | 'med';
export const HEAL_IDS: readonly HealId[] = ['bandage', 'aid', 'med'];

export interface HealDef {
  id: HealId;
  name: string;
  /** Short rule text for the HUD and inventory. */
  rule: string;
  /** Seconds the use takes. The item is consumed only when the use completes. */
  time: number;
  /** Health restored by one use. */
  amount: number;
  /** The item cannot heal above this, and cannot be used at or above it. */
  cap: number;
  /** Carry units per item. */
  weight: number;
  color: number;
  /** Keyboard quick-use key shown on the HUD. */
  key: string;
  /** Gamepad d-pad glyph shown on the HUD when a pad is in use. */
  pad: string;
}

export const HEALS: Record<HealId, HealDef> = {
  bandage: {
    id: 'bandage', name: 'Bandage', rule: `+${ITEMS.heal.bandage.amount} health, up to ${ITEMS.heal.bandage.cap}`,
    ...ITEMS.heal.bandage, weight: ITEMS.weight.bandage, color: 0xcdeedb, key: '3', pad: '◀',
  },
  aid: {
    id: 'aid', name: 'First aid kit', rule: `Health to ${ITEMS.heal.aid.cap}`,
    ...ITEMS.heal.aid, weight: ITEMS.weight.aid, color: 0x7fe0b4, key: '4', pad: '▶',
  },
  med: {
    id: 'med', name: 'Med kit', rule: 'Health to full',
    ...ITEMS.heal.med, weight: ITEMS.weight.med, color: 0xffd27a, key: '5', pad: '▼',
  },
};

export type PackLevel = 0 | 1 | 2 | 3;
export interface PackDef { level: PackLevel; name: string; capacity: number; color: number }
export const PACKS: readonly PackDef[] = [
  { level: 0, name: 'No backpack', capacity: ITEMS.capacity[0], color: 0x9aa39c },
  { level: 1, name: 'Sling pack', capacity: ITEMS.capacity[1], color: 0x9fd8b8 },
  { level: 2, name: 'Field pack', capacity: ITEMS.capacity[2], color: 0x7fe0b4 },
  { level: 3, name: 'Hauler pack', capacity: ITEMS.capacity[3], color: 0xffc45e },
];

export const packLabel = (level: number) => `${PACKS[level].name} · backpack Lv ${level}`;

/** Carry units of one round of ammunition. */
export const ammoWeight = (type: AmmoType): number => ITEMS.weight[type];

/** Things that take up carry capacity. */
export interface Carrier {
  ammo: Record<AmmoType, number>;
  items: Record<HealId, number>;
  pack: number;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Carry units in use: ammunition in reserve plus healing items. Weapons, loaded magazines and armor weigh nothing. */
export function loadOf(c: Carrier): number {
  let load = 0;
  for (const t of Object.keys(c.ammo) as AmmoType[]) load += c.ammo[t] * ITEMS.weight[t];
  for (const id of HEAL_IDS) load += c.items[id] * HEALS[id].weight;
  return round1(load);
}

export const capacityOf = (c: Carrier): number => PACKS[c.pack]?.capacity ?? PACKS[0].capacity;

/** How many more units of something weighing `weight` each still fit. */
export function roomFor(c: Carrier, weight: number): number {
  return Math.max(0, Math.floor((capacityOf(c) - loadOf(c) + 1e-6) / weight));
}

/** Rounds of `type` that can still be taken: limited by the carry capacity and by the per-type ceiling. */
export const ammoRoom = (c: Carrier, type: AmmoType): number => Math.min(roomFor(c, ITEMS.weight[type]), AMMO_INFO[type].max - c.ammo[type]);

/** Can this healing item do anything at this health? */
export const healUsable = (id: HealId, hp: number): boolean => hp < HEALS[id].cap;

/** Health after one use. */
export const healResult = (id: HealId, hp: number): number => (hp >= HEALS[id].cap ? hp : Math.min(HEALS[id].cap, hp + HEALS[id].amount));

/** The quick-heal choice: the item that suits the current health, out of what is carried. */
export function bestHeal(items: Record<HealId, number>, hp: number): HealId | null {
  const has = (id: HealId) => items[id] > 0 && healUsable(id, hp);
  if (hp < HEALS.aid.cap) {
    // a bandage tops up small wounds, the first aid kit is for the larger ones; a med kit only when it is all there is
    const small = HEALS.aid.cap - hp <= HEALS.bandage.amount * 1.4;
    if (small && has('bandage')) return 'bandage';
    if (has('aid')) return 'aid';
    if (has('bandage')) return 'bandage';
  }
  return has('med') ? 'med' : null;
}

// ------------------------------------------------------------------ icons (drawn in code: inline SVG, 24 px grid)

const svg = (body: string) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  /** A roll of gauze with its loose end. */
  bandage: svg('<circle cx="10" cy="11" r="6.4"/><circle cx="10" cy="11" r="2.1"/><path d="M14.6 15.6 20.5 21"/><path d="M16.4 11.4c2.6.4 4.6 2 5.1 4.6"/><path d="M5.6 6.6l8.6 8.8" stroke-width="1" opacity=".55"/>'),
  /** A soft case with a carry loop and a plus. */
  aid: svg('<rect x="3" y="7.5" width="18" height="12.5" rx="2.4"/><path d="M8.6 7.5V5.6a1.6 1.6 0 0 1 1.6-1.6h3.6a1.6 1.6 0 0 1 1.6 1.6v1.9"/><path d="M12 10.6v6.3M8.85 13.75h6.3" stroke-width="2.1"/>'),
  /** A hard case with a charge vial and a pulse line. */
  med: svg('<path d="M4 9.5h16v10.5H4z"/><path d="M4 9.5 6.5 6h11L20 9.5"/><path d="M10 6V3.8h4V6"/><path d="M5.8 15h3l1.5-3 2.6 5.6 1.7-2.6h3.6" stroke-width="1.9"/>'),
  pack: svg('<path d="M6.5 9.5a5.5 5.5 0 0 1 11 0v9a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z"/><path d="M9.5 4.6V3.5h5v1.1"/><path d="M9 14.5h6v3.5H9z"/><path d="M6.5 11.5h-1.6v5.5h1.6M17.5 11.5h1.6v5.5h-1.6"/>'),
  ammo: svg('<path d="M7 20V9.5c0-2.6 1-4.6 2-5.5 1 .9 2 2.9 2 5.5V20zM13.5 20v-8.5c0-2.2.8-3.9 1.75-4.7C16.2 7.6 17 9.3 17 11.5V20z"/><path d="M6 20h12"/>'),
  armor: svg('<path d="M12 3 20 6v6.2c0 4.3-3.2 7.4-8 8.8-4.8-1.4-8-4.5-8-8.8V6z"/><path d="M12 7.5v9"/>'),
  weapon: svg('<path d="M2.5 10h14.5l4.5-1.5v4L17 11.8"/><path d="M5 10v2.6h9.5V10"/><path d="M7.5 12.6 6 18.5h3l1.2-5.9"/><path d="M12 12.6v2.6h2.5"/>'),
} as const;

export const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
