export type Vec3Like = { x: number; y: number; z: number };

export type SfxName =
  // movement
  | 'step' | 'jump' | 'land' | 'vault' | 'crouch' | 'swim'
  // weapons (energy)
  | 'carbine_fire' | 'scatter_fire' | 'lance_charge' | 'lance_fire' | 'smg_fire' | 'launcher_fire' | 'launcher_explode'
  | 'dry_fire' | 'reload_start' | 'reload_end' | 'weapon_swap' | 'ads_in' | 'ads_out'
  // combat feedback
  | 'impact_wall' | 'impact_metal' | 'hit_armor' | 'hit_health' | 'hit_marker' | 'headshot_marker' | 'kill_confirm'
  | 'armor_break' | 'player_hurt' | 'dissolve'
  // loot
  | 'pickup_weapon' | 'pickup_ammo' | 'pickup_armor' | 'crate_open'
  // backpacks and healing items
  | 'pickup_bandage' | 'pickup_aid' | 'pickup_med' | 'pickup_pack' | 'item_drop' | 'pack_full'
  | 'heal_start' | 'use_bandage' | 'use_aid' | 'use_med' | 'use_cancel' | 'heal_done'
  // zone / match
  | 'zone_warning' | 'zone_shrink' | 'zone_damage' | 'match_start' | 'drop_deploy' | 'drop_land' | 'win' | 'lose' | 'countdown'
  // vehicle
  | 'car_door' | 'car_horn' | 'car_crash' | 'car_skid'
  // props / ui
  | 'prop_break' | 'glass_break' | 'ui_hover' | 'ui_click' | 'ui_back';

export interface SfxOptions {
  /** world position → 3D panned + distance attenuated. Omit for 2D (player's own / UI sounds) */
  position?: Vec3Like;
  /** linear multiplier, default 1 */
  volume?: number;
  /** playback-rate style multiplier, default 1 */
  pitch?: number;
  /** only used by 'step' and 'land' */
  surface?: 'concrete' | 'metal' | 'wood' | 'grass' | 'water' | 'tile';
  /** 0..1 generic amount (e.g. crash strength, land hardness) */
  intensity?: number;
}

export type MusicState = 'off' | 'menu' | 'match' | 'victory' | 'defeat';

export interface EngineState {
  on: boolean;
  rpm: number;
  throttle: number;
  speed: number;
  /** Turbo boost 0..1 (whistle, and the diverter valve when the throttle shuts on boost). */
  boost?: number;
  /** Gear engaged, 1-based (a change up is heard as a crackle from the exhaust). */
  gear?: number;
  position?: Vec3Like;
}
