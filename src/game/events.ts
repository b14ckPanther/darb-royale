import * as THREE from 'three';
import type { Combatant } from '../entities/combatant';
import type { WeaponInst } from './weapons';
import type { HealId } from './items';

export type KillCause = 'weapon' | 'zone' | 'vehicle' | 'explosion' | 'water';

export interface GameEvents {
  shot: { shooter: Combatant; weapon: WeaponInst; from: THREE.Vector3; to: THREE.Vector3 };
  damage: { victim: Combatant; attacker: Combatant | null; amount: number; head: boolean; armor: boolean; armorBroke: boolean; killed: boolean; pos: THREE.Vector3; cause: KillCause };
  kill: { victim: Combatant; attacker: Combatant | null; weapon: string; head: boolean; cause: KillCause; pos: THREE.Vector3 };
  pickup: { who: Combatant; label: string; kind: 'weapon' | 'ammo' | 'heal' | 'armor' | 'pack'; color: number; item?: HealId };
  reload: { who: Combatant; phase: 'start' | 'end' };
  swap: { who: Combatant };
  /** Item use: started, completed (item consumed, `healed` health restored) or broken off (item kept). */
  heal: { who: Combatant; phase: 'start' | 'end' | 'cancel'; item: HealId; healed?: number };
  /** A pickup or drop action was refused (pack full, nothing to drop...). */
  denied: { who: Combatant; text: string };
  dryFire: { who: Combatant };
  zone: { type: 'warning' | 'shrink' | 'stable' | 'final'; stage: number };
  phase: { phase: string };
  cache: { pos: THREE.Vector3 };
  announce: { text: string; sub?: string; tone?: 'gold' | 'danger' | 'mint' };
  propBreak: { pos: THREE.Vector3; kind: string };
  explosion: { pos: THREE.Vector3; radius: number };
  vehicle: { type: 'enter' | 'exit' | 'crash' | 'horn' | 'destroyed'; strength?: number; pos?: THREE.Vector3 };
}
