import * as THREE from 'three';
import type { Game } from './game';
import { audio, type SfxName } from '../audio/audio';
import { clamp, damp } from '../core/math';
import { WORLD } from '../config/tuning';
import { PROJECTS } from '../config/projects';
import { HEALS, type HealId } from './items';

const PICKUP_SFX: Record<HealId, SfxName> = { bandage: 'pickup_bandage', aid: 'pickup_aid', med: 'pickup_med' };
const USE_SFX: Record<HealId, SfxName> = { bandage: 'use_bandage', aid: 'use_aid', med: 'use_med' };
/** Seconds between the working sounds of a use; they match the hand motion in ItemUsePose. */
const USE_BEAT: Record<HealId, number> = { bandage: 1 / 1.5, aid: 1.1, med: (Math.PI * 2) / 2.6 };

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

/**
 * Turns gameplay events into feedback: sound, HUD, camera shake, screen effects, rumble.
 * Gameplay code never talks to audio or HUD directly.
 */
export function installFeedback(g: Game) {
  const ev = g.events;
  const p = () => g.player;
  let damagePulse = 0, healGlow = 0, zoneTint = 0, lastZoneTick = 0, interior = 0, interiorTimer = 0, interiorTarget = 0;
  const up = new THREE.Vector3(0, 1, 0);
  const _fx = new THREE.Vector3();
  const useBeat = new Map<object, number>();

  ev.on('shot', ({ shooter, weapon, from }) => {
    const mine = shooter === p();
    const d = weapon.def;
    audio.play(d.sound, mine ? { volume: 0.95 } : { position: from, volume: 1 });
    if (mine) {
      g.cam.addRecoil(d.recoilPitch * (0.85 + g.rng.next() * 0.3), (g.rng.next() - 0.5) * 2 * d.recoilYaw);
      g.cam.shake(d.kick * 0.32);
      g.cam.fovKick += d.kick * 2.4;
      g.input.rumble(clamp(d.kick, 0.15, 1), 60 + d.kick * 90);
    } else if (shooter.distToCam < 22) g.cam.shake(0.05);
    if (!mine) g.hud.ping(shooter.pos.x, shooter.pos.z);
  });

  ev.on('damage', ({ victim, attacker, amount, head, armor, armorBroke, killed, pos, cause }) => {
    const me = p();
    if (attacker === me && victim !== me) {
      g.hud.hitMarker(killed ? 'kill' : head ? 'head' : armor ? 'armor' : 'hit');
      g.hud.damageNumber(pos, amount, head, armor);
      audio.play(head ? 'headshot_marker' : 'hit_marker', { volume: killed ? 1 : 0.85 });
      audio.play(armor ? 'hit_armor' : 'hit_health', { position: pos, volume: 0.7 });
    } else if (victim !== me && victim.distToCam < 60) audio.play(armor ? 'hit_armor' : 'hit_health', { position: pos, volume: 0.6 });
    if (armorBroke) audio.play('armor_break', victim === me ? {} : { position: pos });
    if (victim === me) {
      if (cause === 'zone' || cause === 'water') {
        if (g.time - lastZoneTick > 0.5) { lastZoneTick = g.time; audio.play('zone_damage', { volume: 0.7 }); }
        damagePulse = Math.max(damagePulse, 0.25);
      } else {
        audio.play('player_hurt');
        audio.play(armor ? 'hit_armor' : 'hit_health', { volume: 0.8 });
        g.cam.shake(clamp(amount / 60, 0.18, 0.7));
        damagePulse = Math.min(1, damagePulse + clamp(amount / 45, 0.3, 0.9));
        if (attacker) g.hud.damageFrom(attacker.pos);
        g.input.rumble(0.7, 120);
      }
    }
  });

  ev.on('kill', ({ victim, attacker, weapon, head, cause, pos }) => {
    const me = p();
    const vn = `<b>${esc(victim.name)}</b>`;
    let line: string;
    if (cause === 'zone') line = `${vn}<i>lost to the zone</i>`;
    else if (cause === 'water') line = `${vn}<i>lost at sea</i>`;
    else if (!attacker) line = `${vn}<i>eliminated</i>`;
    else line = `<b>${esc(attacker.name)}</b><i>${esc(cause === 'vehicle' ? 'Octavia RS' : weapon)}${head ? ' · head' : ''}</i>${vn}`;
    // where it happened, in the island's real place names
    line += `<u>${esc(g.locationName(pos))}</u>`;
    g.hud.feed(line, attacker === me || victim === me);
    audio.play('dissolve', victim === me ? {} : { position: pos });
    if (attacker === me && victim !== me) {
      audio.play('kill_confirm');
      g.hud.announce('Eliminated', victim.name, 'gold');
      g.cam.fovKick -= 1.5;
    }
  });

  ev.on('pickup', ({ who, label, kind, color, item }) => {
    if (who !== p()) return;
    const sfx: Record<string, SfxName> = { weapon: 'pickup_weapon', ammo: 'pickup_ammo', armor: 'pickup_armor', pack: 'pickup_pack' };
    audio.play(kind === 'heal' ? PICKUP_SFX[item ?? 'bandage'] : sfx[kind]);
    g.hud.pickup(label, color);
  });
  ev.on('denied', ({ who, text }) => {
    if (who !== p()) return;
    audio.play('pack_full');
    g.hud.notice(text);
  });
  ev.on('reload', ({ who, phase }) => {
    if (who === p()) audio.play(phase === 'start' ? 'reload_start' : 'reload_end');
    else if (who.distToCam < 25) audio.play(phase === 'start' ? 'reload_start' : 'reload_end', { position: who.pos, volume: 0.6 });
  });
  ev.on('swap', ({ who }) => { if (who === p()) audio.play('weapon_swap'); });
  ev.on('dryFire', ({ who }) => { if (who === p()) audio.play('dry_fire'); });
  ev.on('heal', ({ who, phase, item }) => {
    const mine = who === p();
    if (!mine && who.distToCam > 22) return;
    const at = mine ? {} : { position: who.pos, volume: 0.6 };
    if (phase === 'start') audio.play('heal_start', at);
    if (phase === 'cancel') audio.play('use_cancel', at);
    if (phase === 'end') {
      audio.play('heal_done', { ...at, pitch: item === 'med' ? 1 : item === 'aid' ? 1.12 : 1.26 });
      if (mine) healGlow = item === 'bandage' ? 0.55 : 1;
      else g.fx.pickup(_fx.set(who.pos.x, who.pos.y + 1.2, who.pos.z), HEALS[item].color);
    }
  });
  ev.on('cache', ({ pos }) => {
    audio.play('crate_open', { position: pos });
    const c = g.loot.caches.find((x) => x.pos.distanceToSquared(pos) < 0.01);
    const proj = c ? PROJECTS[c.building] : undefined;
    if (proj && pos.distanceTo(p().pos) < 4) g.hud.pickup(`${proj.cache.name} opened`, proj.accent);
  });
  ev.on('propBreak', ({ pos }) => audio.play('prop_break', { position: pos }));
  ev.on('explosion', ({ pos, radius }) => {
    audio.play('launcher_explode', { position: pos });
    const d = pos.distanceTo(g.engine.camera.position);
    g.cam.shake(clamp(1.3 - d / (radius * 6), 0, 0.9));
  });
  ev.on('zone', ({ type, stage }) => {
    const z = g.zone!;
    const name = g.district.buildings[z.targetBuilding]?.name ?? '';
    if (type === 'warning') {
      audio.play('zone_warning');
      g.hud.announce('Zone closing soon', stage >= 2 ? `Converging on ${name}` : 'Check the map for the next circle', 'danger');
    } else if (type === 'shrink' || type === 'final') {
      audio.play('zone_shrink');
      g.hud.announce(type === 'final' ? 'Final zone' : 'The zone is closing', type === 'final' ? `It ends at ${name}` : 'Move inside the gold wall', 'danger');
    } else if (type === 'stable') g.hud.announce('Zone stable', `Stage ${stage + 1} of ${z.stageCount}`, 'mint');
  });
  ev.on('announce', ({ text, sub, tone }) => g.hud.announce(text, sub ?? '', tone ?? 'gold'));
  ev.on('vehicle', ({ type, strength, pos }) => {
    if (type === 'enter' || type === 'exit') audio.play('car_door', pos ? { position: pos } : {});
    if (type === 'horn') audio.play('car_horn', pos ? { position: pos } : {});
    if (type === 'crash') {
      audio.play('car_crash', { intensity: strength ?? 0.5, position: p().vehicle ? undefined : pos });
      if (p().vehicle) { g.cam.shake(clamp((strength ?? 0.5) * 0.9, 0.1, 0.9)); g.input.rumble(clamp(strength ?? 0.5, 0.2, 1), 180); }
    }
    if (type === 'destroyed' && pos) audio.play('launcher_explode', { position: pos });
  });

  /** Per-frame continuous feedback. */
  g.onFrame.push((dt) => {
    const me = p();
    const cam = g.engine.camera;
    const grade = g.engine.grade;
    damagePulse = Math.max(0, damagePulse - dt * 1.7);
    healGlow = Math.max(0, healGlow - dt * 1.2);
    zoneTint = damp(zoneTint, g.playerOutside && me.alive ? 1 : 0, 4, dt);
    const lowHp = me.alive && me.hp < 35 ? (35 - me.hp) / 35 : 0;
    grade.u('uDamage').value = damagePulse * 0.8 + lowHp * (0.2 + 0.12 * Math.sin(g.time * 5.5));
    grade.u('uHeal').value = Math.max(healGlow, me.useItem ? 0.3 + 0.3 * me.useProgress + 0.12 * Math.sin(g.time * 7) : 0);
    // the sound of the work itself, in step with the hands: a wrap of gauze, a dab from the kit, a pump of the vial
    for (const c of g.combatants) {
      const id = c.useItem;
      if (!id || !c.alive || (c !== me && c.distToCam > 22)) { useBeat.delete(c); continue; }
      const beat = Math.floor((c.useDur - c.useLeft) / USE_BEAT[id]);
      if (useBeat.get(c) === beat) continue;
      useBeat.set(c, beat);
      audio.play(USE_SFX[id], c === me ? { pitch: 1 + beat * 0.015 } : { position: c.pos, volume: 0.55 });
    }
    grade.u('uZone').value = zoneTint;
    const w = me.weapon;
    grade.u('uScope').value = w && w.def.scope ? clamp((g.cam.aim - 0.6) / 0.35, 0, 1) : 0;

    // listener + beds
    audio.setListener(cam.position, g.cam.forward, up);
    interiorTimer -= dt;
    if (interiorTimer <= 0) {
      interiorTimer = 0.2;
      const pos = cam.position;
      const inside = g.district.buildings.some((b) => pos.x > b.x0 && pos.x < b.x1 && pos.z > b.z0 && pos.z < b.z1);
      interiorTarget = inside && g.physics.rayDist(pos.x, pos.y, pos.z, 0, 1, 0, 14, 0xffff0001) < 14 ? 1 : 0;
    }
    interior = damp(interior, interiorTarget, 5, dt);
    g.interior = interior;
    const sea = clamp(1 - (WORLD.quayZ - cam.position.z) / 70, 0.12, 1);
    audio.setAmbience({ rain: g.rainAmount, wind: 0.35 + (cam.position.y > 20 ? 0.4 : 0), sea, interior });
    audio.setHeartbeat(lowHp);
    const z = g.zone;
    if (z && z.mesh.visible) {
      const edge = z.edgeDist(cam.position.x, cam.position.z);
      audio.setZoneHum(clamp(1 - Math.abs(edge) / 28, 0, 1), edge < 0 && g.phase === 'play');
    } else audio.setZoneHum(0, false);
  });
}
