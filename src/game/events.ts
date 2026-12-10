import * as THREE from 'three';
import type { Combatant } from '../entities/combatant';
import type { WeaponInst } from './weapons';

export type KillCause = 'weapon' | 'zone' | 'vehicle' | 'explosion' | 'water';

export interface GameEvents {
  shot: { shooter: Combatant; weapon: WeaponInst; from: THREE.Vector3; to: THREE.Vector3 };
  damage: { victim: Combatant; attacker: Combatant | null; amount: number; head: boolean; armor: boolean; armorBroke: boolean; killed: boolean; pos: THREE.Vector3; cause: KillCause };
  kill: { victim: Combatant; attacker: Combatant | null; weapon: string; head: boolean; cause: KillCause; pos: THREE.Vector3 };
  pickup: { who: Combatant; label: string; kind: 'weapon' | 'ammo' | 'heal' | 'armor'; color: number };
  reload: { who: Combatant; phase: 'start' | 'end' };
  swap: { who: Combatant };
  heal: { who: Combatant; phase: 'start' | 'end' | 'cancel' };
  dryFire: { who: Combatant };
  zone: { type: 'warning' | 'shrink' | 'stable' | 'final'; stage: number };
  phase: { phase: string };
  cache: { pos: THREE.Vector3 };
  announce: { text: string; sub?: string; tone?: 'gold' | 'danger' | 'mint' };
  propBreak: { pos: THREE.Vector3; kind: string };
  explosion: { pos: THREE.Vector3; radius: number };
  vehicle: { type: 'enter' | 'exit' | 'crash' | 'horn' | 'destroyed'; strength?: number; pos?: THREE.Vector3 };
}
